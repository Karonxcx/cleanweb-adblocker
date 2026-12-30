/* CleanWeb AdBlocker v2.0.0 — Background Service Worker (Manifest V3) */
importScripts("shared/defaults.js");

const {
  RULESET_IDS,
  DEFAULT_SETTINGS,
  getTodayString,
  createDefaultStats,
  deepMergeSettings,
  normalizeStats,
  normalizeDomain,
  extractDomainFromUrl,
  isDomainInList,
  sanitizeCssSelector
} = globalThis.CleanWebDefaults;

const ICON_ACTIVE = {
  16: "icons/icon-16.png",
  32: "icons/icon-32.png",
  48: "icons/icon-48.png",
  128: "icons/icon-128.png"
};

const ICON_PAUSED = {
  16: "icons/icon-paused-16.png",
  32: "icons/icon-paused-32.png",
  48: "icons/icon-paused-48.png",
  128: "icons/icon-paused-128.png"
};

const STATIC_RULE_COUNTS = {
  ads: 75,
  trackers: 50,
  popups: 30,
  social: 18
};

const WHITELIST_FRAME_ID_BASE = 10000;
const WHITELIST_INITIATOR_ID_BASE = 20000;
const CUSTOM_BLOCK_ID_BASE = 30000;

const SUBRESOURCE_TYPES = [
  "script",
  "image",
  "xmlhttprequest",
  "sub_frame",
  "stylesheet",
  "font",
  "media",
  "ping",
  "websocket",
  "object",
  "other"
];

// In-memory state cache (rehydrated on wake)
let stateLoaded = false;
let cachedSettings = deepMergeSettings(DEFAULT_SETTINGS);
let cachedWhitelist = [];
let cachedCustomDomains = [];
let cachedCustomCosmetic = [];
let cachedStats = createDefaultStats();
let tabCounts = {}; // { [tabId]: number }
let statsDirty = false;
let statsFlushTimer = null;

async function ensureStateLoaded() {
  if (stateLoaded) return;
  const raw = await chrome.storage.local.get([
    "settings",
    "whitelist",
    "customDomains",
    "customCosmetic",
    "stats",
    // Legacy v1.0.0 keys for seamless migration
    "enabled",
    "blockedCount"
  ]);

  let settings = deepMergeSettings(raw.settings);
  let stats = normalizeStats(raw.stats);
  let migrated = false;

  // Migrate v1.0.0 storage keys if v2 keys are absent
  if (!raw.settings && typeof raw.enabled === "boolean") {
    settings.enabled = raw.enabled;
    migrated = true;
  }
  if (!raw.stats && typeof raw.blockedCount === "number" && raw.blockedCount > 0) {
    stats.totalBlocked = raw.blockedCount;
    migrated = true;
  }

  cachedSettings = settings;
  cachedWhitelist = Array.isArray(raw.whitelist)
    ? [...new Set(raw.whitelist.map(normalizeDomain).filter(Boolean))]
    : [];
  cachedCustomDomains = Array.isArray(raw.customDomains)
    ? [...new Set(raw.customDomains.map(normalizeDomain).filter(Boolean))]
    : [];
  cachedCustomCosmetic = Array.isArray(raw.customCosmetic) ? raw.customCosmetic : [];
  cachedStats = stats;

  // Rehydrate per-tab counts from session storage if available
  if (chrome.storage.session) {
    try {
      const sessionData = await chrome.storage.session.get({ tabCounts: {} });
      if (sessionData && sessionData.tabCounts && typeof sessionData.tabCounts === "object") {
        tabCounts = sessionData.tabCounts;
      }
    } catch {
      // Ignore session storage errors
    }
  }

  stateLoaded = true;

  if (migrated || !raw.settings || !raw.stats) {
    await chrome.storage.local.set({
      settings: cachedSettings,
      whitelist: cachedWhitelist,
      customDomains: cachedCustomDomains,
      customCosmetic: cachedCustomCosmetic,
      stats: cachedStats
    });
  }
}

function persistTabCountsSoon() {
  if (!chrome.storage.session) return;
  chrome.storage.session.set({ tabCounts }).catch(() => {});
}

function scheduleStatsFlush() {
  statsDirty = true;
  if (statsFlushTimer) return;
  statsFlushTimer = setTimeout(async () => {
    statsFlushTimer = null;
    if (!statsDirty) return;
    statsDirty = false;
    try {
      await chrome.storage.local.set({ stats: cachedStats });
    } catch {
      // Ignore transient storage write errors
    }
  }, 450);
}

