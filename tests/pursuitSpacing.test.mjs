import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runPublishedScenario } from '../scripts/renderless-replay.mjs';

const catalogUrl = new URL('../catalog.json', import.meta.url);
const catalog = JSON.parse(readFileSync(catalogUrl));
const METERS_PER_DEGREE_LON_AT_28_19 = 111_320 * Math.cos(28.19 * Math.PI / 180);

for (const { suffix, count, gapM } of [
  { suffix: '', count: 8, gapM: 850 },
  { suffix: '-1v1', count: 1, gapM: 500 },
]) {
  const id = `pacific/scenario/f6f-vs-d3a-pursuit${suffix}`;
  test(`${id} starts matched lanes on a level course`, () => {
    const pin = catalog.addons.find(item => item.id === id);
    const bytes = readFileSync(new URL(pin.url, catalogUrl));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256);
    const { scenario } = JSON.parse(bytes);
    const friendly = scenario.formations.filter(item => item.faction === 'friendly');
    const hostile = scenario.formations.filter(item => item.faction === 'hostile');
    assert.equal(friendly.length, count);
    assert.equal(hostile.length, count);
    for (const [index, fighter] of friendly.entries()) {
      const bomber = hostile[index];
      assert.equal(fighter.count, 1);
      assert.equal(bomber.count, 1);
      assert.equal(fighter.start.latitude, bomber.start.latitude);
      for (const { start } of [fighter, bomber]) {
        assert.equal(start.altitudeM, 900);
        assert.equal(start.headingDeg, 90);
      }
      const longitudinalM = (bomber.start.longitude - fighter.start.longitude) * METERS_PER_DEGREE_LON_AT_28_19;
      assert.ok(Math.abs(longitudinalM - gapM) < 1);
      if (index > 0) {
        const lateralM = (friendly[index - 1].start.latitude - fighter.start.latitude) * 111_195;
        assert.ok(Math.abs(lateralM - 180) < 1);
      }
    }
  });
}

test('the wide pursuit opens with five seconds of stable level flight', {
  skip: !process.env.FLIGHT3D_CORE_DIR,
}, async () => {
  let minSpacingM = Infinity;
  let maxAltitudeDriftM = 0;
  let maxBankDeg = 0;
  const replay = await runPublishedScenario('pacific/scenario/f6f-vs-d3a-pursuit', {
    seconds: 5,
    onCombatReady(combat) {
      const update = combat.update.bind(combat);
      combat.update = (...args) => {
        const events = update(...args);
        for (const [index, aircraft] of combat.targets.entries()) {
          maxAltitudeDriftM = Math.max(maxAltitudeDriftM, Math.abs(aircraft.position.y - 900));
          const wing = aircraft.position.clone().set(1, 0, 0).applyQuaternion(aircraft.quaternion);
          maxBankDeg = Math.max(maxBankDeg, Math.abs(Math.asin(wing.y)) * 180 / Math.PI);
          for (const other of combat.targets.slice(index + 1)) {
            minSpacingM = Math.min(minSpacingM, aircraft.position.distanceTo(other.position));
          }
        }
        return events;
      };
    },
  });
  assert.deepEqual(replay.aliveByFaction, { friendly: 8, hostile: 8 });
  assert.equal(replay.roundsFired, 0);
  assert.ok(minSpacingM >= 170, `minimum spacing was ${minSpacingM} m`);
  assert.ok(maxAltitudeDriftM < 3, `maximum altitude drift was ${maxAltitudeDriftM} m`);
  assert.ok(maxBankDeg < 3, `maximum bank was ${maxBankDeg} degrees`);
});
