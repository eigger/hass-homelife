// Chores, hobbies, exercise and parcels for clay people (ACT-24..36). Each pose is a function of the
// same six-second resident clock as work-motion.js, so the furniture's reaction can follow the hands.
// Positions are in resident units (+z in front, y up from the feet) unless a contact gives the frame.
import * as THREE from "../vendor/three.module.min.js";
import { crouchLegs } from "./arm-ik.js";
import { attachProp } from "./character-rig.js";
import { handAt, hold, holdBoth, inRoot, lookAt, on, reach, restHand, self, squint, stepTo } from "./chore-hands.js";
import { CHORES } from "./chore-props.js";
import { HOME_STILL, poseHome } from "./home-motion.js";
import { pulse, ramp } from "./work-motion.js";

const CYCLE = 6;
const BARE = new Set(["household_piano", "exercise_lift", "exercise_stretch", "exercise_yoga", "exercise_walk", "exercise_run", "watch_machine",
  "admire", "household_admire", "household_fish"]);
const Y = new THREE.Vector3(0, 1, 0);
const a = new THREE.Vector3(), b = new THREE.Vector3(), world = new THREE.Vector3();
const goal = new THREE.Vector3(), from = new THREE.Vector3(), direction = new THREE.Vector3();
const mix = (x, y, u) => x + (y - x) * u;

export const choreTime = (time, phase = 0) => (((time + phase * 1.913) % CYCLE) + CYCLE) % CYCLE;
const choreTurn = (time, phase = 0) => Math.floor((time + phase * 1.913) / CYCLE);

// Whether this rig acts the activity out here, with the prop that was built for it.
export function choreOf(rig, activity) {
  if (!rig.spine || !rig.hands?.[1] || !rig.head) return null;
  const chore = CHORES[activity];
  if (chore) return rig.prop?.userData.chore === chore ? chore : null;
  return !rig.prop && BARE.has(activity) ? activity : null;
}

// The tool goes along while cleaning and on its way back, a basket on every walk. Everything else
// is picked up at the furniture.
export function chorePropShown(activity, walking, cleaning) {
  if (activity === "household_return_tool") return walking;
  return !walking || Boolean(cleaning) || ["household_clean_floor", "household_load", "household_hang"].includes(activity);
}

// Bits leave the mouth of a packet one after another and speed up on the way down.
function pour(bits, start, end, t, rate, spread) {
  bits.visible = true;
  bits.children.forEach((bit, i) => {
    const u = (t * rate + i / bits.children.length) % 1;
    bit.position.lerpVectors(start, end, u);
    bit.position.y = mix(start.y, end.y, u * u);
    bit.position.x += spread * Math.sin(i * 2.4) * u;
    bit.position.z += spread * Math.cos(i * 2.4) * u;
  });
}

// Both hands straighten the front of the clothes.
function tidyClothes(rig, t, amount) {
  const tug = Math.sin(t * 8) * 0.009;
  for (let hand = 0; hand < 2; hand++) {
    restHand(rig, hand, goal).lerp(self(rig, (hand ? 1 : -1) * 0.046, 0.162 + (hand ? tug : -tug), 0.072, b), amount);
    reach(rig, hand, goal);
  }
  rig.head.rotation.x += 0.24 * amount;
}

// ------------------------------------------------------------------ ACT-24, MOT-13
// Two push and pull strokes on one strip of floor, then over to the next one.
const STRIP = 4.8;
const NO_STROKE = { push: 0, side: 0 };
function strip(t, turn) {
  const side = turn % 2 ? -1 : 1;
  return { push: t < STRIP ? 0.5 - 0.5 * Math.cos(t * Math.PI * 2 / (STRIP / 2)) : 0,
    side: side * (1 - 2 * ramp(t, STRIP, 5.9)) };
}

function sweep(rig, t, { parts, vacuum }, walking, carried, oneHand, turn, moving) {
  const { head, handle } = parts;
  // Pushed and pulled only where one stands; on the way the head just rolls on ahead.
  const { push, side } = vacuum && moving && !carried && !walking ? strip(t, turn) : NO_STROKE;
  const stroke = carried ? 0 : Math.sin(t * Math.PI * 4 / 3);
  if (vacuum) {
    // The body goes with the head, far enough for the feet to step.
    if (!walking) rig.pelvis.position.set(0.022 * side, rig.pelvis.position.y, 0.036 * push);
    rig.spine.rotation.set(0.21 + 0.1 * push, -0.58 + 0.1 * side, 0);
  // The short arms only share one handle while the lower shoulder leads.
  } else rig.spine.rotation.set(0.25, -0.45 + stroke * 0.23, 0);
  rig.head.rotation.y += vacuum ? 0.5 + 0.16 * side : 0.5;
  if (!walking) rig.head.rotation.x = 0.16 + 0.05 * push;
  // Undo the hop of the walk, so the head of the tool never leaves the floor.
  // Just taken out it is held clear of the stand. The vacuum rolls along the floor when walked with.
  const floor = carried && !(vacuum && walking) ? 0.035 : walking ? (0.02 - rig.root.position.y) / rig.root.scale.y : 0;
  const { x: shiftX, z: shiftZ } = walking ? NO_SHIFT : rig.pelvis.position;
  if (vacuum) {
    // Never further out than there is floor (floor-care.js).
    const ahead = Math.min(0.146 + 0.042 * push + shiftZ, Math.max(0.13, rig.sweepReach ?? Infinity));
    head.position.set(0.05 + 0.03 * side + shiftX, floor, ahead);
    head.rotation.y = 0.2 + 0.16 * side;
  } else {
    head.position.set(0.093 + 0.05 * stroke + shiftX, floor, 0.129 - 0.016 * stroke * stroke);
    head.rotation.y = 0.2 + 0.3 * stroke;
  }
  on(head, head.userData.contacts.neck, handle.position);
  direction.set((vacuum ? -0.043 : -0.056) + shiftX, vacuum ? 0.231 : 0.239, (vacuum ? 0.07 : 0.064) + shiftZ)
    .sub(handle.position).normalize();
  handle.quaternion.setFromUnitVectors(Y, direction);
  const { low, high } = handle.userData.contacts;
  slide(rig, 0, handle, high, 0.24);
  if (!oneHand) slide(rig, 1, handle, low, handle.userData.held[0] - 0.034);
}
const NO_SHIFT = { x: 0, z: 0 };

// A hand slides along the handle from its usual place until the arm is long enough.
function slide(rig, hand, handle, along, end) {
  inRoot(rig, rig.arms[hand].parent, rig.arms[hand].position.toArray(), b);
  let held = along, best = Infinity;
  for (let i = 0; i <= 16 && best > REACH; i++) {
    // Nearest places first, on either side of the usual one.
    const s = Math.max(0.1, Math.min(end, along + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.01));
    const far = a.copy(handle.position).addScaledVector(direction, s).distanceTo(b);
    if (far < best) { best = far; held = s; }
  }
  handle.userData.held[hand] = held;
  a.copy(handle.position).addScaledVector(direction, held);
  reach(rig, hand, a);
}
const REACH = 0.093;

// ------------------------------------------------------------------ laundry, ACT-25..27
const BASKET = [0.155, 0, 0.045];
function carryBasket(rig, parts) {
  for (const piece of Object.values(parts)) piece.visible = piece === parts.basket;
  parts.basket.position.set(0, 0.145, 0.125);
  for (let hand = 0; hand < 2; hand++) reach(rig, hand, on(parts.basket, parts.basket.userData.contacts.rims[hand], a));
}

