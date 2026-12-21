// Smooth signed-distance shapes meshed with naive surface nets, for the clay-toy residents.
// A shape is a list of ops, applied in order:
//   { op: "add", f, k, bone, color }  smooth union (k = blend radius)
//   { op: "add", f, k, group, bone | bones: [[a, clip], [b]], seam }  a shape in a body part
//                                    (group) with bones of its own: a shape split at a cut moves from
//                                    bone a (clip < 0) to bone b (clip > 0) over 2 * seam
//   { op: "sub", f, k }              smooth subtraction of the region where f < 0
//   { op: "paint", f, color, soft }  recolors the surface inside f without changing it
// The surface (positions, normals, baked occlusion, skin weights) depends only on the shape and
// is computed once; colors are a cheaper second pass so a new outfit or accent needs no remesh.
import * as THREE from "../vendor/three.module.min.js";

export const smin = (a, b, k) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a, b, k) => -smin(-a, -b, k);

export function sphere(cx, cy, cz, r) {
  return (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - r;
}

export function ellipsoid(cx, cy, cz, rx, ry, rz) {
  return (x, y, z) => {
    const px = x - cx, py = y - cy, pz = z - cz;
    const k0 = Math.hypot(px / rx, py / ry, pz / rz);
    const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
    return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
  };
}

// A capsule whose radius runs from ra at a to rb at b.
export function cone(a, b, ra, rb = ra) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const bb = bx * bx + by * by + bz * bz || 1e-9;
  return (x, y, z) => {
    const px = x - a[0], py = y - a[1], pz = z - a[2];
    const h = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / bb));
    return Math.hypot(px - bx * h, py - by * h, pz - bz * h) - (ra + (rb - ra) * h);
  };
}

// A ring in the XY plane around (cx, cy, cz).
export function torus(cx, cy, cz, R, r) {
  return (x, y, z) => Math.hypot(Math.hypot(x - cx, y - cy) - R, z - cz) - r;
}

// Squash any shape along the axes around a center (thin ears, flat brims).
export function squash(f, center, sx = 1, sy = 1, sz = 1) {
  const m = Math.min(sx, sy, sz);
  return (x, y, z) => f(center[0] + (x - center[0]) / sx, center[1] + (y - center[1]) / sy, center[2] + (z - center[2]) / sz) * m;
}

// Uniform scale around the origin.
export function grow(f, k) {
  return (x, y, z) => f(x / k, y / k, z / k) * k;
}

// A tapered tube through points, as overlapping capsules.
export function chain(points, r0, r1 = r0) {
  const parts = [];
  for (let i = 0; i < points.length - 1; i++) {
    const t0 = i / (points.length - 1), t1 = (i + 1) / (points.length - 1);
    parts.push(cone(points[i], points[i + 1], r0 + (r1 - r0) * t0, r0 + (r1 - r0) * t1));
  }
  return (x, y, z) => {
    let d = Infinity;
    for (const f of parts) d = Math.min(d, f(x, y, z));
    return d;
  };
}

export function fieldOf(ops) {
  return (x, y, z) => {
    let d = Infinity;
    for (const o of ops) {
      if (o.op === "add") d = d === Infinity ? o.f(x, y, z) : smin(d, o.f(x, y, z), o.k ?? 0);
      else if (o.op === "sub") d = smax(d, -o.f(x, y, z), o.k ?? 0);
    }
    return d;
  };
}

// The front surface depth at (x, y), marching in from +z.
export function frontZ(field, x, y, start = 0.3) {
  let z = start;
  for (let i = 0; i < 160; i++) {
    const d = field(x, y, z);
    if (d < 2e-4) break;
    z -= Math.max(d, 3e-4);
  }
  return z;
}

const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