async function flushStatsNow() {
  if (statsFlushTimer) {
    clearTimeout(statsFlushTimer);
    statsFlushTimer = null;
  }
  statsDirty = false;
  await chrome.storage.local.set({ stats: cachedStats });
}

async function syncStaticRulesets() {
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateEnabledRulesets) {
    return;
  }
  const enableIds = [];
  const disableIds = [];

  for (const [modKey, rulesetId] of Object.entries(RULESET_IDS)) {
    const shouldEnable = Boolean(cachedSettings.enabled && cachedSettings.modules[modKey]);
    if (shouldEnable) {
      enableIds.push(rulesetId);
    } else {
      disableIds.push(rulesetId);
    }
  }

  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: enableIds,
      disableRulesetIds: disableIds
    });
  } catch (err) {
    console.warn("[CleanWeb] updateEnabledRulesets error:", err);
  }
}

async function syncDynamicRules() {
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateDynamicRules) {
    return;
  }
  try {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = existing.map((r) => r.id);
    const addRules = [];

    // Whitelist rules (high priority 100)
    cachedWhitelist.forEach((domain, idx) => {
      const clean = normalizeDomain(domain);
      if (!clean || idx >= 4000) return;

      // 1. Allow all sub-requests within top/sub frames of this domain
      addRules.push({
        id: WHITELIST_FRAME_ID_BASE + idx,
        priority: 100,
        action: { type: "allowAllRequests" },
        condition: {
          urlFilter: `||${clean}^`,
          resourceTypes: ["main_frame", "sub_frame"]
        }
      });

      // 2. Allow subresources initiated by this domain (applies immediately even before reload)
      addRules.push({
        id: WHITELIST_INITIATOR_ID_BASE + idx,
        priority: 100,
        action: { type: "allow" },
        condition: {
          initiatorDomains: [clean],
          resourceTypes: SUBRESOURCE_TYPES
        }
      });
    });

    // Custom blocked domains (priority 50, active only when global protection is enabled)
    if (cachedSettings.enabled) {
      cachedCustomDomains.forEach((domain, idx) => {
        const clean = normalizeDomain(domain);
        if (!clean || idx >= 4000) return;
        addRules.push({
          id: CUSTOM_BLOCK_ID_BASE + idx,
          priority: 50,
          action: { type: "block" },
          condition: {
            requestDomains: [clean],
            resourceTypes: SUBRESOURCE_TYPES
          }
        });
      });
    }

    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds,
      addRules
    });
  } catch (err) {
    console.warn("[CleanWeb] updateDynamicRules error:", err);
  }
}

async function syncAllRules() {
  await syncStaticRulesets();
  await syncDynamicRules();
}

function formatBadgeCount(count) {
  if (!count || count <= 0) return "";
  if (count > 999) return "999+";
  return String(count);
}

async function updateTabBadgeAndIcon(tabId, tabUrl) {
  if (typeof tabId !== "number" || tabId < 0) return;
  try {
    let url = tabUrl;
    if (!url) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) return;
      url = tab.url || "";
    }
    const domain = extractDomainFromUrl(url);
    const isWhitelisted = Boolean(domain && isDomainInList(domain, cachedWhitelist));
    const isActive = Boolean(cachedSettings.enabled && !isWhitelisted);

    await chrome.action.setIcon({
      tabId,
      path: isActive ? ICON_ACTIVE : ICON_PAUSED
    });

    if (!cachedSettings.ui.showBadge) {
      await chrome.action.setBadgeText({ tabId, text: "" });
      return;
    }

    if (!cachedSettings.enabled) {
      await chrome.action.setBadgeText({ tabId, text: "OFF" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#52525b" });
      if (chrome.action.setBadgeTextColor) {
        await chrome.action.setBadgeTextColor({ tabId, color: "#ffffff" });
      }
      return;
    }

    if (isWhitelisted) {
      await chrome.action.setBadgeText({ tabId, text: "||" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#d97706" });
      if (chrome.action.setBadgeTextColor) {
        await chrome.action.setBadgeTextColor({ tabId, color: "#ffffff" });
      }
      return;
    }

    const count = tabCounts[tabId] || 0;
    await chrome.action.setBadgeText({ tabId, text: formatBadgeCount(count) });
    await chrome.action.setBadgeBackgroundColor({
      tabId,
      color: cachedSettings.ui.badgeColor || "#10b981"
    });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ tabId, color: "#ffffff" });
    }
  } catch {
    // Tab may have closed before badge update completed
  }
}

