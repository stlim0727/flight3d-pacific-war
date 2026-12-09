import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const lock = JSON.parse(await readFile(new URL('assets/downloads.lock.json', root)));

const entries = [...lock.audio, ...lock.models];

test('every downloaded asset matches its lockfile checksum and size', async () => {
  for (const entry of entries) {
    const bytes = await readFile(new URL(entry.path, root));
    const digest = createHash('sha256').update(bytes).digest('hex');
    assert.equal(digest, entry.sha256, `${entry.path} checksum`);
    assert.equal(bytes.length, entry.bytes, `${entry.path} size`);
  }
});

test('every audio entry carries a duration, a license, and a source page', () => {
  for (const entry of lock.audio) {
    assert.ok(entry.seconds > 0, `${entry.path} seconds`);
    assert.match(entry.license, /^CC0-1\.0$|^CC-BY(-NC)?-4\.0$/, `${entry.path} license`);
    assert.match(entry.source, /^https:\/\//, `${entry.path} source`);
    assert.equal(Boolean(entry.nonCommercial), entry.license === 'CC-BY-NC-4.0', `${entry.path} nonCommercial flag`);
  }
});

test('the lockfile names the sources that need a logged-in download', () => {
  const urls = lock.unavailable.map(item => item.url);
  assert.ok(urls.some(url => url.includes('sc250ja')), 'Sketchfab SC250JA is recorded');
  assert.ok(urls.some(url => url.includes('boomlibrary.com')), 'BOOM ZU-23-2 is recorded');
  for (const item of lock.unavailable) assert.ok(item.reason.trim(), `${item.what} reason`);
});

test('the fetch script reads asset paths from the lockfile, not hardcoded literals', async () => {
  const script = await readFile(new URL('scripts/fetch-assets.mjs', root), 'utf8');
  assert.match(script, /assets\/downloads\.lock\.json/, 'reads the lockfile');
  for (const entry of entries) {
    assert.ok(!script.includes(entry.path), `${entry.path} is not hardcoded`);
  }
});