// Mesh the shape: projected vertices, gradient normals, sky and SDF ambient occlusion, and
// up to four bone weights per vertex: two body parts from the nearest add op of each part, each
// split between the part's own bones. A bone belongs to one part only.
export function surfaceOf(ops, { bounds, cell, boneCount = 0, boneBlend = 0.01, aoScale = 1, occluder = null }) {
  const field = fieldOf(ops);
  const aoField = occluder ? (x, y, z) => Math.min(field(x, y, z), occluder(x, y, z)) : field;
  const [x0, y0, z0, x1, y1, z1] = bounds;
  const nx = Math.ceil((x1 - x0) / cell), ny = Math.ceil((y1 - y0) / cell), nz = Math.ceil((z1 - z0) / cell);
  const sx = nx + 1, sxy = (nx + 1) * (ny + 1);
  const vals = new Float32Array(sxy * (nz + 1));
  for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    vals[i + sx * j + sxy * k] = field(x0 + i * cell, y0 + j * cell, z0 + k * cell);
  }
  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const pos = [];
  const v = new Float32Array(8);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let inside = 0;
    for (let c = 0; c < 8; c++) {
      const [a, b, d] = CORNERS[c];
      v[c] = vals[(i + a) + sx * (j + b) + sxy * (k + d)];
      if (v[c] < 0) inside++;
    }
    if (inside === 0 || inside === 8) continue;
    let px = 0, py = 0, pz = 0, count = 0;
    for (const [e0, e1] of EDGES) {
      if ((v[e0] < 0) === (v[e1] < 0)) continue;
      const t = v[e0] / (v[e0] - v[e1]);
      const c0 = CORNERS[e0], c1 = CORNERS[e1];
      px += c0[0] + (c1[0] - c0[0]) * t;
      py += c0[1] + (c1[1] - c0[1]) * t;
      pz += c0[2] + (c1[2] - c0[2]) * t;
      count++;
    }
    cellVert[i + nx * j + nx * ny * k] = pos.length / 3;
    pos.push(x0 + (i + px / count) * cell, y0 + (j + py / count) * cell, z0 + (k + pz / count) * cell);
  }
  const cid = (i, j, k) => cellVert[i + nx * j + nx * ny * k];
  const index = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, d, c, a, c, b);
    else index.push(a, b, c, a, c, d);
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v0 = vals[i + sx * j + sxy * k] < 0;
    if (j > 0 && k > 0 && v0 !== (vals[i + 1 + sx * j + sxy * k] < 0)) {
      quad(cid(i, j - 1, k - 1), cid(i, j, k - 1), cid(i, j, k), cid(i, j - 1, k), !v0);
    }
    if (i > 0 && k > 0 && v0 !== (vals[i + sx * (j + 1) + sxy * k] < 0)) {
      quad(cid(i - 1, j, k - 1), cid(i, j, k - 1), cid(i, j, k), cid(i - 1, j, k), v0);
    }
    if (i > 0 && j > 0 && v0 !== (vals[i + sx * j + sxy * (k + 1)] < 0)) {
      quad(cid(i - 1, j - 1, k), cid(i, j - 1, k), cid(i, j, k), cid(i - 1, j, k), !v0);
    }
  }

  // Project the vertices onto the surface and take normals from the field gradient.
  const count = pos.length / 3;
  const positions = new Float32Array(pos);
  const normals = new Float32Array(count * 3);
  const e = cell * 0.5;
  const g = [0, 0, 0];
  const grad = (x, y, z) => {
    g[0] = field(x + e, y, z) - field(x - e, y, z);
    g[1] = field(x, y + e, z) - field(x, y - e, z);
    g[2] = field(x, y, z + e) - field(x, y, z - e);
    const l = Math.hypot(g[0], g[1], g[2]) || 1;
    g[0] /= l; g[1] /= l; g[2] /= l;
  };
  for (let n = 0; n < count; n++) {
    let x = positions[n * 3], y = positions[n * 3 + 1], z = positions[n * 3 + 2];
    for (let it = 0; it < 2; it++) {
      grad(x, y, z);
      const d = field(x, y, z);
      x -= g[0] * d; y -= g[1] * d; z -= g[2] * d;
    }
    grad(x, y, z);
    positions[n * 3] = x; positions[n * 3 + 1] = y; positions[n * 3 + 2] = z;
    normals[n * 3] = g[0]; normals[n * 3 + 1] = g[1]; normals[n * 3 + 2] = g[2];
  }

  // Occlusion and sky light depend only on the shape, so they are baked here.
  const shade = new Float32Array(count);
  const adds = ops.filter((o) => o.op === "add");
  const skinIndex = boneCount ? new Uint16Array(count * 4) : null;
  const skinWeight = boneCount ? new Float32Array(count * 4) : null;
  const boneD = new Float32Array(Math.max(1, boneCount));
  const split = adds.some((o) => o.bones || o.group !== undefined);
  const opD = new Float64Array(adds.length);
  const subW = new Float64Array(Math.max(1, boneCount));
  const done = new Uint8Array(Math.max(1, boneCount));
  for (let n = 0; n < count; n++) {
    const x = positions[n * 3], y = positions[n * 3 + 1], z = positions[n * 3 + 2];
    const nxv = normals[n * 3], nyv = normals[n * 3 + 1], nzv = normals[n * 3 + 2];
    let occ = 0, sca = 1;
    for (let s = 1; s <= 5; s++) {
      const h = 0.005 * s * aoScale;
      occ += (h - aoField(x + nxv * h, y + nyv * h, z + nzv * h)) * sca;
      sca *= 0.72;
    }
    const ao = Math.max(0.45, Math.min(1, 1 - occ * (12 / aoScale)));
    shade[n] = ao * (0.84 + 0.16 * Math.min(1, Math.max(0, (nyv + 0.9) / 1.45)));
    if (!boneCount) continue;
    // Two body parts (groups) share the vertex exactly as with one bone per part; then each part's
    // share is split between its own bones (a torso between pelvis and spine, an arm at the elbow),
    // so with those bones unbent the deformation is the same as before. Up to four influences.
    boneD.fill(Infinity);
    let dmin = Infinity;
    for (let i = 0; i < adds.length; i++) {
      const o = adds[i];
      const d = opD[i] = o.f(x, y, z);
      const grp = o.group ?? o.bone ?? 0;
      if (d < boneD[grp]) boneD[grp] = d;
      if (d < dmin) dmin = d;
    }
    let b0 = 0, b1 = 0, w0 = 0, w1 = 0;
    for (let b = 0; b < boneCount; b++) {
      if (boneD[b] === Infinity) continue;
      const w = Math.exp(-(boneD[b] - dmin) / boneBlend);
      if (w > w0) { b1 = b0; w1 = w0; b0 = b; w0 = w; } else if (w > w1) { b1 = b; w1 = w; }
    }
    const total = w0 + w1 || 1;
    if (!split) {
      skinIndex[n * 4] = b0;
      skinIndex[n * 4 + 1] = b1;
      skinWeight[n * 4] = w0 / total;
      skinWeight[n * 4 + 1] = w1 / total;
      continue;
    }
    subW.fill(0);
    for (const [grp, gw] of [[b0, w0 / total], [b1, w1 / total]]) {
      if (gw <= 0) continue;
      // The part's own shapes vote for their bones, nearer shapes more, as the parts do.
      let sum = 0;
      for (let i = 0; i < adds.length; i++) {
        const o = adds[i];
        if ((o.group ?? o.bone ?? 0) !== grp) continue;
        const ow = Math.exp(-(opD[i] - boneD[grp]) / boneBlend);
        sum += ow;
        if (!o.bones) { subW[o.bone ?? 0] += ow; continue; }
        // Across the cut the weight moves from the first bone to the second over 2 * seam.
        const seam = o.seam ?? boneBlend;
        const u = Math.min(1, Math.max(0, (o.bones[0][1](x, y, z) + seam) / (2 * seam)));
        const second = u * u * (3 - 2 * u);
        subW[o.bones[0][0]] += ow * (1 - second);
        subW[o.bones[1][0]] += ow * second;
      }
      for (let b = 0; b < boneCount; b++) if (subW[b] > 0 && !done[b]) { subW[b] = subW[b] / sum * gw; done[b] = 1; }
    }
    done.fill(0);
    // The four largest, renormalized.
    let left = 1;
    for (let slot = 0; slot < 4; slot++) {
      let best = -1;
      for (let b = 0; b < boneCount; b++) if (subW[b] > 0 && (best < 0 || subW[b] > subW[best])) best = b;
      if (best < 0) break;
      skinIndex[n * 4 + slot] = best;
      skinWeight[n * 4 + slot] = subW[best];
      left -= subW[best];
      subW[best] = 0;
    }
    if (Math.abs(left) > 1e-7) {
      const kept = 1 - left;
      for (let slot = 0; slot < 4; slot++) skinWeight[n * 4 + slot] /= kept;
    }
  }
  return {
    position: positions, normal: normals, shade, skinIndex, skinWeight,
    index: count > 65535 ? new Uint32Array(index) : new Uint16Array(index),
  };
}

