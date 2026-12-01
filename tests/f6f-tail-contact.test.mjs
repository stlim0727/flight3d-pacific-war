import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Hellcat declares body support points that keep the tail wheel off the deck', async () => {
  const manifest = JSON.parse(await readFile(new URL('../addons/pacific/aircraft/f6f-hellcat/addon.json', import.meta.url)));
  const gear = manifest.aircraft.physics.landingGear;
  const tailWheel = gear.contacts.find(contact => contact.id === 'tail');
  const tailBody = gear.bodySupportPoints.find(point => point.id === 'tail');
  assert.ok(tailWheel, 'tail wheel is declared');
  assert.ok(tailBody, 'tail body support is declared');
  assert.ok(tailBody.position[1] > tailWheel.localPos.y,
    'tail body support must sit above the wheel hub');
  assert.ok(tailBody.position[1] <= tailWheel.localPos.y + 0.5,
    'tail body support must not be high enough to visibly bury the tail');
});
