(function (root) {
  "use strict";

  const RULESET_IDS = {
    ads: "ruleset_ads",
    trackers: "ruleset_trackers",
    popups: "ruleset_popups",
    social: "ruleset_social"
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    modules: {
      ads: true,
      trackers: true,
      popups: true,
      social: false,
      cosmetic: true,
      youtube: true,
      cookies: false,
      annoyances: true
    },
    youtube: {
      autoSkip: true,
      muteAds: true,
      speedUpAds: true,
      hidePromos: true
    },
    ui: {
      theme: "dark", // "dark" | "light" | "system"
      language: "fr", // "fr" | "en"
      showBadge: true,
      badgeColor: "#10b981",
      compactPopup: false,
      logEnabled: true
    }
  };

  function getTodayString() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function createDefaultStats() {
    return {
      totalBlocked: 0,
      todayBlocked: 0,
      todayDate: getTodayString(),
      byCategory: {
        ads: 0,
        trackers: 0,
        popups: 0,
        social: 0,
        youtube: 0,
        cosmetic: 0,
        custom: 0
      },
      topDomains: {},
      recentLogs: []
    };
  }

  function deepMergeSettings(partial) {
    const src = partial && typeof partial === "object" ? partial : {};
    return {
      enabled: typeof src.enabled === "boolean" ? src.enabled : DEFAULT_SETTINGS.enabled,
      modules: {
        ...DEFAULT_SETTINGS.modules,
        ...(src.modules && typeof src.modules === "object" ? src.modules : {})
      },
      youtube: {
        ...DEFAULT_SETTINGS.youtube,
        ...(src.youtube && typeof src.youtube === "object" ? src.youtube : {})
      },
      ui: {
        ...DEFAULT_SETTINGS.ui,
        ...(src.ui && typeof src.ui === "object" ? src.ui : {})
      }
    };
  }

  function normalizeStats(partial) {
    const base = createDefaultStats();
    if (!partial || typeof partial !== "object") return base;
    const today = getTodayString();
    const sameDay = partial.todayDate === today;
    return {
      totalBlocked: Number.isFinite(partial.totalBlocked) ? Math.max(0, partial.totalBlocked) : 0,
      todayBlocked: sameDay && Number.isFinite(partial.todayBlocked) ? Math.max(0, partial.todayBlocked) : 0,
      todayDate: today,
      byCategory: {
        ...base.byCategory,
        ...(partial.byCategory && typeof partial.byCategory === "object" ? partial.byCategory : {})
      },
      topDomains:
        partial.topDomains && typeof partial.topDomains === "object" && !Array.isArray(partial.topDomains)
          ? { ...partial.topDomains }
          : {},
      recentLogs: Array.isArray(partial.recentLogs) ? partial.recentLogs.slice(0, 80) : []
    };
  }

  function normalizeDomain(raw) {
    if (typeof raw !== "string") return "";
    let cleaned = raw.trim().toLowerCase();
    if (!cleaned) return "";
    // Remove protocol if pasted as URL
    cleaned = cleaned.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    // Strip path, query, hash
    cleaned = cleaned.split(/[/?#]/)[0];
    // Strip port
    cleaned = cleaned.replace(/:\d+$/, "");
    // Strip leading wildcards or dots
    cleaned = cleaned.replace(/^\*+\.?/, "").replace(/^\.+|\.+$/g, "");
    // Strip leading www.
    cleaned = cleaned.replace(/^www\./, "");
    // Strict hostname check (ASCII letters, digits, hyphens, dots, at least one dot)
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) {
      return "";
    }
    return cleaned;
  }

  function extractDomainFromUrl(url) {
    if (!url || typeof url !== "string") return "";
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
      return normalizeDomain(parsed.hostname);
    } catch {
      return "";
    }
  }

  function isDomainInList(hostname, list) {
    if (!hostname || !Array.isArray(list) || list.length === 0) return false;
    const host = normalizeDomain(hostname);
    if (!host) return false;
    return list.some((entry) => {
      const item = normalizeDomain(entry);
      return item && (host === item || host.endsWith("." + item));
    });
  }

  function sanitizeCssSelector(selector) {
    if (typeof selector !== "string") return "";
    const trimmed = selector.trim();
    if (!trimmed || trimmed.length > 300) return "";
    // Reject rule-breaking characters
    if (/[{}<>@;]/.test(trimmed)) return "";
    return trimmed;
  }

  function formatNumber(n, lang) {
    const num = Number(n) || 0;
    try {
      return new Intl.NumberFormat(lang === "en" ? "en-US" : "fr-FR").format(num);
    } catch {
      return String(num);
    }
  }

  function formatBytesSaved(blockedCount) {
    // Average ad/tracker payload estimate (~42 KB per blocked request)
    const kb = (Number(blockedCount) || 0) * 42;
    if (kb < 1024) return `${kb} Ko`;
    const mb = kb / 1024;
    if (mb < 1024) return `${mb.toFixed(1)} Mo`;
    return `${(mb / 1024).toFixed(2)} Go`;
  }

  function formatBytesSavedLocalized(blockedCount, lang) {
    const kb = (Number(blockedCount) || 0) * 42;
    if (lang === "en") {
      if (kb < 1024) return `${kb} KB`;
      const mb = kb / 1024;
      if (mb < 1024) return `${mb.toFixed(1)} MB`;
      return `${(mb / 1024).toFixed(2)} GB`;
    }
    return formatBytesSaved(blockedCount);
  }

  function formatTimeSaved(blockedCount, lang) {
    // ~0.18s average page latency / ad overhead saved per blocked request
    const seconds = Math.round((Number(blockedCount) || 0) * 0.18);
    if (seconds < 60) return `${seconds} s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = (minutes / 60).toFixed(1);
    return lang === "en" ? `${hours} h` : `${hours} h`;
  }

  function applyTheme(theme) {
    const doc = typeof document !== "undefined" ? document.documentElement : null;
    if (!doc) return;
    let resolved = theme || "dark";
    if (resolved === "system" && typeof window !== "undefined" && window.matchMedia) {
      resolved = window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    doc.setAttribute("data-theme", resolved === "light" ? "light" : "dark");
  }

  root.CleanWebDefaults = {
    RULESET_IDS,
    DEFAULT_SETTINGS,
    getTodayString,
    createDefaultStats,
    deepMergeSettings,
    normalizeStats,
    normalizeDomain,
    extractDomainFromUrl,
    isDomainInList,
    sanitizeCssSelector,
    formatNumber,
    formatBytesSavedLocalized,
    formatTimeSaved,
    applyTheme
  };
})(typeof globalThis !== "undefined" ? globalThis : self);
