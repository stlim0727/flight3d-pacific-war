import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? '../flight3d');
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)).href);
const root = new URL('../', import.meta.url);
const vesselMounts = async id => JSON.parse(await readFile(new URL(`addons/pacific/vessel/${id}/addon.json`, root))).vessel.antiAir.mounts;
const catalog = JSON.parse(await readFile(new URL('catalog.json', root)));
const { create, step: stepCarrierAa } = await import(new URL('../src/carrierAa.js', import.meta.url).href);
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
  { ADDON_API_VERSION, resolveExclusivePackCatalog },
  { loadScenarioScript, createScenarioScriptHost, loadScenarioEntityModel },
  { createNodeAddonWorker },
] = await Promise.all([
  fromCore('src/public/addon-contract.js'),
  fromCore('src/public/addon-runtime.js'),
  fromCore('src/public/addon-testing.js'),
]);
const CORE_VERSION = ADDON_API_VERSION;

test('Carrier Clash and Long Final load the pinned AA guest and mount', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: CORE_VERSION });
  assert.deepEqual(pack.scenarios.filter(scenario => scenario.scripts.some(script => script.id === 'carrier-aa')).map(scenario => scenario.id).sort(),
    ['carrier-defense', 'cv6-long-final', 'enterprise-deck-scramble', 'midway-dogfight']);

  for (const scenario of pack.scenarios.filter(item => item.scripts.some(script => script.id === 'carrier-aa'))) {
    await t.test(scenario.id, async t => {
      const script = scenario.scripts.find(item => item.id === 'carrier-aa');
      assert.ok(script);
      assert.match(script.url, /^https:\/\/raw\.githubusercontent\.com\/stlim0727\/flight3d-pacific-war\/[a-f0-9]{40}\/src\/carrierAa\.js$/);
      assert.match(script.entityAssets[0].url,
        /^https:\/\/raw\.githubusercontent\.com\/stlim0727\/flight3d-pacific-war\/[a-f0-9]{40}\/assets\/models\/aa-turret\.glb$/);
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
      const mountOutfits = await Promise.all(scenario.vessels.map(vessel => vesselMounts(vessel.vesselId)));
      const vessels = scenario.vessels.map((vessel, index) => ({
        id: vessel.id, x: index * 10_000, y: 0, z: 0, headingDeg: 90,
        antiAir: mountOutfits[index].map((mount, mountIndex) => ({
          id: `${vessel.id}-aa-${mountIndex + 1}`,
          mount: { x: mount.offset[0], y: mount.offset[1], z: mount.offset[2] },
          aim: { headingDeg: 90, pitchDeg: 12 },
          lastBurst: null,
        })),
      }));
      const observation = { clock: { elapsedSec: 0, status: 'active' }, vessels };
      const step = async elapsedSec => {
        observation.clock.elapsedSec = elapsedSec;
        await host.step(Math.round(elapsedSec * 120), observation);
        assert.ifError(fault);
        return commands.at(-1);
      };

      const initial = await step(0);
      assert.deepEqual(initial.entities.map(entity => [entity.op, entity.id]),
        vessels.flatMap(vessel => vessel.antiAir.map(battery => ['spawn', battery.id])));
      assert.ok(initial.entities.length <= 64, 'one entity command per mount, within the core budget');
      assert.equal(initial.fx, undefined);

      vessels[0].x += 10;
      vessels[0].antiAir[0].lastBurst = { timeSec: 0.1, target: 'BANDIT' };
      const engagement = await step(0.1);
      assert.ok(engagement.entities.every(entity => entity.op === 'setPose'));
      assert.equal(engagement.entities[0].pose.headingDeg, 90);
      assert.equal(engagement.entities[0].pose.pitchDeg, 12);
      assert.equal(engagement.fx.length, 1);
      assert.equal(engagement.fx[0].kind, 'beam');
      assert.equal(engagement.fx[0].trailM, 6);
      assert.ok(engagement.fx[0].end);
      const tracer = engagement.fx[0];
      assert.ok(Math.hypot(tracer.end.x - tracer.position.x, tracer.end.y - tracer.position.y,
        tracer.end.z - tracer.position.z) <= 1000);
      assert.equal((await step(0.2)).fx, undefined);
      assert.equal((await step(0.8)).fx, undefined);
    });
  }
});

