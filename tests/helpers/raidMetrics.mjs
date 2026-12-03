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
// Flight3d separationGuidance: straight-line closest approach within 4 s,
// clearance of both traffic radii plus 8 m.
const ADVISORY_HORIZON_SEC = 4;
const ADVISORY_MARGIN_M = 8;
const DEG = 180 / Math.PI;

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = a => Math.sqrt(dot(a, a));

function forwardOf(q) {
  return { x: -2 * (q.x * q.z + q.w * q.y), y: -2 * (q.y * q.z - q.w * q.x), z: -(1 - 2 * (q.x * q.x + q.y * q.y)) };
}

const headingOf = q => {
  const f = forwardOf(q);
  return Math.atan2(f.x, -f.z);
};
// Positive when the right wing is down.
const bankOf = q => Math.asin(Math.max(-1, Math.min(1, -2 * (q.x * q.y + q.w * q.z)))) * DEG;
const wrapDeg = a => ((a * DEG + 540) % 360) - 180;

// Recompute the separation advisory from true state at its onset: every
// aircraft whose predicted miss violates the clearance, the soonest of them,
// and the side Flight3d's rule turns away to. Flight3d picks the side from the
// predicted miss vector at closest approach (it reuses `delta` after adding the
// relative travel), not from where the other aircraft is now.
function advisoryThreats(self, others, radiusOf) {
  const threats = [];
  for (const other of others) {
    if (other === self) continue;
    const delta = sub(other.position, self.position);
    const relative = sub(other.velocity, self.velocity);
    const closing = -dot(delta, relative);
    if (closing <= 0) continue;
    const tcaSec = closing / dot(relative, relative);
    if (tcaSec > ADVISORY_HORIZON_SEC) continue;
    const clearanceM = radiusOf(self) + radiusOf(other) + ADVISORY_MARGIN_M;
    const miss = { x: delta.x + relative.x * tcaSec, y: delta.y + relative.y * tcaSec,
      z: delta.z + relative.z * tcaSec };
    const missM = len(miss);
    if (missM >= clearanceM) continue;
    const heading = headingOf(self.quaternion);
    const side = delta.x * Math.cos(heading) + delta.z * Math.sin(heading);
    const ahead = delta.x * Math.sin(heading) - delta.z * Math.cos(heading);
    const missSide = miss.x * Math.cos(heading) + miss.z * Math.sin(heading);
    const opposing = dot(self.velocity, other.velocity) < 0;
    const direction = Math.abs(missSide) > 1 ? -Math.sign(missSide)
      : opposing || (self.dogfightKey ?? 0) > (other.dogfightKey ?? 0) ? 1 : -1;
    const cos = dot(self.velocity, other.velocity) / Math.max(1e-6, len(self.velocity) * len(other.velocity));
    threats.push({ other, tcaSec, missM, clearanceM, closingMps: len(relative), dyM: delta.y,
      sideM: side, aheadM: ahead, missSideM: missSide,
      turn: direction > 0 ? 'right' : 'left',
      geometry: cos < -0.5 ? 'head-on' : cos > 0.5 ? 'same-way' : 'crossing' });
  }
  return threats.sort((a, b) => a.tcaSec - b.tcaSec);
}

const towardTraffic = episode => Boolean(episode.primary && episode.commandedTurn
  && Math.abs(episode.primary.sideM) > 1
  && (episode.commandedTurn === 'right') === (episode.primary.sideM > 0));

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

// The heading each pilot's flight model was last commanded to, recorded by a
// pass-through wrapper so the separation turn the simulation actually chose is
// visible. The wrapper returns the original result unchanged.
const commandedHeading = new WeakMap();
function watchGuidance(target) {
  const flight = target.flight;
  if (!flight || commandedHeading.has(flight)) return;
  const compute = flight.computeGuidance;
  commandedHeading.set(flight, null);
  flight.computeGuidance = function (heading, ...rest) {
    commandedHeading.set(flight, heading);
    return compute.call(this, heading, ...rest);
  };
}

