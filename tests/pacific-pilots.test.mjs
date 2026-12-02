import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import test from 'node:test';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const ROOT = new URL('../', import.meta.url);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

function transformPoint(m, [x, y, z]) {
  return [
    x * m[0] + y * m[4] + z * m[8] + m[12],
    x * m[1] + y * m[5] + z * m[9] + m[13],
    x * m[2] + y * m[6] + z * m[10] + m[14],
  ];
}

function transformNormal(m, [nx, ny, nz]) {
  const x = nx * m[0] + ny * m[4] + nz * m[8];
  const y = nx * m[1] + ny * m[5] + nz * m[9];
  const z = nx * m[2] + ny * m[6] + nz * m[10];
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function collectWorldGeometry(rootNode) {
  const points = [];
  const parts = new Map();
  let totalTris = 0;

  rootNode.traverse(node => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const m = node.getWorldMatrix();
    const partPts = [];
    let partTris = 0;
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const norm = prim.getAttribute('NORMAL');
      const idx = prim.getIndices();
      assert.ok(pos, `${node.getName()} missing POSITION`);
      assert.ok(norm, `${node.getName()} missing NORMAL`);
      assert.ok(idx, `${node.getName()} missing INDICES`);

      const worldPts = [];
      const worldNorms = [];
      for (let i = 0; i < pos.getCount(); i++) {
        const p = pos.getElement(i, []);
        const n = norm.getElement(i, []);
        assert.ok(p.every(Number.isFinite), `${node.getName()} non-finite position`);
        assert.ok(n.every(Number.isFinite), `${node.getName()} non-finite normal`);
        assert.ok(Math.abs(Math.hypot(...n) - 1) < 0.02, `${node.getName()} non-unit normal`);
        const wp = transformPoint(m, p);
        worldPts.push(wp);
        worldNorms.push(transformNormal(m, n));
        points.push(wp);
        partPts.push(wp);
      }

      const triCount = idx.getCount() / 3;
      partTris += triCount;
      totalTris += triCount;

      let aligned = 0;
      for (let t = 0; t < idx.getCount(); t += 3) {
        const ia = idx.getScalar(t);
        const ib = idx.getScalar(t + 1);
        const ic = idx.getScalar(t + 2);
        assert.ok(ia < worldPts.length && ib < worldPts.length && ic < worldPts.length,
          `${node.getName()} out-of-range triangle index`);
        const pa = worldPts[ia], pb = worldPts[ib], pc = worldPts[ic];
        const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
        const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
        const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
        const na = worldNorms[ia];
        if (cx * na[0] + cy * na[1] + cz * na[2] >= -1e-6) aligned++;
      }
      assert.ok(aligned / Math.max(1, triCount) >= 0.95,
        `${node.getName()} triangle winding inconsistent with normals (${aligned}/${triCount})`);
    }
    parts.set(node.getName(), { pts: partPts, tris: partTris });
  });

  return { points, parts, totalTris };
}

function bbox(pts) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) {
    for (let a = 0; a < 3; a++) {
      if (p[a] < min[a]) min[a] = p[a];
      if (p[a] > max[a]) max[a] = p[a];
    }
  }
  return { min, max };
}

function subtreePoints(node) {
  const pts = [];
  node.traverse(child => {
    const mesh = child.getMesh();
    if (!mesh) return;
    const m = child.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      for (let i = 0; i < pos.getCount(); i++) {
        pts.push(transformPoint(m, pos.getElement(i, [])));
      }
    }
  });
  return pts;
}

