import assert from 'node:assert/strict';
import test from 'node:test';
import { runPreset, compactReport } from '../scripts/renderless-replay.mjs';

test('renderless f6f-vs-d3a preset runs deterministically with unarmed bombers', { skip: !process.env.FLIGHT3D_MODELLED_AA }, async () => {
  const first = compactReport(await runPreset('f6f-vs-d3a', {
    disarm: ['d3a1-val'], seconds: 30, seed: 72,
  }));
  const second = compactReport(await runPreset('f6f-vs-d3a', {
    disarm: ['d3a1-val'], seconds: 30, seed: 72,
  }));
  assert.equal(first.seconds, 30);
  assert.ok(first.aliveByFaction.friendly > 0);
  assert.ok(first.aliveByFaction.hostile > 0);
  assert.deepEqual(first, second);
});
