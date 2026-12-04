const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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
