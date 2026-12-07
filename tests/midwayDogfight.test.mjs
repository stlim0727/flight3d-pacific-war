import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? '../flight3d');
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)));
const [{ ADDON_API_VERSION }, { resolveExclusivePackCatalog }, { registerAddonAircraft, unregisterAddonAircraft }, { AirToAirMissileSystem }, { planFlightUi }, { installScenarioEncounter }] =
  await Promise.all([
    fromCore('src/addons/addonContract.js'),
    fromCore('src/addons/addonCatalogBrowser.js'),
    fromCore('src/config/aircraftConfigs.js'),
    fromCore('src/weapons/AirToAirMissileSystem.js'),
    fromCore('src/ui/FlightUiPlanner.js'),
    fromCore('src/addons/scenarioEncounter.js'),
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
// The merge is head-on from 7.9 km. Since separation stopped pilots flying
// into each other (#85), the first gun hit lands about 70 s in, so the
// encounter runs 90 s.
const ENCOUNTER_SEC = 90;
const world = { spectator: true, active: false, terrainHeight: () => 0 };

test('the published 4v4 demo acquires both squadrons, fires, scores a gun hit without collisions, deterministically', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: ADDON_API_VERSION });
  assert.equal(pack.defaultScenario.id, 'midway-dogfight');
  const scenario = pack.scenarios.find(item => item.id === 'midway-4v4');
  assert.ok(scenario?.spectator);
  assert.equal(scenario.version, '1.2.0');
  assert.ok(scenario.formations.every(formation => formation.pilotProfile && Object.isFrozen(formation.pilotProfile.guidance)));
  assert.equal(scenario.flightUi.length, 0);
  assert.equal(scenario.uiController?.kind, 'scenario-flight-ui');
  assert.equal(scenario.uiController?.replaceDefaultUi, true);
  assert.deepEqual(scenario.uiController?.capabilities, [
    'spectator.state.read',
    'flightUi.panel.set',
    'camera.follow.cycle',
    'control.takeover.followed',
    'scenario.restart',
    'flow.returnToLobby',
  ]);

  const unifiedPanel = { id: 'addon-ui-controller', essential: true, priority: 500, minWidth: 260 };
  assert.deepEqual(planFlightUi([unifiedPanel], { width: 760, height: 180 }), {
    visible: [unifiedPanel],
    collapsed: [],
    disclosureBeside: false,
  });
  assert.deepEqual(planFlightUi([unifiedPanel], { width: 374, height: 180 }), {
    visible: [unifiedPanel],
    collapsed: [],
    disclosureBeside: false,
  });
  assert.deepEqual(planFlightUi([unifiedPanel], { width: 560, height: 90 }), {
    visible: [unifiedPanel],
    collapsed: [],
    disclosureBeside: false,
  });
  registerAddonAircraft(pack.aircrafts);
  t.after(() => pack.aircrafts.forEach(aircraft => unregisterAddonAircraft(aircraft.id)));
  const combat = new AirToAirMissileSystem();

  const start = () => {
    installScenarioEncounter(scenario, { combat, origin: pack.backdropRegion.origin });
    assert.equal(combat.targets.length, 8);
    assert.equal(combat.targets[0].aircraftId, 'f6f-hellcat');
    assert.equal(combat.targets[4].aircraftId, 'a6m2-zero');
    assert.ok(combat.targets.every(target => target.alive && !target.allowRespawn && target.dogfightCannon?.rounds > 0));
    assert.equal(combat.dogfightSightings.size, 0);
    assert.ok(combat.targets[0].position.distanceTo(combat.targets[4].position) > 7900);
  };

  const encounter = () => {
    const firstContact = new Map();
    let firstShot = null, collisions = 0;
    const gunHits = new Set();
    for (let tick = 0; tick < ENCOUNTER_SEC * 120; tick++) {
      const events = combat.update(dt, world);
      for (const side of combat.dogfightSightings) {
        if (!firstContact.has(side)) firstContact.set(side, tick);
      }
      if (firstShot === null && combat.targets.some(target => target.dogfightCannon.ammoRatio < 1)) firstShot = tick;
      for (const event of events) {
        if (event.type === 'aircraftContact') collisions++;
        // Collision damage and kills carry source 'collision'; only gunfire counts here.
        if ((event.type === 'damage' || event.type === 'kill') && event.source === 'gun') gunHits.add(event.target.faction);
      }
    }
    return { firstContact, firstShot, collisions, gunHits };
  };

  start();
  const result = encounter();
  assert.equal(result.firstContact.size, 2);
  assert.ok(result.firstShot !== null);
  assert.ok([...result.firstContact.values()].every(tick => tick > 10 * 120 && tick < result.firstShot));
  assert.equal(result.collisions, 0);
  assert.ok(result.gunHits.size > 0);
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