const DRUM = new THREE.Vector3(0, 0.2, 0.23);
function load(rig, t, { parts }, washer) {
  const drum = washer ? inRoot(rig, washer.model, washer.drum, from) : from.copy(DRUM);
  // Half a step back while the door swings past.
  const swing = washer ? pulse(t, 0.2, 0.5, 0.65, 1) + pulse(t, 4.5, 4.9, 5.05, 5.4) : 0;
  stepTo(rig, drum, 0.135 + 0.1 * swing, 0.17, 0.08);
  // Beside the machine without a seat: sort the basket instead of opening a door out of reach.
  if (Math.hypot(drum.x - rig.pelvis.position.x, drum.z - rig.pelvis.position.z) > 0.25) {
    washer = null;
    drum.copy(DRUM).add(b.set(rig.pelvis.position.x, 0, rig.pelvis.position.z));
  }
  parts.basket.position.fromArray(BASKET).add(b.set(rig.pelvis.position.x, 0, rig.pelvis.position.z));
  const pull = pulse(t, 0, 0.27, 0.32, 0.74), push = pulse(t, 4.35, 4.75, 5.3, 5.7), open = pulse(t, 0.25, 0.85, 4.7, 5.35);
  if (washer) {
    washer.door.rotation.y = 1.85 * open;
    washer.pile.visible = t > 1.9 && open > 0.02;
  }
  let busy = 0, down = 0;
  for (const [i, cloth] of [parts.first, parts.second].entries()) {
    const start = 0.75 + i * 1.75, u = t - start;
    const enter = ramp(u, 0.55, 1.2), inside = ramp(u, 1.15, 1.5);
    cloth.visible = u > 0.32 && u < 1.5;
    cloth.scale.setScalar(ramp(u, 0.3, 0.5));
    if (u < 0 || u > 1.75) continue;
    busy = pulse(u, 0, 0.3, 1.4, 1.75);
    down = pulse(u, 0, 0.3, 0.55, 1);
    // Out of the basket, up past the hip and through the open door. The hand lets go at the rim.
    goal.copy(parts.basket.position).add(b.set(-0.03, 0.12, 0)).lerp(drum, enter);
    goal.y += 0.045 * Math.sin(Math.PI * enter);
    cloth.rotation.set(0, 0, 0.5 - 0.5 * enter);
    cloth.position.copy(restHand(rig, 1, a)).lerp(goal, busy);
    rig.spine.rotation.set(0.1 + 0.24 * Math.max(down, enter * busy), -0.3 * enter * busy + 0.25 * down, 0);
    hold(rig, 1, cloth, cloth.userData.contacts.grip);
    cloth.position.lerp(b.copy(drum).setZ(drum.z + 0.02), inside);
  }
  if (!busy) {
    rig.spine.rotation.x = 0.1 + 0.18 * push;
  }
  // The right hand pulls the door open, the left one swings it shut.
  for (let hand = 0; hand < 2; hand++) {
    if (hand && busy) continue;
    restHand(rig, hand, goal);
    if (washer) goal.lerp(inRoot(rig, washer.door, washer.knob, b), hand ? pull : push);
    reach(rig, hand, goal);
  }
  lookAt(rig, down > 0.4 ? parts.basket.position : drum, 0.8);
}

// ------------------------------------------------------------------ appliances, ACT-56..59
// The way back: the door opens, one cloth after the other leaves the drum for the basket. A machine
// that is running keeps its door shut.
function unload(rig, t, { parts, heap }, washer, again) {
  if (washer?.load.visible) washer = null;
  const drum = washer ? inRoot(rig, washer.model, washer.drum, from) : from.copy(DRUM);
  const swing = washer ? pulse(t, 0.2, 0.5, 0.65, 1) + pulse(t, 4.5, 4.9, 5.05, 5.4) : 0;
  stepTo(rig, drum, 0.135 + 0.1 * swing, 0.17, 0.08);
  if (Math.hypot(drum.x - rig.pelvis.position.x, drum.z - rig.pelvis.position.z) > 0.25) {
    washer = null;
    drum.copy(DRUM).add(b.set(rig.pelvis.position.x, 0, rig.pelvis.position.z));
  }
  parts.basket.position.fromArray(BASKET).add(b.set(rig.pelvis.position.x, 0, rig.pelvis.position.z));
  const pull = pulse(t, 0, 0.27, 0.32, 0.74), push = pulse(t, 4.35, 4.75, 5.3, 5.7), open = pulse(t, 0.25, 0.85, 4.7, 5.35);
  const taken = (t > 1.35 ? 1 : 0) + (t > 3.1 ? 1 : 0), dropped = (t > 2.15 ? 1 : 0) + (t > 3.9 ? 1 : 0);
  if (washer) {
    washer.door.rotation.y = 1.85 * open;
    washer.pile.visible = open > 0.02;
    washer.pile.children.forEach((cloth, i) => { cloth.visible = i < [3, 1, 0][taken]; });
  }
  heap.forEach((cloth, i) => { cloth.visible = again || i < [0, 1, 3][dropped]; });
  let busy = 0, down = 0;
  for (const [i, cloth] of [parts.first, parts.second].entries()) {
    const u = t - 0.75 - i * 1.75;
    const leave = ramp(u, 0.65, 1.25), fall = ramp(u, 1.25, 1.45);
    cloth.visible = u > 0.6 && u < 1.42;
    cloth.scale.setScalar(ramp(u, 0.55, 0.75));
    if (u < 0 || u > 1.75) continue;
    busy = pulse(u, 0, 0.5, 1.4, 1.75);
    down = pulse(u, 0.85, 1.25, 1.4, 1.75);
    goal.copy(drum).lerp(b.copy(parts.basket.position).add(a.set(-0.03, 0.12, 0)), leave);
    goal.y += 0.045 * Math.sin(Math.PI * leave);
    cloth.rotation.set(0, 0, 0.5 * leave);
    // Its grip starts and ends where the empty hand rests.
    cloth.position.copy(restHand(rig, 1, a)).sub(b.fromArray(cloth.userData.contacts.grip)).lerp(goal, busy);
    const inside = busy * (1 - leave);
    rig.spine.rotation.set(0.1 + 0.24 * Math.max(down, inside), -0.3 * inside + 0.25 * down, 0);
    hold(rig, 1, cloth, cloth.userData.contacts.grip);
    cloth.position.y -= 0.035 * fall;
  }
  if (!busy) rig.spine.rotation.x = 0.1 + 0.18 * push;
  for (let hand = 0; hand < 2; hand++) {
    if (hand && busy) continue;
    restHand(rig, hand, goal);
    if (washer) goal.lerp(inRoot(rig, washer.door, washer.knob, b), hand ? pull : push);
    reach(rig, hand, goal);
  }
  lookAt(rig, b.copy(drum).lerp(parts.basket.position, down), 0.8);
}

