import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';

const { runs, fps, seeds } = JSON.parse(await readFile(process.argv[2] ?? 'raid-current.json', 'utf8'));
const fields = ['chase', 'gun', 'modes', 'separation'];
const totals = [];
for (const scenario of new Set(runs.map(run => run.scenario))) {
  const group = runs.filter(run => run.scenario === scenario);
  for (const rate of fps) {
    const rows = group.filter(run => run.fps === rate);
    if (!isDeepStrictEqual(new Set(rows.map(row => row.seed)), new Set(seeds)) || rows.length !== seeds.length) {
      throw new Error('Incomplete or duplicated runs for ' + scenario + ' at ' + rate + ' FPS');
    }
    const sum = fn => rows.reduce((value, row) => value + fn(row.metrics), 0);
    totals.push({ scenario, fps: rate, contacts: sum(m => m.contacts.total),
      maxChaseSec: Math.max(...rows.map(row => row.metrics.chase.maxSec)),
      fired: sum(m => m.gun.pilotsWhoFired), opportunities: sum(m => m.gun.opportunities),
      ...(rows.every(row => row.metrics.gun.allOpportunities != null) ? {
        allOpportunities: sum(m => m.gun.allOpportunities),
        gunDamageEvents: sum(m => m.gun.gunDamageEvents),
        sameTargetMaxSec: Math.max(...rows.map(row => row.metrics.chase.sameTargetMaxSec)),
      } : {}),
      separateSec: Number(sum(m => m.modes.seconds.separate ?? 0).toFixed(1)) });
  }
  if (fps.length < 2) continue;
  for (const seed of seeds) {
    const [first, ...others] = group.filter(run => run.seed === seed);
    const changed = fields.filter(key => others.some(row => !isDeepStrictEqual(row.metrics[key], first.metrics[key])));
    console.log(scenario, seed, 'status/log/hull/contact count match', first.repeatableAcrossFps,
      'pilot metrics differing across FPS', changed.join(', ') || 'none');
  }
}
console.table(totals);