const PILOT_SPECS = [
  {
    key: 'f6f',
    pilotRel: 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-pilot.glb',
    aircraftRel: 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb',
    canopyNode: 'Object_26',
    rootName: 'F6F_Pilot_Model',
    requiredNodes: [
      'Pilot_Seat', 'Pilot_Seat_ParachutePack',
      'Pilot_Body', 'Pilot_Torso', 'Pilot_Body_Torso', 'Pilot_Body_MaeWest',
      'Pilot_Body_Harness', 'Pilot_Body_LapBelt', 'Pilot_Body_HarnessBuckle',
      'Pilot_Arm_L', 'Pilot_Arm_L_Sleeve', 'Pilot_Arm_L_Glove',
      'Pilot_Arm_R', 'Pilot_Arm_R_Sleeve', 'Pilot_Arm_R_Glove',
      'Pilot_Leg_L', 'Pilot_Leg_L_Trouser', 'Pilot_Leg_L_Boot',
      'Pilot_Leg_R', 'Pilot_Leg_R_Trouser', 'Pilot_Leg_R_Boot',
      'Pilot_Head', 'Pilot_Head_Face', 'Pilot_Head_Helmet', 'Pilot_Head_EarCups',
      'Pilot_Head_ChinStrap', 'Pilot_Head_Goggles', 'Pilot_Head_GoggleLens',
      'Pilot_Head_GoggleStrap', 'Pilot_Head_OxygenMask',
    ],
    envelope: {
      seatBottomRange: [0.535, 0.575],
      minBootY: 0.22,
      maxHeadY: 1.50,
      minCrownClearance: 0.04,
      maxBackZ: -0.745,
      minFrontZ: -1.75,
      maxAbsX: 0.38,
      upperBand: { y: 1.15, maxAbsX: 0.24 },
      crownBand: { y: 1.35, maxAbsX: 0.17 },
      bodyTopMaxY: 1.18,
    },
  },
  {
    key: 'a6m2',
    pilotRel: 'addons/pacific/aircraft/a6m2-zero/assets/a6m2-pilot.glb',
    aircraftRel: 'addons/pacific/aircraft/a6m2-zero/assets/a6m2-zero.glb',
    canopyNode: 'Object_5',
    rootName: 'A6M2_Pilot_Model',
    requiredNodes: [
      'Pilot_Seat', 'Pilot_Seat_ParachutePack',
      'Pilot_Body', 'Pilot_Torso', 'Pilot_Body_Torso',
      'Pilot_Body_Harness', 'Pilot_Body_LapBelt', 'Pilot_Body_HarnessBuckle',
      'Pilot_Arm_L', 'Pilot_Arm_L_Sleeve', 'Pilot_Arm_L_Glove',
      'Pilot_Arm_R', 'Pilot_Arm_R_Sleeve', 'Pilot_Arm_R_Glove',
      'Pilot_Leg_L', 'Pilot_Leg_L_Trouser', 'Pilot_Leg_L_Boot',
      'Pilot_Leg_R', 'Pilot_Leg_R_Trouser', 'Pilot_Leg_R_Boot',
      'Pilot_Head', 'Pilot_Head_Face', 'Pilot_Head_Helmet', 'Pilot_Head_EarCups',
      'Pilot_Head_ChinStrap', 'Pilot_Head_Goggles', 'Pilot_Head_GoggleLens',
      'Pilot_Head_GoggleStrap', 'Pilot_Head_FurTrim', 'Pilot_Head_Scarf',
    ],
    envelope: {
      seatBottomRange: [-0.085, -0.035],
      minBootY: -0.155,
      maxHeadY: 0.90,
      minCrownClearance: 0.05,
      maxBackZ: -1.16,
      minFrontZ: -2.16,
      maxAbsX: 0.29,
      upperBand: { y: 0.60, maxAbsX: 0.22 },
      crownBand: { y: 0.70, maxAbsX: 0.135 },
      bodyTopMaxY: 0.56,
      stickGrip: [0.000, 0.279, -1.835],
    },
  },
];

