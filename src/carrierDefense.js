// Display the host's raid board. Losing a camera anchor or skipping a guest
// update never changes the encounter. Offsets are scenic metres in the carrier
// frame: x to starboard, z toward the stern, y above the waterline.
export function create() { return { models: {}, lastTurn: -1, poseCursor: 0, deckTotal: 0 }; }

const DECK_M = 16.5;
// A parked Hellcat's origin sits this high above the deck, wheels on the deck.
const GEAR_M = 1.75;
// Staged defenders wait on the bow launch slot line (usn-carrier
// launchSlots[0].x). The leader waits at the start line; the deck run ends where
// the core hands the aircraft to flight: 10 m past the 245 m deck, 5 m above it.
export const LAUNCH_LINE_X = -4;
export const DECK_SPOTS = [[LAUNCH_LINE_X, -66], [4, -40], [-4, -14], [4, 12]];
export const BOW_EXIT_Z = -132.5;
const EXIT_LIFT_M = 5;
const TAXI_SEC = 1.5;
const MOTION_SEC = 0.2;

// Dive bombing by raid age in turns: run in from astern at 1,500 m, roll in on
// the committed turn (3), dive at 70 degrees, release near 500 m on turn 7,
// pull out over the deck and leave low past the bow.
export const DIVE = { approachM: 1500, releaseM: 500, pulloutM: 150, egressM: 100, diveDeg: 70 };
const CRUISE_M_PER_TURN = 170;
const RELEASE_Z = 170;
const DIVE_RUN_Z = (DIVE.approachM - DIVE.releaseM) / Math.tan(DIVE.diveDeg * Math.PI / 180);
const DIVE_START_Z = RELEASE_Z + DIVE_RUN_Z;

function pose(carrier, x, y, z, turn = 0, pitchDeg = 0, rollDeg = 0) {
  const angle = carrier.headingDeg * Math.PI / 180;
  return { x: carrier.x + x * Math.cos(angle) - z * Math.sin(angle), y: carrier.y + y,
    z: carrier.z + x * Math.sin(angle) + z * Math.cos(angle), headingDeg: (carrier.headingDeg + turn) % 360,
    pitchDeg, rollDeg };
}

const clamp01 = value => Math.max(0, Math.min(1, value));

// Carrier-frame flight path of a staged raider at a fractional raid age.
export function bomberFrame(index, age) {
  const x = (index % 4 - 1.5) * 12;
  if (age < 3) {
    return { x, y: DIVE.approachM, z: DIVE_START_Z + (3 - age) * CRUISE_M_PER_TURN, pitchDeg: 0, rollDeg: 0 };
  }
  if (age < 7) {
    const f = (age - 3) / 4;
    // Half a turn to roll inverted, pull the nose down and roll upright.
    const rollIn = clamp01((age - 3) / 0.5);
    return { x, y: DIVE.approachM - (DIVE.approachM - DIVE.releaseM) * f, z: DIVE_START_Z - DIVE_RUN_Z * f,
      pitchDeg: -DIVE.diveDeg * rollIn, rollDeg: 150 * Math.sin(Math.PI * rollIn) };
  }
  if (age < 8) {
    const f = age - 7;
    return { x, y: DIVE.releaseM - (DIVE.releaseM - DIVE.pulloutM) * Math.sin(f * Math.PI / 2),
      z: RELEASE_Z - (RELEASE_Z + 60) * f, pitchDeg: -DIVE.diveDeg + (DIVE.diveDeg + 8) * f, rollDeg: 0 };
  }
  const f = age - 8;
  return { x, y: DIVE.pulloutM - (DIVE.pulloutM - DIVE.egressM) * clamp01(f), z: -60 - 230 * f,
    pitchDeg: 8 * clamp01(1 - f), rollDeg: 0 };
}

function bomberPose(carrier, attacker, age) {
  const { x, y, z, pitchDeg, rollDeg } = bomberFrame(attacker.index, age);
  return pose(carrier, x, y, z, 0, pitchDeg, rollDeg);
}

