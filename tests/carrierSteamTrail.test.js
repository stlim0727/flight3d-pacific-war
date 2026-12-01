import test from 'node:test';
import assert from 'node:assert/strict';
import * as effects from '../src/carrierSteamTrail.js';

const snapshot = effects.snapshot;

test('steam and wake are emitted as bounded plain commands from vessel motion', () => {
  const handle = effects.create({}, 7);
  assert.deepEqual(snapshot(handle), { state: 'emitting', tick: 0 });

  const first = effects.step(handle, 0, { speedMps: 11.3, phase: 'approach' });
  assert.equal(first.state, 'emitting');
  assert.deepEqual(first.effects.map(item => item.type), ['steam-puff', 'wake-trail']);
  for (const effect of first.effects) {
    assert.deepEqual(Object.getPrototypeOf(effect), Object.prototype);
    assert.ok(effect.lifeSec > 0 && effect.lifeSec <= 12);
    assert.ok(effect.opacity >= 0 && effect.opacity <= 1);
    assert.equal(effect.localPosition.length, 3);
    assert.equal(effect.drift.length, 3);
  }
  assert.ok(first.effects[1].length > 60);

  const steamOnly = effects.step(handle, 12, { speedMps: 11.3, phase: 'approach' });
  assert.deepEqual(steamOnly.effects.map(item => item.type), ['steam-puff']);
});

test('a failed recovery stops emissions and checkpoints restore emission state', () => {
  const handle = effects.create({}, 7);
  effects.step(handle, 0, { speedMps: 11, phase: 'approach' });
  const checkpoint = snapshot(handle);
  const failed = effects.step(handle, 24, { speedMps: 11, phase: 'failed' });
  assert.equal(failed.state, 'off');
  assert.deepEqual(failed.effects, []);
  effects.restore(handle, checkpoint);
  assert.deepEqual(snapshot(handle), checkpoint);
  assert.deepEqual(effects.event(handle, { type: 'mission-ended' }), { state: 'off', effects: [] });
  effects.dispose(handle);
});

test('the same seed reproduces the same visual commands', () => {
  const first = effects.create({}, 91);
  const second = effects.create({}, 91);
  for (const tick of [0, 12, 36]) {
    assert.deepEqual(effects.step(first, tick, { speedMps: 9, phase: 'approach' }),
      effects.step(second, tick, { speedMps: 9, phase: 'approach' }));
  }
});
