(() => {
  "use strict";
  const api = globalThis.browser || chrome;
  const declaration = api.runtime.getManifest().content_scripts[0];
  const attaching = new Map();
  const send = (id, type) => api.tabs.sendMessage(id, { type }, { frameId: 0 });
  const openTabs = () => api.tabs.query({ url: declaration.matches, discarded: false });

  async function attach(id) {
    const tab = await api.tabs.get(id);
    if (!/^https?:\/\/open\.spotify\.com\//.test(tab.url || "")) throw new Error("Spotify tab unavailable");
    if ((await send(id, "lyrics:ready").catch(() => null))?.summary === "ready") return;
    const target = { tabId: id, frameIds: [0] };
    await api.scripting.insertCSS({ target, files: declaration.css });
    await api.scripting.executeScript({ target, files: declaration.js });
    if ((await send(id, "lyrics:ready"))?.summary !== "ready") throw new Error("Spotify tab unavailable");
  }
  function ensureTab(id) {
    if (!attaching.has(id)) attaching.set(id, attach(id).finally(() => attaching.delete(id)));
    return attaching.get(id);
  }

  api.runtime.onInstalled.addListener(async () => {
    const tabs = await openTabs();
    await Promise.allSettled(tabs.map(tab => ensureTab(tab.id)));
  });
  api.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== api.runtime.id || sender.url !== api.runtime.getURL("popup.html")) return false;
    let task;
    if (message?.type === "lyrics:connect-tab" && Number.isInteger(message.tabId)) {
      task = ensureTab(message.tabId);
    } else if (message?.type === "lyrics:clear-all-caches") {
      task = openTabs().then(tabs => {
        const ids = new Set(tabs.map(tab => tab.id));
        if (Number.isInteger(message.tabId)) ids.add(message.tabId);
        return Promise.all([...ids].map(async id => {
          await ensureTab(id);
          if (!(await send(id, "lyrics:clear-cache"))?.ok) throw new Error("Cache unavailable");
        }));
      });
    } else return false;
    task.then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  });
})();
