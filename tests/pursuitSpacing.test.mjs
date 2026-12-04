import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const catalogUrl = new URL('../catalog.json', import.meta.url);
const catalog = JSON.parse(readFileSync(catalogUrl));
const METERS_PER_DEGREE_LON_AT_28_19 = 111_320 * Math.cos(28.19 * Math.PI / 180);

for (const id of ['pacific/scenario/f6f-vs-d3a-pursuit', 'pacific/scenario/f6f-vs-d3a-pursuit-1v1']) {
  test(`${id} starts F6F and D3A groups 500 m apart`, () => {
    const pin = catalog.addons.find(item => item.id === id);
    const bytes = readFileSync(new URL(pin.url, catalogUrl));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256);
    const manifest = JSON.parse(bytes);
    const friendly = manifest.scenario.formations.find(item => item.faction === 'friendly');
    const hostile = manifest.scenario.formations.find(item => item.id === 'ijn-d3a-strike');
    const meters = Math.abs(hostile.start.longitude - friendly.start.longitude) * METERS_PER_DEGREE_LON_AT_28_19;
    assert.ok(Math.abs(meters - 500) < 1, `expected ~500 m, got ${meters}`);
  });
}
