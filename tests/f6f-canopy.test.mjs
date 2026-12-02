import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshComponents } from '../scripts/aircraft-mesh-parts.mjs';
import { fixF6FCanopy } from '../scripts/fix-f6f-canopy.mjs';

const directory = new URL('../addons/pacific/aircraft/f6f-hellcat/', import.meta.url);

// Plane Π from scripts/fix-f6f-canopy.mjs: B0=(0, 1.132, -1.833), T0=(0, 1.522, -1.425).
const B0 = [0, 1.132, -1.833];
const U_VEC = [0, 1.522 - 1.132, -1.425 - (-1.833)];
const H0 = Math.hypot(...U_VEC);
const N_HAT = [0, U_VEC[2] / H0, -U_VEC[1] / H0];

function worldPositions(node) {
  const m = node.getWorldMatrix();
  const prim = node.getMesh().listPrimitives()[0];
  const pos = prim.getAttribute('POSITION');
  const norm = prim.getAttribute('NORMAL');
  const uv0 = prim.getAttribute('TEXCOORD_0');
  const uv1 = prim.getAttribute('TEXCOORD_1');
  const idx = prim.getIndices();
  const pts = [];
  const norms = [];
  for (let i = 0; i < pos.getCount(); i++) {
    const [x, y, z] = pos.getElement(i, []);
    pts.push([
      x * m[0] + y * m[4] + z * m[8] + m[12],
      x * m[1] + y * m[5] + z * m[9] + m[13],
      x * m[2] + y * m[6] + z * m[10] + m[14],
    ]);
    norms.push(norm.getElement(i, []));
  }
  return { prim, pts, norms, uv0, uv1, idx };
}

function signedPlaneDist(p) {
  return (p[0] - B0[0]) * N_HAT[0]
    + (p[1] - B0[1]) * N_HAT[1]
    + (p[2] - B0[2]) * N_HAT[2];
}

test('Hellcat canopy has flat raked armored front pane, valid attributes, and no brow protrusion', async () => {
  const manifest = JSON.parse(await readFile(new URL('addon.json', directory)));
  const bytes = await readFile(new URL('assets/f6f-hellcat.glb', directory));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.aircraft.model.sha256);

  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(bytes);
  const nodes = new Map(doc.getRoot().listNodes().map(n => [n.getName(), n]));

  const glassNode = nodes.get('Object_26');
  const frameNode = nodes.get('Object_28');
  assert.ok(glassNode && frameNode, 'Object_26 and Object_28 exist');
  const glassMat = glassNode.getMesh().listPrimitives()[0].getMaterial();
  assert.ok(glassMat && glassMat.getBaseColorFactor()[3] <= 0.25, 'canopy glass stays clear (alpha <= 0.25)');

  // 1. Validate glass attributes, bounds, normals, and outward triangle winding.
  const glass = worldPositions(glassNode);
  assert.ok(glass.uv0, 'Object_26 has TEXCOORD_0');
  for (let i = 0; i < glass.pts.length; i++) {
    const p = glass.pts[i];
    const n = glass.norms[i];
    const u = glass.uv0.getElement(i, []);
    assert.ok(p.every(Number.isFinite) && n.every(Number.isFinite) && u.every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-3, 'glass normal is unit length');
    assert.ok(Math.abs(p[0]) <= 0.50, `glass x in bounds: ${p[0]}`);
    assert.ok(p[1] >= 0.80 && p[1] <= 1.62, `glass y in bounds: ${p[1]}`);
    assert.ok(p[2] >= -1.95 && p[2] <= -0.63, `glass z in bounds: ${p[2]}`);
  }
  for (let t = 0; t < glass.idx.getCount(); t += 3) {
    const ia = glass.idx.getScalar(t);
    const ib = glass.idx.getScalar(t + 1);
    const ic = glass.idx.getScalar(t + 2);
    assert.ok(ia < glass.pts.length && ib < glass.pts.length && ic < glass.pts.length);
    const pa = glass.pts[ia], pb = glass.pts[ib], pc = glass.pts[ic];
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const na = glass.norms[ia];
    assert.ok(cx * na[0] + cy * na[1] + cz * na[2] >= -1e-6, 'glass triangle winding matches outward normal');
  }

  // Front armored glass vertices in |x| <= 0.14, y >= 1.18, z <= -1.43 must be coplanar within < 5 mm.
  const frontGlass = glass.pts.filter(p => Math.abs(p[0]) <= 0.14 && p[1] >= 1.18 && p[2] <= -1.43);
  assert.ok(frontGlass.length >= 10, 'front armored pane has sampled vertices');
  for (const p of frontGlass) {
    assert.ok(Math.abs(signedPlaneDist(p)) < 0.005, `front glass coplanar deviation < 5 mm, got ${signedPlaneDist(p)}`);
  }

  // 2. Validate frame attributes, TEXCOORD_0 === TEXCOORD_1, and no eyebrow protrusion.
  const frame = worldPositions(frameNode);
  assert.ok(frame.uv0 && frame.uv1, 'Object_28 has TEXCOORD_0 and TEXCOORD_1');
  for (let i = 0; i < frame.pts.length; i++) {
    const p = frame.pts[i];
    const n = frame.norms[i];
    const u0 = frame.uv0.getElement(i, []);
    const u1 = frame.uv1.getElement(i, []);
    assert.ok(p.every(Number.isFinite) && n.every(Number.isFinite));
    assert.ok(Math.hypot(u0[0] - u1[0], u0[1] - u1[1]) < 1e-5, 'TEXCOORD_1 matches TEXCOORD_0');
  }

  const { components } = meshComponents(frame.prim);
  const frameOnly = [];
  for (const comp of components) {
    const isCanopy = comp.every(vi => {
      const p = frame.pts[vi];
      return Math.abs(p[0]) <= 0.52 && p[1] >= 0.80 && p[1] <= 1.65 && p[2] >= -1.96 && p[2] <= -0.62;
    });
    if (isCanopy) {
      for (const vi of comp) frameOnly.push(frame.pts[vi]);
    }
  }
  assert.ok(frameOnly.length > 0, 'new canopy frame components are present');
  for (const p of frameOnly) {
    assert.ok(Math.abs(p[0]) <= 0.50, `frame x in bounds: ${p[0]}`);
    assert.ok(p[1] >= 0.80 && p[1] <= 1.62, `frame y in bounds: ${p[1]}`);
    assert.ok(p[2] >= -1.95 && p[2] <= -0.63, `frame z in bounds: ${p[2]}`);
    // Ensure no horizontal brow ring protrudes forward of the raked windshield plane.
    if (p[1] >= 1.38 && p[2] < -1.48 && Math.abs(p[0]) <= 0.10) {
      assert.ok(Math.abs(signedPlaneDist(p)) <= 0.03,
        `brow frame must stay near windshield plane (got dist=${signedPlaneDist(p)} at ${p})`);
    }
  }

  // 3. Idempotency: running fixF6FCanopy a second time produces identical counts.
  const firstGlassTris = glass.idx.getCount() / 3;
  const firstFrameTris = frame.idx.getCount() / 3;
  const second = await fixF6FCanopy(doc);
  assert.equal(second.glassTris, firstGlassTris);
  assert.equal(second.totalTris, firstFrameTris);
  assert.equal(second.keptTris, 1104);
});