const upright = new THREE.Quaternion(), flat = new THREE.Quaternion(), tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
// When each plate is reached for, and how long until it is lifted and let go.
const MOVES = [1.55, 2.75], GRAB = 0.42, DROP = 0.86;
// Four plates go in, or come out, over two rounds: two while the door is open. The left hand holds
// the pile, the right one does the rest. A running machine stays shut: the plates are polished.
function dishes(rig, t, { parts, pile, unloading }, machine, round, moving) {
  if (machine?.load.visible) machine = null;
  if (machine) {
    inRoot(rig, machine.model, [0, 0.27, machine.out], from);
    if (Math.hypot(from.x, from.z) > 0.32) machine = null;
  }
  if (!machine) return polish(rig, t, parts, pile, moving);
  const open = pulse(t, 0.35, 0.95, 4.8, 5.4), slide = pulse(t, 1.05, 1.45, 4.2, 4.6);
  // Half a step back for the door, and forward again to reach the handle.
  stepTo(rig, from, mix(0.06, 0.13, pulse(t, 0.3, 0.8, 5, 5.5)), 0.17, 0.1);
  machine.door.rotation.x = open * Math.PI / 2;
  machine.rack.visible = open > 0.02;
  machine.rack.position.z = mix(machine.in, machine.out, slide);
  const held = MOVES.filter((start) => t - start >= GRAB).length, put = MOVES.filter((start) => t - start >= DROP).length;
  const before = round * 2;
  const inRack = unloading ? 4 - before - held : before + put, onPile = unloading ? before + put : 4 - before - held;
  machine.plates.forEach((plate, i) => { plate.visible = i < inRack; });
  pile.forEach((plate, i) => { plate.visible = i < onPile; });
  // A new pile comes in, and a full one goes, while the door is shut.
  const fresh = round === 0 && !unloading ? ramp(t, 0, 0.3) : 1, gone = round === 1 && unloading ? 1 - ramp(t, 5.65, 5.95) : 1;
  parts.pile.scale.setScalar(moving ? Math.max(0.01, fresh * gone) : 1);
  const pull = pulse(t, 0, 0.32, 0.85, 1.15), push = pulse(t, 4.5, 4.82, 5.4, 5.85);
  const rim = pulse(t, 0.85, 1.15, 1.45, 1.8) + pulse(t, 3.8, 4.18, 4.55, 4.85);
  let u = -1, slot = 0, move = 0;
  MOVES.forEach((start, i) => {
    if (t < start || t >= start + 1.2) return;
    u = t - start;
    slot = unloading ? 3 - before - i : before + i;
    move = ramp(u, GRAB, DROP);
  });
  const atRack = u < 0 ? 0 : unloading ? pulse(u, 0, GRAB, GRAB, DROP) : pulse(u, GRAB, DROP, DROP, 1.2);
  const atPile = u < 0 ? 0 : unloading ? pulse(u, GRAB, DROP, DROP, 1.2) : pulse(u, 0, GRAB, GRAB, DROP);
  // The door goes down low, so the body follows the handle.
  const low = (pull + push) * open;
  rig.spine.rotation.set(0.1 + 0.4 * low + 0.42 * rim + 0.42 * atRack + 0.1 * atPile, -0.15 * low - 0.2 * atRack - 0.45 * atPile, 0);
  parts.pile.rotation.x = 0;
  self(rig, -0.08 + 0.03 * atPile, 0.195 + 0.008 * atPile, 0.1, parts.pile.position);
  hold(rig, 0, parts.pile, parts.pile.userData.contacts.grip);
  const { plate } = parts;
  plate.visible = u >= GRAB && u < DROP;
  restHand(rig, 1, goal);
  goal.lerp(inRoot(rig, machine.door, machine.handle, b), pull + push);
  goal.lerp(inRoot(rig, machine.rack, machine.rim, b), rim);
  // Past the front of the shoulder, so that the elbow never folds shut.
  goal.z += 0.02 * Math.sin(Math.PI * Math.min(1, pull + push + rim)) ** 2;
  if (u >= 0) {
    const reached = u < GRAB ? ramp(u, 0, GRAB) : 1 - ramp(u, DROP, 1.2), along = unloading ? 1 - move : move;
    // Flat on the pile, standing across the rack.
    rig.root.getWorldQuaternion(upright).invert().multiply(machine.rack.getWorldQuaternion(flat)).multiply(tilt);
    plate.quaternion.identity().slerp(upright, along);
    plate.position.copy(parts.pile.position);
    plate.position.y += 0.009 * (unloading ? onPile : u < GRAB ? onPile - 1 : onPile);
    plate.position.lerp(inRoot(rig, machine.rack, machine.slots[slot], b), along);
    // Around the front of the body, under the chin.
    plate.position.y += 0.012 * Math.sin(Math.PI * along);
    plate.position.z += 0.02 * Math.sin(Math.PI * along);
    if (plate.visible) hold(rig, 1, plate, plate.userData.contacts.grip);
    else reach(rig, 1, goal.lerp(on(plate, plate.userData.contacts.grip, a), reached));
  } else reach(rig, 1, goal);
  lookAt(rig, b.copy(from).lerp(parts.pile.position, atPile), 0.85);
}

function polish(rig, t, parts, pile, moving) {
  pile.forEach((plate, i) => { plate.visible = i < 1; });
  parts.plate.visible = false;
  parts.pile.scale.setScalar(1);
  const rub = moving ? pulse(t, 0.2, 0.7, 3.8, 4.2) : 1, check = pulse(t, 4, 4.5, 5.3, 5.8);
  rig.spine.rotation.set(0.12 - 0.08 * check, -0.12, 0);
  self(rig, -0.035, 0.19 + 0.02 * check, 0.108, parts.pile.position);
  parts.pile.rotation.x = 0.35 + 0.5 * check;
  hold(rig, 0, parts.pile, parts.pile.userData.contacts.grip);
  restHand(rig, 1, goal).lerp(on(parts.pile, [0.016 + 0.018 * Math.cos(t * 9) * rub, 0.012, 0.018 * Math.sin(t * 9) * rub], b), rub);
  reach(rig, 1, goal);
  lookAt(rig, parts.pile.position, 0.8);
}

// Bent down in front of the glass: the head goes round with the drum, then a closer look with a
// hand against the light.
function watch(rig, t, station, glass, moving) {
  const at = glass ? inRoot(rig, station, glass, from) : from.set(0, 0.2, 0.3);
  stepTo(rig, at, 0.19, 0.12);
  const near = moving ? pulse(t, 2.7, 3.5, 4.9, 5.7) : 0, turn = t * Math.PI;
  rig.spine.rotation.x = 0.36 + 0.13 * near;
  lookAt(rig, at, 0.9);
  if (!moving) return;
  rig.head.rotation.y += 0.17 * Math.sin(turn) * (1 - 0.5 * near);
  rig.head.rotation.x += 0.1 * Math.cos(turn) * (1 - 0.5 * near);
  rig.head.rotation.z += 0.16 * near;
  rig.spine.rotation.y += 0.07 * Math.sin(turn / 2);
  // The hand comes up from the knee to the brow.
  rig.head.updateWorldMatrix(true, false);
  handAt(rig, 1, goal).lerp(rig.root.worldToLocal(rig.head.localToWorld(b.set(0.062, 0.035, 0.12))), near);
  goal.z += 0.02 * Math.sin(Math.PI * near) ** 2;
  if (near > 0) reach(rig, 1, goal);
}

// The rack fills one cloth per cycle. Its user keeps the count until somebody else takes over.
export function hangStep(rack, worker, time, phase, motion) {
  const turn = choreTurn(time, phase), t = choreTime(time, phase);
  if (rack.worker !== worker || turn < rack.start) {
    rack.worker = worker;
    // Joining halfway through waits for the next cloth instead of dropping one on the bar.
    rack.start = turn + (t > 2.4 ? 1 : 0);
  }
  rack.index = Math.max(0, turn - rack.start);
  rack.waiting = turn < rack.start;
  rack.hung = !motion ? 3 : Math.max(0, Math.min(3, turn - rack.start + (t >= HUNG ? 1 : 0)));
}
const HUNG = 3.9;

