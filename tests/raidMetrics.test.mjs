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

test('add-on strikes count separately from historical fighter opportunities', async () => {
  const { createRaidMetrics } = await import('./helpers/raidMetrics.mjs');
  const m = createRaidMetrics();
  const own = { id: 1, alive: true, faction: 'friendly', position: { x: 0, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 }, velocity: { x: 0, y: 0, z: 0 },
    dogfight: { mode: 'engage', contact: { key: 2 } } };
  const bomber = { ...own, id: 2, faction: 'hostile', dogfight: null, position: { x: 0, y: 0, z: -200 } };
  for (let i = 1; i <= 5; i++) {
    if (i === 4) own.dogfight.contact.key = 3;
    m.sample([own, bomber], i / 5);
  }
  m.events([{ type: 'damage', source: 'gun' }, { type: 'damage', source: 'antiAir' }], [], 1);
  const { gun, chase } = m.summary();
  assert.equal(gun.opportunities, 0);
  assert.equal(gun.allOpportunities, 1);
  assert.equal(gun.gunDamageEvents, 1);
  assert.equal(chase.sameTargetMaxSec, 0.6);
});

// Explicit opt-in: these runs are much longer than the integration smoke test.
test('Enterprise raids stay contact-free and agree on scenario outcomes across FPS', {
  skip: process.env.RAID_MATRIX !== '1', timeout: 3600000,
}, async () => {
  for (const id of ['carrier-defense', 'enterprise-deck-scramble']) {
    for (let seed = 72; seed <= 95; seed++) {
      const outcomes = [];
      for (const fps of [30, 60]) {
        const { status, log, hull, contacts, metrics } = await flyRaid(id, { fps, seed });
        const label = id + ' seed ' + seed + ' at ' + fps + ' FPS';
        assert.ok(metrics.gun.pilots > 0, label);
        assert.equal(contacts, 0, label);
        outcomes.push({ status, log, hull });
      }
      assert.deepEqual(outcomes[0], outcomes[1], id + ' seed ' + seed);
    }
  }
});
