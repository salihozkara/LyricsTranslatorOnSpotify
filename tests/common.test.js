const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createLyricsLine,
  installDomGlobals,
} = require("./dom-fixture.js");
globalThis.chrome = { runtime: { getURL: () => "chrome-extension://test/" } };
global.AppCore = require("../src/shared/app-core.js");
const {
  clearTranslationCache,
  resetSongLyrics,
  stopGoogleTranslation,
  translateLyrics,
  translateSongLyrics,
  translateText,
} = require("../src/content/translation.js");

function connectLyrics(t, text = "Original lyric") {
  const dom = installDomGlobals();
  const line = createLyricsLine(dom.document, text);
  dom.document.body.append(line.row);
  t.after(dom.cleanup);
  return { ...dom, ...line };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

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

test("same-language recycled lyrics retranslate from the new source fingerprint", async (t) => {
  const { lyrics, textNode } = connectLyrics(t);
  const sources = [];
  const translateImpl = async (text) => {
    sources.push(text);
    return `TR:${text}`;
  };

  assert.equal(
    await translateLyrics(lyrics, "tr", "#a78bfa", translateImpl),
    "translated"
  );
  textNode.data = "Recycled lyric";
  assert.equal(
    await translateLyrics(lyrics, "tr", "#a78bfa", translateImpl),
    "translated"
  );

  const lines = lyrics.getElementsByClassName("lyrics-translator-line");
  assert.deepEqual(sources, ["Original lyric", "Recycled lyric"]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].textContent, "TR:Recycled lyric");
});

test("standard translation excludes the AI explanation, translation and controls", async (t) => {
  const { row, document } = connectLyrics(t, "The harbor is home");
  for (const role of ["note", "translation", "line"]) {
    const element = document.createElement(role === "line" ? "button" : "p");
    element.setAttribute("data-lt-ai-ui", role);
    element.append("Injected text");
    row.append(element);
  }
  await translateLyrics(row, "tr", "#abcdef", async text => {
    assert.equal(text, "The harbor is home");
    return "Liman benim evim";
  });
  assert.equal(row.querySelector(".lyrics-translator-line").textContent, "Liman benim evim");
});

test("manual translation treats nested matching divs as one lyric container", async (t) => {
  const { document, lyrics } = connectLyrics(t);
  const nested = document.createElement("div");
  nested.append(" nested");
  lyrics.append(nested);
  const requests = [];
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const source = new URL(url).searchParams.get("q");
    requests.push(source);
    return {
      ok: true,
      async json() {
        return [[[`TR:${source}`, source]]];
      },
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const summary = await translateSongLyrics("tr", "#a78bfa", document);

  assert.deepEqual(requests, ["Original lyric nested"]);
  assert.equal(summary.translated, 1);
});

test("reset invalidates a pending translation before it can append", async (t) => {
  const { document, lyrics } = connectLyrics(t);
  const request = deferred();

  const pending = translateLyrics(
    lyrics,
    "tr",
    "#a78bfa",
    () => request.promise
  );
  await resetSongLyrics(document);
  request.resolve("Eski çeviri");

  assert.equal(await pending, "skipped");
  assert.equal(lyrics.getAttribute("data-lyrics-translator-language"), null);
  assert.equal(
    lyrics.getElementsByClassName("lyrics-translator-line").length,
    0
  );
});

test("a pending translation cannot append after its lyric element disconnects", async (t) => {
  const { document, lyrics, row } = connectLyrics(t);
  const request = deferred();

  const pending = translateLyrics(
    lyrics,
    "tr",
    "#a78bfa",
    () => request.promise
  );
  row.remove();
  request.resolve("Detached translation");

  assert.equal(await pending, "skipped");
  assert.equal(
    lyrics.getElementsByClassName("lyrics-translator-line").length,
    0
  );

  document.body.append(row);
  assert.equal(
    await translateLyrics(
      lyrics,
      "tr",
      "#a78bfa",
      async () => "Reattached translation"
    ),
    "translated"
  );
});

test("a newer target language owns the element when an older request resolves last", async (t) => {
  const { lyrics } = connectLyrics(t);
  const turkish = deferred();
  const german = deferred();

  const older = translateLyrics(lyrics, "tr", "#a78bfa", () => turkish.promise);
  const newer = translateLyrics(lyrics, "de", "#1ed760", () => german.promise);
  german.resolve("Neue Übersetzung");
  assert.equal(await newer, "translated");
  turkish.resolve("Eski çeviri");
  assert.equal(await older, "skipped");

  const lines = lyrics.getElementsByClassName("lyrics-translator-line");
  assert.equal(lyrics.getAttribute("data-lyrics-translator-language"), "de");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].textContent, "Neue Übersetzung");
  assert.equal(lines[0].style.color, "#1ed760");
});

