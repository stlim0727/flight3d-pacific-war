import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

function addon(kind, id) {
  return JSON.parse(readFileSync(new URL(`../addons/pacific/${kind}/${id}/addon.json`, import.meta.url)))[kind];
}

test('Pacific aircraft declare target durability, ignition chances and per-mount ballistics', () => {
  for (const [id, multiplier, fireChance, velocity] of [
    ['f6f-hellcat', 0.7, 0.05, 880], ['a6m2-zero', 1.4, 0.35, 600],
    ['sbd3-dauntless', 1, 0.15, 880], ['d3a1-val', 2.8, 0.3, 750],
  ]) {
    const aircraft = addon('aircraft', id);
    assert.equal(aircraft.damageMultiplier, multiplier);
    assert.equal(aircraft.fuelFireChance, fireChance);
    assert.equal(aircraft.weapons.guns[0].muzzleVelocityMps, velocity);
    assert.equal(aircraft.weapons.guns[0].gravityScale, id === 'a6m2-zero' ? 1.35 : 1);
  }
  const [cannon, mg] = addon('aircraft', 'a6m2-zero').weapons.guns;
  assert.equal(cannon.capacity, 120);
  assert.equal(mg.capacity, 1000);
  assert.equal(mg.roundsPerSecond, 25);
  assert.equal(mg.muzzleVelocityMps, 750);
  assert.equal(mg.gravityScale, 1);
  assert.equal(mg.damagePerHit / mg.integrity, 0.0089);
  assert.equal(mg.muzzleOffsets.length, 2);
});

test('Enterprise and Akagi batteries differ in gunner ballistics, interval and reach', () => {
  const settings = id => {
    const { gun, burstIntervalSec, rangeM } = addon('vessel', id).antiAir;
    return [gun.muzzleVelocityMps, gun.aimErrorDeg, gun.hitRadiusM, burstIntervalSec, rangeM];
  };
  assert.deepEqual(settings('usn-carrier'), [900, 0.15, 12, 0.5, 6000]);
  assert.deepEqual(settings('ijn-akagi-1942'), [880, 0.25, 11, 0.75, 4800]);
});

test('catalog hashes match the checked-in manifests', () => {
  const url = new URL('../catalog.json', import.meta.url);
  for (const { url: path, sha256 } of JSON.parse(readFileSync(url)).addons) {
    assert.equal(createHash('sha256').update(readFileSync(new URL(path, url))).digest('hex'), sha256, path);
  }
});
