import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('addons/pacific/aircraft/f6f-hellcat/addon.json', root)));
const eye = [0, 1.34, -1.05];
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

function matrices(node) {
  return node.getWorldMatrix();
}

function transform(point, matrix) {
  // glTF is Y-up: node matrices map asset coordinates to that frame.
  const gltf = [
    point[0] * matrix[0] + point[1] * matrix[4] + point[2] * matrix[8] + matrix[12],
    point[0] * matrix[1] + point[1] * matrix[5] + point[2] * matrix[9] + matrix[13],
    point[0] * matrix[2] + point[1] * matrix[6] + point[2] * matrix[10] + matrix[14],
  ];
  return [gltf[0], gltf[1], gltf[2]];
}

async function loadDocument(relative) {
  const bytes = await readFile(new URL(relative, root));
  const document = await io.readBinary(bytes);
  return { bytes, document };
}

function collectGeometry(document) {
  const vertices = [];
  let triangles = 0;
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const matrix = matrices(node);
    for (const primitive of mesh.listPrimitives()) {
      const positions = primitive.getAttribute('POSITION');
      const normals = primitive.getAttribute('NORMAL');
      assert.ok(positions, `${node.getName()} has POSITION`);
      assert.ok(normals, `${node.getName()} has NORMAL`);
      assert.equal(normals.getCount(), positions.getCount());
      const material = primitive.getMaterial();
      assert.ok(material, `${node.getName()} has a material`);
      if (material?.getBaseColorTexture()) {
        assert.ok(primitive.getAttribute('TEXCOORD_0'), `${node.getName()} has TEXCOORD_0 for its texture`);
      }
      for (let index = 0; index < positions.getCount(); index++) {
        const point = positions.getElement(index, []);
        const normal = normals.getElement(index, []);
        assert.ok(point.every(Number.isFinite), 'position is finite');
        assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-3, 'normal is unit length');
        vertices.push(transform(point, matrix));
      }
      const indices = primitive.getIndices();
      const count = indices?.getCount() ?? positions.getCount();
      assert.equal(count % 3, 0, 'triangle list is complete');
      triangles += count / 3;
    }
  }
  return { vertices, triangles };
}

function bounds(vertices) {
  return [0, 1, 2].map(axis => [
    Math.min(...vertices.map(point => point[axis])),
    Math.max(...vertices.map(point => point[axis])),
  ]);
}

test('F6F cockpit GLB checksum, materials, bounds and forward sightline', async () => {
  const bytes = await readFile(new URL('addons/pacific/aircraft/f6f-hellcat/assets/f6f-cockpit.glb', root));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.aircraft.cockpit.sha256);
  assert.equal(manifest.aircraft.cockpit.showExterior, true, 'interior relies on the exterior airframe');
  assert.ok(manifest.assets.some(asset => asset.url === manifest.aircraft.cockpit.url
    && asset.sha256 === manifest.aircraft.cockpit.sha256), 'cockpit is checksum-pinned in assets[]');

  const { document } = await loadDocument('addons/pacific/aircraft/f6f-hellcat/assets/f6f-cockpit.glb');
  const { vertices, triangles } = collectGeometry(document);
  assert.ok(triangles >= 1000 && triangles <= 10000, `triangle count ${triangles} in [1000, 10000]`);

  const materials = document.getRoot().listMaterials();
  assert.ok(materials.some(material => material.getName() === 'usn-zinc-chromate-green'));
  assert.ok(materials.some(material => material.getName() === 'matte-black-panel'));
  assert.ok(materials.some(material => material.getName() === 'gunmetal'));
  for (const material of materials) {
    const metallic = material.getMetallicFactor();
    const roughness = material.getRoughnessFactor();
    assert.ok(metallic >= 0 && metallic <= 0.8, `${material.getName()} is satin/matte`);
    assert.ok(roughness >= 0.15 && roughness <= 1, `${material.getName()} has usable roughness`);
  }
  assert.ok(materials.some(material => material.getBaseColorTexture()), 'procedural dial textures are baked in');

  const [[minX, maxX], [minY, maxY], [minZ, maxZ]] = bounds(vertices);
  assert.ok(minX >= -0.58 && maxX <= 0.58, `cockpit width ${minX}..${maxX} fits the fuselage tub`);
  assert.ok(minY >= -0.25 && maxY <= 1.13, `cockpit height ${minY}..${maxY} stays below the windshield sill`);
  assert.ok(minZ >= -1.84 && maxZ <= 1.24, `cockpit depth ${minZ}..${maxZ} stays inside the hull`);

  // No geometry may bridge the eye position or the forward sightline above
  // the instrument panel: the reflector combiner stays below the horizon.
  const sightline = vertices.filter(point =>
    Math.abs(point[0]) <= 0.12 && point[2] <= eye[2] + 0.05 && point[2] >= -1.83);
  assert.ok(sightline.length > 0, 'forward sightline region has geometry to inspect');
  assert.ok(sightline.every(point => point[1] < eye[1] - 0.15),
    'nothing intrudes into the captain’s forward sightline');
  assert.ok(vertices.every(point => Math.hypot(...[0, 1, 2].map(axis => point[axis] - eye[axis])) > 0.14),
    'no interior geometry intersects the captain eye position');

  const { document: airframe } = await loadDocument('addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb');
  const hull = collectGeometry(airframe);
  assert.ok(hull.vertices.length > 1000 && hull.vertices.length !== vertices.length,
    'exterior reference remains a separate asset');
  assert.ok(maxY <= 1.13, 'no cockpit geometry reaches the exterior canopy sill');
});
