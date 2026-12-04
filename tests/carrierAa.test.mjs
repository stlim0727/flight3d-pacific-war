import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? '../flight3d');
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)));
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

test('Carrier Clash and Long Final load the pinned AA guest and mount', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: '1.4.0' });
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

test('Carrier Defense loads both fighter groups and shows all eight raiders during their approach in QuickJS', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: '1.4.0' });
  const scenario = pack.scenarios.find(item => item.id === 'carrier-defense');
  assert.ok(scenario?.spectator);
  assert.equal(scenario.uiController, null);
  const { scenario: manifest } = JSON.parse(await readFile(new URL(
    'addons/pacific/scenario/carrier-defense/addon.json', root,
  )));
  const views = scenario.spectatorViews ?? manifest.spectatorViews;
  assert.deepEqual(views.map(view => view.label), ['D3A First Wave', 'D3A Second Wave', 'CV-6 Tower']);
  assert.equal(views[2].vesselId, scenario.vessels[0].id);
  assert.deepEqual(scenario.formations.map(({ aircraftId, count, faction }) => [aircraftId, count, faction]), [
    ['f6f-hellcat', 8, 'friendly'],
    ['a6m2-zero', 8, 'hostile'],
    ['d3a1-val', 8, 'hostile'],
  ]);
  assert.ok(scenario.formations.every(formation => formation.pilotProfile));

  const [script] = scenario.scripts;
  // GLTFLoader needs the browser image API for the D3A's embedded PNG.
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async blob => {
    assert.equal(blob.type, 'image/png');
    const header = new DataView(await blob.slice(0, 24).arrayBuffer());
    assert.equal(header.getUint32(0), 0x89504e47);
    return { width: header.getUint32(16), height: header.getUint32(20) };
  };
  t.after(() => {
    delete globalThis.self;
    delete globalThis.createImageBitmap;
  });
  for (const asset of script.entityAssets) {
    const model = await loadScenarioEntityModel(asset, { fetchImpl });
    if (asset.id === 'd3a') {
      const meshes = [];
      model.traverse(node => { if (node.isMesh) meshes.push(node); });
      assert.ok(meshes.some(mesh => mesh.material.map?.image?.width === 1024));
      assert.equal(meshes.reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0), 20127);
      for (const mesh of meshes) mesh.geometry.dispose();
    } else {
      const geometry = model.getObjectByProperty('isMesh', true).geometry;
      assert.equal(geometry.attributes.position.count, { 'aa-battery': 8 * 4 * 36, payload: 2 * 36, f6f: 9 * 36 }[asset.id]);
      geometry.dispose();
    }
  }

  const guest = await loadScenarioScript(script, { createWorker: createNodeAddonWorker, fetchImpl });
  let latest;
  let fault;
  const host = createScenarioScriptHost(guest, script, {
    onCommand: command => { latest = command; },
    onDisabled: error => { fault = error; },
    maxFaults: 1,
  });
  t.after(() => host.dispose());
  const { CarrierRaid } = await fromCore('src/addons/CarrierRaid.js');
  const objective = scenario.objectives[0];
  assert.equal(objective.type, 'defend-vessel');
  const staged = pack.scenarios.find(s => s.id === 'enterprise-deck-scramble');
  assert.equal(staged.objectives[0].launchMode, 'staged');
  assert.equal(objective.launchMode, 'airborne');
  const raid = new CarrierRaid(objective, 8);
  const vessel = { id: scenario.vessels[0].id, x: 42, y: 0, z: 100, headingDeg: 270 };
  const { VesselInstance } = await fromCore('src/environment/AddonVessels.js');
  const carrier = new VesselInstance({ ...vessel, descriptor: {} });
  const roster = { vessel, defenders: ['Hellcat'], escorts: ['Zero'], deckBusy: false };
  const models = new Map(), appeared = new Set();
  let payloadSeen = false;
  let returnedSeen = false;
  for (let turn = 0; turn < 50; turn++) {
    latest = null;
    await host.step(turn * 240, { vessels: [vessel], raid: raid.observation(carrier) });
    assert.ifError(fault);
    assert.equal(latest.panel.actions[0].capability, 'raid.cover');
    for (const op of latest.entities ?? []) {
      if (op.op === 'despawn') { models.delete(op.id); continue; }
      if (op.op === 'spawn') {
        models.set(op.id, op.assetId);
        appeared.add(op.id);
        if (op.assetId === 'payload') payloadSeen = true;
      }
    }
    assert.ok(models.size <= 12);
    if (turn === 4) assert.equal([...models.values()].filter(asset => asset === 'd3a').length, 8);
    for (const attacker of raid.attackers) {
      if (['leaving', 'returned'].includes(attacker.phase)) assert.equal(models.get(attacker.id), 'd3a');
      if (attacker.phase === 'returned') returnedSeen = true;
    }
    if (raid.status !== 'active') break;
    raid.advance(2, () => roster);
    vessel.x += 4;
    carrier.position.x = vessel.x;
  }
  assert.notEqual(raid.status, 'active');
  assert.ok(payloadSeen);
  for (const attacker of raid.attackers) assert.ok(appeared.has(attacker.id));
  assert.ok(returnedSeen);
  const egressIds = raid.attackers.filter(a => ['leaving', 'returned'].includes(a.phase)).map(a => a.id);
  assert.deepEqual([...models.keys()].sort(), ['battery', ...egressIds].sort());
  assert.ok(latest.panel.actions[0].disabled);
});

