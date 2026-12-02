import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { meshComponents } from './aircraft-mesh-parts.mjs';

const DEFAULT_GLB = 'addons/pacific/aircraft/f6f-hellcat/assets/f6f-hellcat.glb';

// Clean USN Blue-Gray paint patch on Mat_F6F (verified uniform, no decals/seams).
const FRAME_UV = [0.29, 0.80];

// Fuselage comp 0 cockpit-rim anchors in world meters (+X right, +Y up, -Z nose forward).
const C1 = [0.3701, 1.0275, -1.8051];
const C2 = [0.4383, 0.9153, -1.6292];
const C3 = [0.4550, 0.8517, -1.2987];
const C4 = [0.4221, 0.8584, -0.9881];
const C5 = [0.3892, 0.8652, -0.6775];

// Flat raked armored front windshield plane Π.
const B0 = [0.000, 1.132, -1.833];
const T0 = [0.000, 1.522, -1.425];
const U_VEC = [T0[0] - B0[0], T0[1] - B0[1], T0[2] - B0[2]];
const H0 = Math.hypot(...U_VEC);
const U_HAT = U_VEC.map(v => v / H0);
const N_HAT = [0, U_HAT[2], -U_HAT[1]]; // Outward normal (forward-up).

const X_BOT = 0.215;
const S_FRONT_BOT = 0.005;
const ARCH_RX = 0.155;
const ARCH_RS = 0.150;
const ARCH_SC = H0 - ARCH_RS;
const ARCH_PHI0 = 0.14;
const X_SPR = ARCH_RX * Math.cos(ARCH_PHI0);
const S_SPR = ARCH_SC + ARCH_RS * Math.sin(ARCH_PHI0);

const N_SIDE = 6;
const N_ARCH = 8;
const N_T = N_SIDE + N_ARCH; // 14 intervals -> 15 samples in t ∈ [0, 1].
const N_U = 8;
const N_LONG = 6;
const EXPECTED_KEPT_TRIS = 1104;

const lerp = (a, b, t) => a + (b - a) * t;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = v => {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
};
const mirrorX = p => [-p[0], p[1], p[2]];

function hermite(p0, p1, m0, m1, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0
    + (t3 - 2 * t2 + t) * m0
    + (-2 * t3 + 3 * t2) * p1
    + (t3 - t2) * m1;
}

function planePoint(x, s) {
  return [x, B0[1] + s * U_HAT[1], B0[2] + s * U_HAT[2]];
}

// Forward cowl plane yCowl(x, z) from comp 0 tri 194-195.
function cowlY(x, z) {
  return 1.128 - 0.273 * Math.abs(x) + 0.080 * (z + 1.833);
}

// Horizontal bottom sill of flat front windshield (s = S_FRONT_BOT across |x| <= X_BOT).
export function frontBaseS() {
  return S_FRONT_BOT;
}

function frontArchRightXS(t) {
  if (t <= 0.5) {
    const beta = t / 0.5;
    return [lerp(X_BOT, X_SPR, beta), lerp(frontBaseS(X_BOT), S_SPR, beta)];
  }
  const alpha = (t - 0.5) / 0.5;
  const phi = lerp(ARCH_PHI0, Math.PI / 2, alpha);
  return [ARCH_RX * Math.cos(phi), ARCH_SC + ARCH_RS * Math.sin(phi)];
}

export function frontArchRight(t) {
  const [x, s] = frontArchRightXS(t);
  return planePoint(x, s);
}

function sillRight(sLong) {
  if (sLong <= 0.5) {
    const u = sLong / 0.5;
    return [lerp(C3[0], C4[0], u), lerp(C3[1], C4[1], u), lerp(C3[2], C4[2], u)];
  }
  const u = (sLong - 0.5) / 0.5;
  return [lerp(C4[0], C5[0], u), lerp(C4[1], C5[1], u), lerp(C4[2], C5[2], u)];
}

