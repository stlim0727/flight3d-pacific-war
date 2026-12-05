// AA lethality is owned by Flight3d core from the vessel antiAir declaration.
// This script renders the mount at the declaration's offset and follows the
// solution produced by its autonomous gunner.
const validPosition = point => point && [point.x, point.y, point.z].every(Number.isFinite);
const validAngle = value => Number.isFinite(value) ? value : null;
const MAX_FX = 64;
const MAX_TRACER_M = 90;

function tracerEnd(pose, aim) {
  const heading = (validAngle(aim?.headingDeg) ?? pose.headingDeg) * Math.PI / 180;
  const pitch = (validAngle(aim?.pitchDeg) ?? 0) * Math.PI / 180;
  const rangeM = Number.isFinite(aim?.rangeM) ? aim.rangeM : MAX_TRACER_M;
  const lengthM = Math.min(MAX_TRACER_M, Math.max(12, rangeM * 0.2));
  const horizontal = Math.cos(pitch) * lengthM;
  return {
    x: pose.x + Math.sin(heading) * horizontal,
    y: pose.y + Math.sin(pitch) * lengthM,
    z: pose.z - Math.cos(heading) * horizontal,
  };
}

export function create() {
  return {};
}

export function step(guns, _tick, { vessels }) {
  const entities = [];
  const fx = [];
  const seen = new Set();
  for (const vessel of vessels) {
    if (!validPosition(vessel) || !Number.isFinite(vessel.headingDeg)) continue;
    const rad = vessel.headingDeg * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (const battery of vessel.antiAir ?? []) {
      if (!battery?.id || !validPosition(battery.mount)) continue;
      const batteryId = battery.id;
      seen.add(batteryId);
      const { x: lx, y: ly, z: lz } = battery.mount;
      const aim = battery.aim;
      const pose = {
        x: vessel.x + lx * cos - lz * sin,
        y: vessel.y + ly,
        z: vessel.z + lx * sin + lz * cos,
        headingDeg: validAngle(aim?.headingDeg) ?? vessel.headingDeg,
        pitchDeg: validAngle(aim?.pitchDeg) ?? 0,
      };
      if (!guns[batteryId]) {
        entities.push({ op: 'spawn', id: batteryId, assetId: 'aa-mount', pose });
        guns[batteryId] = { lastBurstSec: null };
      } else {
        entities.push({ op: 'setPose', id: batteryId, pose, lerpSec: 0.1 });
      }
      const lastBurst = battery.lastBurst;
      if (lastBurst && Number.isFinite(lastBurst.timeSec)
        && guns[batteryId].lastBurstSec !== lastBurst.timeSec) {
        guns[batteryId].lastBurstSec = lastBurst.timeSec;
        if (fx.length < MAX_FX) {
          fx.push({
            kind: 'beam',
            position: { x: pose.x, y: pose.y, z: pose.z },
            end: tracerEnd(pose, aim),
            trailM: 6,
            color: '#ffd08a',
            sizeM: 0.7,
            lifetimeSec: 0.18,
          });
        }
      }
    }
  }
  for (const batteryId of Object.keys(guns)) {
    if (seen.has(batteryId)) continue;
    entities.push({ op: 'despawn', id: batteryId });
    delete guns[batteryId];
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
