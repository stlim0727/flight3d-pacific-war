const MAX_PUFFS_PER_TICK = 4;
const STEAM_INTERVAL_TICKS = 12;
const WAKE_INTERVAL_TICKS = 36;

function makeRandom(seed) {
  let state = Number.isSafeInteger(seed) ? seed : 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function create(_descriptor, seed) {
  return { state: 'emitting', tick: 0, random: makeRandom(seed) };
}

export function step(handle, tick, observation) {
  const speedMps = Math.max(0, observation?.speedMps ?? 0);
  if (observation?.phase === 'failed') {
    handle.state = 'off';
    return { state: 'off', effects: [] };
  }
  if (tick < handle.tick) throw new Error('non-monotonic tick');
  handle.tick = tick;
  const effects = [];
  if (tick % STEAM_INTERVAL_TICKS === 0) {
    const jitter = handle.random() - 0.5;
    effects.push({
      type: 'steam-puff',
      localPosition: [10.5 + jitter * 1.6, 21 + handle.random() * 2, 82 + handle.random() * 6],
      radius: 1.2 + handle.random() * 0.8,
      opacity: 0.28 + handle.random() * 0.12,
      lifeSec: 1.8 + handle.random() * 0.7,
      drift: [3 + speedMps * 0.15, 2.5 + handle.random(), 3 + speedMps * 0.3],
    });
  }
  if (tick % WAKE_INTERVAL_TICKS === 0) {
    effects.push({
      type: 'wake-trail',
      localPosition: [0, 1.5, 112],
      width: 22 + speedMps * 0.5,
      length: 140 + speedMps * 3,
      opacity: 0.28 + Math.min(0.22, speedMps * 0.012),
      lifeSec: 8 + speedMps * 0.15,
      drift: [0, 0, 7 + speedMps * 0.9],
    });
  }
  return { state: handle.state, effects: effects.slice(0, MAX_PUFFS_PER_TICK) };
}

export function event(handle, event) {
  if (event?.type !== 'recovery-ended' && event?.type !== 'mission-ended') return null;
  handle.state = 'off';
  return { state: 'off', effects: [] };
}

export function snapshot(handle) {
  return { state: handle.state, tick: handle.tick };
}

export function restore(handle, checkpoint) {
  if (!checkpoint || !['off', 'emitting'].includes(checkpoint.state)
    || !Number.isSafeInteger(checkpoint.tick) || checkpoint.tick < 0) throw new Error('invalid-checkpoint');
  handle.state = checkpoint.state;
  handle.tick = checkpoint.tick;
}

export function dispose() {}
