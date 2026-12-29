// Floor cleaning (MOT-13): which tool a place is cleaned with, the two tools themselves and which
// way to face so that the head has floor in front of it. The motion is in chore-motion.js.
import * as THREE from "../vendor/three.module.min.js";
import { insideWalls } from "../resident-floor-spot.js";
import { furnitureIncludingPlacedLamp, furnitureRect, isFloorCovering } from "./shared.js";

// Wet and outdoor floors are swept with a brush; every other room has dry floor for the vacuum.
const BRUSHED = new Set(["bathroom", "yard"]);
export const cleaningTool = (spaceKind) => BRUSHED.has(spaceKind) ? "brush" : "vacuum";

// Resident units, like every prop. Parts are put into the group that `put` belongs to.
export function putter(group) {
  return (geometry, color, x = 0, y = 0, z = 0, tilt = 0) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
    mesh.position.set(x, y, z);
    mesh.rotation.x = tilt;
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
}

const cylinder = (top, bottom, height, sides = 12) => new THREE.CylinderGeometry(top, bottom, height, sides);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

// A wide flat floor head with a soft roller in front, its bottom at y 0.
export const VACUUM_NECK = [0, 0.028, -0.012];
export function vacuumHead(put) {
  put(box(0.15, 0.022, 0.048), "#344655", 0, 0.011, -0.004);
  put(cylinder(0.012, 0.012, 0.146, 10), "#67e1cc", 0, 0.012, 0.022).rotation.z = Math.PI / 2;
  put(box(0.036, 0.022, 0.022), "#a3b6c4", 0, 0.028, -0.012);
}

// From the neck up: a long tube, then the grip with the dust bin and the motor on its far side (+z),
// clear of the hands that hold it from the near side.
export function vacuumHandle(put) {
  put(cylinder(0.0085, 0.0085, 0.14, 10), "#a3b6c4", 0, 0.07, 0);
  put(cylinder(0.011, 0.011, 0.105, 10), "#384655", 0, 0.187, 0);
  put(cylinder(0.022, 0.02, 0.05, 14), "#b9e4ee", 0, 0.162, 0.029);
  put(cylinder(0.014, 0.014, 0.03, 10), "#8d99a3", 0, 0.158, 0.029);
  put(cylinder(0.023, 0.023, 0.032, 14), "#d85b47", 0, 0.204, 0.028);
  put(box(0.016, 0.014, 0.038), "#384655", 0, 0.232, 0.014);
}

// The bristles stand on y 0 under a wooden back; the stick goes into its middle.
export const BRUSH_NECK = [0, 0.045, 0];
export function brushHead(put) {
  put(box(0.14, 0.025, 0.035), "#408e87", 0, 0.043, 0);
  for (let i = -3; i <= 3; i++) put(box(0.017, 0.034, 0.029), "#f1c175", i * 0.019, 0.017, 0);
}
// Fan-shaped bundles of straw tied below the neck. The grip and floor contact
// are the same as on the indoor brush, including on Mori's one-piece tool.
export function broomHead(put) {
  for (let i = -3; i <= 3; i++) {
    const straw = cylinder(0.006, 0.013, 0.062, 7);
    straw.translate(0, 0.031, 0);
    const positions = straw.getAttribute("position");
    for (let j = 0; j < positions.count; j++) {
      positions.setX(j, positions.getX(j) + i * (0.022 - positions.getY(j) * 0.25));
    }
    straw.computeVertexNormals();
    put(straw, i % 2 ? "#f0bd60" : "#de993c", 0, 0, 0).name = "broom-straw";
  }
  put(box(0.068, 0.014, 0.029), "#a33d2d", 0, 0.05, 0);
}
export function brushHandle(put) {
  put(cylinder(0.009, 0.009, 0.25, 8), "#99572b", 0, 0.125, 0);
}

// Fallen leaves by the brush, swept away one after another on each cleaning cycle.
export function addYardLeaves(head) {
  const leaves = new THREE.Group();
  const geometry = new THREE.SphereGeometry(0.018, 8, 6);
  for (const color of ["#c8873f", "#d8ad58", "#a96536"]) {
    const leaf = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 1 }));
    leaves.add(leaf);
  }
  head.add(leaves);
  return leaves;
}

export function animateYardLeaves(leaves, time, motion, active) {
  leaves.visible = active;
  if (!active) return;
  const progress = motion ? ((time % 4.8) + 4.8) % 4.8 / 4.8 : 0.25;
  leaves.children.forEach((leaf, i) => {
    const swept = Math.max(0, Math.min(1, (progress - i * 0.19) / 0.42));
    leaf.position.set(-0.065 + i * 0.055 + swept * 0.045, 0.004, 0.042 + i % 2 * 0.018);
    leaf.scale.set(1 - swept, 0.14 * (1 - swept), 0.55 * (1 - swept));
    leaf.rotation.y = i * 0.8 + swept;
  });
}

