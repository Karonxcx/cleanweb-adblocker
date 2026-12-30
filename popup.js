/* CleanWeb AdBlocker v2.0.0 — Popup Controller */
(function () {
  "use strict";

  const {
    DEFAULT_SETTINGS,
    deepMergeSettings,
    extractDomainFromUrl,
    isDomainInList,
    formatNumber,
    formatBytesSavedLocalized,
    applyTheme
  } = globalThis.CleanWebDefaults;

  const { t, applyI18n } = globalThis.CleanWebI18n;

  const els = {
    brandLogo: document.getElementById("brandLogo"),
    brandStatus: document.getElementById("brandStatus"),
    statusText: document.getElementById("statusText"),
    themeBtn: document.getElementById("themeBtn"),
    themeIconSun: document.getElementById("themeIconSun"),
    themeIconMoon: document.getElementById("themeIconMoon"),
    openOptionsIconBtn: document.getElementById("openOptionsIconBtn"),
    openOptionsBtn: document.getElementById("openOptionsBtn"),
    powerBtn: document.getElementById("powerBtn"),
    siteDomain: document.getElementById("siteDomain"),
    siteToggleBtn: document.getElementById("siteToggleBtn"),
    siteToggleLabel: document.getElementById("siteToggleLabel"),
    reloadBanner: document.getElementById("reloadBanner"),
    reloadBtn: document.getElementById("reloadBtn"),
    pageCount: document.getElementById("pageCount"),
    todayCount: document.getElementById("todayCount"),
    totalCount: document.getElementById("totalCount"),
    savedBadge: document.getElementById("savedBadge"),
    pickerBtn: document.getElementById("pickerBtn"),
    chips: Array.from(document.querySelectorAll(".filter-chip"))
  };

  let state = {
    settings: deepMergeSettings(DEFAULT_SETTINGS),
    whitelist: [],
    stats: { totalBlocked: 0, todayBlocked: 0 },
    tabBlockedCount: 0,
    activeTabId: -1,
    activeDomain: ""
  };

  function sendMsg(payload) {
    return new Promise((resolve) => {
      if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve({ ok: false });
        return;
      }
      chrome.runtime.sendMessage(payload, (resp) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false });
          return;
        }
        resolve(resp || { ok: false });
      });
    });
  }

  function updateThemeIcons() {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    els.themeIconSun.style.display = isLight ? "none" : "block";
    els.themeIconMoon.style.display = isLight ? "block" : "none";
  }

  function render() {
    const { settings, whitelist, stats, tabBlockedCount, activeDomain } = state;
    const lang = settings.ui.language || "fr";
    applyI18n(lang);
    applyTheme(settings.ui.theme);
    updateThemeIcons();

    document.body.classList.toggle("compact", Boolean(settings.ui.compactPopup));

    const isWhitelisted = Boolean(activeDomain && isDomainInList(activeDomain, whitelist));
    const isProtected = Boolean(settings.enabled && !isWhitelisted);

    // Logo & Status Header
    els.brandLogo.src = isProtected ? "icons/logo.svg" : "icons/logo-paused.svg";
    els.brandStatus.classList.remove("paused", "whitelisted");

    if (!settings.enabled) {
      els.brandStatus.classList.add("paused");
      els.statusText.textContent = t("statusPaused", lang);
    } else if (isWhitelisted) {
      els.brandStatus.classList.add("whitelisted");
      els.statusText.textContent = t("statusWhitelisted", lang);
    } else {
      els.statusText.textContent = t("statusProtected", lang);
    }

    // Power Button
    els.powerBtn.classList.remove("paused", "whitelisted");
    els.powerBtn.setAttribute("aria-pressed", String(settings.enabled));
    if (!settings.enabled) {
      els.powerBtn.classList.add("paused");
      els.powerBtn.title = t("popupPowerOff", lang);
    } else if (isWhitelisted) {
      els.powerBtn.classList.add("whitelisted");
      els.powerBtn.title = t("popupPowerOn", lang);
    } else {
      els.powerBtn.title = t("popupPowerOn", lang);
    }

    // Current Site Card
    if (activeDomain) {
      els.siteDomain.textContent = activeDomain;
      els.siteDomain.classList.remove("internal");
      els.siteToggleBtn.disabled = !settings.enabled;
      els.siteToggleBtn.classList.toggle("whitelisted", isWhitelisted);
      els.siteToggleLabel.textContent = isWhitelisted
        ? t("popupResumeSite", lang)
        : t("popupPauseSite", lang);
      els.pickerBtn.disabled = !isProtected;
    } else {
      els.siteDomain.textContent = t("statusInternalPage", lang);
      els.siteDomain.classList.add("internal");
      els.siteToggleBtn.disabled = true;
      els.siteToggleBtn.classList.remove("whitelisted");
      els.siteToggleLabel.textContent = t("popupPauseSite", lang);
      els.pickerBtn.disabled = true;
      els.pickerBtn.title = t("popupPickerUnavailable", lang);
    }

    // Stats Counters
    els.pageCount.textContent = formatNumber(tabBlockedCount, lang);
    els.todayCount.textContent = formatNumber(stats.todayBlocked || 0, lang);
    els.totalCount.textContent = formatNumber(stats.totalBlocked || 0, lang);
    els.savedBadge.textContent = formatBytesSavedLocalized(stats.totalBlocked || 0, lang);

    // Quick Filter Chips
    els.chips.forEach((chip) => {
      const mod = chip.getAttribute("data-module");
      const active = Boolean(settings.enabled && settings.modules[mod]);
      chip.classList.toggle("active", active);
      chip.setAttribute("aria-pressed", String(active));
    });
  }

  async function init() {
    // Get active tab first
    if (chrome && chrome.tabs && chrome.tabs.query) {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tabs && tabs[0]) {
          state.activeTabId = typeof tabs[0].id === "number" ? tabs[0].id : -1;
          state.activeDomain = extractDomainFromUrl(tabs[0].url || "");
        }
      } catch {
        // Ignore if running in standalone preview
      }
    }

    const resp = await sendMsg({ type: "GET_STATE", tabId: state.activeTabId });
    if (resp && resp.ok) {
      state.settings = deepMergeSettings(resp.settings);
      state.whitelist = resp.whitelist || [];
      state.stats = resp.stats || state.stats;
      state.tabBlockedCount = resp.tabBlockedCount || 0;
    }
    render();
  }

  // Event Handlers
  els.powerBtn.addEventListener("click", async () => {
    const nextEnabled = !state.settings.enabled;
    const resp = await sendMsg({
      type: "UPDATE_SETTINGS",
      settings: { enabled: nextEnabled }
    });
    if (resp && resp.ok) {
      state.settings = deepMergeSettings(resp.settings);
      if (state.activeDomain) els.reloadBanner.classList.add("visible");
      render();
    }
  });

  els.siteToggleBtn.addEventListener("click", async () => {
    if (!state.activeDomain) return;
    const resp = await sendMsg({
      type: "TOGGLE_SITE_WHITELIST",
      domain: state.activeDomain
    });
    if (resp && resp.ok) {
      state.whitelist = resp.whitelist || [];
      els.reloadBanner.classList.add("visible");
      render();
    }
  });

  els.reloadBtn.addEventListener("click", () => {
    if (state.activeTabId >= 0 && chrome && chrome.tabs && chrome.tabs.reload) {
      chrome.tabs.reload(state.activeTabId);
      els.reloadBanner.classList.remove("visible");
    }
  });

  els.chips.forEach((chip) => {
    chip.addEventListener("click", async () => {
      const mod = chip.getAttribute("data-module");
      if (!mod) return;
      const nextVal = !state.settings.modules[mod];
      const resp = await sendMsg({
        type: "UPDATE_SETTINGS",
        settings: {
          enabled: true,
          modules: { [mod]: nextVal }
        }
      });
      if (resp && resp.ok) {
        state.settings = deepMergeSettings(resp.settings);
        render();
      }
    });
  });

  els.themeBtn.addEventListener("click", async () => {
    const currentIsLight = document.documentElement.getAttribute("data-theme") === "light";
    const nextTheme = currentIsLight ? "dark" : "light";
    const resp = await sendMsg({
      type: "UPDATE_SETTINGS",
      settings: { ui: { theme: nextTheme } }
    });
    if (resp && resp.ok) {
      state.settings = deepMergeSettings(resp.settings);
      render();
    }
  });

  const openOptions = () => {
    if (chrome && chrome.runtime && chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open("options.html", "_blank");
    }
  };

  els.openOptionsIconBtn.addEventListener("click", openOptions);
  els.openOptionsBtn.addEventListener("click", openOptions);

  els.pickerBtn.addEventListener("click", () => {
    if (state.activeTabId < 0 || !chrome || !chrome.tabs || !chrome.tabs.sendMessage) return;
    chrome.tabs.sendMessage(state.activeTabId, { type: "START_ELEMENT_PICKER" }, () => {
      if (!chrome.runtime.lastError) {
        window.close();
      }
    });
  });

  // Live updates if stats or settings change while popup is open
  if (chrome && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(async () => {
      const resp = await sendMsg({ type: "GET_STATE", tabId: state.activeTabId });
      if (resp && resp.ok) {
        state.settings = deepMergeSettings(resp.settings);
        state.whitelist = resp.whitelist || [];
        state.stats = resp.stats || state.stats;
        state.tabBlockedCount = resp.tabBlockedCount || 0;
        render();
      }
    });
  }

  init();
})();