test('the staged raid script keeps the deck run on the launch line and flies a 70 degree dive', async () => {
  const { LAUNCH_LINE_X, DECK_SPOTS, BOW_EXIT_Z, DIVE, bomberFrame } = await import(new URL('src/carrierDefense.js', root));
  const { vessel } = JSON.parse(await readFile(new URL('addons/pacific/vessel/usn-carrier/addon.json', root)));
  const deck = vessel.flightDeck;
  // The core hands the aircraft to flight 10 m past the bow on launchSlots[0]'s line.
  assert.equal(LAUNCH_LINE_X, deck.launchSlots[0].x);
  assert.equal(BOW_EXIT_Z, deck.offsetZ - deck.lengthM / 2 - 10);
  assert.equal(DECK_SPOTS.length, 4);
  for (const [x, z] of DECK_SPOTS) {
    assert.ok(Math.abs(x) < deck.widthM / 2 - 8 && z > -deck.lengthM / 2 && z < deck.arrestorZone.minZ);
  }
  assert.equal(DECK_SPOTS[0][0], LAUNCH_LINE_X);
  for (let age = 3.5; age <= 7; age += 0.25) assert.ok(bomberFrame(0, age).pitchDeg <= -60, String(age));
  const release = bomberFrame(0, 7);
  assert.ok(release.y >= 400 && release.y <= 600);
  const start = bomberFrame(0, 3), end = bomberFrame(0, 6.99);
  const slope = Math.atan2(start.y - end.y, start.z - end.z) * 180 / Math.PI;
  assert.ok(Math.abs(slope - DIVE.diveDeg) < 1, String(slope));
  assert.ok(bomberFrame(0, 7.99).y < 200 && bomberFrame(0, 11).y >= 100);
  assert.ok(bomberFrame(0, 11).z < bomberFrame(0, 8).z);
});