for (const spec of PILOT_SPECS) {
  test(`${spec.key.toUpperCase()} pilot GLB matches Flight3d hierarchy, valid buffers, PBR palette, and cockpit envelope`, async () => {
    const pilotUrl = new URL(spec.pilotRel, ROOT);
    const info = await stat(pilotUrl);
    assert.ok(info.size > 5000 && info.size < 250 * 1024,
      `${spec.pilotRel} should be compact (< 250 KB), got ${info.size}`);

    const pilotBytes = await readFile(pilotUrl);
    const doc = await io.readBinary(pilotBytes);
    assert.equal(doc.getRoot().listTextures().length, 0, 'pilot GLB uses compact PBR materials without textures');

    const scenes = doc.getRoot().listScenes();
    assert.equal(scenes.length, 1);
    const topNodes = scenes[0].listChildren();
    assert.equal(topNodes.length, 1);
    const root = topNodes[0];
    assert.equal(root.getName(), spec.rootName);

    const nodes = new Map(doc.getRoot().listNodes().map(n => [n.getName(), n]));
    for (const name of spec.requiredNodes) {
      assert.ok(nodes.has(name), `missing required node ${name}`);
    }

    // Sibling contract for Flight3d setPilotCockpitMode()
    const directChildren = new Set(root.listChildren().map(c => c.getName()));
    for (const groupName of ['Pilot_Seat', 'Pilot_Body', 'Pilot_Head']) {
      assert.ok(directChildren.has(groupName), `${groupName} must be a direct child of ${spec.rootName}`);
    }

    // Pilot_Head must have identity initial rotation for updatePilotDynamics() and sit below head center
    const headNode = nodes.get('Pilot_Head');
    const hRot = headNode.getRotation();
    assert.ok(
      Math.abs(hRot[0]) < 1e-5 && Math.abs(hRot[1]) < 1e-5
      && Math.abs(hRot[2]) < 1e-5 && Math.abs(hRot[3] - 1) < 1e-5,
      `Pilot_Head rotation must be identity [0,0,0,1], got ${JSON.stringify(hRot)}`,
    );

    const { points, parts, totalTris } = collectWorldGeometry(root);
    assert.ok(totalTris >= 800 && totalTris <= 2000,
      `${spec.key} triangle count ${totalTris} must be in [800, 2000]`);

    // Check head pivot sits below head mesh center and body stays below head/eye zone
    const headPts = subtreePoints(headNode);
    const headBox = bbox(headPts);
    const headPivotY = headNode.getWorldTranslation()[1];
    assert.ok(headPivotY < (headBox.min[1] + headBox.max[1]) * 0.5, 'Pilot_Head origin sits at neck pivot');

    const bodyPts = subtreePoints(nodes.get('Pilot_Body'));
    const bodyBox = bbox(bodyPts);
    assert.ok(bodyBox.max[1] <= spec.envelope.bodyTopMaxY,
      `Pilot_Body maxY ${bodyBox.max[1].toFixed(3)} must stay below head/eye zone (${spec.envelope.bodyTopMaxY})`);

    // Material checks
    const mats = new Map(doc.getRoot().listMaterials().map(m => [m.getName(), m]));
    if (spec.key === 'f6f') {
      assert.ok(mats.has('usn-khaki-suit') && mats.has('usn-mae-west-yellow') && mats.has('usn-oxygen-mask'));
      const [r, g, b] = mats.get('usn-mae-west-yellow').getBaseColorFactor();
      assert.ok(r > 0.5 && g > 0.35 && b < 0.15, `Mae West should be bright yellow, got [${r},${g},${b}]`);
    } else {
      assert.ok(mats.has('ijn-brown-suit') && mats.has('ijn-white-scarf') && mats.has('ijn-helmet-fur'));
      const [sr, sg, sb] = mats.get('ijn-white-scarf').getBaseColorFactor();
      assert.ok(sr > 0.6 && sg > 0.6 && sb > 0.55, `A6M2 scarf should be off-white, got [${sr},${sg},${sb}]`);
      const [br, bg, bb] = mats.get('ijn-brown-suit').getBaseColorFactor();
      assert.ok(br > bg && bg > bb && br < 0.25, `A6M2 suit should be dark brown, got [${br},${bg},${bb}]`);
    }

    // Cockpit envelope fit against actual aircraft GLB
    const airBytes = await readFile(new URL(spec.aircraftRel, ROOT));
    const airDoc = await io.readBinary(airBytes);
    const airNodes = new Map(airDoc.getRoot().listNodes().map(n => [n.getName(), n]));
    const canopyBox = bbox(subtreePoints(airNodes.get(spec.canopyNode)));

    const seatPackBox = bbox(parts.get('Pilot_Seat_ParachutePack').pts);
    assert.ok(
      seatPackBox.min[1] >= spec.envelope.seatBottomRange[0]
      && seatPackBox.min[1] <= spec.envelope.seatBottomRange[1],
      `seat pack bottom ${seatPackBox.min[1].toFixed(3)} out of range ${spec.envelope.seatBottomRange}`,
    );

    const fullBox = bbox(points);
    assert.ok(fullBox.min[1] >= spec.envelope.minBootY, `boot minY ${fullBox.min[1].toFixed(3)} < ${spec.envelope.minBootY}`);
    assert.ok(fullBox.max[1] <= spec.envelope.maxHeadY, `head maxY ${fullBox.max[1].toFixed(3)} > ${spec.envelope.maxHeadY}`);
    assert.ok(canopyBox.max[1] - fullBox.max[1] >= spec.envelope.minCrownClearance,
      `canopy crown clearance ${(canopyBox.max[1] - fullBox.max[1]).toFixed(3)} < ${spec.envelope.minCrownClearance}`);
    assert.ok(fullBox.max[2] <= spec.envelope.maxBackZ, `back maxZ ${fullBox.max[2].toFixed(3)} > ${spec.envelope.maxBackZ}`);
    assert.ok(fullBox.min[2] >= spec.envelope.minFrontZ, `front minZ ${fullBox.min[2].toFixed(3)} < ${spec.envelope.minFrontZ}`);

    const maxAbsX = Math.max(Math.abs(fullBox.min[0]), Math.abs(fullBox.max[0]));
    assert.ok(maxAbsX <= spec.envelope.maxAbsX, `overall max|x| ${maxAbsX.toFixed(3)} > ${spec.envelope.maxAbsX}`);

    for (const band of [spec.envelope.upperBand, spec.envelope.crownBand]) {
      const bandPts = points.filter(p => p[1] >= band.y);
      assert.ok(bandPts.length > 0, `expected points above y=${band.y}`);
      const bandMaxX = Math.max(...bandPts.map(p => Math.abs(p[0])));
      assert.ok(bandMaxX <= band.maxAbsX, `above y=${band.y} max|x|=${bandMaxX.toFixed(3)} > ${band.maxAbsX}`);
    }

    if (spec.envelope.stickGrip) {
      const gloveBox = bbox(parts.get('Pilot_Arm_R_Glove').pts);
      const center = [0, 1, 2].map(a => (gloveBox.min[a] + gloveBox.max[a]) * 0.5);
      const dist = Math.hypot(
        center[0] - spec.envelope.stickGrip[0],
        center[1] - spec.envelope.stickGrip[1],
        center[2] - spec.envelope.stickGrip[2],
      );
      assert.ok(dist <= 0.06, `A6M2 right glove center ${center.map(v => v.toFixed(3))} too far from stick grip (${dist.toFixed(3)} m)`);
    }
  });
}
