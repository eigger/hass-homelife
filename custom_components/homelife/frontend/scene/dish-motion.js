// The dishwasher (MOT-11). One stands beside the open door, takes a plate from the crate in front
// of one and sets it into the rack (or the other way round), shuts the door by its handle and presses
// the button. The crate's walls hide what is in it, so no plate grows or vanishes in the hand.
import * as THREE from "../vendor/three.module.min.js";
import { holdBoth, inRoot, lookAt, on, reach, restHand } from "./chore-hands.js";
import { pulse, ramp } from "./work-motion.js";

export const DISH_ACTIVITIES = new Set(["load_dishwasher", "unload_dishes"]);
// When each of a round's two plates is reached for, and within that: picked up, set down, done.
const MOVES = [1.45, 2.8], GRAB = 0.45, DROP = 1.0, DONE = 1.35;
// The crate's opening, in resident units.
export const CRATE = [0.04, 0.17, 0.157];

const flat = new THREE.Quaternion(), tip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
const facing = new THREE.Quaternion(), start = new THREE.Quaternion();
// Flat in the crate, its two held edges to the left and right.
const AT_CRATE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);

// What the machine and the plate in hand are doing `t` seconds into a round.
export function dishPlan(t, unloading, round) {
  const open = pulse(t, 0.5, 1.1, 4.55, 5.25), slide = pulse(t, 1.1, 1.5, 4.15, 4.55);
  let u = -1, slot = 0;
  MOVES.forEach((start, i) => {
    if (t < start || t >= start + DONE) return;
    u = t - start;
    slot = unloading ? 3 - round * 2 - i : round * 2 + i;
  });
  const held = MOVES.filter((start) => t - start >= GRAB).length, put = MOVES.filter((start) => t - start >= DROP).length;
  const along = u < 0 ? 0 : ramp(u, GRAB, DROP);
  return {
    open, slide, u, slot, inRack: unloading ? 4 - round * 2 - held : round * 2 + put,
    holding: u >= GRAB && u < DROP,
    // 0 at the crate, 1 at the rack; where the plate is, and where the hands are on their way to.
    plate: unloading ? 1 - along : along,
    // Hands off their rest and on the plate.
    busy: u < 0 ? 0 : pulse(u, 0, GRAB, DROP, DONE),
    handle: pulse(t, 0, 0.5, 0.95, 1.2) + pulse(t, 4.1, 4.55, 5.2, 5.75),
    rim: pulse(t, 0.9, 1.15, 1.25, 1.65) + pulse(t, 3.95, 4.3, 4.4, 4.75),
    press: pulse(t, 4.75, 5.55, 5.62, 5.99),
  };
}

export function moveMachine(machine, plan) {
  machine.door.rotation.x = plan.open * Math.PI / 2;
  machine.rack.visible = plan.open > 0.02;
  machine.rack.position.z = machine.in + (machine.out - machine.in) * plan.slide;
  machine.plates.forEach((plate, i) => { plate.visible = i < plan.inRack; });
}

// Puts `plate` on its way between the crate and its slot: flat at the crate, standing in the rack.
export function placePlate(rig, plate, machine, plan, crate = CRATE) {
  const along = plan.plate;
  rig.root.getWorldQuaternion(facing).invert().multiply(machine.rack.getWorldQuaternion(flat)).multiply(tip);
  plate.quaternion.copy(start.copy(AT_CRATE)).slerp(facing, Math.sqrt(along));
  inRoot(rig, machine.rack, machine.slots[plan.slot], to);
  plate.position.set(crate[0], crate[1] + 0.012, crate[2]).lerp(to, along);
  // Low and close on the way: the head is bent over it.
  const arc = Math.sin(Math.PI * along);
  plate.position.z -= 0 * arc;
}

function bend(rig, bow) {
  rig.pelvis.rotation.x = bow;
  for (const leg of rig.legs) leg.rotation.x = -bow;
}

// The shallowest bow from the hips that leaves `goal` (in the resident's frame) within `share` of
// the arm's length from that shoulder; the closest one when none does.
function hinge(rig, hand, goal, share) {
  const length = (-rig.elbows[hand].position.y + Math.hypot(rig.hands[hand].position.y, rig.hands[hand].position.z)) * share;
  const short = (bow) => {
    bend(rig, bow);
    rig.arms[hand].updateWorldMatrix(true, false);
    return rig.root.worldToLocal(rig.arms[hand].getWorldPosition(shoulder)).distanceTo(goal) - length;
  };
  let low = 0, high = 0;
  for (let step = 0.1; step <= 1.2; step += 0.1) {
    if (short(step) < short(high)) high = step;
    if (short(high) <= 0) break;
  }
  if (short(high) > 0) return high;
  if (short(0) <= 0) return 0;
  for (let i = 0; i < 7; i++) {
    const middle = (low + high) / 2;
    if (short(middle) > 0) low = middle;
    else high = middle;
  }
  return high;
}