function hang(rig, t, { parts }, rack, moving) {
  const full = moving && rack && rack.index >= 3;
  const index = rack ? rack.index % 3 : 0;
  const bar = rack ? inRoot(rig, rack.model, rack.slots[index], from) : from.set(0, 0.24, 0.17);
  // Walk along the bar from the last cloth to the next place.
  if (moving && rack?.index) bar.lerp(inRoot(rig, rack.model, rack.slots[(rack.index - 1) % 3], b), 1 - ramp(t, 0, 0.7));
  stepTo(rig, bar, 0.09, 0.205);
  parts.basket.position.fromArray(BASKET).add(b.set(rig.pelvis.position.x, 0, rig.pelvis.position.z));
  const pick = pulse(t, 0, 0.45, 0.6, 1.15), up = ramp(t, 2.7, 3.6), away = ramp(t, 5, 5.7);
  const shake = pulse(t, 1.35, 1.6, 2.3, 2.6) * Math.sin((t - 1.35) * 13);
  rig.spine.rotation.set(0.06 + 0.26 * pick + 0.22 * up * (1 - away), 0.25 * pick, 0);
  const cloth = parts["cloth" + index];
  for (let i = 0; i < 3; i++) parts["cloth" + i].visible = false;
  cloth.visible = !full && !(rack?.waiting && moving) && t > 0.45 && t < HUNG;
  // Gathered in the basket, opened wide in front of the chest, then laid over the bar.
  const spread = ramp(t, 0.9, 1.4);
  cloth.scale.set(mix(0.35, 1, spread), mix(0.3, 1, spread), 1);
  self(rig, 0.085, 0.14, 0.07, cloth.position).lerp(self(rig, 0, 0.215 + 0.028 * shake, 0.098, b), spread);
  cloth.position.lerp(b.copy(bar), up);
  cloth.position.y += 0.03 * Math.sin(Math.PI * up);
  cloth.quaternion.identity();
  if (rack && up) {
    // Settle parallel to the bar when the resident stands side-on.
    direction.set(1, 0, 0).transformDirection(rack.model.matrixWorld);
    rig.root.worldToLocal(world.copy(direction).add(rig.root.getWorldPosition(b)));
    cloth.rotation.y = up * Math.atan(-world.z / (world.x || 1));
    rig.spine.rotation.y += cloth.rotation.y * (1 - away);
  }
  cloth.rotation.x = -0.35 * shake;
  cloth.userData.hem.rotation.x = 0.9 * shake;
  // Keep the corners in the hands: one while it leaves the basket, both once it is open.
  if (cloth.visible) {
    cloth.updateMatrix();
    for (let hand = 0; hand < 2; hand++) reach(rig, hand, on(cloth, cloth.userData.contacts.corners[hand], goal));
    const { x, y, z } = handAt(rig, 0, b).sub(on(cloth, cloth.userData.contacts.corners[0], a));
    handAt(rig, 1, goal).sub(on(cloth, cloth.userData.contacts.corners[1], a));
    cloth.position.add(goal.lerp(b.set(x, y, z).add(goal).multiplyScalar(0.5), spread).multiplyScalar(1 - up));
  }
  const smoothOut = pulse(t, 3.9, 4.3, 4.6, 5);
  for (let hand = 0; hand < 2; hand++) {
    on(cloth, cloth.userData.contacts.corners[hand], goal);
    goal.y -= 0.05 * smoothOut;
    if (full || rack?.waiting) goal.lerp(restHand(rig, hand, b), 1 - pulse(t, 2.7, 3.6, 5, 5.7));
    else goal.lerp(restHand(rig, hand, b), Math.max(away, 1 - ramp(t, 0, 0.45)));
    reach(rig, hand, goal);
  }
  lookAt(rig, pick > 0.4 ? parts.basket.position : bar, 0.75);
}

function fold(rig, t, { parts }, count) {
  const { cloth, basket, stack } = parts;
  const [left, right] = cloth.userData.flaps;
  basket.position.fromArray(BASKET);
  stack.position.set(BASKET[0], 0.062, BASKET[2]);
  const spread = ramp(t, 0, 0.8), one = ramp(t, 1, 1.75), two = ramp(t, 1.95, 2.7), half = ramp(t, 2.9, 3.4);
  const put = ramp(t, 3.7, 4.5), away = ramp(t, 4.7, 5.4);
  const take = ramp(t, 0, 0.35);
  cloth.visible = t > 0.02 && t < 4.6;
  stack.children.forEach((piece, i) => { piece.visible = i < Math.min(4, count + (t >= 4.6 ? 1 : 0)); });
  rig.spine.rotation.set(0.14 + 0.3 * put * (1 - away), 0.22 * put * (1 - away), 0);
  cloth.scale.set(1, mix(1, 1.9, half), mix(mix(0.5, 1, spread), 0.52, half)).multiplyScalar(Math.max(0.01, take));
  cloth.position.set(0, 0.183, 0.115 - 0.017 * half).lerp(b.set(BASKET[0] - 0.02, 0.085 + 0.017 * Math.min(3, count), BASKET[2] + 0.012), put);
  cloth.position.y += 0.05 * Math.sin(Math.PI * put);
  cloth.rotation.set(0.3 * (1 - put), 0, 0);
  left.rotation.z = -(1.5 * (1 - spread) + 3.02 * one);
  right.rotation.z = 1.5 * (1 - spread) + 2.98 * two;
  for (let hand = 0; hand < 2; hand++) {
    // The free hand steadies the middle while the other brings its flap over.
    const flap = hand ? right : left, busy = hand ? pulse(t, 1.75, 1.95, 2.7, 2.95) : pulse(t, 0.8, 1, 1.75, 1.95);
    on(cloth, cloth.userData.contacts.corners[hand], goal);
    if (put) goal.x += (hand ? 1 : 0.2) * -0.012 * put;
    b.fromArray(flap.userData.edge).applyQuaternion(flap.quaternion).add(flap.position);
    goal.lerp(b.multiply(cloth.scale).applyQuaternion(cloth.quaternion).add(cloth.position), Math.max(busy, spread < 1 ? 1 : 0));
    goal.lerp(restHand(rig, hand, b), take < 1 ? 1 - take : hand ? Math.max(away, ramp(t, 4.45, 4.8)) : Math.max(away, put * 0.8));
    reach(rig, hand, goal);
  }
  // The right hand carries it to the basket and lets it drop onto the pile.
  if (put) cloth.position.addScaledVector(handAt(rig, 1, b).sub(on(cloth, cloth.userData.contacts.corners[1], a)), put * (1 - ramp(t, 4.25, 4.5)));
  lookAt(rig, put > 0.5 && !away ? stack.position : cloth.position, 0.8);
}

