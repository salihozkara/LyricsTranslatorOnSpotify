"use strict";
if (typeof importScripts === "function") importScripts("provider.js");

const extension = globalThis.browser || globalThis.chrome;
const pending = new Map();
const publicErrors = new Set(["aiSetupNeeded", "aiInputError", "aiBusy", "aiAuthError",
  "aiLimitError", "aiBadReply", "aiRequestError", "aiTimeout"]);

async function getProvider() {
  const { aiProvider } = await extension.storage.local.get("aiProvider");
  if (!aiProvider?.key || !aiProvider.model || !aiProvider.revision) return null;
  const url = LyricsAIProvider.endpoint(aiProvider.base);
  const grants = await extension.permissions.getAll();
  if (Array.isArray(grants.data_collection) && !grants.data_collection.includes("authenticationInfo")) return null;
  if (!await extension.permissions.contains({ origins: [url.permission] })) return null;
  return { config: aiProvider, host: url.host };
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
  pending.set(tabId, { id: message.id, controller });
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const provider = await getProvider();
    if (controller.signal.aborted) throw new Error("aiTimeout");
    if (!provider || message.revision !== provider.config.revision) throw new Error("aiSetupNeeded");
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
  if (!["ai:info", "ai:request", "ai:cancel"].includes(message?.type) ||
      sender.id !== extension.runtime.id || !Number.isInteger(sender.tab?.id) ||
      sender.frameId !== 0 || !/^https?:\/\/open\.spotify\.com\//.test(sender.url || "")) return false;
  handle(message, sender.tab.id).then(
    value => respond({ ok: true, value }),
    error => respond({ ok: false, error: publicErrors.has(error.message) ? error.message : "aiRequestError" })
  );
  return true;
});

extension.tabs.onRemoved.addListener(tabId => pending.get(tabId)?.controller.abort());
extension.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.aiProvider) {
    for (const task of pending.values()) task.controller.abort();
  }
});
