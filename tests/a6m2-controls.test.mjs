import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const directory = new URL('../addons/pacific/aircraft/a6m2-zero/', import.meta.url);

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

function boundsCenter(vertices) {
  return [0, 1, 2].map(axis => {
    const values = vertices.map(point => point[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  });
}

test('Zero rig moves hinged surfaces and retracts all three wheels', async () => {
  const manifest = JSON.parse(await readFile(new URL('addon.json', directory)));
  const bytes = await readFile(new URL('assets/a6m2-zero.glb', directory));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.aircraft.model.sha256);
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(bytes);
  const nodes = new Map(doc.getRoot().listNodes().map(node => [node.getName(), node]));
  const controls = manifest.aircraft.animation.controls;
  const gear = manifest.aircraft.physics.landingGear;
  assert.equal(gear.isFixed, false);
  assert.ok(Object.values(controls).every(binding => nodes.has(binding.node)));

  function pose(input, fraction) {
    for (const binding of Object.values(controls).filter(binding => binding.input === input)) {
      const [min, max] = binding.rangeDeg;
      const angle = (min + (max - min) * (binding.invert ? 1 - fraction : fraction)) * Math.PI / 180;
      const quaternion = [0, 0, 0, Math.cos(angle / 2)];
      quaternion['xyz'.indexOf(binding.axis)] = Math.sin(angle / 2);
      nodes.get(binding.node).setRotation(quaternion);
    }
  }

  const surfaceCenter = control => boundsCenter(points(nodes.get(controls[control].node)));
  const delta = (input, bindings, axis) => {
    const before = bindings.map(control => surfaceCenter(control)[axis]);
    pose(input, 1);
    return bindings.map((control, i) => surfaceCenter(control)[axis] - before[i]);
  };
  const [left, right] = delta('aileron', ['aileronLeft', 'aileronRight'], 1);
  assert.ok(left < -0.02 && right > 0.02, 'ailerons deflect oppositely');
  assert.ok(delta('elevator', ['elevator', 'elevatorRight'], 1).every(y => y > 0.02));
  assert.ok(delta('rudder', ['rudder'], 0)[0] > 0.02);
  assert.ok(delta('flapsIndex', ['flaps', 'flapsRight'], 1).every(y => y < -0.07));

  const wheels = ['A6M2_gearLeftWheel', 'A6M2_gearRightWheel', 'A6M2_gearTail']
    .map(name => nodes.get(name));
  pose('gearState', 1);
  const down = wheels.map(node => boundsCenter(points(node)));
  down.forEach((center, i) => {
    const { x, y, z } = gear.contacts[i].localPos;
    assert.ok(Math.hypot(center[0] - x, center[1] - y, center[2] - z) < 0.06);
  });
  pose('gearState', 0);
  const up = wheels.map(node => boundsCenter(points(node)));
  assert.ok(up.slice(0, 2).every((center, i) => center[1] > down[i][1] + 1));
  assert.ok(up[2][1] > down[2][1] + 0.3);
  assert.ok(up.slice(0, 2).every((center, i) => Math.abs(center[0]) < Math.abs(down[i][0]) - 1));
  pose('gearState', 1);
  assert.deepEqual(wheels.map(node => boundsCenter(points(node))), down);
});
