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
    const reuse = Boolean(saved?.hasKey && saved.base === base);
    key.required = !reuse;
    key.placeholder = reuse ? AppCore.message("aiKeySaved") : "";
  }
  function display(config) {
    saved = config;
    urlInput.value = config?.base || "";
    model.value = config?.model || "";
    key.value = "";
    forget.hidden = !config?.canDisconnect;
    refreshKey();
  }
  async function request(type, values = {}) {
    const response = await api.runtime.sendMessage({ type, ...values, revision: saved?.revision ?? null });
    if (!response?.ok) throw new Error(response?.error || "saveError");
    return response.value;
  }
  async function reload() {
    const config = await request("ai-settings:get");
    display(config);
    if (config && !config.hasKey) say("aiReenterKey");
  }
  async function showError(error) {
    try { await reload(); } catch { say("loadError"); return; }
    say(["aiSettingsChanged", "aiSetupNeeded", "aiPermission"].includes(error.message) ? error.message : "saveError");
  }
  urlInput.addEventListener("input", refreshKey);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    let url;
    try { url = LyricsAIProvider.endpoint(urlInput.value.trim()); }
    catch { say("aiInvalidEndpoint"); return; }
    const token = key.value.trim();
    if ((!token && !(saved?.hasKey && saved.base === url.base)) || !model.value.trim()) { say("aiSetupNeeded"); return; }
    fields.disabled = true;
    try {
      // Request the selected origin directly inside the user's submit gesture.
      const grant = { origins: [url.permission] };
      if (nativeConsent) grant.data_collection = ["authenticationInfo"];
      if (!await api.permissions.request(grant)) { say("aiPermission"); return; }
      key.value = "";
      display(await request("ai-settings:save", { base: url.base, model: model.value.trim(), key: token }));
      say("aiSaved");
    } catch (error) { await showError(error); }
    finally { fields.disabled = false; }
  });
  forget.addEventListener("click", async () => {
    fields.disabled = true;
    try {
      display(await request("ai-settings:disconnect"));
      say("aiForgotten");
    } catch (error) { await showError(error); }
    finally { fields.disabled = false; }
  });
  Promise.all([reload(), api.permissions.getAll()]).then(([, grants]) => {
    nativeConsent = Array.isArray(grants.data_collection);
    fields.disabled = false;
  }).catch(() => say("loadError"));
})();
