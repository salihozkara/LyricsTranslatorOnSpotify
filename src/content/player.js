(() => {
  "use strict";
  const api = globalThis.browser || chrome;
  const keys = ["translationOnly", "translationSize"];
  const root = document.documentElement;
  for (const row of getSongLyrics()) {
    if (getTranslationLines(row).length) row.setAttribute("data-lt-google-translated", "");
  }
  let displayVersion = 0;
  function setSize(value) {
    root.style.setProperty("--lt-line-scale", String(value / 100));
  }
  globalThis.previewLyricsSize = size => setSize(AppCore.normalizeSettings({ translationSize: size }).translationSize);
  async function readDisplay() {
    const version = ++displayVersion;
    const settings = AppCore.normalizeSettings(await api.storage.sync.get(keys));
    if (version !== displayVersion) return;
    root.toggleAttribute("data-lt-translation-only", settings.translationOnly);
    setSize(settings.translationSize);
  }
  api.storage.sync.onChanged.addListener(changes => {
    if (keys.some(key => key in changes)) void readDisplay();
  });
  void readDisplay();

  // An older content script may still observe and reinsert its player controls.
  const button = document.querySelector(".lyrics-translator-player-button") || document.createElement("button");
  button.type = "button";
  button.className = "lyrics-translator-player-button";
  button.textContent = "文";
  const status = document.querySelector(".lyrics-translator-player-status") || document.createElement("span");
  button.disabled = false;
  button.removeAttribute("aria-busy");
  status.textContent = "";
  status.setAttribute("role", "status");
  status.className = "lyrics-translator-player-status";
  status.id = "lyrics-translator-player-status";
  button.setAttribute("aria-describedby", status.id);
  let noticeTimer, noticeRow;
  function positionNotice() {
    const rect = button.getBoundingClientRect();
    status.style.bottom = rect.top > 90 ? (window.innerHeight - rect.top + 8) + "px" : "";
    status.style.top = rect.top > 90 ? "" : (rect.bottom + 8) + "px";
  }
  function notice(key) {
    clearTimeout(noticeTimer);
    status.textContent = key ? AppCore.message(key) : "";
    noticeRow = key ? document.querySelector(SongLyricsSelector) : null;
    if (!key) return;
    positionNotice();
    if (key !== "working") noticeTimer = setTimeout(() => notice(), 8000);
  }
  window.addEventListener("resize", () => { if (status.textContent) positionNotice(); });
  const failedRow = `${SongLyricsSelector}[${LyricsFailed}]`;
  button.addEventListener("click", async event => {
    if (!api.runtime.id || !event.isTrusted || button.disabled) return;
    event.stopImmediatePropagation();
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    notice();
    try {
      if (!document.querySelector(SongLyricsSelector)) {
        notice("emptyHint");
      } else if (document.querySelector("[data-lt-google-translated]") && !document.querySelector(failedRow)) {
        await resetSongLyrics();
      } else {
        let raw;
        try { raw = await api.storage.sync.get(["defaultTargetLanguage", "customLanguages", "disabledLanguages", "lyricsColor"]); }
        catch { notice("loadError"); return; }
        const settings = AppCore.normalizeSettings(raw, navigator.language);
        const available = AppCore.getAvailableLanguages(languages, settings.customLanguages, settings.disabledLanguages);
        if (!available.length) { notice("enableHint"); return; }
        const target = AppCore.getTargetLanguage(available, settings.defaultTargetLanguage, Boolean(raw.defaultTargetLanguage));
        const firstRow = document.querySelector(SongLyricsSelector);
        notice("working");
        const result = await translateSongLyrics(target, settings.lyricsColor);
        if (firstRow !== document.querySelector(SongLyricsSelector)) { notice(); return; }
        const notices = { empty: "emptyHint", unchanged: "unchangedHint", "google-blocked": "googleBlocked" };
        notice(result.failureReason || notices[result.state]);
      }
    } catch { notice("googleServiceError"); }
    finally { button.disabled = false; button.removeAttribute("aria-busy"); refresh(); }
  }, true);
  function refresh() {
    if (!api.runtime.id) return;
    if (!button.isConnected) {
      const anchor = document.querySelector('button[data-testid="control-button-repeat"]') ||
        document.querySelector('[data-testid="player-controls"] button');
      if (!anchor) return;
      anchor.after(button);
    }
    const noticeHost = document.fullscreenElement || document.body;
    if (noticeHost && status.parentElement !== noticeHost) noticeHost.append(status);
    if (status.textContent && noticeRow !== document.querySelector(SongLyricsSelector)) notice();
    const translated = Boolean(document.querySelector("[data-lt-google-translated]"));
    const retry = Boolean(document.querySelector(failedRow));
    const label = AppCore.message(retry ? "playerRetry" : translated ? "reset" : "playerTranslate");
    button.setAttribute("aria-pressed", String(translated && !retry));
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  let queued = false;
  document.addEventListener("fullscreenchange", refresh);
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; refresh(); });
  }).observe(root, { childList: true, subtree: true, attributeFilter: [LyricsFailed, "data-lt-google-translated"] });
  refresh();
})();