// ------------------------------------------------------------------ ACT-28, ACT-29, ACT-30
function water(rig, t, { parts, stream }, soil, model) {
  const { can } = parts;
  const { grip, tip } = can.userData.contacts;
  const spot = soil ? inRoot(rig, model, soil, from) : from.set(0.03, 0.1, 0.3);
  stepTo(rig, spot, 0.285, 0.17, 0.08);
  const distance = Math.hypot(spot.x - rig.pelvis.position.x, spot.z - rig.pelvis.position.z);
  const near = distance < 0.36;
  const pouring = near ? pulse(t, 0.6, 1.4, 4, 4.7) : 0;
  const across = 0.022 * Math.sin(t * 2.1) * pouring;
  rig.spine.rotation.set(0.1 + 0.16 * pouring, -0.2, 0);
  can.rotation.set(0.05 + 0.42 * pouring, Math.atan2(spot.x + across - rig.pelvis.position.x - 0.1, distance), 0, "YXZ");
  can.scale.setScalar(0.85);
  self(rig, 0.115 - 0.015 * pouring, 0.165 + 0.072 * pouring, 0.045 + 0.06 * pouring, can.position).sub(a.fromArray(grip).multiply(can.scale).applyQuaternion(can.quaternion));
  hold(rig, 1, can, grip);
  reach(rig, 0, restHand(rig, 0, goal).lerp(self(rig, -0.066, 0.19, 0.062, b), pouring));
  lookAt(rig, spot, 0.85);
  // Only while the spout is over the pot does the water start, and it always ends in the soil.
  on(can, tip, a);
  spot.x += across;
  const run = Math.hypot(spot.x - a.x, spot.z - a.z), drop = a.y - spot.y;
  stream.visible = pouring > 0.8 && drop > 0.008 && run < 0.16;
  if (!stream.visible) return;
  stream.position.copy(a);
  stream.rotation.y = Math.atan2(spot.x - a.x, spot.z - a.z);
  stream.scale.set(0.09, drop, Math.max(0.012, run));
}

export const feedLevel = (t) => ramp(t, 1.9, 3.9);
function feed(rig, t, { parts, bits }, rim, model) {
  const { bag } = parts;
  const { sides, mouth } = bag.userData.contacts;
  const { flap } = bag.userData;
  const bowl = rim ? inRoot(rig, model, rim, from) : from.set(0, 0.05, 0.2);
  stepTo(rig, bowl, 0.165);
  const peel = pulse(t, 0.1, 0.9, 4.9, 5.6), tip = pulse(t, 1.05, 1.75, 4, 4.7);
  const shake = tip > 0.9 ? Math.sin(t * 17) * 0.007 : 0;
  rig.spine.rotation.set(0.24 + 0.06 * tip, 0, 0);
  crouchLegs(rig, 0.004 + 0.012 * tip, rig.footY);
  flap.rotation.x = -1.65 * peel;
  // The grip slides from the top corners to the middle as the packet tips over.
  for (const side of sides) side[1] = 0.048 - 0.058 * tip;
  bag.rotation.x = 2.15 * tip;
  self(rig, 0, 0.134 + 0.032 * tip + shake, 0.092 + 0.014 * tip + 0.016 * Math.sin(Math.PI * tip), bag.position);
  holdBoth(rig, bag, sides);
  // One hand leaves the side of the bag to fold its top back, and to close it again.
  const fingers = pulse(t, 0, 0.2, 0.85, 1.1) + pulse(t, 4.7, 4.95, 5.55, 5.9);
  if (fingers) {
    b.fromArray(flap.userData.edge).applyQuaternion(flap.quaternion).add(flap.position).applyQuaternion(bag.quaternion).add(bag.position);
    reach(rig, 1, on(bag, sides[1], goal).lerp(b, fingers));
  }
  lookAt(rig, tip > 0.3 ? bowl : bag.position, 0.85);
  bits.visible = false;
  if (t > 1.7 && t < 4.05) pour(bits, on(bag, mouth, a), goal.copy(bowl).setY(bowl.y - 0.035), t, 2.2, 0.018);
}

function feedFish(rig, t, { parts, bits }, tank, model) {
  const { can } = parts;
  const top = tank ? inRoot(rig, model, tank.surface, from) : from.set(0.02, 0.27, 0.19);
  stepTo(rig, top, 0.14, 0.05);
  const pinch = pulse(t, 0.2, 0.7, 0.95, 1.4), over = pulse(t, 1, 1.65, 3.2, 3.9);
  const watch = ramp(t, 3.3, 3.9) * (1 - ramp(t, 5.6, 6));
  rig.spine.rotation.set(0.06 + 0.2 * over + 0.14 * watch, -0.3 * over, 0);
  self(rig, -0.04, 0.2, 0.08, can.position);
  can.rotation.set(0, 0, 0);
  hold(rig, 0, can, can.userData.contacts.grip);
  restHand(rig, 1, goal).lerp(on(can, can.userData.contacts.mouth, a).add(b.set(0.008, 0.016, 0)), pinch);
  goal.lerp(b.set(top.x + 0.03, Math.max(top.y + 0.04, 0.24), top.z - 0.012), over);
  // Rub the fingers together over the water.
  if (over > 0.95) goal.x += 0.006 * Math.sin(t * 19);
  reach(rig, 1, goal);
  bits.visible = false;
  if (t > 1.7 && t < 3.9) {
    handAt(rig, 1, a).y -= 0.014;
    pour(bits, a, goal.set(a.x, top.y - 0.075, top.z), t, 1.15, 0.012);
  }
  const fish = watch && tank?.fish ? inRoot(rig, tank.fish, [0, 0, 0], goal) : top;
  lookAt(rig, watch ? fish : pinch > 0.5 ? can.position : top, 0.9);
}

// ------------------------------------------------------------------ ACT-31..33
// Three cycles fill the picture from left to right.
export function paintStep(canvas, worker, time, phase, motion) {
  const turn = choreTurn(time, phase), t = choreTime(time, phase);
  if (canvas.worker !== worker || turn < canvas.start) { canvas.worker = worker; canvas.start = turn; }
  const strokes = 0.6 * ramp(t, 1.1, 2.7) + 0.4 * ramp(t, 3.7, 4.5);
  canvas.progress = motion ? Math.min(1, (turn - canvas.start + strokes) / 3) : 1;
}

function paint(rig, t, { parts }, canvas) {
  const { palette, brush } = parts;
  const { grip, tip } = brush.userData.contacts;
  const progress = canvas?.progress ?? 0.5;
  const face = canvas ? inRoot(rig, canvas.model, [canvas.at[0] + (progress - 0.5) * canvas.width * 0.8, canvas.at[1], canvas.at[2]], from)
    : from.set(0.02, 0.26, 0.19);
  if (canvas) {
    inRoot(rig, canvas.model, canvas.at, goal);
    stepTo(rig, goal, 0.19);
  }
  const dip = pulse(t, 0, 0.45, 0.6, 1.05) + pulse(t, 2.7, 3.15, 3.3, 3.65);
  const work = pulse(t, 0.65, 1.1, 2.7, 3.1) + pulse(t, 3.3, 3.7, 4.5, 4.9);
  const admire = pulse(t, 4.7, 5.1, 5.7, 6);
  rig.spine.rotation.set(0.04 + 0.1 * work - 0.1 * admire, -0.26 * work, 0);
  self(rig, -0.05, 0.185 - 0.02 * admire, 0.088, palette.position);
  palette.rotation.set(0.35, 0, 0.16);
  hold(rig, 0, palette, palette.userData.contacts.grip);
  // The tip leads: palette, canvas, or hanging down beside the hip while the resident looks.
  self(rig, 0.1, 0.09, 0.09, goal).lerp(on(palette, palette.userData.contacts.paint, a), dip);
  a.copy(face);
  a.y += 0.026 * Math.sin(t * 9) * work;
  a.x = Math.max(rig.pelvis.position.x - 0.05, Math.min(rig.pelvis.position.x + 0.11, a.x));
  goal.lerp(a, work);
  self(rig, 0.094, 0.2, 0.03, a).lerp(self(rig, 0.06, 0.222, 0.075, b), Math.max(dip, work));
  direction.subVectors(goal, a).normalize();
  brush.quaternion.setFromUnitVectors(Y, direction);
  brush.position.copy(goal).sub(a.fromArray(tip).applyQuaternion(brush.quaternion));
  hold(rig, 1, brush, grip);
  lookAt(rig, dip > 0.5 ? palette.position : face, 0.85);
  rig.head.rotation.z = 0.17 * admire;
}

