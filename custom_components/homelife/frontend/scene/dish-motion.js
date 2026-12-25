// The dishwasher (MOT-11). One stands beside the open door, takes a plate from the crate at one's
// side and sets it into the rack (or the other way round), shuts the door by its handle and presses
// the button. The crate's walls hide what is in it, so no plate grows or vanishes in the hand.
import * as THREE from "../vendor/three.module.min.js";
import { crouchLegs } from "./arm-ik.js";
import { holdBoth, inRoot, lookAt, on, reach, restHand, stepTo } from "./chore-hands.js";
import { pulse, ramp } from "./work-motion.js";

export const DISH_ACTIVITIES = new Set(["load_dishwasher", "unload_dishes"]);
// When each of a round's two plates is reached for, and within that: picked up, set down, done.
const MOVES = [1.45, 2.8], GRAB = 0.45, DROP = 1.0, DONE = 1.35;
// The crate's opening, in resident units.
export const CRATE = [-0.12, 0.17, 0.11];

const flat = new THREE.Quaternion(), tip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
const facing = new THREE.Quaternion(), start = new THREE.Quaternion();
// Flat in the crate, turned so that its two held edges lie across the way one faces it.
const AT_CRATE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2 - 0.7);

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
    rim: pulse(t, 0.9, 1.15, 1.32, 1.5) + pulse(t, 4.1, 4.35, 4.4, 4.65),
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
export function placePlate(rig, plate, machine, plan) {
  const along = plan.plate;
  rig.root.getWorldQuaternion(facing).invert().multiply(machine.rack.getWorldQuaternion(flat)).multiply(tip);
  plate.quaternion.copy(start.copy(AT_CRATE)).slerp(facing, Math.sqrt(along));
  inRoot(rig, machine.rack, machine.slots[plan.slot], to);
  plate.position.set(CRATE[0], CRATE[1] + 0.012, CRATE[2]).lerp(to, along);
  // Low and close on the way: the head is bent over it.
  const arc = Math.sin(Math.PI * along);
  plate.position.y -= 0.02 * arc;
  plate.position.z -= 0.02 * arc;
}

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
  goals[1].lerp(knob, handle).lerp(spot, rim);
  goals[0].lerp(inRoot(rig, machine.model, machine.button, press), plan.press);
  goals[0].z += 0.05 * Math.sin(Math.PI * plan.press);
  aim.set(0, 0, 0);
  if (plan.u >= 0) {
    // Hands on the plate's two edges: picked up where it is, carried with it, then back to rest.
    for (let hand = 0; hand < 2; hand++) goals[hand].lerp(on(plate, tops[hand], edge), plan.busy);
    aim.copy(plate.position);
  }
  const side = aim.x * plan.busy + knob.x * handle + spot.x * rim;
  const down = Math.min(1, Math.max(plan.busy, handle * plan.open, rim));
  // Half a step toward the plate's place; turn to it, bend the knees and the back for what is low.
  stepTo(rig, aim, 0.11, 0.045 * plan.busy * plan.plate);
  // And toward the handle or the rim, which are further than an arm from where one stands.
  for (const [point, weight] of [[knob, handle], [spot, rim]]) {
    const far = Math.hypot(point.x, point.z), step = Math.min(0.08, Math.max(0, far - 0.08)) / (far || 1) * weight * (1 - plan.busy);
    rig.pelvis.position.x += point.x * step;
    rig.pelvis.position.z += point.z * step;
  }
  rig.spine.rotation.set(0.08, Math.max(-0.8, Math.min(0.8, side * 6)), 0);
  if (down > 0) crouchLegs(rig, 0.045 * down, rig.footY ?? -0.11);
  // The back bends by what is being done, never by how far out a hand is: it cannot tip over at once.
  rig.spine.rotation.x = 0.08 + 0.3 * handle + 0.15 * rim + 0.2 * plan.busy;
  for (let hand = 0; hand < 2; hand++) reach(rig, hand, goals[hand]);
  if (plan.holding) holdBoth(rig, plate, tops);
  // The eyes go ahead of the hands, from straight ahead: a hand at rest is beside the hip.
  rest.set(0, 0.22, 0.2).lerp(knob, handle).lerp(spot, rim).lerp(press, plan.press).lerp(aim, plan.busy);
  lookAt(rig, rest, 0.5);
}
