// Display the host's raid board. Losing a camera anchor or skipping a guest
// update never changes the encounter. All offsets below are scenic metres.
export function create() { return { models: {}, lastTurn: -1, poseCursor: 0 }; }

function pose(carrier, x, y, z, turn = 0) {
  const angle = carrier.headingDeg * Math.PI / 180;
  return { x: carrier.x + x * Math.cos(angle) - z * Math.sin(angle), y: carrier.y + y,
    z: carrier.z + x * Math.sin(angle) + z * Math.cos(angle), headingDeg: (carrier.headingDeg + turn) % 360 };
}

function planePose(carrier, attacker, age) {
  const lane = (attacker.index % 4 - 1.5) * 31;
  const x = (age - 7) * 185;
  const y = age < 3 ? 900 : age <= 7 ? 900 - (age - 3) * 150 : 300 + (age - 7) * 80;
  return pose(carrier, x, y, lane, 90);
}

export function step(state, _tick, { raid, vessels }) {
  if (!raid) return null;
  const carrier = vessels.find(v => v.id === raid.vesselId);
  if (!carrier) return null;
  const desired = {};
  const fx = [];
  const now = raid.turn + raid.progress;
  desired.battery = { assetId: 'aa-battery', pose: pose(carrier, 0, 16.5, 0) };
  for (const attacker of raid.attackers) {
    const egress = attacker.phase === 'leaving' || attacker.phase === 'returned';
    const approaching = ['inbound', 'committed'].includes(attacker.phase)
      || (attacker.pose && attacker.phase === 'waiting');
    if (!egress && !(raid.status === 'active' && approaching)) continue;

    const age = now - attacker.entry;
    let aircraftPose = attacker.pose ?? planePose(carrier, attacker, age);
    if (attacker.pose && attacker.phase === 'returned') {
      // The board holds the returned marker. Extend its visual egress for spectators.
      const extraTurns = Math.max(0, age - 11);
      aircraftPose = pose(aircraftPose, 0, 80 * extraTurns, -185 * extraTurns);
    }
    desired[attacker.id] = { assetId: 'd3a', pose: aircraftPose };
  }
  for (const token of raid.tokens) {
    if (token.kind === 'payload') {
      const a = raid.attackers.find(plane => plane.id === token.source);
      const start = a.pose
        ? pose(carrier, (a.index % 4 - 1.5) * 31, 300, 0, 180)
        : planePose(carrier, a, 7);
      const end = pose(carrier, token.deckSquare ? 0 : 55, token.deckSquare ? 16.5 : 0, (a.index % 4 - 1.5) * 25);
      if (!token.result && raid.status === 'active') {
        const f = Math.max(0, Math.min(1, (now - token.created) / (token.due - token.created)));
        desired['load-' + a.id] = { assetId: 'payload', pose: {
          x: start.x + (end.x - start.x) * f, y: start.y + (end.y - start.y) * f,
          z: start.z + (end.z - start.z) * f, headingDeg: start.headingDeg,
        } };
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
      entities.push({ op: 'spawn', id, ...model }); state.models[id] = true; spawned.push(id);
    }
  }
  const poses = Object.entries(desired).filter(([id]) => state.models[id] && !spawned.includes(id));
  if (poses.length) {
    const first = (state.poseCursor ?? 0) % poses.length;
    const count = Math.min(poses.length, 8 - entities.length);
    for (let i = 0; i < count; i++) {
      const [id, model] = poses[(first + i) % poses.length];
      entities.push({ op: 'setPose', id, pose: model.pose, lerpSec: 0.1 });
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
