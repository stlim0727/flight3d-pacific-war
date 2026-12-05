import { pathToFileURL } from 'node:url';
import { createCombat, loadPack, runPublishedScenario, scenarioByName } from './renderless-replay.mjs';

const DT = 1 / 120;
const BURST_TICKS = 29;
const VAL = 'd3a1-val';
const HELLCAT = 'f6f-hellcat';
const PURSUIT = 'pacific/scenario/f6f-vs-d3a-pursuit-1v1';

export async function runFixedGunnery() {
  const { pack, unregister } = await loadPack();
  try {
    const { AirToAirMissileSystem } = await createCombat();
    const { formations } = scenarioByName(pack, 'carrier-defense');
    const origin = pack.backdropRegion.origin;
    const results = [];
    for (const distanceM of [183, 305]) {
      for (const aspectDeg of [0, 30, 90]) {
        const combat = new AirToAirMissileSystem({ banditCount: 0 });
        const spawn = aircraftId => {
          const { pilotProgram, ...formation } = formations.find(group => group.aircraftId === aircraftId);
          return combat.spawnFormation({ ...formation, count: 1 }, { origin })[0];
        };
        const shooter = spawn(HELLCAT);
        const target = spawn(VAL);
        shooter.position.set(0, 900, 0);
        shooter.velocity.set(0, 0, 0);
        shooter.quaternion.identity();
        target.position.set(0, 900, -distanceM);
        target.velocity.set(0, 0, 0);
        const up = target.position.clone().set(0, 1, 0);
        target.quaternion.setFromAxisAngle(up, aspectDeg * Math.PI / 180);

        const world = { active: true, position: shooter.position, velocity: shooter.velocity, quaternion: shooter.quaternion };
        const gun = shooter.dogfightCannon;
        const initialRounds = gun.rounds;
        const sight = gun.aimPoint(world, target);
        const forward = shooter.position.clone().set(0, 0, -1);
        const direction = sight.point.clone().sub(shooter.position).normalize();
        shooter.quaternion.setFromUnitVectors(forward, direction);
        const events = [];
        let hits = 0;
        for (let tick = 0; tick < BURST_TICKS + 240; tick++) {
          gun.setTrigger(tick < BURST_TICKS);
          const impacts = gun.update(DT, world, [target], { includeFriendly: true });
          hits += impacts.filter(event => event.type === 'bulletHit').length;
          combat._applyGunHits(impacts, events, true);
        }
        const hitZones = {};
        for (const event of events) {
          if (event.source === 'gun' && event.hitZone && ['damage', 'kill'].includes(event.type)) {
            hitZones[event.hitZone] = (hitZones[event.hitZone] ?? 0) + 1;
          }
        }
        results.push({ distanceM, aspectDeg, rounds: initialRounds - gun.rounds, hits,
          hitZones, impactDamage: target.damage });
        combat.reset();
      }
    }
    return results;
  } finally {
    unregister();
  }
}

function measureSight(gun, world, target) {
  const sight = gun.sightSolution(world, target);
  if (!sight) return null;
  const bodyDirection = sight.point.clone().sub(world.position).applyQuaternion(world.quaternion.clone().invert());
  const toDegrees = rad => rad * 180 / Math.PI;
  return {
    distanceM: target.position.distanceTo(world.position),
    yawErrorDeg: toDegrees(Math.atan2(bodyDirection.x, -bodyDirection.z)),
    pitchErrorDeg: toDegrees(Math.atan2(bodyDirection.y, Math.hypot(bodyDirection.x, bodyDirection.z))),
  };
}

export async function runPursuitGunnery({ seconds = 180 } = {}) {
  let totalHits = 0;
  let rounds = 0;
  let firstHitSec = null;
  let firstBurst = null;
  const replay = await runPublishedScenario(PURSUIT, {
    seconds,
    onCombatReady(combat) {
      const shooter = combat.targets.find(target => target.aircraftId === HELLCAT);
      const val = combat.targets.find(target => target.aircraftId === VAL);
      const gun = shooter?.dogfightCannon;
      if (!gun || !val) throw new Error('Expected an armed Hellcat and one Val in the pursuit fixture');
      const update = gun.update.bind(gun);
      let firstBurstKey;
      gun.update = (dt, world, opponents, options) => {
        const before = gun.rounds;
        const events = update(dt, world, opponents, options);
        const fired = before - gun.rounds;
        rounds += fired;
        const hits = events.filter(event => event.type === 'bulletHit' && event.target === val);
        totalHits += hits.length;
        if (hits.length) firstHitSec ??= combat.elapsed;
        const burst = options?.burst;
        if (fired > 0 && burst && !firstBurst) {
          firstBurstKey = burst;
          firstBurst = { timeSec: combat.elapsed, rounds: 0, hits: 0, sight: measureSight(gun, world, val) };
        }
        if (firstBurst) {
          if (burst === firstBurstKey) firstBurst.rounds += fired;
          firstBurst.hits += hits.filter(hit => hit.burst === firstBurstKey).length;
        }
        return events;
      };
    },
  });
  return { seconds, seed: replay.seed, rounds,
    hits: totalHits, firstHitSec, firstBurst, aliveByFaction: replay.aliveByFaction };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixed = await runFixedGunnery();
  const pursuit = await runPursuitGunnery();
  console.log(JSON.stringify({ fixed, pursuit }, null, 2));
}
