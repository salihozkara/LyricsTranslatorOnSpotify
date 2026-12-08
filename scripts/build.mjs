import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const defaultRepositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const buildScriptPath = fileURLToPath(import.meta.url);
export const targetNames = ["chrome", "firefox-115", "firefox"];
// Firefox add-ons with the same ID need distinct versions across the two compatibility ranges.
export function targetVersion(targetName, version) {
  return targetName === "firefox" ? `${version}.1` : version;
}
const requiredManifestKeys = ["manifest_version", "name", "version"];

const contentSources = [
  "shared/app-core.js", "content/translation.js", "content/spotify.js",
  "shared/languages.js", "content/player.js", "content/ai.js",
];
const sourceFiles = [
  ...["en", "tr", "de", "es", "fr", "pt_BR"].map((locale) => `_locales/${locale}/messages.json`),
  "ai/session-background.js",
  "ai/provider.js",
  "aiSettings.html",
  "background/firefox-consent.js",
  "background/spotify-tabs.js",
  "content/ai.css",
  "content/lyrics.css",
  "editLanguages.html",
  "googleConsent.html",
  "icons/icon-16.png",
  "icons/icon-48.png",
  "icons/icon-128.png",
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
  "LICENSE",
];
export const packagedFiles = [...sourceFiles, "content/runtime.js", "manifest.json"];

function isPlainObject(value) {
  if (value === null || typeof value !== "object") {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cloneJsonValue(value) {
  if (Array.isArray(value)) {
    return value.map(cloneJsonValue);
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, cloneJsonValue(child)]),
    );
  }

  return value;
}

export function mergeManifestObjects(base, overlay) {
  if (!isPlainObject(base) || !isPlainObject(overlay)) {
    throw new TypeError("Manifest inputs must be plain objects.");
  }

  const merged = cloneJsonValue(base);
  for (const [key, overlayValue] of Object.entries(overlay)) {
    const baseValue = merged[key];
    merged[key] =
      isPlainObject(baseValue) && isPlainObject(overlayValue)
        ? mergeManifestObjects(baseValue, overlayValue)
        : cloneJsonValue(overlayValue);
  }

  return merged;
}

async function readJsonObject(filePath) {
  const value = JSON.parse(await fs.readFile(filePath, "utf8"));
  if (!isPlainObject(value)) {
    throw new TypeError(`Expected a JSON object in ${filePath}.`);
  }

  return value;
}

function validateManifest(manifest, targetName) {
  for (const key of requiredManifestKeys) {
    if (!Object.hasOwn(manifest, key)) {
      throw new Error(`${targetName} manifest is missing required key: ${key}`);
    }
  }

  if (manifest.manifest_version !== 3) {
    throw new Error(`${targetName} manifest must use Manifest V3.`);
  }
}

function resolveSourceFile(repositoryRoot, fileName) {
  return fileName === "LICENSE"
    ? path.join(repositoryRoot, fileName)
    : path.join(repositoryRoot, "src", fileName);
}

async function validateSourceFiles(repositoryRoot) {
  await Promise.all(
    sourceFiles.map(async (fileName) => {
      const sourcePath = resolveSourceFile(repositoryRoot, fileName);
      const stats = await fs.stat(sourcePath);
      if (!stats.isFile()) {
        throw new Error(`Allowlisted source is not a file: ${fileName}`);
      }
    }),
  );
}

