import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runPreset, compactReport, runPublishedScenario, runReplay } from '../scripts/renderless-replay.mjs';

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

test('Enterprise replays run approved strike programs and stage defenders as published', { skip }, async () => {
  for (const id of ['carrier-defense', 'enterprise-deck-scramble']) {
    const result = await runPublishedScenario(id, {
      seconds: 180,
      onCombatReady(combat) {
        if (id !== 'carrier-defense') return;
        for (const target of combat.targets.filter(aircraft => aircraft.aircraftId === 'f6f-hellcat')) {
          const pilot = target.dogfight;
          assert.equal(pilot.profile.gunnery.ballisticFireGate, true);
          const trigger = pilot.trigger.bind(pilot);
          pilot.trigger = (self, traffic, aim, time, sight) => {
            const fire = trigger(self, traffic, aim, time, sight);
            if (fire) assert.ok(sight?.inRange, 'the published interceptor fires with a valid sight');
            return fire;
          };
        }
      },
    });
    const report = compactReport(result);
    if (id === 'carrier-defense') {
      // trace.transitions keeps only the latest 20 entries; inspect the opening 25s before later dogfight transitions evict t < 20s.
      const opening = await runPublishedScenario(id, { seconds: 25 });
      const escorts = opening.traces.filter(trace => trace.aircraftId === 'a6m2-zero');
      assert.equal(escorts.length, 8);
      for (const escort of escorts) {
        const pass = escort.transitions.find(transition => transition.mode === 'gun-track');
        assert.ok(pass && pass.timeSec < 20 && pass.aimErrorDeg < 12 && Math.abs(pass.aspectDeg) > 150,
          `${escort.callsign} tracks the inbound Hellcat during the opening pass`);
      }
    }
    assert.ok(report.counts.aaBurst > 0, id);
    assert.ok(report.counts.aaHit > 0, id);
    assert.ok(report.counts.bombRelease > 0, id);
    assert.ok(Number.isFinite(report.roundsFired), id);
    assert.equal(report.formationCounts['enterprise-scramble'].total, 8, id);
  }
});

test('every catalog scenario replays the published setup by full ID', { skip }, async () => {
  const readPackJson = file => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  const entries = readPackJson('catalog.json').addons.filter(entry => entry.id.includes('/scenario/'));
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    const { scenario } = readPackJson(entry.url);
    const result = await runPublishedScenario(entry.id, { seconds: 0 });
    assert.equal(result.setup.scenarioId, entry.id);
    assert.deepEqual(result.setup.start, scenario.start);
    assert.deepEqual(result.setup.events, scenario.events ?? []);
    assert.deepEqual(result.setup.vessels, scenario.vessels ?? []);
    assert.deepEqual(result.setup.objectives.map(({ resolvedVesselId, ...objective }) => objective), scenario.objectives);
    assert.equal(result.seed, scenario.objectives.find(objective => Number.isSafeInteger(objective.seed))?.seed ?? null);
    assert.equal(result.setup.spectator, scenario.spectator === true);
    assert.equal(result.setup.formations.length, (scenario.formations ?? []).length);
    const staged = scenario.objectives.find(objective => objective.type === 'defend-vessel' && objective.launchMode === 'staged');
    for (const [index, formation] of (scenario.formations ?? []).entries()) {
      const bound = result.setup.formations[index];
      for (const [key, value] of Object.entries(formation)) {
        if (key === 'pilotProfile') {
          assert.deepEqual(bound.pilotProfile, { ...value, aircraftId: formation.aircraftId });
        } else {
          assert.deepEqual(bound[key], value);
        }
      }
      if (staged?.defenderGroupId === formation.id) {
        assert.equal(result.formationCounts[formation.id], undefined);
      } else {
        assert.deepEqual(result.formationCounts[formation.id], {
          total: formation.count, alive: formation.count, faction: formation.faction,
        });
      }
    }
  }
  await assert.rejects(runPublishedScenario('missing-scenario'), /unknown published scenario/);
});

