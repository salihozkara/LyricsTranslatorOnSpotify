require("./i18n-fixture.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
global.AppCore = require("../src/shared/app-core.js");
const {
  createLatestIntentRunner,
  getControlDisabledState,
  getStatusPresentation,
  getPopupViewModel,
} = require("../src/popup/popup.js");

test("describes unsupported pages with an actionable message", () => {
  assert.deepEqual(getStatusPresentation("unsupported"), {
    tone: "neutral",
    label: "Open Spotify",
    detail: "Open lyrics on Spotify, then come back here.",
  });
});

test("identifies a Google rate limit in the popup", () => {
  const status = getStatusPresentation("failed", { failed: 2, failureReason: "googleRateLimited" });
  assert.match(status.detail, /Failed 2/);
  assert.match(status.detail, /Google Translate is limiting requests/);
});

test("describes partial translation without claiming full success", () => {
  const result = getStatusPresentation("partial", { translated: 4, failed: 1 });
  assert.equal(result.tone, "warning");
  assert.equal(result.label, "Partly translated");
  assert.match(result.detail, /Translated 4/);
  assert.match(result.detail, /Failed 1/);
  assert.match(result.detail, /try translating again/i);
});

test("disables translation outside Spotify and preserves configured values", () => {
  const model = getPopupViewModel(
    { defaultTargetLanguage: "tr", lyricsColor: "#123456", autoTranslate: true, disabledLanguages: [], customLanguages: [] },
    [{ name: "Türkçe", code: "tr" }],
    { id: 1, url: "https://example.com" }
  );
  assert.equal(model.canTranslate, false);
  assert.equal(model.targetLanguage, "tr");
  assert.equal(model.lyricsColor, "#123456");
});

test("matches a mixed-case legacy custom default without choosing or persisting a fallback", () => {
  const legacyPortuguese = {
    name: "Português (Brasil)",
    code: "PT-BR",
    legacyMetadata: "preserve",
  };
  const model = getPopupViewModel(
    {
      defaultTargetLanguage: "PT-BR",
      lyricsColor: "#123456",
      autoTranslate: false,
      disabledLanguages: [],
      customLanguages: [legacyPortuguese],
    },
    [{ name: "English", code: "en" }],
    { id: 1, url: "https://open.spotify.com/track/example" }
  );

  assert.equal(model.targetLanguage, "PT-BR");
  assert.equal(model.targetLanguageChanged, false);
  assert.equal(model.availableLanguages[1].code, "PT-BR");
  assert.equal(model.availableLanguages[1].legacyMetadata, "preserve");
  assert.deepEqual(legacyPortuguese, {
    name: "Português (Brasil)",
    code: "PT-BR",
    legacyMetadata: "preserve",
  });
});

test("keeps every setting control disabled when initialization has no view model", () => {
  assert.deepEqual(getControlDisabledState(null, false), {
    language: true,
    autoTranslate: true,
    lyricsColor: true,
    resetColor: true,
    colorPresets: true,
    translate: true,
    reset: true,
  });
});

test("applies only the latest color intent after overlapping persistence", async () => {
  let releaseFirstWrite;
  const firstWrite = new Promise((resolve) => {
    releaseFirstWrite = resolve;
  });
  const writes = [];
  const appliedColors = [];
  const runner = createLatestIntentRunner();

  const completed = runner.enqueue("color", {
    persist: async () => {
      writes.push("#a78bfa");
      await firstWrite;
      return true;
    },
    effect: async () => {
      appliedColors.push("#a78bfa");
    },
  });
  runner.enqueue("color", {
    persist: async () => {
      writes.push("#1ed760");
      return true;
    },
    effect: async () => {
      appliedColors.push("#1ed760");
    },
  });

  assert.deepEqual(writes, ["#a78bfa"]);
  releaseFirstWrite();
  await completed;

  assert.deepEqual(writes, ["#a78bfa", "#1ed760"]);
  assert.deepEqual(appliedColors, ["#1ed760"]);
});

test("does not auto-translate a stale enabled intent after it is toggled off", async () => {
  let releaseEnabledWrite;
  const enabledWrite = new Promise((resolve) => {
    releaseEnabledWrite = resolve;
  });
  const writes = [];
  const messages = [];
  const runner = createLatestIntentRunner();

  const completed = runner.enqueue("autoTranslate", {
    persist: async () => {
      writes.push(true);
      await enabledWrite;
      return true;
    },
    effect: async () => {
      messages.push("lyrics:translate");
    },
  });
  runner.enqueue("autoTranslate", {
    persist: async () => {
      writes.push(false);
      return true;
    },
  });

  releaseEnabledWrite();
  await completed;

  assert.deepEqual(writes, [true, false]);
  assert.deepEqual(messages, []);
});

test("a fresh install with an unsupported browser language selects English if available", (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { language: "eo" } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else delete globalThis.navigator;
  });
  const model = getPopupViewModel({}, [{ code: "tr" }, { code: "en" }], {});
  assert.equal(model.targetLanguage, "en");
});