async function refreshAllTabBadges() {
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs.map((tab) => updateTabBadgeAndIcon(tab.id, tab.url)));
  } catch {
    // Ignore errors
  }
}

function recordBlockEvent({ tabId, category, domain, pageDomain, type, count = 1 }) {
  if (!cachedSettings.enabled) return;

  const today = getTodayString();
  if (cachedStats.todayDate !== today) {
    cachedStats.todayDate = today;
    cachedStats.todayBlocked = 0;
  }

  const safeCount = Math.max(1, Number(count) || 1);
  cachedStats.totalBlocked += safeCount;
  cachedStats.todayBlocked += safeCount;

  const cat = Object.prototype.hasOwnProperty.call(cachedStats.byCategory, category)
    ? category
    : "ads";
  cachedStats.byCategory[cat] = (cachedStats.byCategory[cat] || 0) + safeCount;

  if (cachedSettings.ui.logEnabled && domain) {
    const cleanDom = normalizeDomain(domain) || domain;
    cachedStats.topDomains[cleanDom] = (cachedStats.topDomains[cleanDom] || 0) + safeCount;

    // Keep topDomains map compact (max 200 entries)
    const keys = Object.keys(cachedStats.topDomains);
    if (keys.length > 220) {
      const sorted = keys
        .sort((a, b) => cachedStats.topDomains[b] - cachedStats.topDomains[a])
        .slice(0, 180);
      const trimmed = {};
      sorted.forEach((k) => {
        trimmed[k] = cachedStats.topDomains[k];
      });
      cachedStats.topDomains = trimmed;
    }

    cachedStats.recentLogs.unshift({
      time: Date.now(),
      domain: cleanDom,
      pageDomain: pageDomain || "",
      category: cat,
      type: type || "network"
    });
    if (cachedStats.recentLogs.length > 80) {
      cachedStats.recentLogs.length = 80;
    }
  }

  if (typeof tabId === "number" && tabId >= 0) {
    tabCounts[tabId] = (tabCounts[tabId] || 0) + safeCount;
    persistTabCountsSoon();
    updateTabBadgeAndIcon(tabId);
  }

  scheduleStatsFlush();
}

function resolveRuleCategory(rule) {
  if (!rule) return "ads";
  const rs = rule.rulesetId || "";
  if (rs === "ruleset_trackers") return "trackers";
  if (rs === "ruleset_popups") return "popups";
  if (rs === "ruleset_social") return "social";
  if (rs === "_dynamic") {
    if (rule.ruleId >= CUSTOM_BLOCK_ID_BASE) return "custom";
    return null; // Whitelist allow rule — do not count as blocked!
  }
  return "ads";
}

// Listen to matched DNR rules (available in unpacked/dev mode)
if (chrome.declarativeNetRequest && chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async (info) => {
    await ensureStateLoaded();
    if (!cachedSettings.enabled) return;

    const category = resolveRuleCategory(info.rule);
    if (!category) return; // Ignore allow/whitelist rules

    const req = info.request || {};
    const reqDomain = extractDomainFromUrl(req.url || "");
    const pageDomain = extractDomainFromUrl(req.initiator || "");

    // Do not count if initiator is whitelisted
    if (pageDomain && isDomainInList(pageDomain, cachedWhitelist)) return;

    recordBlockEvent({
      tabId: typeof req.tabId === "number" ? req.tabId : -1,
      category,
      domain: reqDomain || "unknown",
      pageDomain,
      type: req.type || "network",
      count: 1
    });
  });
}

// Lifecycle listeners
chrome.runtime.onInstalled.addListener(async () => {
  await ensureStateLoaded();
  await syncAllRules();
  await refreshAllTabBadges();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureStateLoaded();
  await syncAllRules();
  await refreshAllTabBadges();
});

