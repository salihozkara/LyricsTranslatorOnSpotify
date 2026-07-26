const test = require("node:test");
const assert = require("node:assert/strict");
global.AppCore = require("../app-core.js");
const { getStatusPresentation, getPopupViewModel } = require("../popup.js");

test("describes unsupported pages with an actionable message", () => {
  assert.deepEqual(getStatusPresentation("unsupported"), {
    tone: "neutral",
    label: "Open Spotify",
    detail: "Open lyrics on Spotify, then come back here.",
  });
});

test("describes partial translation without claiming full success", () => {
  const result = getStatusPresentation("partial", { translated: 4, failed: 1 });
  assert.equal(result.tone, "warning");
  assert.equal(result.label, "Partly translated");
  assert.match(result.detail, /4 lines translated/);
  assert.match(result.detail, /1 failed/);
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
