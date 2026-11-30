import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { pathToFileURL } from 'node:url';

// Hinge locations from the original GLB in normalized aircraft metres.
const hinges = [
  ['F6F_Tail_Flap_L_14', [-0.9245, 0.2882, 4.208]],
  ['F6F_Tail_Flap_R_15', [0.9245, 0.2882, 4.208]],
  ['F6F_Rudder_13', [0, 0.8758, 4.4753]],
  ['F6F_Wing_Flap_L_16', [-5.2044, 0.0945, -1.0192]],
  ['F6F_Wing_Flap_R_18', [5.2044, 0.0945, -1.0192]],
  ['F6F_Gear_L_1_7', [-1.1224, -0.4496, -2.011]],
  ['F6F_Gear_R_1_10', [1.1224, -0.4496, -2.011]],
  ['F6F_Gear_B_4', [0, -0.4909, 3.2715]],
  ['F6F_Flap_L_1', [-1.1216, -0.5205, -2.1263]],
  ['F6F_Flap_R_2', [1.1216, -0.5205, -2.1263]],
  ['F6F_Flap_B_0', [0, -0.52, 3.22]],
  ['F6F_Wheel_L_5', [-1.1749, -1.8978, -2.0857]],
  ['F6F_Wheel_R_8', [1.1749, -1.8978, -2.0857]],
];

function addHinge(doc, node, point, direction = [1, 0, 0]) {
  const name = node.getName();
  const parent = node.getParentNode();
  const scale = parent.getWorldScale()[0];
  const pivot = point.map((value, axis) => (value - parent.getWorldTranslation()[axis]) / scale);
  const length = Math.hypot(...direction);
  const [x, y, z] = direction.map(value => value / length);
  // Shortest rotation from +X to the hinge line.
  const w = Math.sqrt((1 + x) / 2);
  const alignment = [0, -z / (2 * w), y / (2 * w), w];
  const inverse = [0, -alignment[1], -alignment[2], w];
  const frame = doc.createNode(`${name}_HingeFrame`).setTranslation(pivot).setRotation(alignment);
  const hinge = doc.createNode(name);
  const neutral = doc.createNode(`${name}_Neutral`).setRotation(inverse);
  node.setName(`${name}_Part`).setTranslation(pivot.map(value => -value));
  parent.removeChild(node).addChild(frame);
  frame.addChild(hinge);
  hinge.addChild(neutral);
  neutral.addChild(node);
}

function splitFlap(doc, wingMesh, side) {
  const node = wingMesh.getParentNode();
  const mesh = wingMesh.getMesh();
  const [primitive] = mesh.listPrimitives();
  const positions = primitive.getAttribute('POSITION');
  const indices = primitive.getIndices();
  const matrix = wingMesh.getWorldMatrix();
  const flap = [];
  const wing = [];
  for (let i = 0; i < indices.getCount(); i += 3) {
    const triangle = [0, 1, 2].map(offset => indices.getScalar(i + offset));
    const points = triangle.map(index => positions.getElement(index, [])
      .map((value, axis) => value * matrix[axis * 5] + matrix[12 + axis]));
    // The lower skin's two inboard trailing-edge faces form the split flap.
    const isFlap = points.some(([x, y, z]) => Math.abs(Math.abs(x) - 4.28) < 0.02
      && Math.abs(y + 0.08) < 0.02 && Math.abs(z + 0.91) < 0.02)
      && points.some(([x, y, z]) => Math.abs(Math.abs(x) - 1.72) < 0.02
      && Math.abs(y + 0.34) < 0.02 && Math.abs(z) < 0.02)
      && points.every(([x, , z]) => Math.abs(x) < 4.39 && z > -0.93);
    (isFlap ? flap : wing).push(...triangle);
  }
  if (flap.length !== 6) throw new Error(`Expected two split flap faces on ${wingMesh.getName()}`);

  function subset(vertices) {
    const used = [...new Set(vertices)];
    const remap = new Map(used.map((old, index) => [old, index]));
    const result = doc.createPrimitive().setMaterial(primitive.getMaterial())
      .setIndices(doc.createAccessor().setArray(new Uint16Array(vertices.map(index => remap.get(index)))));
    for (const semantic of primitive.listSemantics()) {
      const source = primitive.getAttribute(semantic);
      const attribute = doc.createAccessor().setType(source.getType())
        .setNormalized(source.getNormalized())
        .setArray(new (source.getArray().constructor)(used.length * source.getElementSize()));
      used.forEach((index, target) => attribute.setElement(target, source.getElement(index, [])));
      result.setAttribute(semantic, attribute);
    }
    return result;
  }
  const flapPrimitive = subset(flap);
  mesh.addPrimitive(subset(wing)).removePrimitive(primitive);
  primitive.dispose();
  const part = doc.createNode(side < 0 ? 'F6F_SplitFlap_L' : 'F6F_SplitFlap_R')
    .setMesh(doc.createMesh().addPrimitive(flapPrimitive));
  node.addChild(part);
  addHinge(doc, part, [side * 4.28, -0.08, -0.91], [2.39, side * 0.34, -side * 0.27]);
}

export function rigF6F(doc) {
  const nodes = new Map(doc.getRoot().listNodes().map(node => [node.getName(), node]));
  splitFlap(doc, nodes.get('Object_36'), -1);
  splitFlap(doc, nodes.get('Object_40'), 1);
  for (const [name, point] of hinges.toReversed()) addHinge(doc, nodes.get(name), point);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node scripts/rig-f6f.mjs input.glb output.glb');
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(input);
  rigF6F(doc);
  await doc.transform(prune({ keepLeaves: true }));
  await io.write(output, doc);
}