// How a song is played (ACT-96). Without `rig.music` this is the casual playing of before.
// A beginner is slow, bent over the hands and stops often; practised hands sway with the head up;
// playing a finished song to the home, the face turns out to the room now and then.
function musicStyle(rig, t) {
  const level = rig.music?.level ?? 1;
  return {
    pace: level === 0 ? 0.5 : 1,
    lean: level === 0 ? 0.08 : level === 2 ? -0.04 : 0,
    sway: level === 2 ? 2 : level === 0 ? 0.3 : 1,
    bow: level === 0 ? 0.14 : level === 2 ? -0.1 : 0,
    rest: level === 0 ? pulse(t, 2.2, 2.6, 3.4, 3.8) : 0,
    out: rig.music?.step === "recital" ? pulse(t, 1.6, 2.2, 3.6, 4.2) : 0,
  };
}

// Left and right hands keep their own rhythm. The body leans into the slower one.
function piano(rig, t, keys) {
  const bed = keys ? inRoot(rig, keys.model, keys.at, from) : from.set(0, 0.2, 0.1);
  stepTo(rig, bed, 0.096);
  const style = musicStyle(rig, t);
  const play = (1 - pulse(t, 5.1, 5.4, 5.75, 6)) * (1 - style.rest);
  const beat = t * Math.PI * 8 / 6 * style.pace;
  rig.spine.rotation.set(0.16 + style.lean + 0.03 * Math.sin(beat), 0, 0.055 * style.sway * Math.sin(beat / 2));
  for (let hand = 0; hand < 2; hand++) {
    const run = hand ? 0.034 * Math.sin(t * Math.PI * style.pace) + 0.008 * Math.sin(t * Math.PI * 3 * style.pace)
      : 0.018 * Math.sin(t * Math.PI * 2 / 3 * style.pace);
    const press = Math.max(0, Math.sin(hand ? t * Math.PI * 5 * style.pace : beat));
    goal.set(rig.pelvis.position.x + (hand ? 0.062 : -0.062) + run, bed.y + 0.015 + 0.02 * (1 - press) + 0.03 * (1 - play), bed.z);
    reach(rig, hand, goal);
  }
  lookAt(rig, goal, 0.45, 0.2);
  rig.head.rotation.x += style.bow + 0.05 * Math.sin(beat);
  rig.head.rotation.z = -0.08 * style.sway * Math.sin(beat / 2);
  rig.head.rotation.y += 0.7 * style.out;
}

const FRETS = [0.115, 0.095, 0.135, 0.105];
function guitar(rig, t, { parts }) {
  const { guitar: body } = parts;
  const { neck, strings } = body.userData.contacts;
  const style = musicStyle(rig, t);
  rig.spine.rotation.set(0.22 + style.lean, 0.3, 0.03 * style.sway * Math.sin(t * Math.PI));
  // The face tips up a little, so the short arm comes over the edge onto the strings.
  body.scale.setScalar(0.8);
  body.position.set(-0.012, 0.17, 0.106);
  body.rotation.set(-0.55, 0.05, 0.36);
  // One chord every beat and a half, half as often for a beginner. The other hand only ever
  // crosses the strings.
  const step = 1.5 / style.pace;
  const chord = Math.floor(t / step), change = ramp(t % step, step - 0.25, step);
  const fret = mix(FRETS[chord % 4], FRETS[(chord + 1) % 4], change);
  on(body, neck, goal);
  goal.addScaledVector(direction.set(1, 0, 0).applyQuaternion(body.quaternion), (fret - neck[0]) * body.scale.x);
  goal.addScaledVector(direction.set(0, 0, 1).applyQuaternion(body.quaternion), 0.012 * Math.sin(Math.PI * change));
  reach(rig, 1, goal);
  goal.fromArray(strings);
  goal.y += 0.018 + 0.036 * Math.cos(t * Math.PI * 4 * style.pace) * (1 - style.rest);
  goal.z += 0.006 * Math.max(0, Math.sin(t * Math.PI * 4 * style.pace));
  reach(rig, 0, on(body, goal.toArray(), a));
  rig.head.rotation.set(0.16 + style.bow + 0.05 * Math.sin(t * Math.PI * 2 * style.pace),
    0.34 + 0.1 * style.sway * Math.sin(t * Math.PI / 3) - 0.6 * style.out, 0.05 * style.sway * Math.sin(t * Math.PI), "YXZ");
}

// ------------------------------------------------------------------ ACT-34
function lift(rig, t) {
  // Two curls, a hard one at the end, then the weights hang while the resident catches a breath.
  const curl = pulse(t, 0.1, 0.8, 0.95, 1.55) + pulse(t, 1.6, 2.35, 2.55, 3.2) + pulse(t, 3.25, 4.15, 4.4, 5);
  const strain = ramp(t, 0.1, 0.5) * (1 - ramp(t, 4.4, 4.9)) * (0.45 + 0.55 * curl);
  const breath = pulse(t, 4.9, 5.3, 5.4, 6);
  rig.spine.rotation.set(-0.09 * curl + 0.09 * breath, 0, 0);
  for (let hand = 0; hand < 2; hand++) {
    rig.arms[hand].rotation.set(-0.2 - 0.3 * curl, 0, (hand ? 1 : -1) * (0.3 + 0.05 * breath));
    rig.elbows[hand].rotation.x = -0.25 - 1.85 * curl;
  }
  rig.head.rotation.x += 0.1 * strain + 0.14 * breath;
  effort(rig, strain, breath);
}

function effort(rig, strain, breath) {
  squint(rig, 0.55 * strain);
  if (rig.smile) rig.smile.scale.x = 1 - 0.45 * strain - 0.25 * breath;
}

function wipe(rig, t, { parts }) {
  const { towel } = parts;
  // Deep breaths that settle, with the towel brought to one temple and the cheek.
  const up = pulse(t, 0.9, 1.6, 3.7, 4.5);
  const breath = Math.sin(t * Math.PI * 4 / 3);
  rig.spine.rotation.set(0.12 + 0.055 * breath * (1 - 0.6 * up), 0, 0);
  rig.head.rotation.x += 0.12 + 0.22 * up;
  rig.head.rotation.z = -0.13 * up;
  rig.pelvis.updateWorldMatrix(true, true);
  const wave = Math.sin(t * 7) * up;
  inRoot(rig, rig.head, [0.09 - 0.004 * wave, -0.05 + 0.014 * wave, 0.088 + 0.006 * wave], a);
  self(rig, 0.07, 0.17, 0.09, towel.position).lerp(a, up);
  towel.rotation.set(-0.2 * up, 0.75 * up, -0.25 * up);
  hold(rig, 1, towel, towel.userData.contacts.grip);
  reach(rig, 0, self(rig, -0.055, 0.155, 0.075, goal));
  effort(rig, 0.5 * up, breath > 0 ? breath : 0);
}

