export function create() {
  return { state: 'off' };
}

export function step(handle, _tick, { phase }) {
  const state = ['approach', 'touchdown', 'arrested'].includes(phase) ? phase : 'off';
  if (state === handle.state) return null;
  handle.state = state;
  return { state };
}

export function event() {
  return null;
}

export function snapshot(handle) {
  return { state: handle.state };
}

export function restore(handle, checkpoint) {
  handle.state = checkpoint.state;
}

export function dispose() {}
