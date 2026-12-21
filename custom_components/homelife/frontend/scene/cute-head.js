// The resident's head: a smooth face (lathe), drawn eyes, a small mouth, soft clump hair (SDF).
// Built in "proto" units (face ~0.92 tall, front at +z) and baked into the head joint's frame.
import * as THREE from "../vendor/three.module.min.js";
import { cone, ellipsoid, paintSurface, smax, sphere, surfaceGeometry, surfaceOf } from "./sdf-mesh.js";

const TAU = Math.PI * 2;
const lerp = THREE.MathUtils.lerp;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const bump = (x, w) => Math.exp(-(x * x) / (w * w));
const col = (c) => new THREE.Color(c);

// Proto -> head joint: scale, and drop the head so the chin meets the collar (no long neck).
export const CUTE_HEAD_SCALE = 0.19;
export const CUTE_HEAD_DROP = -0.024;
const EYE_REST_SCALE_Y = 1.08;

const DETAIL = {
  low: { rows: 32, seg: 40, sheet: 0.45, hair: 0.036, tube: 10 },
  balanced: { rows: 48, seg: 60, sheet: 0.65, hair: 0.03, tube: 14 },
  high: { rows: 64, seg: 80, sheet: 0.85, hair: 0.024, tube: 18 },
};
const STYLE = { spiky: "short", bob: "bob", swoop: "swoop", slick: "slick", pony: "pony", bun: "bun", long: "long", hat: "beanie" };
const LASHES = new Set(["person_cozy", "person_active", "person_classic", "person_relaxed"]);
const OPEN_SMILE = new Set(["person_cozy", "person_active", "person_casual"]);

const FACE_C = 0.02, FACE_R = 0.47;
const faceW = (y) => { const t = Math.min(1, Math.abs((y - FACE_C) / FACE_R)); return 0.465 * Math.pow(1 - t * t, 0.42) * (1 + 0.07 * bump(y + 0.16, 0.14) - 0.05 * bump(y + 0.36, 0.08)); };
const faceD = (y) => { const t = Math.min(1, Math.abs((y - FACE_C) / FACE_R)); return 0.43 * Math.pow(1 - t * t, 0.45) + 0.028 * bump(y + 0.2, 0.13); };
export const faceZ = (x, y) => { const w = faceW(y); return w > 1e-6 ? faceD(y) * Math.sqrt(Math.max(0, 1 - (x / w) ** 2)) : 0; };

function geometry(pos, cols, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function makeKit(mats, detail) {
  const meshes = [];
  const add = (parent, geo, mat) => { const m = new THREE.Mesh(geo, mat); parent.add(m); meshes.push(m); return m; };
  const oval = (parent, c, x, y, z, w, h, d, rz = 0, rough = 0.6) => {
    const m = add(parent, new THREE.SphereGeometry(1, Math.max(10, detail.seg / 3 | 0), Math.max(8, detail.seg / 4 | 0)), mats.plain(c, rough));
    m.position.set(x, y, z); m.scale.set(w, h, d); m.rotation.z = rz; return m;
  };
  const tube = (parent, c, pts, r, rough = 0.6) => add(parent, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), detail.tube, r, 8, false), mats.plain(c, rough));
  const lathe = (parent, y0, y1, prof, color, rough) => {
    const rows = detail.rows, seg = detail.seg, pos = [], cols = [], idx = [], c = new THREE.Color();
    for (let i = 0; i <= rows; i++) {
      const y = lerp(y0, y1, i / rows), [w, d] = prof(y);
      for (let j = 0; j < seg; j++) {
        const a = TAU * j / seg;
        pos.push(w * Math.sin(a), y, d * Math.cos(a));
        color(y, a, c); cols.push(c.r, c.g, c.b);
        if (i) { const u = i * seg + j, v = i * seg + (j + 1) % seg; idx.push(u - seg, v - seg, u, v - seg, v, u); }
      }
    }
    for (const [ring, yy] of [[0, y0], [rows, y1]]) {
      const ci = pos.length / 3; pos.push(0, yy, 0); color(yy, 0, c); cols.push(c.r, c.g, c.b);
      for (let j = 0; j < seg; j++) { const u = ring * seg + j, v = ring * seg + (j + 1) % seg; if (ring) idx.push(u, v, ci); else idx.push(v, u, ci); }
    }
    return add(parent, geometry(pos, cols, idx), mats.vc(rough));
  };
  const sheet = (parent, fn, n = 40, m = 12, rough = 0.8) => {
    n = Math.max(6, Math.round(n * detail.sheet)); m = Math.max(3, Math.round(m * detail.sheet));
    const pos = [], ix = [], rgb = [];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const [x, y, z, r, g, b] = fn(i / n * 2 - 1, j / m);
      pos.push(x, y, z); rgb.push(r, g, b);
      if (i && j) { const q = i * (m + 1) + j; ix.push(q - m - 2, q - 1, q, q - m - 2, q, q - m - 1); }
    }
    return add(parent, geometry(pos, rgb, ix), mats.vc(rough));
  };
  return { meshes, add, oval, tube, lathe, sheet };
}