// Staged Hellcats: up to four on deck, counting the one on its deck run. The
// next in line moves up to the start line once the leader is halfway down.
function deckTraffic(state, carrier, raid, now, desired) {
  const rolling = raid.launching;
  if (rolling) state.deckTotal = rolling.index + 1 + raid.queued;
  else state.deckTotal = Math.max(state.deckTotal ?? 0, raid.queued);
  let shift = 0;
  if (rolling) {
    const f = clamp01((now - rolling.startTurn) / (rolling.dueTurn - rolling.startTurn));
    const lift = clamp01((f - 0.8) / 0.2);
    const [, startZ] = DECK_SPOTS[0];
    desired['deck-' + rolling.index] = { assetId: 'f6f', lerpSec: MOTION_SEC, pose: pose(carrier, LAUNCH_LINE_X,
      DECK_M + GEAR_M + (EXIT_LIFT_M - GEAR_M) * lift, startZ + (BOW_EXIT_Z - startZ) * f * f, 0, 8 * lift) };
    if (f < 0.5) shift = 1;
  }
  const first = rolling ? rolling.index + 1 : state.deckTotal - raid.queued;
  const parked = Math.min(raid.queued, DECK_SPOTS.length - (rolling ? 1 : 0));
  for (let rank = 0; rank < parked; rank++) {
    const [x, z] = DECK_SPOTS[rank + shift];
    desired['deck-' + (first + rank)] = { assetId: 'f6f', lerpSec: TAXI_SEC, pose: pose(carrier, x, DECK_M + GEAR_M, z) };
  }
}

