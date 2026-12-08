"use strict";
if (typeof importScripts === "function") {
  importScripts("provider.js", "../background/spotify-tabs.js");
  // An open settings page can otherwise keep the previous credential handler active.
  self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
}

const extension = globalThis.browser || globalThis.chrome;
const pending = new Map();
const providerChecks = new Set();
const publicErrors = new Set(["aiSetupNeeded", "aiInputError", "aiBusy", "aiAuthError", "aiOriginDenied",
  "aiPermission", "aiSettingsChanged", "aiLimitError", "aiBadReply", "aiRequestError", "aiTimeout", "aiModelsUnavailable"]);

// All credential writes, including upgrade cleanup, run in this background context.
let operations = Promise.resolve();
function serialize(operation) {
  const result = operations.then(operation);
  operations = result.catch(() => {});
  return result;
}

async function readMetadata() {
  const { aiProvider } = await extension.storage.local.get("aiProvider");
  if (!aiProvider) return null;
  if (!Object.hasOwn(aiProvider, "key")) return aiProvider;
  const { base, model } = aiProvider;
  if (typeof base !== "string" || typeof model !== "string") {
    await extension.storage.local.remove("aiProvider");
    return null;
  }
  const metadata = { base, model, revision: crypto.randomUUID() };
  await extension.storage.local.set({ aiProvider: metadata });
  return metadata;
}

let prepared;
function prepareStorage() {
  if (!prepared) {
    prepared = (async () => {
      const trusted = { accessLevel: "TRUSTED_CONTEXTS" };
      try {
        await extension.storage.local.setAccessLevel?.(trusted);
      } finally {
        await readMetadata();
      }
      // Firefox 115 provides a trusted-only session area without setAccessLevel.
      await extension.storage.session.setAccessLevel?.(trusted);
    })().catch(error => { prepared = null; throw error; });
  }
  return prepared;
}
void prepareStorage().catch(() => {});
extension.runtime.onInstalled.addListener(() => { void prepareStorage().catch(() => {}); });

async function readProvider() {
  await prepareStorage();
  const config = await readMetadata();
  if (!config) return { config: null, key: null, granted: false };
  const url = LyricsAIProvider.endpoint(config.base);
  const { aiCredential } = await extension.storage.session.get("aiCredential");
  // An empty string is an explicitly connected keyless proxy. Null means no active session.
  const key = aiCredential?.revision === config.revision && aiCredential?.base === url.base &&
    typeof aiCredential.key === "string" && (aiCredential.key || url.loopback) ? aiCredential.key : null;
  const grants = await extension.permissions.getAll();
  const dataAllowed = !key || !Array.isArray(grants.data_collection) || grants.data_collection.includes("authenticationInfo");
  const granted = await extension.permissions.contains({ origins: [url.permission] });
  return { config, key, granted, connected: key !== null && granted && dataAllowed, url };
}

function settingsView(state) {
  if (!state.config) return null;
  const { base, model, revision } = state.config;
  return { base, model, revision, hasKey: Boolean(state.key), connected: state.connected, canDisconnect: state.key !== null || state.granted };
}

async function updateSettings(message) {
  const state = await readProvider();
  if (message.type === "ai-settings:get") return settingsView(state);
  if (message.revision !== (state.config?.revision ?? null)) throw new Error("aiSettingsChanged");
  if (message.type === "ai-settings:disconnect") {
    if (!state.config) return null;
    abortRequests(state.config.revision);
    await extension.storage.session.remove("aiCredential");
    const grant = { origins: [state.url.permission] };
    if ((await extension.permissions.getAll()).data_collection?.includes("authenticationInfo")) grant.data_collection = ["authenticationInfo"];
    await extension.permissions.remove(grant);
    return settingsView(await readProvider());
  }

  const { url, model, key } = await authorizedSettings(message, state);

  const revision = crypto.randomUUID();
  if (state.config) abortRequests(state.config.revision);
  await extension.storage.session.remove("aiCredential");
  await extension.storage.local.set({ aiProvider: { base: url.base, model, revision } });
  await extension.storage.session.set({ aiCredential: { base: url.base, revision, key } });
  if (state.url && state.url.permission !== url.permission) await extension.permissions.remove({ origins: [state.url.permission] });
  return settingsView(await readProvider());
}

async function authorizedSettings(message, state) {
  const url = LyricsAIProvider.endpoint(message.base);
  const model = typeof message.model === "string" && message.model.trim();
  const inputKey = message.key ?? "";
  if (typeof inputKey !== "string") throw new Error("aiSetupNeeded");
  const key = inputKey.trim() || (url.base === state.url?.base ? state.key : "") || "";
  if ((message.type !== "ai-settings:models" && (!model || model.length > 180)) ||
      (!key && !url.loopback) || key.length > 4096) throw new Error("aiSetupNeeded");
  const grants = await extension.permissions.getAll();
  if (key && Array.isArray(grants.data_collection) && !grants.data_collection.includes("authenticationInfo") ||
      !await extension.permissions.contains({ origins: [url.permission] })) throw new Error("aiPermission");
  return { url, model, key };
}

