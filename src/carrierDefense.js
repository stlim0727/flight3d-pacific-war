// The two flights each use a four-aircraft model to fit the entity budget.
const carrierId = 'enterprise-defense';
const deckHeight = 16.5;
const waves = [{ id: 'first', delay: 0 }, { id: 'second', delay: 9 }];
const gunStations = [-85, -48, 43, 82].flatMap(z => [-14, 14].map(x => ({ x, z })));

export function create() {
  return { models: {}, nextBurst: 0, gunBank: 0 };
}

function setModel(state, entities, id, assetId, pose) {
  const oldAsset = state.models[id];
  if (oldAsset && oldAsset !== assetId) entities.push({ op: 'despawn', id });
  if (assetId && assetId !== oldAsset) entities.push({ op: 'spawn', id, assetId, pose });
  if (assetId && assetId === oldAsset) entities.push({ op: 'setPose', id, pose, lerpSec: 0.1 });
  state.models[id] = assetId;
}

function bomberFlight(state, entities, fx, carrier, wave, elapsed, targets) {
  const t = elapsed - wave.delay;
  // A stylized play sequence in carrier-relative coordinates.
  const diveAt = 38;
  const releaseAt = 48;
  const impactAt = 52;
  const exitAt = 74;
  const z = carrier.z + (wave.id === 'first' ? -32 : 32);
  let x = carrier.x - 5200 + 100 * t;
  let y = carrier.y + 1700;
  let plane = 'd3a-level';
  if (t >= diveAt && t < releaseAt) {
    plane = 'd3a-dive';
    y -= 130 * (t - diveAt);
  } else if (t >= releaseAt) {
    y = carrier.y + 400 + 45 * (t - releaseAt);
  }

  if (t >= exitAt) plane = null;
  if (plane) targets.push({ x, y, z });
  setModel(state, entities, wave.id, plane, { x, y, z, headingDeg: 90 });

  const bombId = wave.id + '-bombs';
  if (t >= releaseAt && t < impactAt) {
    const fall = (t - releaseAt) / (impactAt - releaseAt);
    x = carrier.x - 400 * (1 - fall);
    y = carrier.y + deckHeight + (400 - deckHeight) * (1 - fall * (0.5 + 0.5 * fall));
    setModel(state, entities, bombId, 'bomb-salvo', { x, y, z, headingDeg: 90 });
  } else if (state.models[bombId]) {
    setModel(state, entities, bombId, null);
    fx.push({ kind: 'puff', position: { x: carrier.x, y: carrier.y + deckHeight, z },
      color: '#ff9955', sizeM: 16, lifetimeSec: 2 });
  }
}

function fireBattery(state, fx, carrier, heading, targets) {
  const bank = state.gunBank;
  state.gunBank = 1 - bank;
  for (const station of gunStations.filter((_, index) => index % 2 === bank)) {
    if (fx.length > 6) break;
    const x = carrier.x + station.x * Math.cos(heading) - station.z * Math.sin(heading);
    const z = carrier.z + station.x * Math.sin(heading) + station.z * Math.cos(heading);
    const y = carrier.y + deckHeight + 2;
    let target;
    let distance = 3000;
    for (const track of targets) {
      const range = Math.hypot(track.x - x, track.y - y, track.z - z);
      if (track.y > y && range >= 0.05 && range <= distance) {
        target = track;
        distance = range;
      }
    }
    if (!target) continue;
    const scale = Math.min(1, 900 / distance);
    const position = { x, y, z };
    fx.push(
      { kind: 'puff', position, sizeM: 2, color: '#ffbb66', lifetimeSec: 0.22 },
      { kind: 'beam', position, end: {
        x: x + (target.x - x) * scale, y: y + (target.y - y) * scale, z: z + (target.z - z) * scale,
      }, sizeM: 0.7, color: '#ffd78a', lifetimeSec: 0.16 },
    );
  }
}

export function step(state, _tick, { clock, vessels, aircraft }) {
  const carrier = vessels.find(vessel => vessel.id === carrierId);
  if (!carrier || clock.status !== 'active') return null;
  const entities = [];
  const fx = [];
  const targets = aircraft.filter(track => track.hostile);
  const heading = carrier.headingDeg * Math.PI / 180;

  setModel(state, entities, 'battery', 'aa-battery', {
    x: carrier.x, y: carrier.y + deckHeight, z: carrier.z, headingDeg: carrier.headingDeg,
  });
  for (const wave of waves) bomberFlight(state, entities, fx, carrier, wave, clock.elapsedSec, targets);
  if (clock.elapsedSec >= state.nextBurst) {
    state.nextBurst = clock.elapsedSec + 0.3;
    fireBattery(state, fx, carrier, heading, targets);
  }
  return fx.length ? { entities, fx } : { entities };
}

export function event() { return null; }
export function snapshot(state) { return state; }
export function restore(state, saved) { Object.assign(state, saved); }
export function dispose() {}
