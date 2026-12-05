import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { runPublishedScenario } from './renderless-replay.mjs';

const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? fileURLToPath(new URL('../../flight3d', import.meta.url)));
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)));
const limits = {
  heading: [-Math.PI, Math.PI],
  altitude: [0, 10000],
  speed: [35, 180],
  bankLimit: [5, 70],
};

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { file: { type: 'string' }, sha256: { type: 'string' }, scenario: { type: 'string', default: 'carrier-defense' } },
  });
  const [locator] = positionals;
  if (positionals.length > 1 || (values.file && locator)
    || (values.sha256 && (!/^[a-f0-9]{64}$/.test(values.sha256) || (!locator && !values.file)))
    || !['carrier-defense', 'deck-scramble'].includes(values.scenario)) {
    throw new Error('Usage: node scripts/f6f-contest.mjs [RAW_GITHUB_URL | --file ENTRY.mjs] [--scenario carrier-defense|deck-scramble] [--sha256 HEX]');
  }

  const { MAX_BEHAVIOR_SOURCE_BYTES: maxBytes } = await fromCore('src/addons/runtime/behaviorLimits.js');
  const { readBoundedAddonText } = await fromCore('src/addons/runtime/loadVerifiedAddonSource.js');
  let source;
  if (locator) {
    const url = new URL(locator);
    if (url.origin !== 'https://raw.githubusercontent.com' || url.username || url.password
      || url.search || url.hash || !/^\/[^/]+\/[^/]+\/[^/]+\/.+/.test(url.pathname)) {
      throw new Error('Submission URL must be a raw.githubusercontent.com HTTPS file URL');
    }
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Submission download failed: HTTP ${response.status}`);
    source = await readBoundedAddonText(response, maxBytes);
  } else if (values.file) {
    const bytes = await readFile(values.file);
    if (bytes.length > maxBytes) throw new Error('Submission exceeds source size limit');
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  const digest = source === undefined ? null : createHash('sha256').update(source).digest('hex');
  if (values.sha256 && values.sha256 !== digest) throw new Error('Submission SHA-256 mismatch');
  const { prepareAddonBehaviorVm } = await fromCore('src/addons/runtime/addonBehaviorVm.js');
  const instantiate = source === undefined ? null : await prepareAddonBehaviorVm(source);
  const guests = new Map();
  let steps = 0;
  const deadline = performance.now() + 90_000;
  const step = ({ self, pilot, guidance, time, sample }) => {
    if (performance.now() >= deadline) throw new Error('Contest execution exceeded 90 seconds');
    let guest = guests.get(self.key);
    if (!guest) {
      guest = instantiate({ abiVersion: 1, slot: pilot.slot }, self.key);
      guests.set(self.key, guest);
    }
    const { heading, altitude, speed, bankLimit } = guidance;
    const track = pilot.lastContact;
    const { command } = guest.step({ sample, timeSec: time }, {
      own: { position: self.position.toArray(), velocity: self.velocity.toArray(), heading: self.heading, iasKnots: self.iasKnots },
      contact: track ? {
        key: track.key, position: track.position.toArray(), velocity: track.velocity.toArray(),
        ageSec: Math.max(0, time - track.seen), fresh: pilot.fresh, strikePending: Boolean(track.strikePending),
      } : null,
      mode: pilot.mode,
      baseline: { heading, altitude, speed, bankLimit },
    }, { checkpoint: false });
    if (!command || typeof command !== 'object' || Array.isArray(command)) throw new Error('Invalid contest command');
    for (const [key, value] of Object.entries(command)) {
      const bounds = Object.hasOwn(limits, key) ? limits[key] : null;
      if (key === 'holdFire' ? typeof value !== 'boolean'
        : !bounds || !Number.isFinite(value) || value < bounds[0] || value > bounds[1]) {
        throw new Error(`Invalid contest command field: ${key}`);
      }
    }
    steps++;
    return command;
  };

  const scenario = values.scenario;
  try {
    const result = await runPublishedScenario(scenario === 'deck-scramble' ? 'enterprise-deck-scramble' : scenario, { seconds: 600, hellcatGuidance: instantiate ? step : undefined });
    if (instantiate && !steps) throw new Error('Submission did not control any aircraft');
    const vals = result.setup.formations.filter(group => group.aircraftId === 'd3a1-val')
      .map(group => group.id.toUpperCase());
    if (!vals.length) throw new Error('Scenario has no D3A formations to score');
    const isVal = callsign => typeof callsign === 'string' && vals.some(id => callsign.startsWith(`${id} `));
    const releases = result.events.filter(event => event.type === 'bombRelease' && isVal(event.source));
    const releaseTimes = new Map(releases.map(event => [event.source, event.timeSec]));
    const hits = result.events.filter(event => ['damage', 'kill'].includes(event.type) && event.source === 'gun' && isVal(event.target));
    const f6fCallsigns = new Set(result.traces.filter(trace => trace.faction === 'friendly'
      && trace.aircraftId === 'f6f-hellcat').map(trace => trace.callsign));
    console.log(JSON.stringify({
      abiVersion: 1, entry: digest, scenario, seed: result.seed, seconds: result.seconds,
      steps, valBombReleases: releases.length, valGunHits: hits.length,
      valGunHitsBeforeRelease: hits.filter(hit => hit.timeSec < (releaseTimes.get(hit.target) ?? Infinity)).length,
      valLosses: result.crashed.filter(target => isVal(target.callsign)).length,
      f6fRoundsFired: result.shooters.filter(shooter => f6fCallsigns.has(shooter.callsign))
        .reduce((sum, shooter) => sum + shooter.roundsFired, 0),
      roundsFired: result.roundsFired, aliveByFaction: result.aliveByFaction, counts: result.counts,
    }, null, 2));
  } finally {
    for (const guest of guests.values()) {
      try { guest.dispose(); } catch { /* The runtime frees resources even if guest disposal throws. */ }
    }
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
