import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as light from '../src/approachLight.js';
import * as board from '../src/deckStatusBoard.js';
import { createPacificCarrierMissionAdapter } from '../src/carrierMissionAdapter.js';

// Integration requires a sibling Flight3d checkout with the adapter hook.
// Override with FLIGHT3D_CORE_DIR when the checkout lives elsewhere.
const CORE_DIR = process.env.FLIGHT3D_CORE_DIR ?? path.resolve('../flight3d');
const coreImport = relative => import(pathToFileURL(path.join(CORE_DIR, relative)).href);
const ROOT = path.resolve(import.meta.dirname, '..');
const readJson = relative => JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));
const sha = 'a'.repeat(64);

const {
  MissionRunner, PilotMissionAdapter, AddonScenarioRunner,
} = await (async () => ({
  MissionRunner: (await coreImport('src/arena/MissionRunner.js')).MissionRunner,
  PilotMissionAdapter: (await coreImport('src/arena/PilotMissionAdapter.js')).PilotMissionAdapter,
  AddonScenarioRunner: (await coreImport('src/addons/ScenarioRunner.js')).AddonScenarioRunner,
}))();
const { aircraftPackFromProfile } = await coreImport('src/addons/aircraftPackBinding.js');
const { scenarioPackFromProfile } = await coreImport('src/addons/scenarioPackBinding.js');
const { resolveProfile, validateAddonManifest } = await coreImport('src/addons/addonContract.js');
const { registerAddonAircraft, unregisterAddonAircraft } = await coreImport('src/config/aircraftConfigs.js');
const { createHeadlessSimulation } = await coreImport('src/core/HeadlessSimulation.js');
const { AddonVesselLayer } = await coreImport('src/environment/AddonVessels.js');
const { createPilot } = await coreImport('src/pilot/examples/carrierApproach.js');
const { addonMissionRequest } = await coreImport('src/arena/addonMissionAdapterLoader.js');
const { vesselPackFromProfile } = await coreImport('src/addons/vesselPackBinding.js');
const { validateCommand } = await coreImport('src/pilot/PilotProtocol.js');

const MANIFEST_PATHS = [
  'addons/pacific/aircraft/f6f-hellcat/addon.json',
  'addons/pacific/vessel/usn-carrier/addon.json',
  'addons/pacific/region/midway-sea/addon.json',
  'addons/pacific/scenario/cv6-carrier-landing/addon.json',
];

// The pack publishes resource URLs relative to each addon.json. Resolve them
// against the pinned manifest URL before handing manifests to core bindings.
function normalizeManifestUrls(manifest, baseUrl) {
  const visit = value => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'url' && typeof child === 'string' && child) {
        value[key] = new URL(child, baseUrl).href;
      } else {
        visit(child);
      }
    }
  };
  visit(manifest);
  return manifest;
}

function readPinnedManifest(relative) {
  const manifest = readJson(relative);
  const url = new URL(relative, 'https://addons.example/pacific/catalog.json').href;
  normalizeManifestUrls(manifest, url);
  return { manifest, url };
}

function pack(longFinal = false) {
  const paths = longFinal
    ? [...MANIFEST_PATHS.slice(0, -1), 'addons/pacific/scenario/cv6-long-final/addon.json']
    : MANIFEST_PATHS;
  const pinned = paths.map(readPinnedManifest);
  const pins = pinned.map(({ manifest, url }) => ({
    id: manifest.id, version: manifest.version, url, sha256: sha, manifest,
  }));
  const [aircraft, vessel, region, scenario] = pinned.map(({ manifest }) => manifest);
  const profile = { schemaVersion: 1, coreVersion: '1.2.0', pins };
  return {
    aircraft, vessel, region, scenario, profile,
    aircraftDescriptor: aircraftPackFromProfile(profile, aircraft.id, { coreVersion: '1.2.0' }),
    scenarioDescriptor: scenarioPackFromProfile(profile, scenario.id, { coreVersion: '1.2.0' }),
    origin: region.region.origin,
  };
}

