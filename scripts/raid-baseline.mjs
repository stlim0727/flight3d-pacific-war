// Fly the published Enterprise raid starts across a seed matrix and record the
// P0 fighter metrics (#83). The committed baseline follows stage 2, predictive
// separation (#85); the pre-tuning values are in git history (144bff4).
//
//   node scripts/raid-baseline.mjs [--out raid-current.json]
//                                  [--seeds 72,73,74,75,76,77] [--fps 30,60]
//
// FLIGHT3D_CORE_DIR selects the Flight3d checkout (default ../flight3d).
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { coreDir, flyRaid } from '../tests/helpers/raidHarness.mjs';

const { values: args } = parseArgs({ options: {
  seeds: { type: 'string' }, fps: { type: 'string' }, out: { type: 'string' },
} });
function list(value, fallback) {
  const entries = (value ?? fallback).split(',');
  const numbers = entries.map(Number);
  if (entries.some(entry => !entry.trim()) || !numbers.every(Number.isSafeInteger)
    || new Set(numbers).size !== numbers.length) throw new Error('Expected distinct integers');
  return numbers;
}
const seeds = list(args.seeds, '72,73,74,75,76,77');
const rates = list(args.fps, '30,60');
if (rates.some(rate => rate <= 0 || rate % 5)) throw new Error('FPS must be a positive multiple of 5');
const out = args.out ?? 'raid-current.json';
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

const runs = [];
for (const id of scenarioIds) {
  for (const seed of seeds) {
    const results = [];
    for (const fps of rates) results.push({ fps, ...await flyRaid(id, { fps, seed }) });
    const [first, ...others] = results;
    const repeatable = others.length === 0 ? null : others.every(run => JSON.stringify([run.log, run.status, run.hull, run.contacts])
      === JSON.stringify([first.log, first.status, first.hull, first.contacts]));
    for (const run of results) {
      runs.push({ scenario: id, seed, fps: run.fps, status: run.status, hull: run.hull,
        durationSec: run.durationSec, repeatableAcrossFps: repeatable, metrics: run.metrics });
      const m = run.metrics;
      console.log([id, 'seed ' + seed, run.fps + ' fps', run.status, 'hull ' + run.hull,
        'contacts ' + m.contacts.total, 'chase p90 ' + m.chase.p90Sec + 's', 'max ' + m.chase.maxSec + 's',
        'opps ' + m.gun.opportunities, 'bursts ' + m.gun.bursts,
        'fired ' + m.gun.pilotsWhoFired + '/' + m.gun.pilots, 'passes<20m ' + m.passes.under20m,
        repeatable === null ? 'single FPS' : repeatable ? 'status/log/hull/contact count match' : 'FPS MISMATCH'].join(' · '));
    }
  }
}

const baseline = {
  generatedAt: new Date().toISOString(),
  flight3d: { revision: revision(coreDir) },
  pack: { revision: revision('.') },
  seeds, fps: rates, runs,
};
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(baseline, null, 2) + '\n');
console.log('wrote ' + out);
