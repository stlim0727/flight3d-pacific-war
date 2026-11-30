import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, metalRough, prune } from '@gltf-transform/functions';

const SRC_DIR = path.join(process.env.HOME, 'fff/pacific');
const ROOT_DIR = process.cwd();

const TARGETS = [
  {
    src: 'a6m2_reisen_war_thunder.glb',
    out: 'addons/pacific/aircraft/a6m2-zero/assets/a6m2-zero.glb',
    // Raw worldSize: [11.68, 3.17, 9.01], center: [0, 0.09, -2.12]
    // Real A6M2 wingspan = 12.0m -> scale ~1.0274
    scale: 12.0 / 11.68,
    rotateYDeg: 0,
    translate: [0, -0.09, 2.12],
    compressTextures: false,
  },
  {
    src: 'f6f.glb',
    out: 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb',
    // The source contains a second rotated airframe and a ground plane. Keep the
    // primary airframe with both unfolded wings; its world span is 2.21m.
    // Real F6F Hellcat wingspan = 13.06m -> scale ~5.9095
    scale: 13.06 / 2.21,
    rotateYDeg: 0,
    translate: [0, -0.24, 0.04],
    compressTextures: false,
    removeNodes: name => name.includes('.002_') || name.startsWith('GroundPlane'),
  },
  {
    src: 'ijn_aircraft_carrier_akagi_1942.glb',
    out: 'addons/pacific/vessel/ijn-akagi-1942/assets/ijn-akagi-1942.glb',
    // Raw worldSize: [3.57, 0.64, 0.61], center: [0, 0, 0] (length along X)
    // Real Akagi length = 260.7m -> scale ~73.025, rotate 90deg so bow aligns -Z
    scale: 260.7 / 3.57,
    rotateYDeg: 90,
    translate: [0, 0.06, 0],
    compressTextures: true,
  },
  {
    src: 'cv-6_uss_enterprise_war_thunder.glb',
    out: 'addons/pacific/vessel/usn-carrier/assets/usn-carrier.glb',
    // Raw worldSize: [36.98, 57.83, 246.55], worldMin.y = -7.05 (1:1 metre scale, waterline y=0).
    // The source is Z-aligned but bow-forward is +Z; rotate 180deg so the bow
    // is -Z and the starboard island stays on +X in the engine frame.
    rotateYDeg: 180,
    translate: [0, 0, 0],
    compressTextures: true,
    simplifyRatio: 0.2,
    simplifyError: 0.05,
    webpTextures: true,
  },
];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

for (const job of TARGETS) {
  const srcPath = path.join(SRC_DIR, job.src);
  const outPath = path.join(ROOT_DIR, job.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const doc = await io.read(srcPath);
  await doc.transform(metalRough(), dedup(), prune());

  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  if (job.removeNodes) {
    const removed = doc.getRoot().listNodes().filter(node => job.removeNodes(node.getName()));
    for (const node of removed) {
      if (node.listParents().includes(doc.getRoot().getDefaultScene())) {
        doc.getRoot().getDefaultScene().removeChild(node);
      }
      for (const parent of node.listParents()) {
        if (typeof parent.removeChild === 'function') parent.removeChild(node);
      }
      node.dispose();
    }
    console.log(`Removed ${removed.length} unwanted nodes from ${job.src}`);
  }
  const existingChildren = [...scene.listChildren()];
  const wrapper = doc.createNode('NormalizedRoot');
  const rad = (job.rotateYDeg * Math.PI) / 180;
  wrapper.setRotation([0, Math.sin(rad * 0.5), 0, Math.cos(rad * 0.5)]);
  wrapper.setScale([job.scale, job.scale, job.scale]);
  // Translate in pre-scale local coordinates via inner pivot node
  const pivot = doc.createNode('NormalizedPivot');
  pivot.setTranslation(job.translate);
  for (const child of existingChildren) {
    scene.removeChild(child);
    pivot.addChild(child);
  }
  wrapper.addChild(pivot);
  scene.addChild(wrapper);

  await io.write(outPath, doc);

  if (job.simplifyRatio) {
    const cli = path.join(ROOT_DIR, 'node_modules/.bin/gltf-transform');
    const err = String(job.simplifyError ?? 0.01);
    execFileSync(cli, ['simplify', outPath, outPath, '--ratio', String(job.simplifyRatio), '--error', err], { stdio: 'inherit' });
  }

  if (job.compressTextures) {
    const cli = path.join(ROOT_DIR, 'node_modules/.bin/gltf-transform');
    execFileSync(cli, ['resize', outPath, outPath, '--width', '512', '--height', '512'], { stdio: 'inherit' });
  }

  if (job.webpTextures) {
    const cli = path.join(ROOT_DIR, 'node_modules/.bin/gltf-transform');
    execFileSync(cli, ['webp', outPath, outPath, '--quality', '78'], { stdio: 'inherit' });
  }

  const sizeMB = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log(`Normalized ${job.src} -> ${job.out} (${sizeMB} MB)`);
}
