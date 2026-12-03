// Measurement only: nothing here feeds back into the simulation. Pilot
// decisions run at 5 Hz, so mode and gun state are sampled on that clock.
// Pass distances are swept every frame so high-closure passes are not missed.
export const SAMPLE_SEC = 0.2;
// Same envelope as the AI trigger: 500 m range, 4 degrees off the lead point.
const GUN_RANGE_M = 500;
const GUN_CONE_RAD = 4 * Math.PI / 180;
const PASS_RANGE_M = 150;
// A contact this soon after a separation advisory counts as a failed separation.
const SEPARATION_WINDOW_SEC = 2;

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = a => Math.sqrt(dot(a, a));

function forwardOf(q) {
  return { x: -2 * (q.x * q.z + q.w * q.y), y: -2 * (q.y * q.z - q.w * q.x), z: -(1 - 2 * (q.x * q.x + q.y * q.y)) };
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

const round = (value, digits = 1) => value === null ? null : Number(value.toFixed(digits));

// Lead point matching the pilot's own aim solution, using true state.
function inGunEnvelope(self, other) {
  const relative = sub(other.position, self.position);
  const range = len(relative);
  if (range > GUN_RANGE_M) return false;
  const relativeVelocity = sub(other.velocity, self.velocity);
  const flightTime = Math.min(range / 700, 0.8);
  const aim = {
    x: relative.x + relativeVelocity.x * flightTime,
    y: relative.y + relativeVelocity.y * flightTime + 4.9 * flightTime ** 2,
    z: relative.z + relativeVelocity.z * flightTime,
  };
  const cos = dot(forwardOf(self.quaternion), aim) / Math.max(1e-6, len(aim));
  return Math.acos(Math.min(1, Math.max(-1, cos))) <= GUN_CONE_RAD;
}

export function createRaidMetrics() {
  const pilots = new Map();
  const pairs = new Map();
  const previous = new Map();
  const transitions = {};
  const modeSeconds = {};
  const chaseRuns = [];
  const passes = [];
  const contacts = [];
  const closePairs = new Set();
  let closestSampled = Infinity, separations = 0, rejoins = 0;

  const pilot = target => {
    if (!pilots.has(target.id)) {
      pilots.set(target.id, { mode: null, chase: 0, inCone: false, firing: false,
        rounds: target.dogfightCannon?.rounds ?? 0, opportunities: 0, opportunitySamples: 0,
        bursts: 0, roundsFired: 0, separateAt: -Infinity, faction: target.faction });
    }
    return pilots.get(target.id);
  };

  function frame(targets) {
    const live = targets.filter(t => t.alive);
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i], b = live[j];
        const pa = previous.get(a.id), pb = previous.get(b.id);
        if (!pa || !pb) continue;
        const start = sub(pa, pb);
        const end = sub(a.position, b.position);
        const travel = sub(end, start);
        const travelSq = dot(travel, travel);
        const t = travelSq ? Math.max(0, Math.min(1, -dot(start, travel) / travelSq)) : 0;
        const nearest = len({ x: start.x + travel.x * t, y: start.y + travel.y * t, z: start.z + travel.z * t });
        const d0 = len(start), d1 = len(end);
        const key = a.id < b.id ? a.id + '/' + b.id : b.id + '/' + a.id;
        const state = pairs.get(key) ?? { closing: false, min: Infinity };
        pairs.set(key, state);
        if (nearest < d1 - 1e-6) {
          // Closest point lies before the end of this frame: the pair is opening.
          if (state.closing || nearest < d0 - 1e-6) {
            const minM = Math.min(state.min, nearest);
            if (minM < PASS_RANGE_M) passes.push({ minM, sameSide: a.faction === b.faction });
          }
          state.closing = false;
          state.min = Infinity;
        } else {
          state.closing = true;
          state.min = Math.min(state.min, d1);
        }
      }
    }
    previous.clear();
    for (const t of live) previous.set(t.id, { x: t.position.x, y: t.position.y, z: t.position.z });
  }

  function sample(targets, timeSec) {
    const live = targets.filter(t => t.alive && t.dogfight);
    for (const [i, target] of live.entries()) {
      const p = pilot(target);
      const mode = target.dogfight.mode;
      if (p.mode !== null && p.mode !== mode) {
        transitions[p.mode + '>' + mode] = (transitions[p.mode + '>' + mode] ?? 0) + 1;
        if (mode === 'separate') separations++;
        if (mode === 'rejoin') rejoins++;
      }
      if (mode === 'separate') p.separateAt = timeSec;
      modeSeconds[mode] = (modeSeconds[mode] ?? 0) + SAMPLE_SEC;
      if (mode === 'engage') p.chase++;
      else if (p.chase) {
        chaseRuns.push(p.chase * SAMPLE_SEC);
        p.chase = 0;
      }
      p.mode = mode;

      const inCone = live.some(other => other.faction !== target.faction && inGunEnvelope(target, other));
      if (inCone) p.opportunitySamples++;
      if (inCone && !p.inCone) p.opportunities++;
      p.inCone = inCone;

      const rounds = target.dogfightCannon?.rounds ?? p.rounds;
      const firing = rounds < p.rounds;
      if (firing) p.roundsFired += p.rounds - rounds;
      if (firing && !p.firing) p.bursts++;
      p.firing = firing;
      p.rounds = rounds;

      for (const other of live.slice(i + 1)) {
        const distance = len(sub(target.position, other.position));
        closestSampled = Math.min(closestSampled, distance);
        if (distance < 20) closePairs.add(target.callsign + '/' + other.callsign);
      }
    }
  }

  function events(list, targets, timeSec) {
    for (const event of list) {
      if (event.type !== 'aircraftContact') continue;
      const bodies = event.aircraftIds.map(id => targets.find(t => t.id === id));
      const states = bodies.map(body => body && pilots.get(body.id));
      contacts.push({
        timeSec: round(timeSec, 2),
        aircraft: bodies.map((body, i) => body?.callsign ?? String(event.aircraftIds[i])),
        sameSide: Boolean(bodies[0] && bodies[1] && bodies[0].faction === bodies[1].faction),
        modes: states.map(s => s?.mode ?? null),
        afterSeparation: states.some(s => s && timeSec - s.separateAt <= SEPARATION_WINDOW_SEC),
        normalizedDamage: round(event.normalizedDamage, 3),
      });
    }
  }

  function summary() {
    for (const p of pilots.values()) {
      if (p.chase) chaseRuns.push(p.chase * SAMPLE_SEC);
      p.chase = 0;
    }
    const all = [...pilots.values()];
    const sum = key => all.reduce((total, p) => total + p[key], 0);
    const distances = passes.map(p => p.minM);
    const under = limit => distances.filter(d => d < limit).length;
    return {
      legacy: {
        separations, rejoins, longestChaseSec: round(Math.max(0, ...chaseRuns)),
        closestM: Math.round(closestSampled), pairsWithin20m: closePairs.size,
        pilotsWhoFired: all.filter(p => p.roundsFired > 0).length,
      },
      chase: { runs: chaseRuns.length, p50Sec: round(percentile(chaseRuns, 0.5)),
        p90Sec: round(percentile(chaseRuns, 0.9)), maxSec: round(Math.max(0, ...chaseRuns)) },
      gun: {
        opportunities: sum('opportunities'), opportunitySec: round(sum('opportunitySamples') * SAMPLE_SEC),
        bursts: sum('bursts'), roundsFired: sum('roundsFired'),
        pilotsWithOpportunity: all.filter(p => p.opportunities > 0).length,
        pilotsWhoFired: all.filter(p => p.roundsFired > 0).length, pilots: all.length,
      },
      modes: {
        seconds: Object.fromEntries(Object.entries(modeSeconds).sort().map(([k, v]) => [k, round(v)])),
        transitions: Object.fromEntries(Object.entries(transitions).sort()),
      },
      separation: { episodes: separations, contactsAfterSeparation: contacts.filter(c => c.afterSeparation).length },
      contacts: { total: contacts.length, sameSide: contacts.filter(c => c.sameSide).length, list: contacts },
      passes: {
        count: passes.length, sameSide: passes.filter(p => p.sameSide).length,
        opposing: passes.filter(p => !p.sameSide).length,
        under10m: under(10), under20m: under(20), under50m: under(50),
        p10M: round(percentile(distances, 0.1)), p50M: round(percentile(distances, 0.5)),
      },
    };
  }

  return { frame, sample, events, summary };
}
