const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createLyricsLine,
  flushAsyncWork,
  installDomGlobals,
} = require("./dom-fixture.js");

const commonPath = require.resolve("../src/content/translation.js");
const contentPath = require.resolve("../src/content/spotify.js");

function installExtension(t, beforeLoad = () => {}, runtime = {}) {
  const dom = installDomGlobals();
  const originalGlobals = new Map();
  const requests = [];
  const replacements = {
    AppCore: require("../src/shared/app-core.js"),
    SongLyricsSelector: '[data-testid="lyrics-line"]',
    TranslationLineClass: "lyrics-translator-line",
    browser: {
      runtime: {
        getURL: () => "chrome-extension://test/",
        onMessage: { addListener() {} },
        ...runtime,
      },
      storage: {
        sync: {
          async get() {
            return {
              autoTranslate: true,
              defaultTargetLanguage: "tr",
              lyricsColor: "#a78bfa",
            };
          },
        },
      },
    },
    fetch: async (url) => {
      const requestUrl = new URL(url);
      const source = requestUrl.searchParams.get("q");
      requests.push(source);
      return {
        ok: true,
        async json() {
          return [[[`TR:${source}`, source]]];
        },
      };
    },
  };

  for (const [key, value] of Object.entries(replacements)) {
    originalGlobals.set(key, {
      exists: Object.hasOwn(globalThis, key),
      value: globalThis[key],
    });
    globalThis[key] = value;
  }

  beforeLoad(dom.document);
  delete require.cache[commonPath];
  delete require.cache[contentPath];
  require(commonPath);
  require(contentPath);

  t.after(() => {
    delete require.cache[commonPath];
    delete require.cache[contentPath];
    for (const [key, original] of originalGlobals) {
      if (original.exists) {
        globalThis[key] = original.value;
      } else {
        delete globalThis[key];
      }
    }
    dom.cleanup();
  });

  return { document: dom.document, requests };
}

function createSurface(document, text) {
  const surface = document.createElement("section");
  const line = createLyricsLine(document, text);
  surface.append(line.row);
  return { surface, ...line };
}

test("keeps discovering sibling lyrics and replacement Spotify surfaces", async (t) => {
  let first;
  const { document, requests } = installExtension(t, (documentRef) => {
    first = createSurface(documentRef, "First");
    documentRef.body.append(first.surface);
  });
  await flushAsyncWork();

  const sibling = createLyricsLine(document, "Sibling");
  first.surface.append(sibling.row);
  await flushAsyncWork();

  first.surface.remove();
  const replacement = createSurface(document, "Replacement");
  document.body.append(replacement.surface);
  await flushAsyncWork();

  assert.deepEqual(requests, ["First", "Sibling", "Replacement"]);
});

test("retranslates added descendants and character-data changes without an observer loop", async (t) => {
  const { document, requests } = installExtension(t);
  const current = createSurface(document, "Hello");
  document.body.append(current.surface);
  await flushAsyncWork();

  current.textNode.data = "Goodbye";
  await flushAsyncWork();

  current.lyrics.append(document.createTextNode(" moon"));
  await flushAsyncWork();

  const emphasis = document.createElement("span");
  emphasis.append("!");
  current.lyrics.append(emphasis);
  await flushAsyncWork();

  const nestedDiv = document.createElement("div");
  nestedDiv.append(" nested");
  current.lyrics.append(nestedDiv);
  await flushAsyncWork();

  assert.deepEqual(requests, [
    "Hello",
    "Goodbye",
    "Goodbye moon",
    "Goodbye moon!",
    "Goodbye moon! nested",
  ]);
  assert.equal(
    current.lyrics.getElementsByClassName("lyrics-translator-line").length,
    1
  );
});

test("Firefox upgrade with auto-translate enabled leaves startup, observer and manual requests blocked until consent", async t => {
  let allowed = false, onMessage;
  const { document, requests } = installExtension(t, doc => {
    doc.body.append(createSurface(doc, "First").surface);
  }, {
    getURL: () => "moz-extension://test/",
    onMessage: { addListener(handler) { onMessage = handler; } },
    async sendMessage(message) {
      assert.equal(message.type, "google:consent");
      return allowed;
    },
  });
  const translate = () => new Promise(resolve => {
    onMessage({ type: "lyrics:translate", targetLanguage: "tr", lyricsColor: "#abcdef" }, {}, resolve);
  });
  await flushAsyncWork();
  document.body.append(createSurface(document, "Second").surface);
  await flushAsyncWork();
  assert.equal((await translate()).summary.state, "google-blocked");
  assert.deepEqual(requests, []);
  allowed = true;
  assert.equal((await translate()).summary.translated, 2);
  assert.deepEqual(requests.sort(), ["First", "Second"]);
  allowed = false;
  document.body.append(createSurface(document, "Third").surface);
  await flushAsyncWork();
  assert.equal((await translate()).summary.state, "google-blocked");
  assert.equal(requests.length, 2);
});

test("an open Spotify tab refreshes AI and handles Google consent without subscribing to local credentials", async t => {
  let receive, refreshed = 0, allowed = false;
  const { requests } = installExtension(t, doc => doc.body.append(createSurface(doc, "Harbor").surface), {
    getURL: () => "moz-extension://test/",
    onMessage: { addListener(fn) { receive = fn; } }, async sendMessage() { return allowed; },
  });
  const previous = globalThis.refreshLyricsAI;
  globalThis.refreshLyricsAI = () => { refreshed++; };
  t.after(() => { if (previous) globalThis.refreshLyricsAI = previous; else delete globalThis.refreshLyricsAI; });
  const send = msg => new Promise(resolve => receive(msg, {}, resolve));
  await flushAsyncWork();
  await send({ type: "ai:changed" });
  assert.equal(refreshed, 1);
  assert.deepEqual(requests, []);
  allowed = true;
  await send({ type: "lyrics:google-consent-changed", allowed: true });
  assert.deepEqual(requests, ["Harbor"]);
  allowed = false;
  await send({ type: "lyrics:google-consent-changed", allowed: false });
  assert.equal((await send({ type: "lyrics:translate", targetLanguage: "tr", lyricsColor: "#abcdef" })).summary.state, "google-blocked");
});
