// Sitting down to rest (ACT-53..55): on a chair, at a table, in an armchair and on the sofa. The seat
// and the hips never move; the head, the upper body, the hands and the legs do. Every round begins
// and ends in the seat's own base pose and shows a different act than the one before, so nothing
// jumps and nothing repeats at once. Positions are in resident units (+z in front, y up from the feet).
import * as THREE from "../vendor/three.module.min.js";
import { bow, eyelids, onHead, reach } from "./social-motion.js";
import { pulse } from "./work-motion.js";

const goal = new THREE.Vector3(), point = new THREE.Vector3();
const homes = [new THREE.Vector3(), new THREE.Vector3()];
const side = (hand) => (hand ? 1 : -1);
const mod = (x, n) => ((x % n) + n) % n;
export const SEAT_ROUND = 10;

// Where the hands lie between two acts: on the arms of a chair, on the near edge of a table, or in
// the lap. Furniture names the places in userData.contacts; one that is out of reach is left alone.
function settleHands(rig, furniture) {
  const { armrests, edges } = furniture?.userData.contacts ?? {};
  for (let hand = 0; hand < 2; hand++) homes[hand].set(side(hand) * 0.05, 0.158, 0.074);
  for (const at of armrests ?? []) {
    rig.root.worldToLocal(furniture.localToWorld(point.fromArray(at)));
    if (Math.abs(point.x) > 0.1 && Math.abs(point.x) < 0.175 && point.y > 0.16 && point.y < 0.24) homes[point.x > 0 ? 1 : 0].copy(point);
  }
  for (const at of edges ?? []) {
    rig.root.worldToLocal(furniture.localToWorld(point.fromArray(at)));
    // The other place's edge is on the far side.
    if (Math.abs(point.x) > 0.02 || point.z < 0.05 || point.z > 0.11 || point.y < 0.18 || point.y > 0.29) continue;
    for (let hand = 0; hand < 2; hand++) homes[hand].set(side(hand) * 0.045, point.y, point.z);
  }
}

function hold(rig, hand) {
  reach(rig, hand, goal.copy(homes[hand]));
}

// Bring the right hand to a point on the head and back.
function toHead(rig, x, y, z, weight) {
  goal.copy(homes[1]).lerp(onHead(rig, x, y, z), weight);
  goal.z += bow(weight);
  reach(rig, 1, goal);
}

// ------------------------------------------------------------------ acts
// Look to one side, then to the other, shifting the weight along.
function look(rig, t) {
  const way = pulse(t, 0.5, 1.7, 3.4, 4.6) - pulse(t, 4.6, 5.8, 7.8, 9.2);
  rig.head.rotation.y += 0.42 * way;
  rig.head.rotation.x -= 0.06 * Math.abs(way);
  rig.spine.rotation.y += 0.12 * way;
  rig.spine.rotation.z -= 0.05 * way;
  for (const eye of rig.eyes) eye.mesh.position.x = eye.x + 0.004 * way;
  hold(rig, 0);
  hold(rig, 1);
}

// Dangle the legs in turn and watch them.
function dangle(rig, t) {
  const on = pulse(t, 0.6, 1.6, 7.8, 9.2);
  for (let leg = 0; leg < 2; leg++) rig.legs[leg].rotation.x -= 0.26 * on * (0.5 - 0.5 * Math.cos(t * 3.4 + leg * Math.PI));
  rig.spine.rotation.x += 0.06 * on;
  rig.spine.rotation.z += 0.035 * on * Math.sin(t * 1.7);
  rig.head.rotation.x += 0.2 * on;
  hold(rig, 0);
  hold(rig, 1);
}

// Rest the chin on a hand while the thoughts wander.
function ponder(rig, t) {
  const on = pulse(t, 0.6, 1.9, 7.8, 9.3);
  rig.spine.rotation.x += 0.09 * on;
  rig.head.rotation.x += 0.08 * on;
  rig.head.rotation.y += on * (-0.1 + 0.12 * Math.sin(t * 0.9));
  rig.head.rotation.z -= 0.1 * on;
  hold(rig, 0);
  toHead(rig, 0.028, -0.092, 0.086, on);
}

// Both arms go up and the back arches.
function stretch(rig, t) {
  const up = pulse(t, 2, 3.7, 5, 6.8);
  rig.spine.rotation.x -= 0.14 * up;
  rig.head.rotation.x -= 0.2 * up;
  eyelids(rig, 1 - 0.85 * up);
  for (let hand = 0; hand < 2; hand++) {
    hold(rig, hand);
    const arm = rig.arms[hand].rotation, elbow = rig.elbows[hand].rotation;
    arm.x += (-2.8 - arm.x) * up;
    arm.z += (side(hand) * 0.3 - arm.z) * up;
    elbow.x += (-0.3 - elbow.x) * up;
  }
}

// Drum the fingers of one hand.
function drum(rig, t) {
  const on = pulse(t, 0.6, 1.4, 6.4, 7.6);
  rig.head.rotation.y -= 0.3 * on;
  rig.head.rotation.x += 0.06 * on;
  rig.spine.rotation.y -= 0.08 * on;
  hold(rig, 0);
  goal.copy(homes[1]);
  goal.y += 0.016 * on * Math.sin(t * 7) ** 2;
  reach(rig, 1, goal);
}

// Sink back and close the eyes for a few slow breaths.
function unwind(rig, t) {
  const on = pulse(t, 0.6, 2.4, 7.6, 9.4);
  rig.spine.rotation.x -= on * (0.1 + 0.025 * Math.sin(t * 1.8));
  rig.head.rotation.x += 0.05 * on;
  rig.head.rotation.z += 0.16 * on;
  eyelids(rig, 1 - 0.9 * on);
  hold(rig, 0);
  hold(rig, 1);
}

function yawn(rig, t) {
  const on = pulse(t, 2.4, 3.9, 5, 6.6);
  rig.head.rotation.x -= 0.24 * on;
  eyelids(rig, 1 - 0.9 * on);
  hold(rig, 0);
  toHead(rig, 0.012, -0.03, 0.13, on);
}

const table = [ponder, look, drum, dangle];
const ACTS = {
  chair: [look, dangle, ponder, stretch],
  dining_table: table,
  tea_table: table,
  board_game: table,
  puzzle_table: table,
  armchair: [unwind, look, ponder, dangle],
  // One yawn in five rounds.
  sofa: [look, unwind, dangle, yawn, ponder],
};
// How far back a seat lets its sitter lean.
const RECLINE = { armchair: 0.12, sofa: 0.2 };

export function poseSeat(rig, furniture, motion, time, phase) {
  const acts = ACTS[rig.seat];
  if (!acts) return;
  const recline = RECLINE[rig.seat] ?? 0;
  rig.spine.rotation.x -= recline;
  rig.head.rotation.x += recline * 0.6;
  settleHands(rig, furniture);
  if (!motion) {
    hold(rig, 0);
    hold(rig, 1);
    return;
  }
  const clock = time + phase * 1.913;
  rig.spine.rotation.x += 0.012 * Math.sin(clock * 1.6);
  acts[mod(Math.floor(clock / SEAT_ROUND), acts.length)](rig, mod(clock, SEAT_ROUND));
}