// The whole tool in one piece, the handle leaning back from the head. Used by the stand (upright)
// and by Mori and the robot, whose hands do not move it (characters.js).
export function buildTool(tool, lean = 0, inYard = false) {
  const group = new THREE.Group(), head = new THREE.Group(), handle = new THREE.Group();
  group.name = tool;
  const vacuum = tool === "vacuum";
  (vacuum ? vacuumHead : inYard ? broomHead : brushHead)(putter(head));
  (vacuum ? vacuumHandle : brushHandle)(putter(handle));
  handle.position.fromArray(vacuum ? VACUUM_NECK : BRUSH_NECK);
  handle.rotation.x = -lean;
  group.add(head, handle);
  return group;
}

// Mori has no hands: its tool stands off to the side, clear of the face. The robot's is in reach.
const BESIDE = { mori: 0.17, robot: 0.09 };
const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const roll = new THREE.Quaternion();

/**
 * Where the one-piece tool of Mori or the robot is now: its head on the floor also while they hop
 * along, and pushed and pulled with the body where they clean on the spot (``stroke``).
 */
export function moveTool(rig, { walking, stroke, time }) {
  const { prop, root } = rig;
  if (!prop || !root) return;
  const push = stroke ? 0.5 - 0.5 * Math.cos(time * Math.PI * 2 / 2.4) : 0;
  // The robot rocks from foot to foot, Mori leans into the push.
  if (rig.trunk) rig.trunk.rotation.x += 0.12 * push;
  else if (stroke) {
    root.rotation.z = 0.035 * Math.sin(time * Math.PI * 2 / 4.8);
    if (rig.head) rig.head.rotation.x += 0.14 * push;
  }
  // Never further out than there is floor. The head stands 0.18 ahead at rest.
  const ahead = stroke ? Math.min(0.05 * push - 0.015, Math.max(-0.04, (rig.sweepReach ?? Infinity) - 0.18)) : 0;
  const floor = walking ? (0.02 - root.position.y) / root.scale.y : 0;
  // The body's roll does not lift the head.
  roll.setFromAxisAngle(Z, -root.rotation.z);
  prop.position.set(rig.trunk ? BESIDE.mori : BESIDE.robot, floor, ahead).applyQuaternion(roll);
  prop.quaternion.setFromAxisAngle(Y, stroke ? 0.12 * (1 - 2 * push) : 0).premultiply(roll);
}

// The height along the handle that Mori and the robot's tool is held at, at most.
const GRIP_TOP = 0.235, STRETCH = 1.35;
const DOWN = new THREE.Vector3(0, -1, 0), shoulder = new THREE.Vector3(), point = new THREE.Vector3(), best = new THREE.Vector3();

/** The arm nearest to the stick of a one-piece tool takes hold of it (rigs without elbows). */
export function holdTool(rig) {
  const handle = rig.prop.children[0]?.children[1], reach = rig.handReach;
  if (!handle || !reach || !rig.arms?.length) return;
  handle.updateWorldMatrix(true, false);
  let held = null, off = Infinity;
  for (const arm of rig.arms) {
    arm.parent.updateWorldMatrix(true, false);
    for (let at = 0.05; at <= GRIP_TOP; at += 0.005) {
      arm.parent.worldToLocal(handle.localToWorld(point.set(0, at, 0)));
      const miss = Math.abs(point.distanceTo(shoulder.copy(arm.position)) - reach);
      if (miss < off) { off = miss; held = arm; best.copy(point); }
    }
  }
  if (!held) return;
  best.sub(held.position);
  const far = best.length();
  held.quaternion.setFromUnitVectors(DOWN, best.divideScalar(far));
  held.scale.y = Math.max(1, Math.min(STRETCH, far / reach));
  rig.toolArm = held;
}

// Plan units. How far ahead the head reaches from the middle of the body, and half its width.
const AHEAD = 0.5;
const SIDE = { vacuum: 0.13, brush: 0.2 };
const TURNS = [0, 1, -1, 2, -2, 3, -3, 4].map((step) => step * Math.PI / 4);

/**
 * Which way to clean from ``point``: the first turn from ``preferred`` with room for the whole
 * stroke, else the roomiest one. ``clear`` is how far the middle of the head may go, in plan units.
 */
export function sweepFacing(world, space, point, preferred, tool, lamp) {
  const rects = furnitureIncludingPlacedLamp(world, lamp)
    .filter((item) => item.room_id === space.id && !isFloorCovering(item.kind)
      && (world.furniture_sizes?.[item.kind] || item.kind === "lamp"))
    .map((item) => furnitureRect(space, world.furniture_sizes?.[item.kind], item.x, item.y, world.rotations?.[item.id]));
  const radius = SIDE[tool];
  const free = (x, y) => insideWalls(space, [{ x, y, radius }])
    && !rects.some((rect) => Math.abs(x - rect.x) < rect.halfWidth + radius && Math.abs(y - rect.y) < rect.halfDepth + radius);
  let best = { yaw: preferred, clear: 0 };
  for (const turn of TURNS) {
    const yaw = preferred + turn;
    let clear = 0;
    for (let at = 0.2; at <= AHEAD + 1e-6; at += 0.05) {
      if (!free(point.x + Math.sin(yaw) * at, point.y + Math.cos(yaw) * at)) break;
      clear = at;
    }
    if (clear > best.clear) best = { yaw, clear };
    if (clear >= AHEAD - 0.01) break;
  }
  return best;
}