function buildFace(K, h, o) {
  const skin = col(o.skin), blush = col("#ff9a9a"), shadow = col(o.skin).multiplyScalar(0.86).lerp(col("#d98b7a"), 0.25);
  K.lathe(h, -0.446, 0.486, (y) => [faceW(y), faceD(y)], (y, a, c) => {
    const x = faceW(y) * Math.sin(a), front = Math.max(0, Math.cos(a));
    c.copy(skin);
    c.lerp(blush, 0.55 * front * Math.exp(-(((Math.abs(x) - 0.235) / 0.085) ** 2 + ((y + 0.175) / 0.06) ** 2)));
    c.lerp(shadow, 0.35 * front * Math.exp(-((x / 0.03) ** 2 + ((y + 0.185) / 0.02) ** 2)));
  }, 0.62);
  K.oval(h, o.skin, 0, -0.168, faceZ(0, -0.168) - 0.014, 0.034, 0.026, 0.026, 0, 0.6);
  const inner = col(o.skin).multiplyScalar(0.93).getStyle();
  for (const s of [-1, 1]) {
    K.oval(h, o.skin, s * 0.438, -0.075, -0.03, 0.052, 0.082, 0.05, s * -0.12, 0.6);
    K.oval(h, inner, s * 0.462, -0.075, -0.01, 0.024, 0.046, 0.02, s * -0.12, 0.7);
  }
}