test('AA mount guest despawns batteries for vessels that leave the observation', () => {
  const mounts = id => Array.from({ length: 2 }, (_, index) => ({
    id: `${id}-aa-${index + 1}`, mount: { x: index, y: 0, z: 0 }, lastBurst: null,
  }));
  const vessels = [
    { id: 'enterprise', x: 0, y: 0, z: 0, headingDeg: 0, antiAir: mounts('enterprise') },
    { id: 'akagi', x: 10, y: 0, z: 0, headingDeg: 0, antiAir: mounts('akagi') },
  ];
  const guns = create();
  assert.deepEqual(stepCarrierAa(guns, 0, { vessels }).entities.map(entity => entity.op),
    ['spawn', 'spawn', 'spawn', 'spawn']);
  vessels.shift();
  assert.deepEqual(stepCarrierAa(guns, 1, { vessels }).entities.map(entity => [entity.op, entity.id]),
    [['setPose', 'akagi-aa-1'], ['setPose', 'akagi-aa-2'],
      ['despawn', 'enterprise-aa-1'], ['despawn', 'enterprise-aa-2']]);
});

test('local AA guest poses every mount and emits a tracer for every burst', async t => {
  const source = await readFile(new URL('../src/carrierAa.js', import.meta.url), 'utf8');
  const script = {
    id: 'carrier-aa',
    kind: 'scenario-script',
    abiVersion: 1,
    url: 'https://pack.example/carrier-aa.js',
    sha256: createHash('sha256').update(source).digest('hex'),
    capabilities: ['world.clock', 'world.vessels', 'entities.spawn', 'entities.setPose', 'fx.emit', 'audio.playSound'],
    entityAssets: [
      { id: 'aa-mount', url: 'https://pack.example/aa-mount.glb', sha256: 'a'.repeat(64) },
      { id: 'aa-cannon', url: 'https://pack.example/aa-cannon.glb', sha256: 'b'.repeat(64) },
    ],
  };
  const guest = await loadScenarioScript(script, {
    createWorker: createNodeAddonWorker,
    fetchImpl: async url => url === script.url ? new Response(source) : new Response(null, { status: 404 }),
  });
  const commands = [];
  let fault;
  const host = createScenarioScriptHost(guest, script, {
    onCommand: command => commands.push(command),
    onDisabled: error => { fault = error; },
    maxFaults: 1,
  });
  t.after(() => host.dispose());
  const mountOutfit = (id, count, x) => Array.from({ length: count }, (_, index) => ({
    id: `${id}-aa-${index + 1}`, mount: { x: index % 4, y: 16.5, z: -45 },
    aim: { headingDeg: 90, pitchDeg: 12, rangeM: 1200, targetId: 'BANDIT' },
    lastBurst: null,
  }));
  const observation = {
    clock: { elapsedSec: 0, status: 'active' },
    vessels: [
      { id: 'enterprise', x: 0, y: 0, z: 0, headingDeg: 0, antiAir: mountOutfit('enterprise', 44, 0) },
      { id: 'akagi', x: 10_000, y: 0, z: 0, headingDeg: 0, antiAir: mountOutfit('akagi', 20, 10_000) },
    ],
  };
  await host.step(0, observation);
  assert.ifError(fault);
  assert.equal(commands.at(-1).entities[0].pose.headingDeg, 90);
  assert.equal(commands.at(-1).entities[0].pose.pitchDeg, 12);
  observation.clock.elapsedSec = 0.1;
  for (const vessel of observation.vessels) {
    for (const battery of vessel.antiAir) battery.lastBurst = { timeSec: 0.1, target: 'BANDIT' };
  }
  await host.step(12, observation);
  assert.ifError(fault);
  assert.equal(commands.at(-1).entities[0].op, 'setPose');
  assert.equal(commands.at(-1).entities[0].pose.headingDeg, 90);
  assert.equal(commands.at(-1).entities.length, 64);
  assert.equal(commands.at(-1).fx.length, 64, 'every carrier burst gets its own tracer cue');
  assert.ok(commands.at(-1).fx.every(effect => effect.kind === 'beam' && effect.trailM === 6));
  assert.equal(commands.at(-1).fx[0].kind, 'beam');
  assert.equal(commands.at(-1).sounds?.[0]?.preset, 'siren');
  const burstCues = commands.at(-1).sounds.filter(sound => sound.preset === 'sample');
  assert.equal(burstCues.length, 3, 'the siren leaves three of the four cue slots for burst samples');
  assert.ok(burstCues.every(sound => sound.name === 'aa-gun-burst' && sound.volume === 0.7));
});

