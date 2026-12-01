(() => {
  "use strict";
  const api = globalThis.browser || chrome;
  const form = document.querySelector("#providerForm");
  const fields = form.querySelector("fieldset");
  const urlInput = document.querySelector("#endpoint");
  const model = document.querySelector("#model");
  const key = document.querySelector("#apiKey");
  const forget = document.querySelector("#forget");
  const notice = document.querySelector("#notice");
  const say = (message) => { notice.textContent = AppCore.message(message); };
  let saved;
  let nativeConsent = false;

  function refreshKey() {
    let base;
    try { base = LyricsAIProvider.endpoint(urlInput.value).base; } catch { /* incomplete URL */ }
    const reuse = Boolean(saved?.key && saved.base === base);
    key.required = !reuse;
    key.placeholder = reuse ? AppCore.message("aiKeySaved") : "";
  }
  function display(config) {
    saved = config;
    urlInput.value = config?.base || "";
    model.value = config?.model || "";
    key.value = "";
    forget.hidden = !config;
    refreshKey();
  }
  urlInput.addEventListener("input", refreshKey);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    let url;
    try { url = LyricsAIProvider.endpoint(urlInput.value.trim()); }
    catch { say("aiInvalidEndpoint"); return; }
    const token = key.value.trim() || (saved?.base === url.base ? saved.key : "");
    if (!token || !model.value.trim()) { say("aiSetupNeeded"); return; }
    fields.disabled = true;
    try {
      // Request the selected origin directly inside the user's submit gesture.
      const grant = { origins: [url.permission] };
      if (nativeConsent) grant.data_collection = ["authenticationInfo"];
      if (!await api.permissions.request(grant)) { say("aiPermission"); return; }
      const config = { base: url.base, model: model.value.trim(), key: token, revision: crypto.randomUUID() };
      const oldPermission = saved && LyricsAIProvider.endpoint(saved.base).permission;
      await api.storage.local.set({ aiProvider: config });
      display(config);
      if (oldPermission && oldPermission !== url.permission) await api.permissions.remove({ origins: [oldPermission] });
      say("aiSaved");
    } catch { say("saveError"); }
    finally { fields.disabled = false; }
  });
  forget.addEventListener("click", async () => {
    fields.disabled = true;
    try {
      const { permission } = LyricsAIProvider.endpoint(saved.base);
      await api.storage.local.remove("aiProvider");
      display(null);
      const grant = { origins: [permission] };
      if (nativeConsent) grant.data_collection = ["authenticationInfo"];
      await api.permissions.remove(grant);
      say("aiForgotten");
    } catch { say("saveError"); }
    finally { fields.disabled = false; }
  });
  Promise.all([api.storage.local.get("aiProvider"), api.permissions.getAll()]).then(([{ aiProvider }, grants]) => {
    nativeConsent = Array.isArray(grants.data_collection);
    display(aiProvider);
    fields.disabled = false;
  }).catch(() => say("loadError"));
})();
