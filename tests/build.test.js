const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const buildScriptPath = path.resolve("scripts/build.mjs");
const buildModulePromise = import(pathToFileURL(buildScriptPath).href);
const packageScriptPath = path.resolve("scripts/package-store.mjs");
const packageModulePromise = import(pathToFileURL(packageScriptPath).href);
const packagedFiles = [
  "LICENSE",
  ...["de", "en", "es", "fr", "pt_BR", "tr"].map((locale) => `_locales/${locale}/messages.json`),
  "ai/provider.js",
  "ai/session-background.js",
  "aiSettings.html",
  "background/firefox-consent.js",
  "background/spotify-tabs.js",
  "content/ai.css",
  "content/lyrics.css",
  "content/runtime.js",
  "editLanguages.html",
  "googleConsent.html",
  "icons/icon-128.png",
  "icons/icon-16.png",
  "icons/icon-48.png",
  "manifest.json",
  "popup.html",
  "popup/popup.css",
  "popup/popup.js",
  "settings/ai.css",
  "settings/ai.js",
  "settings/google-consent.js",
  "settings/languages.css",
  "settings/languages.js",
  "shared/app-core.js",
  "shared/languages.js",
  "shared/localize.js",
  "shared/platform.js",
];

function createRepositoryFixture(t) {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lyrics-build-test-"));
  const repositoryRoot = path.join(temporaryRoot, "repository");
  fs.mkdirSync(repositoryRoot);
  fs.cpSync("src", path.join(repositoryRoot, "src"), { recursive: true });
  fs.copyFileSync("LICENSE", path.join(repositoryRoot, "LICENSE"));
  fs.copyFileSync("package.json", path.join(repositoryRoot, "package.json"));

  t.after(() => {
    const distPath = path.join(repositoryRoot, "dist");
    if (fs.existsSync(distPath) && fs.lstatSync(distPath).isSymbolicLink()) {
      fs.unlinkSync(distPath);
    }
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  });

  return { repositoryRoot, temporaryRoot };
}

function runBuild() {
  execFileSync(process.execPath, ["scripts/build.mjs"], { stdio: "pipe" });
}

function readStoredZip(zipPath) {
  const archive = fs.readFileSync(zipPath);
  const entries = new Map();
  let offset = 0;

  while (offset + 4 <= archive.length && archive.readUInt32LE(offset) === 0x04034b50) {
    const compressionMethod = archive.readUInt16LE(offset + 8);
    const compressedSize = archive.readUInt32LE(offset + 18);
    const fileNameLength = archive.readUInt16LE(offset + 26);
    const extraLength = archive.readUInt16LE(offset + 28);
    const fileNameStart = offset + 30;
    const contentsStart = fileNameStart + fileNameLength + extraLength;
    const fileName = archive.subarray(fileNameStart, contentsStart - extraLength).toString("utf8");

    assert.equal(compressionMethod, 0);
    entries.set(fileName, archive.subarray(contentsStart, contentsStart + compressedSize));
    offset = contentsStart + compressedSize;
  }

  assert.equal(archive.readUInt32LE(offset), 0x02014b50);
  return entries;
}