test('both Enterprise encounters declare the published strike and AA setup', async () => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: CORE_VERSION });
  for (const id of ['carrier-defense', 'enterprise-deck-scramble']) {
    const scenario = pack.scenarios.find(item => item.id === id);
    assert.ok(scenario?.spectator, id + ' is spectatable');
    assert.deepEqual(scenario.events, [], id + ' has no auto-complete event');
    assert.ok(scenario.scripts.some(script => script.id === 'carrier-aa'), id + ' has the AA mount script');
    if (id === 'carrier-defense') {
      assert.deepEqual(scenario.objectives.map(objective => [objective.type, objective.durationSec]), [['survive', Number.MAX_SAFE_INTEGER]]);
      assert.equal(scenario.raid, undefined);
    } else {
      assert.deepEqual(scenario.objectives.map(objective => [objective.type, objective.launchMode]), [['defend-vessel', 'staged']]);
    }
    assert.ok(scenario.formations.every(formation => formation.pilotProfile || formation.pilotProgram));
    assert.ok(scenario.formations.every(formation => !formation.approachTurns && !formation.payload));
    assert.deepEqual(scenario.formations.map(formation => [formation.aircraftId, formation.faction]), [
      ['f6f-hellcat', 'friendly'], ['a6m2-zero', 'hostile'], ['d3a1-val', 'hostile'],
    ]);
    const strike = scenario.formations.find(formation => formation.id === 'ijn-d3a-strike');
    assert.equal(strike.count, 8);
    assert.equal(strike.pilotProgram.kind, 'formation-pilot');
    assert.equal(strike.strikeTarget.kind, 'vessel');
    assert.equal(strike.strikeTarget.id, 'enterprise-defense');
  }
});

test('carrier AA scenarios publish both mount models with orienting transforms', async () => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: CORE_VERSION });
  for (const scenario of pack.scenarios.filter(item => item.scripts.some(script => script.id === 'carrier-aa'))) {
    const script = scenario.scripts.find(item => item.id === 'carrier-aa');
    const ids = script.entityAssets.map(asset => asset.id).sort();
    assert.deepEqual(ids, ['aa-cannon', 'aa-mount'], `${scenario.id} declares both mount models`);
    const turret = script.entityAssets.find(asset => asset.id === 'aa-mount');
    const cannon = script.entityAssets.find(asset => asset.id === 'aa-cannon');
    assert.deepEqual(turret.transform, { position: [1.49, -0.45, -2], rotationDeg: [0, 90, 0], scale: 1.5 });
    assert.deepEqual(cannon.transform, { position: [0, -0.56, 0.13], rotationDeg: [0, 180, 0], scale: 1.3 });
    assert.match(turret.url, /aa-turret\.glb$/);
    assert.match(cannon.url, /aa-cannon\.glb$/);
  }
});

test('CV-6 sounds raid siren from carrier island when hostile aircraft approach without vessel.faction', () => {
  const guns = {};
  const command = stepCarrierAa(guns, { elapsedSec: 0 }, {
    vessels: [{
      id: 'enterprise-defense', x: 100, y: 0, z: -200, headingDeg: 90,
      antiAir: [{ id: 'aa-1', mount: { x: 0, y: 15, z: -50 }, aim: null, lastBurst: null }],
    }],
    aircraft: [
      { id: 'f6f-1', hostile: false, x: 120, y: 50, z: -200 },
      { id: 'd3a-1', hostile: true, x: 100, y: 800, z: 5000 },
    ],
  });
  assert.deepEqual(command.sounds, [{
    preset: 'siren',
    position: { x: 100, y: 35, z: -200 },
    volume: 0.95,
    pitch: 1,
  }]);
});
