import assert from 'node:assert/strict';
import test from 'node:test';
import { create, step } from '../src/d3aFormationPilot.js';

test('the D3A levels its bank and arrests the descent before turning out', () => {
  const state = create({ slot: 0, course: 0, speed: 90 });
  state.phase = 'dive';
  const own = {
    position: { x: 0, y: 300, z: 0 },
    velocity: { x: 0, y: -25, z: -90 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    heading: 0, pitch: -0.25, bank: 0.15, alpha: 0.04, beta: 0,
  };
  const input = { own, payloadAvailable: false };
  const initial = step(state, 0, input);
  assert.equal(state.phase, 'recover');
  assert.equal(initial.phase, 'egress');
  assert.equal(initial.release, false);
  assert.ok(initial.aileron < 0 && initial.elevator > 0);

  own.position.y = 390;
  step(state, 1, input);
  assert.equal(state.phase, 'recover', 'climb must be established');
  own.position.y = 330;
  own.velocity.y = 10;
  step(state, 2, input);
  assert.equal(state.phase, 'recover', 'the aircraft must first regain altitude');
  own.position.y = 371;
  const departure = step(state, 3, input);
  assert.equal(state.phase, 'egress');
  assert.ok(departure.aileron > 0);
  assert.equal(departure.release, false);
});

test('a fire warning commits an armed D3A to recovery even if the warning clears', () => {
  const state = create({ slot: 0, course: 0, speed: 90 });
  state.phase = 'dive';
  const input = {
    payloadAvailable: true,
    reference: { position: { x: 0, y: 0, z: -650 } },
    own: {
      position: { x: 0, y: 300, z: 0 },
      velocity: { x: 0, y: -15, z: -90 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      heading: 0, pitch: -0.15, bank: 0, alpha: 0.04, beta: 0,
    },
  };
  assert.equal(step(state, 0, input).release, true, 'an older host omits the warning');
  input.own.fireDetected = true;
  assert.equal(step(state, 1, input).release, false);
  assert.equal(state.phase, 'recover');
  input.own.fireDetected = false;
  assert.equal(step(state, 2, input).release, false);
  assert.equal(state.phase, 'recover');
});

test('the D3A dive controller stays damped without porpoising at 5 Hz', () => {
  const state = create({ slot: 0, course: 0, speed: 75 });
  state.phase = 'dive';
  const reference = { position: { x: 0, y: 0, z: -2600 } };
  let y = 1000;
  let z = 0;
  let vz = -12;
  let speed = 96;
  let pitch = -0.15;
  let pitchRate = 0;
  let elevator = 0;
  const dt = 1 / 120;
  const pitchRatesAfterSettle = [];

  for (let tick = 0; tick < 20 / dt; tick++) {
    const gamma = Math.atan2(vz, speed);
    const alpha = pitch - gamma;
    if (tick % 24 === 0) {
      const cmd = step(state, tick, {
        payloadAvailable: true,
        reference,
        own: {
          position: { x: 0, y, z },
          velocity: { x: 0, y: vz, z: -speed },
          angularVelocity: { x: pitchRate, y: 0, z: 0 },
          heading: 0,
          pitch,
          bank: 0,
          alpha,
          beta: 0,
        },
      });
      elevator = cmd.elevator;
      if (cmd.release) break;
      if (tick * dt > 5) pitchRatesAfterSettle.push(Math.abs(pitchRate));
    }
    const qRatio = (speed / 75) ** 2;
    const pitchAccel = (-0.85 * alpha - 1.35 * (elevator * 0.35 + 0.02)) * 8.5 * qRatio - pitchRate * 3.8 * (speed / 75);
    pitchRate += pitchAccel * dt;
    pitch += pitchRate * dt;
    vz += (alpha * 5.2 * 2.8 * qRatio - 0.15) * dt;
    y += vz * dt;
    z -= speed * dt;
  }

  assert.ok(pitchRatesAfterSettle.length > 10);
  const maxSettledPitchRate = Math.max(...pitchRatesAfterSettle);
  assert.ok(maxSettledPitchRate < 0.08, `expected damped dive pitch rate, got ${maxSettledPitchRate}`);
});