// Each eye returns { open, brow, happy } groups centred on the eye (proto units).
function buildEye(K, s, o) {
  const EX = 0.182, EY = -0.058, ew = 0.098, eh = 0.108, cx = s * EX;
  const irisDark = col("#2b1913"), irisMid = col("#6b3a22"), irisWarm = col("#b0703f"), white = col("#fffaf4"), lash = col("#2a1712");
  const open = new THREE.Group(), brow = new THREE.Group(), happy = new THREE.Group();
  const depth = (x, y) => faceZ(cx + x, EY + y);
  const roof = (t) => eh * Math.pow(Math.max(0, 1 - t * t), 0.5) * (1 + 0.06 * t * s) + 0.004 * s * t;
  const floor = (t) => -eh * 0.92 * Math.pow(Math.max(0, 1 - t * t), 0.56);
  const dome = (x, y) => depth(x, y) + 0.006 + 0.014 * Math.max(0, 1 - (x / ew) ** 2 - (y / eh) ** 2);
  K.sheet(open, (t, v) => { const x = t * ew, y = lerp(floor(t), roof(t), v), k = 1 - 0.25 * v ** 3; return [x, y, dome(x, y), white.r * k, white.g * k, white.b * k]; });
  const ir = 0.079, dx = -s * 0.004, dy = -0.006;
  K.sheet(open, (t, v) => {
    const x = t * ir + dx, u = x / ew, hh = ir * Math.sqrt(Math.max(0, 1 - t * t));
    const y = lerp(Math.max(floor(u) + 0.0006, dy - hh), Math.min(roof(u), dy + hh), v);
    const ny = (y - dy) / ir, dist = Math.hypot(t, ny);
    const c = irisDark.clone().lerp(irisMid, sstep(0.7, -0.2, ny)).lerp(irisWarm, sstep(-0.1, -0.85, ny) * 0.8);
    c.lerp(irisDark, 1 - sstep(0.36, 0.46, dist));
    c.lerp(irisDark, sstep(0.86, 0.99, dist) * 0.8);
    return [x, y, dome(x, y) + 0.002, c.r, c.g, c.b];
  }, 64, 40, 0.35);
  for (const [x, y, r] of [[dx - 0.026, dy + 0.03, 0.024], [dx + 0.03, dy - 0.03, 0.009]]) {
    K.oval(open, "#ffffff", x, y, dome(x, y) + 0.006, r, r, r * 0.5, 0, 0.2);
  }
  K.sheet(open, (t, v) => {
    const u = s * t, x = ew * 1.02 * t, y0 = roof(t), th = (0.008 + 0.016 * sstep(-0.6, 1, u)) * Math.pow(Math.max(0, 1 - t * t), 0.25);
    const y = y0 - 0.002 + (v - 0.25) * th;
    return [x, y, Math.max(dome(x, y0) + 0.003, depth(x, y) + 0.004), lash.r, lash.g, lash.b];
  }, 40, 6, 0.7);
  if (o.lashes) for (let i = 0; i < 2; i++) K.sheet(open, (t, v) => {
    const u = (t + 1) / 2, x = s * ew * (0.78 + i * 0.14 + 0.22 * u), y = roof(0.8 + i * 0.1) + 0.004 + 0.022 * u - 0.006 * u * u + 0.006 * (v - 0.5) * (1 - u);
    return [x, y, depth(x, y) + 0.008, lash.r, lash.g, lash.b];
  }, 12, 4, 0.7);
  const browC = col(o.hair).lerp(col("#3a2219"), 0.3);
  K.sheet(brow, (t, v) => {
    const x = s * (0.06 * t + 0.004), y = 0.118 + 0.012 * (1 - t * t) - 0.006 * t * s + (v - 0.5) * 0.022 * Math.pow(Math.max(0, 1 - t * t), 0.5);
    return [x, y, depth(x, y) + 0.005, browC.r, browC.g, browC.b];
  }, 24, 4, 0.9);
  K.tube(happy, "#2a1712", [[-ew * 0.9, -0.01], [-ew * 0.4, 0.045], [ew * 0.4, 0.045], [ew * 0.9, -0.01]].map(([x, y]) => [x, y, depth(x, y) + 0.008]), 0.012);
  for (const part of [open, brow, happy]) part.position.set(cx, EY, 0);
  return { open, brow, happy, x: cx, y: EY };
}

function buildMouth(K, o) {
  const y0 = -0.262, g = new THREE.Group();
  const z = (x, y, d) => faceZ(x, y) + d;
  if (o.open) {
    const w = 0.062, top = (u) => y0 + 0.006 - 0.004 * u * u, bot = (u) => y0 - 0.052 * Math.pow(Math.max(0, 1 - u * u), 0.7);
    K.sheet(g, (t, v) => { const x = t * w, y = lerp(bot(t), top(t), v); return [x, y, z(x, y, 0.003), 0.43, 0.12, 0.12]; }, 30, 8, 0.9);
    K.sheet(g, (t, v) => { const u = t * 0.78, x = u * w, y = top(u) - 0.016 * v * Math.pow(1 - t * t, 0.4); return [x, y, z(x, y, 0.005), 1, 0.97, 0.93]; }, 24, 4, 0.5);
    K.sheet(g, (t, v) => { const u = t * 0.7, x = u * w, y = bot(u) + 0.002 + 0.028 * v * Math.pow(1 - t * t, 0.7); return [x, y, z(x, y, 0.005), 0.95, 0.5, 0.45]; }, 24, 6, 0.7);
  } else {
    K.tube(g, "#b5605a", [-1, -0.5, 0, 0.5, 1].map((u) => { const x = u * 0.05, y = y0 - 0.014 * (1 - u * u) + 0.008 * u ** 4; return [x, y, z(x, y, 0.003)]; }), 0.0075);
  }
  return g;
}

