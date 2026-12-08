(() => {
  "use strict";
  const api = globalThis.browser || chrome;
  const form = document.querySelector("#providerForm");
  const fields = form.querySelector("fieldset");
  const urlInput = document.querySelector("#endpoint");
  const model = document.querySelector("#model");
  const choices = document.querySelector("#modelChoices");
  const modelLabel = document.querySelector("#modelLabel");
  const key = document.querySelector("#apiKey");
  const forget = document.querySelector("#forget");
  const notice = document.querySelector("#notice");
  const say = (message) => { notice.textContent = AppCore.message(message); };
  let saved;
  let nativeConsent = false;

  function refreshKey() {
    let url;
    try { url = LyricsAIProvider.endpoint(urlInput.value); } catch { /* incomplete URL */ }
    const reuse = saved?.hasKey && saved.base === url?.base;
    key.required = !url?.loopback && !reuse;
    key.placeholder = reuse ? AppCore.message("aiKeySaved") : "";
    document.getElementById("localKeyHint").hidden = !url?.loopback || Boolean(reuse);
    document.getElementById("providerOrigin").hidden = !url?.loopback;
    document.getElementById("originValue").textContent = api.runtime.getURL("").replace(/\/$/, "");
  }
  function display(config) {
    saved = config;
    urlInput.value = config?.base || "";
    model.value = config?.model || "";
    key.value = "";
    forget.hidden = !config?.canDisconnect;
    forget.textContent = AppCore.message(config?.hasKey ? "aiForget" : "aiDisconnect");
    refreshKey();
  }
  async function request(type, values = {}) {
    const response = await api.runtime.sendMessage({ type, ...values, revision: saved?.revision ?? null });
    if (!response?.ok) throw new Error(response?.error || "saveError");
    return response.value;
  }
  async function reload() {
    await AppCore.pageMessagesReady;
    const config = await request("ai-settings:get");
    clearChoices();
    display(config);
    if (config && !config.connected && !config.hasKey) {
      say(LyricsAIProvider.endpoint(config.base).loopback ? "aiLocalReconnect" : "aiReenterKey");
    }
  }
  async function showError(error) {
    try { await reload(); } catch { say("loadError"); return; }
    say(["aiSettingsChanged", "aiSetupNeeded", "aiPermission"].includes(error.message) ? error.message : "saveError");
  }
  function clearChoices() {
    choices.hidden = true;
    model.hidden = false;
    modelLabel.htmlFor = "model";
  }
  function selectModel() {
    model.hidden = Boolean(choices.value);
    modelLabel.htmlFor = model.hidden ? "modelChoices" : "model";
    model.value = choices.value;
    if (!model.hidden) model.focus();
  }
  function showModels(ids) {
    const previous = model.value.trim();
    choices.replaceChildren(...ids.map(id => new Option(id, id)), new Option(AppCore.message("aiManualModel"), ""));
    choices.value = previous ? (ids.includes(previous) ? previous : "") : ids[0];
    choices.hidden = false;
    selectModel();
    if (!choices.value) model.value = previous;
  }
  choices.addEventListener("change", selectModel);
  urlInput.addEventListener("input", () => { key.value = ""; model.value = ""; clearChoices(); refreshKey(); });
  key.addEventListener("input", clearChoices);

  async function providerAction(type) {
    let url;
    try { url = LyricsAIProvider.endpoint(urlInput.value.trim()); }
    catch { say("aiInvalidEndpoint"); return; }
    const token = key.value.trim();
    const sendsKey = Boolean(token || (saved?.hasKey && saved.base === url.base));
    if ((!sendsKey && !url.loopback) ||
        (type !== "ai-settings:models" && !model.value.trim())) { say("aiSetupNeeded"); return; }
    fields.disabled = true;
    try {
      // Firefox requires the permission request to start inside the click gesture.
      const grant = { origins: [url.permission] };
      if (nativeConsent && sendsKey) grant.data_collection = ["authenticationInfo"];
      if (!await api.permissions.request(grant)) { say("aiPermission"); return; }
      say("aiWorking");
      const result = await request(type, { base: url.base, model: model.value.trim(), key: token });
      if (type === "ai-settings:models") {
        showModels(result);
        say("aiModelsLoaded");
      } else if (type === "ai-settings:test") {
        say("aiTestPassed");
      } else {
        display(result);
        say("aiSaved");
      }
    } catch (error) {
      if (type === "ai-settings:models") clearChoices();
      if (type === "ai-settings:save" || error.message === "aiSettingsChanged") await showError(error);
      else if (error.message === "aiOriginDenied") {
        document.getElementById("providerOrigin").hidden = false;
        say(error.message);
      }
      else if (["aiAuthError", "aiTimeout", "aiLimitError", "aiPermission", "aiSetupNeeded"].includes(error.message)) say(error.message);
      else say(type === "ai-settings:models" ? "aiModelsUnavailable" : "aiRequestError");
    }
    finally { fields.disabled = false; }
  }
  form.addEventListener("submit", event => { event.preventDefault(); void providerAction("ai-settings:save"); });
  document.querySelector("#listModels").addEventListener("click", () => providerAction("ai-settings:models"));
  document.querySelector("#testModel").addEventListener("click", () => providerAction("ai-settings:test"));
  forget.addEventListener("click", async () => {
    fields.disabled = true;
    try {
      display(await request("ai-settings:disconnect"));
      clearChoices();
      say("aiForgotten");
    } catch (error) { await showError(error); }
    finally { fields.disabled = false; }
  });
  const preferences = { fastMode: "aiFastMode", googlePreview: "aiGooglePreview" };
  for (const [id, name] of Object.entries(preferences)) {
    const input = document.getElementById(id);
    input.addEventListener("change", async () => {
      try { await api.storage.sync.set({ [name]: input.checked }); }
      catch { input.checked = !input.checked; say("saveError"); }
    });
  }
  Promise.all([reload(), api.permissions.getAll(), api.storage.sync.get(Object.values(preferences))]).then(([, grants, stored]) => {
    nativeConsent = Array.isArray(grants.data_collection);
    for (const [id, name] of Object.entries(preferences)) document.getElementById(id).checked = stored[name] === true;
    fields.disabled = false;
  }).catch(() => say("loadError"));
})();