test('the demo defaults replay the published Hellcat Pursuit scenarios', { skip }, async () => {
  for (const [alias, id] of [
    ['pursuit-8v8', 'pacific/scenario/f6f-vs-d3a-pursuit'],
    ['pursuit-1v1', 'pacific/scenario/f6f-vs-d3a-pursuit-1v1'],
  ]) {
    const result = await runPreset(alias);
    const report = compactReport(result);
    assert.equal(result.setup.scenarioId, id, alias);
    assert.equal(report.seed, 72, alias);
    assert.deepEqual(report.objectives.completedIds, ['watch-pursuit'], alias);
    assert.deepEqual(report.scenarioEvents.map(event => event.type), ['objective-complete', 'complete'], alias);
    assert.ok(report.roundsFired > 0, alias);
    assert.ok(report.damagedCount >= 1, alias);
  }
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

test('synthetic engagements fire with mismatched speed and heading', { skip: skip || !sightLoop }, async () => {
  const cases = [
    { name: 'speed mismatch', blueSpeed: 190, redSpeed: 135 },
    { name: 'heading mismatch', blueHeading: 90, redHeading: 200, expectDamage: true },
  ];
  for (const engagement of cases) {
    const report = compactReport(await runPreset('f6f-vs-d3a', {
      disarm: ['d3a1-val'], seconds: 180, seed: 72,
      blueSpeed: engagement.blueSpeed, redSpeed: engagement.redSpeed,
      blueHeading: engagement.blueHeading, redHeading: engagement.redHeading,
    }));
    assert.ok(report.roundsFired > 0, `${engagement.name}: pilot fires`);
    if (engagement.expectDamage) assert.ok(report.gunDamage > 0, `${engagement.name}: gun damage occurs`);
  }
});

test('published 8v8 pursuit records aircraft losses by damage source', { skip }, async () => {
  const report = compactReport(await runPreset('pursuit-8v8', { seconds: 300 }));
  assert.equal(report.seed, 72);
  assert.equal(report.counts.aircraftContact ?? 0, 0);
  assert.ok(report.gunDamageEvents > 0);
  assert.ok(report.killsBySource.fuelFire > 0);
  assert.equal(report.gunKills, report.killsBySource.gun ?? 0);
  const totalKills = Object.values(report.killsBySource).reduce((sum, count) => sum + count, 0);
  assert.equal(totalKills, report.counts.kill);
  assert.equal(report.aliveByFaction.friendly, 8);
  assert.equal(report.aliveByFaction.hostile, 8 - totalKills - report.lossesWithoutKillEvent);
  assert.equal(report.lossesWithoutKillEvent, report.counts.aircraftTerrainContact ?? 0);

  const duel = compactReport(await runPreset('pursuit-1v1', { seconds: 300 }));
  assert.ok(duel.gunDamageEvents > 0);
  assert.deepEqual(duel.killsBySource, { fuelFire: 1 });
  assert.equal(duel.lossesWithoutKillEvent, 0);
  assert.equal(duel.aliveByFaction.friendly, 1);
});

test('replay separates fuel-fire ignition sources from direct kills', () => {
  const combat = {
    targets: [],
    dogfightDiagnostics: new Map(),
    update: () => [
      { type: 'kill', source: 'fuelFire', ignitionSource: 'gun' },
      { type: 'kill', source: 'fuelFire', ignitionSource: 'antiAir' },
      { type: 'kill', source: 'fuelFire' },
      { type: 'kill', source: 'gun' },
    ],
  };
  const replay = runReplay({ combat, world: {}, seconds: 1 / 120 });
  const report = compactReport(replay);
  assert.deepEqual(report.killsBySource, { fuelFire: 3, gun: 1 });
  assert.deepEqual(report.fuelFireKillsByIgnitionSource, { gun: 1, antiAir: 1, unknown: 1 });
  assert.equal(report.gunKills, 1);
  assert.equal(replay.events[0].ignitionSource, 'gun');
});