export function cuteHairOps(style, hair) {
  const ops = [];
  const A = (f, k = 0.04) => ops.push({ op: "add", f, k });
  const S = (f, k = 0.03) => ops.push({ op: "sub", f, k });
  const long = style === "long", bob = style === "bob";
  A(ellipsoid(0, 0.14, -0.04, 0.505, 0.49, 0.5), 0);
  A(ellipsoid(0, -0.08, -0.2, 0.44, 0.36, 0.36), 0.12);
  S(ellipsoid(0, -0.24, 0.28, 0.42, 0.43, 0.42), 0.06);
  S((x, y, z) => -(z + 0.02) + (y + 0.02) * 1.6, 0.05);
  const sweep = style === "swoop" ? 0.07 : style === "slick" ? 0.08 : style === "bun" ? -0.08 : style === "pony" ? 0.05 : 0;
  const low = style === "slick" ? 0.13 : 0.1;
  const fw = 0.4, lowAt = (x) => low + 0.03 * (x / fw) ** 2 + sweep * -x * 0.5;
  A((x, y, z) => {
    const yy = Math.max(y, 0.02), shell = Math.abs(z - (faceZ(x, yy) + 0.045)) - 0.032;
    return smax(smax(smax(shell, lowAt(x) - y, 0.03), Math.abs(x + sweep * 0.3) - fw, 0.06), y - 0.42, 0.08);
  }, 0.08);
  for (const s of [-1, 1]) {
    const lowY = long || bob ? -0.36 : style === "pony" || style === "bun" ? -0.12 : -0.06;
    A(cone([s * 0.33, 0.3, 0.06], [s * 0.4, lowY, 0.15], 0.1, 0.055), 0.12);
  }
  if (bob) {
    for (const s of [-1, 1]) A(ellipsoid(s * 0.38, -0.2, -0.06, 0.15, 0.3, 0.3), 0.14);
    A(ellipsoid(0, -0.22, -0.22, 0.44, 0.27, 0.27), 0.12);
    S((x, y) => y + 0.4, 0.05);
  }
  if (long) {
    for (const s of [-1, 1]) {
      A(cone([s * 0.38, 0, 0.05], [s * 0.44, -1.0, 0.07], 0.1, 0.07), 0.1);
      A(cone([s * 0.3, -0.1, -0.2], [s * 0.36, -1.05, -0.2], 0.12, 0.09), 0.12);
    }
    A(ellipsoid(0, -0.55, -0.27, 0.42, 0.55, 0.17), 0.12);
    S((x, y) => y + 1.08, 0.04);
  }
  if (style === "pony") {
    A(cone([0, 0.36, -0.42], [0, 0.26, -0.68], 0.16, 0.13), 0.08);
    A(cone([0, 0.26, -0.68], [0, -0.1, -0.74], 0.13, 0.09), 0.06);
    A(cone([0, -0.1, -0.74], [0.02, -0.36, -0.66], 0.09, 0.03), 0.05);
  }
  if (style === "bun") A(sphere(0, 0.58, -0.22, 0.19), 0.06);
  // Under a beanie only the fringe and the sides show: keep the hair inside the knit.
  if (style === "beanie") S((x, y, z) => 0.2 - y + 0.12 * z, 0.02);
  const base = col(hair), lit = col(hair).lerp(col("#ffffff"), 0.28), deep = col(hair).multiplyScalar(0.72);
  const color = (x, y, z, c) => {
    c.copy(base);
    const ringY = 0.3 - 0.12 * Math.max(0, -z) / 0.5;
    c.lerp(lit, 0.3 * Math.exp(-(((y - ringY) / 0.07) ** 2)) * sstep(-0.3, 0.3, z + 0.2));
    c.lerp(deep, 0.3 * sstep(-0.15, -0.7, y) * sstep(0.1, -0.2, z));
  };
  return ops.map((op) => (op.op === "add" ? { ...op, color } : op));
}
const HAIR_BOUNDS = { long: [-0.68, -1.15, -0.75, 0.68, 0.78, 0.66], pony: [-0.62, -0.45, -0.92, 0.62, 0.74, 0.66], bun: [-0.62, -0.5, -0.72, 0.62, 0.82, 0.66] };