test('Deck Scramble shows four Hellcats on deck, rolls each to the bow and keeps eight raiders in view', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: '1.4.0' });
  const scenario = pack.scenarios.find(item => item.id === 'enterprise-deck-scramble');
  assert.deepEqual(scenario.formations.map(({ aircraftId, count }) => [aircraftId, count]),
    [['f6f-hellcat', 8], ['a6m2-zero', 4]]);
  const [script] = scenario.scripts;
  assert.ok(script.entityAssets.some(asset => asset.id === 'f6f'));
  const guest = await loadScenarioScript(script, { createWorker: createNodeAddonWorker, fetchImpl });
  let latest, fault;
  const host = createScenarioScriptHost(guest, script, {
    onCommand: command => { latest = command; },
    onDisabled: error => { fault = error; },
    maxFaults: 1,
  });
  t.after(() => host.dispose());
  const [{ CarrierRaid }, { VesselInstance }] = await Promise.all([
    fromCore('src/addons/CarrierRaid.js'), fromCore('src/environment/AddonVessels.js')]);
  const { vessel: carrierManifest } = JSON.parse(await readFile(new URL('addons/pacific/vessel/usn-carrier/addon.json', root)));
  const raid = new CarrierRaid(scenario.objectives[0], 8);
  const carrier = new VesselInstance({ id: scenario.vessels[0].id, x: 42, y: 0, z: 100, headingDeg: 270,
    descriptor: { flightDeck: carrierManifest.flightDeck } });
  const vessel = () => ({ id: carrier.id, x: carrier.position.x, y: carrier.position.y, z: carrier.position.z, headingDeg: carrier.headingDeg });
  const roster = { vessel: carrier, defenders: ['Hellcat'], escorts: ['Zero'], deckBusy: false };
  const models = new Map(), poses = new Map();
  let tick = 0, handoffs = 0, maxDeck = 0, diveSeen = false;
  const sync = async () => {
    latest = null;
    await host.step(tick++, { vessels: [vessel()], raid: raid.observation(carrier) });
    assert.ifError(fault);
    assert.ok((latest.entities ?? []).length <= 8);
    for (const op of latest.entities ?? []) {
      if (op.op === 'despawn') { models.delete(op.id); poses.delete(op.id); continue; }
      if (op.op === 'spawn') models.set(op.id, op.assetId);
      poses.set(op.id, op.pose);
    }
    assert.ok(models.size <= 16, String(models.size));
    const deck = [...models.values()].filter(asset => asset === 'f6f').length;
    maxDeck = Math.max(maxDeck, deck);
    if ([...poses].some(([id, p]) => models.get(id) === 'd3a' && p.pitchDeg <= -60)) diveSeen = true;
  };
  for (let i = 0; i < 8; i++) await sync();
  assert.equal([...models.values()].filter(asset => asset === 'f6f').length, 4);
  assert.equal([...models.values()].filter(asset => asset === 'd3a').length, 8);
  for (let frame = 0; frame < 400 && raid.status === 'active'; frame++) {
    const rolling = raid.observation().launching, launched = raid.launched;
    raid.advance(0.2, () => roster, () => true);
    if (rolling && raid.launched > launched) {
      // The last pose sent for the rolling aircraft is near the core's handoff point.
      const last = poses.get('deck-' + rolling.index);
      const exit = carrier.bowExitWorldPose(0, 10);
      assert.ok(Math.hypot(last.x - exit.x, last.z - exit.z) < 25, JSON.stringify({ last, exit }));
      handoffs++;
    }
    carrier.position.x += 2.2;
    await sync();
  }
  assert.notEqual(raid.status, 'active');
  assert.equal(maxDeck, 4);
  assert.ok(handoffs >= 4, String(handoffs));
  assert.ok(diveSeen);
});

