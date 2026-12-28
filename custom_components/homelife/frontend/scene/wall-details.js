import * as THREE from "../vendor/three.module.min.js";
import { CAP_H, WALL_H, WALL_T } from "./shared.js";

// A cell keeps its rectangular footprint and its six wallpaper material slots.
// Round only exposed ends: adjacent cells must meet flush, even at a window.
export function wallGeometry(width, height, top, left, right) {
  const total = height + (top ? CAP_H : 0);
  const radius = Math.min(0.046, width / 3, total / 3);
  const half = width / 2;
  const depth = WALL_T / 2;
  // Subdivide only at a bevel or a change in ambient shading.
  const xs = [-half, half];
  if (left) xs.splice(1, 0, -half + radius / 2, -half + radius);
  if (right) xs.splice(-1, 0, half - radius, half - radius / 2);
  const ys = [0, total];
  if (height > 0.75) ys.splice(1, 0, total * 0.21);
  if (top) ys.splice(-1, 0, total - radius, total - radius / 2);
  const zs = [-depth, -depth + radius / 2, -depth + radius, depth - radius, depth - radius / 2, depth];
  const geometry = new THREE.BoxGeometry(1, 1, 1, xs.length - 1, ys.length - 1, zs.length - 1);
  const { position, normal, uv } = geometry.attributes;
  const colors = [];
  const point = new THREE.Vector3();
  const center = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const coord = (steps, value) => steps[Math.round((value + 0.5) * (steps.length - 1))];
  for (let i = 0; i < position.count; i++) {
    const x = coord(xs, position.getX(i));
    const y = coord(ys, position.getY(i));
    const z = coord(zs, position.getZ(i));
    point.set(x, y, z);
    center.set(
      THREE.MathUtils.clamp(x, -half + (left ? radius : 0), half - (right ? radius : 0)),
      Math.min(y, total - (top ? radius : 0)),
      THREE.MathUtils.clamp(z, -depth + radius, depth - radius),
    );
    direction.subVectors(point, center);
    const flatEnd = normal.getX(i) !== 0 && !(x < 0 ? left : right);
    const flatFace = normal.getY(i) < 0 || (!top && normal.getY(i) > 0);
    if (direction.lengthSq() > 0) {
      direction.normalize();
      point.copy(center).addScaledVector(direction, radius);
      // Mesh scale below is also used by the opening and selection code.
      if (!flatEnd && !flatFace) {
        normal.setXYZ(i, direction.x * width, direction.y * height, direction.z * WALL_T);
      }
    }
    position.setXYZ(i, point.x / width, point.y / height - 0.5, point.z / WALL_T);
    uv.setXY(i, point.x + point.z * 0.65, point.y + point.z * 0.72);
    const shade = y === 0 && height > 0.75 ? 0.68 : (top && y === total ? 1.06 : 1);
    colors.push(shade, shade, shade);
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  // The four narrow faces share the fallback finish. Keep the two room faces separate.
  const [front, back] = geometry.groups.slice(4);
  geometry.clearGroups();
  geometry.addGroup(0, front.start, 0);
  geometry.addGroup(front.start, front.count, 4);
  geometry.addGroup(back.start, back.count, 5);
  return geometry;
}

export function addWallPanel(ctx, parent, width, height, x, bottom, material, { top = true, left = false, right = false } = {}) {
  const panel = ctx._addBox(parent, width, height, WALL_T, x, bottom + height / 2, 0, material);
  if (ctx.quality === "low") {
    if (top) ctx._addBox(parent, width, CAP_H, WALL_T, x, bottom + height + CAP_H / 2, 0, ctx.kit.matWallCap);
  } else {
    const key = `wall:${width.toFixed(4)}:${height.toFixed(4)}:${top}:${left}:${right}`;
    const build = () => wallGeometry(width, height, top, left, right);
    if (!ctx.pool) {
      panel.geometry.dispose();
      panel.scale.set(width, height, WALL_T);
    }
    panel.geometry = ctx.pool ? ctx.pool.getDetailGeometry(key, build) : build();
  }
  return panel;
}

// The same indexed mesh is reused for all windows. Positive local Z faces into the room.
function curtainGeometry() {
  const geo = new THREE.PlaneGeometry(1, 1, 24, 8);
  const { position, uv } = geo.attributes;
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i);
    const v = 1 - uv.getY(i);
    const phase = u * Math.PI * 8 + 0.4 * Math.sin(v * 5 + u * 3);
    const fold = Math.cos(phase);
    const width = 0.185 + 0.045 * v - 0.051 * Math.exp(-17 * (v - 0.67) ** 2);
    position.setXYZ(i, (u - 0.5) * width + 0.025 * Math.sin(v * 2.6),
      -v + 0.009 * fold * v * v, 0.026 * fold + 0.006 * Math.cos(phase * 2) + 0.017 * v * v);
    const light = 0.79 + 0.2 * fold;
    colors.push(light, light, light);
    uv.setXY(i, u * 0.42, 1 - v);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export function addCurtain(ctx, group, x, rodY, sign, side, height, cloth, brass) {
  const z = sign * (WALL_T / 2 + 0.109);
  const geo = ctx.pool ? ctx.pool.getDetailGeometry("curtain", curtainGeometry) : curtainGeometry();
  const drape = new THREE.Mesh(geo, cloth);
  drape.name = "linen-curtain";
  drape.position.set(x, rodY - 0.01, z);
  drape.scale.set(side, height, sign);
  drape.castShadow = true;
  drape.receiveShadow = true;
  group.add(drape);
  const tie = ctx._addBox(group, 0.167, 0.018, 0.012, x + side * 0.024, rodY - 0.67 * height, z + sign * 0.045, brass, false);
  tie.rotation.z = side * 0.045;
}

// Static pieces of one selectable opening can share a draw call. The animated
// pane, binding indicator and hit target stay separate.
function combineBoxes(pieces) {
  const positions = [], normals = [], uvs = [], indices = [];
  for (const piece of pieces) {
    piece.updateMatrix();
    const offset = positions.length / 3;
    const geometry = piece.geometry.clone().applyMatrix4(piece.matrix);
    positions.push(...geometry.attributes.position.array);
    normals.push(...geometry.attributes.normal.array);
    uvs.push(...geometry.attributes.uv.array);
    for (const index of geometry.index.array) indices.push(offset + index);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

export function joinBoxes(group, material, pool, key) {
  const pieces = group.children.filter(o => o.isMesh && o.material === material);
  if (pieces.length < 2) return;
  const build = () => combineBoxes(pieces);
  const geometry = pool ? pool.getDetailGeometry(key, build) : build();
  group.remove(...pieces);
  const merged = new THREE.Mesh(geometry, material);
  merged.castShadow = merged.receiveShadow = true;
  group.add(merged);
}

// Place framed prints only on clear, full-height runs. These are decorative
// children of the wall, never saved furniture or targets for edit picks.
export function dressWalls(ctx, walls) {
  if (ctx.quality === "low" || !ctx.kit.prints) return;
  const occupied = [...ctx.furnitureGroups.values()].map(({ group }) => new THREE.Box3().setFromObject(group));
  const counts = new Map();
  for (const { wall, room, sign, length = 1 } of walls) {
    const { group, fixtures } = wall;
    // Subtle architectural dado rail & flush crown molding inside the wall group so cutaway scales them cleanly.
    const trimW = Math.max(0.2, length - 0.02);
    const dado = ctx._addBox(group, trimW, 0.026, 0.014, 0, 0.42, sign * (WALL_T / 2 + 0.006), ctx.kit.matWoodMid, false, true);
    dado.userData.wallTrim = true;
    const crown = ctx._addBox(group, trimW, 0.022, WALL_T + 0.018, 0, WALL_H + CAP_H - 0.011, 0, ctx.kit.matWallCap, false, true);
    crown.userData.wallTrim = true;
    const count = counts.get(room.id) ?? 0;
    if (count >= 2 || fixtures.length || !["living", "bedroom", "kitchen"].includes(room.kind)) continue;
    const bounds = new THREE.Box3(new THREE.Vector3(-0.37, 0.77, -0.17), new THREE.Vector3(0.37, 1.39, 0.17));
    group.updateWorldMatrix(true, false);
    bounds.applyMatrix4(group.matrixWorld);
    if (occupied.some(box => box.intersectsBox(bounds))) continue;

    const pair = count === 0 && room.kind !== "kitchen";
    const width = pair ? 0.247 : 0.4;
    const height = pair ? 0.308 : 0.456;
    const mount = new THREE.Group();
    mount.name = "framed-prints";
    mount.position.set(0, 1.075, sign * WALL_T / 2);
    if (sign < 0) mount.rotation.y = Math.PI;
    let roomHash = 0;
    for (const ch of String(room.id ?? "")) roomHash = (roomHash * 31 + ch.charCodeAt(0)) >>> 0;
    for (const side of pair ? [-1, 1] : [0]) {
      const x = side * 0.144;
      const base = room.kind === "bedroom" ? 2 : room.kind === "kitchen" ? 5 : 0;
      const offset = side < 0 ? 0 : side > 0 ? 1 : count === 0 ? 0 : 3;
      const art = ctx.kit.prints[(base + roomHash + count * 2 + offset) % ctx.kit.prints.length];
      ctx._addBox(mount, width, height, 0.037, x, 0, 0.02, ctx.kit.matWoodMid);
      const picture = new THREE.Mesh(ctx.pool.unitPlane, ctx._stdMat("#ffffff", 0.91, 0, art));
      picture.scale.set(width - 0.032, height - 0.032, 1);
      picture.position.set(x, 0, 0.04);
      picture.receiveShadow = true;
      mount.add(picture);
    }
    wall.prints = mount;
    group.add(mount);
    counts.set(room.id, count + 1);
  }
}
