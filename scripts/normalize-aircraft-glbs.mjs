import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, metalRough, prune, transformPrimitive, weld } from '@gltf-transform/functions';

const SRC_DIR = path.join(process.env.HOME, 'fff/pacific');
const ROOT_DIR = process.cwd();
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const TARGETS = [
  {
    src: 'a6m2_reisen_war_thunder.glb',
    out: 'addons/pacific/aircraft/a6m2-zero/assets/a6m2-zero.glb',
    wingspanM: 12.0,
    // Source nose points +Z; yaw 180 degrees so the engine's forward axis is -Z.
    rotation: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1],
    propNode: 'A6M2_Propeller',
    propOffset: [0, 0, -4.2],
    createPropNode: 'A6M2_Propeller',
  },
  {
    src: 'f6f.glb',
    out: 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb',
    wingspanM: 13.06,
    // Derived from the primary airframe's propeller, rudder, and wing nodes.
    alignment: 'f6f',
    removePattern: /\.00\d_|GroundPlane|Object_88/i,
    removeEmptyPropNode: 'F6F_Propellor_20',
    localizePropMesh: 'F6F_Propellor_20',
    localizePropHub: [0.11661842713612912, 0.27736035953549776, -0.10824334557374678],
  },
];

function matrixOf(node) {
  const translation = node.getTranslation();
  const rotation = node.getRotation();
  const scale = node.getScale();
  const [x, y, z, w] = rotation;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  const [sx, sy, sz] = scale;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    translation[0], translation[1], translation[2], 1,
  ];
}

function transformPoint(matrix, xyz) {
  return [
    matrix[0] * xyz[0] + matrix[4] * xyz[1] + matrix[8] * xyz[2] + matrix[12],
    matrix[1] * xyz[0] + matrix[5] * xyz[1] + matrix[9] * xyz[2] + matrix[13],
    matrix[2] * xyz[0] + matrix[6] * xyz[1] + matrix[10] * xyz[2] + matrix[14],
  ];
}

