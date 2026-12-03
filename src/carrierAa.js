// Carrier placement IDs and deck-edge mounts in vessel-local metres.
const mounts = {
  'tf16-carrier': { x: -14, y: 16.5, z: -45, hostile: false },
  'tf16-carrier-recovery': { x: -14, y: 16.5, z: -45, hostile: false },
  'kidobutai-akagi': { x: 13, y: 18.5, z: -45, hostile: true },
};

const rangeM = 3000;
const burstIntervalSec = 0.6;
const validPosition = point => point && [point.x, point.y, point.z].every(Number.isFinite);

export function create() {
  return {};
}

export function step(guns, _tick, { clock, vessels, aircraft, player }) {
  const entities = [];
  const fx = [];
  for (const vessel of vessels) {
    const mount = mounts[vessel.id];
    if (!mount || !validPosition(vessel) || !Number.isFinite(vessel.headingDeg)) continue;

    const heading = vessel.headingDeg * Math.PI / 180;
    const x = vessel.x + mount.x * Math.cos(heading) - mount.z * Math.sin(heading);
    const y = vessel.y + mount.y;
    const z = vessel.z + mount.x * Math.sin(heading) + mount.z * Math.cos(heading);
    const muzzle = { x, y: y + 2, z };
    const id = `aa-${vessel.id}`;

    // Both carrier scenarios have a USN player. Aircraft tracks omit the player.
    const candidates = aircraft.filter(track => track.hostile !== mount.hostile);
    if (mount.hostile) candidates.push(player);
    let target;
    let nearest = rangeM;
    for (const candidate of candidates) {
      if (!validPosition(candidate) || candidate.y <= muzzle.y) continue;
      const distance = Math.hypot(candidate.x - x, candidate.y - muzzle.y, candidate.z - z);
      if (distance >= 0.05 && distance <= nearest) {
        target = candidate;
        nearest = distance;
      }
    }

    const headingDeg = target
      ? Math.atan2(target.x - x, z - target.z) * 180 / Math.PI
      : vessel.headingDeg;
    const pose = { x, y, z, headingDeg };
    if (guns[id]) {
      entities.push({ op: 'setPose', id, pose, lerpSec: 0.1 });
    } else {
      entities.push({ op: 'spawn', id, assetId: 'aa-mount', pose });
      guns[id] = { nextBurstSec: 0 };
    }

    if (!target || clock.status !== 'active' || clock.elapsedSec < guns[id].nextBurstSec) continue;
    guns[id].nextBurstSec = clock.elapsedSec + burstIntervalSec;
    const streakTravelM = Math.min(900, nearest);
    const fraction = streakTravelM / nearest;
    fx.push(
      { kind: 'puff', position: muzzle, sizeM: 1.2, color: '#ffbb66', lifetimeSec: 0.08 },
      {
        kind: 'beam',
        position: muzzle,
        end: {
          x: x + (target.x - x) * fraction,
          y: muzzle.y + (target.y - muzzle.y) * fraction,
          z: z + (target.z - z) * fraction,
        },
        sizeM: 0.34,
        color: '#ffd78a',
        trailM: 22,
        lifetimeSec: Math.max(0.05, streakTravelM / 1100),
      },
    );
  }
  if (entities.length === 0) return null;
  return fx.length ? { entities, fx } : { entities };
}

export function snapshot(guns) {
  return guns;
}

export function restore(guns, state) {
  Object.assign(guns, state);
}

export function event() {
  return null;
}

export function dispose() {}
