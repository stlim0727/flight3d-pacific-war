import assert from 'node:assert/strict';
import test from 'node:test';
import { runPreset, compactReport, loadPack } from '../scripts/renderless-replay.mjs';

const skip = !process.env.FLIGHT3D_CORE_DIR && !process.env.FLIGHT3D_MODELLED_AA;

test('renderless f6f-vs-d3a preset runs deterministically with unarmed bombers', { skip }, async () => {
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

test('carrier-defense replay loads the approved pilot and records modeled AA', { skip }, async () => {
  const report = compactReport(await runPreset('carrier-defense', { seconds: 180, seed: 72 }));
  assert.ok(report.counts.aaBurst > 0);
  assert.ok(report.counts.aaHit > 0);
  assert.ok(report.counts.bombRelease > 0);
});

test('Hellcat Pursuit is available as a seeded spectator demo', { skip }, async () => {
  const { pack, unregister } = await loadPack();
  try {
    const demo = pack.scenarios.find(scenario => scenario.id === 'f6f-vs-d3a-pursuit');
    assert.equal(demo.spectator, true);
    assert.equal(demo.objectives[0].seed, 72);
    assert.equal(demo.formations.filter(formation => formation.faction === 'friendly').length, 8);
    assert.equal(demo.formations.find(formation => formation.faction === 'hostile').pilotKind, 'bomber');
  } finally {
    unregister();
  }
});

test('pursuit disables four unarmed D3As within 90 seconds with no contacts', { skip }, async () => {
  const report = compactReport(await runPreset('f6f-vs-d3a-pursuit', { seconds: 90, seed: 72 }));
  const { disabled, timeToGoalSec } = report.huntObjective;
  assert.ok(disabled.length >= 4);
  assert.equal(new Set(disabled.map(target => target.callsign)).size, disabled.length);
  assert.equal(timeToGoalSec, disabled[3].timeSec);
  assert.ok(timeToGoalSec <= 90);
  assert.equal(report.counts.aircraftContact ?? 0, 0);
  assert.equal(report.aliveByFaction.friendly, 8);
  assert.ok(report.shooters.every(target => target.callsign.startsWith('HELLCAT-')));
});
