// AA lethality is owned by Flight3d core from the vessel antiAir declaration.
// This script renders the mount at the declaration's offset and follows the
// solution produced by its autonomous gunner.
const validPosition = point => point && [point.x, point.y, point.z].every(Number.isFinite);
const validAngle = value => Number.isFinite(value) ? value : null;

export function create() {
  return {};
}

export function step(guns, _tick, { vessels }) {
  const entities = [];
  const fx = [];
  for (const vessel of vessels) {
    const batteryId = `${vessel.id}-aa-1`;
    const battery = vessel.antiAir?.find(item => item.id === batteryId);
    if (!battery || !validPosition(vessel) || !Number.isFinite(vessel.headingDeg)) continue;
    const rad = vessel.headingDeg * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const { x: lx, y: ly, z: lz } = battery.mount;
    const aim = battery.aim;
    const pose = {
      x: vessel.x + lx * cos - lz * sin,
      y: vessel.y + ly,
      z: vessel.z + lx * sin + lz * cos,
      headingDeg: validAngle(aim?.headingDeg) ?? vessel.headingDeg,
      pitchDeg: validAngle(aim?.pitchDeg) ?? 0,
    };
    const wasSpawned = !guns[batteryId];
    if (wasSpawned) {
      entities.push({ op: 'spawn', id: batteryId, assetId: 'aa-mount', pose });
      guns[batteryId] = { lastBurstSec: null };
    } else {
      entities.push({ op: 'setPose', id: batteryId, pose, lerpSec: 0.1 });
    }
    const lastBurst = battery.lastBurst;
    if (lastBurst && Number.isFinite(lastBurst.timeSec)
      && guns[batteryId].lastBurstSec !== lastBurst.timeSec) {
      guns[batteryId].lastBurstSec = lastBurst.timeSec;
      fx.push({ kind: 'puff', position: pose, sizeM: 1.2, color: '#ffbb66', lifetimeSec: 0.08 });
    }
  }
  if (!entities.length) return null;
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