test("a stale failure cannot clear a newer request's ownership marker", async (t) => {
  const { lyrics, textNode } = connectLyrics(t);
  const olderRequest = deferred();
  const newerRequest = deferred();
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const older = translateLyrics(
    lyrics,
    "tr",
    "#a78bfa",
    () => olderRequest.promise
  );
  textNode.data = "Updated lyric";
  const newer = translateLyrics(
    lyrics,
    "tr",
    "#1ed760",
    () => newerRequest.promise
  );
  olderRequest.reject(new Error("stale request failed"));
  assert.equal(await older, "skipped");
  assert.equal(lyrics.getAttribute("data-lyrics-translator-language"), "tr");

  newerRequest.resolve("Yeni çeviri");
  assert.equal(await newer, "translated");
  assert.equal(lyrics.getAttribute("data-lyrics-translator-language"), "tr");
  assert.equal(
    lyrics.getElementsByClassName("lyrics-translator-line")[0].textContent,
    "Yeni çeviri"
  );
});

test("times out a stalled request, releases ownership, and allows a retry", { timeout: 1000 }, async (t) => {
  const { lyrics } = connectLyrics(t);
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });
  let requestSignal;
  let failureReason;
  const hangingFetch = (_url, options) => {
    requestSignal = options?.signal;
    return new Promise(() => {});
  };

  const timedResult = await Promise.race([
    translateLyrics(
      lyrics,
      "tr",
      "#a78bfa",
      (text, targetLanguage) =>
        translateText(text, targetLanguage, hangingFetch, 10),
      reason => { failureReason = reason; }
    ).then((value) => ({ settled: true, value })),
    new Promise((resolve) =>
      setTimeout(() => resolve({ settled: false }), 100)
    ),
  ]);

  assert.deepEqual(timedResult, { settled: true, value: "failed" });
  assert.equal(requestSignal.aborted, true);
  assert.equal(failureReason, "googleTimedOut");
  assert.equal(
    await translateLyrics(
      lyrics,
      "tr",
      "#a78bfa",
      async () => "Başarılı çeviri"
    ),
    "translated"
  );
  assert.equal(
    lyrics.getElementsByClassName("lyrics-translator-line")[0].textContent,
    "Başarılı çeviri"
  );
});

test("reuses a chorus translation across rows but keeps target languages separate", async (t) => {
  const { document } = connectLyrics(t, "A repeated chorus");
  document.body.append(createLyricsLine(document, "A repeated chorus").row);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const language = new URL(url).searchParams.get("tl");
    calls.push(language);
    return { ok: true, json: async () => [[["Translated " + language]]] };
  });
  assert.equal((await translateSongLyrics("tr", "#abcdef", document)).translated, 2);
  assert.equal((await translateSongLyrics("de", "#abcdef", document)).translated, 2);
  assert.deepEqual(calls, ["tr", "de"]);
});

test("clearing the song cache keeps rendered lyrics and fetches a fresh translation on demand", async (t) => {
  const { document, row } = connectLyrics(t, "Cache test lyric");
  let count = 0;
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => [[[`Version ${++count}`]]] }));
  const translate = () => translateSongLyrics("tr", "#abcdef", document);
  await translate();
  await translate();
  clearTranslationCache(false, document);
  assert.equal(row.querySelector(".lyrics-translator-line").textContent, "Version 1");
  await translate();
  assert.equal(row.querySelector(".lyrics-translator-line").textContent, "Version 2");
});

