/* CleanWeb AdBlocker v2.0.0 — Options & Settings Controller */
(function () {
  "use strict";

  const {
    DEFAULT_SETTINGS,
    createDefaultStats,
    deepMergeSettings,
    normalizeDomain,
    sanitizeCssSelector,
    formatNumber,
    formatBytesSavedLocalized,
    formatTimeSaved,
    applyTheme,
    getTodayString
  } = globalThis.CleanWebDefaults;

  const { t, applyI18n } = globalThis.CleanWebI18n;

  let state = {
    settings: deepMergeSettings(DEFAULT_SETTINGS),
    whitelist: [],
    customDomains: [],
    customCosmetic: [],
    stats: createDefaultStats(),
    ruleCounts: { ads: 75, trackers: 50, popups: 30, social: 18 }
  };

  let whitelistFilter = "";
  let toastTimer = null;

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

  function showToast(text, isError = false) {
    const toast = document.getElementById("toast");
    const toastText = document.getElementById("toastText");
    if (!toast || !toastText) return;
    toastText.textContent = text;
    toast.classList.toggle("error", Boolean(isError));
    toast.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("show");
    }, 2400);
  }

  function setFormError(id, msg) {
    const el = document.getElementById(id);
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.add("visible");
    } else {
      el.textContent = "";
      el.classList.remove("visible");
    }
  }

  function switchTab(tabName) {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
    });
    document.querySelectorAll(".panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `tab-${tabName}`);
    });
  }

  function renderSidebar() {
    const lang = state.settings.ui.language || "fr";
    const enabled = state.settings.enabled;

    const logo = document.getElementById("sidebarLogo");
    const statusBox = document.getElementById("sidebarStatus");
    const statusText = document.getElementById("sidebarStatusText");

    logo.src = enabled ? "icons/logo.svg" : "icons/logo-paused.svg";
    statusBox.classList.toggle("paused", !enabled);
    statusText.textContent = enabled ? t("statusProtected", lang) : t("statusPaused", lang);

    document.getElementById("navWhitelistCount").textContent = String(state.whitelist.length);
    document.getElementById("navFiltersCount").textContent = String(
      state.customDomains.length + state.customCosmetic.length
    );
  }

  function renderProtection() {
    const { settings, ruleCounts } = state;

    document.getElementById("countAds").textContent = String(ruleCounts.ads || 75);
    document.getElementById("countTrackers").textContent = String(ruleCounts.trackers || 50);
    document.getElementById("countPopups").textContent = String(ruleCounts.popups || 30);
    document.getElementById("countSocial").textContent = String(ruleCounts.social || 18);

    const masterToggle = document.getElementById("optMasterEnabled");
    masterToggle.checked = Boolean(settings.enabled);
    document.getElementById("masterCard").classList.toggle("paused", !settings.enabled);

    document.querySelectorAll("[data-mod]").forEach((input) => {
      const mod = input.getAttribute("data-mod");
      input.checked = Boolean(settings.modules[mod]);
      input.disabled = !settings.enabled;
    });

    const ytEnabled = Boolean(settings.enabled && settings.modules.youtube);
    const ytGroup = document.getElementById("youtubeSubSection");
    ytGroup.classList.toggle("disabled-group", !ytEnabled);
    document.querySelectorAll("[data-yt]").forEach((input) => {
      const key = input.getAttribute("data-yt");
      input.checked = Boolean(settings.youtube[key]);
      input.disabled = !ytEnabled;
    });
  }

  function renderWhitelist() {
    const lang = state.settings.ui.language || "fr";
    const listEl = document.getElementById("whitelistList");
    const emptyEl = document.getElementById("whitelistEmpty");
    const clearBtn = document.getElementById("whitelistClearBtn");

    const filtered = state.whitelist.filter((d) =>
      whitelistFilter ? d.includes(whitelistFilter.toLowerCase()) : true
    );

    clearBtn.disabled = state.whitelist.length === 0;
    listEl.innerHTML = "";

    if (filtered.length === 0) {
      emptyEl.style.display = "block";
      return;
    }
    emptyEl.style.display = "none";

    filtered.forEach((domain) => {
      const row = document.createElement("div");
      row.className = "list-row";

      const left = document.createElement("div");
      left.className = "list-row-left";

      const badge = document.createElement("span");
      badge.className = "domain-badge";
      badge.textContent = domain.charAt(0).toUpperCase();

      const label = document.createElement("span");
      label.className = "list-domain mono";
      label.textContent = domain;

      left.append(badge, label);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn btn-sm";
      removeBtn.textContent = t("wlRemove", lang);
      removeBtn.addEventListener("click", async () => {
        const next = state.whitelist.filter((item) => item !== domain);
        const resp = await sendMsg({ type: "SET_WHITELIST", whitelist: next });
        if (resp && resp.ok) {
          state.whitelist = resp.whitelist;
          renderAll();
          showToast(t("wlRemoved", lang));
        }
      });

      row.append(left, removeBtn);
      listEl.appendChild(row);
    });
  }

  function renderCustomFilters() {
    const lang = state.settings.ui.language || "fr";

    // Custom blocked domains
    const domList = document.getElementById("customDomainList");
    const domEmpty = document.getElementById("customDomainEmpty");
    domList.innerHTML = "";

    if (state.customDomains.length === 0) {
      domEmpty.style.display = "block";
    } else {
      domEmpty.style.display = "none";
      state.customDomains.forEach((domain) => {
        const row = document.createElement("div");
        row.className = "list-row";

        const left = document.createElement("div");
        left.className = "list-row-left";

        const badge = document.createElement("span");
        badge.className = "domain-badge";
        badge.textContent = domain.charAt(0).toUpperCase();

        const label = document.createElement("span");
        label.className = "list-domain mono";
        label.textContent = domain;

        left.append(badge, label);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-sm btn-danger";
        delBtn.textContent = t("deleteBtn", lang);
        delBtn.addEventListener("click", async () => {
          const next = state.customDomains.filter((d) => d !== domain);
          const resp = await sendMsg({ type: "SET_CUSTOM_DOMAINS", customDomains: next });
          if (resp && resp.ok) {
            state.customDomains = resp.customDomains;
            renderAll();
            showToast(t("savedToast", lang));
          }
        });

        row.append(left, delBtn);
        domList.appendChild(row);
      });
    }

    // Custom cosmetic selectors
    const cosList = document.getElementById("customCosmeticList");
    const cosEmpty = document.getElementById("customCosmeticEmpty");
    cosList.innerHTML = "";

    if (state.customCosmetic.length === 0) {
      cosEmpty.style.display = "block";
    } else {
      cosEmpty.style.display = "none";
      state.customCosmetic.forEach((rule) => {
        const row = document.createElement("div");
        row.className = "list-row";

        const left = document.createElement("div");
        left.className = "list-row-left";

        const domTag = document.createElement("span");
        domTag.className = "domain-tag";
        domTag.textContent = rule.domain === "*" ? t("cfAllSites", lang) : rule.domain;

        const selPill = document.createElement("span");
        selPill.className = "selector-pill mono";
        selPill.textContent = rule.selector;
        selPill.title = rule.selector;

        left.append(domTag, selPill);

        const actions = document.createElement("div");
        actions.className = "list-row-actions";

        const sw = document.createElement("label");
        sw.className = "cw-switch";
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.checked = rule.enabled !== false;
        chk.addEventListener("change", async () => {
          const next = state.customCosmetic.map((r) =>
            r.id === rule.id ? { ...r, enabled: chk.checked } : r
          );
          const resp = await sendMsg({ type: "SET_CUSTOM_COSMETIC", customCosmetic: next });
          if (resp && resp.ok) {
            state.customCosmetic = resp.customCosmetic;
            showToast(t("savedToast", lang));
          }
        });
        const slider = document.createElement("span");
        slider.className = "cw-switch-slider";
        sw.append(chk, slider);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-sm btn-danger";
        delBtn.textContent = t("deleteBtn", lang);
        delBtn.addEventListener("click", async () => {
          const next = state.customCosmetic.filter((r) => r.id !== rule.id);
          const resp = await sendMsg({ type: "SET_CUSTOM_COSMETIC", customCosmetic: next });
          if (resp && resp.ok) {
            state.customCosmetic = resp.customCosmetic;
            renderAll();
            showToast(t("savedToast", lang));
          }
        });

        actions.append(sw, delBtn);
        row.append(left, actions);
        cosList.appendChild(row);
      });
    }
  }

  function renderStats() {
    const lang = state.settings.ui.language || "fr";
    const stats = state.stats || createDefaultStats();

    document.getElementById("statTotal").textContent = formatNumber(stats.totalBlocked, lang);
    document.getElementById("statToday").textContent = formatNumber(stats.todayBlocked, lang);
    document.getElementById("statBandwidth").textContent = formatBytesSavedLocalized(
      stats.totalBlocked,
      lang
    );
    document.getElementById("statTime").textContent = formatTimeSaved(stats.totalBlocked, lang);

    // Category Breakdown
    const catDefs = [
      { key: "ads", label: t("catAds", lang), color: "#10b981" },
      { key: "trackers", label: t("catTrackers", lang), color: "#0ea5e9" },
      { key: "youtube", label: t("catYoutube", lang), color: "#ef4444" },
      { key: "popups", label: t("catPopups", lang), color: "#f59e0b" },
      { key: "cosmetic", label: t("catCosmetic", lang), color: "#14b8a6" },
      { key: "social", label: t("catSocial", lang), color: "#64748b" },
      { key: "custom", label: t("catCustom", lang), color: "#84cc16" }
    ];

    const byCat = stats.byCategory || {};
    const maxCat = Math.max(1, ...catDefs.map((c) => byCat[c.key] || 0));
    const catWrap = document.getElementById("categoryBars");
    catWrap.innerHTML = "";

    const totalCatSum = catDefs.reduce((acc, c) => acc + (byCat[c.key] || 0), 0);
    if (totalCatSum === 0) {
      catWrap.innerHTML = `<div class="empty-state-desc">${t("stNoData", lang)}</div>`;
    } else {
      catDefs.forEach((c) => {
        const val = byCat[c.key] || 0;
        const pct = Math.round((val / maxCat) * 100);
        const row = document.createElement("div");
        row.className = "bar-row";
        row.innerHTML = `
          <div class="bar-meta">
            <span class="bar-name"></span>
            <span class="bar-count tabular"></span>
          </div>
          <div class="bar-track"><div class="bar-fill"></div></div>
        `;
        row.querySelector(".bar-name").textContent = c.label;
        row.querySelector(".bar-count").textContent = formatNumber(val, lang);
        const fill = row.querySelector(".bar-fill");
        fill.style.width = `${Math.max(val > 0 ? 4 : 0, pct)}%`;
        fill.style.backgroundColor = c.color;
        catWrap.appendChild(row);
      });
    }

    // Top Blocked Domains
    const topWrap = document.getElementById("topDomainsList");
    topWrap.innerHTML = "";
    const entries = Object.entries(stats.topDomains || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7);

    if (entries.length === 0) {
      topWrap.innerHTML = `<div class="empty-state-desc">${t("stNoData", lang)}</div>`;
    } else {
      const maxDom = Math.max(1, entries[0][1]);
      entries.forEach(([dom, cnt]) => {
        const pct = Math.round((cnt / maxDom) * 100);
        const row = document.createElement("div");
        row.className = "bar-row";
        row.innerHTML = `
          <div class="bar-meta">
            <span class="bar-name mono"></span>
            <span class="bar-count tabular"></span>
          </div>
          <div class="bar-track"><div class="bar-fill"></div></div>
        `;
        row.querySelector(".bar-name").textContent = dom;
        row.querySelector(".bar-count").textContent = formatNumber(cnt, lang);
        row.querySelector(".bar-fill").style.width = `${Math.max(4, pct)}%`;
        topWrap.appendChild(row);
      });
    }

    // Recent Logs
    const logBody = document.getElementById("recentLogBody");
    logBody.innerHTML = "";
    const logs = Array.isArray(stats.recentLogs) ? stats.recentLogs.slice(0, 25) : [];

    if (logs.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 4;
      td.style.textAlign = "center";
      td.style.color = "var(--text-secondary)";
      td.style.padding = "20px";
      td.textContent = t("stNoData", lang);
      tr.appendChild(td);
      logBody.appendChild(tr);
    } else {
      logs.forEach((entry) => {
        const tr = document.createElement("tr");
        const timeStr = new Date(entry.time).toLocaleTimeString(lang === "en" ? "en-US" : "fr-FR", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit"
        });
        const tdTime = document.createElement("td");
        tdTime.className = "tabular";
        tdTime.style.color = "var(--text-secondary)";
        tdTime.textContent = timeStr;

        const tdDom = document.createElement("td");
        tdDom.className = "mono";
        tdDom.textContent = entry.domain || "—";

        const tdPage = document.createElement("td");
        tdPage.className = "mono";
        tdPage.style.color = "var(--text-secondary)";
        tdPage.textContent = entry.pageDomain || "—";

        const tdCat = document.createElement("td");
        const pill = document.createElement("span");
        pill.className = `cat-pill ${entry.category || "ads"}`;
        const catKey = "cat" + (entry.category || "ads").charAt(0).toUpperCase() + (entry.category || "ads").slice(1);
        pill.textContent = t(catKey, lang);
        tdCat.appendChild(pill);

        tr.append(tdTime, tdDom, tdPage, tdCat);
        logBody.appendChild(tr);
      });
    }
  }

  function renderPreferences() {
    const ui = state.settings.ui;

    document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-theme-choice") === ui.theme);
    });

    document.getElementById("prefLangSelect").value = ui.language || "fr";
    document.getElementById("prefShowBadge").checked = Boolean(ui.showBadge);
    document.getElementById("prefCompactPopup").checked = Boolean(ui.compactPopup);
    document.getElementById("prefLogEnabled").checked = Boolean(ui.logEnabled);

    document.querySelectorAll("#badgeSwatches .swatch").forEach((sw) => {
      sw.classList.toggle("active", sw.getAttribute("data-color") === (ui.badgeColor || "#10b981"));
    });
  }

  function renderAll() {
    const lang = state.settings.ui.language || "fr";
    applyI18n(lang);
    applyTheme(state.settings.ui.theme);
    renderSidebar();
    renderProtection();
    renderWhitelist();
    renderCustomFilters();
    renderStats();
    renderPreferences();
  }

  async function patchSettings(patch) {
    const resp = await sendMsg({ type: "UPDATE_SETTINGS", settings: patch });
    if (resp && resp.ok) {
      state.settings = deepMergeSettings(resp.settings);
      renderAll();
      showToast(t("savedToast", state.settings.ui.language));
    }
  }

  function bindEvents() {
    // Sidebar tab navigation
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchTab(btn.getAttribute("data-tab"));
      });
    });

    // Master switch
    document.getElementById("optMasterEnabled").addEventListener("change", (e) => {
      patchSettings({ enabled: e.target.checked });
    });

    // Module toggles
    document.querySelectorAll("[data-mod]").forEach((input) => {
      input.addEventListener("change", () => {
        const mod = input.getAttribute("data-mod");
        patchSettings({ modules: { [mod]: input.checked } });
      });
    });

    // YouTube sub-options
    document.querySelectorAll("[data-yt]").forEach((input) => {
      input.addEventListener("change", () => {
        const key = input.getAttribute("data-yt");
        patchSettings({ youtube: { [key]: input.checked } });
      });
    });

    // Whitelist form
    document.getElementById("whitelistForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const lang = state.settings.ui.language;
      const input = document.getElementById("whitelistInput");
      const domain = normalizeDomain(input.value);
      if (!domain) {
        setFormError("whitelistError", t("wlInvalidDomain", lang));
        return;
      }
      if (state.whitelist.includes(domain)) {
        setFormError("whitelistError", t("wlAlreadyExists", lang));
        return;
      }
      setFormError("whitelistError", "");
      const next = [domain, ...state.whitelist];
      const resp = await sendMsg({ type: "SET_WHITELIST", whitelist: next });
      if (resp && resp.ok) {
        state.whitelist = resp.whitelist;
        input.value = "";
        renderAll();
        showToast(t("wlAdded", lang));
      }
    });

    document.getElementById("whitelistSearch").addEventListener("input", (e) => {
      whitelistFilter = e.target.value.trim();
      renderWhitelist();
    });

    document.getElementById("whitelistClearBtn").addEventListener("click", async () => {
      if (state.whitelist.length === 0) return;
      const resp = await sendMsg({ type: "SET_WHITELIST", whitelist: [] });
      if (resp && resp.ok) {
        state.whitelist = [];
        renderAll();
        showToast(t("savedToast", state.settings.ui.language));
      }
    });

    // Custom blocked domains form
    document.getElementById("customDomainForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const lang = state.settings.ui.language;
      const input = document.getElementById("customDomainInput");
      const domain = normalizeDomain(input.value);
      if (!domain) {
        setFormError("customDomainError", t("wlInvalidDomain", lang));
        return;
      }
      if (state.customDomains.includes(domain)) {
        setFormError("customDomainError", t("wlAlreadyExists", lang));
        return;
      }
      setFormError("customDomainError", "");
      const next = [domain, ...state.customDomains];
      const resp = await sendMsg({ type: "SET_CUSTOM_DOMAINS", customDomains: next });
      if (resp && resp.ok) {
        state.customDomains = resp.customDomains;
        input.value = "";
        renderAll();
        showToast(t("cfDomainAdded", lang));
      }
    });

    // Custom cosmetic form
    document.getElementById("customCosmeticForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const lang = state.settings.ui.language;
      const domInput = document.getElementById("cosmeticDomainInput");
      const selInput = document.getElementById("cosmeticSelectorInput");
      const rawDom = domInput.value.trim();
      const domain = !rawDom || rawDom === "*" ? "*" : normalizeDomain(rawDom);
      const selector = sanitizeCssSelector(selInput.value);

      if (!domain) {
        setFormError("customCosmeticError", t("wlInvalidDomain", lang));
        return;
      }
      if (!selector) {
        setFormError("customCosmeticError", t("cfInvalidSelector", lang));
        return;
      }
      setFormError("customCosmeticError", "");

      const resp = await sendMsg({
        type: "ADD_COSMETIC_RULE",
        domain,
        selector
      });
      if (resp && resp.ok) {
        state.customCosmetic = resp.customCosmetic;
        domInput.value = "";
        selInput.value = "";
        renderAll();
        showToast(t("cfCosmeticAdded", lang));
      }
    });

    // Reset stats
    document.getElementById("resetStatsBtn").addEventListener("click", async () => {
      const lang = state.settings.ui.language;
      if (!window.confirm(t("stConfirmResetStats", lang))) return;
      const resp = await sendMsg({ type: "RESET_STATS" });
      if (resp && resp.ok) {
        state.stats = resp.stats;
        renderAll();
        showToast(t("stStatsCleared", lang));
      }
    });

    // Preferences: Theme
    document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        patchSettings({ ui: { theme: btn.getAttribute("data-theme-choice") } });
      });
    });

    // Preferences: Language
    document.getElementById("prefLangSelect").addEventListener("change", (e) => {
      patchSettings({ ui: { language: e.target.value } });
    });

    // Preferences: Badge color swatches
    document.querySelectorAll("#badgeSwatches .swatch").forEach((sw) => {
      sw.addEventListener("click", () => {
        patchSettings({ ui: { badgeColor: sw.getAttribute("data-color") } });
      });
    });

    // Preferences: Toggles
    document.getElementById("prefShowBadge").addEventListener("change", (e) => {
      patchSettings({ ui: { showBadge: e.target.checked } });
    });
    document.getElementById("prefCompactPopup").addEventListener("change", (e) => {
      patchSettings({ ui: { compactPopup: e.target.checked } });
    });
    document.getElementById("prefLogEnabled").addEventListener("change", (e) => {
      patchSettings({ ui: { logEnabled: e.target.checked } });
    });

    // Export JSON
    document.getElementById("exportConfigBtn").addEventListener("click", () => {
      const lang = state.settings.ui.language;
      const payload = {
        app: "CleanWeb AdBlocker",
        version: "2.0.0",
        exportedAt: new Date().toISOString(),
        settings: state.settings,
        whitelist: state.whitelist,
        customDomains: state.customDomains,
        customCosmetic: state.customCosmetic
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cleanweb-config-${getTodayString()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(t("prefExportDone", lang));
    });

    // Import JSON
    const fileInput = document.getElementById("importFileInput");
    document.getElementById("importConfigBtn").addEventListener("click", () => {
      fileInput.value = "";
      fileInput.click();
    });
    fileInput.addEventListener("change", async () => {
      const lang = state.settings.ui.language;
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const resp = await sendMsg({ type: "IMPORT_CONFIG", config: parsed });
        if (resp && resp.ok) {
          state.settings = deepMergeSettings(resp.settings);
          state.whitelist = resp.whitelist || [];
          state.customDomains = resp.customDomains || [];
          state.customCosmetic = resp.customCosmetic || [];
          renderAll();
          showToast(t("prefImportDone", lang));
        } else {
          showToast(t("prefImportError", lang), true);
        }
      } catch {
        showToast(t("prefImportError", lang), true);
      }
    });

    // Reset All
    document.getElementById("resetAllBtn").addEventListener("click", async () => {
      const lang = state.settings.ui.language;
      if (!window.confirm(t("prefConfirmResetAll", lang))) return;
      const resp = await sendMsg({ type: "RESET_ALL" });
      if (resp && resp.ok) {
        state.settings = deepMergeSettings(resp.settings);
        state.whitelist = resp.whitelist || [];
        state.customDomains = resp.customDomains || [];
        state.customCosmetic = resp.customCosmetic || [];
        state.stats = resp.stats || createDefaultStats();
        renderAll();
        showToast(t("prefResetDone", lang));
      }
    });
  }

  async function loadState() {
    const resp = await sendMsg({ type: "GET_STATE" });
    if (resp && resp.ok) {
      state.settings = deepMergeSettings(resp.settings);
      state.whitelist = resp.whitelist || [];
      state.customDomains = resp.customDomains || [];
      state.customCosmetic = resp.customCosmetic || [];
      state.stats = resp.stats || createDefaultStats();
      state.ruleCounts = resp.ruleCounts || state.ruleCounts;
    }
    renderAll();
  }

  if (chrome && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(() => {
      loadState();
    });
  }

  bindEvents();
  loadState();
})();
