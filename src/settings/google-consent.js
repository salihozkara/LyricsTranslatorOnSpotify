(() => {
  "use strict";
  const allow = document.querySelector("#allow");
  const decline = document.querySelector("#decline");
  const notice = document.querySelector("#notice");
  let saving = false;

  async function render() {
    try {
      await AppCore.pageMessagesReady;
      const state = await AppCore.getGoogleConsent();
      allow.disabled = saving || !state.custom || state.allowed;
      decline.disabled = saving || !state.custom || (state.decided && !state.allowed);
      notice.textContent = AppCore.message(state.allowed ? "googleAllowed" : "googleBlocked");
    } catch {
      allow.disabled = decline.disabled = true;
      notice.textContent = AppCore.message("loadError");
    }
  }

  async function save(allowed) {
    saving = true;
    allow.disabled = decline.disabled = true;
    try {
      await browser.storage.local.set({ googleLyricsConsent: allowed });
    } catch {
      saving = false;
      await render();
      notice.textContent = AppCore.message("saveError");
      return;
    }
    saving = false;
    await render();
  }

  allow.addEventListener("click", () => save(true));
  decline.addEventListener("click", () => save(false));
  globalThis.browser?.storage.local.onChanged.addListener(changes => {
    if (changes.googleLyricsConsent) void render();
  });
  void render();
})();
