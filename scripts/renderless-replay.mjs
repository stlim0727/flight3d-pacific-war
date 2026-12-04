import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? path.join(root, '../flight3d'));
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)).href);
const catalogUrl = 'https://pack.example/catalog.json';
const rawPackPrefix = '/stlim0727/flight3d-pacific-war/';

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

export async function loadPack({ coreVersion = '1.8.0', disarm = [] } = {}) {
  const [
    { resolveExclusivePackCatalog },
    aircraftConfig,
  ] = await Promise.all([
    fromCore('src/addons/addonCatalogBrowser.js'),
    fromCore('src/config/aircraftConfigs.js'),
  ]);
  const catalog = JSON.parse(await readFile(path.join(root, 'catalog.json'), 'utf8'));
  const pack = await resolveExclusivePackCatalog(catalog, {
    catalogUrl,
    fetchImpl: fetchPackFile,
    coreVersion,
  });
  const descriptors = pack.aircrafts.map(aircraft => disarm.includes(aircraft.id)
    ? { ...aircraft, config: { ...aircraft.config, weapons: { ...aircraft.config.weapons, guns: [] } } }
    : aircraft);
  aircraftConfig.registerAddonAircraft(descriptors);
  return { pack, unregister: () => descriptors.forEach(aircraft => aircraftConfig.unregisterAddonAircraft(aircraft.id)) };
}