test("builds loadable Chrome and Firefox manifests from one source", () => {
  runBuild();
  const sourceManifest = JSON.parse(fs.readFileSync("src/manifest.json", "utf8"));
  const packageMetadata = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const chrome = JSON.parse(fs.readFileSync("dist/chrome/manifest.json", "utf8"));
  const firefox = JSON.parse(fs.readFileSync("dist/firefox/manifest.json", "utf8"));
  const legacy = JSON.parse(fs.readFileSync("dist/firefox-115/manifest.json", "utf8"));

  assert.equal(sourceManifest.version, "1.5.1");
  assert.equal(packageMetadata.version, sourceManifest.version);
  assert.equal(chrome.version, sourceManifest.version);
  assert.equal(legacy.version, sourceManifest.version);
  assert.equal(firefox.version, "1.5.1.1");
  assert.equal(chrome.manifest_version, 3);
  const providerOrigins = ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"];
  assert.deepEqual(chrome.optional_host_permissions, providerOrigins);
  assert.deepEqual(firefox.optional_permissions, providerOrigins);
  assert.deepEqual(chrome.background, { service_worker: "ai/session-background.js" });
  assert.equal(fs.existsSync("dist/chrome/ai/background.js"), false);
  assert.deepEqual(firefox.background.scripts, ["shared/app-core.js", "background/firefox-consent.js", "background/spotify-tabs.js", "ai/provider.js", "ai/session-background.js"]);
  for (const manifest of [chrome, firefox]) {
    assert.deepEqual(manifest.host_permissions, ["http://open.spotify.com/*", "https://open.spotify.com/*"]);
    assert.deepEqual(manifest.host_permissions, manifest.content_scripts[0].matches);
    assert.ok(manifest.permissions.includes("scripting"));
  }
  assert.equal(chrome.browser_specific_settings, undefined);
  assert.equal(firefox.browser_specific_settings.gecko.id, "lyrics_translator@firefox");
  assert.deepEqual(firefox.browser_specific_settings.gecko.data_collection_permissions, {
    required: ["websiteContent"], optional: ["authenticationInfo"],
  });
  assert.equal(firefox.browser_specific_settings.gecko.strict_min_version, "140.0");
  assert.deepEqual(legacy, {
    ...firefox,
    version: sourceManifest.version,
    browser_specific_settings: { gecko: {
      id: firefox.browser_specific_settings.gecko.id,
      strict_min_version: "115.0", strict_max_version: "139.*",
    } },
  });
  assert.deepEqual(chrome.content_scripts[0].js, ["content/runtime.js"]);
  assert.equal(fs.existsSync(path.join("dist/chrome", "popup.html")), true);
  assert.equal(fs.existsSync(path.join("dist/firefox", "editLanguages.html")), true);
});

test("packages only the exact runtime file allowlist", () => {
  runBuild();

  for (const targetName of ["chrome", "firefox-115", "firefox"]) {
    const root = path.join("dist", targetName);
    const files = fs.readdirSync(root, { recursive: true })
      .filter((name) => fs.statSync(path.join(root, name)).isFile())
      .map((name) => name.split(path.sep).join("/"));
    assert.deepEqual(files.sort(), packagedFiles);
  }
});

test("writes generated manifests with a trailing newline", () => {
  runBuild();

  assert.equal(fs.readFileSync("dist/chrome/manifest.json", "utf8").endsWith("\n"), true);
  assert.equal(fs.readFileSync("dist/firefox/manifest.json", "utf8").endsWith("\n"), true);
});

test("replaces manifest arrays while recursively merging objects", async () => {
  const { mergeManifestObjects } = await buildModulePromise;
  const base = {
    permissions: ["activeTab", "storage"],
    action: { default_popup: "popup.html", default_title: "Translate" },
  };
  const overlay = {
    permissions: ["storage"],
    action: { default_title: "Lyrics Translator" },
  };

  assert.deepEqual(mergeManifestObjects(base, overlay), {
    permissions: ["storage"],
    action: { default_popup: "popup.html", default_title: "Lyrics Translator" },
  });
});

test("invalid Firefox input leaves both existing target outputs unchanged", async (t) => {
  const { buildRepository } = await buildModulePromise;
  const { repositoryRoot } = createRepositoryFixture(t);
  const chromeMarker = path.join(repositoryRoot, "dist", "chrome", "marker.txt");
  const firefoxMarker = path.join(repositoryRoot, "dist", "firefox", "marker.txt");
  fs.mkdirSync(path.dirname(chromeMarker), { recursive: true });
  fs.mkdirSync(path.dirname(firefoxMarker), { recursive: true });
  fs.writeFileSync(chromeMarker, "keep chrome", "utf8");
  fs.writeFileSync(firefoxMarker, "keep firefox", "utf8");
  fs.writeFileSync(path.join(repositoryRoot, "src", "manifests", "firefox.json"), "[]\n", "utf8");

  await assert.rejects(
    buildRepository(repositoryRoot, { log() {} }),
    /Expected a JSON object/,
  );
  assert.equal(fs.readFileSync(chromeMarker, "utf8"), "keep chrome");
  assert.equal(fs.readFileSync(firefoxMarker, "utf8"), "keep firefox");
});

