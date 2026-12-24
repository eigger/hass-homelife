// The robot lawn mower in the yard (HA-14). Everything here is drawing only.
//
// It works the front lawn, the one strip wide enough and clear of the trees. Where it is comes
// from the wall clock, so a reload shows it at about the same place. The path is kept apart from
// the model and takes plain rectangles, so a yard of its own can reuse it later.

import * as THREE from "../vendor/three.module.min.js";
import { YARD_Y } from "./shared.js";

// Half of the body's widest side, plus room to spare (scene units).
export const MOWER_RADIUS = 0.16;
export const MOWER_SPEED = 0.13;
// How fast it closes a gap when its activity changes.
const CATCH_UP = 0.55;
const ROWS = 4;

/**
 * The lawn it works: the widest stretch of the front strip that no obstacle touches.
 * `obstacles` are {x, z, hw, hd} in scene units; `houseMaxZ` is the front wall.
 * Returns {x0, x1, z0, z1} of the centre's travel, or null where there is no room.
 */
export function mowerLawn({ baseW, baseD, baseZ, houseMaxZ, obstacles = [] }) {
  const z0 = houseMaxZ + 0.3;
  const z1 = baseZ + baseD / 2 - 0.62;
  if (z1 < z0) return null;
  const blocked = obstacles
    .filter((o) => o.z + o.hd > z0 - MOWER_RADIUS && o.z - o.hd < z1 + MOWER_RADIUS)
    .map((o) => [o.x - o.hw - MOWER_RADIUS, o.x + o.hw + MOWER_RADIUS])
    .sort((a, b) => a[0] - b[0]);
  let start = -baseW / 2 + 0.5;
  const end = baseW / 2 - 0.5;
  let best = null;
  for (const [left, right] of [...blocked, [end, end]]) {
    const stop = Math.min(left, end);
    if (stop - start >= 0.3 && (!best || stop - start > best[1] - best[0])) best = [start, stop];
    start = Math.max(start, right);
  }
  return best && { x0: best[0], x1: best[1], z0, z1 };
}

// A closed back-and-forth over the lawn, starting at the dock corner.
export function mowerLoop({ x0, x1, z0, z1 }) {
  const points = [[x0, z0]];
  for (let row = 0; row < ROWS; row++) {
    const z = z0 + ((z1 - z0) * row) / (ROWS - 1);
    const to = row % 2 ? x0 : x1;
    points.push([row % 2 ? x1 : x0, z], [to, z]);
  }
  points.push([x0, z0]);
  const legs = [];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const size = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    if (!size) continue;
    legs.push({ from: points[i - 1], to: points[i], at: length, size });
    length += size;
  }
  return { legs, length, dock: points[0] };
}

function onLoop(loop, seconds, out) {
  const s = (((seconds * MOWER_SPEED) % loop.length) + loop.length) % loop.length;
  const leg = loop.legs.findLast((candidate) => candidate.at <= s) ?? loop.legs[0];
  const k = Math.min(1, (s - leg.at) / leg.size);
  out.x = leg.from[0] + (leg.to[0] - leg.from[0]) * k;
  out.z = leg.from[1] + (leg.to[1] - leg.from[1]) * k;
  out.yaw = Math.atan2(leg.to[0] - leg.from[0], leg.to[1] - leg.from[1]);
  return out;
}

/**
 * Where the mower stands: working its loop, on the straight way home, at its dock, or stopped
 * where it was when it stopped. `since` is when its current activity began (wall seconds).
 */
export function mowerPose(loop, status, since, wallSeconds, out = {}) {
  if (status === "docked") {
    [out.x, out.z] = loop.dock;
    out.yaw = Math.PI / 2;
  } else if (status === "mowing") {
    onLoop(loop, wallSeconds, out);
  } else {
    onLoop(loop, since, out);
    if (status === "returning") {
      const dx = loop.dock[0] - out.x, dz = loop.dock[1] - out.z;
      const far = Math.hypot(dx, dz);
      const k = far ? Math.min(1, ((wallSeconds - since) * MOWER_SPEED) / far) : 1;
      out.x += dx * k;
      out.z += dz * k;
      out.yaw = k < 1 ? Math.atan2(dx, dz) : Math.PI / 2;
    }
  }
  return out;
}