async function seededFlight({
  seed = 7, noise = false, vesselHeadingOffset = 0, legacy = false, alternate = false,
  lightModule = light, stopAtStart = null, retry = false, longFinal = false,
} = {}) {
  const fixtures = pack(longFinal);
  registerAddonAircraft([fixtures.aircraftDescriptor]);
  try {
    const validation = validateAddonManifest(fixtures.scenario, { coreVersion: '1.2.0' });
    assert.deepEqual(validation.errors, []);
    assert.equal(fixtures.scenarioDescriptor.pilotProfile.missionId, 'carrier-landing-v1');

    const sim = createHeadlessSimulation({ aircraftId: fixtures.aircraftDescriptor.id, airportId: 'coastal' });
    const vessels = new AddonVesselLayer(null, { water: null });
    sim.addonVessels = vessels;
    let descriptor = structuredClone(fixtures.scenarioDescriptor);
    if (alternate) {
      descriptor.start.longitude -= 0.0001;
      descriptor.pilotProfile.carrierPilot.centerlineGain = 0.13;
      const decoy = { ...descriptor.vessels[0], id: 'decoy',
        start: { ...descriptor.vessels[0].start, latitude: 28.3 } };
      descriptor.vessels.unshift(decoy);
      vessels.spawnVessel(decoy, fixtures.vessel.vessel, { origin: fixtures.origin });
    }
    if (legacy) {
      descriptor.recovery = null;
      descriptor.behavior = null;
      descriptor.missionAdapter = { missionId: descriptor.pilotProfile.missionId };
    } else if (!lightModule) {
      descriptor.behavior = null;
    }
    const placement = descriptor.vessels.find(item => item.id === 'tf16-carrier-recovery');
    const vessel = vessels.spawnVessel(placement, fixtures.vessel.vessel, { origin: fixtures.origin });
    if (vesselHeadingOffset) {
      vessel.headingDeg = (placement.start.headingDeg + vesselHeadingOffset + 360) % 360;
      vessel.update(0);
    }

    const scenarioRunner = new AddonScenarioRunner();
    scenarioRunner.start(descriptor);
    sim.updateAddonScenario = (dt, carrierTrapResult) => scenarioRunner.update(dt, { carrierTrapResult });
    const selector = new PilotMissionAdapter(sim);
    if (legacy) selector.registerMissionAdapter('carrier-landing-v1', createPacificCarrierMissionAdapter);
    const request = addonMissionRequest({
      profile: fixtures.profile,
      scenarios: [descriptor],
      aircrafts: [fixtures.aircraftDescriptor],
      vessels: [vesselPackFromProfile(fixtures.profile, fixtures.vessel.id)],
    }, 'carrier-landing-v1', descriptor.packId);
    assert.equal(request.placementId, vessel.id);
    const pilot = createPilot();
    let stopReason = stopAtStart;
    const host = {
      async start(source, briefing) {
        pilot.reset(briefing);
        if (stopReason) {
          runner.stop(stopReason);
          stopReason = null;
        }
      },
      async tick(observation, meta) {
        const validated = validateCommand(pilot.onTick(observation));
        if (!validated.ok) throw new Error(`invalid-command: ${validated.error}`);
        return validated.command;
      },
      stop() {},
    };
    const runner = new MissionRunner(selector, {
      hostFactory: () => host,
      yieldFrame: async () => { await new Promise(resolve => setImmediate(resolve)); },
    });
    const before = {
      pitchTrim: sim.controls.pitchTrim,
      aeroPitchTrim: sim.aero.pitchTrim,
      throttle: sim.controls.throttle,
      flapIndex: sim.aero.flapsIndex,
      spoilers: sim.aero.spoilers,
      gearState: sim.gear.gearState,
      gearTarget: sim.gear.targetGearState,
      windField: sim.windField,
      missionOwned: vessels.missionOwned,
    };
    const options = {
      ...request, loadBehavior: async behavior => behavior.kind === 'carrier-deck-status-board' ? board : lightModule,
      missionId: 'carrier-landing-v1', seed, environmentProfile: 'calm-debug-v1', noise,
    };
    let record = await runner.start('seeded-carrier-pilot', options);
    if (retry) {
      assert.equal(record.status, 'aborted');
      assert.equal(sim.terrainProviderOverride, null);
      assert.equal(vessels.views.get(vessel.id).getObjectByName('CarrierApproachLight'), undefined);
      record = await runner.start('seeded-carrier-pilot', options);
    }
    return { record, sim, vessel, runner, selector, before, scenarioRunner };
  } finally {
    unregisterAddonAircraft(fixtures.aircraftDescriptor.id);
  }
}