const want = new THREE.Vector3(), shoulder = new THREE.Vector3();
const to = new THREE.Vector3(), aim = new THREE.Vector3(), edge = new THREE.Vector3(), rest = new THREE.Vector3();
const spot = new THREE.Vector3(), knob = new THREE.Vector3(), press = new THREE.Vector3(), tops = [[0, 0, -0.046], [0, 0, 0.046]];
const goals = [new THREE.Vector3(), new THREE.Vector3()];

export function poseDishes(rig, t, { parts, unloading }, machine, round) {
  const plan = dishPlan(t, unloading, round);
  moveMachine(machine, plan);
  const { plate } = parts;
  parts.pile.visible = false;
  parts.crate.visible = true;
  plate.visible = plan.holding;
  if (plan.u >= 0) placePlate(rig, plate, machine, plan);
  // Where the work is now: the handle, the rack's rim, the plate's next place, or the button.
  // Each takes over by its own weight, so nothing jumps from one to the next.
  for (let hand = 0; hand < 2; hand++) restHand(rig, hand, goals[hand]);
  const handle = Math.min(1, plan.handle), rim = Math.min(1, plan.rim);
  inRoot(rig, machine.door, machine.handle, knob);
  inRoot(rig, machine.rack, machine.rim, spot);
  goals[1].lerp(knob, handle);
  goals[0].lerp(spot, rim).lerp(inRoot(rig, machine.model, machine.button, press), plan.press);
  goals[0].z += 0.05 * Math.sin(Math.PI * plan.press);
  aim.set(0, 0, 0);
  if (plan.u >= 0) {
    // Hands on the plate's two edges: picked up where it is, carried with it, then back to rest.
    for (let hand = 0; hand < 2; hand++) goals[hand].lerp(on(plate, tops[hand], edge), plan.busy);
    aim.copy(plate.position);
  }
  const side = aim.x * plan.busy + knob.x * handle + spot.x * rim;
  const down = Math.min(1, Math.max(plan.busy, handle, rim, plan.press));
  // The body moves along the machine until the working shoulder is in line with its work, and a
  // little toward the button and the plate's place; the feet step after it (foot-steps.js).
  const out = Math.hypot(press.x, press.z) || 1, far = Math.hypot(aim.x, aim.z) || 1, lean = 0.02 * plan.busy * plan.plate;
  const across = (handle * (knob.x - 0.07) + rim * (spot.x + 0.07)) * 0.45 + plan.busy * plan.plate * aim.x * 0.6;
  rig.pelvis.position.x = Math.max(-0.1, Math.min(0.1, across)) + press.x / out * 0.022 * plan.press + aim.x / far * lean;
  rig.pelvis.position.z = press.z / out * 0.022 * plan.press + aim.z / far * lean;
  rig.spine.rotation.set(-0.05, Math.max(-0.8, Math.min(0.8, side * 6)) + 0.075 * down, 0);
  // Bend from the hips, with straight legs: a shoe has no ankle of its own and would tip with a
  // bent knee. Each thing worked at asks for as deep a bow as brings it within the arm.
  let bow = 0.3 * pulse(t, 0.4, 1.2, 4.45, 5.3);
  if (handle > 0) bow = Math.max(bow, handle * hinge(rig, 1, inRoot(rig, machine.door, machine.handle, want), 0.93));
  if (rim > 0) bow = Math.max(bow, rim * hinge(rig, 0, inRoot(rig, machine.rack, machine.rim, want), 0.93));
  if (plan.busy > 0) {
    for (let hand = 0; hand < 2; hand++) bow = Math.max(bow, plan.busy * hinge(rig, hand, on(plate, tops[hand], want), 0.93));
  }
  bend(rig, bow);
  rig.spine.rotation.x = -0.05 - 0.7 * Math.min(1, bow);
  for (let hand = 0; hand < 2; hand++) reach(rig, hand, goals[hand]);
  if (plan.holding) holdBoth(rig, plate, tops);
  // The eyes go ahead of the hands, from straight ahead: a hand at rest is beside the hip.
  rest.set(0, 0.22, 0.2).lerp(knob, handle).lerp(spot, rim).lerp(press, plan.press).lerp(aim, plan.busy);
  lookAt(rig, rest, 0.5);
}
