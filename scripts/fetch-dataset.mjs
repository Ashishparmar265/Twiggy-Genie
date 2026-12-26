#!/usr/bin/env node
/**
 * Fetches the official twiggy_genie_v1 dataset into data/twiggy_genie_v1/.
 *
 * The dataset is not committed to git. This script downloads the published zip,
 * verifies its SHA-256, and extracts it with a dependency-free zip reader.
 *
 *   pnpm data:fetch            # skip if the dataset is already present
 *   pnpm data:fetch --force    # re-download and overwrite
 *
 * Env overrides:
 *   TWIGGY_DATASET_URL      alternate download URL (or a local .zip path)
 *   TWIGGY_DATASET_SHA256   expected hash ("skip" disables verification)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const DEFAULT_URL =
  'https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip';
const DEFAULT_SHA256 =
  'c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f';
const DATASET_DIR_NAME = 'twiggy_genie_v1';
const REQUIRED_FILES = ['restaurants.json', 'dishes.json', 'intents.json'];

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataRoot = path.join(repoRoot, 'data');
const targetDir = path.join(dataRoot, DATASET_DIR_NAME);
const localZip = path.join(repoRoot, '1797832421911-twiggy_genie_v1.zip');

const force = process.argv.includes('--force');
const source = process.env.TWIGGY_DATASET_URL || DEFAULT_URL;
const expectedHash = (process.env.TWIGGY_DATASET_SHA256 || DEFAULT_SHA256).toLowerCase();

function datasetPresent() {
  return REQUIRED_FILES.every((f) => fs.existsSync(path.join(targetDir, f)));
}

async function loadZipBytes() {
  if (!/^https?:\/\//i.test(source)) {
    console.log(`Reading dataset zip from ${source}`);
    return fs.readFileSync(path.resolve(source));
  }
  if (!process.env.TWIGGY_DATASET_URL && fs.existsSync(localZip)) {
    console.log(`Using local dataset zip ${path.basename(localZip)}`);
    return fs.readFileSync(localZip);
  }
  console.log(`Downloading dataset from ${source}`);
  const res = await fetch(source);
  if (!res.ok) {
    throw new Error(`Download failed: HTTP ${res.status} ${res.statusText}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/** Minimal zip reader: central directory + stored/deflate entries. */
function readZipEntries(buf) {
  const EOCD_SIG = 0x06054b50;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip file (end of central directory not found).');

  const entryCount = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  const entries = [];

  for (let n = 0; n < entryCount; n++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) throw new Error('Corrupt zip central directory.');
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Corrupt local header for ${name}.`);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const raw = buf.subarray(start, start + compSize);

    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`Unsupported zip compression method ${method} for ${name}.`);
    entries.push({ name, data });
  }
  return entries;
}

async function main() {
  if (datasetPresent() && !force) {
    console.log(`Dataset already present at data/${DATASET_DIR_NAME} (use --force to re-fetch).`);
    return;
  }

  const zipBytes = await loadZipBytes();
  const actualHash = crypto.createHash('sha256').update(zipBytes).digest('hex');
  if (expectedHash !== 'skip' && actualHash !== expectedHash) {
    throw new Error(
      `SHA-256 mismatch for dataset zip.\n  expected ${expectedHash}\n  actual   ${actualHash}\n` +
        'Set TWIGGY_DATASET_SHA256=skip only if you trust the source.',
    );
  }

  const entries = readZipEntries(zipBytes);
  let written = 0;
  for (const { name, data } of entries) {
    const normalized = name.replace(/\\/g, '/');
    if (!normalized.startsWith(`${DATASET_DIR_NAME}/`)) continue;
    const dest = path.resolve(dataRoot, normalized);
    if (!dest.startsWith(targetDir + path.sep)) {
      throw new Error(`Refusing to extract entry outside dataset folder: ${name}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
    written += 1;
  }

  if (!datasetPresent()) {
    throw new Error(`Zip did not contain the expected files: ${REQUIRED_FILES.join(', ')}`);
  }
  console.log(`Extracted ${written} files to data/${DATASET_DIR_NAME}.`);
}

main().catch((err) => {
  console.error(`[fetch-dataset] ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
});