export function canopySectionRight(sLong, t) {
  const [xSill, ySill, zSill] = sillRight(sLong);
  const archBow = 4 * sLong * (1 - sLong);
  const xRail = lerp(0.262, 0.220, sLong);
  const yRail = lerp(1.385, 1.345, sLong) + 0.012 * archBow;
  const zRail = lerp(-1.325, -0.670, sLong);

  const yTop = lerp(1.558, 1.495, sLong) + 0.025 * archBow;
  const zTop = lerp(-1.335, -0.668, sLong);

  const dy = yTop - yRail;
  const R = (xRail * xRail + dy * dy) / (2 * dy);
  const yc = yTop - R;
  const thetaRail = Math.atan2(yRail - yc, xRail);

  if (t >= 0.5) {
    const alpha = (t - 0.5) / 0.5;
    const theta = lerp(thetaRail, Math.PI / 2, alpha);
    return [
      R * Math.cos(theta),
      yc + R * Math.sin(theta),
      lerp(zRail, zTop, Math.sin(alpha * Math.PI / 2)),
    ];
  }
  const beta = t / 0.5;
  const h = yRail - ySill;
  const m0 = -0.22 * h;
  const m1 = (-(yRail - yc) / xRail) * h;
  return [
    hermite(xSill, xRail, m0, m1, beta),
    lerp(ySill, yRail, beta),
    lerp(zSill, zRail, beta),
  ];
}

// Smooth piecewise curve through FrontArch(0) -> lifted C1 corner -> C2 -> C3 for quarter-glass sill.
const C1_GLASS = [C1[0], 1.055, C1[2]];
const QUARTER_SILL_PTS = [frontArchRight(0), C1_GLASS, C2, C3];
const QUARTER_SILL_T = (() => {
  const dists = [0];
  for (let i = 1; i < QUARTER_SILL_PTS.length; i++) {
    dists.push(dists[i - 1] + Math.hypot(...sub(QUARTER_SILL_PTS[i], QUARTER_SILL_PTS[i - 1])));
  }
  const total = dists[dists.length - 1];
  return dists.map(d => d / total);
})();

function quarterBotRight(u) {
  const pts = QUARTER_SILL_PTS;
  const ts = QUARTER_SILL_T;
  const clamped = Math.max(0, Math.min(1, u));
  let seg = 0;
  while (seg < ts.length - 2 && clamped > ts[seg + 1]) seg++;
  const localT = (clamped - ts[seg]) / (ts[seg + 1] - ts[seg]);
  // Centripetal-style Catmull-Rom tangents clamped for tight fidelity to comp 0 cowl edges.
  const tanAt = idx => {
    if (idx === 0) return scale(sub(pts[1], pts[0]), 1 / (ts[1] - ts[0]));
    if (idx === pts.length - 1) return scale(sub(pts[idx], pts[idx - 1]), 1 / (ts[idx] - ts[idx - 1]));
    return scale(sub(pts[idx + 1], pts[idx - 1]), 1 / (ts[idx + 1] - ts[idx - 1]));
  };
  const dt = ts[seg + 1] - ts[seg];
  const m0 = scale(tanAt(seg), dt * 0.55);
  const m1 = scale(tanAt(seg + 1), dt * 0.55);
  return [0, 1, 2].map(a => hermite(pts[seg][a], pts[seg + 1][a], m0[a], m1[a], localT));
}

function quarterTop(u) {
  const qTop = [0, 1.558, -1.385];
  const p0 = frontArchRight(1);
  const p2 = canopySectionRight(0, 1);
  const w0 = (1 - u) * (1 - u);
  const w1 = 2 * (1 - u) * u;
  const w2 = u * u;
  return [0, 1, 2].map(a => w0 * p0[a] + w1 * qTop[a] + w2 * p2[a]);
}

export function quarterSurfaceRight(u, t) {
  const lT = frontArchRight(t);
  const rT = canopySectionRight(0, t);
  const bU = quarterBotRight(u);
  const tU = quarterTop(u);
  const l0 = frontArchRight(0);
  const r0 = canopySectionRight(0, 0);
  const l1 = frontArchRight(1);
  const r1 = canopySectionRight(0, 1);
  const wBot = Math.pow(1 - t, 1.3);
  const wTop = 1 - wBot;
  return [0, 1, 2].map(a =>
    (1 - u) * lT[a] + u * rT[a]
    + wBot * bU[a] + wTop * tU[a]
    - ((1 - u) * wBot * l0[a] + u * wBot * r0[a] + (1 - u) * wTop * l1[a] + u * wTop * r1[a]));
}

const COCKPIT_CENTER = [0, 0.85, -1.20];

