import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const aircraft = [
  {
    id: 'd3a1-val', faction: 'IJN', wingspan: 11.44, length: 10.30, model: 'assets/d3a-single.glb',
  },
  {
    id: 'sbd3-dauntless', faction: 'USN', wingspan: 12.50, length: 10.09, model: 'assets/sbd3-entity.glb',
  },
];

test('D3A1 and SBD-3 manifests publish the existing credited GLBs', async () => {
  const catalog = JSON.parse(await readFile(new URL('../catalog.json', import.meta.url)));
  for (const spec of aircraft) {
    const manifestPath = new URL(`../addons/pacific/aircraft/${spec.id}/addon.json`, import.meta.url);
    const manifest = JSON.parse(await readFile(manifestPath));
    const entry = catalog.addons.find(item => item.id === manifest.id);
    assert.ok(entry, `${spec.id} is in the catalog`);
    assert.ok(catalog.pack.lobby.playableAircraftIds.includes(manifest.id));
    assert.equal(entry.title.length > 0, true);
    assert.equal(manifest.aircraft.faction, spec.faction);
    assert.equal(manifest.aircraft.physics.wingspanM, spec.wingspan);
    assert.equal(manifest.aircraft.physics.lengthM, spec.length);
    assert.equal(manifest.license, 'CC-BY-4.0');

    const model = manifest.aircraft.model;
    assert.equal(model.url, '../../../../' + spec.model);
    const bytes = await readFile(new URL(model.url, manifestPath));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), model.sha256);
    assert.deepEqual(manifest.assets, [{ url: model.url, sha256: model.sha256 }]);

    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(bytes);
    assert.ok(doc.getRoot().listMeshes().length >= 3, `${spec.id} model has geometry`);
    const names = new Set(doc.getRoot().listNodes().map(node => node.getName()));
    assert.deepEqual(manifest.aircraft.controlBindings, {});
    assert.equal(manifest.aircraft.animation, undefined);
    assert.ok(names.size >= 3, `${spec.id} model has named nodes`);
  }
});
