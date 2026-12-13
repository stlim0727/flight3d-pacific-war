import { runPublishedScenario } from '../../scripts/renderless-replay.mjs';
import { createRaidMetrics, SAMPLE_SEC } from './raidMetrics.mjs';
export { coreDir } from '../../scripts/renderless-replay.mjs';

export async function flyRaid(id, { fps, seed, durationSec = 90 }) {
  if (!Number.isSafeInteger(seed)) throw new Error('Expected a safe integer seed');
  const metrics = createRaidMetrics();
  const sampleFrames = SAMPLE_SEC * fps;
  if (!Number.isInteger(sampleFrames) || sampleFrames < 1) throw new Error('FPS must be a positive multiple of 5');
  if (!Number.isSafeInteger(durationSec * fps) || durationSec < SAMPLE_SEC) throw new Error('Invalid measurement duration');
  let contacts = 0, snapshot;
  const result = await runPublishedScenario(id, {
    seconds: durationSec, dt: 1 / fps, measurementSeed: seed,
    onFrame(combat, events, frame) {
      contacts += events.filter(e => e.type === 'aircraftContact').length;
      metrics.events(events, combat.targets, frame / fps);
      metrics.frame(combat.targets);
      if (frame % sampleFrames === 0) metrics.sample(combat.targets, frame / fps);
      if (frame === durationSec * fps) {
        const raid = combat.raid;
        if (raid) snapshot = { status: raid.status, hull: raid.integrity, log: structuredClone(raid.log) };
      }
    },
  });
  snapshot ??= { status: result.objectives.status, hull: null, log: result.scenarioEvents };
  return { ...snapshot, contacts, durationSec, metrics: metrics.summary() };
}
