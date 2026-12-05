import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { runFixedGunnery, runPursuitGunnery } from '../scripts/f6f-gunnery-benchmark.mjs';
import { runPublishedScenario } from '../scripts/renderless-replay.mjs';

const skip = !process.env.FLIGHT3D_CORE_DIR && !existsSync(new URL('../../flight3d/src/weapons/AirToAirMissileSystem.js', import.meta.url));

test('historical range fixtures preserve per-zone impacts for a centered stock burst', { skip }, async () => {
  const results = await runFixedGunnery();
  assert.deepEqual(results.map(({ distanceM, aspectDeg }) => [distanceM, aspectDeg]),
    [[183, 0], [183, 30], [183, 90], [305, 0], [305, 30], [305, 90]]);
  for (const row of results) {
    assert.equal(row.rounds, 18);
    assert.equal(row.hits, 18);
    assert.deepEqual(row.hitZones, row.aspectDeg === 90 ? { engine: 9, tail: 9 } : { wingL: 9, wingR: 9 });
    assert.ok(row.impactDamage > 0 && row.impactDamage < 0.8);
  }
});

test('the pursuit trace measures the first burst without altering the replay', { skip }, async () => {
  const seconds = 50;
  const observed = await runPursuitGunnery({ seconds });
  const original = await runPublishedScenario('pacific/scenario/f6f-vs-d3a-pursuit-1v1', { seconds });
  assert.equal(observed.rounds, original.roundsFired);
  assert.equal(observed.hits, original.gunDamageEvents + original.gunKills);
  assert.deepEqual(observed.aliveByFaction, original.aliveByFaction);
  assert.ok(observed.firstBurst.rounds > 0);
  assert.equal(observed.firstBurst.hits, 0);
  assert.ok(observed.firstBurst.timeSec < observed.firstHitSec);
  assert.ok(Math.abs(observed.firstBurst.sight.yawErrorDeg) < 1);
  assert.ok(observed.firstBurst.sight.pitchErrorDeg < -3);
});