export function createRaidMetrics({ radiusOf = () => 6 } = {}) {
  const pilots = new Map();
  const pairs = new Map();
  const previous = new Map();
  const transitions = {};
  const modeSeconds = {};
  const chaseRuns = [];
  const passes = [];
  const contacts = [];
  const closePairs = new Set();
  const episodes = [];
  let closestSampled = Infinity, separations = 0, rejoins = 0;

  const pilot = target => {
    if (!pilots.has(target.id)) {
      pilots.set(target.id, { mode: null, chase: 0, inCone: false, firing: false,
        rounds: target.dogfightCannon?.rounds ?? 0, opportunities: 0, opportunitySamples: 0,
        bursts: 0, roundsFired: 0, separateAt: -Infinity, faction: target.faction, episode: null });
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
    const airborne = targets.filter(t => t.alive);
    const live = airborne.filter(t => t.dogfight);
    for (const [i, target] of live.entries()) {
      const p = pilot(target);
      const mode = target.dogfight.mode;
      watchGuidance(target);
      if (mode === 'separate' && p.mode !== 'separate') {
        const threats = advisoryThreats(target, airborne, radiusOf);
        const primary = threats[0];
        const commanded = commandedHeading.get(target.flight);
        const commandedDeg = commanded === null || commanded === undefined ? null
          : wrapDeg(commanded - headingOf(target.quaternion));
        p.episode = {
          turnFlips: 0, lastTurn: null,
          commandedDeg, commandedTurn: commandedDeg === null ? null : commandedDeg >= 0 ? 'right' : 'left',
          startSec: timeSec, priorMode: p.mode, threats: threats.length,
          primaryId: primary?.other.id ?? null, primary,
          headingRad: headingOf(target.quaternion), bankDeg: bankOf(target.quaternion), altitudeM: target.position.y,
        };
        episodes.push(p.episode);
      }
      if (mode === 'separate' && p.episode) {
        // Count reversals of the commanded turn while the advisory lasts.
        const commanded = commandedHeading.get(target.flight);
        if (commanded !== null && commanded !== undefined) {
          const turn = Math.sign(wrapDeg(commanded - headingOf(target.quaternion)));
          if (p.episode.lastTurn !== null && turn !== p.episode.lastTurn) p.episode.turnFlips++;
          p.episode.lastTurn = turn;
        }
      }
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
      // How each pilot's latest separation advisory unfolded up to the contact.
      const diagnosis = states.map((s, i) => {
        const episode = s?.episode, body = bodies[i], partner = bodies[1 - i];
        if (!episode || !body || timeSec - s.separateAt > SEPARATION_WINDOW_SEC) return null;
        const primary = episode.primary;
        return {
          priorMode: episode.priorMode, leadSec: round(timeSec - episode.startSec, 2),
          threats: episode.threats, primaryIsPartner: episode.primaryId === partner?.id,
          tcaSec: primary ? round(primary.tcaSec, 2) : null, missM: primary ? round(primary.missM) : null,
          clearanceM: primary ? round(primary.clearanceM) : null, dyM: primary ? round(primary.dyM) : null,
          closingMps: primary ? round(primary.closingMps) : null, geometry: primary?.geometry ?? null,
          sideM: primary ? round(primary.sideM) : null, aheadM: primary ? round(primary.aheadM) : null,
          missSideM: primary ? round(primary.missSideM) : null,
          turn: primary?.turn ?? null, commandedTurn: episode.commandedTurn, towardTraffic: towardTraffic(episode),
          turnFlips: episode.turnFlips,
          commandedDeg: episode.commandedDeg === null ? null : round(episode.commandedDeg),
          turnedDeg: round(wrapDeg(headingOf(body.quaternion) - episode.headingRad)),
          bankDeg: [round(episode.bankDeg), round(bankOf(body.quaternion))],
          climbM: round(body.position.y - episode.altitudeM),
        };
      });
      const [a, b] = bodies;
      contacts.push({
        timeSec: round(timeSec, 2),
        aircraft: bodies.map((body, i) => body?.callsign ?? String(event.aircraftIds[i])),
        sameSide: Boolean(bodies[0] && bodies[1] && bodies[0].faction === bodies[1].faction),
        modes: states.map(s => s?.mode ?? null),
        afterSeparation: states.some(s => s && timeSec - s.separateAt <= SEPARATION_WINDOW_SEC),
        normalizedDamage: round(event.normalizedDamage, 3),
        closingMps: a && b ? round(len(sub(a.velocity, b.velocity))) : null,
        diagnosis,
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
      separation: {
        episodes: separations, contactsAfterSeparation: contacts.filter(c => c.afterSeparation).length,
        onsets: episodes.length,
        // Onsets where true state shows no violating aircraft: the advisory came
        // from perceived heading or a stale sample.
        withoutThreat: episodes.filter(e => e.threats === 0).length,
        // Onsets that turn toward the side the primary threat is on now.
        turnsTowardTraffic: episodes.filter(towardTraffic).length,
        // Onsets whose commanded turn differs from the true-state rule above.
        ruleMismatch: episodes.filter(e => e.primary && e.commandedTurn && e.commandedTurn !== e.primary.turn).length,
        withTurnFlips: episodes.filter(e => e.turnFlips > 0).length,
        multiThreat: episodes.filter(e => e.threats > 1).length,
        tcaP50Sec: round(percentile(episodes.filter(e => e.primary).map(e => e.primary.tcaSec), 0.5), 2),
        tcaP10Sec: round(percentile(episodes.filter(e => e.primary).map(e => e.primary.tcaSec), 0.1), 2),
      },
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
