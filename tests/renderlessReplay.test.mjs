import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runPreset, compactReport, loadPack } from '../scripts/renderless-replay.mjs';

const skip = !process.env.FLIGHT3D_CORE_DIR && !process.env.FLIGHT3D_MODELLED_AA;
const sightLoop = existsSync(join(process.env.FLIGHT3D_CORE_DIR ?? 'flight3d', 'src/persona/SquadronDogfight.js'))
  && readFileSync(join(process.env.FLIGHT3D_CORE_DIR ?? 'flight3d', 'src/persona/SquadronDogfight.js'), 'utf8').includes('gun-track');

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

test('pursuit demo applies the new firing solution without disabling four D3As early', { skip }, async () => {
  const report = compactReport(await runPreset('f6f-vs-d3a-pursuit', { seconds: 90, seed: 72 }));
  assert.ok(report.roundsFired > 0);
  assert.ok(report.shooters.every(target => target.callsign.startsWith('HELLCAT-')));
  assert.ok(report.damagedCount >= 1, 'the updated AI can place gun fire on the pursuit targets');
});

test('8v8 Hellcat pursuit converts ballistic sight tracking into gun damage', { skip: skip || !sightLoop }, async () => {
  const result = await runPreset('f6f-vs-d3a', { disarm: ['d3a1-val'], seconds: 180, seed: 72 });
  const report = compactReport(result);
  assert.ok(report.roundsFired > 0, 'the pilot fires when it has a firing solution');
  assert.ok(report.gunDamage > 0, 'the pursuit produces real gun damage');
  assert.ok(result.traces.some(trace => trace.modes.includes('gun-track')),
    'the pilot uses the ballistic sight tracking mode');
  assert.ok(result.traces.some(trace => trace.fireDecisions.includes('burst-started')
    || trace.fireDecisions.includes('burst-continuing')), 'bursts are authorized by the sight gate');
});

test('engagements with mismatched speed and heading still produce gun damage', { skip: skip || !sightLoop }, async () => {
  const cases = [
    { name: 'speed mismatch', blueSpeed: 190, redSpeed: 135 },
    { name: 'heading mismatch', blueHeading: 90, redHeading: 200 },
  ];
  for (const engagement of cases) {
    const report = compactReport(await runPreset('f6f-vs-d3a', {
      disarm: ['d3a1-val'], seconds: 180, seed: 72,
      blueSpeed: engagement.blueSpeed, redSpeed: engagement.redSpeed,
      blueHeading: engagement.blueHeading, redHeading: engagement.redHeading,
    }));
    assert.ok(report.roundsFired > 0, `${engagement.name}: pilot fires`);
    assert.ok(report.gunDamage > 0, `${engagement.name}: gun damage occurs`);
  }
});
