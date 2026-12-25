import { pathToFileURL } from 'node:url';
import { coreDir, loadPack, createCombat, scenarioByName, makeWorld } from './renderless-replay.mjs';

export async function experiment({ size = '2v1', seconds = 45, seed = 72, policy = 'both', loaded } = {}) {
  if (!['2v0','2v1','2v2','4v4'].includes(size) || !['stock','visual','zero','weave','both'].includes(policy)
    || !Number.isFinite(seconds) || seconds <= 0 || !Number.isInteger(seed)) throw Error('invalid experiment');
  const { pack, unregister } = loaded ?? await loadPack();
  try {
    const { AirToAirMissileSystem } = await createCombat();
    const combat = new AirToAirMissileSystem();
    const { installScenarioEncounter } = await import(pathToFileURL(coreDir + '/src/public/headless-addon.js'));
    const scenario = scenarioByName(pack, 'thach-weave-' + (size === '2v0' ? '2v1' : size));
    const formations = scenario.formations.filter(f => size !== '2v0' || f.faction === 'friendly').map(f => {
      const pilotProfile = { ...f.pilotProfile };
      if (policy === 'stock') delete pilotProfile.visualTactic;
      else if (policy !== 'both' && policy !== (f.faction === 'friendly' ? 'weave' : 'zero'))
        pilotProfile.visualTactic = 'visual-only';
      return { ...f, pilotProfile };
    });
    installScenarioEncounter({ ...scenario, formations, objectives: [{ ...scenario.objectives[0], seed }] },
      { combat, origin: pack.backdropRegion.origin });
    if (policy !== 'stock' && !combat.targets.every(t => t.dogfight?.events))
      throw Error('Set FLIGHT3D_CORE_DIR to a Flight3d checkout with visual tactics support.');
    const events = [], frames = [], gunEvents = [];
    const initial = combat.targets.map(t => t.dogfightCannon.rounds);
    const lastRounds = [...initial];
    const support = { rounds: 0, decisions: {} };
    const world = makeWorld();
    let collisions = 0, hits = 0, separationSamples = 0;
    for (let i = 0; i < seconds * 120; i++) {
      for (const e of combat.update(1/120, world)) {
        if (e.type === 'aircraftContact') collisions++;
        if (e.source === 'gun' && ['damage','kill'].includes(e.type)) {
          hits++;
          gunEvents.push({ time: i / 120, key: e.target.dogfightKey, type: e.type });
        }
      }
      if (i % 24 === 0) frames.push(combat.targets.map(t => [t.position.x,t.position.y,t.position.z,t.velocity.x,t.velocity.z].map(Math.round)));
      if (i % 24 === 0) separationSamples += combat.targets.filter(t => t.dogfight.mode === 'separate').length;
      if (i % 24 === 0) for (const t of combat.targets) {
        if (t.dogfight.events) events.push(...t.dogfight.events.splice(0));
        if (t.dogfight.decision?.mode === 'SUPPORT') {
          const reason = t.dogfight.mode === 'separate' ? 'separation' : t.dogfight.fireDecision;
          support.decisions[reason] = (support.decisions[reason] ?? 0) + 1;
        }
      }
      combat.targets.forEach((t, j) => {
        if (t.dogfight.decision?.mode === 'SUPPORT') support.rounds += lastRounds[j] - t.dogfightCannon.rounds;
        lastRounds[j] = t.dogfightCannon.rounds;
      });
    }
    const transitions = events.filter(e => e.transition);
    const actions = Object.fromEntries(['BREAK', 'REENGAGE', 'SWITCH', 'CROSS', 'SUPPORT']
      .map(mode => [mode, transitions.filter(e => e.mode === mode).length]));
    return { size, seconds, seed, policy, frames, collisions, hits, gunEvents, support, separationSamples, actions,
      aircraft: combat.targets.map((t,i) => ({ key: t.dogfightKey, alive: t.alive, damage: t.damage,
        faction: t.faction, fired: initial[i] - t.dogfightCannon.rounds,
        rounds: t.dogfightCannon.rounds })), events };
  } finally { if (!loaded) unregister(); }
}

async function compare(size, seconds, first, count) {
  if (!Number.isInteger(count) || count < 1) throw Error('positive seed count required');
  const loaded = await loadPack();
  try {
    for (const policy of ['zero', 'both']) {
      const totals = { policy, size, seconds, first, count, friendlyLosses: 0, friendlyDamage: 0,
        friendlyRounds: 0, hostileRounds: 0, supportRounds: 0, breaks: 0, collisions: 0, separationSamples: 0 };
      for (let seed = first; seed < first + count; seed++) {
        const r = await experiment({ size, policy, seed, seconds, loaded });
        for (const a of r.aircraft) {
          if (a.faction === 'friendly') {
            totals.friendlyLosses += Number(!a.alive);
            totals.friendlyDamage += a.damage;
            totals.friendlyRounds += a.fired;
          } else totals.hostileRounds += a.fired;
        }
        totals.supportRounds += r.support.rounds;
        totals.breaks += r.actions.BREAK;
        totals.collisions += r.collisions;
        totals.separationSamples += r.separationSamples;
      }
      console.log(JSON.stringify(totals));
    }
  } finally { loaded.unregister(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , size, policy, seconds = 45, seed = 72] = process.argv;
  if (policy === 'compare') await compare(size, +seconds, +seed, Number(process.argv[6] ?? 10));
  else console.log(JSON.stringify(await experiment({ size, policy, seconds: +seconds, seed: +seed })));
}