export function step(state, _tick, { raid, vessels }) {
  if (!raid) return null;
  const carrier = vessels.find(v => v.id === raid.vesselId);
  if (!carrier) return null;
  const desired = {};
  const fx = [];
  const now = raid.turn + raid.progress;
  desired.battery = { assetId: 'aa-battery', pose: pose(carrier, 0, DECK_M, 0) };
  if (raid.status === 'active') deckTraffic(state, carrier, raid, now, desired);
  for (const attacker of raid.attackers) {
    const egress = attacker.phase === 'leaving' || attacker.phase === 'returned';
    const approaching = ['waiting', 'inbound', 'committed'].includes(attacker.phase);
    if (!egress && !(raid.status === 'active' && approaching)) continue;

    // The airborne start receives host poses; staged raiders fly the dive here.
    const age = now - attacker.entry;
    let aircraftPose = attacker.pose ?? bomberPose(carrier, attacker, age);
    if (attacker.pose && attacker.phase === 'returned') {
      // The board holds the returned marker. Extend its visual egress for spectators.
      const extraTurns = Math.max(0, age - 11);
      aircraftPose = pose(aircraftPose, 0, 80 * extraTurns, -185 * extraTurns, 0,
        aircraftPose.pitchDeg ?? 0, aircraftPose.rollDeg ?? 0);
    }
    desired[attacker.id] = { assetId: 'd3a', pose: aircraftPose };
  }
  for (const token of raid.tokens) {
    if (token.kind === 'payload') {
      const a = raid.attackers.find(plane => plane.id === token.source);
      const start = a.pose
        ? pose(carrier, (a.index % 4 - 1.5) * 31, 300, 0, 180)
        : bomberPose(carrier, a, 7);
      const end = pose(carrier, token.deckSquare ? 0 : 55, token.deckSquare ? 16.5 : 0, (a.index % 4 - 1.5) * 25);
      if (!token.result && raid.status === 'active') {
        const f = Math.max(0, Math.min(1, (now - token.created) / (token.due - token.created)));
        desired['load-' + a.id] = { assetId: 'payload', pose: {
          x: start.x + (end.x - start.x) * f, y: start.y + (end.y - start.y) * f,
          z: start.z + (end.z - start.z) * f, headingDeg: start.headingDeg,
        }, lerpSec: MOTION_SEC };
      } else if (token.result && token.due > state.lastTurn && state.lastTurn >= 0) {
        fx.push({ kind: 'puff', position: { x: end.x, y: end.y, z: end.z },
          color: token.deckSquare ? '#ff9955' : '#cadfea', sizeM: 10, lifetimeSec: 1 });
      }
    } else if (token.kind === 'guard' && token.created > state.lastTurn && state.lastTurn >= 0) {
      const station = Number(token.source.split('-')[1]) - 1;
      const p = pose(carrier, station < 4 ? -14 : 14, 18, [-85, -48, 43, 82][station % 4]);
      fx.push({ kind: 'puff', position: { x: p.x, y: p.y, z: p.z }, color: '#ffbb66', sizeM: 3, lifetimeSec: 0.3 });
      const target = desired[token.target]?.pose;
      if (target) {
        const dx = target.x - p.x;
        const dy = target.y - p.y;
        const dz = target.z - p.z;
        const distance = Math.hypot(dx, dy, dz);
        if (distance >= 0.05) {
          const fraction = Math.min(1, 900 / distance);
          fx.push({
            kind: 'beam', position: p,
            end: { x: p.x + dx * fraction, y: p.y + dy * fraction, z: p.z + dz * fraction },
            color: '#ffdfa0', sizeM: 1.1, trailM: 52, lifetimeSec: 0.6,
          });
        }
      }
    }
  }
  state.lastTurn = raid.turn;
  const entities = [];
  // Apply lifecycle operations before cosmetic motion, including after a long
  // gap between snapshots. Defer excess operations until the following tick.
  for (const id of Object.keys(state.models)) {
    if (!desired[id] && entities.length < 8) {
      entities.push({ op: 'despawn', id }); delete state.models[id];
    }
  }
  const spawned = [];
  for (const [id, model] of Object.entries(desired)) {
    if (!state.models[id] && entities.length < 8 && spawned.length < 2) {
      entities.push({ op: 'spawn', id, assetId: model.assetId, pose: model.pose }); state.models[id] = true; spawned.push(id);
    }
  }
  const poses = Object.entries(desired).filter(([id]) => state.models[id] && !spawned.includes(id));
  if (poses.length) {
    const first = (state.poseCursor ?? 0) % poses.length;
    const count = Math.min(poses.length, 8 - entities.length);
    for (let i = 0; i < count; i++) {
      const [id, model] = poses[(first + i) % poses.length];
      entities.push({ op: 'setPose', id, pose: model.pose, lerpSec: model.lerpSec ?? MOTION_SEC });
    }
    state.poseCursor = (first + count) % poses.length;
  }
  const stopped = raid.attackers.filter(a => ['withdrawn', 'intercepted'].includes(a.phase)).length;
  const released = raid.tokens.filter(t => t.kind === 'payload');
  const panel = {
    title: 'Enterprise · ' + (raid.status === 'active' ? 'Carrier defense' : raid.status === 'completed' ? 'Raid repelled' : 'Carrier lost'),
    lines: ['Hull ' + raid.integrity + '/' + raid.maxIntegrity + ' · Deck ' + (raid.deckClosed ? 'closed' : 'open'),
      raid.defenders + ' defenders · ' + raid.escorts + ' escorts · ' + raid.queued + ' queued',
      stopped + ' raiders stopped · ' + released.length + ' releases · ' + released.filter(t => t.result === 'deck-hit').length + ' hits'],
    actions: [{ id: 'cover', capability: 'raid.cover', label: raid.coverOrdered ? 'Cover ordered' : 'Order cover (' + raid.cover + ')',
      disabled: raid.status !== 'active' || !raid.cover || raid.coverOrdered }],
  };
  return { panel, ...(entities.length ? { entities } : {}), ...(fx.length ? { fx: fx.slice(-8) } : {}) };
}

export function event() { return null; }
export function snapshot(state) { return state; }
export function restore(state, saved) { Object.assign(state, saved); }
export function dispose() {}