const tmp = new THREE.Color();
const mix = new THREE.Color();

// Vertex colors: the nearest add op's color (soft at seams), then paint ops, then the baked shade.
// A color is a hex string, or a function (x, y, z, outColor) for patterns.
export function paintSurface(surface, ops) {
  const { position, shade } = surface;
  const count = shade.length;
  const colors = new Float32Array(count * 3);
  const adds = ops.filter((o) => o.op === "add");
  const paints = ops.filter((o) => o.op === "paint");
  const dists = new Float32Array(adds.length);
  const resolve = (col, x, y, z) => {
    if (typeof col === "function") col(x, y, z, tmp);
    else tmp.set(col ?? "#ffffff");
  };
  for (let n = 0; n < count; n++) {
    const x = position[n * 3], y = position[n * 3 + 1], z = position[n * 3 + 2];
    let dmin = Infinity;
    for (let a = 0; a < adds.length; a++) {
      dists[a] = adds[a].f(x, y, z);
      if (dists[a] < dmin) dmin = dists[a];
    }
    let wsum = 0;
    mix.setRGB(0, 0, 0);
    for (let a = 0; a < adds.length; a++) {
      const w = Math.exp(-(dists[a] - dmin) / (adds[a].colorSeam ?? 0.0018));
      if (w < 1e-4) continue;
      resolve(adds[a].color, x, y, z);
      mix.r += tmp.r * w; mix.g += tmp.g * w; mix.b += tmp.b * w;
      wsum += w;
    }
    mix.multiplyScalar(1 / (wsum || 1));
    for (const p of paints) {
      const soft = p.soft ?? 0.0015;
      const d = p.f(x, y, z);
      if (d < soft) {
        resolve(p.color, x, y, z);
        mix.lerp(tmp, Math.min(1, (soft - d) / (soft * 2)) * (p.strength ?? 1));
      }
    }
    mix.multiplyScalar(shade[n]);
    colors[n * 3] = mix.r;
    colors[n * 3 + 1] = mix.g;
    colors[n * 3 + 2] = mix.b;
  }
  return colors;
}