test('addon adapter traps the F6F using only normal pilot commands', async () => {
  const { record, sim, vessel, selector } = await seededFlight();
  assert.equal(sim.currentAircraftId, 'f6f-hellcat');
  assert.equal(record.manifest.aircraftId, 'f6f-hellcat');
  assert.equal(record.manifest.vesselId, vessel.id);
  assert.equal(record.status, 'succeeded', `${record.reason}: ${record.detail ?? ''}`);
  assert.equal(record.result.reason, 'trapped');
  assert.equal(record.result.vesselId, vessel.id);
  assert.ok(record.commands.length > 1);
  assert.ok(record.commands.some(item => item.elevator !== 0 || item.throttle !== selector.current.command?.throttle));
  assert.equal(sim.terrainProviderOverride?.kind, 'addon-flight-deck', 'a successful trap keeps the deck for handoff');
});

test('mission release restores pre-mission trim and configuration', async () => {
  const { sim, before } = await seededFlight();
  assert.equal(sim.controls.pitchTrim, before.pitchTrim);
  assert.equal(sim.aero.pitchTrim, before.aeroPitchTrim);
  assert.equal(sim.controls.throttle, before.throttle);
  assert.equal(sim.aero.flapsIndex, before.flapIndex);
  assert.equal(sim.aero.spoilers, before.spoilers);
  assert.equal(sim.gear.gearState, before.gearState);
  assert.equal(sim.gear.targetGearState, before.gearTarget);
  assert.equal(sim.windField, before.windField);
});

test('scenario objective and mission debrief agree on the same trusted result', async () => {
  const { record, vessel } = await seededFlight();
  const runner = new AddonScenarioRunner();
  const descriptor = pack().scenarioDescriptor;
  runner.start(descriptor);
  const events = runner.update(1 / 60, {
    carrierTrapResult: record.result,
    onGround: true,
    altitudeM: 0,
  });
  assert.equal(runner.status, 'completed');
  assert.equal(runner.completedIds.has('trap-on-cv6'), true);
  assert.equal(record.result.status, 'succeeded');
  assert.equal(record.result.vesselId, vessel.id);
  assert.ok(events.some(event => event.type === 'complete'));
});

test('approach heading follows the carrier when its heading changes', async () => {
  const { record } = await seededFlight({ vesselHeadingOffset: 15 });
  const heading = record.observations[0].observation.instruments.headingDeg.mean;
  const delta = ((heading - 285 + 540) % 360) - 180;
  assert.ok(Math.abs(delta) < 1.5, `expected about 285 deg, got ${heading}`);
  assert.equal(record.status, 'succeeded', `${record.reason}: ${record.detail ?? ''}`);
});

test('radio altitude uses the forward half of the flight deck', async () => {
  const { sim, vessel, selector } = await seededFlight();
  const deck = pack().vessel.vessel.flightDeck;
  const point = vessel.localToWorldXZ(0, -deck.lengthM * 0.25);
  sim.position.set(point.x, deck.heightM + 10, point.z);
  const sample = selector.current.snapshot(1);
  assert.equal(sample.onDeck, true);
  assert.ok(Math.abs(sample.radioAltFt - 32.8) < 5, `radio altitude ${sample.radioAltFt} ft`);
});

test('published behavior checksum matches the module source', () => {
  const manifest = readJson('addons/pacific/scenario/cv6-carrier-landing/addon.json');
  const source = fs.readFileSync(path.join(ROOT, 'src/approachLight.js'));
  const digest = crypto.createHash('sha256').update(source).digest('hex');
  assert.equal(manifest.scenario.behavior.sha256, digest);
});


test('legacy and built-in recovery produce the same trap result', async () => {
  const { record: legacy } = await seededFlight({ legacy: true });
  const { record: current, scenarioRunner } = await seededFlight();
  assert.equal(legacy.status, 'succeeded');
  assert.deepEqual(current.result, legacy.result);
  assert.equal(scenarioRunner.status, 'completed');
  assert.ok(current.behavior.events.some(event => event.state === 'green'));
  assert.ok(current.behavior.checkpoints.length > 0);
});

test('alternate recovery selects the landing objective deck in a multi-vessel scenario', async () => {
  const { record, vessel } = await seededFlight({ alternate: true });
  assert.equal(record.status, 'succeeded', record.detail ?? record.reason);
  assert.equal(record.result.vesselId, vessel.id);
});

