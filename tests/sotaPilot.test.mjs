import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compactReport, runPreset } from '../scripts/renderless-replay.mjs';

const skip = !process.env.FLIGHT3D_CORE_DIR;
const manifestUrl = new URL('../addons/pacific/scenario/f6f-vs-d3a-pursuit/addon.json', import.meta.url);
const manifest = JSON.parse(readFileSync(manifestUrl));
const expectedGunnery = {
  acceptanceM: 10,
  acceptanceDeg: 7,
  stableSec: 0.2,
  maxFireRangeM: 1200,
  sightHeadingGain: 0.5,
  sightAltitudeGain: 0.5,
  sightFollowSecureSec: 0.4,
};

function resolveScenario(formation) {
  return manifest.scenario.formations.find(item => item.id === formation.id);
}

test('SOTA Hellcat pursuit profile declares a bounded sight gate', () => {
  const hellcats = manifest.scenario.formations.filter(item => item.id.startsWith('hellcat-'));
  assert.equal(hellcats.length, 8);
  for (const formation of hellcats) {
    assert.deepEqual(formation.pilotProfile.gunnery, expectedGunnery);
  }
  const catalogUrl = new URL('../catalog.json', import.meta.url);
  const catalog = JSON.parse(readFileSync(catalogUrl));
  const pin = catalog.addons.find(item => item.id === 'pacific/scenario/f6f-vs-d3a-pursuit');
  assert.equal(pin.sha256, createHash('sha256').update(readFileSync(manifestUrl)).digest('hex'));
});

test('SOTA Hellcat pursuit produces gun damage in 300 renderless seconds', { skip }, async () => {
  const result = await runPreset('f6f-vs-d3a', { seconds: 300, seed: 72, disarm: ['d3a1-val'] });
  const report = compactReport(result);
  assert.ok(report.roundsFired > 0);
  assert.ok(report.gunDamage > 0);
  assert.equal(report.aliveByFaction.friendly, 8);
  assert.ok(result.traces.some(trace => trace.fireDecisions.includes('burst-started')),
    'the tuned sight authorizes bursts');
});
