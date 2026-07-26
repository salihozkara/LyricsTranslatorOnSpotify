const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

test("builds loadable Chrome and Firefox manifests from one source", () => {
  execFileSync(process.execPath, ["scripts/build.mjs"], { stdio: "pipe" });
  const chrome = JSON.parse(fs.readFileSync("dist/chrome/manifest.json", "utf8"));
  const firefox = JSON.parse(fs.readFileSync("dist/firefox/manifest.json", "utf8"));

  assert.equal(chrome.manifest_version, 3);
  assert.equal(chrome.browser_specific_settings, undefined);
  assert.equal(firefox.browser_specific_settings.gecko.id, "lyrics_translator@firefox");
  assert.deepEqual(chrome.content_scripts[0].js, ["app-core.js", "common.js", "content.js"]);
  assert.equal(fs.existsSync(path.join("dist/chrome", "popup.html")), true);
  assert.equal(fs.existsSync(path.join("dist/firefox", "editLanguages.html")), true);
});
