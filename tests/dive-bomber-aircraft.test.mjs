import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const aircraft = [
  { id: 'd3a1-val', faction: 'IJN', wingspan: 11.44, length: 10.30 },
  { id: 'sbd3-dauntless', faction: 'USN', wingspan: 12.50, length: 10.09 },
];

function points(node) {
  const vertices = [];
  node.traverse(child => {
    const matrix = child.getWorldMatrix();
    for (const primitive of child.getMesh()?.listPrimitives() ?? []) {
      const position = primitive.getAttribute('POSITION');
      for (let i = 0; i < position.getCount(); i++) {
        const [x, y, z] = position.getElement(i, []);
        vertices.push([0, 1, 2].map(j =>
          x * matrix[j] + y * matrix[j + 4] + z * matrix[j + 8] + matrix[j + 12]));
      }
    }
  });
  return vertices;
}

function center(nodes, key) {
  const vertices = points(nodes.get(key));
  return [0, 1, 2].map(axis => {
    const values = vertices.map(point => point[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  });
}

test('D3A1 and SBD-3 manifests match rigged airframes', async () => {
  const catalog = JSON.parse(await readFile(new URL('../catalog.json', import.meta.url)));
  const catalogEntry = id => catalog.addons.find(entry => entry.id === id);
  const addonManifest = async id => {
    const entry = catalogEntry(id);
    assert.ok(entry, `${id} should be published in the catalog`);
    const bytes = await readFile(new URL('..' + (entry.url.startsWith('/') ? entry.url : '/' + entry.url), import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256,
      `${id} catalog checksum should match the manifest on disk`);
    return JSON.parse(bytes);
  };
  for (const spec of aircraft) {
    const manifest = await addonManifest(`pacific/aircraft/${spec.id}`);
    const manifestPath = new URL(`../addons/pacific/aircraft/${spec.id}/addon.json`, import.meta.url);
    assert.ok(catalog.pack.lobby.playableAircraftIds.includes(manifest.id));
    assert.equal(manifest.aircraft.faction, spec.faction);
    assert.equal(manifest.aircraft.physics.wingspanM, spec.wingspan);
    assert.equal(manifest.aircraft.physics.lengthM, spec.length);

    const model = manifest.aircraft.model;
    const bytes = await readFile(new URL(model.url, manifestPath));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), model.sha256);
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(bytes);
    const nodes = new Map(doc.getRoot().listNodes().map(node => [node.getName(), node]));
    const controls = manifest.aircraft.animation.controls;
    assert.ok(Object.values(controls).every(binding => nodes.has(binding.node)));
    const prop = nodes.get(controls.azimuth.node).getWorldTranslation();
    assert.ok(prop[2] < -4.8 && Math.abs(prop[0]) < 0.1, 'propeller at the nose');
    const gear = manifest.aircraft.physics.landingGear.contacts;
    for (const [key, index] of [['gear', 0], ['gearRight', 1]]) {
      const wheelNode = nodes.get(controls[key].node).listChildren()
        .find(child => /wheel/i.test(child.getName()));
      assert.ok(wheelNode, `wheel node for ${key}`);
      const wheel = wheelNode.listChildren().find(child => /hub/i.test(child.getName())) ?? wheelNode;
      const position = center(nodes, wheel.getName());
      console.log(spec.id, key, 'wheel center', position, 'contact', gear[index].localPos);
      assert.ok(Math.hypot(...position.map((value, axis) => value - ['x', 'y', 'z'].map(k => gear[index].localPos[k])[axis])) < 0.08,
        `${spec.id} ${key} wheel matches the landing contact`);
    }

    function pose(input, fraction) {
      for (const binding of Object.values(controls).filter(item => item.input === input)) {
        const [min, max] = binding.rangeDeg;
        const angle = (min + (max - min) * (binding.invert ? 1 - fraction : fraction)) * Math.PI / 180;
        const quaternion = [0, 0, 0, Math.cos(angle / 2)];
        quaternion['xyz'.indexOf(binding.axis)] = Math.sin(angle / 2);
        nodes.get(binding.node).setRotation(quaternion);
      }
    }
    const leftBefore = center(nodes, controls.aileronLeft.node)[1];
    const rightBefore = center(nodes, controls.aileronRight.node)[1];
    const flapsBefore = center(nodes, controls.flaps.node)[1];
    pose('aileron', 1);
    assert.ok(center(nodes, controls.aileronLeft.node)[1] - leftBefore < -0.02, 'left aileron deflects down');
    assert.ok(center(nodes, controls.aileronRight.node)[1] - rightBefore > 0.02, 'right aileron deflects up');
    const flapsRightBefore = center(nodes, controls.flapsRight.node)[1];
    pose('flapsIndex', 1);
    assert.ok(center(nodes, controls.flaps.node)[1] - flapsBefore < -0.05, 'left flap deflects down');
    assert.ok(center(nodes, controls.flapsRight.node)[1] - flapsRightBefore < -0.05, 'right flap deflects down');
    pose('flapsIndex', 0);
    assert.ok(Math.abs(center(nodes, controls.flaps.node)[1] - flapsBefore) < 0.01, 'left flap returns neutral');
    assert.ok(Math.abs(center(nodes, controls.flapsRight.node)[1] - flapsRightBefore) < 0.01, 'right flap returns neutral');

    const tail = center(nodes, `${spec.id === 'd3a1-val' ? 'D3A' : 'SBD3'}_gearTail_wheel`);
    const tailContact = gear.find(contact => contact.id === 'tail').localPos;
    assert.ok(Math.hypot(...tail.map((value, axis) => value - ['x', 'y', 'z'].map(key => tailContact[key])[axis])) < 0.1,
      `${spec.id} tail wheel matches the landing contact`);

    for (const [control, side] of [[controls.gear, 'left'], [controls.gearRight, 'right']]) {
      const node = nodes.get(control.node);
      const wheel = node.listChildren().find(child => /wheel/i.test(child.getName()));
      const wheelName = wheel.getName();
      node.setRotation([0, 0, 0, 1]);
      const deployed = center(nodes, wheelName);
      pose('gearState', 1);
      const retracted = center(nodes, wheelName);
      assert.ok(Math.hypot(...retracted.map((value, axis) => value - deployed[axis])) > 0.2,
        `${spec.id} ${side} gear retracts from the deployed position`);
    }
  }
});