// Tab lifecycle listeners
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await ensureStateLoaded();
  if (changeInfo.status === "loading" && changeInfo.url) {
    tabCounts[tabId] = 0;
    persistTabCountsSoon();
    updateTabBadgeAndIcon(tabId, changeInfo.url);
  } else if (changeInfo.status === "complete") {
    updateTabBadgeAndIcon(tabId, tab && tab.url);
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await ensureStateLoaded();
  updateTabBadgeAndIcon(tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (Object.prototype.hasOwnProperty.call(tabCounts, tabId)) {
    delete tabCounts[tabId];
    persistTabCountsSoon();
  }
});

// Message API for popup, options, and content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    await ensureStateLoaded();
    const type = message && message.type;

    switch (type) {
      case "GET_STATE": {
        const requestedTabId =
          typeof message.tabId === "number"
            ? message.tabId
            : sender && sender.tab
            ? sender.tab.id
            : -1;
        // Refresh today's counter rollover if date changed
        const today = getTodayString();
        if (cachedStats.todayDate !== today) {
          cachedStats.todayDate = today;
          cachedStats.todayBlocked = 0;
        }
        sendResponse({
          ok: true,
          settings: cachedSettings,
          whitelist: cachedWhitelist,
          customDomains: cachedCustomDomains,
          customCosmetic: cachedCustomCosmetic,
          stats: cachedStats,
          tabBlockedCount: requestedTabId >= 0 ? tabCounts[requestedTabId] || 0 : 0,
          ruleCounts: STATIC_RULE_COUNTS
        });
        break;
      }

      case "UPDATE_SETTINGS": {
        const patch = message.settings || {};
        cachedSettings = deepMergeSettings({
          ...cachedSettings,
          ...patch,
          modules: { ...cachedSettings.modules, ...(patch.modules || {}) },
          youtube: { ...cachedSettings.youtube, ...(patch.youtube || {}) },
          ui: { ...cachedSettings.ui, ...(patch.ui || {}) }
        });
        await chrome.storage.local.set({ settings: cachedSettings });
        await syncAllRules();
        await refreshAllTabBadges();
        sendResponse({ ok: true, settings: cachedSettings });
        break;
      }

      case "TOGGLE_SITE_WHITELIST": {
        const domain = normalizeDomain(message.domain || "");
        if (!domain) {
          sendResponse({ ok: false, error: "invalid_domain" });
          break;
        }
        const idx = cachedWhitelist.indexOf(domain);
        let whitelisted = false;
        if (idx >= 0) {
          cachedWhitelist.splice(idx, 1);
          whitelisted = false;
        } else {
          cachedWhitelist.unshift(domain);
          whitelisted = true;
        }
        await chrome.storage.local.set({ whitelist: cachedWhitelist });
        await syncDynamicRules();
        await refreshAllTabBadges();
        sendResponse({ ok: true, domain, whitelisted, whitelist: cachedWhitelist });
        break;
      }

      case "SET_WHITELIST": {
        const rawList = Array.isArray(message.whitelist) ? message.whitelist : [];
        cachedWhitelist = [...new Set(rawList.map(normalizeDomain).filter(Boolean))];
        await chrome.storage.local.set({ whitelist: cachedWhitelist });
        await syncDynamicRules();
        await refreshAllTabBadges();
        sendResponse({ ok: true, whitelist: cachedWhitelist });
        break;
      }

      case "SET_CUSTOM_DOMAINS": {
        const rawList = Array.isArray(message.customDomains) ? message.customDomains : [];
        cachedCustomDomains = [...new Set(rawList.map(normalizeDomain).filter(Boolean))];
        await chrome.storage.local.set({ customDomains: cachedCustomDomains });
        await syncDynamicRules();
        sendResponse({ ok: true, customDomains: cachedCustomDomains });
        break;
      }

      case "SET_CUSTOM_COSMETIC": {
        const rawList = Array.isArray(message.customCosmetic) ? message.customCosmetic : [];
        cachedCustomCosmetic = rawList
          .filter((item) => item && sanitizeCssSelector(item.selector))
          .map((item) => ({
            id: String(item.id || `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
            domain: item.domain === "*" ? "*" : normalizeDomain(item.domain) || "*",
            selector: sanitizeCssSelector(item.selector),
            enabled: item.enabled !== false,
            createdAt: Number(item.createdAt) || Date.now()
          }));
        await chrome.storage.local.set({ customCosmetic: cachedCustomCosmetic });
        sendResponse({ ok: true, customCosmetic: cachedCustomCosmetic });
        break;
      }

      case "ADD_COSMETIC_RULE": {
        const selector = sanitizeCssSelector(message.selector || "");
        const rawDomain = message.domain === "*" ? "*" : normalizeDomain(message.domain || "");
        if (!selector) {
          sendResponse({ ok: false, error: "invalid_selector" });
          break;
        }
        const domain = rawDomain || "*";
        const exists = cachedCustomCosmetic.some(
          (r) => r.domain === domain && r.selector === selector
        );
        if (!exists) {
          cachedCustomCosmetic.unshift({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            domain,
            selector,
            enabled: true,
            createdAt: Date.now()
          });
          await chrome.storage.local.set({ customCosmetic: cachedCustomCosmetic });
        }
        sendResponse({ ok: true, customCosmetic: cachedCustomCosmetic });
        break;
      }

      case "RECORD_CONTENT_BLOCK": {
        const tabId = sender && sender.tab ? sender.tab.id : -1;
        recordBlockEvent({
          tabId,
          category: message.category || "cosmetic",
          domain: message.domain || (sender && sender.tab ? extractDomainFromUrl(sender.tab.url) : ""),
          pageDomain: sender && sender.tab ? extractDomainFromUrl(sender.tab.url) : "",
          type: message.blockType || "cosmetic",
          count: message.count || 1
        });
        sendResponse({ ok: true });
        break;
      }

      case "RESET_STATS": {
        cachedStats = createDefaultStats();
        tabCounts = {};
        persistTabCountsSoon();
        await flushStatsNow();
        await refreshAllTabBadges();
        sendResponse({ ok: true, stats: cachedStats });
        break;
      }

      case "RESET_ALL": {
        cachedSettings = deepMergeSettings(DEFAULT_SETTINGS);
        cachedWhitelist = [];
        cachedCustomDomains = [];
        cachedCustomCosmetic = [];
        cachedStats = createDefaultStats();
        tabCounts = {};
        persistTabCountsSoon();
        await chrome.storage.local.set({
          settings: cachedSettings,
          whitelist: cachedWhitelist,
          customDomains: cachedCustomDomains,
          customCosmetic: cachedCustomCosmetic,
          stats: cachedStats
        });
        await syncAllRules();
        await refreshAllTabBadges();
        sendResponse({
          ok: true,
          settings: cachedSettings,
          whitelist: cachedWhitelist,
          customDomains: cachedCustomDomains,
          customCosmetic: cachedCustomCosmetic,
          stats: cachedStats
        });
        break;
      }

      case "IMPORT_CONFIG": {
        const payload = message.config;
        if (!payload || typeof payload !== "object") {
          sendResponse({ ok: false, error: "invalid_config" });
          break;
        }
        cachedSettings = deepMergeSettings(payload.settings);
        cachedWhitelist = Array.isArray(payload.whitelist)
          ? [...new Set(payload.whitelist.map(normalizeDomain).filter(Boolean))]
          : [];
        cachedCustomDomains = Array.isArray(payload.customDomains)
          ? [...new Set(payload.customDomains.map(normalizeDomain).filter(Boolean))]
          : [];
        cachedCustomCosmetic = Array.isArray(payload.customCosmetic)
          ? payload.customCosmetic
              .filter((r) => r && sanitizeCssSelector(r.selector))
              .map((r) => ({
                id: String(r.id || `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
                domain: r.domain === "*" ? "*" : normalizeDomain(r.domain) || "*",
                selector: sanitizeCssSelector(r.selector),
                enabled: r.enabled !== false,
                createdAt: Number(r.createdAt) || Date.now()
              }))
          : [];
        await chrome.storage.local.set({
          settings: cachedSettings,
          whitelist: cachedWhitelist,
          customDomains: cachedCustomDomains,
          customCosmetic: cachedCustomCosmetic
        });
        await syncAllRules();
        await refreshAllTabBadges();
        sendResponse({
          ok: true,
          settings: cachedSettings,
          whitelist: cachedWhitelist,
          customDomains: cachedCustomDomains,
          customCosmetic: cachedCustomCosmetic
        });
        break;
      }

      default:
        sendResponse({ ok: false, error: "unknown_message" });
    }
  })().catch((err) => {
    console.error("[CleanWeb] Message handler error:", err);
    sendResponse({ ok: false, error: String(err) });
  });

  return true; // Keep async channel open
});
