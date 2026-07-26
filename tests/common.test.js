const test = require("node:test");
const assert = require("node:assert/strict");
global.AppCore = require("../app-core.js");
const { translateText } = require("../common.js");

test("joins Google translation response fragments", async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => [[["Merhaba", "Hello"], [" dünya", " world"]]],
  });
  assert.equal(await translateText("Hello world", "tr", fetchImpl), "Merhaba dünya");
});

test("throws an actionable error for a failed response", async () => {
  const fetchImpl = async () => ({ ok: false, status: 429 });
  await assert.rejects(
    () => translateText("Hello", "tr", fetchImpl),
    /Translation service returned 429/
  );
});

test("throws when the response has no translated text", async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => [] });
  await assert.rejects(
    () => translateText("Hello", "tr", fetchImpl),
    /Translation service returned no text/
  );
});
