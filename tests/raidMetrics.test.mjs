import assert from 'node:assert/strict';
import test from 'node:test';
import { flyRaid } from './helpers/raidHarness.mjs';

test('reject frame rates that cannot sample at 5 Hz', async () => {
  await assert.rejects(flyRaid('carrier-defense', { fps: 24, seed: 72 }), /FPS/);
});

const skip = !process.env.FLIGHT3D_CORE_DIR && !process.env.FLIGHT3D_MODELLED_AA;
test('measure both published raid starts without replacing their objectives', { skip }, async () => {
  for (const fps of [30, 60]) {
    const options = { seed: 73, fps, durationSec: 2 };
    const defense = await flyRaid('carrier-defense', options);
    assert.equal(defense.status, 'active');
    assert.equal(defense.hull, null);
    assert.equal(defense.metrics.gun.pilots, 16);
    assert.ok(defense.metrics.chase.maxSec > 0);
    const deck = await flyRaid('enterprise-deck-scramble', options);
    assert.equal(deck.status, 'active');
    assert.ok(deck.hull > 0);
    assert.ok(deck.metrics.gun.pilots > 0);
    for (const run of [defense, deck]) {
      assert.equal(run.contacts, 0);
      assert.equal(run.metrics.contacts.total, run.contacts);
      assert.ok(Array.isArray(run.log));
    }
  }
});
