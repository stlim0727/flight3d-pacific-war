import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Decompressed size cap per shipped GLB. Compressed payloads stay well below. */
const BUDGET_BYTES = {
  'assets/d3a-single.glb': 0.8e6,
  'assets/sbd3-entity.glb': 7e6,
  'addons/pacific/aircraft/a6m2-zero/assets/a6m2-zero.glb': 1.5e6,
  'addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb': 0.4e6,
  'addons/pacific/aircraft/f6f-hellcat/assets/f6f-cockpit.glb': 0.5e6,
  'addons/pacific/vessel/ijn-akagi-1942/assets/ijn-akagi-1942.glb': 13e6,
  'addons/pacific/vessel/usn-carrier/assets/usn-carrier.glb': 17e6,
};

function glbJson(path) {
  const bytes = readFileSync(resolve(root, path));
  const jsonLength = bytes.readUInt32LE(12);
  return { bytes, doc: JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) };
}

test('shipped GLBs stay inside their transfer budget', () => {
  for (const [path, budget] of Object.entries(BUDGET_BYTES)) {
    const { bytes } = glbJson(path);
    assert.ok(bytes.length <= budget, `${path} is ${(bytes.length / 1048576).toFixed(2)}MB, budget ${(budget / 1048576).toFixed(2)}MB`);
  }
});

test('shipped GLBs only use extensions three.js GLTFLoader decodes', () => {
  // GLTFLoader handles KHR_mesh_quantization, EXT_texture_webp and the
  // KHR_materials_* set; Draco/Meshopt/AVIF/KTX2 would need extra decoders.
  const allowed = /^(KHR_mesh_quantization|EXT_texture_webp|KHR_materials_[a-z_]+|KHR_texture_transform)$/;
  for (const path of Object.keys(BUDGET_BYTES)) {
    const { doc } = glbJson(path);
    for (const name of [...(doc.extensionsUsed ?? []), ...(doc.extensionsRequired ?? [])]) {
      assert.match(name, allowed, `${path} declares unsupported extension ${name}`);
    }
  }
});

test('hinged control nodes stay un-baked so animation bindings resolve', async () => {
  // Quantization bakes node transforms into vertices; these models must keep
  // their node graph identical to the manifests' `aircraft.animation` bindings.
  const cases = [
    ['addons/pacific/aircraft/f6f-hellcat', 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb'],
    ['addons/pacific/aircraft/a6m2-zero', 'addons/pacific/aircraft/a6m2-zero/assets/a6m2-zero.glb'],
  ];
  for (const [addonDir, model] of cases) {
    const manifest = JSON.parse(readFileSync(resolve(root, addonDir, 'addon.json'), 'utf8'));
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(readFileSync(resolve(root, model)));
    const names = new Set(doc.getRoot().listNodes().map(node => node.getName()));
    for (const binding of Object.values(manifest.aircraft.animation.controls)) {
      assert.ok(names.has(binding.node), `${model} is missing control node ${binding.node}`);
    }
    const primitives = doc.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives());
    for (const primitive of primitives) {
      const position = primitive.getAttribute('POSITION');
      assert.equal(position.getComponentType(), 5126, `${model} vertex positions stay float32`);
      const normal = primitive.getAttribute('NORMAL');
      if (!normal) continue;
      for (let i = 0; i < normal.getCount(); i++) {
        const [x, y, z] = normal.getElement(i, []);
        assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-3, `${model} keeps unit-length normals`);
      }
    }
  }
});