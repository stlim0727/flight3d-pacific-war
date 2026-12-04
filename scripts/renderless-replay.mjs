import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const coreDir = process.env.FLIGHT3D_CORE_DIR ?? '/home/stlim/flight3d-worktrees/modeled-carrier-aa';
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)).href).catch(error => {
  if (error?.code === 'ERR_MODULE_NOT_FOUND' && relative === 'src/weapons/AntiAirDefense.js') return null;
  throw error;
});

export async function loadPack({ coreVersion = '1.8.0', disarm = [] } = {}) {
  const [
    { resolveExclusivePackCatalog },
    aircraftConfig,
  ] = await Promise.all([
    fromCore('src/addons/addonCatalogBrowser.js'),
    fromCore('src/config/aircraftConfigs.js'),
  ]);
  const cache = new Map();
  const catalog = JSON.parse(await readFile(path.join(root, 'catalog.json'), 'utf8'));
  const pack = await resolveExclusivePackCatalog(catalog, {
    catalogUrl: 'https://pack.example/catalog.json',
    fetchImpl: async url => {
      const { pathname } = new URL(url);
      if (!cache.has(pathname)) {
        try { cache.set(pathname, new Response(await readFile(path.join(root, pathname.slice(1))))); }
        catch { cache.set(pathname, new Response(null, { status: 404 })); }
      }
      return cache.get(pathname).clone();
    },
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
    configureAntiAir: combat => {},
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
    bomberMode: target.bomber?.mode ?? null,
    releasedAt: target.bomber?.releasedAt ?? null,
  }));
  const counts = events.reduce((acc, event) => ((acc[event.type] = (acc[event.type] ?? 0) + 1), acc), {});
  const traces = diagnostics(combat);
  return {
    seconds,
    seed,
    counts,
    roundsFired: traces.reduce((sum, trace) => sum + trace.roundsFired, 0),
    diagnosticHits: traces.reduce((sum, trace) => sum + trace.hits, 0),
    aliveByFaction: targets.filter(target => target.alive).reduce((acc, target) =>
      ((acc[target.faction] = (acc[target.faction] ?? 0) + 1), acc), {}),
    damaged: targets.filter(target => target.damage > 0),
    crashed: targets.filter(target => !target.alive),
    traces,
    events,
  };
}

export function compactReport(result) {
  return {
    seconds: result.seconds,
    counts: result.counts,
    roundsFired: result.roundsFired,
    diagnosticHits: result.diagnosticHits,
    aliveByFaction: result.aliveByFaction,
    damagedCount: result.damaged.length,
    crashed: result.crashed.map(target => ({
      callsign: target.callsign, faction: target.faction, aircraftId: target.aircraftId,
    })),
    shooters: result.traces.filter(trace => trace.roundsFired > 0).map(trace => ({
      callsign: trace.callsign, roundsFired: trace.roundsFired, hits: trace.hits,
    })),
  };
}

export async function runPreset(name, options = {}) {
  const { pack, unregister } = await loadPack({ disarm: options.disarm ?? [] });
  try {
    const { AirToAirMissileSystem, AddonVesselLayer } = await createCombat();
    const fromCore = relative => import(pathToFileURL(path.join(process.env.FLIGHT3D_CORE_DIR ?? '/home/stlim/flight3d-worktrees/modeled-carrier-aa', relative)).href);
    const combat = new AirToAirMissileSystem({ banditCount: 0 });
    let vesselLayer = null;
    let programMap = null;
    let world = makeWorld();
    const preparePrograms = async scenario => {
      if (!scenario?.formations?.some(formation => formation.pilotProgram)) return null;
      const { prepareFormationPilotPrograms } = await fromCore('src/addons/runtime/formationPilotProgram.js');
      return prepareFormationPilotPrograms(scenario.formations, null, { fetchImpl: async url => {
        const parsed = new URL(url);
        const pathname = parsed.hostname === 'raw.githubusercontent.com'
          ? parsed.pathname.split('/').slice(4).join('/') : parsed.pathname.slice(1);
        return new Response(await readFile(path.join(root, pathname)));
      } });
    };
    if (name === 'carrier-defense') {
      const scenario = scenarioByName(pack, 'carrier-defense');
      vesselLayer = spawnScenarioVessels(pack, scenario, AddonVesselLayer);
      world = makeWorld(vesselLayer.vessels);
      programMap = await preparePrograms(scenario);
      combat.formationPilotPrograms = programMap;
      for (const formation of scenario.formations) {
        combat.spawnFormation(formation, { origin: pack.backdropRegion.origin });
      }
    } else if (name === 'f6f-vs-d3a') {
      const scenario = scenarioByName(pack, 'carrier-defense');
      const hellcats = scenario.formations.find(item => item.id === 'enterprise-scramble');
      const vals = scenario.formations.find(item => item.id === 'ijn-d3a-strike');
      programMap = await preparePrograms(scenario);
      if (programMap) combat.formationPilotPrograms = programMap;
      const start = {
        ...hellcats.start,
        longitude: options.longitude ?? -177.375,
        latitude: options.latitude ?? 28.19,
        altitudeM: options.altitudeM ?? 900,
      };
      combat.spawnFormation({
        ...hellcats,
        ...(options.blueProfile ? { pilotProfile: options.blueProfile } : {}),
        start: { ...start, headingDeg: options.blueHeading ?? 90, speedKnots: options.blueSpeed ?? 165 },
      }, { origin: pack.backdropRegion.origin });
      combat.spawnFormation({
        ...vals,
        strikeTarget: null,
        start: { ...start, headingDeg: options.redHeading ?? 270, speedKnots: options.redSpeed ?? 145 },
      }, { origin: pack.backdropRegion.origin });
    } else {
      throw new Error(`unknown preset: ${name}`);
    }
    return runReplay({ combat, world, vessels: vesselLayer, vesselPrograms: programMap, ...options });
  } finally {
    unregister();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [preset = 'carrier-defense', ...args] = process.argv.slice(2);
  const options = Object.fromEntries(args.map(arg => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
      ['seconds', 'altitudeM', 'latitude', 'longitude', 'blueHeading', 'redHeading', 'blueSpeed', 'redSpeed', 'seed'].includes(key) ? Number(value) : value];
  }));
  if (options.blueProfileFile) {
    const { readFile } = await import('node:fs/promises');
    options.blueProfile = JSON.parse(await readFile(options.blueProfileFile, 'utf8'));
  }
  const result = await runPreset(preset, { ...options, disarm: options.disarm?.split(',') });
  console.log(JSON.stringify(options.full ? result : compactReport(result), null, 2));
}