function buildBeanie(K, h) {
  const knit = col("#8f7ad6"), g = new THREE.Group(); g.position.z = -0.05; g.rotation.x = -0.18; h.add(g);
  const prof = (y) => { const t = (y - 0.2) / 0.54, r = Math.pow(Math.max(0, 1 - t ** 2.2), 0.5); return [0.53 * r + 0.005, 0.52 * r + 0.005]; };
  K.lathe(g, 0.2, 0.74, prof, (y, a, c) => c.copy(knit).multiplyScalar(0.98 + 0.04 * Math.cos(a * 36)), 0.9);
  K.lathe(g, 0.17, 0.34, () => [0.565, 0.55], (y, a, c) => c.copy(knit).multiplyScalar(0.88 + 0.06 * Math.cos(a * 36)), 0.92);
  K.oval(g, knit.clone().multiplyScalar(0.95).getStyle(), 0, 0.78, -0.07, 0.1, 0.09, 0.1, 0, 0.95);
}

// Bake a proto-space subtree into `target`, whose own origin sits at proto point `origin`.
// Bake a proto-space subtree into `target` (whose origin sits at proto point `origin`), merging
// every piece into one vertex-coloured mesh so a head costs a handful of draw calls.
// Pieces whose material is `keep` (the clay hair) stay separate meshes.
function bake(target, src, origin, mats, keep = null) {
  const k = CUTE_HEAD_SCALE;
  const toTarget = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-origin[0], -origin[1], -origin[2]));
  src.updateMatrixWorld(true);
  const meshes = [];
  src.traverse((node) => { if (node.isMesh) meshes.push(node); });
  const merged = [];
  for (const mesh of meshes) {
    const geo = mesh.geometry;
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toTarget, mesh.matrixWorld));
    if (keep && mesh.material === keep) {
      mesh.removeFromParent();
      mesh.position.set(0, 0, 0); mesh.rotation.set(0, 0, 0); mesh.scale.set(1, 1, 1);
      geo.computeBoundingSphere();
      mesh.castShadow = mesh.receiveShadow = true;
      target.add(mesh);
      continue;
    }
    if (!geo.hasAttribute("color")) {
      const c = mesh.material.color, n = geo.getAttribute("position").count, arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
      geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    }
    merged.push(geo);
  }
  if (merged.length) {
    let vc = 0, ic = 0;
    for (const g of merged) { vc += g.getAttribute("position").count; ic += g.index.count; }
    const pos = new Float32Array(vc * 3), nor = new Float32Array(vc * 3), color = new Float32Array(vc * 3);
    const index = vc > 65535 ? new Uint32Array(ic) : new Uint16Array(ic);
    let vo = 0, io = 0;
    for (const g of merged) {
      const n = g.getAttribute("position").count;
      pos.set(g.getAttribute("position").array, vo * 3);
      nor.set(g.getAttribute("normal").array, vo * 3);
      color.set(g.getAttribute("color").array, vo * 3);
      for (let i = 0; i < g.index.count; i++) index[io + i] = g.index.array[i] + vo;
      vo += n; io += g.index.count;
      g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(color, 3));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mats.vc(0.6));
    mesh.castShadow = mesh.receiveShadow = true;
    target.add(mesh);
  }
  target.position.set(origin[0] * k, origin[1] * k + CUTE_HEAD_DROP, origin[2] * k);
  return target;
}

/**
 * Builds the face, eyes, mouth and hair under `head` (the rig's head joint) and fills
 * rig.eyes / rig.smile. `mats` supplies shared materials: vc(rough), plain(color, rough), hair().
 * `cached(key, make)` memoizes the hair surface and its colours (never mutate what it returns).
 */
