const test = require("node:test");
const assert = require("node:assert/strict");
global.AppCore = require("../app-core.js");
const { translateLyrics, translateText } = require("../common.js");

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

test("retranslation excludes the previous inserted translation from its source", async () => {
  const originalDocument = global.document;
  const attributes = new Map();
  const lines = [];
  const lyrics = {
    innerText: "Original lyric\nPrevious translation",
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    getElementsByClassName: (className) =>
      className === "lyrics-translator-line" ? lines : [],
    append: (line) => lines.push(line),
  };
  const previousTranslation = {
    remove: () => {
      lyrics.innerText = "Original lyric";
      lines.splice(lines.indexOf(previousTranslation), 1);
    },
  };
  lines.push(previousTranslation);
  global.document = {
    createElement: () => ({ style: {} }),
  };

  try {
    let sourceText;
    const result = await translateLyrics(
      lyrics,
      "tr",
      "#a78bfa",
      async (text) => {
        sourceText = text;
        return "Yeni çeviri";
      }
    );

    assert.equal(result, "translated");
    assert.equal(sourceText, "Original lyric");
    assert.equal(lines.length, 1);
    assert.equal(lines[0].textContent, "Yeni çeviri");
  } finally {
    global.document = originalDocument;
  }
});