async function lstatIfPresent(filePath) {
  try {
    return await fs.lstat(filePath);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function comparablePath(filePath) {
  const normalized = path.normalize(filePath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function pathsEqual(left, right) {
  return comparablePath(left) === comparablePath(right);
}

function linkedDirectoryError(directoryPath) {
  return new Error(`Refusing linked or non-local build directory: ${directoryPath}`);
}

async function validateDirectoryPath(directoryPath, expectedCanonicalPath) {
  const stats = await lstatIfPresent(directoryPath);
  if (!stats) {
    return;
  }

  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw linkedDirectoryError(directoryPath);
  }

  const canonicalPath = await fs.realpath(directoryPath);
  if (!pathsEqual(canonicalPath, expectedCanonicalPath)) {
    throw linkedDirectoryError(directoryPath);
  }
}

async function validateBuildPaths(repositoryRoot) {
  const resolvedRepositoryRoot = path.resolve(repositoryRoot);
  const repositoryStats = await fs.lstat(resolvedRepositoryRoot);
  if (repositoryStats.isSymbolicLink() || !repositoryStats.isDirectory()) {
    throw linkedDirectoryError(resolvedRepositoryRoot);
  }

  const canonicalRepositoryRoot = await fs.realpath(resolvedRepositoryRoot);
  const distDirectory = path.resolve(resolvedRepositoryRoot, "dist");
  const canonicalDistDirectory = path.resolve(canonicalRepositoryRoot, "dist");
  if (
    path.dirname(distDirectory) !== resolvedRepositoryRoot ||
    path.basename(distDirectory) !== "dist"
  ) {
    throw linkedDirectoryError(distDirectory);
  }
  await validateDirectoryPath(distDirectory, canonicalDistDirectory);

  const targetDirectories = {};
  for (const targetName of targetNames) {
    const targetDirectory = path.resolve(distDirectory, targetName);
    const canonicalTargetDirectory = path.resolve(canonicalDistDirectory, targetName);
    if (
      path.dirname(targetDirectory) !== distDirectory ||
      path.basename(targetDirectory) !== targetName ||
      !targetNames.includes(targetName)
    ) {
      throw linkedDirectoryError(targetDirectory);
    }
    await validateDirectoryPath(targetDirectory, canonicalTargetDirectory);
    targetDirectories[targetName] = targetDirectory;
  }

  return {
    repositoryRoot: resolvedRepositoryRoot,
    distDirectory,
    targetDirectories,
  };
}

async function preflightBuild(repositoryRoot) {
  const resolvedRepositoryRoot = path.resolve(repositoryRoot);
  const sourceDirectory = path.join(resolvedRepositoryRoot, "src");
  const rootManifest = await readJsonObject(path.join(sourceDirectory, "manifest.json"));
  const manifests = {};

  await Promise.all(
    targetNames.map(async (targetName) => {
      const browser = targetName === "firefox-115" ? "firefox" : targetName;
      const overlay = await readJsonObject(
        path.join(sourceDirectory, "manifests", `${browser}.json`),
      );
      const manifest = mergeManifestObjects(rootManifest, overlay);
      validateManifest(manifest, targetName);
      manifest.version = targetVersion(targetName, rootManifest.version);
      if (targetName === "firefox-115") {
        const gecko = manifest.browser_specific_settings.gecko;
        delete gecko.data_collection_permissions;
        gecko.strict_min_version = "115.0";
        gecko.strict_max_version = "139.*";
      }
      manifests[targetName] = manifest;
    }),
  );
  await validateSourceFiles(resolvedRepositoryRoot);
  const paths = await validateBuildPaths(resolvedRepositoryRoot);

  const scripts = await Promise.all(contentSources.map(name =>
    fs.readFile(resolveSourceFile(resolvedRepositoryRoot, name), "utf8")));
  // Both declarative loading and recovery can reach the same document.
  const runtime = `(() => {
if (globalThis.lyricsTranslatorAttached || !["https://open.spotify.com", "http://open.spotify.com"].includes(location.origin)) return;
${scripts.join("\n")}
globalThis.lyricsTranslatorAttached = true;
})();\n`;
  return { ...paths, manifests, runtime };
}

async function recreateTargetDirectory(buildPlan, targetName) {
  const currentPaths = await validateBuildPaths(buildPlan.repositoryRoot);
  const targetDirectory = currentPaths.targetDirectories[targetName];
  if (!pathsEqual(targetDirectory, buildPlan.targetDirectories[targetName])) {
    throw linkedDirectoryError(targetDirectory);
  }

  await fs.rm(targetDirectory, { recursive: true, force: true });
  await fs.mkdir(targetDirectory, { recursive: true });
  return targetDirectory;
}

async function writeTarget(buildPlan, targetName, log) {
  const targetDirectory = await recreateTargetDirectory(buildPlan, targetName);
  await Promise.all(
    sourceFiles.map(async (fileName) => {
      const destination = path.resolve(targetDirectory, fileName);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.copyFile(resolveSourceFile(buildPlan.repositoryRoot, fileName), destination);
    }),
  );
  await fs.writeFile(
    path.join(targetDirectory, "content/runtime.js"), buildPlan.runtime, "utf8",
  );
  await fs.writeFile(
    path.resolve(targetDirectory, "manifest.json"),
    `${JSON.stringify(buildPlan.manifests[targetName], null, 2)}\n`,
    "utf8",
  );

  log(
    `Built ${targetName}: ${path.relative(buildPlan.repositoryRoot, targetDirectory)}`,
  );
}

export async function buildRepository(
  repositoryRoot = defaultRepositoryRoot,
  { log = console.log } = {},
) {
  const buildPlan = await preflightBuild(repositoryRoot);
  await fs.mkdir(buildPlan.distDirectory, { recursive: true });
  await validateBuildPaths(buildPlan.repositoryRoot);

  for (const targetName of targetNames) {
    await writeTarget(buildPlan, targetName, log);
  }
}

const invokedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : undefined;
if (invokedScriptPath && pathsEqual(invokedScriptPath, buildScriptPath)) {
  await buildRepository();
}
