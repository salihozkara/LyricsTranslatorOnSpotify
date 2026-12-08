const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const english = require("../src/_locales/en/messages.json");

test("all supported locales cover the interface and its substitutions", () => {
  for (const locale of fs.readdirSync("src/_locales")) {
    const messages = JSON.parse(fs.readFileSync(path.join("src", "_locales", locale, "messages.json"), "utf8"));
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(english).sort());
    assert.ok(messages.extensionDescription.message.length <= 132);
    for (const [key, { message, placeholders }] of Object.entries(messages)) {
      assert.ok(message.trim(), locale + "/" + key);
      assert.deepEqual(placeholders, english[key].placeholders);
    }
  }
});

test("extension pages use their packaged labels and substitutions when the browser has an older catalog", async () => {
  for (const [uiLanguage, locale] of [
    ["en-US", "en"], ["de-DE", "de"], ["es-MX", "es"], ["fr-CA", "fr"],
    ["pt-BR", "pt_BR"], ["tr-TR", "tr"], ["ja", "en"],
  ]) {
    const catalog = JSON.parse(fs.readFileSync(`src/_locales/${locale}/messages.json`, "utf8"));
    const label = { dataset: { i18n: "aiListModels" } };
    const context = vm.createContext({
      chrome: { i18n: { getUILanguage: () => uiLanguage, getMessage: () => "" },
        runtime: { getURL: name => name } },
      document: { documentElement: {}, querySelectorAll: selector => selector === "[data-i18n]" ? [label] : [] },
      fetch: async url => {
        assert.equal(url, `_locales/${locale}/messages.json`);
        return { ok: true, json: async () => catalog };
      },
    });
    for (const script of ["app-core", "localize"]) {
      vm.runInContext(fs.readFileSync(`src/shared/${script}.js`, "utf8"), context);
    }
    await context.AppCore.pageMessagesReady;
    assert.equal(label.textContent, catalog.aiListModels.message);
    assert.equal(context.AppCore.message("lyricsDisplay"), catalog.lyricsDisplay.message);
    const expected = catalog.counts.message.replace("$a$", "12").replace("$b$", "34").replace("$c$", "56");
    assert.equal(context.AppCore.message("counts", 12, 34, 56), expected);
  }
});
