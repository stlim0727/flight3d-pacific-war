import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPack, scenarioByName } from '../scripts/renderless-replay.mjs';

test('only experimental presets opt into visual tactics', async () => {
  const { pack, unregister } = await loadPack();
  try {
    const ids = ['thach-weave-2v1', 'thach-weave-2v2', 'thach-weave-4v4'];
    assert.equal(pack.defaultScenario.id, 'midway-dogfight');
    for (const id of ids) {
      const scenario = scenarioByName(pack, id);
      assert.ok(scenario.spectator);
      for (const f of scenario.formations)
        assert.equal(f.pilotProfile.visualTactic, f.faction === 'friendly' ? 'thach-weave' : 'visual-engage');
    }
    for (const scenario of pack.scenarios.filter(s => !ids.includes(s.id)))
      assert.ok(!scenario.formations?.some(f => f.pilotProfile?.visualTactic));
  } finally { unregister(); }
});
