import test from 'node:test';
import assert from 'node:assert/strict';
import { experiment } from '../scripts/thach-weave-benchmark.mjs';

test('2v1 reproduces handshake, crossing, break and reacquisition', async () => {
  const run = () => experiment({ seconds: 21 });
  const result = await run();
  assert.deepEqual(await run(), result);
  assert.equal(result.collisions, 0);
  const { events, frames } = result;
  const evade = events.find(e => e.mode === 'EVADE');
  assert.ok(evade.rx.includes('WARN'));
  assert.ok(evade.time < events.find(e => e.rx?.includes('ACK')).time);
  const ack = events.find(e => e.tx === 'ACK');
  const crossing = events.filter(e => e.mode === 'CROSS');
  assert.equal(new Set(crossing.map(e => e.key)).size, 2);
  assert.ok(crossing.every(e => e.time > ack.time));
  assert.ok(frames.some(([a,b]) => a[0] > b[0]));
  const zero = events.filter(e => e.key === 3);
  for (const mode of ['PRESS','SWITCH','BREAK','REENGAGE'])
    assert.ok(zero.some(e => e.mode === mode), mode);
  for (const e of zero.filter(e => e.target != null)) assert.ok(e.enemies.includes(e.target));
});

test('2v0 optical formation never fabricates enemies or starts a weave', async () => {
  const result = await experiment({ size: '2v0', seconds: 6 });
  assert.equal(result.actions.CROSS, 0);
  assert.ok(result.events.some(e => e.mode === 'SPREAD'));
  assert.ok(result.events.every(e => !e.tx && !e.enemies.length));
});

test('2v2 and 4v4 restrict every call to a teammate and cross without collisions', async () => {
  for (const size of ['2v2','4v4']) {
    const result = await experiment({ size, seconds: 21 });
    const friendly = key => key <= Number(size[0]);
    for (const e of result.events.filter(e => e.tx)) {
      assert.notEqual(e.key, e.to);
      assert.equal(friendly(e.key), friendly(e.to));
    }
    assert.ok(result.actions.CROSS >= 2);
    assert.equal(result.collisions, 0);
  }
});
