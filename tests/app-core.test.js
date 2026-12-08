require("./i18n-fixture.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeSettings,
  validateCustomLanguage,
  filterLanguages,
  getAvailableLanguages,
  isSpotifyUrl,
  summarizeTranslationResults,
} = require("../src/shared/app-core.js");

test("normalizes missing settings without discarding existing custom languages", () => {
  const legacy = [{ name: "Legacy", code: "legacy_code" }];
  const result = normalizeSettings({ customLanguages: legacy }, "tr-TR");
  assert.equal(result.defaultTargetLanguage, "tr");
  assert.equal(result.lyricsColor, "#a78bfa");
  assert.equal(result.autoTranslate, false);
  assert.deepEqual(result.customLanguages, legacy);
  assert.deepEqual(result.disabledLanguages, []);
});

test("validates and normalizes a new language while rejecting duplicates", () => {
  assert.deepEqual(
    validateCustomLanguage({ name: "  Klingon  ", code: " TLH " }, []),
    { valid: true, value: { name: "Klingon", code: "tlh" } }
  );
  assert.equal(
    validateCustomLanguage(
      { name: "Turkish copy", code: "TR" },
      [{ name: "Türkçe", code: "tr" }]
    ).error,
    "That language code already exists."
  );
});

test("allows an existing custom language to retain its own code while editing", () => {
  const result = validateCustomLanguage(
    { name: "Klingon updated", code: "tlh" },
    [{ name: "Klingon", code: "tlh" }],
    "tlh"
  );
  assert.equal(result.valid, true);
});

test("filters by name and code without case sensitivity", () => {
  const items = [{ name: "Türkçe", code: "tr" }, { name: "English", code: "en" }];
  assert.deepEqual(filterLanguages(items, " EN "), [items[1]]);
  assert.deepEqual(filterLanguages(items, "türk"), [items[0]]);
});

test("merges enabled built-in and custom languages without duplicate codes", () => {
  const result = getAvailableLanguages(
    [{ name: "English", code: "en" }, { name: "Türkçe", code: "tr" }],
    [{ name: "English custom", code: "EN" }, { name: "Klingon", code: "tlh" }],
    ["tr"]
  );
  assert.deepEqual(result, [
    { name: "English", code: "en" },
    { name: "Klingon", code: "tlh", isCustom: true },
  ]);
});

test("recognizes only http and https open.spotify.com pages", () => {
  assert.equal(isSpotifyUrl("https://open.spotify.com/lyrics"), true);
  assert.equal(isSpotifyUrl("http://open.spotify.com/track/1"), true);
  assert.equal(isSpotifyUrl("https://example.com/?next=open.spotify.com"), false);
  assert.equal(isSpotifyUrl("chrome://extensions"), false);
});

test("summarizes translated, skipped, and failed lyric lines", () => {
  assert.deepEqual(
    summarizeTranslationResults(["translated", "skipped", "failed", "translated"]),
    { translated: 2, skipped: 1, failed: 1, total: 4, state: "partial" }
  );
  assert.equal(summarizeTranslationResults([]).state, "empty");
  assert.equal(summarizeTranslationResults(["skipped"]).state, "unchanged");
  assert.equal(summarizeTranslationResults(["translated", "skipped"]).state, "translated");
});

test("Firefox checks actual website consent when present, otherwise only a local affirmative decision", async () => {
  let permissions = {}, choice;
  const api = {
    runtime: { getURL: () => "moz-extension://test/" },
    permissions: { async getAll() { return permissions; } },
    storage: {
      local: { async get(key) { assert.equal(key, "googleLyricsConsent"); return { [key]: choice }; } },
      sync: { get() { assert.fail("a synced preference cannot grant consent"); } },
    },
  };
  const { getGoogleConsent } = require("../src/shared/app-core.js");
  for (choice of [undefined, null, "true", false]) {
    const state = await getGoogleConsent(api);
    assert.equal(state.allowed, false);
    assert.equal(state.decided, choice === false);
  }
  choice = true;
  assert.deepEqual(await getGoogleConsent(api), { custom: true, decided: true, allowed: true });
  for (const native of [[], null, ["authenticationInfo"]]) {
    permissions = { data_collection: native };
    assert.equal((await getGoogleConsent(api)).allowed, false);
  }
  permissions.data_collection = ["websiteContent"];
  choice = false;
  assert.deepEqual(await getGoogleConsent(api), { allowed: true });
  api.permissions.getAll = async () => { throw new Error("unavailable"); };
  await assert.rejects(getGoogleConsent(api), /unavailable/);
});
test("keeps lyric display preferences in range and requires an explicit translation-only choice", () => {
  for (const size of [49, 151, "100", NaN]) {
    const settings = normalizeSettings({ translationOnly: "true", translationSize: size });
    assert.equal(settings.translationOnly, false);
    assert.equal(settings.translationSize, 72);
  }
  for (const size of [50, 100, 150]) {
    const settings = normalizeSettings({ translationOnly: true, translationSize: size });
    assert.equal(settings.translationOnly, true);
    assert.equal(settings.translationSize, size);
  }
});
