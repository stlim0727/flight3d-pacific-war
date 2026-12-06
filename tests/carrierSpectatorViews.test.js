import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

for (const id of ['carrier-defense', 'enterprise-deck-scramble']) {
  test(`${id} offers a spectator view on the Enterprise tower`, () => {
    const manifestUrl = new URL(`../addons/pacific/scenario/${id}/addon.json`, import.meta.url);
    const { scenario } = JSON.parse(readFileSync(manifestUrl));
    const enterprise = scenario.vessels.find(vessel => vessel.vesselId === 'usn-carrier');

    assert.equal(scenario.spectator, true);
    assert.ok(enterprise);
    const tower = scenario.spectatorViews?.find(view => view.label === 'CV-6 Tower');
    assert.equal(tower?.kind, 'vessel');
    assert.equal(tower.vesselId, enterprise.id);
  });
}
