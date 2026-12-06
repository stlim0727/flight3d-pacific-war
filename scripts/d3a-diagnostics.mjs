import { runPublishedScenario } from './renderless-replay.mjs';

const scenarios = ['carrier-defense', 'enterprise-deck-scramble'];

for (const id of scenarios) {
  let raid;
  const aircraft = new Map();
  const report = await runPublishedScenario(id, {
    onCombatReady(combat) {
      raid = combat.raid;
      const update = combat.update.bind(combat);
      combat.update = (dt, world) => {
        const events = update(dt, world);
        for (const target of combat.targets) {
          if (target.aircraftId !== 'd3a1-val') continue;
          const row = aircraft.get(target.callsign) ?? { firstDamageSec: null, firstFireSec: null,
            releaseSec: null, breakoffSec: null, recoverySec: null, lossSec: null, lossCause: null };
          aircraft.set(target.callsign, row);
          if (target.damage > 0) row.firstDamageSec ??= combat.elapsed;
          if (target.localizedDamage?.burning) row.firstFireSec ??= combat.elapsed;
          row.releaseSec ??= target.addonPilot?.releasedAt ?? null;
          if (row.releaseSec === null && target.addonPilot?.mode === 'egress' && row.firstFireSec !== null) {
            row.breakoffSec ??= combat.elapsed;
          }
          if (target.alive && target.velocity.y >= 0 && (row.releaseSec !== null || row.breakoffSec !== null)) {
            row.recoverySec ??= combat.elapsed;
          }
        }
        for (const event of events) {
          const row = aircraft.get(event.target?.callsign);
          if (!row || !['kill', 'aircraftTerrainContact'].includes(event.type)) continue;
          row.lossSec ??= combat.elapsed;
          row.lossCause ??= event.source;
        }
        return events;
      };
    },
  });
  console.log(JSON.stringify({
    scenario: id, seconds: report.seconds, seed: report.seed,
    releases: report.counts.bombRelease ?? 0, impacts: report.counts.bombImpact ?? 0,
    surfaceContacts: report.events.filter(event => event.type === 'aircraftTerrainContact'
      && aircraft.has(event.target)).length,
    hull: raid ? { current: raid.integrity, max: raid.rules.integrity } : null,
    aircraft: report.aircraft.filter(a => a.aircraftId === 'd3a1-val')
      .map(a => ({ callsign: a.callsign, ...aircraft.get(a.callsign), survived: a.alive })),
  }));
}
