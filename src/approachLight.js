export function create() {
  return { state: 'off' };
}

export function step(handle, _tick, observation) {
  const { rangeToRampM, centerlineOffsetM, glideSlopeErrorDeg, weightOnWheels } = observation;
  const state = weightOnWheels || rangeToRampM > 1600 || glideSlopeErrorDeg === null ? 'off'
    : Math.abs(centerlineOffsetM) <= 8 && Math.abs(glideSlopeErrorDeg) <= 1 ? 'green' : 'amber';
  if (state === handle.state) return null;
  handle.state = state;
  return { state };
}

export function event(handle, event) {
  if (event.type !== 'recovery-ended' || handle.state === 'off') return null;
  handle.state = 'off';
  return { state: 'off' };
}

export function snapshot(handle) {
  return { state: handle.state };
}

export function restore(handle, state) {
  handle.state = state.state;
}

export function dispose() {}
