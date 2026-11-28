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
    // Raw worldSize: [2.21, 0.54, 2.28], center: [0, 0.24, -0.04]
    // Real F6F Hellcat wingspan = 13.06m -> scale ~5.9095
    scale: 13.06 / 2.21,
    rotateYDeg: 0,
    translate: [0, -0.24, 0.04],
    compressTextures: false,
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
    src: 'uss_essex_class.glb',
    out: 'addons/pacific/vessel/usn-carrier/assets/usn-carrier.glb',
    // Raw worldSize: [4.16, 0.76, 0.98], center: [0, 0, 0] (length along X)
    // Real Essex length = 265.8m -> scale ~63.894, rotate 90deg so bow aligns -Z
    scale: 265.8 / 4.16,
    rotateYDeg: 90,
    translate: [0, 0.08, 0],
    compressTextures: true,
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

  if (job.compressTextures) {
    const cli = path.join(ROOT_DIR, 'node_modules/.bin/gltf-transform');
    execFileSync(cli, ['resize', outPath, outPath, '--width', '512', '--height', '512'], { stdio: 'inherit' });
  }

  const sizeMB = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log(`Normalized ${job.src} -> ${job.out} (${sizeMB} MB)`);
}