// A geometry of its own for one resident, sharing the cached typed arrays (no copy, so disposing
// it frees only this resident's GPU buffers).
export function surfaceGeometry(surface, colors = null) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(surface.position, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(surface.normal, 3));
  if (colors) geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  if (surface.skinIndex) {
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(surface.skinIndex, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(surface.skinWeight, 4));
  }
  geo.setIndex(new THREE.BufferAttribute(surface.index, 1));
  geo.computeBoundingSphere();
  return geo;
}

// Join plain surfaces (position, normal, shade, index; no skinning) into one.
export function joinSurfaces(list) {
  let vc = 0, ic = 0;
  for (const s of list) { vc += s.shade.length; ic += s.index.length; }
  const out = {
    position: new Float32Array(vc * 3), normal: new Float32Array(vc * 3), shade: new Float32Array(vc),
    skinIndex: null, skinWeight: null, index: vc > 65535 ? new Uint32Array(ic) : new Uint16Array(ic),
  };
  let vo = 0, io = 0;
  for (const s of list) {
    out.position.set(s.position, vo * 3);
    out.normal.set(s.normal, vo * 3);
    out.shade.set(s.shade, vo);
    for (let i = 0; i < s.index.length; i++) out.index[io + i] = s.index[i] + vo;
    vo += s.shade.length;
    io += s.index.length;
  }
  return out;
}

// A plain three.js geometry as a surface with a flat shade, to join with meshed shapes.

// Soften painted colour borders: each pass mixes every vertex with the mean of its mesh neighbours,
// so a band painted vertex by vertex reads as a clean edge instead of a stair-step.
export function smoothColors(surface, colors, passes = 2, amount = 0.6) {
  const n = colors.length / 3, index = surface.index;
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < index.length; i++) start[index[i] + 1] += 2;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(0, n), links = new Uint32Array(start[n]);
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = index[t + k];
      links[fill[a]++] = index[t + (k + 1) % 3];
      links[fill[a]++] = index[t + (k + 2) % 3];
    }
  }
  let src = colors;
  for (let pass = 0; pass < passes; pass++) {
    const out = new Float32Array(src.length);
    for (let v = 0; v < n; v++) {
      const count = start[v + 1] - start[v];
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let l = start[v]; l < start[v + 1]; l++) sum += src[links[l] * 3 + c];
        out[v * 3 + c] = count ? src[v * 3 + c] * (1 - amount) + (sum / count) * amount : src[v * 3 + c];
      }
    }
    src = out;
  }
  return src;
}