export async function createCombat() {
  const [{ AirToAirMissileSystem }, { AddonVesselLayer }] = await Promise.all([
    fromCore('src/weapons/AirToAirMissileSystem.js'),
    fromCore('src/environment/AddonVessels.js'),
  ]);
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

export function spawnScenarioVessels(pack, scenario, AddonVesselLayer) {
  const vessels = new AddonVesselLayer();
  for (const placement of scenario.vessels ?? []) {
    const descriptor = pack.addonPack.vessels.find(item => item.id === placement.vesselId || item.packId === placement.vesselId);
    vessels.spawnVessel(placement, descriptor, { origin: pack.backdropRegion.origin });
  }
  return vessels;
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

export function runReplay({ combat, world, vessels = [], vesselPrograms = null, seconds = 180, dt = 1 / 120, seed = 72 }) {
  const vesselLayer = vessels ?? [];
  const vesselArray = vesselLayer.vessels ?? vesselLayer;
  if (vesselPrograms) combat.formationPilotPrograms = vesselPrograms;
  combat.pilotSeed = seed;
  combat.world = world;
  combat.vessels = world.vessels;
  combat.raidVessel = world.raidVessel;
  combat.setAntiAirVessels?.(vesselArray);
  const initialRounds = new Map(combat.targets.map(target => [target, target.dogfightCannon?.rounds ?? 0]));
  const events = [];
  for (let tick = 0; tick < Math.round(seconds / dt); tick++) {
    vesselLayer.update?.(dt);
    for (const event of combat.update(dt, world)) events.push(serializeEvent(event, tick * dt));
  }
  const targets = combat.targets.map(target => ({
    callsign: target.callsign,
    faction: target.faction,
    aircraftId: target.aircraftId,
    alive: target.alive,
    damage: Number((target.damage ?? 0).toFixed(4)),
    damageState: target.damageState,
    roundsRemaining: target.dogfightCannon?.rounds ?? null,
    roundsFired: initialRounds.get(target) - (target.dogfightCannon?.rounds ?? 0),
    bomberMode: target.bomber?.mode ?? null,
    releasedAt: target.bomber?.releasedAt ?? null,
  }));
  const counts = events.reduce((acc, event) => ((acc[event.type] = (acc[event.type] ?? 0) + 1), acc), {});
  const traces = diagnostics(combat);
  return {
    seconds,
    seed,
    counts,
    roundsFired: targets.reduce((sum, target) => sum + target.roundsFired, 0),
    gunDamageEvents: events.filter(event => event.source === 'gun' && event.type === 'damage').length,
    gunKills: events.filter(event => event.source === 'gun' && event.type === 'kill').length,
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
    aliveByFaction: result.aliveByFaction,
    damagedCount: result.damaged.length,
    crashed: result.crashed.map(target => ({
      callsign: target.callsign, faction: target.faction, aircraftId: target.aircraftId,
    })),
    shooters: result.shooters,
    ...(result.huntObjective && { huntObjective: result.huntObjective }),
  };
}

const PURSUIT_PRESET = 'f6f-vs-d3a-pursuit';

function spawnPursuitDemo(combat, pack, scenario, options) {
  const latitudeShift = (options.latitude ?? scenario.start.latitude) - scenario.start.latitude;
  const longitudeShift = (options.longitude ?? scenario.start.longitude) - scenario.start.longitude;
  for (const formation of scenario.formations) {
    const friendly = formation.faction === 'friendly';
    const { start } = formation;
    const profile = (friendly && options.blueProfile) || formation.pilotProfile;
    const pursuitSpeedOffsetMps = options.pursuitSpeedOffsetMps ?? profile.guidance?.pursuitSpeedOffsetMps;
    combat.spawnFormation({
      ...formation,
      pilotProfile: friendly ? { ...profile, guidance: { ...profile.guidance, pursuitSpeedOffsetMps } } : profile,
      start: {
        ...start,
        latitude: start.latitude + latitudeShift,
        longitude: !friendly && options.redLongitudeOffset !== undefined
          ? scenario.start.longitude + longitudeShift + options.redLongitudeOffset
          : start.longitude + longitudeShift,
        altitudeM: options.altitudeM ?? start.altitudeM,
        headingDeg: (friendly ? options.blueHeading : options.redHeading) ?? start.headingDeg,
        speedKnots: (friendly ? options.blueSpeed : options.redSpeed) ?? start.speedKnots,
      },
    }, { origin: pack.backdropRegion.origin });
  }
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
  combat.spawnFormation({
    ...hellcats, pilotProfile: options.blueProfile ?? hellcats.pilotProfile, start,
  }, { origin });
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

export async function runPreset(name, options = {}) {
  const pursuit = name === PURSUIT_PRESET;
  const hunt = name === 'f6f-vs-d3a' || pursuit;
  const disarm = pursuit ? [...(options.disarm ?? []), 'd3a1-val'] : options.disarm;
  const { pack, unregister } = await loadPack({ disarm });
  try {
    const { AirToAirMissileSystem, AddonVesselLayer } = await createCombat();
    const combat = new AirToAirMissileSystem({ banditCount: 0 });
    const demo = pursuit ? scenarioByName(pack, PURSUIT_PRESET) : null;
    const seed = options.seed ?? demo?.objectives[0].seed ?? 72;
    combat.pilotSeed = seed;
    let vesselLayer = null;
    let programMap = null;
    let world = makeWorld();
    if (name === 'carrier-defense') {
      const scenario = scenarioByName(pack, 'carrier-defense');
      vesselLayer = spawnScenarioVessels(pack, scenario, AddonVesselLayer);
      world = makeWorld(vesselLayer.vessels);
      const { prepareFormationPilotPrograms } = await fromCore('src/addons/runtime/formationPilotProgram.js');
      programMap = await prepareFormationPilotPrograms(scenario.formations, null, { fetchImpl: fetchPackFile });
      combat.formationPilotPrograms = programMap;
      for (const formation of scenario.formations) {
        combat.spawnFormation(formation, { origin: pack.backdropRegion.origin });
      }
    } else if (demo) {
      spawnPursuitDemo(combat, pack, demo, options);
    } else if (hunt) {
      spawnHeadOnHunt(combat, pack, options);
    } else {
      throw new Error(`unknown preset: ${name}`);
    }
    const result = runReplay({
      combat, world, vessels: vesselLayer, vesselPrograms: programMap, ...options,
      seed,
      seconds: options.seconds ?? demo?.objectives[0].durationSec ?? 180,
    });
    if (hunt) {
      result.huntObjective = scoreHunt(result.events, combat.targets.filter(target => target.aircraftId === 'd3a1-val'));
    }
    return result;
  } finally {
    unregister();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [preset = 'carrier-defense', ...args] = process.argv.slice(2);
  const numberOptions = new Set([
    'seconds', 'altitudeM', 'latitude', 'longitude', 'blueHeading', 'redHeading',
    'redLongitudeOffset', 'pursuitSpeedOffsetMps', 'blueSpeed', 'redSpeed', 'seed',
  ]);
  const options = Object.fromEntries(args.map(arg => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
      numberOptions.has(key) ? Number(value) : value];
  }));
  if (options.blueProfileFile) {
    const { readFile } = await import('node:fs/promises');
    options.blueProfile = JSON.parse(await readFile(options.blueProfileFile, 'utf8'));
  }
  const result = await runPreset(preset, { ...options, disarm: options.disarm?.split(',') });
  console.log(JSON.stringify(options.full ? result : compactReport(result), null, 2));
}
