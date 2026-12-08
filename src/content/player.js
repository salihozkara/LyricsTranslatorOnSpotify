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
  status.textContent = "";
  status.setAttribute("role", "status");
  status.className = "lyrics-translator-player-status";
  button.addEventListener("click", async event => {
    if (!api.runtime.id || !event.isTrusted || button.disabled) return;
    event.stopImmediatePropagation();
    button.disabled = true;
    try {
      if (document.querySelector("[data-lt-google-translated]")) {
        await resetSongLyrics();
        status.textContent = "";
      } else {
        const raw = await api.storage.sync.get(["defaultTargetLanguage", "customLanguages", "disabledLanguages", "lyricsColor"]);
        const settings = AppCore.normalizeSettings(raw, navigator.language);
        const available = AppCore.getAvailableLanguages(languages, settings.customLanguages, settings.disabledLanguages);
        if (!available.length) { status.textContent = AppCore.message("enableHint"); return; }
        const target = AppCore.getTargetLanguage(available, settings.defaultTargetLanguage, Boolean(raw.defaultTargetLanguage));
        const result = await translateSongLyrics(target, settings.lyricsColor);
        const notices = { empty: "emptyHint", failed: "retry", partial: "retry", "google-blocked": "googleBlocked" };
        status.textContent = notices[result.state] ? AppCore.message(notices[result.state]) : "";
      }
    } catch { status.textContent = AppCore.message("retry"); }
    finally { button.disabled = false; refresh(); }
  }, true);
  function refresh() {
    if (!api.runtime.id) return;
    if (!button.isConnected) {
      const anchor = document.querySelector('button[data-testid="control-button-repeat"]') ||
        document.querySelector('[data-testid="player-controls"] button');
      if (!anchor) return;
      anchor.after(button, status);
    }
    const translated = Boolean(document.querySelector("[data-lt-google-translated]"));
    const label = AppCore.message(translated ? "reset" : "playerTranslate");
    button.setAttribute("aria-pressed", String(translated));
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; refresh(); });
  }).observe(root, { childList: true, subtree: true });
  refresh();
})();
