// Formation pilot ABI v1. Positions are in metres and angles in radians.
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

export function create({ slot, course, speed }) {
  const rank = Math.ceil(slot / 2);
  return {
    slot,
    course,
    speed,
    lane: rank * (slot % 2 ? 1 : -1),
    phase: 'ingress',
    runHeading: course,
    pitchTrim: 0,
  };
}

export function step(state, _tick, { own, reference, payloadAvailable }) {
  const { position, velocity, angularVelocity, heading, pitch, bank, alpha, beta } = own;
  const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
  const horizontalSpeed = Math.hypot(velocity.x, velocity.z);
  const gamma = Math.atan2(velocity.y, horizontalSpeed);
  let desiredHeading = state.course;
  let targetVz = 0;
  let targetSpeed = state.speed;
  let release = false;

  if ((!payloadAvailable || own.fireDetected === true) && (state.phase === 'ingress' || state.phase === 'dive')) {
    state.phase = 'recover';
    state.recoveryAltitude = position.y + 70;
  }
  if (state.phase === 'recover' && velocity.y >= 0 && position.y >= state.recoveryAltitude) {
    state.phase = 'egress';
  }
  if (state.phase === 'recover') {
    // Unload the bank and establish a climb before asking for a turn.
    targetVz = 15;
    targetSpeed = 90;
  } else if (state.phase === 'egress') {
    desiredHeading = state.course + Math.PI;
    const exitAltitude = 900 + 50 * state.slot;
    targetVz = clamp((exitAltitude - position.y) * 0.16, -4, 16);
    targetSpeed = 90;
  } else if (reference) {
    const fx = Math.sin(state.course);
    const fz = -Math.cos(state.course);
    const rightX = -fz;
    const rightZ = fx;
    const laneOffset = state.lane * 43;
    const dx = reference.position.x + (reference.velocity?.x ?? 0) * 5 + rightX * laneOffset - position.x;
    const dz = reference.position.z + (reference.velocity?.z ?? 0) * 5 + rightZ * laneOffset - position.z;
    const ahead = dx * fx + dz * fz;
    const cross = dx * rightX + dz * rightZ;
    const range = Math.hypot(dx, dz);
    const height = position.y - reference.position.y;
    if (state.phase === 'ingress') {
      // Establish parallel lanes before fixing the dive heading.
      desiredHeading = Math.atan2(dx - fx * 3800, -(dz - fz * 3800));
      targetVz = clamp((1500 + 15 * state.slot - position.y) * 0.12, -5, 5);
      if (ahead <= 4200 && Math.abs(cross) < 90 && Math.abs(wrap(heading - state.course)) < 0.17) {
        state.phase = 'dive';
        state.runHeading = Math.atan2(dx, -dz);
      }
    }
    if (state.phase === 'dive') {
      desiredHeading = state.runHeading;
      targetSpeed = 94 + state.slot * 0.2;
      const releaseHeight = 275 + state.slot * 13;
      const secondsToRelease = Math.max(4, (ahead - 650) / Math.max(40, horizontalSpeed + 10));
      targetVz = clamp((releaseHeight - height) / secondsToRelease, -42, 4);
      release = ahead > 170 && range < 820 && height > 120 && height < 500 && speed > 58 && speed < 145;
    }
  }

  const bankLimit = state.phase === 'egress' ? 0.43 : 0.27;
  const desiredBank = state.phase === 'recover' ? 0
    : clamp(wrap(desiredHeading - heading) * 1.7, -bankLimit, bankLimit);
  const targetGamma = Math.atan2(targetVz, Math.max(45, horizontalSpeed));
  const speedScale = clamp((75 / Math.max(speed, 45)) ** 2, 0.35, 1.4);
  const trimAlpha = clamp(0.06 * speedScale * Math.cos(targetGamma) / Math.max(0.5, Math.cos(bank)), 0.015, 0.17);
  const desiredPitch = targetGamma + trimAlpha + clamp((targetGamma - gamma) * 0.2, -0.08, 0.08);
  const pitchError = desiredPitch - pitch;
  state.pitchTrim = clamp((state.pitchTrim ?? 0) + pitchError * 0.06, -0.15, 0.15);
  return {
    phase: state.phase === 'recover' ? 'egress' : state.phase,
    release,
    elevator: clamp(
      (pitchError * 1.65 - angularVelocity.x * 0.85) * speedScale + state.pitchTrim + (trimAlpha - alpha) * 0.12,
      -0.6,
      0.6,
    ),
    aileron: clamp((desiredBank - bank) * 1.7 + angularVelocity.z * 0.54, -0.65, 0.65),
    rudder: clamp(beta * 1.8 + angularVelocity.y * 0.6, -0.5, 0.5),
    throttle: clamp(0.58 + (targetSpeed - speed) * 0.035 + targetVz * 0.019, 0.05, 1),
    brakes: 0,
  };
}

export function event() { return null; }
export function snapshot(state) { return state; }
export function restore(state, checkpoint) { Object.assign(state, checkpoint); }
export function dispose() {}