test('invalid behavior removes the light without changing the trap result', async () => {
  const { record: failed, sim, vessel } = await seededFlight({
    lightModule: { ...light, step: () => ({ state: 'green', target: 'decoy' }) },
  });
  const { record: disabled } = await seededFlight({ lightModule: null });
  assert.deepEqual(failed.behavior.events, [{ tick: 0, type: 'failed' }]);
  assert.equal(sim.addonVessels.views.get(vessel.id).getObjectByName('CarrierApproachLight'), undefined);
  assert.deepEqual(failed.result, disabled.result);
});

test('manual takeover releases the deck and removes the light', async () => {
  const { sim, vessel, record, before } = await seededFlight({ stopAtStart: 'manual-takeover' });
  assert.equal(record.status, 'aborted');
  assert.equal(sim.terrainProviderOverride, null);
  assert.equal(sim.addonVessels.missionOwned, before.missionOwned);
  assert.equal(sim.addonVessels.views.get(vessel.id).getObjectByName('CarrierApproachLight'), undefined);
});


test('published catalog resolves the behavior pin against its relative manifest URL', async () => {
  const catalog = readJson('catalog.json');
  const catalogUrl = 'https://addons.example/pacific/catalog.json';
  const id = 'pacific/scenario/cv6-carrier-landing';
  const fetchImpl = async url => {
    const relative = new URL(url).pathname.replace('/pacific/', '');
    return new Response(fs.readFileSync(path.join(ROOT, relative)));
  };
  const profile = await resolveProfile(catalog, [id], { coreVersion: '1.1.0', catalogUrl, fetchImpl });
  const descriptor = scenarioPackFromProfile(profile, id);
  assert.equal(descriptor.behavior.url, 'https://addons.example/pacific/src/approachLight.js');
  await assert.rejects(resolveProfile(catalog, [id], { coreVersion: '1.0.0', catalogUrl, fetchImpl }), /core/);
});


test('retry starts a fresh behavior and scores a new trap after abort', async () => {
  const { record } = await seededFlight({ stopAtStart: 'retry', retry: true });
  assert.equal(record.status, 'succeeded', record.detail ?? record.reason);
  assert.equal(record.behavior.checkpoints[0].tick, 0);
  assert.deepEqual(record.behavior.events.at(-1), { tick: record.tick, type: 'ended' });
});


test('the published CV-6 Long Final completes a seeded trap', async () => {
  const { record, scenarioRunner } = await seededFlight({ longFinal: true });
  assert.equal(record.status, 'succeeded', record.detail ?? record.reason);
  assert.equal(record.result.reason, 'trapped');
  assert.equal(scenarioRunner.status, 'completed');
  assert.equal(scenarioRunner.scenario.id, 'cv6-long-final');
  assert.equal(record.behavior.kind, 'carrier-deck-status-board');
  const states = record.behavior.events.filter(event => event.type === 'state');
  assert.deepEqual(states.map(event => event.state), ['approach', 'touchdown', 'arrested']);
  assert.ok(states.slice(1).some(event => event.tick % 24 !== 0), 'record trap phases between pilot decision ticks');
  assert.ok(states[2].tick > states[1].tick, 'preserve touchdown and arrestment as separate events');
});


test('the Long Final manifest pins the deck board and limits its capabilities', async () => {
  const doc = pack(true).scenario;
  const source = fs.readFileSync(path.join(ROOT, 'src/deckStatusBoard.js'));
  assert.equal(crypto.createHash('sha256').update(source).digest('hex'), doc.scenario.behavior.sha256);
  assert.equal(validateAddonManifest(doc, { coreVersion: '1.1.0' }).ok, false);
  assert.equal(validateAddonManifest(doc, { coreVersion: '1.2.0' }).ok, true);
  doc.scenario.behavior.capabilities.push('aircraft.write');
  assert.equal(validateAddonManifest(doc, { coreVersion: '1.2.0' }).ok, false);
});

test('adjacent touchdown and arrestment between decisions both reach the board', async () => {
  const { record } = await seededFlight({ longFinal: true, noise: true, seed: 2 });
  assert.equal(record.status, 'succeeded', record.detail ?? record.reason);
  const [approach, touchdown, arrested] = record.behavior.events.filter(event => event.type === 'state');
  assert.equal(approach.state, 'approach');
  assert.equal(touchdown.state, 'touchdown');
  assert.equal(arrested.state, 'arrested');
  assert.notEqual(touchdown.tick % 24, 0);
  assert.equal(arrested.tick, touchdown.tick + 1);
  assert.equal(Math.floor(arrested.tick / 24), Math.floor(touchdown.tick / 24));
});
