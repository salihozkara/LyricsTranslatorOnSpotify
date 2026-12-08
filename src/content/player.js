(() => {
  "use strict";
  const api = globalThis.browser || chrome;
  const keys = ["translationOnly", "translationSize"];
  const root = document.documentElement;
  let displayVersion = 0;
  async function readDisplay() {
    const version = ++displayVersion;
    const settings = AppCore.normalizeSettings(await api.storage.sync.get(keys));
    if (version !== displayVersion) return;
    root.toggleAttribute("data-lt-translation-only", settings.translationOnly);
    root.style.setProperty("--lt-line-scale", String(settings.translationSize / 100));
  }
  api.storage.sync.onChanged.addListener(changes => {
    if (keys.some(key => key in changes)) void readDisplay();
  });
  void readDisplay();

  const button = document.createElement("button");
  button.type = "button";
  button.className = "lyrics-translator-player-button";
  button.textContent = "文";
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  status.className = "lyrics-translator-player-status";
  button.addEventListener("click", async event => {
    if (!event.isTrusted || button.disabled) return;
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
  });
  function refresh() {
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
