const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../platform.js");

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

test("uses Promise-style browser APIs", async () => {
  const browser = {
    runtime: { getURL: (path) => `moz-extension://id/${path}` },
    storage: { sync: { get: async () => ({ lyricsColor: "#fff000" }), set: async () => {} } },
    tabs: {
      query: async () => [{ id: 8, url: "https://open.spotify.com/" }],
      sendMessage: async () => ({ ok: true }),
      create: async () => ({}),
    },
  };
  assert.equal((await create({ browser }).getActiveTab()).id, 8);
});