function multiply(out, a, b) {
  const result = new Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let value = 0;
      for (let k = 0; k < 4; k++) value += a[k * 4 + row] * b[column * 4 + k];
      result[column * 4 + row] = value;
    }
  }
  out.splice(0, 16, ...result);
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function subtract(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function normalize(v) {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function parentNode(node) {
  return node.listParents().find(parent => typeof parent.getTranslation === 'function' && typeof parent.listChildren === 'function');
}
function nodeWorldMatrix(node) {
  const chain = [];
  for (let current = node; current; current = parentNode(current)) chain.unshift(current);
  let result = matrixOf(chain.shift());
  for (const item of chain) { const next = new Array(16); multiply(next, result, matrixOf(item)); result = next; }
  return result;
}
function nodeWorldPosition(node) {
  return [nodeWorldMatrix(node)[12], nodeWorldMatrix(node)[13], nodeWorldMatrix(node)[14]];
}
function deriveF6FAlignment(doc) {
  const nodes = doc.getRoot().listNodes();
  const find = name => {
    const node = nodes.find(item => item.getName() === name);
    if (!node) throw new Error(`cannot derive F6F alignment: missing ${name}`);
    return node;
  };
  const propNode = find('F6F_Propellor_20');
  const propMatrix = nodeWorldMatrix(propNode);
  const origin = [propMatrix[12], propMatrix[13], propMatrix[14]];
  const forward = normalize(transformPoint(propMatrix, [1, 0, 0]).map((value, index) => value - origin[index]));
  const wingLeft = nodeWorldPosition(find('F6F_Wing_Flap_L_16'));
  const wingRight = nodeWorldPosition(find('F6F_Wing_Flap_R_18'));
  const wingAxis = normalize(subtract(wingRight, wingLeft));
  const dot = wingAxis.reduce((sum, value, index) => sum + value * forward[index], 0);
  let right = normalize(subtract(wingAxis, forward.map(value => value * dot)));
  let up = normalize(cross(right, forward));
  if (up[1] < 0) { up = up.map(value => -value); right = right.map(value => -value); }
  const rotation = [
    right[0], up[0], -forward[0], 0,
    right[1], up[1], -forward[1], 0,
    right[2], up[2], -forward[2], 0,
    0, 0, 0, 1,
  ];
  const alignedForward = transformPoint(rotation, forward);
  console.log(`F6F prop-shaft alignment: forward ${forward.map(v => v.toFixed(4))}, yaw ${(Math.atan2(forward[0], -forward[2]) * 180 / Math.PI).toFixed(3)} deg, pitch ${(Math.asin(forward[1]) * 180 / Math.PI).toFixed(3)} deg -> ${alignedForward.map(v => v.toFixed(4))}`);
  return rotation;
}

function bakeWorldTransform(node, parentWorld) {
  const world = [...parentWorld];
  multiply(world, parentWorld, matrixOf(node));
  const mesh = node.getMesh();
  if (mesh && world.some((value, index) => Math.abs(value - IDENTITY[index]) > 1e-8)) {
    for (const prim of mesh.listPrimitives()) transformPrimitive(prim, world);
  }
  node.setTranslation([0, 0, 0]);
  node.setRotation([0, 0, 0, 1]);
  node.setScale([1, 1, 1]);
  for (const child of node.listChildren()) bakeWorldTransform(child, world);
}

function removeMatching(root, pattern) {
  for (const node of [...root.listNodes()]) {

    if (!pattern.test(node.getName() ?? '')) continue;
    for (const child of [...node.listChildren()]) node.removeChild(child);
    for (const parent of [...node.listParents()]) {
      if (typeof parent.removeChild === 'function') parent.removeChild(node);
    }
    node.dispose();
  }
}

function removeEmptyNode(root, name) {
  for (const node of root.listNodes()) {
    if (node.getName() !== name || node.getMesh() || node.listChildren().length > 0) continue;
    for (const parent of node.listParents()) {
      if (typeof parent.removeChild === 'function') parent.removeChild(node);
    }
    node.dispose();
  }
}

function localizePropMesh(root, name, hub) {
  const pivot = root.listNodes().find(node => node.getName() === name && node.listChildren().some(child => child.getMesh()));
  if (!pivot) throw new Error(`cannot localize propeller mesh: missing ${name}`);
  const translation = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -hub[0], -hub[1], -hub[2], 1];
  for (const child of pivot.listChildren()) {
    const mesh = child.getMesh();
    if (mesh) for (const prim of mesh.listPrimitives()) transformPrimitive(prim, translation);
  }
}

function vertexBounds(doc) {
  const minimum = [Infinity, Infinity, Infinity];
  const maximum = [-Infinity, -Infinity, -Infinity];
  const point = [0, 0, 0];
  const visit = node => {
    const mesh = node.getMesh();
    if (mesh) {
      for (const prim of mesh.listPrimitives()) {
        const position = prim.getAttribute('POSITION');
        if (!position) continue;
        for (let index = 0; index < position.getCount(); index++) {
          position.getElement(index, point);
          for (let axis = 0; axis < 3; axis++) {
            minimum[axis] = Math.min(minimum[axis], point[axis]);
            maximum[axis] = Math.max(maximum[axis], point[axis]);
          }
        }
      }
    }
    for (const child of node.listChildren()) visit(child);
  };
  for (const node of doc.getRoot().listNodes()) {
    if (!node.getParentNode?.()) visit(node);
  }
  return { minimum, maximum };
}

for (const job of TARGETS) {
  const doc = await io.read(path.join(SRC_DIR, job.src));
  await doc.transform(metalRough(), dedup(), weld(), prune());
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (job.removePattern) {
    removeMatching(root, job.removePattern);
    await doc.transform(prune());
  }
  if (job.removeEmptyPropNode) removeEmptyNode(root, job.removeEmptyPropNode);
  const rotation = job.alignment === 'f6f' ? deriveF6FAlignment(doc) : job.rotation;
  for (const child of scene.listChildren()) bakeWorldTransform(child, rotation);
  for (const node of root.listNodes()) {
    if (node.getMesh()) node.setTranslation([0, 0, 0]);
  }
  const { minimum, maximum } = vertexBounds(doc);
  const center = minimum.map((value, index) => (value + maximum[index]) / 2);
  const span = maximum[0] - minimum[0];
  const scale = job.wingspanM / span;
  const wrapper = doc.createNode('NormalizedRoot');
  wrapper.setTranslation([0, 0, 0]);
  wrapper.setScale([scale, scale, scale]);
  const pivot = doc.createNode('NormalizedPivot');
  const centered = center.map(value => -value);
  pivot.setTranslation(centered);
  for (const child of scene.listChildren()) pivot.addChild(child);
  wrapper.addChild(pivot);
  scene.addChild(wrapper);
  if (job.localizePropMesh) localizePropMesh(root, job.localizePropMesh, job.localizePropHub);
  if (job.createPropNode) {
    const prop = doc.createNode(job.createPropNode);
    prop.setTranslation(job.propOffset);
    wrapper.addChild(prop);
  }
  const output = path.join(ROOT_DIR, job.out);
  await io.write(output, doc);
  console.log(`Normalized ${job.src} -> ${job.out}`);
}
