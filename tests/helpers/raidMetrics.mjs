// Measurement only: nothing here feeds back into the simulation. Pilot
// decisions run at 5 Hz, so mode and gun state are sampled on that clock.
// Pass distances are swept every frame so high-closure passes are not missed.
export const SAMPLE_SEC = 0.2;
// Historical opportunity proxy (#83), independent of the current pilot profile: 500 m range, 4 degrees off the lead point.
const GUN_RANGE_M = 500;
const GUN_CONE_RAD = 4 * Math.PI / 180;
const PASS_RANGE_M = 150;
// A contact this soon after a separation advisory counts as a failed separation.
const SEPARATION_WINDOW_SEC = 2;
// Flight3d splits a near-level pair by key instead of by altitude difference.
const LEVEL_M = 3;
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

// Flight3d keys its traffic by `dogfightKey` for pilots and by target id for
// other formation aircraft; the advisory names its threat by that key.
function trafficByKey(targets) {
  const byKey = new Map();
  for (const t of targets) {
    if (!t.alive) continue;
    if (t.dogfightKey != null) byKey.set(t.dogfightKey, t);
    else if (t.groupId && !byKey.has(t.id)) byKey.set(t.id, t);
  }
  return byKey;
}

// Where the threat is now, from true state, relative to the pilot's heading.
function threatGeometry(self, other) {
  const delta = sub(other.position, self.position);
  const heading = headingOf(self.quaternion);
  const cos = dot(self.velocity, other.velocity) / Math.max(1e-6, len(self.velocity) * len(other.velocity));
  return {
    id: other.id, relation: other.groupId === self.groupId && other.faction === self.faction ? 'sameGroup'
      : other.faction === self.faction ? 'sameSide' : 'opposing',
    rangeM: len(delta), closingMps: -dot(delta, sub(other.velocity, self.velocity)) / Math.max(1e-6, len(delta)),
    sideM: delta.x * Math.cos(heading) + delta.z * Math.sin(heading),
    aheadM: delta.x * Math.sin(heading) - delta.z * Math.cos(heading), dyM: delta.y,
    geometry: cos < -0.5 ? 'head-on' : cos > 0.5 ? 'same-way' : 'crossing',
  };
}

// The advisory turns or climbs toward the side the threat is on now.
const turnsToward = e => Boolean(e.threat && Math.abs(e.threat.sideM) > 1 && e.direction === Math.sign(e.threat.sideM));
const climbsToward = e => Boolean(e.threat && Math.abs(e.threat.dyM) > LEVEL_M && e.vertical === Math.sign(e.threat.dyM));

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
  let gunDamageEvents = 0, allOpportunities = 0, longestSame = 0;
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
    const byKey = trafficByKey(airborne);
    for (const [i, target] of live.entries()) {
      const p = pilot(target);
      const mode = target.dogfight.mode;
      // Flight3d keeps the advisory it flew this sample as { otherKey, direction, vertical }.
      const advisory = mode === 'separate' ? target.dogfight.separationTurn : null;
      if (advisory && p.mode !== 'separate') {
        const other = byKey.get(advisory.otherKey);
        p.episode = {
          startSec: timeSec, priorMode: p.mode, samples: 0, turnFlips: 0, threatSwitches: 0,
          otherKey: advisory.otherKey, direction: advisory.direction, vertical: advisory.vertical,
          threat: other ? threatGeometry(target, other) : null,
          headingRad: headingOf(target.quaternion), bankDeg: bankOf(target.quaternion), altitudeM: target.position.y,
        };
        episodes.push(p.episode);
      } else if (advisory && p.episode) {
        if (advisory.direction !== p.episode.lastDirection) p.episode.turnFlips++;
        if (advisory.otherKey !== p.episode.lastKey) p.episode.threatSwitches++;
      }
      if (advisory && p.episode) {
        p.episode.samples++;
        p.episode.lastDirection = advisory.direction;
        p.episode.lastKey = advisory.otherKey;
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

      const key = target.dogfight.contact?.key;
      p.same = mode === 'engage' && key != null ? (key === p.key ? p.same + 1 : 1) : 0;
      p.key = key;
      longestSame = Math.max(longestSame, p.same);
      const any = airborne.some(other => other.faction !== target.faction && inGunEnvelope(target, other));
      if (any && !p.any) allOpportunities++;
      p.any = any;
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
    gunDamageEvents += list.filter(e => e.type === 'damage' && e.source === 'gun').length;
    for (const event of list) {
      if (event.type !== 'aircraftContact') continue;
      const bodies = event.aircraftIds.map(id => targets.find(t => t.id === id));
      const states = bodies.map(body => body && pilots.get(body.id));
      // How each pilot's latest separation advisory unfolded up to the contact.
      const diagnosis = states.map((s, i) => {
        const episode = s?.episode, body = bodies[i], partner = bodies[1 - i];
        if (!episode || !body || timeSec - s.separateAt > SEPARATION_WINDOW_SEC) return null;
        const threat = episode.threat;
        return {
          priorMode: episode.priorMode, leadSec: round(timeSec - episode.startSec, 2),
          threatIsPartner: Boolean(threat && threat.id === partner?.id), relation: threat?.relation ?? null,
          rangeM: threat ? round(threat.rangeM) : null, closingMps: threat ? round(threat.closingMps) : null,
          geometry: threat?.geometry ?? null, sideM: threat ? round(threat.sideM) : null,
          aheadM: threat ? round(threat.aheadM) : null, dyM: threat ? round(threat.dyM) : null,
          turn: episode.direction > 0 ? 'right' : 'left', vertical: episode.vertical > 0 ? 'climb' : 'descend',
          turnsToward: turnsToward(episode), climbsToward: climbsToward(episode),
          turnFlips: episode.turnFlips, threatSwitches: episode.threatSwitches,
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
      chase: { sameTargetMaxSec: round(longestSame * SAMPLE_SEC), runs: chaseRuns.length, p50Sec: round(percentile(chaseRuns, 0.5)),
        p90Sec: round(percentile(chaseRuns, 0.9)), maxSec: round(Math.max(0, ...chaseRuns)) },
      gun: {
        allOpportunities, gunDamageEvents,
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
        // Onsets that turn, or climb or descend, toward where the threat is now.
        turnsTowardTraffic: episodes.filter(turnsToward).length,
        climbsTowardTraffic: episodes.filter(climbsToward).length,
        withTurnFlips: episodes.filter(e => e.turnFlips > 0).length,
        withThreatSwitches: episodes.filter(e => e.threatSwitches > 0).length,
        rangeP50M: round(percentile(episodes.filter(e => e.threat).map(e => e.threat.rangeM), 0.5)),
        // Advisories and their pilot-seconds by the mode they interrupted and
        // the threat's relation to the pilot (sameGroup, sameSide, opposing).
        byCause: Object.fromEntries(Object.entries(episodes.reduce((groups, e) => {
          const key = e.priorMode + '/' + (e.threat?.relation ?? 'unknown');
          const group = groups[key] ??= { onsets: 0, seconds: 0 };
          group.onsets++;
          group.seconds = round(group.seconds + e.samples * SAMPLE_SEC);
          return groups;
        }, {})).sort()),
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