// ------------------------------------------------------------------ ACT-36
function wearShoe(rig, side, shoe, t, start) {
  const u = t - start;
  const up = pulse(u, 0.25, 0.85, 1.35, 1.85), worn = ramp(u, 0.7, 1.15);
  rig.legs[side].rotation.x = -1.85 * up;
  rig.knees[side].rotation.x = 1.4 * up;
  const knee = rig.knees[side];
  shoe.visible = u > 0;
  // On the foot it follows the shin, so stepping down takes it along.
  inRoot(rig, knee, [0, -0.079, 0.012], a);
  shoe.scale.setScalar(Math.max(0.01, ramp(u, 0.1, 0.35)));
  self(rig, side ? 0.07 : -0.07, 0.16, 0.068, shoe.position).sub(b.fromArray(shoe.userData.contacts.grip).multiply(shoe.scale)).lerp(a, worn);
  shoe.rotation.set((rig.legs[side].rotation.x + knee.rotation.x) * worn, 0, 0);
  shoe.userData.lace.visible = u > 0 && u < 1.35;
  // Off the floor at once, so that the swing does not brush along it (foot-steps.js).
  (rig.footLift ??= [])[side] = 0.012 * Math.min(1, up * 8);
  // The planted foot may still move under it.
  if (worn > 0.5) (rig.footwear ??= [])[side] = shoe;
  return pulse(u, 0, 0.3, 1.2, 1.5);
}

function shoes(rig, t, { parts }, first) {
  const clock = first ? t : 99;
  const pulls = [clock < 2 ? pulse(t, 0, 0.5, 1.3, 1.9) : 0, clock > 2 && first ? pulse(t, 2, 2.5, 3.3, 3.9) : 0];
  const tidy = first ? pulse(t, 4, 4.5, 5.4, 6) : pulse(t, 2, 2.6, 4.6, 5.4);
  rig.spine.rotation.set(0.58 * Math.max(...pulls), 0, 0);
  // Weight on the other foot, and room in front for the bent head.
  rig.pelvis.position.x = 0.014 * (pulls[0] - pulls[1]);
  rig.pelvis.position.z = -0.045 * Math.max(...pulls);
  // Worn already: look down and tap each toe to settle the heel.
  const tap = first ? 0 : pulse(t, 0.2, 0.5, 1.5, 1.8);
  for (let side = 0; side < 2; side++) {
    const grip = wearShoe(rig, side, side ? parts.right : parts.left, clock, side * 2);
    if (tap && side === (t < 1 ? 0 : 1)) {
      // Straight up and down (foot-steps.js): a swung leg would scrape the floor.
      (rig.footLift ??= [])[side] = 0.014 * Math.abs(Math.sin(t * 9)) * tap;
      const shoe = side ? parts.right : parts.left;
      (rig.footwear ??= [])[side] = shoe;
    }
    restHand(rig, side, goal);
    const shoe = side ? parts.right : parts.left;
    if (grip) goal.lerp(on(shoe, shoe.userData.contacts.grip, a), grip);
    reach(rig, side, goal);
  }
  rig.head.rotation.x += 0.2 * Math.max(...pulls, tap);
  if (tidy) tidyClothes(rig, t, tidy);
}

function bag(rig, t, { parts }, bin, first) {
  const piece = parts.bag;
  const lift = first ? ramp(t, 0.7, 1.5) : 1, sling = first ? ramp(t, 1.5, 2.4) : 1;
  const hitch = first ? 0 : pulse(t, 0.5, 0.8, 0.9, 1.3);
  const tidy = pulse(t, 2.9, 3.4, 5, 5.6);
  const mouth = bin ? inRoot(rig, bin.model, bin.at, from) : from.set(0.03, 0.17, 0.15);
  if (first && t < 2.4) {
    stepTo(rig, mouth, 0.14);
    rig.pelvis.position.multiply(b.set(1 - sling, 1, 1 - sling));
  }
  rig.spine.rotation.set(0.3 * (1 - lift) + 0.05 * sling + 0.06 * hitch, 0.12 * sling, -0.05 * sling);
  // Up out of the bin, round the side and onto the back, with the neck kept at the shoulder.
  goal.copy(mouth).lerp(self(rig, 0.095, 0.2, 0.082, b), lift);
  const swing = Math.sin(Math.PI * sling);
  goal.lerp(self(rig, 0.098, 0.25 + 0.016 * hitch, 0.004, b), sling);
  goal.x += 0.045 * swing;
  piece.position.copy(goal);
  piece.rotation.set(1.12 * sling, 0, 0.75 * swing - 0.2 * sling, "YXZ");
  hold(rig, 1, piece, piece.userData.contacts.neck);
  // The free hand smooths the front of the clothes.
  restHand(rig, 0, goal).lerp(self(rig, -0.038 + 0.008 * Math.sin(t * 7), 0.168 + 0.012 * Math.sin(t * 5), 0.072, b), tidy);
  reach(rig, 0, goal);
  if (lift < 1) lookAt(rig, mouth, 0.8);
  rig.head.rotation.x += 0.24 * tidy;
}

// ------------------------------------------------------------------ ACT-35
// Follows the parcel's own opening clock: pull the flaps, peer in, take the present, be glad.
export function poseParcel(rig, box, motion, time) {
  const { group, gift, elapsed } = box;
  const e = motion ? elapsed ?? -1 : gift.visible ? 9 : -1;
  const near = inRoot(rig, group, [0, 0.166, 0.2], from);
  const held = gift.visible ? ramp(e, 3.4, 4.8) : 0;
  stepTo(rig, near, 0.1 + 0.05 * held);
  const work = 1 - ramp(e, 1.4, 2.1), look = pulse(e, 1.3, 1.9, 3.2, 4);
  rig.spine.rotation.set(0.12 + 0.24 * work + 0.2 * look - 0.06 * held, 0, 0);
  crouchLegs(rig, 0.002 + 0.014 * work, rig.footY);
  for (let hand = 0; hand < 2; hand++) {
    const side = hand ? 1 : -1;
    // The hands ride the inner edge of the flaps as far as they reach.
    const { hinge, sign } = box.hinges[hand];
    restHand(rig, hand, goal).lerp(self(rig, side * 0.05, 0.158, 0.082, b), look);
    const flap = inRoot(rig, hinge, [-sign * 0.2, 0.01, 0.17], b);
    // The box may face the other way, so take whichever flap opens on this side.
    if (Math.sign(flap.x) !== side && Math.abs(flap.x) > 0.02) flap.x *= -1;
    goal.lerp(flap, work);
    if (held) goal.lerp(inRoot(rig, gift, [0, 0.004, 0], b).add(a.set(side * 0.042, 0, 0)), held);
    reach(rig, hand, goal);
  }
  const target = gift.visible ? inRoot(rig, gift, [0, 0.03, 0], goal) : near;
  lookAt(rig, target, 0.9);
  if (held < 1) return;
  const glad = motion ? Math.sin(time * 4) : 0;
  rig.head.rotation.z = 0.1 * glad;
  rig.spine.rotation.z = 0.035 * glad;
  for (const eye of rig.eyes) if (eye.happy) { eye.happy.visible = true; eye.mesh.visible = false; }
}

