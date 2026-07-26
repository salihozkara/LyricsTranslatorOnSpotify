import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const distDirectory = path.resolve(repositoryRoot, "dist");
const targetNames = ["chrome", "firefox"];
const requiredManifestKeys = ["manifest_version", "name", "version"];

const sourceFiles = [
  "app-core.js",
  "platform.js",
  "common.js",
  "content.js",
  "locals.js",
  "popup.html",
  "popup.js",
  "styles.css",
  "editLanguages.html",
  "editLanguages.js",
  "editLanguages.css",
  "icon-16.png",
  "icon-48.png",
  "icon-128.png",
  "LICENSE",
];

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

function mergeManifestObjects(base, overlay) {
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

async function validateSourceFiles() {
  await Promise.all(
    sourceFiles.map(async (fileName) => {
      const sourcePath = path.resolve(repositoryRoot, fileName);
      const stats = await fs.stat(sourcePath);
      if (!stats.isFile()) {
        throw new Error(`Allowlisted source is not a file: ${fileName}`);
      }
    }),
  );
}

function validatedTargetDirectory(targetName) {
  const targetDirectory = path.resolve(distDirectory, targetName);
  if (
    path.dirname(targetDirectory) !== distDirectory ||
    path.basename(targetDirectory) !== targetName ||
    !targetNames.includes(targetName)
  ) {
    throw new Error(`Refusing unsafe build target: ${targetName}`);
  }

  return targetDirectory;
}

async function recreateTargetDirectory(targetName) {
  const targetDirectory = validatedTargetDirectory(targetName);
  await fs.rm(targetDirectory, { recursive: true, force: true });
  await fs.mkdir(targetDirectory, { recursive: true });
  return targetDirectory;
}

async function buildTarget(rootManifest, targetName) {
  const overlayPath = path.resolve(repositoryRoot, "manifests", `${targetName}.json`);
  const overlay = await readJsonObject(overlayPath);
  const manifest = mergeManifestObjects(rootManifest, overlay);
  validateManifest(manifest, targetName);

  const targetDirectory = await recreateTargetDirectory(targetName);
  await Promise.all(
    sourceFiles.map((fileName) =>
      fs.copyFile(
        path.resolve(repositoryRoot, fileName),
        path.resolve(targetDirectory, fileName),
      ),
    ),
  );
  await fs.writeFile(
    path.resolve(targetDirectory, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );

  console.log(`Built ${targetName}: ${path.relative(repositoryRoot, targetDirectory)}`);
}

const rootManifest = await readJsonObject(path.resolve(repositoryRoot, "manifest.json"));
await validateSourceFiles();
for (const targetName of targetNames) {
  await buildTarget(rootManifest, targetName);
}