export function buildCuteHead({ head, rig, kind, style, skin, hair, quality, mats, cached }) {
  const detail = DETAIL[quality] ?? DETAIL.balanced;
  const K = makeKit(mats, detail);
  const look = STYLE[style] ?? "short";
  const o = { skin, hair, mats, lashes: LASHES.has(kind), open: OPEN_SMILE.has(kind) };

  const face = new THREE.Group();
  buildFace(K, face, o);
  if (kind === "person_glasses") {
    for (const s of [-1, 1]) {
      const r = K.add(face, new THREE.TorusGeometry(0.125, 0.012, 8, Math.max(24, detail.seg / 2 | 0)), mats.plain("#5b4033", 0.4));
      r.position.set(s * 0.182, -0.058, faceZ(s * 0.182, -0.058) + 0.06);
    }
    K.tube(face, "#5b4033", [[-0.06, -0.03, faceZ(0, -0.03) + 0.07], [0, -0.02, faceZ(0, -0.02) + 0.075], [0.06, -0.03, faceZ(0, -0.03) + 0.07]], 0.01);
  }
  const faceOut = bake(new THREE.Group(), face, [0, 0, 0], mats);
  faceOut.name = "cute-face";
  head.add(faceOut);

  const ops = cuteHairOps(look, hair);
  const surf = cached(`cute-hair|${look}|${quality}`, () => surfaceOf(ops, { bounds: HAIR_BOUNDS[look] ?? [-0.62, -0.5, -0.72, 0.62, 0.66, 0.66], cell: detail.hair, aoScale: 0.18 }));
  const hairMat = mats.hair();
  const hairColors = cached(`cute-hair-colors|${look}|${quality}|${hair}`, () => paintSurface(surf, ops));
  // The surface arrays are shared through the cache: bake transforms a copy.
  const hairGeo = surfaceGeometry(surf, hairColors.slice());
  for (const name of ["position", "normal"]) hairGeo.setAttribute(name, hairGeo.getAttribute(name).clone());
  const hairMesh = new THREE.Mesh(hairGeo, hairMat);
  hairMesh.userData.ignoreSleepBounds = true;
  const hairSrc = new THREE.Group(); hairSrc.add(hairMesh);
  if (look === "beanie") buildBeanie(K, hairSrc);
  if (look === "pony") { const r = K.add(hairSrc, new THREE.TorusGeometry(0.1, 0.04, 8, 20), mats.plain("#ff8a7a", 0.5)); r.position.set(0, 0.3, -0.58); r.rotation.x = 1.0; }
  if (look === "bun") { const r = K.add(hairSrc, new THREE.TorusGeometry(0.17, 0.035, 8, 24), mats.plain("#fff3e6", 0.6)); r.position.set(0, 0.45, -0.2); r.rotation.x = Math.PI / 2 - 0.45; }
  const hairOut = bake(new THREE.Group(), hairSrc, [0, 0, 0], mats, hairMat);
  hairOut.name = "cute-hair";
  hairOut.traverse((node) => { if (node.isMesh) node.userData.ignoreSleepBounds = true; });
  head.add(hairOut);

  for (const s of [-1, 1]) {
    const eye = buildEye(K, s, o);
    const at = [eye.x, eye.y, 0];
    const open = bake(new THREE.Group(), eye.open, at, mats);
    const brow = bake(new THREE.Group(), eye.brow, at, mats);
    const happy = bake(new THREE.Group(), eye.happy, at, mats);
    happy.visible = false;
    // A touch taller than drawn: blinks and squints scale relative to this rest height.
    open.scale.y = EYE_REST_SCALE_Y;
    head.add(open, brow, happy);
    rig.eyes.push({ mesh: open, x: open.position.x, baseScaleY: EYE_REST_SCALE_Y, happy });
  }
  const mouth = bake(new THREE.Group(), buildMouth(K, o), [0, 0, 0], mats);
  mouth.name = "cute-mouth";
  head.add(mouth);
  rig.smile = mouth;
  const lip = o.open ? -0.285 : -0.276;
  head.userData.contacts = { mouth: [0, mouth.position.y + lip * CUTE_HEAD_SCALE, (faceZ(0, lip) + 0.005) * CUTE_HEAD_SCALE] };
}
