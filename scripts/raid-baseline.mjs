// Fly the published Enterprise raid starts across a seed matrix and record the
// P0 fighter metrics (#83). The committed baseline follows stage 2, predictive
// separation (#85); the pre-tuning values are in git history (144bff4).
//
//   node scripts/raid-baseline.mjs [--out docs/baselines/p0-combat-baseline.json]
//                                  [--seeds 72,73,74,75,76,77] [--fps 30,60]
//
// FLIGHT3D_CORE_DIR selects the Flight3d checkout (default ../flight3d).
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { coreDir, CORE_VERSION, flyRaid, loadRaidPack } from '../tests/helpers/raidHarness.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) =>
  arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs, []));
const list = (value, fallback) => (value ?? fallback).split(',').map(Number);
const seeds = list(args.seeds, '72,73,74,75,76,77');
const rates = list(args.fps, '30,60');
const out = args.out ?? 'docs/baselines/p0-combat-baseline.json';
const scenarioIds = ['carrier-defense', 'enterprise-deck-scramble'];

const revision = dir => {
  try {
    const head = execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['-C', dir, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim();
    return dirty ? head + '-dirty' : head;
  } catch {
    return null;
  }
};

const loaded = await loadRaidPack();
const runs = [];
try {
  for (const id of scenarioIds) {
    const scenario = loaded.pack.scenarios.find(s => s.id === id);
    for (const seed of seeds) {
      const [first, ...others] = rates.map(fps => ({ fps, ...flyRaid(loaded, scenario, { fps, seed }) }));
      const repeatable = others.every(run => JSON.stringify([run.log, run.status, run.hull, run.contacts])
        === JSON.stringify([first.log, first.status, first.hull, first.contacts]));
      for (const run of [first, ...others]) {
        runs.push({ scenario: id, seed, fps: run.fps, status: run.status, hull: run.hull,
          durationSec: run.durationSec, repeatableAcrossFps: repeatable, metrics: run.metrics });
        const m = run.metrics;
        console.log([id, 'seed ' + seed, run.fps + ' fps', run.status, 'hull ' + run.hull,
          'contacts ' + m.contacts.total, 'chase p90 ' + m.chase.p90Sec + 's', 'max ' + m.chase.maxSec + 's',
          'opps ' + m.gun.opportunities, 'bursts ' + m.gun.bursts,
          'fired ' + m.gun.pilotsWhoFired + '/' + m.gun.pilots, 'passes<20m ' + m.passes.under20m,
          repeatable ? 'repeatable' : 'FPS MISMATCH'].join(' · '));
      }
    }
  }
} finally {
  loaded.dispose();
}

const baseline = {
  generatedAt: new Date().toISOString(),
  flight3d: { revision: revision(coreDir), coreVersion: CORE_VERSION },
  pack: { revision: revision('.') },
  seeds, fps: rates, runs,
};
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(baseline, null, 2) + '\n');
console.log('wrote ' + out);
