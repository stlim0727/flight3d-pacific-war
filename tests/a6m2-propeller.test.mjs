import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const directory = new URL('../addons/pacific/aircraft/a6m2-zero/', import.meta.url);

function worldVertices(node) {
  const matrix = node.getWorldMatrix();
  return node.getMesh().listPrimitives().flatMap(primitive => {
    const position = primitive.getAttribute('POSITION');
    return Array.from({ length: position.getCount() }, (_, index) => {
      const [x, y, z] = position.getElement(index, []);
      return [0, 1, 2].map(i =>
        matrix[i] * x + matrix[i + 4] * y + matrix[i + 8] * z + matrix[i + 12]);
    });
  });
}

test('published Zero spins its original nose propeller while the tail stays fixed', async () => {
  const asset = await readFile(new URL('assets/a6m2-zero.glb', directory));
  const manifestBytes = await readFile(new URL('addon.json', directory));
  const manifest = JSON.parse(manifestBytes);
  const catalog = JSON.parse(await readFile(new URL('../catalog.json', import.meta.url)));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(asset), manifest.aircraft.model.sha256);
  assert.equal(hash(asset), manifest.assets[0].sha256);
  assert.equal(hash(manifestBytes), catalog.addons.find(entry => entry.id === manifest.id).sha256);

  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(asset);
  const binding = manifest.aircraft.animation.controls.azimuth;
  assert.equal(binding.node, manifest.aircraft.controlBindings.azimuth);
  assert.equal(binding.axis, 'z');
  assert.equal(binding.continuous, true);
  const scene = doc.getRoot().getDefaultScene();
  const moving = [];
  const fixed = [];
  let propeller;
  scene.traverse(node => {
    if (node.getName() === binding.node) {
      assert.equal(propeller, undefined, 'one propeller binding');
      propeller = node;
    }
    if (!node.getMesh()) return;
    let ancestor = node;
    while (ancestor && ancestor.getName() !== binding.node) ancestor = ancestor.getParentNode();
    (ancestor ? moving : fixed).push(node);
  });

  assert.ok(propeller, 'propeller node is in the scene');
  const [hubX, hubY, hubZ] = propeller.getWorldTranslation();
  assert.ok(Math.abs(hubX) < 0.01 && hubZ < -4 && hubZ > -4.5, 'hub sits on the nose');
  const atRest = moving.flatMap(worldVertices);
  assert.ok(atRest.length > 0 && atRest.every(([, , z]) => z < -4), 'only nose geometry spins');
  assert.equal(moving.reduce((count, node) => count + node.getMesh().listPrimitives()
    .reduce((sum, primitive) => sum + primitive.getIndices().getCount() / 3, 0), 0), 598);

  const stationary = fixed.flatMap(worldVertices);
  assert.ok(stationary.some(([, y, z]) => z > 4 && y > 1), 'tail is present');
  assert.ok(stationary.every(([x, y, z]) => z > -4.15 || Math.hypot(x - hubX, y - hubY) < 0.6),
    'there are no fixed blades in the propeller plane');

  propeller.setRotation([0, 0, Math.SQRT1_2, Math.SQRT1_2]);
  const rotated = moving.flatMap(worldVertices);
  for (const [index, [x, y, z]] of atRest.entries()) {
    const [nextX, nextY, nextZ] = rotated[index];
    assert.ok(Math.abs(nextX - (hubX - (y - hubY))) < 1e-6);
    assert.ok(Math.abs(nextY - (hubY + (x - hubX))) < 1e-6);
    assert.ok(Math.abs(nextZ - z) < 1e-6);
  }
  assert.deepEqual(fixed.flatMap(worldVertices), stationary);
});