function surfaceNormal(fn, u, t, eps = 1e-4) {
  const u0 = Math.max(0, u - eps);
  const u1 = Math.min(1, u + eps);
  const t0 = Math.max(0, t - eps);
  const t1 = Math.min(1, t + eps);
  const p = fn(u, t);
  const dU = sub(fn(u1, t), fn(u0, t));
  const dT = sub(fn(u, t1), fn(u, t0));
  const n = cross(dT, dU);
  // At crown centerline (x ~ 0, t ~ 1), dT points purely -X so fallback toward outward centerline direction.
  if (Math.hypot(...n) < 1e-9) return normalize(sub(p, COCKPIT_CENTER));
  const unit = normalize(n);
  return dot(unit, sub(p, COCKPIT_CENTER)) < 0 ? scale(unit, -1) : unit;
}

function verifyWorldMatrix(node) {
  const m = node.getWorldMatrix();
  const s = m[0];
  if (!(s > 0) || Math.abs(s - m[5]) > 1e-4 || Math.abs(s - m[10]) > 1e-4) {
    throw new Error(`Expected uniform positive scale on ${node.getName()}`);
  }
  const offDiag = [m[1], m[2], m[4], m[6], m[8], m[9]];
  if (offDiag.some(v => Math.abs(v) > 1e-6)) {
    throw new Error(`Expected axis-aligned world matrix on ${node.getName()}`);
  }
  return {
    scale: s,
    tx: m[12],
    ty: m[13],
    tz: m[14],
    toWorld: p => [p[0] * s + m[12], p[1] * s + m[13], p[2] * s + m[14]],
    toLocal: w => [(w[0] - m[12]) / s, (w[1] - m[13]) / s, (w[2] - m[14]) / s],
  };
}

class MeshBuilder {
  constructor(xform, hasUV1 = false) {
    this.xform = xform;
    this.hasUV1 = hasUV1;
    this.positions = [];
    this.normals = [];
    this.uv0 = [];
    this.uv1 = [];
    this.indices = [];
  }

