import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { runFixedGunnery, runPursuitGunnery } from '../scripts/f6f-gunnery-benchmark.mjs';
import { runPublishedScenario } from '../scripts/renderless-replay.mjs';

const coreDir = process.env.FLIGHT3D_CORE_DIR
  ? new URL(`file://${process.env.FLIGHT3D_CORE_DIR.replace(/\/$/, '')}/`)
  : new URL('../../flight3d/', import.meta.url);
const skip = !existsSync(new URL('src/public/headless-addon.js', coreDir));

test('a centered Hellcat burst at the historical range checkpoints can down a Val', { skip }, async () => {
  const results = await runFixedGunnery();
  assert.deepEqual(results.map(({ distanceM, aspectDeg }) => [distanceM, aspectDeg]),
    [[183, 0], [183, 30], [183, 90], [305, 0], [305, 30], [305, 90]]);
  for (const row of results) {
    assert.equal(row.rounds, 19);
    assert.equal(row.hits, 15);
    assert.deepEqual(row.hitZones, { fuselage: 15 });
    assert.equal(row.impactDamage, 1);
  }
});

test('the pursuit trace measures the first burst without altering the replay', { skip }, async () => {
  const seconds = 65;
  const observed = await runPursuitGunnery({ seconds });
  const original = await runPublishedScenario('pacific/scenario/f6f-vs-d3a-pursuit-1v1', { seconds });
  assert.equal(observed.rounds, original.roundsFired);
  assert.equal(observed.hits, original.gunDamageEvents + original.gunKills);
  assert.deepEqual(observed.aliveByFaction, original.aliveByFaction);
  assert.ok(observed.firstBurst.rounds > 0);
  assert.ok(observed.firstBurst.hits > 0);
  assert.ok(observed.firstBurst.timeSec < observed.firstHitSec);
  assert.ok(Math.abs(observed.firstBurst.sight.yawErrorDeg) < 1);
  assert.ok(Math.abs(observed.firstBurst.sight.pitchErrorDeg) < 1);
});
