import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildRepository } from "./build.mjs";

const defaultRepositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const packageScriptPath = fileURLToPath(import.meta.url);
const targetNames = ["chrome", "firefox"];
const archivePrefix = "lyrics-translator-on-spotify";
const utf8Flag = 0x0800;
const storedMethod = 0;
const dosTime = 0;
const dosDate = 0x0021;

const crcTable = Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc & 1) === 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function comparablePath(filePath) {
  const normalized = path.normalize(filePath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function pathsEqual(left, right) {
  return comparablePath(left) === comparablePath(right);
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

async function validatePackagesDirectory(repositoryRoot) {
  const resolvedRepositoryRoot = path.resolve(repositoryRoot);
  const canonicalRepositoryRoot = await fs.realpath(resolvedRepositoryRoot);
  const distDirectory = path.resolve(resolvedRepositoryRoot, "dist");
  const packagesDirectory = path.resolve(distDirectory, "packages");
  const canonicalPackagesDirectory = path.resolve(
    canonicalRepositoryRoot,
    "dist",
    "packages",
  );

  if (
    path.dirname(packagesDirectory) !== distDirectory ||
    path.basename(packagesDirectory) !== "packages"
  ) {
    throw new Error(`Refusing non-local package directory: ${packagesDirectory}`);
  }

  const stats = await lstatIfPresent(packagesDirectory);
  if (!stats) {
    return packagesDirectory;
  }

  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new Error(`Refusing linked or non-local package directory: ${packagesDirectory}`);
  }

  const canonicalPath = await fs.realpath(packagesDirectory);
  if (!pathsEqual(canonicalPath, canonicalPackagesDirectory)) {
    throw new Error(`Refusing linked or non-local package directory: ${packagesDirectory}`);
  }

  return packagesDirectory;
}

function createStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const entry of entries) {
    const fileName = Buffer.from(entry.name, "utf8");
    const contents = Buffer.from(entry.contents);
    const checksum = crc32(contents);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(utf8Flag, 6);
    localHeader.writeUInt16LE(storedMethod, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(contents.length, 18);
    localHeader.writeUInt32LE(contents.length, 22);
    localHeader.writeUInt16LE(fileName.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, fileName, contents);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(utf8Flag, 8);
    centralHeader.writeUInt16LE(storedMethod, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(contents.length, 20);
    centralHeader.writeUInt32LE(contents.length, 24);
    centralHeader.writeUInt16LE(fileName.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralParts.push(centralHeader, fileName);

    localOffset += localHeader.length + fileName.length + contents.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDirectory.length, 12);
  endRecord.writeUInt32LE(localOffset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, endRecord]);
}

async function readPackageEntries(targetDirectory) {
  const directoryEntries = await fs.readdir(targetDirectory, { withFileTypes: true });
  if (directoryEntries.some((entry) => !entry.isFile())) {
    throw new Error(`Store package may contain files only: ${targetDirectory}`);
  }

  return Promise.all(
    directoryEntries
      .sort((left, right) => left.name.localeCompare(right.name, "en"))
      .map(async (entry) => ({
        name: entry.name,
        contents: await fs.readFile(path.resolve(targetDirectory, entry.name)),
      })),
  );
}

async function writeArchive(archivePath, contents) {
  const temporaryPath = `${archivePath}.${process.pid}.tmp`;
  await fs.writeFile(temporaryPath, contents, { flag: "wx" });
  try {
    await fs.rm(archivePath, { force: true });
    await fs.rename(temporaryPath, archivePath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true });
    throw error;
  }
}

export async function packageStoreArchives(
  repositoryRoot = defaultRepositoryRoot,
  { log = console.log } = {},
) {
  const resolvedRepositoryRoot = path.resolve(repositoryRoot);
  const packageMetadata = JSON.parse(
    await fs.readFile(path.resolve(resolvedRepositoryRoot, "package.json"), "utf8"),
  );
  if (
    typeof packageMetadata.version !== "string" ||
    !/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(packageMetadata.version)
  ) {
    throw new Error("package.json contains an invalid package version.");
  }

  await validatePackagesDirectory(resolvedRepositoryRoot);
  await buildRepository(resolvedRepositoryRoot, { log });

  const packagesDirectory = await validatePackagesDirectory(resolvedRepositoryRoot);
  await fs.mkdir(packagesDirectory, { recursive: true });
  await validatePackagesDirectory(resolvedRepositoryRoot);

  const archives = [];
  for (const targetName of targetNames) {
    const targetDirectory = path.resolve(resolvedRepositoryRoot, "dist", targetName);
    const manifest = JSON.parse(
      await fs.readFile(path.resolve(targetDirectory, "manifest.json"), "utf8"),
    );
    if (manifest.version !== packageMetadata.version) {
      throw new Error(
        `${targetName} manifest version does not match package.json: ${manifest.version}`,
      );
    }

    const entries = await readPackageEntries(targetDirectory);
    if (!entries.some((entry) => entry.name === "manifest.json")) {
      throw new Error(`${targetName} package is missing manifest.json at its root.`);
    }

    const archiveName =
      `${archivePrefix}-${targetName}-${packageMetadata.version}.zip`;
    const archivePath = path.resolve(packagesDirectory, archiveName);
    if (
      path.dirname(archivePath) !== packagesDirectory ||
      path.basename(archivePath) !== archiveName
    ) {
      throw new Error(`Refusing non-local archive path: ${archivePath}`);
    }

    await writeArchive(archivePath, createStoredZip(entries));
    archives.push(archivePath);
    log(`Packaged ${targetName}: ${path.relative(resolvedRepositoryRoot, archivePath)}`);
  }

  return archives;
}

const invokedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : undefined;
if (invokedScriptPath && pathsEqual(invokedScriptPath, packageScriptPath)) {
  await packageStoreArchives();
}
