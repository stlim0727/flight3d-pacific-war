// Downloads the Pacific War audio and ordnance assets that are reachable
// without a login, verifies their published checksums, and normalises them for
// the web. Every URL, hash, and license lives in assets/downloads.lock.json so
// the lockfile is the single source of truth. Run: node scripts/fetch-assets.mjs [--force]
//
// Freesound serves the exact recording through its HQ preview endpoint; the
// page itself is only needed to look up the preview id and the license.
// Sketchfab's download API answers 401 without an OAuth token, so its models
// stay in the lockfile's "unavailable" list instead of being guessed at.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORCE = process.argv.includes('--force');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/downloads.lock.json'), 'utf8'));

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

async function get(url) {
  const response = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow' });
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function ffmpeg(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
}

// `sourceSha256` hashes the bytes the origin actually serves, so a silent
// upstream swap fails the fetch instead of shipping different audio.
async function fetchAudio(entry, tempDir) {
  const target = path.join(ROOT, entry.path);
  if (!FORCE && fs.existsSync(target)) return 'kept';
  const source = await get(entry.url);
  const actual = sha256(source);
  if (entry.sourceSha256 && actual !== entry.sourceSha256) {
    throw new Error(`${entry.path}: source checksum ${actual} ≠ ${entry.sourceSha256}`);
  }
  const downloaded = path.join(tempDir, `${path.basename(entry.path)}.download`);
  fs.writeFileSync(downloaded, source);
  ffmpeg(['-i', downloaded, '-t', String(entry.seconds), '-c:a', 'libmp3lame', '-b:a', '128k',
    '-ac', String(entry.channels ?? 2), target]);
  fs.rmSync(downloaded, { force: true });
  return 'fetched';
}

async function fetchModel(entry) {
  const target = path.join(ROOT, entry.path);
  if (!FORCE && fs.existsSync(target)) return 'kept';
  const bytes = await get(entry.url);
  const actual = sha256(bytes);
  if (actual !== entry.sha256) throw new Error(`${entry.path}: checksum ${actual} ≠ ${entry.sha256}`);
  fs.writeFileSync(target, bytes);
  return 'fetched';
}

const tempDir = fs.mkdtempSync(path.join(ROOT, '.fetch-assets-'));
let failures = 0;
try {
  for (const entry of lock.audio) {
    fs.mkdirSync(path.dirname(path.join(ROOT, entry.path)), { recursive: true });
    console.log(`audio  ${entry.path.padEnd(34)} ${await fetchAudio(entry, tempDir)}`);
  }
  for (const entry of lock.models) {
    fs.mkdirSync(path.dirname(path.join(ROOT, entry.path)), { recursive: true });
    console.log(`model  ${entry.path.padEnd(34)} ${await fetchModel(entry)}`);
  }
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

for (const entry of [...lock.audio, ...lock.models]) {
  const bytes = fs.readFileSync(path.join(ROOT, entry.path));
  const actual = sha256(bytes);
  const sizeOk = entry.bytes === undefined || entry.bytes === bytes.length;
  const ok = actual === entry.sha256 && sizeOk;
  if (!ok) failures++;
  console.log(`verify ${entry.path.padEnd(34)} ${actual.slice(0, 16)} ${bytes.length} B ${ok ? 'ok' : 'MISMATCH'}`);
}
for (const item of lock.unavailable) console.log(`skip   ${item.what} — ${item.reason}`);
if (failures) {
  console.error(`${failures} asset${failures === 1 ? '' : 's'} failed verification`);
  process.exitCode = 1;
}
