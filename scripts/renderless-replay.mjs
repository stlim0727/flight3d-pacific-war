import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
export const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? path.join(root, '../flight3d'));
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)).href);
const catalogUrl = 'https://pack.example/catalog.json';
const rawPackPrefix = '/stlim0727/flight3d-pacific-war/';
const DEMO_ALIASES = new Map([
  ['pursuit-8v8', 'pacific/scenario/f6f-vs-d3a-pursuit'],
  ['pursuit-1v1', 'pacific/scenario/f6f-vs-d3a-pursuit-1v1'],
]);

async function fetchPackFile(url) {
  const { origin, pathname } = new URL(url);
  let relative;
  if (origin === new URL(catalogUrl).origin) relative = pathname.slice(1);
  if (origin === 'https://raw.githubusercontent.com' && pathname.startsWith(rawPackPrefix)) {
    relative = pathname.slice(rawPackPrefix.length).split('/').slice(1).join('/');
  }
  if (!relative) return new Response(null, { status: 404 });
  try {
    return new Response(await readFile(path.join(root, relative)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return new Response(null, { status: 404 });
  }
}

export async function loadPack({ coreVersion, disarm = [] } = {}) {
  const [
    { ADDON_API_VERSION, resolveExclusivePackCatalog },
    aircraftConfig,
  ] = await Promise.all([
    fromCore('src/public/addon-contract.js'),
    fromCore('src/public/headless-addon.js'),
  ]);
  const catalog = JSON.parse(await readFile(path.join(root, 'catalog.json'), 'utf8'));
  const pack = await resolveExclusivePackCatalog(catalog, {
    catalogUrl,
    fetchImpl: fetchPackFile,
    coreVersion: coreVersion ?? ADDON_API_VERSION,
  });
  const descriptors = pack.aircrafts.map(aircraft => disarm.includes(aircraft.id)
    ? { ...aircraft, config: { ...aircraft.config, weapons: { ...aircraft.config.weapons, guns: [] } } }
    : aircraft);
  aircraftConfig.registerAddonAircraft(descriptors);
  return { pack, unregister: () => descriptors.forEach(aircraft => aircraftConfig.unregisterAddonAircraft(aircraft.id)) };
}

export async function createCombat() {
  const { AirToAirMissileSystem, AddonVesselLayer } = await fromCore('src/public/headless-addon.js');
  return {
    AirToAirMissileSystem,
    AddonVesselLayer,
  };
}

export function scenarioByName(pack, id) {
  const scenario = pack.scenarios.find(item => item.id === id);
  if (!scenario) throw new Error(`unknown scenario: ${id}`);
  return scenario;
}

export function makeWorld(vessels = []) {
  return {
    spectator: true,
    active: false,
    formationsActive: true,
    raidVessel: vessels[0] ?? null,
    vessels,
    terrainHeight: () => 0,
    playerFaction: 'friendly',
    playerDamage: 0,
    onGround: false,
  };
}

function serializeEvent(event, timeSec) {
  return {
    timeSec: Number(timeSec.toFixed(2)),
    type: event.type ?? 'unknown',
    source: event.source?.callsign ?? event.source ?? null,
    target: event.target?.callsign ?? event.target ?? null,
    amount: event.amount ?? event.normalizedDamage ?? null,
    sourceDamageType: event.source === 'antiAir' ? 'antiAir' : null,
    ...(event.ignitionSource !== undefined && { ignitionSource: event.ignitionSource }),
    hitZone: event.hitZone ?? null,
    rounds: event.rounds ?? null,
    position: event.position ? [event.position.x, event.position.y, event.position.z].map(Math.round) : null,
  };
}

function diagnostics(combat) {
  return [...combat.dogfightDiagnostics.values()].map(trace => {
    const decisions = trace.decisions;
    return {
      callsign: trace.callsign,
      faction: trace.faction,
      aircraftId: trace.aircraftId,
      decisions: decisions.length,
      roundsFired: decisions.reduce((sum, decision) => sum + (decision.roundsFired || 0), 0),
      hits: decisions.reduce((sum, decision) => sum + (decision.hits || 0), 0),
      pipperMissM: decisions.filter(decision => Number.isFinite(decision.pipperMissM))
        .reduce((sum, decision) => sum + decision.pipperMissM, 0)
        / Math.max(1, decisions.filter(decision => Number.isFinite(decision.pipperMissM)).length),
      fireDecisions: [...new Set(decisions.map(decision => decision.fireDecision).filter(Boolean))],
      modes: [...new Set(decisions.map(decision => decision.mode).filter(Boolean))],
      aimRangesM: decisions.map(decision => decision.aimRangeM).filter(Number.isFinite),
      aimErrorsDeg: decisions.map(decision => decision.aimErrorDeg).filter(Number.isFinite),
      transitions: trace.transitions.map(transition => ({ ...transition })),
    };
  });
}

export function runReplay({ combat, world, vessels = [], seconds = 180, dt = 1 / 120, seed = 72, stepScenario, onFrame }) {
  const vesselLayer = vessels ?? [];
  const vesselArray = vesselLayer.vessels ?? vesselLayer;
  combat.pilotSeed = seed;
  combat.world = world;
  combat.vessels = world.vessels;
  combat.raidVessel = world.raidVessel;
  combat.setAntiAirVessels?.(vesselArray);
  const initialRounds = new Map(combat.targets.map(target => [target, target.dogfightCannon?.rounds ?? 0]));
  const events = [];
  const targetsWithKillEvents = new Set();
  for (let tick = 0; tick < Math.round(seconds / dt); tick++) {
    vesselLayer.update?.(dt);
    const frameEvents = combat.update(dt, world);
    for (const event of frameEvents) {
      if (event.type === 'kill') targetsWithKillEvents.add(event.target);
      events.push(serializeEvent(event, tick * dt));
    }
    stepScenario?.(dt);
    onFrame?.(combat, frameEvents, tick + 1);
  }
  const targets = combat.targets.map(target => ({
    callsign: target.callsign,
    faction: target.faction,
    aircraftId: target.aircraftId,
    alive: target.alive,
    damage: Number((target.damage ?? 0).toFixed(4)),
    damageState: target.damageState,
    roundsRemaining: target.dogfightCannon?.rounds ?? null,
    roundsFired: (initialRounds.get(target) ?? target.dogfightCannon?.capacity ?? 0)
      - (target.dogfightCannon?.rounds ?? 0),
    bomberMode: target.bomber?.mode ?? null,
    releasedAt: target.bomber?.releasedAt ?? null,
  }));
  const counts = {};
  const killsBySource = {};
  const fuelFireKillsByIgnitionSource = {};
  for (const event of events) {
    counts[event.type] = (counts[event.type] ?? 0) + 1;
    if (event.type === 'kill') {
      const source = event.source ?? 'unknown';
      killsBySource[source] = (killsBySource[source] ?? 0) + 1;
      if (source === 'fuelFire') {
        const ignition = event.ignitionSource ?? 'unknown';
        fuelFireKillsByIgnitionSource[ignition] = (fuelFireKillsByIgnitionSource[ignition] ?? 0) + 1;
      }
    }
  }
  const traces = diagnostics(combat);
  return {
    seconds,
    seed,
    counts,
    roundsFired: targets.reduce((sum, target) => sum + target.roundsFired, 0),
    gunDamageEvents: events.filter(event => event.source === 'gun' && event.type === 'damage').length,
    gunKills: killsBySource.gun ?? 0,
    killsBySource,
    fuelFireKillsByIgnitionSource,
    lossesWithoutKillEvent: combat.targets.filter(target => !target.alive && !targetsWithKillEvents.has(target)).length,
    shooters: targets.filter(target => target.roundsFired > 0).map(({ callsign, roundsFired }) => ({ callsign, roundsFired })),
    diagnosticHits: traces.reduce((sum, trace) => sum + trace.hits, 0),
    aliveByFaction: targets.filter(target => target.alive).reduce((acc, target) =>
      ((acc[target.faction] = (acc[target.faction] ?? 0) + 1), acc), {}),
    damaged: targets.filter(target => target.damage > 0),
    crashed: targets.filter(target => !target.alive),
    traces,
    events,
  };
}

// Flight3d withdraws combatants at 80% damage. Score each bomber once.
const HUNT_DAMAGE_THRESHOLD = 0.8;
const HUNT_TARGET_COUNT = 4;

function scoreHunt(events, bombers) {
  const damageByBomber = new Map(bombers.map(target => [target.callsign, 0]));
  const disabled = [];
  for (const event of events) {
    if (event.source !== 'gun' || !damageByBomber.has(event.target)) continue;
    if (event.type !== 'damage' && event.type !== 'kill') continue;
    const previous = damageByBomber.get(event.target);
    if (previous >= HUNT_DAMAGE_THRESHOLD) continue;
    const damage = event.type === 'kill' ? 1 : previous + event.amount;
    damageByBomber.set(event.target, damage);
    if (damage >= HUNT_DAMAGE_THRESHOLD) {
      disabled.push({ callsign: event.target, timeSec: event.timeSec });
    }
  }
  return {
    targetCount: HUNT_TARGET_COUNT,
    damageThreshold: HUNT_DAMAGE_THRESHOLD,
    timeToGoalSec: disabled[HUNT_TARGET_COUNT - 1]?.timeSec ?? null,
    disabled,
  };
}

export function compactReport(result) {
  const gunDamage = result.counts.gunHits
    ?? (result.events ?? []).filter(event => event.type === 'damage' && event.source === 'gun').length;
  return {
    seconds: result.seconds,
    counts: result.counts,
    roundsFired: result.roundsFired,
    diagnosticHits: result.diagnosticHits,
    gunDamage,
    gunDamageEvents: result.gunDamageEvents,
    gunKills: result.gunKills,
    killsBySource: result.killsBySource,
    fuelFireKillsByIgnitionSource: result.fuelFireKillsByIgnitionSource,
    lossesWithoutKillEvent: result.lossesWithoutKillEvent,
    aliveByFaction: result.aliveByFaction,
    damagedCount: result.damaged.length,
    crashed: result.crashed.map(target => ({
      callsign: target.callsign, faction: target.faction, aircraftId: target.aircraftId,
    })),
    shooters: result.shooters,
    ...(result.huntObjective && { huntObjective: result.huntObjective }),
    ...(result.setup && {
      scenarioId: result.setup.scenarioId,
      seed: result.seed,
      objectives: result.objectives,
      formationCounts: result.formationCounts,
      scenarioEvents: result.scenarioEvents,
      spectatorFinished: result.spectatorFinished,
    }),
  };
}

function spawnHeadOnHunt(combat, pack, options) {
  const { formations } = scenarioByName(pack, 'carrier-defense');
  const hellcats = formations.find(item => item.id === 'enterprise-scramble');
  // Use the built-in bomber for this encounter without a vessel strike.
  const { pilotProgram, ...vals } = formations.find(item => item.id === 'ijn-d3a-strike');
  const origin = pack.backdropRegion.origin;
  const start = {
    ...hellcats.start,
    longitude: options.longitude ?? -177.375,
    latitude: options.latitude ?? 28.19,
    altitudeM: options.altitudeM ?? 900,
    headingDeg: options.blueHeading ?? 90,
    speedKnots: options.blueSpeed ?? 165,
  };
  // The synthetic hunt has its own baseline and does not inherit the carrier firing gate.
  const pilotProfile = options.blueProfile ?? {
    ...hellcats.pilotProfile, gunnery: { ...hellcats.pilotProfile?.gunnery, ballisticFireGate: false },
  };
  combat.spawnFormation({ ...hellcats, pilotProfile, start }, { origin });
  combat.spawnFormation({
    ...vals,
    strikeTarget: null,
    start: {
      ...start,
      longitude: start.longitude + (options.redLongitudeOffset ?? 0.012),
      headingDeg: options.redHeading ?? 270,
      speedKnots: options.redSpeed ?? 145,
    },
  }, { origin });
}

export async function runPublishedScenario(id, { seconds, dt, hellcatGuidance, onCombatReady, onFrame, measurementSeed } = {}) {
  if (seconds !== undefined && (!Number.isFinite(seconds) || seconds < 0)) {
    throw new Error('replay duration must be a finite, nonnegative number');
  }
  if (dt !== undefined && (!Number.isFinite(dt) || dt <= 0)) {
    throw new Error('replay step size must be a finite, positive number');
  }
  const { pack, unregister } = await loadPack();
  let combat;
  try {
    const [
      { AirToAirMissileSystem, AddonVesselLayer },
      { AddonScenarioRunner, installScenarioEncounter, scenarioSeed, scenarioCombatObservation, scenarioEncounterSnapshot, spectatorCombatState },
      { publishedScenarioById },
      { prepareFormationPilotPrograms },
    ] = await Promise.all([
      createCombat(),
      fromCore('src/public/headless-addon.js'),
      fromCore('src/public/addon-contract.js'),
      fromCore('src/public/addon-runtime.js'),
    ]);
    let scenario = publishedScenarioById(pack, id);
    if (!scenario) throw new Error(`unknown published scenario: ${id}`);
    if (measurementSeed !== undefined) {
      if (!Number.isSafeInteger(measurementSeed)) throw new Error('Invalid measurement seed');
      scenario = { ...scenario, objectives: scenario.objectives.map((objective, index) =>
        index === 0 || Number.isSafeInteger(objective.seed) ? { ...objective, seed: measurementSeed } : objective) };
    }
    const { formations, start, objectives, events, vessels, spectator } = scenario;
    const seed = scenarioSeed(scenario);
    const origin = pack.backdropRegion?.origin ?? (start.frame === 'wgs84' ? start : null);
    const programs = await prepareFormationPilotPrograms(formations, null, {
      fetchImpl: fetchPackFile, approvalUrls: [new URL('behavior-approvals.json', catalogUrl).href],
    });
    combat = new AirToAirMissileSystem({ banditCount: 0, hellcatGuidance });
    if (hellcatGuidance && combat.hellcatGuidance !== hellcatGuidance) {
      throw new Error('FLIGHT3D_CORE_DIR must point to a contest-enabled Flight3d checkout');
    }
    const vesselLayer = new AddonVesselLayer();
    installScenarioEncounter(scenario, {
      combat, vessels: vesselLayer, vesselDescriptors: pack.addonPack.vessels, programs, origin,
    });
    onCombatReady?.(combat);
    const runner = new AddonScenarioRunner();
    runner.start(scenario);
    const world = {
      ...makeWorld(vesselLayer.vessels),
      spectator,
      formationsActive: formations.length > 0,
      formationPilotVessels: vesselLayer.vessels,
      raidVessel: vesselLayer.vessels.find(vessel => vessel.id === combat.raid?.rules.vesselId),
    };
    const duration = objectives.find(objective => objective.type === 'survive')?.durationSec;
    const result = runReplay({
      combat, world, vessels: vesselLayer, dt, seed, onFrame,
      seconds: seconds ?? (Number.isFinite(duration) && duration < Number.MAX_SAFE_INTEGER ? duration : 180),
      stepScenario(step) {
        runner.update(step, { raid: combat.raid, combat: scenarioCombatObservation(combat) });
        if (spectator && !world.spectatorFinished) world.spectatorFinished = spectatorCombatState(combat).finished;
        world.formationsActive = runner.active && formations.length > 0;
      },
    });
    return {
      ...result,
      ...scenarioEncounterSnapshot(runner, combat),
      setup: { scenarioId: scenario.packId, start, formations, vessels, objectives, events, spectator, seed },
      spectatorFinished: Boolean(world.spectatorFinished),
    };
  } finally {
    combat?.reset();
    unregister();
  }
}

export async function runPreset(name, options = {}) {
  const resolved = DEMO_ALIASES.get(name) ?? name;
  if (resolved !== 'f6f-vs-d3a') {
    const tuning = Object.keys(options).filter(key => options[key] !== undefined && !['seconds', 'dt'].includes(key));
    if (tuning.length) throw new Error(`published scenarios accept only replay duration and step size (received ${tuning.join(', ')})`);
    return runPublishedScenario(resolved, options);
  }
  const { pack, unregister } = await loadPack({ disarm: options.disarm });
  try {
    const { AirToAirMissileSystem } = await createCombat();
    const combat = new AirToAirMissileSystem({ banditCount: 0 });
    combat.pilotSeed = options.seed ?? 72;
    spawnHeadOnHunt(combat, pack, options);
    const result = runReplay({ combat, world: makeWorld(), ...options });
    result.huntObjective = scoreHunt(result.events, combat.targets.filter(target => target.aircraftId === 'd3a1-val'));
    return result;
  } finally {
    unregister();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [preset = 'pursuit-8v8', ...args] = process.argv.slice(2);
  const numberOptions = new Set([
    'seconds', 'altitudeM', 'latitude', 'longitude', 'blueHeading', 'redHeading',
    'redLongitudeOffset', 'blueSpeed', 'redSpeed', 'seed', 'dt',
  ]);
  const options = Object.fromEntries(args.map(arg => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    const option = key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    return [option, numberOptions.has(option) ? Number(value) : value ?? true];
  }));
  if (options.blueProfileFile) {
    options.blueProfile = JSON.parse(await readFile(options.blueProfileFile, 'utf8'));
  }
  const { full, disarm, ...replayOptions } = options;
  const result = await runPreset(preset, { ...replayOptions, disarm: disarm?.split(',') });
  console.log(JSON.stringify(full ? result : compactReport(result), null, 2));
}
