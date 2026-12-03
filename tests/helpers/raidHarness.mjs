// Shared headless harness for the Enterprise raid: the regression test and
// scripts/raid-baseline.mjs fly the same published scenarios through it.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRaidMetrics, SAMPLE_SEC } from './raidMetrics.mjs';

export const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? '../flight3d');
export const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)));
export const CORE_VERSION = '1.4.0';

const root = new URL('../../', import.meta.url);
export const catalog = JSON.parse(await readFile(new URL('catalog.json', root)));
export const catalogUrl = 'https://pack.example/catalog.json';
export const fetchImpl = async url => {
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

export async function loadRaidPack() {
  const [{ resolveExclusivePackCatalog }, { createAddonScenarioDriver }, { AirToAirMissileSystem },
    { AddonVesselLayer }, { FLOW }, { registerAddonAircraft, unregisterAddonAircraft, resolveAircraftConfig },
    { trafficShape }] = await Promise.all([
    fromCore('src/addons/addonCatalogBrowser.js'), fromCore('src/addons/addonScenarioDriver.js'),
    fromCore('src/weapons/AirToAirMissileSystem.js'), fromCore('src/environment/AddonVessels.js'),
    fromCore('src/ui/GameFlowController.js'), fromCore('src/config/aircraftConfigs.js'),
    fromCore('src/physics/squadronTraffic.js'),
  ]);
  const pack = await resolveExclusivePackCatalog(catalog, { catalogUrl, fetchImpl, coreVersion: CORE_VERSION });
  registerAddonAircraft(pack.aircrafts);
  return {
    pack,
    core: { createAddonScenarioDriver, AirToAirMissileSystem, AddonVesselLayer, FLOW,
      trafficRadius: target => trafficShape(resolveAircraftConfig(target.aircraftId)).boundingRadius },
    dispose: () => pack.aircrafts.forEach(a => unregisterAddonAircraft(a.id)),
  };
}

/**
 * Fly one published raid start in spectator mode until the runner finishes or
 * `durationSec` passes. `onStart` and `onFinish` receive the live context for
 * assertions; the driver is stopped afterwards.
 */
export function flyRaid({ pack, core }, scenario, { fps, seed, durationSec = 90, onStart, onFinish } = {}) {
  const combat = new core.AirToAirMissileSystem();
  const sim = {
    missileCombat: combat, addonVessels: new core.AddonVesselLayer(), pinnedAddonPack: pack.addonPack,
    world: { origin: pack.backdropRegion.origin }, gameFlow: { state: core.FLOW.FLIGHT }, aircraft: { group: {} },
    cameraSystem: { setMode() {} }, inputCoordinator: { updateInputBlocked() {} },
    // The QuickJS integration covers presentation separately.
    rankedMode: true,
  };
  const driver = core.createAddonScenarioDriver(sim);
  driver.start(null, { ...scenario, objectives: [{ ...scenario.objectives[0], seed }] });
  const raid = combat.raid;
  const world = { spectator: true, active: false, formationsActive: true,
    raidVessel: sim.addonVessels.vessels[0], terrainHeight: () => 0 };
  const context = { combat, sim, driver, raid, world, spectator: sim.squadronSpectator };
  onStart?.(context);

  const metrics = createRaidMetrics({ radiusOf: core.trafficRadius });
  const sampleFrames = Math.round(SAMPLE_SEC * fps);
  let contacts = 0, frame = 0;
  for (; frame < durationSec * fps && sim.addonScenarioRunner.active; frame++) {
    const events = combat.update(1 / fps, world);
    contacts += events.filter(e => e.type === 'aircraftContact').length;
    metrics.events(events, combat.targets, (frame + 1) / fps);
    metrics.frame(combat.targets);
    driver.update(1 / fps);
    sim.addonVessels.update(1 / fps);
    if ((frame + 1) % sampleFrames === 0) metrics.sample(combat.targets, (frame + 1) / fps);
  }
  try {
    onFinish?.(context);
  } finally {
    driver.stop();
  }
  return { status: raid.status, hull: raid.integrity, contacts, log: raid.log,
    durationSec: frame / fps, metrics: metrics.summary() };
}
