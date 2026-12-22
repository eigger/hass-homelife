// How the hands of clay people hold and move pieces: shared by the chores (chore-motion.js) and the
// things looked at and opened around the home (home-motion.js). Points are in resident units.
import * as THREE from "../vendor/three.module.min.js";
import { reachArm } from "./arm-ik.js";

const a = new THREE.Vector3(), b = new THREE.Vector3(), world = new THREE.Vector3(), goal = new THREE.Vector3();
const mix = (x, y, u) => x + (y - x) * u;

// A point beside the body. It follows the step the resident took toward the work.
export const self = (rig, x, y, z, out) => out.set(x + rig.pelvis.position.x, y, z + rig.pelvis.position.z);
export const inRoot = (rig, node, at, out) => {
  node.updateWorldMatrix(true, false);
  return rig.root.worldToLocal(node.localToWorld(out.fromArray(at)));
};
export const on = (piece, at, out) => out.fromArray(at).multiply(piece.scale).applyQuaternion(piece.quaternion).add(piece.position);
export const reach = (rig, hand, point) => reachArm(rig, hand, rig.root.localToWorld(world.copy(point)));
export const handAt = (rig, hand, out) => {
  rig.hands[hand].updateWorldMatrix(true, false);
  return rig.root.worldToLocal(rig.hands[hand].getWorldPosition(out));
};
export const restHand = (rig, hand, out) => self(rig, hand ? 0.092 : -0.092, 0.15, 0.03, out);

// Put the grip of a piece in the hand after the arm has gone as far as it can.
export function hold(rig, hand, piece, grip) {
  reach(rig, hand, on(piece, grip, a));
  piece.position.add(handAt(rig, hand, b).sub(on(piece, grip, a)));
}

// Two hands carry one piece: it sits midway between where they really are.
export function holdBoth(rig, piece, grips) {
  for (let hand = 0; hand < 2; hand++) reach(rig, hand, on(piece, grips[hand], a));
  const { x, y, z } = handAt(rig, 0, b).sub(on(piece, grips[0], a)).add(handAt(rig, 1, goal)).sub(on(piece, grips[1], a));
  piece.position.add(a.set(x, y, z).multiplyScalar(0.5));
}

// Seats stand clear of the furniture. Close what the short arms cannot, without leaving the seat.
export function stepTo(rig, point, gap, limit = 0.17, back = 0) {
  const distance = Math.hypot(point.x, point.z);
  const step = Math.max(-back, Math.min(limit, distance - gap)) / (distance || 1);
  rig.pelvis.position.x = point.x * step;
  rig.pelvis.position.z = point.z * step;
}

export function lookAt(rig, point, weight = 1, base = 0) {
  const x = point.x - rig.pelvis.position.x, z = point.z - rig.pelvis.position.z;
  const yaw = Math.max(-0.7, Math.min(0.7, Math.atan2(x, Math.max(0.03, z))));
  const pitch = Math.max(-0.3, Math.min(0.45, Math.atan2(0.33 - point.y, Math.hypot(x, z)) * 0.6));
  rig.head.rotation.y = mix(rig.head.rotation.y, yaw, weight);
  rig.head.rotation.x = mix(base, pitch, weight) - rig.spine.rotation.x * 0.4;
}

export function squint(rig, amount) {
  for (const eye of rig.eyes) eye.mesh.scale.y *= 1 - amount;
}