async function checkProvider(message) {
  const url = LyricsAIProvider.endpoint(message.base);
  const check = { controller: new AbortController(), permission: url.permission, revision: message.revision };
  providerChecks.add(check);
  const timer = setTimeout(() => check.controller.abort(), 15000);
  try {
    const state = await serialize(readProvider);
    if (message.revision !== (state.config?.revision ?? null)) throw new Error("aiSettingsChanged");
    const { model, key } = await authorizedSettings(message, state);
    const config = { base: url.base, model, key };
    if (message.type === "ai-settings:models") return await LyricsAIProvider.listModels(config, check.controller.signal);
    config.fastMode = (await extension.storage.sync.get("aiFastMode")).aiFastMode === true;
    await LyricsAIProvider.testModel(config, check.controller.signal);
    return true;
  } catch (error) {
    if (check.controller.signal.aborted) throw new Error("aiTimeout");
    throw error;
  } finally {
    clearTimeout(timer);
    providerChecks.delete(check);
    await serialize(async () => {
      const current = await readProvider();
      if (current.key !== null && current.url.permission === url.permission) return;
      if ([...providerChecks].some(other => other.permission === url.permission)) return;
      await extension.permissions.remove({ origins: [url.permission] });
    });
  }
}

async function getProvider() {
  const state = await serialize(readProvider);
  if (!state.connected) return null;
  return { config: { ...state.config, key: state.key }, host: state.url.host };
}

async function handle(message, tabId) {
  if (message.type === "ai:cancel") {
    const task = pending.get(tabId);
    if (task && task.id === message.id) task.controller.abort();
    return null;
  }
  if (message.type === "ai:info") {
    const provider = await getProvider();
    return provider ? { host: provider.host, revision: provider.config.revision } : null;
  }
  if (typeof message.id !== "string" || message.id.length > 80) throw new Error("aiInputError");
  const previous = pending.get(tabId);
  if (previous && !previous.controller.signal.aborted) throw new Error("aiBusy");
  const controller = new AbortController();
  pending.set(tabId, { id: message.id, revision: message.revision, controller });
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const provider = await getProvider();
    if (controller.signal.aborted) throw new Error("aiTimeout");
    if (!provider || message.revision !== provider.config.revision) throw new Error("aiSetupNeeded");
    provider.config.fastMode = (await extension.storage.sync.get("aiFastMode")).aiFastMode === true;
    return await LyricsAIProvider.query(provider.config, message, controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new Error("aiTimeout");
    throw error;
  } finally {
    clearTimeout(timeout);
    if (pending.get(tabId)?.controller === controller) pending.delete(tabId);
  }
}

extension.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== extension.runtime.id) return false;
  let result;
  if (["ai-settings:models", "ai-settings:test"].includes(message?.type)) {
    if (sender.url !== extension.runtime.getURL("aiSettings.html")) return false;
    result = checkProvider(message);
  } else if (["ai-settings:get", "ai-settings:save", "ai-settings:disconnect"].includes(message?.type)) {
    if (sender.url !== extension.runtime.getURL("aiSettings.html")) return false;
    result = serialize(() => updateSettings(message));
  } else {
    if (!["ai:info", "ai:request", "ai:cancel"].includes(message?.type) ||
        !Number.isInteger(sender.tab?.id) || sender.frameId !== 0 ||
        !/^https?:\/\/open\.spotify\.com\//.test(sender.url || "")) return false;
    result = handle(message, sender.tab.id);
  }
  result.then(value => respond({ ok: true, value }), error => {
    respond({ ok: false, error: publicErrors.has(error.message) ? error.message : "aiRequestError" });
  });
  return true;
});

function abortRequests(revision) {
  for (const task of [...pending.values(), ...providerChecks]) {
    if (task.revision === revision) task.controller.abort();
  }
}

async function notifyLyricsTabs(message) {
  // Tab IDs are available without the tabs permission. Only our Spotify content scripts receive the message.
  const tabs = await extension.tabs.query({ discarded: false });
  await Promise.allSettled(tabs.filter(tab => Number.isInteger(tab.id) &&
    (!tab.url || /^https?:\/\/open\.spotify\.com\//.test(tab.url)))
    .map(tab => extension.tabs.sendMessage(tab.id, message, { frameId: 0 })));
}

extension.tabs.onRemoved.addListener(tabId => pending.get(tabId)?.controller.abort());
extension.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.aiCredential) {
    const previous = changes.aiCredential.oldValue?.revision;
    if (previous && previous !== changes.aiCredential.newValue?.revision) abortRequests(previous);
    void notifyLyricsTabs({ type: "ai:changed" }).catch(() => {});
  }
  if (area === "local" && changes.googleLyricsConsent &&
      changes.googleLyricsConsent.oldValue !== changes.googleLyricsConsent.newValue) {
    void notifyLyricsTabs({ type: "lyrics:google-consent-changed", allowed: changes.googleLyricsConsent.newValue === true }).catch(() => {});
  }
});
