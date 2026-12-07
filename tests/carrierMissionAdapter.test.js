import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as board from '../src/deckStatusBoard.js';
import * as steam from '../src/carrierSteamTrail.js';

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
const { ADDON_API_VERSION, resolveProfile, validateAddonManifest } = await coreImport('src/addons/addonContract.js');
const { registerAddonAircraft, unregisterAddonAircraft } = await coreImport('src/config/aircraftConfigs.js');
const { createHeadlessSimulation } = await coreImport('src/core/HeadlessSimulation.js');
const { AddonVesselLayer } = await coreImport('src/environment/AddonVessels.js');
const { createPilot } = await import('../src/carrierLandingPilot.js');
const { addonMissionRequest } = await coreImport('src/arena/addonMissionAdapterLoader.js');
const { vesselPackFromProfile } = await coreImport('src/addons/vesselPackBinding.js');
const { validateCommand } = await coreImport('src/pilot/PilotProtocol.js');

const MANIFEST_PATHS = [
  'addons/pacific/aircraft/f6f-hellcat/addon.json',
  'addons/pacific/vessel/usn-carrier/addon.json',
  'addons/pacific/region/midway-sea/addon.json',
  'addons/pacific/scenario/cv6-long-final/addon.json',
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

function pack() {
  const pinned = MANIFEST_PATHS.map(readPinnedManifest);
  const pins = pinned.map(({ manifest, url }) => ({
    id: manifest.id, version: manifest.version, url, sha256: sha, manifest,
  }));
  const [aircraft, vessel, region, scenario] = pinned.map(({ manifest }) => manifest);
  const profile = { schemaVersion: 1, coreVersion: ADDON_API_VERSION, pins };
  return {
    aircraft, vessel, region, scenario, profile,
    aircraftDescriptor: aircraftPackFromProfile(profile, aircraft.id, { coreVersion: ADDON_API_VERSION }),
    scenarioDescriptor: scenarioPackFromProfile(profile, scenario.id, { coreVersion: ADDON_API_VERSION }),
    origin: region.region.origin,
  };
}

async function seededFlight({
  seed = 7, noise = false, vesselHeadingOffset = 0, alternate = false,
  stopAtStart = null, retry = false, useAddonPilot = false,
} = {}) {
  const fixtures = pack();
  registerAddonAircraft([fixtures.aircraftDescriptor]);
  try {
    const validation = validateAddonManifest(fixtures.scenario, { coreVersion: ADDON_API_VERSION });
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
      hostFactory: () => {
        assert.equal(useAddonPilot, false, 'an approved pilot must use the add-on runtime');
        return host;
      },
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
      ...request, loadBehavior: async () => board, loadEffects: async () => steam,
      missionId: 'carrier-landing-v1', seed, environmentProfile: 'calm-debug-v1', noise, useAddonPilot,
    };
    let record = await runner.start('seeded-carrier-pilot', options);
    if (retry) {
      assert.equal(record.status, 'aborted');
      assert.equal(sim.terrainProviderOverride, null);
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

test('mission release restores pre-mission trim and configuration after manual takeover', async () => {
  const { sim, before } = await seededFlight({ stopAtStart: 'manual-takeover' });
  assert.equal(sim.controls.pitchTrim, before.pitchTrim);
  assert.equal(sim.aero.pitchTrim, before.aeroPitchTrim);
  assert.equal(sim.controls.throttle, before.throttle);
  assert.equal(sim.aero.flapsIndex, before.flapIndex);
  assert.equal(sim.aero.spoilers, before.spoilers);
  assert.equal(sim.gear.gearState, before.gearState);
  assert.equal(sim.gear.targetGearState, before.gearTarget);
  assert.equal(sim.windField, before.windField);
});

test('trapped release keeps the landing configuration and pilot control', async () => {
  const { sim } = await seededFlight();
  assert.equal(sim.gear.gearState, 1);
  assert.equal(sim.gear.targetGearState, 1);
  assert.equal(sim.aero.spoilers, 0);
  assert.equal(sim.controls.throttle, 0.25);
  assert.equal(sim.controls.inputBlocked, false);
});

test('Hellcat tail wheel supports the aircraft for 30 seconds after a trap', async () => {
  const { sim, record } = await seededFlight();
  assert.equal(record.result.reason, 'trapped');
  sim.tireSmokeSystem.emitSmokeBurst = () => {};
  const tail = sim.gear.contacts.find(contact => contact.id === 'tail');
  const steps = Math.round(30 / sim.physicsDt);
  let tailBodyContact = false;
  for (let i = 0; i < steps; i++) {
    sim.addonVessels.update(sim.physicsDt);
    sim.integratePhysics(sim.physicsDt);
    tailBodyContact ||= sim.missionPhysicsFrame.gearResult.bodyContacts.some(contact => contact.id === 'tail');
  }
  assert.equal(sim.isCrashed, false);
  assert.equal(tail.damageState, 'normal');
  assert.equal(tail.damage, 0);
  assert.equal(tail.isGrounded, true);
  assert.equal(tailBodyContact, false);
});

test('Hellcat takes off again from CV-6 after a trap', async () => {
  const { sim, vessel, record } = await seededFlight();
  assert.equal(record.result.reason, 'trapped');
  sim.tireSmokeSystem.emitSmokeBurst = () => {};
  const deckHeight = vessel.position.y + vessel.descriptor.flightDeck.heightM;
  let liftedFromDeck = false;
  for (let i = 0; i < 12 * sim.physicsHz; i++) {
    const aboveDeck = sim.position.y - deckHeight;
    const elevator = aboveDeck > 4.5
      ? Math.max(-0.65, Math.min(0.65, (9 - sim.telemetry.pitchDeg) * 0.065))
      : sim.telemetry.iasKnots >= 70 ? 0.4 : 0;
    sim.controls.setVirtualInput('throttle', 1);
    sim.controls.setVirtualInput('brakes', 0);
    sim.controls.setVirtualInput('elevator', elevator);
    sim.addonVessels.update(sim.physicsDt);
    sim.integratePhysics(sim.physicsDt);

    assert.equal(sim.isCrashed, false);
    for (const contact of sim.gear.contacts) {
      assert.equal(contact.damageState, 'normal', contact.id);
    }
    if (!sim.telemetry.onGround && sim.position.y - deckHeight > 3) {
      liftedFromDeck ||= sim.addonVessels.deckSurfaceAt(sim.position.x, sim.position.z)?.vesselId === vessel.id;
    }
  }
  assert.equal(liftedFromDeck, true);
  assert.equal(sim.telemetry.onGround, false);
  assert.ok(sim.position.y - deckHeight > 25);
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

test('alternate recovery selects the landing objective deck in a multi-vessel scenario', async () => {
  const { record, vessel } = await seededFlight({ alternate: true });
  assert.equal(record.status, 'succeeded', record.detail ?? record.reason);
  assert.equal(record.result.vesselId, vessel.id);
});

test('manual takeover releases the deck after abort', async () => {
  const { sim, vessel, record, before } = await seededFlight({ stopAtStart: 'manual-takeover' });
  assert.equal(record.status, 'aborted');
  assert.equal(sim.terrainProviderOverride, null);
  assert.equal(sim.addonVessels.missionOwned, before.missionOwned);
});


test('published catalog resolves the Long Final behavior pin against its relative manifest URL', async () => {
  const catalog = readJson('catalog.json');
  const catalogUrl = 'https://addons.example/pacific/catalog.json';
  const id = 'pacific/scenario/cv6-long-final';
  const fetchImpl = async url => {
    const relative = new URL(url).pathname.replace('/pacific/', '');
    return new Response(fs.readFileSync(path.join(ROOT, relative)));
  };
  const profile = await resolveProfile(catalog, [id], { coreVersion: ADDON_API_VERSION, catalogUrl, fetchImpl });
  const descriptor = scenarioPackFromProfile(profile, id);
  assert.equal(descriptor.behavior.url, 'https://addons.example/pacific/src/deckStatusBoard.js');
  await assert.rejects(resolveProfile(catalog, [id], { coreVersion: '1.0.0', catalogUrl, fetchImpl }), /addon API version/);
});


test('retry starts a fresh behavior and scores a new trap after abort', async () => {
  const { record } = await seededFlight({ stopAtStart: 'retry', retry: true });
  assert.equal(record.status, 'succeeded', record.detail ?? record.reason);
  assert.equal(record.behavior.checkpoints[0].tick, 0);
  assert.deepEqual(record.behavior.events.at(-1), { tick: record.tick, type: 'ended' });
});


test('the published CV-6 Long Final completes a seeded trap', async () => {
  const { record, scenarioRunner } = await seededFlight();
  assert.equal(record.status, 'succeeded', record.detail ?? record.reason);
  assert.equal(record.result.reason, 'trapped');
  assert.equal(scenarioRunner.status, 'completed');
  assert.equal(scenarioRunner.scenario.id, 'cv6-long-final');
  assert.equal(record.behavior.kind, 'carrier-deck-status-board');
  const states = record.behavior.events.filter(event => event.type === 'state');
  assert.deepEqual(states.map(event => event.state), ['approach', 'touchdown', 'arrested']);
  assert.ok(states.slice(1).some(event => event.tick % 24 !== 0), 'record trap phases between pilot decision ticks');
  assert.ok(states[2].tick > states[1].tick, 'preserve touchdown and arrestment as separate events');
  assert.equal(record.effects.kind, 'carrier-effects');
  assert.ok(record.effects.events.some(event => event.type === 'emit' && event.effects.some(effect => effect.type === 'steam-puff')));
  assert.ok(record.effects.events.some(event => event.type === 'emit' && event.effects.some(effect => effect.type === 'wake-trail')));
  assert.deepEqual(record.effects.events.at(-1), { tick: record.tick, type: 'ended' });
});


test('the Long Final manifest pins the steam effects and limits its capabilities', () => {
  const doc = pack().scenario;
  const source = fs.readFileSync(path.join(ROOT, 'src/carrierSteamTrail.js'));
  assert.equal(crypto.createHash('sha256').update(source).digest('hex'), doc.scenario.effects.sha256);
  assert.deepEqual(doc.scenario.effects.capabilities, ['vessel.motion.read', 'effects.emitPuff']);
  doc.scenario.effects.capabilities.push('scene.write');
  assert.equal(validateAddonManifest(doc, { coreVersion: ADDON_API_VERSION }).ok, false);
});


test('the Long Final manifest pins the deck board and limits its capabilities', async () => {
  const doc = pack().scenario;
  const source = fs.readFileSync(path.join(ROOT, 'src/deckStatusBoard.js'));
  assert.equal(crypto.createHash('sha256').update(source).digest('hex'), doc.scenario.behavior.sha256);
  assert.equal(validateAddonManifest(doc, { coreVersion: '1.7.0' }).ok, false);
  assert.equal(validateAddonManifest(doc, { coreVersion: ADDON_API_VERSION }).ok, true);
  doc.scenario.behavior.capabilities.push('aircraft.write');
  assert.equal(validateAddonManifest(doc, { coreVersion: ADDON_API_VERSION }).ok, false);
});

test('adjacent touchdown and arrestment between decisions both reach the board', async () => {
  const { record } = await seededFlight({ noise: true, seed: 2 });
  assert.equal(record.status, 'succeeded', record.detail ?? record.reason);
  const [approach, touchdown, arrested] = record.behavior.events.filter(event => event.type === 'state');
  assert.equal(approach.state, 'approach');
  assert.equal(touchdown.state, 'touchdown');
  assert.equal(arrested.state, 'arrested');
  assert.notEqual(touchdown.tick % 24, 0);
  assert.equal(arrested.tick, touchdown.tick + 1);
  assert.equal(Math.floor(arrested.tick / 24), Math.floor(touchdown.tick / 24));
});

test('the approved pack pilot traps the Hellcat through QuickJS', {
  skip: !fs.existsSync(path.join(CORE_DIR, 'src/pilot/AddonPilotHost.js')),
}, async t => {
  const { createNodeAddonWorker } = await coreImport('tests/helpers/nodeAddonWorker.js');
  const { setBehaviorApprovalUrls } = await coreImport('src/addons/runtime/loadApprovedAddonBehavior.js');
  const worker = globalThis.Worker;
  globalThis.Worker = function AddonWorker() { return createNodeAddonWorker(); };
  setBehaviorApprovalUrls(['https://addons.example/pacific/behavior-approvals.json']);
  t.after(() => {
    setBehaviorApprovalUrls([]);
    globalThis.Worker = worker;
  });
  const approval = readJson('behavior-approvals.json');
  const { scenario } = pack();
  const source = fs.readFileSync(path.join(ROOT, 'src/carrierLandingPilot.js'), 'utf8');
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/behavior-approvals.json')) return Response.json(approval);
    if (url === scenario.scenario.pilotProgram.url) return new Response(source);
    assert.fail(`unexpected guest fetch: ${url}`);
  });

  const { record } = await seededFlight({ useAddonPilot: true });
  assert.equal(record.status, 'succeeded', `${record.reason}: ${record.detail ?? ''}`);
  assert.equal(record.reason, 'trapped');
  assert.equal(record.sourceHash, scenario.scenario.pilotProgram.sha256);
});
