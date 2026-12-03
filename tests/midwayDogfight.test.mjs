import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? '../flight3d');
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)));
const [{ resolveExclusivePackCatalog }, { registerAddonAircraft, unregisterAddonAircraft }, { AirToAirMissileSystem }, { planFlightUi }] =
  await Promise.all([
    fromCore('src/addons/addonCatalogBrowser.js'),
    fromCore('src/config/aircraftConfigs.js'),
    fromCore('src/weapons/AirToAirMissileSystem.js'),
    fromCore('src/ui/FlightUiPlanner.js'),
  ]);

const root = new URL('../', import.meta.url);
const catalog = JSON.parse(await readFile(new URL('catalog.json', root)));
const catalogUrl = 'https://pack.example/catalog.json';
const fetchImpl = async url => {
  const { pathname } = new URL(url);
  try {
    return new Response(await readFile(new URL('.' + pathname, root)));
  } catch {
    return new Response(null, { status: 404 });
  }
};
const dt = 1 / 120;
const world = { spectator: true, active: false, terrainHeight: () => 0 };

test('the published 4v4 demo resolves, acquires both squadrons, and exchanges damage deterministically', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl });
  assert.equal(pack.defaultScenario.id, 'midway-dogfight');
  const scenario = pack.scenarios.find(item => item.id === 'midway-4v4');
  assert.ok(scenario?.spectator);
  assert.equal(scenario.version, '1.2.0');
  assert.ok(scenario.formations.every(formation => formation.pilotProfile && Object.isFrozen(formation.pilotProfile.guidance)));
  assert.equal(scenario.flightUi.length, 1);
  assert.equal(Object.isFrozen(scenario.flightUi[0]), true);
  assert.equal(scenario.flightUi[0].id, 'midway-4v4-brief');
  assert.equal(scenario.flightUi[0].essential, false);

  const spectatorPanel = { id: 'spectator-controls', essential: true, priority: 100, minWidth: 300 };
  assert.deepEqual(planFlightUi([scenario.flightUi[0], spectatorPanel], { width: 760, height: 180 }), {
    visible: [spectatorPanel, scenario.flightUi[0]],
    collapsed: [],
    disclosureBeside: false,
  });
  assert.deepEqual(planFlightUi([scenario.flightUi[0], spectatorPanel], { width: 374, height: 180 }), {
    visible: [spectatorPanel],
    collapsed: [scenario.flightUi[0]],
    disclosureBeside: false,
  });
  assert.deepEqual(planFlightUi([scenario.flightUi[0], spectatorPanel], { width: 560, height: 90 }), {
    visible: [spectatorPanel],
    collapsed: [scenario.flightUi[0]],
    disclosureBeside: true,
  });
  registerAddonAircraft(pack.aircrafts);
  t.after(() => pack.aircrafts.forEach(aircraft => unregisterAddonAircraft(aircraft.id)));
  const combat = new AirToAirMissileSystem();

  const start = () => {
    combat.reset();
    for (const formation of scenario.formations) {
      combat.spawnFormation(formation, { origin: pack.backdropRegion.origin });
    }
    assert.equal(combat.targets.length, 8);
    assert.equal(combat.targets[0].aircraftId, 'f6f-hellcat');
    assert.equal(combat.targets[4].aircraftId, 'a6m2-zero');
    assert.ok(combat.targets.every(target => target.alive && !target.allowRespawn && target.dogfightCannon?.rounds > 0));
    assert.equal(combat.dogfightSightings.size, 0);
    assert.ok(combat.targets[0].position.distanceTo(combat.targets[4].position) > 7900);
  };

  const encounter = () => {
    const firstContact = new Map();
    let firstShot = null;
    const hitFactions = new Set();
    for (let tick = 0; tick < 45 * 120; tick++) {
      const events = combat.update(dt, world);
      for (const side of combat.dogfightSightings) {
        if (!firstContact.has(side)) firstContact.set(side, tick);
      }
      if (firstShot === null && combat.targets.some(target => target.dogfightCannon.ammoRatio < 1)) firstShot = tick;
      for (const event of events) {
        if (event.type === 'damage') hitFactions.add(event.target.faction);
      }
    }
    return { firstContact, firstShot, hitFactions };
  };

  start();
  const result = encounter();
  assert.equal(result.firstContact.size, 2);
  assert.ok([...result.firstContact.values()].every(tick => tick > 10 * 120 && tick < result.firstShot));
  assert.deepEqual(result.hitFactions, new Set(['friendly', 'hostile']));
  const frozenTick = combat.dogfightTick;
  combat.update(30, { ...world, spectatorFinished: true });
  assert.equal(combat.dogfightTick, frozenTick);

  start();
  assert.deepEqual(encounter(), result);

  start();
  const [lead, successor, wingman] = combat.targets;
  lead.alive = false;
  let successorCall;
  for (let tick = 0; tick < 25 * 120; tick++) {
    combat.update(dt, world);
    const call = wingman.dogfight.pendingCalls?.get(successor.dogfightKey) ?? wingman.dogfight.call;
    if (call?.observedAt === successor.dogfight.lastCallAt) successorCall = call;
  }
  assert.ok(successorCall && successorCall.ready > successorCall.observedAt);
});
