import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? '../flight3d');
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)).href);
const CORE_VERSION = '1.4.0';
const root = new URL('../', import.meta.url);
const catalog = JSON.parse(await readFile(new URL('catalog.json', root)));
const catalogUrl = 'https://pack.example/catalog.json';
const fetchImpl = async url => {
  const { hostname, pathname } = new URL(url);
  const localPath = hostname === 'raw.githubusercontent.com'
    ? pathname.split('/').slice(4).join('/')
    : pathname.slice(1);
  try {
    return new Response(await readFile(new URL(localPath, root)));
  } catch {
    return new Response(null, { status: 404 });
  }
};

const [
  { resolveExclusivePackCatalog },
  { loadScenarioScript, createScenarioScriptHost },
  { loadScenarioEntityModel },
  { createNodeAddonWorker },
] = await Promise.all([
  fromCore('src/addons/addonCatalogBrowser.js'),
  fromCore('src/addons/scenarioScripts.js'),
  fromCore('src/addons/loadScenarioEntityModel.js'),
  fromCore('tests/helpers/nodeAddonWorker.js'),
]);

test('Carrier Clash and Long Final load the pinned AA guest and mount', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: CORE_VERSION });
  assert.deepEqual(pack.scenarios.filter(scenario => scenario.scripts.some(script => script.id === 'carrier-aa')).map(scenario => scenario.id).sort(),
    ['cv6-long-final', 'midway-dogfight']);

  for (const scenario of pack.scenarios.filter(item => item.scripts.some(script => script.id === 'carrier-aa'))) {
    await t.test(scenario.id, async t => {
      const script = scenario.scripts.find(item => item.id === 'carrier-aa');
      assert.ok(script);
      const pinnedUrl = new URL(catalog.git.repository);
      pinnedUrl.hostname = 'raw.githubusercontent.com';
      pinnedUrl.pathname += `/${catalog.git.commit}/`;
      assert.match(catalog.git.commit, /^[a-f0-9]{40}$/);
      assert.equal(script.url, new URL('src/carrierAa.js', pinnedUrl).href);
      assert.equal(script.entityAssets[0].url, new URL('assets/carrier-aa.glb', pinnedUrl).href);
      const model = await loadScenarioEntityModel(script.entityAssets[0], { fetchImpl });
      assert.ok(model.getObjectByProperty('isMesh', true));

      const guest = await loadScenarioScript(script, { createWorker: createNodeAddonWorker, fetchImpl });
      const commands = [];
      let fault;
      const host = createScenarioScriptHost(guest, script, {
        onCommand: command => commands.push(command),
        onDisabled: error => { fault = error; },
        maxFaults: 1,
      });
      t.after(() => host.dispose());
      const vessels = scenario.vessels.map((vessel, index) => ({
        id: vessel.id, x: index * 10_000, y: 0, z: 0, headingDeg: 90,
      }));
      const observation = {
        clock: { elapsedSec: 0, status: 'active' },
        player: { x: 9000, y: 500, z: 0 },
        aircraft: [{ hostile: false, x: 800, y: 200, z: 0 }, { hostile: true, x: 0, y: 4000, z: 0 }],
        vessels,
      };
      const step = async elapsedSec => {
        observation.clock.elapsedSec = elapsedSec;
        await host.step(Math.round(elapsedSec * 120), observation);
        assert.ifError(fault);
        return commands.at(-1);
      };

      const initial = await step(0);
      assert.deepEqual(initial.entities.map(entity => [entity.op, entity.id]), vessels.map(vessel => ['spawn', `aa-${vessel.id}`]));
      const { x, y, z, headingDeg } = initial.entities[0].pose;
      assert.deepEqual([Math.round(x), y, Math.round(z), headingDeg], [45, 16.5, -14, 90]);
      assert.equal(initial.fx?.length ?? 0, vessels.length === 2 ? 2 : 0);
      if (initial.fx) assert.ok(initial.fx[1].end.x < initial.fx[1].position.x);

      vessels[0].x += 10;
      observation.aircraft.push({ hostile: true, x: 500, y: 200, z: 400 });
      const engagement = await step(0.1);
      assert.equal(engagement.entities[0].op, 'setPose');
      assert.equal(engagement.entities[0].pose.x, 55);
      assert.equal(engagement.fx.length, 2);
      assert.ok(engagement.fx[1].end.z > 0);
      assert.equal((await step(0.2)).fx, undefined);
      assert.equal((await step(0.8)).fx.length, vessels.length * 2);

      observation.aircraft.pop();
      observation.player.x = 5000;
      assert.equal((await step(1.5)).fx, undefined);
      observation.clock.status = 'completed';
      observation.aircraft.push({ hostile: true, x: 500, y: 200, z: 400 });
      assert.equal((await step(2.2)).fx, undefined);
    });
  }
});