test("rejects a linked dist parent without deleting external output", async (t) => {
  const { buildRepository } = await buildModulePromise;
  const { repositoryRoot, temporaryRoot } = createRepositoryFixture(t);
  const externalDist = path.join(temporaryRoot, "external-dist");
  const externalMarker = path.join(externalDist, "chrome", "marker.txt");
  fs.mkdirSync(path.dirname(externalMarker), { recursive: true });
  fs.writeFileSync(externalMarker, "do not delete", "utf8");

  const distPath = path.join(repositoryRoot, "dist");
  fs.symlinkSync(externalDist, distPath, process.platform === "win32" ? "junction" : "dir");
  assert.equal(fs.lstatSync(distPath).isSymbolicLink(), true);
  assert.equal(fs.realpathSync(distPath), fs.realpathSync(externalDist));

  await assert.rejects(
    buildRepository(repositoryRoot, { log() {} }),
    /linked or non-local build directory/,
  );
  assert.equal(fs.readFileSync(externalMarker, "utf8"), "do not delete");
});

test("creates store ZIPs with extension files and manifest at the archive root", async () => {
  const { packageStoreArchives } = await packageModulePromise;
  const archives = await packageStoreArchives(process.cwd(), { log() {} });

  assert.deepEqual(
    archives.map((archivePath) => path.basename(archivePath)),
    [
      "lyrics-translator-on-spotify-chrome-1.5.1.zip",
      "lyrics-translator-on-spotify-firefox-115-1.5.1.zip",
      "lyrics-translator-on-spotify-firefox-1.5.1.1.zip",
    ],
  );

  for (const archivePath of archives) {
    const entries = readStoredZip(archivePath);
    assert.deepEqual([...entries.keys()].sort(), packagedFiles);
    const manifest = JSON.parse(entries.get("manifest.json").toString("utf8"));
    for (const page of [manifest.action.default_popup, "editLanguages.html", "aiSettings.html", "googleConsent.html"]) {
      const html = entries.get(page).toString("utf8");
      const assets = html.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="([^"]+)"/g);
      for (const [, asset] of assets) {
        const assetPath = path.posix.join(path.posix.dirname(page), asset);
        assert.ok(entries.has(assetPath), `${page} references missing asset: ${asset}`);
      }
    }
  }

  const chromeManifest = JSON.parse(
    readStoredZip(archives[0]).get("manifest.json").toString("utf8"),
  );
  const firefoxManifest = JSON.parse(
    readStoredZip(archives[2]).get("manifest.json").toString("utf8"),
  );
  assert.equal(chromeManifest.browser_specific_settings, undefined);
  assert.equal(
    firefoxManifest.browser_specific_settings.gecko.id,
    "lyrics_translator@firefox",
  );
});

test("rejects a linked package directory without changing external files", async (t) => {
  const { packageStoreArchives } = await packageModulePromise;
  const { repositoryRoot, temporaryRoot } = createRepositoryFixture(t);
  const externalPackages = path.join(temporaryRoot, "external-packages");
  const externalMarker = path.join(externalPackages, "marker.txt");
  fs.mkdirSync(externalPackages, { recursive: true });
  fs.writeFileSync(externalMarker, "do not delete", "utf8");

  const packagesPath = path.join(repositoryRoot, "dist", "packages");
  fs.mkdirSync(path.dirname(packagesPath), { recursive: true });
  fs.symlinkSync(
    externalPackages,
    packagesPath,
    process.platform === "win32" ? "junction" : "dir",
  );

  await assert.rejects(
    packageStoreArchives(repositoryRoot, { log() {} }),
    /linked or non-local package directory/,
  );
  assert.equal(fs.readFileSync(externalMarker, "utf8"), "do not delete");
});