  addVertex(worldPos, worldNormal, uv = FRAME_UV) {
    const local = this.xform.toLocal(worldPos);
    const n = normalize(worldNormal);
    const idx = this.positions.length / 3;
    this.positions.push(local[0], local[1], local[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.uv0.push(uv[0], uv[1]);
    if (this.hasUV1) this.uv1.push(uv[0], uv[1]);
    return idx;
  }

  addTriangleOriented(ia, ib, ic, targetWorldNormal) {
    const pa = this.worldPos(ia);
    const pb = this.worldPos(ib);
    const pc = this.worldPos(ic);
    const face = cross(sub(pb, pa), sub(pc, pa));
    if (Math.hypot(...face) < 1e-12) return;
    if (dot(face, targetWorldNormal) >= 0) {
      this.indices.push(ia, ib, ic);
    } else {
      this.indices.push(ia, ic, ib);
    }
  }

  addQuadOriented(a, b, c, d, targetWorldNormal) {
    this.addTriangleOriented(a, b, c, targetWorldNormal);
    this.addTriangleOriented(a, c, d, targetWorldNormal);
  }

  worldPos(idx) {
    const o = idx * 3;
    return this.xform.toWorld([this.positions[o], this.positions[o + 1], this.positions[o + 2]]);
  }
}

function buildGlassMesh(xform) {
  const mb = new MeshBuilder(xform, false);
  const glassUV = (p) => [
    0.5 + p[0],
    Math.max(0.02, Math.min(0.98, (p[2] + 1.95) / 1.35)),
  ];

  // 1. Flat raked front windshield in plane Π with split vertices and uniform flat normal N_HAT.
  const xCols = [];
  for (let i = 0; i <= N_T; i++) {
    xCols.push(-frontArchRightXS(i / N_T)[0]);
  }
  for (let i = N_T - 1; i >= 0; i--) {
    xCols.push(frontArchRightXS(i / N_T)[0]);
  }
  const sTopForCol = x => {
    const ax = Math.abs(x);
    if (ax <= X_SPR + 1e-9) {
      const ratio = Math.min(1, ax / ARCH_RX);
      return ARCH_SC + ARCH_RS * Math.sqrt(Math.max(0, 1 - ratio * ratio));
    }
    const beta = (ax - X_BOT) / (X_SPR - X_BOT);
    return lerp(frontBaseS(X_BOT), S_SPR, beta);
  };

  const nRows = 6;
  const frontGrid = xCols.map(x => {
    const s0 = frontBaseS(x);
    const s1 = sTopForCol(x);
    const col = [];
    for (let r = 0; r <= nRows; r++) {
      const s = lerp(s0, s1, r / nRows);
      const p = planePoint(x, s);
      col.push(mb.addVertex(p, N_HAT, glassUV(p)));
    }
    return col;
  });
  for (let c = 0; c < frontGrid.length - 1; c++) {
    for (let r = 0; r < nRows; r++) {
      const a = frontGrid[c][r];
      const b = frontGrid[c + 1][r];
      const d = frontGrid[c][r + 1];
      const e = frontGrid[c + 1][r + 1];
      if (c === 0) {
        // Left base corner collapses vertically at x = -X_BOT.
        mb.addTriangleOriented(a, b, e, N_HAT);
      } else if (c === frontGrid.length - 2) {
        // Right base corner collapses vertically at x = +X_BOT.
        mb.addTriangleOriented(a, b, d, N_HAT);
      } else {
        mb.addQuadOriented(a, b, e, d, N_HAT);
      }
    }
  }

  // Helper to emit a symmetric smooth surface grid (right side + mirrored left side).
  const addSymmetricSurface = (fn, nU, nV) => {
    for (const side of [1, -1]) {
      const grid = [];
      for (let iu = 0; iu <= nU; iu++) {
        const u = iu / nU;
        const row = [];
        for (let iv = 0; iv <= nV; iv++) {
          const t = iv / nV;
          const pr = fn(u, t);
          const nr = surfaceNormal(fn, u, t);
          const p = side === 1 ? pr : mirrorX(pr);
          const n = side === 1 ? nr : mirrorX(nr);
          row.push({ idx: mb.addVertex(p, n, glassUV(p)), n });
        }
        grid.push(row);
      }
      for (let iu = 0; iu < nU; iu++) {
        for (let iv = 0; iv < nV; iv++) {
          const a = grid[iu][iv];
          const b = grid[iu + 1][iv];
          const c = grid[iu + 1][iv + 1];
          const d = grid[iu][iv + 1];
          const avgN = normalize(add(add(a.n, b.n), add(c.n, d.n)));
          mb.addQuadOriented(a.idx, b.idx, c.idx, d.idx, avgN);
        }
      }
    }
  };

  // 2. Wrap-around curved front quarter glass.
  addSymmetricSurface(quarterSurfaceRight, N_U, N_T);

  // 3. Smooth barrel-arch sliding canopy glass.
  addSymmetricSurface(canopySectionRight, N_LONG, N_T);

  return mb;
}

function addFrameRibbon(mb, pts, norms, widthTop, widthBot, depthOut, depthIn, opts = {}) {
  const n = pts.length;
  if (n < 2) throw new Error('Ribbon requires at least 2 points');
  const uv = opts.uv ?? FRAME_UV;
  const upWidths = opts.upWidths ?? new Array(n).fill(widthTop);
  const downWidths = opts.downWidths ?? new Array(n).fill(widthBot);

  const frames = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    const T = normalize(sub(next, prev));
    const Nraw = sub(norms[i], scale(T, dot(norms[i], T)));
    const N = normalize(Nraw);
    const B = normalize(cross(T, N));
    const p = pts[i];
    const up = upWidths[i];
    const dn = downWidths[i];
    frames.push({
      T,
      N,
      B,
      outTop: add(add(p, scale(B, up)), scale(N, depthOut)),
      outBot: add(add(p, scale(B, -dn)), scale(N, depthOut)),
      inBot: add(add(p, scale(B, -dn)), scale(N, -depthIn)),
      inTop: add(add(p, scale(B, up)), scale(N, -depthIn)),
    });
  }

  // Build 4 separate vertex strips for crisp 90° edges and smooth longitudinal shading.
  const faces = [
    { getA: f => f.outBot, getB: f => f.outTop, getN: f => f.N },
    { getA: f => f.outTop, getB: f => f.inTop, getN: f => f.B },
    { getA: f => f.inTop, getB: f => f.inBot, getN: f => scale(f.N, -1) },
    { getA: f => f.inBot, getB: f => f.outBot, getN: f => scale(f.B, -1) },
  ];

  for (const face of faces) {
    const strip = frames.map(f => {
      const fn = face.getN(f);
      return [
        mb.addVertex(face.getA(f), fn, uv),
        mb.addVertex(face.getB(f), fn, uv),
      ];
    });
    for (let i = 0; i < n - 1; i++) {
      const avgN = normalize(add(face.getN(frames[i]), face.getN(frames[i + 1])));
      mb.addQuadOriented(strip[i][0], strip[i + 1][0], strip[i + 1][1], strip[i][1], avgN);
    }
  }

  // End caps.
  for (const endIdx of [0, n - 1]) {
    const f = frames[endIdx];
    const capN = endIdx === 0 ? scale(f.T, -1) : f.T;
    const v0 = mb.addVertex(f.outBot, capN, uv);
    const v1 = mb.addVertex(f.outTop, capN, uv);
    const v2 = mb.addVertex(f.inTop, capN, uv);
    const v3 = mb.addVertex(f.inBot, capN, uv);
    mb.addQuadOriented(v0, v1, v2, v3, capN);
  }
}

function addLoftedSkirt(mb, topPts, botPts, norms, depthOut, depthIn, uv = FRAME_UV) {
  const n = topPts.length;
  const frames = [];
  for (let i = 0; i < n; i++) {
    const prev = topPts[Math.max(0, i - 1)];
    const next = topPts[Math.min(n - 1, i + 1)];
    const T = normalize(sub(next, prev));
    const N = normalize(sub(norms[i], scale(T, dot(norms[i], T))));
    const U = normalize(sub(topPts[i], botPts[i]));
    frames.push({
      T,
      N,
      U,
      outTop: add(topPts[i], scale(N, depthOut)),
      outBot: add(botPts[i], scale(N, depthOut)),
      inBot: add(botPts[i], scale(N, -depthIn)),
      inTop: add(topPts[i], scale(N, -depthIn)),
    });
  }
  const faces = [
    { getA: f => f.outBot, getB: f => f.outTop, getN: f => f.N },
    { getA: f => f.outTop, getB: f => f.inTop, getN: f => f.U },
    { getA: f => f.inTop, getB: f => f.inBot, getN: f => scale(f.N, -1) },
    { getA: f => f.inBot, getB: f => f.outBot, getN: f => scale(f.U, -1) },
  ];
  for (const face of faces) {
    const strip = frames.map(f => {
      const fn = face.getN(f);
      return [mb.addVertex(face.getA(f), fn, uv), mb.addVertex(face.getB(f), fn, uv)];
    });
    for (let i = 0; i < n - 1; i++) {
      const avgN = normalize(add(face.getN(frames[i]), face.getN(frames[i + 1])));
      mb.addQuadOriented(strip[i][0], strip[i + 1][0], strip[i + 1][1], strip[i][1], avgN);
    }
  }
  for (const endIdx of [0, n - 1]) {
    const f = frames[endIdx];
    const capN = endIdx === 0 ? scale(f.T, -1) : f.T;
    const v0 = mb.addVertex(f.outBot, capN, uv);
    const v1 = mb.addVertex(f.outTop, capN, uv);
    const v2 = mb.addVertex(f.inTop, capN, uv);
    const v3 = mb.addVertex(f.inBot, capN, uv);
    mb.addQuadOriented(v0, v1, v2, v3, capN);
  }
}

function fullArchPoints(evalRight, evalNormRight, extendM = 0) {
  const rightPts = [];
  const rightNorms = [];
  for (let i = 0; i <= N_T; i++) {
    const t = i / N_T;
    rightPts.push(evalRight(t));
    rightNorms.push(evalNormRight(t));
  }
  if (extendM > 0) {
    const dir = normalize(sub(rightPts[0], rightPts[1]));
    rightPts[0] = add(rightPts[0], scale(dir, extendM));
  }
  // Walk left base -> crown -> right base.
  const pts = [];
  const norms = [];
  for (let i = 0; i <= N_T; i++) {
    pts.push(mirrorX(rightPts[i]));
    norms.push(mirrorX(rightNorms[i]));
  }
  for (let i = N_T - 1; i >= 0; i--) {
    pts.push(rightPts[i]);
    norms.push(rightNorms[i]);
  }
  return { pts, norms };
}

function buildFrameGeometry(mb) {
  // 1. Arched front windshield frame (tombstone arch, seats flush inside horizontal front collar).
  {
    const { pts, norms } = fullArchPoints(frontArchRight, () => N_HAT, 0);
    addFrameRibbon(mb, pts, norms, 0.020, 0.020, 0.016, 0.014);
  }

  // 2. Main canopy front bow (at sLong = 0).
  {
    const { pts, norms } = fullArchPoints(
      t => canopySectionRight(0, t),
      t => surfaceNormal(canopySectionRight, 0, t),
      0.014,
    );
    addFrameRibbon(mb, pts, norms, 0.024, 0.024, 0.018, 0.015);
  }

  // 3. Upper longitudinal side rails (L & R — ONLY on sliding canopy, stops at main bow).
  for (const side of [1, -1]) {
    const pts = [];
    const norms = [];
    const nSteps = 8;
    for (let i = 0; i <= nSteps; i++) {
      const s = i / nSteps;
      const p = canopySectionRight(s, 0.5);
      const n = surfaceNormal(canopySectionRight, s, 0.5);
      pts.push(side === 1 ? p : mirrorX(p));
      norms.push(side === 1 ? n : mirrorX(n));
    }
    addFrameRibbon(mb, pts, norms, 0.015, 0.015, 0.013, 0.012);
  }

  // 4. Middle vertical side window mullions (L & R — stops at upper longitudinal rail).
  for (const side of [1, -1]) {
    const pts = [];
    const norms = [];
    for (let i = 0; i <= N_SIDE; i++) {
      const t = (i / N_SIDE) * 0.5;
      const p = canopySectionRight(0.5, t);
      const n = surfaceNormal(canopySectionRight, 0.5, t);
      pts.push(side === 1 ? p : mirrorX(p));
      norms.push(side === 1 ? n : mirrorX(n));
    }
    pts[0] = add(pts[0], scale(normalize(sub(pts[0], pts[1])), 0.012));
    pts[pts.length - 1] = add(pts[pts.length - 1], scale(normalize(sub(pts[pts.length - 1], pts[pts.length - 2])), 0.010));
    addFrameRibbon(mb, pts, norms, 0.014, 0.014, 0.013, 0.012);
  }

  // 5. Rear canopy bow (aft-shifted and deep inner flange to seal flush onto comp 0 turtledeck).
  {
    const { pts, norms } = fullArchPoints(
      t => add(canopySectionRight(1, t), [0, 0, -0.015]),
      t => surfaceNormal(canopySectionRight, 1, t),
      0.016,
    );
    addFrameRibbon(mb, pts, norms, 0.028, 0.028, 0.019, 0.034);
  }

  // 6. Lower sill skirt / contoured front cowl fairing collar.
  // 6a. Lofted front nose + quarter-corner fairing collar from left C2 around nose to right C2.
  {
    const uC2 = QUARTER_SILL_T[2];
    const uC1 = QUARTER_SILL_T[1];
    const cornerBot = xSign => {
      const zBot = -1.818;
      return [xSign * X_BOT, cowlY(X_BOT, zBot) - 0.028, zBot];
    };
    const c1Bot = xSign => [xSign * C1[0], C1[1] - 0.028, C1[2]];
    const c2Bot = xSign => [xSign * C2[0], C2[1] - 0.028, C2[2]];
    const rightCollarBot = u => {
      if (u <= uC1) {
        const a = u / uC1;
        const p0 = cornerBot(1);
        const p1 = c1Bot(1);
        return [lerp(p0[0], p1[0], a), lerp(p0[1], p1[1], a), lerp(p0[2], p1[2], a)];
      }
      const a = (u - uC1) / (uC2 - uC1);
      const p0 = c1Bot(1);
      const p1 = c2Bot(1);
      return [lerp(p0[0], p1[0], a), lerp(p0[1], p1[1], a), lerp(p0[2], p1[2], a)];
    };
    const rightCollarTop = u => {
      const p = quarterBotRight(u);
      const upDir = u === 0
        ? U_HAT
        : normalize(sub(quarterSurfaceRight(u, 0.12), p));
      return add(p, scale(upDir, lerp(0.032, 0.036, u / uC2)));
    };

    const topPts = [];
    const botPts = [];
    const norms = [];
    const nQuarter = 8;
    // Left side: C2_L -> Left front corner.
    for (let i = 0; i < nQuarter; i++) {
      const u = lerp(uC2, 0, i / nQuarter);
      topPts.push(mirrorX(rightCollarTop(u)));
      botPts.push(mirrorX(rightCollarBot(u)));
      norms.push(mirrorX(surfaceNormal(quarterSurfaceRight, u, 0)));
    }
    // Front level windshield sill: -X_BOT -> +X_BOT with forward-convex nose collar bottom.
    const nFront = 12;
    for (let i = 0; i <= nFront; i++) {
      const t = i / nFront;
      const x = lerp(-X_BOT, X_BOT, t);
      const pGlass = planePoint(x, S_FRONT_BOT);
      const zBot = -1.842 + 0.024 * Math.pow(x / X_BOT, 2);
      topPts.push(add(pGlass, scale(U_HAT, 0.032)));
      botPts.push([x, cowlY(x, zBot) - 0.028, zBot]);
      norms.push(N_HAT);
    }
    // Right side: Right front corner -> C2_R.
    for (let i = 1; i <= nQuarter; i++) {
      const u = lerp(0, uC2, i / nQuarter);
      topPts.push(rightCollarTop(u));
      botPts.push(rightCollarBot(u));
      norms.push(surfaceNormal(quarterSurfaceRight, u, 0));
    }
    addLoftedSkirt(mb, topPts, botPts, norms, 0.018, 0.016);
  }

  // 6b. Left and right rear/side sill skirts from C2 overlap -> C3 -> C4 -> C5.
  for (const side of [1, -1]) {
    const rawPts = [];
    const rawNorms = [];
    const uStart = QUARTER_SILL_T[2] - 0.05;
    const nQ = 5;
    for (let i = 0; i <= nQ; i++) {
      const u = lerp(uStart, 1, i / nQ);
      rawPts.push(quarterBotRight(u));
      rawNorms.push(surfaceNormal(quarterSurfaceRight, u, 0));
    }
    const nS = 8;
    for (let i = 1; i <= nS; i++) {
      const s = i / nS;
      rawPts.push(canopySectionRight(s, 0));
      rawNorms.push(surfaceNormal(canopySectionRight, s, 0));
    }
    rawPts[rawPts.length - 1] = add(
      rawPts[rawPts.length - 1],
      scale(normalize(sub(rawPts[rawPts.length - 1], rawPts[rawPts.length - 2])), 0.010),
    );
    const pts = side === 1 ? rawPts : [...rawPts].reverse().map(mirrorX);
    const norms = side === 1 ? rawNorms : [...rawNorms].reverse().map(mirrorX);
    addFrameRibbon(mb, pts, norms, 0.036, 0.018, 0.0175, 0.016);
  }
}

function makeIndexAccessor(doc, indices, vertexCount) {
  const ArrayType = vertexCount > 65535 ? Uint32Array : Uint16Array;
  return doc.createAccessor().setType('SCALAR').setArray(new ArrayType(indices));
}

function makeVecAccessor(doc, type, data) {
  return doc.createAccessor().setType(type).setArray(new Float32Array(data));
}

function updateGlassPrimitive(doc, node, mb) {
  const mesh = node.getMesh();
  const oldPrim = mesh.listPrimitives()[0];
  const mat = oldPrim.getMaterial();
  const prim = doc.createPrimitive().setMaterial(mat);
  const vCount = mb.positions.length / 3;
  prim.setIndices(makeIndexAccessor(doc, mb.indices, vCount));
  prim.setAttribute('POSITION', makeVecAccessor(doc, 'VEC3', mb.positions));
  prim.setAttribute('NORMAL', makeVecAccessor(doc, 'VEC3', mb.normals));
  prim.setAttribute('TEXCOORD_0', makeVecAccessor(doc, 'VEC2', mb.uv0));
  mesh.addPrimitive(prim).removePrimitive(oldPrim);
  oldPrim.dispose();
}

function isCanopyFrameComponent(verts, points, xform) {
  const seen = new Set();
  for (const vi of verts) {
    if (seen.has(vi)) continue;
    seen.add(vi);
    const [wx, wy, wz] = xform.toWorld(points[vi]);
    if (!(Math.abs(wx) <= 0.52 && wy >= 0.80 && wy <= 1.65 && wz >= -1.96 && wz <= -0.62)) {
      return false;
    }
  }
  return true;
}

function updateFramePrimitive(doc, node, xform) {
  const mesh = node.getMesh();
  const oldPrim = mesh.listPrimitives()[0];
  const mat = oldPrim.getMaterial();
  const { points, components } = meshComponents(oldPrim);

  const keptVerts = [];
  for (const comp of components) {
    if (!isCanopyFrameComponent(comp, points, xform)) {
      keptVerts.push(...comp);
    }
  }
  const keptTris = keptVerts.length / 3;
  if (keptTris !== EXPECTED_KEPT_TRIS) {
    throw new Error(`Expected ${EXPECTED_KEPT_TRIS} kept airframe tris in Object_28, found ${keptTris}`);
  }

  const used = [...new Set(keptVerts)];
  const remap = new Map(used.map((oldIdx, newIdx) => [oldIdx, newIdx]));

  const mb = new MeshBuilder(xform, true);
  const srcPos = oldPrim.getAttribute('POSITION');
  const srcNorm = oldPrim.getAttribute('NORMAL');
  const srcUv0 = oldPrim.getAttribute('TEXCOORD_0');
  const srcUv1 = oldPrim.getAttribute('TEXCOORD_1');

  for (const oldIdx of used) {
    const p = srcPos.getElement(oldIdx, []);
    const n = srcNorm.getElement(oldIdx, []);
    const u0 = srcUv0.getElement(oldIdx, []);
    const u1 = srcUv1 ? srcUv1.getElement(oldIdx, []) : u0;
    mb.positions.push(p[0], p[1], p[2]);
    mb.normals.push(n[0], n[1], n[2]);
    mb.uv0.push(u0[0], u0[1]);
    mb.uv1.push(u1[0], u1[1]);
  }
  for (const oldIdx of keptVerts) {
    mb.indices.push(remap.get(oldIdx));
  }

  buildFrameGeometry(mb);

  const prim = doc.createPrimitive().setMaterial(mat);
  const vCount = mb.positions.length / 3;
  prim.setIndices(makeIndexAccessor(doc, mb.indices, vCount));
  prim.setAttribute('POSITION', makeVecAccessor(doc, 'VEC3', mb.positions));
  prim.setAttribute('NORMAL', makeVecAccessor(doc, 'VEC3', mb.normals));
  prim.setAttribute('TEXCOORD_0', makeVecAccessor(doc, 'VEC2', mb.uv0));
  prim.setAttribute('TEXCOORD_1', makeVecAccessor(doc, 'VEC2', mb.uv1));
  mesh.addPrimitive(prim).removePrimitive(oldPrim);
  oldPrim.dispose();
  return { keptTris, totalTris: mb.indices.length / 3, totalVerts: vCount };
}

export async function fixF6FCanopy(doc) {
  const nodes = new Map(doc.getRoot().listNodes().map(n => [n.getName(), n]));
  const glassNode = nodes.get('Object_26');
  const frameNode = nodes.get('Object_28');
  if (!glassNode || !frameNode) {
    throw new Error('Missing Object_26 or Object_28 in F6F GLB');
  }

  const glassXform = verifyWorldMatrix(glassNode);
  const frameXform = verifyWorldMatrix(frameNode);

  const glassMesh = buildGlassMesh(glassXform);
  updateGlassPrimitive(doc, glassNode, glassMesh);
  const frameStats = updateFramePrimitive(doc, frameNode, frameXform);
  await doc.transform(prune({ keepLeaves: true }));

  return {
    glassVerts: glassMesh.positions.length / 3,
    glassTris: glassMesh.indices.length / 3,
    ...frameStats,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = process.argv[2] ?? DEFAULT_GLB;
  const output = process.argv[3] ?? input;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(input);
  const stats = await fixF6FCanopy(doc);
  const binary = await io.writeBinary(doc);
  await fs.writeFile(output, binary);
  const sha256 = crypto.createHash('sha256').update(binary).digest('hex');
  console.log(`Updated F6F canopy (${output}):`, stats, `sha256=${sha256}`);
}
