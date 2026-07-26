(function (global) {
  "use strict";

  function create(apiRoot = global) {
    const browser = apiRoot.browser;
    const chrome = apiRoot.chrome;
    const api = browser || chrome;

    if (!api) {
      throw new Error("Extension APIs are unavailable.");
    }

    function invoke(target, method, args) {
      if (browser) {
        return Promise.resolve().then(() => method.apply(target, args));
      }

      return new Promise((resolve, reject) => {
        method.call(target, ...args, (result) => {
          const lastError = chrome.runtime && chrome.runtime.lastError;
          if (lastError) {
            reject(new Error(lastError.message));
            return;
          }
          resolve(result);
        });
      });
    }

    return {
      getSettings(keys) {
        return invoke(api.storage.sync, api.storage.sync.get, [keys]);
      },
      async setSettings(values) {
        await invoke(api.storage.sync, api.storage.sync.set, [values]);
      },
      async getActiveTab() {
        const tabs = await invoke(api.tabs, api.tabs.query, [{ active: true, currentWindow: true }]);
        return tabs[0] || {};
      },
      sendTabMessage(tabId, message) {
        return invoke(api.tabs, api.tabs.sendMessage, [tabId, message]);
      },
      async openPage(path) {
        await invoke(api.tabs, api.tabs.create, [{ url: api.runtime.getURL(path) }]);
      },
    };
  }

  const platform = { create };
  global.ExtensionPlatform = platform;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = platform;
  }
})(globalThis);