test('published Enterprise starts resolve the full raid with the real flight and vessel systems', async t => {
  const [{ createAddonScenarioDriver }, { AirToAirMissileSystem }, { AddonVesselLayer },
    { FLOW }, { registerAddonAircraft, unregisterAddonAircraft }] = await Promise.all([
    fromCore('src/addons/addonScenarioDriver.js'), fromCore('src/weapons/AirToAirMissileSystem.js'),
    fromCore('src/environment/AddonVessels.js'), fromCore('src/ui/GameFlowController.js'),
    fromCore('src/config/aircraftConfigs.js'),
  ]);
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: '1.4.0' });
  registerAddonAircraft(pack.aircrafts);
  t.after(() => pack.aircrafts.forEach(a => unregisterAddonAircraft(a.id)));

  function fly(scenario, fps, seed) {
    const combat = new AirToAirMissileSystem();
    const sim = {
      missileCombat: combat, addonVessels: new AddonVesselLayer(), pinnedAddonPack: pack.addonPack,
      world: { origin: pack.backdropRegion.origin }, gameFlow: { state: FLOW.FLIGHT }, aircraft: { group: {} },
      cameraSystem: { setMode() {} }, inputCoordinator: { updateInputBlocked() {} },
      // The QuickJS integration above covers presentation separately.
      rankedMode: true,
    };
    const driver = createAddonScenarioDriver(sim);
    driver.start(null, { ...scenario, objectives: [{ ...scenario.objectives[0], seed }] });
    const raid = combat.raid;
    const world = { spectator: true, active: false, formationsActive: true,
      raidVessel: sim.addonVessels.vessels[0], terrainHeight: () => 0 };
    const fighters = scenario.formations.reduce((sum, group) => sum + group.count, 0);
    assert.equal(combat.targets.length + raid.queue, fighters);
    assert.equal(raid.attackers.length, 8);
    const spectator = sim.squadronSpectator;
    const startTargets = spectator.getFollowableTargets();
    if (scenario.id === 'carrier-defense') {
      assert.equal(startTargets.length, 25);
      assert.equal(startTargets.at(-1).callsign, 'CV-6 Tower');
      const raiders = startTargets.filter(target => /^D3A [1-8]$/.test(target.callsign));
      assert.equal(raiders.length, 8);
      const escort = combat.targets.find(target => target.groupId === raid.rules.escortGroupId);
      for (const target of raiders) {
        assert.ok(target.position.distanceTo(escort.position) < 500,
          JSON.stringify({ raider: target.position, escort: escort.position, carrier: world.raidVessel.position }));
        assert.ok(target.position.distanceTo(world.raidVessel.position) > 5000);
      }
      spectator.setFollowed(raiders[7]);
      assert.equal(spectator.canTakeControl(), false);
      assert.deepEqual(spectator.refresh(combat).position.toArray(), raiders[7].position.toArray());
    }
    let contacts = 0, separations = 0, rejoins = 0, longestChase = 0, closest = Infinity;
    const history = new Map();
    const closePairs = new Set();
    for (let frame = 0; frame < 90 * fps && sim.addonScenarioRunner.active; frame++) {
      contacts += combat.update(1 / fps, world).filter(e => e.type === 'aircraftContact').length;
      driver.update(1 / fps);
      sim.addonVessels.update(1 / fps);
      if ((frame + 1) % (fps / 5) !== 0) continue;
      const live = combat.targets.filter(target => target.alive);
      for (const [i, a] of live.entries()) {
        const prior = history.get(a.callsign);
        const mode = a.dogfight.mode;
        if (mode === 'separate' && prior?.mode !== mode) separations++;
        if (mode === 'rejoin' && prior?.mode !== mode) rejoins++;
        const chase = mode === 'engage' ? (prior?.chase ?? 0) + 1 : 0;
        longestChase = Math.max(longestChase, chase);
        history.set(a.callsign, { mode, chase });
        for (const b of live.slice(i + 1)) {
          const distance = a.position.distanceTo(b.position);
          closest = Math.min(closest, distance);
          if (distance < 20) closePairs.add(a.callsign + '/' + b.callsign);
        }
      }
    }
    assert.equal(raid.queue, 0);
    assert.equal(raid.launching, null);
    assert.equal(combat.targets.length, fighters);
    assert.notEqual(raid.status, 'active');
    assert.equal(sim.addonScenarioRunner.status, raid.status);
    if (scenario.id === 'carrier-defense') {
      assert.deepEqual(spectator.getFollowableTargets(), startTargets);
      spectator.refresh(combat);
      assert.equal(spectator.followed.callsign, 'D3A 8');
    }
    const result = { status: raid.status, hull: raid.integrity, contacts, log: raid.log,
      metrics: { separations, rejoins, longestChaseSec: longestChase / 5, closestM: Math.round(closest),
        pairsWithin20m: closePairs.size, pilotsWhoFired: combat.targets.filter(t => t.dogfightCannon.ammoRatio < 1).length } };
    driver.stop();
    return result;
  }
  for (const id of ['carrier-defense', 'enterprise-deck-scramble']) {
    const scenario = pack.scenarios.find(s => s.id === id);
    for (const seed of [72, 73]) {
      const result = fly(scenario, 30, seed);
      const repeat = fly(scenario, 60, seed);
      assert.deepEqual(repeat.log, result.log);
      assert.deepEqual([repeat.status, repeat.hull, repeat.contacts], [result.status, result.hull, result.contacts]);
      t.diagnostic(JSON.stringify(result.metrics));
      t.diagnostic(id + ' seed ' + seed + ' · ' + result.status + ' · hull ' + result.hull + ' · contacts ' + result.contacts);
    }
  }
});

test('Enterprise emits one traveling AA streak when a guard token is created', async () => {
  const { create, step } = await import('../src/carrierDefense.js');
  const state = create();
  const carrier = { id: 'enterprise', x: 100, y: 0, z: 50, headingDeg: 90 };
  const raider = { id: 'd3a-1', index: 0, phase: 'committed', entry: 0,
    pose: { x: 500, y: 300, z: 500, headingDeg: 0 } };
  const raid = { vesselId: carrier.id, status: 'active', progress: 0, turn: 5,
    attackers: [raider], tokens: [] };
  const frame = () => step(state, 0, { raid, vessels: [carrier] });
  assert.equal(frame().fx, undefined);

  raid.turn++;
  raid.tokens.push({ kind: 'guard', source: 'station-1', target: raider.id, created: raid.turn });
  const [flash, streak] = frame().fx;
  assert.equal(flash.kind, 'puff');
  assert.equal(streak.kind, 'beam');
  const { x, y, z } = streak.position;
  assert.deepEqual({ x, y, z }, flash.position);
  assert.deepEqual(streak.end, { x: 500, y: 300, z: 500 });
  assert.equal(streak.trailM, 52);
  assert.equal(frame().fx, undefined);
});
