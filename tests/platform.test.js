const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../src/shared/platform.js");

test("wraps callback-style Chrome storage and tabs", async () => {
  const calls = [];
  const pages = [];
  const chrome = {
    runtime: { lastError: null, getURL: (path) => `chrome-extension://id/${path}` },
    storage: {
      sync: {
        get: (keys, done) => done({ autoTranslate: true }),
        set: (values, done) => { calls.push(values); done(); },
      },
    },
    tabs: {
      query: (_query, done) => done([{ id: 7, url: "https://open.spotify.com/" }]),
      sendMessage: (_id, message, done) => {
        if (message.fail) {
          chrome.runtime.lastError = { message: "The receiving end does not exist." };
          done();
          chrome.runtime.lastError = null;
          return;
        }
        done({ ok: true });
      },
      create: ({ url }, done) => { pages.push(url); done({ url }); },
    },
  };
  const api = create({ chrome });
  assert.deepEqual(await api.getSettings(["autoTranslate"]), { autoTranslate: true });
  await api.setSettings({ autoTranslate: false });
  assert.deepEqual(calls, [{ autoTranslate: false }]);
  assert.equal((await api.getActiveTab()).id, 7);
  assert.deepEqual(await api.sendTabMessage(7, { type: "translate" }), { ok: true });
  await assert.rejects(
    () => api.sendTabMessage(7, { fail: true }),
    /The receiving end does not exist\./
  );
  await api.openPage("editLanguages.html");
  assert.deepEqual(pages, ["chrome-extension://id/editLanguages.html"]);
});

test("uses Promise-style browser APIs for every operation and prefers browser", async () => {
  const calls = [];
  const browser = {
    runtime: { getURL: (path) => `moz-extension://id/${path}` },
    storage: {
      sync: {
        get: async (keys) => {
          calls.push(["get", keys]);
          return { lyricsColor: "#fff000" };
        },
        set: async (values) => {
          calls.push(["set", values]);
        },
      },
    },
    tabs: {
      query: async (query) => {
        calls.push(["query", query]);
        return [{ id: 8, url: "https://open.spotify.com/" }];
      },
      sendMessage: async (tabId, message) => {
        calls.push(["sendMessage", tabId, message]);
        return { ok: true };
      },
      create: async (details) => {
        calls.push(["create", details]);
        return details;
      },
    },
  };
  const chrome = new Proxy(
    {},
    {
      get() {
        throw new Error("Chrome must not be used when browser is available.");
      },
    }
  );
  const api = create({ browser, chrome });

  assert.deepEqual(await api.getSettings(["lyricsColor"]), {
    lyricsColor: "#fff000",
  });
  await api.setSettings({ lyricsColor: "#1ed760" });
  assert.equal((await api.getActiveTab()).id, 8);
  assert.deepEqual(await api.sendTabMessage(8, { type: "lyrics:reset" }), {
    ok: true,
  });
  await api.openPage("editLanguages.html");
  assert.deepEqual(calls, [
    ["get", ["lyricsColor"]],
    ["set", { lyricsColor: "#1ed760" }],
    ["query", { active: true, currentWindow: true }],
    ["sendMessage", 8, { type: "lyrics:reset" }],
    ["create", { url: "moz-extension://id/editLanguages.html" }],
  ]);
});

test("turns synchronous browser API throws into Promise rejections", async () => {
  const methodCalls = [
    {
      name: "getSettings",
      invoke: (api) => api.getSettings(["lyricsColor"]),
      throwFrom: "get",
    },
    {
      name: "setSettings",
      invoke: (api) => api.setSettings({ lyricsColor: "#1ed760" }),
      throwFrom: "set",
    },
    {
      name: "getActiveTab",
      invoke: (api) => api.getActiveTab(),
      throwFrom: "query",
    },
    {
      name: "sendTabMessage",
      invoke: (api) => api.sendTabMessage(8, { type: "lyrics:reset" }),
      throwFrom: "sendMessage",
    },
    {
      name: "openPage",
      invoke: (api) => api.openPage("editLanguages.html"),
      throwFrom: "create",
    },
  ];

  for (const methodCall of methodCalls) {
    const fail = (name) => {
      if (name === methodCall.throwFrom) {
        throw new Error(`${methodCall.name} exploded`);
      }
      return Promise.resolve(name === "query" ? [] : undefined);
    };
    const browser = {
      runtime: { getURL: (path) => `moz-extension://id/${path}` },
      storage: {
        sync: {
          get: () => fail("get"),
          set: () => fail("set"),
        },
      },
      tabs: {
        query: () => fail("query"),
        sendMessage: () => fail("sendMessage"),
        create: () => fail("create"),
      },
    };
    const api = create({ browser });
    let promise;
    assert.doesNotThrow(() => {
      promise = methodCall.invoke(api);
    }, `${methodCall.name} threw before returning a Promise`);
    await assert.rejects(promise, new RegExp(`${methodCall.name} exploded`));
  }
});
