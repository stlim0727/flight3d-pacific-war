// AA lethality is owned by Flight3d core from the vessel antiAir declaration.
// This script renders the mount at the declaration's offset and follows the
// solution produced by its autonomous gunner.
const validPosition = point => point && [point.x, point.y, point.z].every(Number.isFinite);
const validAngle = value => Number.isFinite(value) ? value : null;
const MAX_FX = 64;
const MAX_TRACER_M = 90;
const SIREN_RANGE_M = 6500;
const SIREN_INTERVAL_SEC = 12;
const SIREN_MAX_BLASTS = 3;
const sirenStates = new WeakMap();
// At most 4 sound voices per step; the host caps them further at 8 concurrent.
const MAX_SOUNDS = 4;
const SOUND_PRESET = 'sample';
const AA_BURST_SAMPLE = 'aa-gun-burst';
const SOUND_COOLDOWN_SEC = 0.12;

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

export function step(guns, tick, { vessels, aircraft = [] }) {
  const entities = [];
  const fx = [];
  const sounds = [];
  const seen = new Set();
  const elapsedSec = Number.isFinite(tick?.elapsedSec) ? tick.elapsedSec : 0;
  let sirens = sirenStates.get(guns);
  if (!sirens) {
    sirens = new Map();
    sirenStates.set(guns, sirens);
  }
  // Raid sirens are emitted before per-burst cues so the alert stays first in
  // a step even when every mount fires simultaneously.
  for (const vessel of vessels) {
    if (!validPosition(vessel) || !(vessel.antiAir?.length > 0)) continue;
    const vesselKey = String(vessel.id ?? '');
    if (vessel.faction === 'hostile' || vesselKey.toLowerCase().includes('akagi')) continue;
    let siren = sirens.get(vesselKey);
    if (!siren) {
      siren = { count: 0, nextSec: 0 };
      sirens.set(vesselKey, siren);
    }
    if (siren.count >= SIREN_MAX_BLASTS || elapsedSec < siren.nextSec) continue;
    const hostileClose = aircraft.some(craft => {
      if (!validPosition(craft)) return false;
      const isEnemy = craft.faction && vessel.faction
        ? craft.faction !== vessel.faction
        : craft.hostile === true;
      return isEnemy && Math.hypot(craft.x - vessel.x, craft.y - vessel.y, craft.z - vessel.z) <= SIREN_RANGE_M;
    });
    const firing = vessel.antiAir.some(battery => battery.lastBurst && Number.isFinite(battery.lastBurst.timeSec));
    if (firing || hostileClose) {
      sounds.push({
        preset: 'siren',
        position: { x: vessel.x, y: vessel.y + 35, z: vessel.z },
        volume: 0.95,
        pitch: 1,
      });
      siren.count += 1;
      siren.nextSec = elapsedSec + SIREN_INTERVAL_SEC;
    }
  }
  for (const vessel of vessels) {
    if (!validPosition(vessel) || !Number.isFinite(vessel.headingDeg)) continue;
    const rad = vessel.headingDeg * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    let firing = false;
    for (const battery of vessel.antiAir ?? []) {
      if (!battery?.id || !validPosition(battery.mount)) continue;
      if (battery.lastBurst && Number.isFinite(battery.lastBurst.timeSec)) firing = true;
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
        // Alternate models so carriers show both the turret and the cannon;
        // the trailing mount number is stable across every observation.
        const suffix = Number(batteryId.match(/(\d+)$/)?.[1] ?? 0);
        const assetId = suffix % 2 === 0 ? 'aa-cannon' : 'aa-mount';
        entities.push({ op: 'spawn', id: batteryId, assetId, pose });
        guns[batteryId] = { lastBurstSec: null, lastSoundSec: null };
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
        // The pack declares this sample in scenario.soundAssets. The host
        // fetches, verifies, and decodes it; this guest only sends its name.
        if (sounds.length < MAX_SOUNDS
          && (guns[batteryId].lastSoundSec === null
            || Number.isFinite(lastBurst.timeSec)
              && lastBurst.timeSec - guns[batteryId].lastSoundSec >= SOUND_COOLDOWN_SEC)) {
          guns[batteryId].lastSoundSec = Number.isFinite(lastBurst.timeSec) ? lastBurst.timeSec : 0;
          sounds.push({
            preset: SOUND_PRESET,
            name: AA_BURST_SAMPLE,
            position: { x: pose.x, y: pose.y, z: pose.z },
            volume: 0.7,
            pitch: 1.2,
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
  if (!entities.length && !fx.length && !sounds.length) return null;
  const result = {};
  if (entities.length) result.entities = entities;
  if (fx.length) result.fx = fx;
  if (sounds.length) result.sounds = sounds;
  return result;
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
