/**
 * Shrink the shipped GLBs without changing what the manifests bind.
 *
 * Two strategies:
 * - `webp`: recompress textures only (PNG/JPEG -> WebP). Node transforms,
 *   accessor component types and normals stay untouched, so `aircraft.animation`
 *   hinge pivots and unit-length normal checks keep passing.
 * - `quantize`: textures plus 16-bit vertex quantization (KHR_mesh_quantization).
 *   gltf-transform bakes node transforms into the vertices, so use this only for
 *   models whose nodes are never animated or looked up at runtime.
 *
 * Run from the repository root: node scripts/compress-glbs.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const CLI = path.join(ROOT_DIR, 'node_modules/.bin/gltf-transform');

const BASE_OPTIONS = [
  '--flatten', 'false',
  '--join', 'false',
  '--instance', 'false',
  '--palette', 'false',
  '--simplify', 'false',
  '--prune-solid-textures', 'false',
  '--texture-compress', 'webp',
  '--texture-size', '2048',
];

export const COMPRESSED_GLBS = [
  // Hinged control nodes: texture compression only.
  { file: 'addons/pacific/aircraft/a6m2-zero/assets/a6m2-zero.glb', compress: false },
  { file: 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb', compress: false },
  { file: 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-cockpit.glb', compress: false },
  // Static geometry: quantization is safe.
  { file: 'assets/d3a-single.glb', compress: 'quantize' },
  { file: 'assets/sbd3-entity.glb', compress: 'quantize' },
  { file: 'addons/pacific/vessel/ijn-akagi-1942/assets/ijn-akagi-1942.glb', compress: 'quantize' },
  { file: 'addons/pacific/vessel/usn-carrier/assets/usn-carrier.glb', compress: 'quantize' },
];

export function compressGlb({ file, compress }) {
  const input = path.join(ROOT_DIR, file);
  const temp = `${input}.tmp.glb`;
  const before = fs.statSync(input).size;
  execFileSync(CLI, ['optimize', input, temp, '--compress', compress || 'false', ...BASE_OPTIONS], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  fs.renameSync(temp, input);
  return { before, after: fs.statSync(input).size };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const job of COMPRESSED_GLBS) {
    const { before, after } = compressGlb(job);
    console.log(`${job.file} ${(before / 1048576).toFixed(2)}MB -> ${(after / 1048576).toFixed(2)}MB`);
  }
}
