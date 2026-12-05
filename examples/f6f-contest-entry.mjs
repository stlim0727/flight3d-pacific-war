export function create() {
  return {};
}

export function step(_state, _tick, _observation) {
  // Return only the fields you want to override.
  return {};
}

export function event() { return null; }
export function snapshot(state) { return state; }
export function restore(state, checkpoint) { Object.assign(state, checkpoint); }
export function dispose() {}