test('both Enterprise encounters complete an autonomous 180-second strike replay', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: CORE_VERSION });
  const { registerAddonAircraft, unregisterAddonAircraft } = await fromCore('src/config/aircraftConfigs.js');
  const { AirToAirMissileSystem } = await fromCore('src/weapons/AirToAirMissileSystem.js');
  const { AddonVesselLayer } = await fromCore('src/environment/AddonVessels.js');
  const { createAddonScenarioDriver } = await fromCore('src/addons/addonScenarioDriver.js');
  const { prepareFormationPilotPrograms } = await fromCore('src/addons/runtime/formationPilotProgram.js');
  registerAddonAircraft(pack.aircrafts);
  t.after(() => pack.aircrafts.forEach(aircraft => unregisterAddonAircraft(aircraft.id)));

  for (const id of ['carrier-defense', 'enterprise-deck-scramble']) {
    await t.test(id, async t => {
      const scenario = pack.scenarios.find(item => item.id === id);
      assert.ok(scenario?.spectator);
      assert.deepEqual(scenario.events, []);
      assert.deepEqual(scenario.scripts, []);
      assert.deepEqual(scenario.formations.map(group => [group.aircraftId, group.faction]), [
        ['f6f-hellcat', 'friendly'], ['a6m2-zero', 'hostile'], ['d3a1-val', 'hostile'],
      ]);
      const strike = scenario.formations.find(group => group.pilotKind === 'bomber');
      assert.equal(strike.pilotProgram.kind, 'formation-pilot');
      assert.equal(strike.strikeTarget.id, 'enterprise-defense');
      const combat = new AirToAirMissileSystem();
      const vessels = new AddonVesselLayer();
      const sim = { missileCombat: combat, addonVessels: vessels, pinnedAddonPack: pack,
        world: { origin: pack.backdropRegion.origin }, demoDirector: {} };
      const driver = createAddonScenarioDriver(sim, {
        preparePilots: (formations, signal) => prepareFormationPilotPrograms(formations, signal, { fetchImpl }),
      });
      t.after(() => driver.stop());
      // Run the published scenario through its normal driver without mounting the spectator UI.
      await driver.start(null, { ...scenario, spectator: false });
      const world = { active: false, spectator: true, terrainHeight: () => 0,
        formationPilotVessels: vessels.vessels, raidVessel: vessels.vessels[0] };
      const bombers = combat.targets.filter(target => target.groupId === strike.id);
      assert.equal(bombers.length, 8);
      assert.ok(bombers.every(target => target.addonPilot && !target.bomber && !target.dogfightCannon));
      const released = new Map();
      const dt = 1 / 120;
      for (let tick = 0; tick < 180 * 120; tick++) {
        vessels.update(dt);
        for (const event of combat.update(dt, world)) {
          if (event.type !== 'bombRelease') continue;
          assert.ok(bombers.includes(event.source));
          assert.ok(event.timeSec < 120, event.source.callsign);
          assert.ok(!released.has(event.source), event.source.callsign);
          released.set(event.source, event.timeSec);
        }
        for (const target of bombers) {
          const pilot = target.addonPilot;
          assert.equal(pilot.error, null, target.callsign);
          assert.ok(['ingress', 'dive', 'egress'].includes(pilot.mode), target.callsign);
          if (released.has(target)) {
            assert.equal(pilot.mode, 'egress', target.callsign);
            assert.ok(target.alive, target.callsign);
          }
        }
      }
      assert.equal(released.size, 8);
      const heading = strike.start.headingDeg * Math.PI / 180;
      assert.ok(bombers.every(({ velocity }) => velocity.x * Math.sin(heading) - velocity.z * Math.cos(heading) < 0));
      const times = [...released.values()];
      t.diagnostic(`Eight releases from ${Math.min(...times).toFixed(2)} to ${Math.max(...times).toFixed(2)} seconds`);
      if (id === 'enterprise-deck-scramble') {
        assert.equal(combat.raid.launched, 8);
        assert.deepEqual(combat.raid.tokens, []);
      }
    });
  }
});
