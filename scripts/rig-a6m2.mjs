import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { pathToFileURL } from 'node:url';
import { meshComponents, subsetPrimitive } from './aircraft-mesh-parts.mjs';

// Hinge locations are in the original baked mesh coordinates under NormalizedPivot.
const hinges = {
  rudder: [0, 0.97, 5.52],
  elevatorLeft: [-0.9, 0.18, 5.24],
  elevatorRight: [0.9, 0.18, 5.24],
  aileronLeft: [-3.78, -0.02, 0.85],
  aileronRight: [3.78, -0.02, 0.85],
  flapsLeft: [-1.45, -0.37, 1.07],
  flapsRight: [1.45, -0.37, 1.07],
  gearLeft: [-1.74, -0.21, -0.425],
  gearRight: [1.74, -0.21, -0.425],
  gearTail: [0, -0.12, 5.56],
};

function movingPart(min, max, count) {
  const side = min[0] < 0 ? 'Left' : 'Right';
  if (count === 206 && min[2] > 5.5) return 'rudder';
  if (count === 188 && min[2] > 5.2) return `elevator${side}`;
  if (count === 154 && min[2] > 0.59 && max[2] < 1.46) return `aileron${side}`;
  if (count === 38 && min[2] > 1 && max[2] < 1.75) return `flaps${side}`;
  if (count === 208 && min[2] > 5.66) return 'gearTail';

  // The main gear starts stowed in the wheel wells. Keep the wheel, strut
  // and its attached covers together as one assembly on each side.
  if (min[1] < -0.23 && min[2] > -0.74 && max[2] < 0 && min[0] * max[0] > 0
    && Math.max(Math.abs(min[0]), Math.abs(max[0])) < 1.79) {
    return count === 256 ? `gear${side}Wheel` : `gear${side}`;
  }
  return null;
}

export function rigA6M2(doc) {
  const root = doc.getRoot();
  const pivot = root.listNodes().find(node => node.getName() === 'NormalizedPivot');
  const parts = new Map();
  for (const name of ['Object_7', 'Object_8']) {
    const mesh = root.listNodes().find(node => node.getName() === name)?.getMesh();
    const [primitive] = mesh.listPrimitives();
    const { points, components } = meshComponents(primitive);
    const fixed = [];
    const moving = new Map();
    for (const vertices of components) {
      const coordinates = [0, 1, 2].map(axis => vertices.map(i => points[i][axis]));
      const key = movingPart(
        coordinates.map(values => Math.min(...values)),
        coordinates.map(values => Math.max(...values)),
        vertices.length / 3,
      );
      if (!key) {
        fixed.push(...vertices);
        continue;
      }
      if (!moving.has(key)) moving.set(key, []);
      moving.get(key).push(...vertices);
    }
    for (const [key, vertices] of moving) {
      if (!parts.has(key)) parts.set(key, doc.createMesh());
      parts.get(key).addPrimitive(subsetPrimitive(doc, primitive, vertices, hinges[key.replace(/Wheel$/, '')]));
    }
    mesh.addPrimitive(subsetPrimitive(doc, primitive, fixed)).removePrimitive(primitive);
    primitive.dispose();
  }
  for (const [key, offset] of Object.entries(hinges)) {
    const mesh = parts.get(key);
    if (!mesh) throw new Error(`Expected A6M2 geometry for ${key}`);
    const node = doc.createNode(`A6M2_${key}`).setTranslation(offset).setMesh(mesh);
    pivot.addChild(node);
    const wheel = parts.get(`${key}Wheel`);
    if (wheel) node.addChild(doc.createNode(`A6M2_${key}Wheel`).setMesh(wheel));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node scripts/rig-a6m2.mjs input.glb output.glb');
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(input);
  rigA6M2(doc);
  await doc.transform(prune({ keepLeaves: true }));
  await io.write(output, doc);
}
