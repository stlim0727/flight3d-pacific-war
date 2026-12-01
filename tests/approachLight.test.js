import test from 'node:test';
import assert from 'node:assert/strict';
import * as light from '../src/approachLight.js';

const snapshot = handle => light.snapshot(handle);

test('approach light reports green, amber, and off from deck observations', () => {
  const handle = light.create();
  assert.deepEqual(snapshot(handle), { state: 'off' });

  const green = light.step(handle, 0, {
    rangeToRampM: 800,
    centerlineOffsetM: 2,
    glideSlopeErrorDeg: 0.2,
    weightOnWheels: false,
  });
  assert.deepEqual(green, { state: 'green' });
  assert.deepEqual(snapshot(handle), { state: 'green' });

  const amber = light.step(handle, 1, {
    rangeToRampM: 800,
    centerlineOffsetM: 12,
    glideSlopeErrorDeg: 0.2,
    weightOnWheels: false,
  });
  assert.deepEqual(amber, { state: 'amber' });

  const off = light.step(handle, 2, {
    rangeToRampM: 800,
    centerlineOffsetM: 2,
    glideSlopeErrorDeg: 0.2,
    weightOnWheels: true,
  });
  assert.deepEqual(off, { state: 'off' });
});

test('recovery-ended restores the light to off and can be checkpointed', () => {
  const handle = light.create();
  light.step(handle, 0, {
    rangeToRampM: 800,
    centerlineOffsetM: 0,
    glideSlopeErrorDeg: 0,
    weightOnWheels: false,
  });
  const checkpoint = snapshot(handle);
  assert.deepEqual(light.event(handle, { type: 'recovery-ended' }), { state: 'off' });
  assert.deepEqual(snapshot(handle), { state: 'off' });
  light.restore(handle, checkpoint);
  assert.deepEqual(snapshot(handle), { state: 'green' });
  light.dispose(handle);
});
