import assert from 'node:assert/strict';
import test from 'node:test';
import { runPreset, compactReport } from '../scripts/renderless-replay.mjs';

test('renderless f6f-vs-d3a preset runs deterministically with unarmed bombers', { skip: !process.env.FLIGHT3D_CORE_DIR && !process.env.FLIGHT3D_MODELLED_AA }, async () => {
  const first = compactReport(await runPreset('f6f-vs-d3a', {
    disarm: ['d3a1-val'], seconds: 180, seed: 72,
  }));
  const second = compactReport(await runPreset('f6f-vs-d3a', {
    disarm: ['d3a1-val'], seconds: 180, seed: 72,
  }));
  assert.equal(first.seconds, 180);
  assert.equal(first.counts.aircraftContact ?? 0, 0);
  assert.ok(first.roundsFired > 0);
  assert.ok(first.gunDamageEvents > 0 || first.gunKills > 0);
  assert.ok(first.shooters.every(target => target.callsign.startsWith('ENTERPRISE-SCRAMBLE')));
  assert.deepEqual(first, second);
});

test('carrier-defense replay loads the approved pilot and records modeled AA', { skip: !process.env.FLIGHT3D_CORE_DIR && !process.env.FLIGHT3D_MODELLED_AA }, async () => {
  const report = compactReport(await runPreset('carrier-defense', { seconds: 180, seed: 72 }));
  assert.ok(report.counts.aaBurst > 0);
  assert.ok(report.counts.aaHit > 0);
  assert.ok(report.counts.bombRelease > 0);
});
