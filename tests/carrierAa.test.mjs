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
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: '1.3.0' });
  assert.deepEqual(pack.scenarios.filter(scenario => scenario.scripts.some(script => script.id === 'carrier-aa')).map(scenario => scenario.id).sort(),
    ['cv6-long-final', 'midway-dogfight']);

  for (const scenario of pack.scenarios.filter(item => item.vessels?.length && item.id !== 'carrier-defense')) {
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

test('Carrier Defense loads both fighter groups and runs the two-wave raid in QuickJS', async t => {
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: '1.3.0' });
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
  ]);
  assert.ok(scenario.formations.every(formation => formation.pilotProfile));

  const [script] = scenario.scripts;
  const meshes = [];
  for (const asset of script.entityAssets) {
    const model = await loadScenarioEntityModel(asset, { fetchImpl });
    const geometry = model.getObjectByProperty('isMesh', true).geometry;
    meshes.push(geometry.attributes.position.count);
    geometry.dispose();
  }
  assert.deepEqual(meshes, [8 * 4 * 36, 4 * 7 * 36, 4 * 7 * 36, 4 * 2 * 36]);

  const guest = await loadScenarioScript(script, { createWorker: createNodeAddonWorker, fetchImpl });
  let latest;
  let fault;
  const host = createScenarioScriptHost(guest, script, {
    onCommand: command => { latest = command; },
    onDisabled: error => { fault = error; },
    maxFaults: 1,
  });
  t.after(() => host.dispose());
  const vessel = { id: scenario.vessels[0].id, x: 42, y: 0, z: 100, headingDeg: 270 };
  const step = async elapsedSec => {
    await host.step(elapsedSec * 120, {
      clock: { elapsedSec, status: 'active' }, vessels: [vessel], aircraft: [],
    });
    assert.ifError(fault);
    return latest;
  };

  const start = await step(0);
  assert.deepEqual(start.entities.map(entity => entity.assetId), ['aa-battery', 'd3a-level', 'd3a-level']);
  for (const view of views.filter(view => view.kind === 'script-entity')) {
    assert.equal(view.scriptId, script.id);
    assert.ok(start.entities.some(entity => entity.id === view.entityId));
  }
  assert.equal(start.fx, undefined);
  const port = await step(29);
  const starboard = await step(30);
  const muzzles = [...port.fx, ...starboard.fx].filter(cue => cue.kind === 'beam');
  assert.equal(new Set(muzzles.map(cue => JSON.stringify(cue.position))).size, 8);
  const dive = await step(42);
  assert.ok(dive.entities.some(entity => entity.id === 'first' && entity.assetId === 'd3a-dive'));
  const release = await step(48);
  assert.ok(release.entities.some(entity => entity.id === 'first-bombs' && entity.op === 'spawn'));
  const fall = await step(50);
  assert.ok(fall.entities.find(entity => entity.id === 'first-bombs').pose.y < 400);
  const impact = await step(52);
  assert.ok(impact.entities.some(entity => entity.id === 'first-bombs' && entity.op === 'despawn'));
  assert.ok(impact.fx.some(cue => cue.kind === 'puff' && cue.sizeM === 16));
  const secondRelease = await step(57);
  assert.ok(secondRelease.entities.some(entity => entity.id === 'second-bombs' && entity.op === 'spawn'));
  const secondImpact = await step(61);
  assert.ok(secondImpact.entities.some(entity => entity.id === 'second-bombs' && entity.op === 'despawn'));
  const exit = await step(84);
  assert.deepEqual(exit.entities.filter(entity => entity.op === 'despawn').map(entity => entity.id), ['first', 'second']);
});