test("a rate-limited batch stops starting requests and the next attempt reuses translated rows", async (t) => {
  const { document, row } = connectLyrics(t, "Already translated test line");
  for (let n = 1; n <= 6; n++) document.body.append(createLyricsLine(document, "Rate limit test " + n).row);
  let blocked = true;
  const requests = [];
  t.mock.method(globalThis, "fetch", async url => {
    const line = new URL(url).searchParams.get("q");
    requests.push(line);
    if (blocked && line.startsWith("Rate limit")) return { ok: false, status: 429 };
    return { ok: true, json: async () => [[["Translated " + line]]] };
  });
  const first = await translateSongLyrics("tr", "#abcdef", document);
  assert.equal(first.failureReason, "googleRateLimited");
  assert.equal(first.translated, 1);
  assert.ok(requests.length < 7);
  const displayed = row.querySelector(".lyrics-translator-line");
  blocked = false;
  const retry = await translateSongLyrics("tr", "#abcdef", document);
  assert.equal(retry.state, "translated");
  assert.equal(retry.translated, 6);
  assert.equal(row.querySelector(".lyrics-translator-line"), displayed);
  assert.equal(requests.filter(line => line === "Already translated test line").length, 1);
});

test("translates only the source when Spotify supplies its own translation", async (t) => {
  const { document, row, textNode } = connectLyrics(t);
  textNode.data = "";
  const original = document.createElement("div");
  const native = document.createElement("div");
  original.append("Original words");
  native.append("Spotify translation");
  row.append(original, native);
  const inputs = [];
  await translateLyrics(row, "tr", "#abcdef", async (text) => {
    inputs.push(text);
    return "Çeviri";
  });
  assert.deepEqual(inputs, ["Original words"]);
  await resetSongLyrics(document);
  assert.equal(row.textContent, "Original wordsSpotify translation");
});

test("reset stops queued rows and prevents late responses from restoring translations", async (t) => {
  const { document } = connectLyrics(t, "Batch row zero");
  for (let i = 1; i < 7; i++) document.body.append(createLyricsLine(document, "Batch row " + i).row);
  const gate = deferred();
  const calls = t.mock.method(globalThis, "fetch", async () => {
    await gate.promise;
    return { ok: true, json: async () => [[["Rendered"]]] };
  });
  const pending = translateSongLyrics("tr", "#abcdef", document);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.mock.callCount(), 3);
  await resetSongLyrics(document);
  gate.resolve();
  assert.equal((await pending).skipped, 7);
  assert.equal(calls.mock.callCount(), 3);
  assert.equal(document.querySelectorAll(".lyrics-translator-line").length, 0);
});

test("the Google transport fails closed for missing or unreadable Firefox consent", async t => {
  const runtime = { getURL: () => "moz-extension://test/" };
  t.mock.method(globalThis.chrome.runtime, "getURL", runtime.getURL);
  for (const response of [false, undefined, { allowed: true }, new Error("unavailable")]) {
    globalThis.chrome.runtime.sendMessage = async () => {
      if (response instanceof Error) throw response;
      return response;
    };
    await assert.rejects(translateText("line", "tr", () => assert.fail("unexpected fetch")), /Google translation is blocked/);
  }
  delete globalThis.chrome.runtime.sendMessage;
});

test("revocation after a batch starts is checked again at the network boundary", async t => {
  const { document } = connectLyrics(t, "In flight");
  t.mock.method(globalThis.chrome.runtime, "getURL", () => "moz-extension://test/");
  let checks = 0;
  globalThis.chrome.runtime.sendMessage = async () => ++checks === 1;
  t.after(() => { delete globalThis.chrome.runtime.sendMessage; });
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected fetch"));
  t.mock.method(console, "error", () => {});
  assert.equal((await translateSongLyrics("tr", "#abcdef", document)).failed, 1);
  assert.equal(fetch.mock.callCount(), 0);
});

test("withdrawal cancels active transports and a delayed affirmative consent reply cannot start a request", async t => {
  connectLyrics(t);
  t.mock.method(globalThis.chrome.runtime, "getURL", () => "moz-extension://test/");
  const consent = deferred();
  const started = deferred();
  let reads = 0;
  globalThis.chrome.runtime.sendMessage = async () => ++reads === 1 || consent.promise;
  t.after(() => { delete globalThis.chrome.runtime.sendMessage; });
  const active = translateText("active", "tr", (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
    started.resolve();
  }));
  await started.promise;
  const secondFetch = t.mock.fn(() => assert.fail("unexpected fetch"));
  const delayed = translateText("delayed", "tr", secondFetch);
  await Promise.resolve();
  const settlements = Promise.all([assert.rejects(active), assert.rejects(delayed, /Google translation is blocked/)]);
  await stopGoogleTranslation();
  consent.resolve(true);
  await settlements;
  assert.equal(secondFetch.mock.callCount(), 0);
});