// ------------------------------------------------------------------ once is enough
// Work that has an end, in cycles. The server keeps an activity for most of a minute: starting over
// would refill the rack or the drum out of nowhere. These run on a clock that starts on arrival.
const ROUNDS = { load: 2, unload: 1, dishes: 2, battery: 3, fold: 4 };

const standing = ({ pelvis, spine, head }) => [[pelvis.position, "x"], [pelvis.position, "z"], [spine.rotation, "x"], [spine.rotation, "y"],
  [spine.rotation, "z"], [head.rotation, "x"], [head.rotation, "y"], [head.rotation, "z"]];
function keepStand(rig, data) {
  if (data) data.stand = standing(rig).map(([target, axis]) => target[axis]);
}

// Done: the clothes are straightened, then the resident stands there and looks at the work now and then.
function finished(rig, elapsed, { parts, stand }, station) {
  for (const [name, piece] of Object.entries(parts)) piece.visible = name === "basket" || name === "stack";
  // Out of the last pose of the work without a jump.
  const left = 1 - ramp(elapsed, 0, 0.8);
  if (stand) {
    standing(rig).forEach(([target, axis], i) => { target[axis] += (stand[i] - target[axis]) * left; });
  }
  const t = elapsed % 17;
  tidyClothes(rig, t, elapsed < 17 ? pulse(t, 0.4, 1, 2.2, 2.8) : 0);
  rig.spine.rotation.z += 0.03 * Math.sin(elapsed * 0.7) * (1 - left);
  const glance = pulse(t, 4, 4.8, 7, 7.8) + pulse(t, 11.5, 12.3, 13.6, 14.4);
  if (glance > 0) {
    const { x, y } = rig.head.rotation;
    if (station) lookAt(rig, inRoot(rig, station, [0, 0.25, 0], from), 0.7);
    else rig.head.rotation.x += 0.25;
    rig.head.rotation.x = mix(x, rig.head.rotation.x, glance);
    rig.head.rotation.y = mix(y, rig.head.rotation.y, glance);
  }
}

// ------------------------------------------------------------------ dispatch
// The still moment for reduced motion, for a resident being looked after and before the turn ends.
const STILL = { load: 1.55, unload: 1.75, dishes: 2.2, watch_machine: 0, hang: 1.75, fold: 0.85, water: 2, feed: 2.4, fish: 2.2, paint: 2, wipe: 2.4,
  shoes: 4.9, bag: 4, guitar: 0.4, sweep: 0, household_piano: 0.3, exercise_lift: 0.9 };

export function poseChore(rig, chore, { station = null, moving = false, away = false, carried = false, waving = false, time = 0, phase = 0 } = {}) {
  const { prop, root } = rig;
  const data = prop?.userData;
  const contacts = station?.userData.contacts;
  let t = moving ? choreTime(time, phase) : STILL[chore] ?? HOME_STILL[chore];
  if (chore === "exercise_walk" || chore === "exercise_run") {
    const run = chore === "exercise_run";
    rig.spine.rotation.x = run ? 0.13 : 0.05;
    if (!moving) return;
    const pant = 0.5 + 0.5 * Math.sin((time + phase) * (run ? 9 : 4));
    rig.head.rotation.x += (run ? 0.09 : 0.04) * pant - 0.06;
    effort(rig, run ? 0.35 : 0, run ? pant : 0);
    return;
  }
  if (chore === "exercise_stretch" || chore === "exercise_yoga") {
    // Out on the push, in on the release. The eyes close for the slow part of yoga.
    const push = moving ? 0.5 - 0.5 * Math.cos(t * Math.PI * 2 / 3) : 0;
    rig.spine.rotation.x -= 0.05 * push;
    effort(rig, chore === "exercise_yoga" ? (moving ? 0.9 : 0) : 0.6 * push, 1 - push);
    return;
  }
  root.updateWorldMatrix(true, false);
  if (chore === "watch_machine") return watch(rig, t, station, contacts?.glass, moving);
  if (prop) {
    if (prop.parent !== root) attachProp(rig, prop);
    prop.position.set(0, 0, 0);
    prop.quaternion.identity();
    if (data.bits) data.bits.visible = false;
    if (data.stream) data.stream.visible = false;
    if (data.parts.basket) data.parts.basket.visible = true;
  }
  let turn = choreTurn(time, phase);
  const rounds = moving && data && !away ? ROUNDS[chore] : 0;
  if (rounds) {
    data.began = Math.min(data.began ?? time, time);
    const elapsed = time - data.began;
    t = elapsed % CYCLE;
    turn = Math.floor(elapsed / CYCLE);
    data.start = 0;
  } else if (moving && data) data.start = Math.min(data.start ?? (t < 1 ? turn : turn + 1), Math.max(turn, data.start ?? turn));
  const done = moving && data ? turn - data.start : 0;
  const worker = root.userData.pick?.id ?? root;
  if (chore === "sweep") return sweep(rig, t, data, away, carried, waving, turn, moving);
  if (away) {
    if (data?.parts.basket) carryBasket(rig, data.parts);
    else if (prop) prop.visible = false;
    return;
  }
  // Everything but the basket may have been put away for the walk.
  if (data) for (const piece of Object.values(data.parts)) piece.visible = true;
  if (rounds && turn >= rounds) return finished(rig, time - data.began - rounds * CYCLE, data, station);
  // The bowl and the fish are served on the shared clock, which the level in the bowl follows.
  if ((chore === "feed" || chore === "fish") && done >= 2) {
    data.doneAt = Math.min(data.doneAt ?? time, time);
    return finished(rig, time - data.doneAt, data, station);
  }
  // Nobody opens a running machine. One that starts with its door open is left to be reset (shut).
  const running = (chore === "unload" || chore === "dishes") && (contacts?.washer ?? contacts?.dishes)?.load.visible;
  if (station && !running) station.userData.working = true;
  if (poseHome(rig, chore, t, { data, contacts, station, turn, moving })) return keepStand(rig, data);
  if (chore === "load") load(rig, t, data, contacts?.washer);
  else if (chore === "unload") unload(rig, t, data, contacts?.washer, done > 0);
  else if (chore === "dishes") dishes(rig, t, data, contacts?.dishes, Math.max(0, done) % 2, moving);
  else if (chore === "hang") {
    if (contacts?.rack) hangStep(contacts.rack, worker, time, phase, moving);
    hang(rig, t, data, contacts?.rack, moving);
  } else if (chore === "fold") fold(rig, t, data, Math.max(0, done));
  else if (chore === "water") water(rig, t, data, contacts?.soil, station);
  else if (chore === "feed") feed(rig, t, data, contacts?.bowl_rim, station);
  else if (chore === "fish") feedFish(rig, t, data, contacts?.tank, station);
  else if (chore === "paint") {
    if (contacts?.canvas) paintStep(contacts.canvas, worker, time, phase, moving);
    paint(rig, t, data, contacts?.canvas);
  } else if (chore === "household_piano") piano(rig, t, contacts?.piano);
  else if (chore === "guitar") guitar(rig, t, data);
  else if (chore === "exercise_lift") lift(rig, t);
  else if (chore === "wipe") wipe(rig, t, data);
  else if (chore === "shoes") shoes(rig, t, data, moving && done <= 0);
  else if (chore === "bag") bag(rig, t, data, contacts?.bin, moving && done <= 0);
  keepStand(rig, data);
}
