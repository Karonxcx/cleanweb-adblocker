/* CleanWeb AdBlocker v2.0.0 — Content Script
   Handles modular cosmetic classes, custom CSS rules, smart YouTube ad handling,
   and an isolated Shadow-DOM Visual Element Picker. */
(function () {
  "use strict";

  const {
    DEFAULT_SETTINGS,
    deepMergeSettings,
    normalizeDomain,
    isDomainInList,
    sanitizeCssSelector
  } = globalThis.CleanWebDefaults;

  const currentHost = normalizeDomain(window.location.hostname || "");
  const isYouTube = currentHost === "youtube.com" || currentHost.endsWith(".youtube.com");

  let settings = deepMergeSettings(DEFAULT_SETTINGS);
  let whitelist = [];
  let customCosmetic = [];
  let isSiteActive = true;

  const CUSTOM_STYLE_ID = "cleanweb-custom-cosmetic-style";
  const countedElements = new WeakSet();
  let cosmeticScanTimer = null;

  // Cosmetic selectors to count when hidden
  const COSMETIC_COUNT_SELECTOR = [
    "ins.adsbygoogle",
    "[id^='google_ads_iframe']",
    "[id^='div-gpt-ad']",
    "[data-ad-slot]",
    ".taboola-widget",
    ".OUTBRAIN",
    "ytd-ad-slot-renderer",
    "ytd-in-feed-ad-layout-renderer",
    "ytd-display-ad-renderer",
    "ytd-promoted-sparkles-web-renderer",
    "#masthead-ad"
  ].join(",");

  function computeSiteActive() {
    if (!settings.enabled) return false;
    if (currentHost && isDomainInList(currentHost, whitelist)) return false;
    return true;
  }

  function applyDocumentClasses() {
    const root = document.documentElement;
    if (!root) return;
    isSiteActive = computeSiteActive();

    const active = isSiteActive;
    root.classList.toggle("cleanweb-adblock-active", active);
    root.classList.toggle("cleanweb-cosmetic-active", active && Boolean(settings.modules.cosmetic));
    root.classList.toggle(
      "cleanweb-youtube-active",
      active && isYouTube && Boolean(settings.modules.youtube && settings.youtube.hidePromos)
    );
    root.classList.toggle("cleanweb-cookies-active", active && Boolean(settings.modules.cookies));
    root.classList.toggle("cleanweb-annoyances-active", active && Boolean(settings.modules.annoyances));

    applyCustomCosmeticStyles();
  }

  function applyCustomCosmeticStyles() {
    let styleEl = document.getElementById(CUSTOM_STYLE_ID);

    if (!isSiteActive || !settings.modules.cosmetic) {
      if (styleEl) styleEl.remove();
      return;
    }

    const activeSelectors = customCosmetic
      .filter((rule) => {
        if (!rule || rule.enabled === false) return false;
        const cleanSel = sanitizeCssSelector(rule.selector);
        if (!cleanSel) return false;
        if (rule.domain === "*") return true;
        return currentHost && (currentHost === rule.domain || currentHost.endsWith("." + rule.domain));
      })
      .map((rule) => sanitizeCssSelector(rule.selector));

    if (activeSelectors.length === 0) {
      if (styleEl) styleEl.remove();
      return;
    }

    const cssText = activeSelectors
      .map((sel) => `${sel} { display: none !important; visibility: hidden !important; }`)
      .join("\n");

    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = CUSTOM_STYLE_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    if (styleEl.textContent !== cssText) {
      styleEl.textContent = cssText;
    }
  }

  function safeSendMessage(payload, callback) {
    try {
      if (!chrome || !chrome.runtime || !chrome.runtime.id) return;
      if (callback) {
        chrome.runtime.sendMessage(payload, (resp) => {
          if (chrome.runtime.lastError) return;
          callback(resp);
        });
      } else {
        const res = chrome.runtime.sendMessage(payload);
        if (res && typeof res.catch === "function") res.catch(() => {});
      }
    } catch {
      // Extension context invalidated on reload
    }
  }

  function scanCosmeticBlocks() {
    if (!isSiteActive || !settings.modules.cosmetic || !document.body) return;
    let newlyHidden = 0;
    try {
      const nodes = document.querySelectorAll(COSMETIC_COUNT_SELECTOR);
      nodes.forEach((el) => {
        if (!countedElements.has(el)) {
          countedElements.add(el);
          newlyHidden += 1;
        }
      });
    } catch {
      // Ignore selector errors
    }

    if (newlyHidden > 0) {
      safeSendMessage({
        type: "RECORD_CONTENT_BLOCK",
        category: isYouTube ? "youtube" : "cosmetic",
        domain: currentHost,
        blockType: "cosmetic",
        count: newlyHidden
      });
    }
  }

  function scheduleCosmeticScan() {
    if (cosmeticScanTimer) return;
    cosmeticScanTimer = setTimeout(() => {
      cosmeticScanTimer = null;
      scanCosmeticBlocks();
    }, 900);
  }

  // Load initial state
  chrome.storage.local.get(["settings", "whitelist", "customCosmetic"], (data) => {
    settings = deepMergeSettings(data.settings);
    whitelist = Array.isArray(data.whitelist) ? data.whitelist : [];
    customCosmetic = Array.isArray(data.customCosmetic) ? data.customCosmetic : [];
    applyDocumentClasses();
    scheduleCosmeticScan();
  });

  // Live react to settings/whitelist/custom cosmetic changes
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.settings) {
      settings = deepMergeSettings(changes.settings.newValue);
    }
    if (changes.whitelist) {
      whitelist = Array.isArray(changes.whitelist.newValue) ? changes.whitelist.newValue : [];
    }
    if (changes.customCosmetic) {
      customCosmetic = Array.isArray(changes.customCosmetic.newValue)
        ? changes.customCosmetic.newValue
        : [];
    }
    applyDocumentClasses();
  });

  // Observe DOM additions for cosmetic counting
  if (typeof MutationObserver !== "undefined") {
    const startObserver = () => {
      if (!document.documentElement) return;
      const docObserver = new MutationObserver(() => {
        if (isSiteActive && settings.modules.cosmetic) {
          scheduleCosmeticScan();
        }
      });
      docObserver.observe(document.documentElement, { childList: true, subtree: true });
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => {
        scanCosmeticBlocks();
        startObserver();
      });
    } else {
      scanCosmeticBlocks();
      startObserver();
    }
  }

  /* =========================================================================
     Smart YouTube Video Ad Handler (Restores Audio Mute & Playback Speed!)
     ========================================================================= */
  if (isYouTube) {
    let wasAdPlaying = false;
    let savedMuted = false;
    let savedPlaybackRate = 1;
    let lastCountedAdTime = 0;

    const SKIP_SELECTORS = [
      ".ytp-skip-ad-button",
      ".ytp-ad-skip-button-modern",
      ".ytp-ad-skip-button",
      "button[id^='skip-button']",
      ".ytp-ad-skip-button-slot button"
    ];

    const handleYouTubeAds = () => {
      if (!isSiteActive || !settings.modules.youtube) {
        if (wasAdPlaying) restoreVideoState();
        return;
      }

      const player = document.querySelector(".html5-video-player");
      const video = document.querySelector("video.html5-main-video");

      // Dismiss overlay banners if hidePromos enabled
      if (settings.youtube.hidePromos) {
        const closeOverlay = document.querySelector(".ytp-ad-overlay-close-button");
        if (closeOverlay) closeOverlay.click();
      }

      const adActive = Boolean(
        player &&
          (player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting"))
      );

      if (adActive) {
        if (!wasAdPlaying && video) {
          // Snapshot user's preferences before modifying video playback
          savedMuted = Boolean(video.muted);
          savedPlaybackRate =
            Number.isFinite(video.playbackRate) && video.playbackRate > 0 && video.playbackRate <= 4
              ? video.playbackRate
              : 1;
          wasAdPlaying = true;
        }

        if (video) {
          if (settings.youtube.muteAds && !video.muted) {
            video.muted = true;
          }
          if (settings.youtube.speedUpAds && video.playbackRate < 16) {
            try {
              video.playbackRate = 16;
            } catch {
              // Some players reject rates > 8
              try {
                video.playbackRate = 8;
              } catch {
                // Ignore
              }
            }
          }
          if (
            settings.youtube.autoSkip &&
            video.readyState >= 2 &&
            Number.isFinite(video.duration) &&
            video.duration > 0.5 &&
            video.currentTime < video.duration - 0.3
          ) {
            try {
              video.currentTime = video.duration - 0.1;
            } catch {
              // Ignore seek errors on live/protected streams
            }
          }
        }

        if (settings.youtube.autoSkip) {
          for (const sel of SKIP_SELECTORS) {
            const btn = document.querySelector(sel);
            if (btn && btn.offsetParent !== null) {
              btn.click();
              const now = Date.now();
              if (now - lastCountedAdTime > 2500) {
                lastCountedAdTime = now;
                safeSendMessage({
                  type: "RECORD_CONTENT_BLOCK",
                  category: "youtube",
                  domain: "youtube.com",
                  blockType: "youtube_ad",
                  count: 1
                });
              }
              break;
            }
          }
        }
      } else if (wasAdPlaying) {
        restoreVideoState();
      }
    };

    const restoreVideoState = () => {
      wasAdPlaying = false;
      const video = document.querySelector("video.html5-main-video");
      if (!video) return;
      try {
        video.muted = savedMuted;
        video.playbackRate = savedPlaybackRate || 1;
      } catch {
        // Ignore
      }
    };

    setInterval(() => {
      if (document.visibilityState !== "hidden") {
        handleYouTubeAds();
      }
    }, 300);
  }

  /* =========================================================================
     Shadow-DOM Visual Element Picker
     ========================================================================= */
  let pickerActive = false;
  let pickerHost = null;
  let pickerTarget = null;
  let pickerLocked = false;

  function buildUniqueSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id && /^[A-Za-z_][A-Za-z0-9_-]{1,60}$/.test(el.id)) {
      return `#${el.id}`;
    }
    const tag = el.tagName.toLowerCase();
    const classes = Array.from(el.classList || [])
      .filter((c) => /^[A-Za-z_][A-Za-z0-9_-]{1,40}$/.test(c) && !c.startsWith("cleanweb-"))
      .slice(0, 2);

    let selector = tag;
    if (classes.length > 0) {
      selector += "." + classes.join(".");
    }

    // Refine with parent if selector matches too many elements (> 8)
    try {
      const matches = document.querySelectorAll(selector);
      if (matches.length > 8 && el.parentElement && el.parentElement !== document.body) {
        const parentTag = el.parentElement.tagName.toLowerCase();
        const parentId =
          el.parentElement.id && /^[A-Za-z_][A-Za-z0-9_-]{1,60}$/.test(el.parentElement.id)
            ? `#${el.parentElement.id}`
            : parentTag;
        selector = `${parentId} > ${selector}`;
      }
    } catch {
      // Keep simple selector
    }
    return sanitizeCssSelector(selector) || tag;
  }

  function showPageToast(text) {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:2147483647;pointer-events:none;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .toast {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          background: #0e1116;
          color: #f4f4f5;
          border: 1px solid rgba(16, 185, 129, 0.45);
          padding: 10px 16px;
          border-radius: 10px;
          font-size: 13px;
          font-weight: 500;
          box-shadow: 0 12px 30px rgba(0,0,0,0.4);
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .dot {
          width: 8px; height: 8px; border-radius: 50%; background: #10b981;
        }
      </style>
      <div class="toast"><span class="dot"></span><span></span></div>
    `;
    shadow.querySelector("span:last-child").textContent = text;
    document.documentElement.appendChild(host);
    setTimeout(() => host.remove(), 2600);
  }

  function stopElementPicker() {
    if (!pickerActive) return;
    pickerActive = false;
    pickerLocked = false;
    pickerTarget = null;
    document.removeEventListener("mousemove", onPickerMouseMove, true);
    document.removeEventListener("click", onPickerClick, true);
    document.removeEventListener("keydown", onPickerKeyDown, true);
    if (pickerHost) {
      pickerHost.remove();
      pickerHost = null;
    }
  }

  function updatePickerOverlay(el) {
    if (!pickerHost || !pickerHost.shadowRoot) return;
    const box = pickerHost.shadowRoot.getElementById("cw-highlight");
    const selText = pickerHost.shadowRoot.getElementById("cw-selector-preview");
    const selInput = pickerHost.shadowRoot.getElementById("cw-selector-input");

    if (!el || el === document.documentElement || el === document.body) {
      box.style.display = "none";
      return;
    }
    const rect = el.getBoundingClientRect();
    box.style.display = "block";
    box.style.top = `${rect.top}px`;
    box.style.left = `${rect.left}px`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;

    const sel = buildUniqueSelector(el);
    if (selText) selText.textContent = sel;
    if (selInput && pickerLocked) selInput.value = sel;
  }

  function onPickerMouseMove(e) {
    if (!pickerActive || pickerLocked) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === pickerHost || pickerHost.contains(el)) return;
    pickerTarget = el;
    updatePickerOverlay(el);
  }

  function onPickerClick(e) {
    if (!pickerActive) return;
    if (pickerHost && (e.target === pickerHost || pickerHost.contains(e.target))) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (!pickerTarget) return;
    pickerLocked = true;
    const root = pickerHost.shadowRoot;
    const confirmBar = root.getElementById("cw-confirm-bar");
    const hintBar = root.getElementById("cw-hint-bar");
    const input = root.getElementById("cw-selector-input");
    input.value = buildUniqueSelector(pickerTarget);
    hintBar.style.display = "none";
    confirmBar.style.display = "flex";
    updatePickerOverlay(pickerTarget);
  }

  function onPickerKeyDown(e) {
    if (!pickerActive) return;
    if (e.key === "Escape") {
      e.preventDefault();
      stopElementPicker();
    } else if (e.key === "ArrowUp" && pickerTarget && pickerTarget.parentElement) {
      if (
        pickerTarget.parentElement !== document.body &&
        pickerTarget.parentElement !== document.documentElement
      ) {
        e.preventDefault();
        pickerTarget = pickerTarget.parentElement;
        updatePickerOverlay(pickerTarget);
      }
    }
  }

  function startElementPicker() {
    if (pickerActive) {
      stopElementPicker();
      return;
    }
    const lang = (settings.ui && settings.ui.language) || "fr";
    const isEn = lang === "en";

    pickerActive = true;
    pickerLocked = false;
    pickerTarget = null;

    pickerHost = document.createElement("div");
    pickerHost.id = "cleanweb-picker-host";
    pickerHost.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";

    const shadow = pickerHost.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        #cw-highlight {
          position: fixed;
          display: none;
          pointer-events: none;
          background: rgba(16, 185, 129, 0.22);
          border: 2px solid #10b981;
          border-radius: 4px;
          transition: all 0.06s ease;
        }
        .hud {
          position: fixed;
          bottom: 20px;
          right: 20px;
          pointer-events: auto;
          background: #0e1116;
          color: #f4f4f5;
          border: 1px solid rgba(255,255,255,0.12);
          border-radius: 12px;
          padding: 12px 14px;
          box-shadow: 0 16px 40px rgba(0,0,0,0.45);
          min-width: 310px;
          max-width: 420px;
        }
        .hud-title {
          font-size: 12px;
          font-weight: 700;
          color: #34d399;
          margin-bottom: 6px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .sel {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 12px;
          color: #e4e4e7;
          background: #181c24;
          padding: 6px 8px;
          border-radius: 6px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          margin-bottom: 6px;
        }
        .hint { font-size: 11px; color: #a1a1aa; }
        #cw-confirm-bar {
          display: none;
          flex-direction: column;
          gap: 8px;
        }
        input {
          width: 100%;
          background: #181c24;
          border: 1px solid rgba(255,255,255,0.14);
          border-radius: 7px;
          color: #f4f4f5;
          padding: 7px 10px;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 12px;
          outline: none;
        }
        input:focus { border-color: #10b981; }
        .actions { display: flex; gap: 6px; justify-content: flex-end; }
        button {
          border: none;
          border-radius: 7px;
          padding: 6px 11px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .btn-sec { background: #272c36; color: #e4e4e7; }
        .btn-sec:hover { background: #333946; }
        .btn-pri { background: #10b981; color: #052e16; }
        .btn-pri:hover { background: #34d399; }
      </style>
      <div id="cw-highlight"></div>
      <div class="hud">
        <div class="hud-title">
          <span>CleanWeb · ${isEn ? "Element Picker" : "Sélecteur d'élément"}</span>
          <button id="cw-close-x" class="btn-sec" style="padding:2px 7px;font-size:11px;">ESC</button>
        </div>
        <div id="cw-hint-bar">
          <div id="cw-selector-preview" class="sel">${isEn ? "Hover an element..." : "Survolez un élément..."}</div>
          <div class="hint">${isEn ? "Click to select · ↑ parent · Esc to cancel" : "Clic pour sélectionner · ↑ parent · Échap annuler"}</div>
        </div>
        <div id="cw-confirm-bar">
          <input id="cw-selector-input" type="text" />
          <div class="actions">
            <button id="cw-parent-btn" class="btn-sec">${isEn ? "Parent ↑" : "Parent ↑"}</button>
            <button id="cw-cancel-btn" class="btn-sec">${isEn ? "Cancel" : "Annuler"}</button>
            <button id="cw-hide-btn" class="btn-pri">${isEn ? "Hide permanently" : "Masquer"}</button>
          </div>
        </div>
      </div>
    `;

    shadow.getElementById("cw-close-x").addEventListener("click", stopElementPicker);
    shadow.getElementById("cw-cancel-btn").addEventListener("click", stopElementPicker);
    shadow.getElementById("cw-parent-btn").addEventListener("click", () => {
      if (
        pickerTarget &&
        pickerTarget.parentElement &&
        pickerTarget.parentElement !== document.body &&
        pickerTarget.parentElement !== document.documentElement
      ) {
        pickerTarget = pickerTarget.parentElement;
        updatePickerOverlay(pickerTarget);
      }
    });
    shadow.getElementById("cw-hide-btn").addEventListener("click", () => {
      const sel = sanitizeCssSelector(shadow.getElementById("cw-selector-input").value);
      if (!sel) return;
      safeSendMessage(
        {
          type: "ADD_COSMETIC_RULE",
          domain: currentHost || "*",
          selector: sel
        },
        () => {
          stopElementPicker();
          showPageToast(isEn ? `Hidden: ${sel}` : `Élément masqué : ${sel}`);
        }
      );
    });

    document.documentElement.appendChild(pickerHost);
    document.addEventListener("mousemove", onPickerMouseMove, true);
    document.addEventListener("click", onPickerClick, true);
    document.addEventListener("keydown", onPickerKeyDown, true);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "START_ELEMENT_PICKER") {
      startElementPicker();
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });
})();