function buildMower(loop) {
  const group = new THREE.Group();
  group.name = "lawn-mower";
  const materials = {
    body: new THREE.MeshStandardMaterial({ color: "#e4793f", roughness: 0.6 }),
    dark: new THREE.MeshStandardMaterial({ color: "#3b3f45", roughness: 0.8 }),
    trim: new THREE.MeshStandardMaterial({ color: "#f4efe4", roughness: 0.7 }),
    lamp: new THREE.MeshBasicMaterial({ color: "#cfd8c8" }),
  };
  const box = new THREE.BoxGeometry(1, 1, 1);
  const wheel = new THREE.CylinderGeometry(1, 1, 1, 10);
  const add = (parent, geometry, material, x, y, z, sx, sy, sz) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const robot = new THREE.Group();
  add(robot, box, materials.body, 0, 0.075, 0, 0.2, 0.065, 0.25);
  add(robot, box, materials.body, 0, 0.118, -0.02, 0.16, 0.03, 0.16);
  add(robot, box, materials.trim, 0, 0.14, -0.02, 0.07, 0.016, 0.07);
  add(robot, box, materials.dark, 0, 0.06, 0.128, 0.17, 0.03, 0.014);
  for (const side of [-1, 1]) {
    const rear = add(robot, wheel, materials.dark, side * 0.108, 0.055, -0.06, 0.055, 0.03, 0.055);
    const front = add(robot, wheel, materials.dark, side * 0.095, 0.035, 0.085, 0.035, 0.025, 0.035);
    rear.rotation.z = front.rotation.z = Math.PI / 2;
  }
  const lamp = add(robot, box, materials.lamp, 0, 0.14, 0.065, 0.045, 0.022, 0.03);
  lamp.name = "lawn-mower-lamp";

  const dock = new THREE.Group();
  dock.name = "lawn-mower-dock";
  dock.position.set(loop.dock[0], 0, loop.dock[1]);
  add(dock, box, materials.dark, 0, 0.006, 0, 0.3, 0.012, 0.24);
  add(dock, box, materials.trim, -0.155, 0.07, 0, 0.035, 0.14, 0.14);
  add(dock, box, materials.body, -0.155, 0.147, 0, 0.055, 0.018, 0.17);

  group.add(dock, robot);
  group.position.y = YARD_Y;
  return { group, robot, materials };
}

// Match the yard to the snapshot: after the house is built and whenever the live state changes.
export function syncLawnMower(renderer, world, nowMs = Date.now()) {
  const data = world?.mower;
  let mower = renderer.lawnMower;
  // A rebuilt house takes its old mower with it.
  const stale = mower && mower.group.parent !== renderer.houseRoot;
  const loop = data && renderer.mowerYard ? (() => {
    const lawn = mowerLawn(renderer.mowerYard);
    return lawn && mowerLoop(lawn);
  })() : null;
  if (mower && (stale || !loop)) {
    if (!stale) {
      renderer.houseRoot.remove(mower.group);
      disposeMower(mower);
    }
    mower = renderer.lawnMower = null;
  }
  if (!loop) return;
  if (!mower) {
    mower = renderer.lawnMower = { ...buildMower(loop), loop, placed: false, at: {} };
    renderer.houseRoot.add(mower.group);
  }
  const age = Number(data.changed_age);
  const since = Number.isFinite(age) ? nowMs / 1000 - age : null;
  // The age grows with every snapshot; the moment it names stays put.
  if (data.status !== mower.status || (since !== null && Math.abs(since - mower.since) > 3)) {
    mower.status = data.status;
    mower.since = since ?? nowMs / 1000;
  }
  mower.night = renderer.weather?.sky === "night" || renderer.daylight === false;
  updateLawnMower(renderer, 0, false, nowMs);
}

// Called from the render loop in both the animated and the still branch.
export function updateLawnMower(renderer, dt, motion, wallMs = Date.now()) {
  const mower = renderer.lawnMower;
  if (!mower) return;
  const { robot, materials, loop, status, at } = mower;
  // Without motion it rests: at the dock if that is where it belongs, else on the lawn's middle.
  if (!motion && (status === "mowing" || status === "returning")) {
    const leg = loop.legs[Math.floor(loop.legs.length / 2)];
    at.x = status === "returning" ? loop.dock[0] : (leg.from[0] + leg.to[0]) / 2;
    at.z = status === "returning" ? loop.dock[1] : (leg.from[1] + leg.to[1]) / 2;
    at.yaw = Math.PI / 2;
  } else {
    mowerPose(loop, status, mower.since, wallMs / 1000, at);
  }
  const dx = at.x - robot.position.x, dz = at.z - robot.position.z;
  const far = Math.hypot(dx, dz);
  const step = CATCH_UP * dt;
  let yaw = at.yaw;
  if (motion && mower.placed && far > step + 0.02) {
    robot.position.x += (dx / far) * step;
    robot.position.z += (dz / far) * step;
    yaw = Math.atan2(dx, dz);
  } else if (!motion || !mower.placed || dt > 0) {
    robot.position.set(at.x, 0, at.z);
  }
  if (!motion || !mower.placed) robot.rotation.y = yaw;
  else {
    const turn = Math.atan2(Math.sin(yaw - robot.rotation.y), Math.cos(yaw - robot.rotation.y));
    robot.rotation.y += turn * (1 - Math.exp(-8 * dt));
  }
  mower.placed = true;
  materials.lamp.color.set(status === "error" ? "#ff5a3c" : mower.night ? "#ffe9a6" : "#cfd8c8");
}

export function disposeMower(mower) {
  const geometries = new Set();
  mower.group.traverse((node) => node.geometry && geometries.add(node.geometry));
  geometries.forEach((geometry) => geometry.dispose());
  Object.values(mower.materials).forEach((material) => material.dispose());
}
