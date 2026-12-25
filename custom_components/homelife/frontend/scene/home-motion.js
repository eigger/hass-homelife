// Things looked at and opened around the home (ACT-60..66): a picture, the fish, the mailbox, the
// battery box, the laundry basket, the wardrobe and the glass of the tank. Same six-second clock and
// hand helpers as chore-motion.js, which calls poseHome.
import * as THREE from "../vendor/three.module.min.js";
import { crouchLegs } from "./arm-ik.js";
import { handAt, hold, holdBoth, inRoot, lookAt, on, reach, restHand, self, squint, stepTo } from "./chore-hands.js";
import { pulse, ramp } from "./work-motion.js";

const a = new THREE.Vector3(), b = new THREE.Vector3(), from = new THREE.Vector3(), goal = new THREE.Vector3();
const mix = (x, y, u) => x + (y - x) * u;
const wave = (t, times) => Math.sin(t * Math.PI * times / 3);

// The still moment of each for reduced motion.
export const HOME_STILL = { admire: 1.6, household_admire: 1.6, household_fish: 1.2, mail: 3.2, battery: 2.7, collect: 2, store: 3.2, outfit: 2.9, scrub: 1.2 };

function glad(rig) {
  for (const eye of rig.eyes) if (eye.happy) { eye.happy.visible = true; eye.mesh.visible = false; }
}

// Both hands from where they rest to their grips on a piece, as far as `held` says.
function toGrips(rig, piece, grips, held) {
  for (let hand = 0; hand < 2; hand++) reach(rig, hand, restHand(rig, hand, goal).lerp(on(piece, grips[hand], a), held));
}

// A hand goes past the front of the shoulder, so that the elbow never folds shut on the way.
const around = (point, u, far = 0.025) => { point.z += far * Math.sin(Math.PI * u) ** 2; return point; };

// ------------------------------------------------------------------ ACT-60
// Leaning back to take it all in with a tilted head, then a step closer to follow the details.
function admire(rig, t, view, model) {
  const at = view ? inRoot(rig, model, view, from) : from.set(0, 0.32, 0.4);
  const back = pulse(t, 0.1, 0.9, 2.3, 3), near = pulse(t, 2.9, 3.6, 5, 5.8);
  const distance = Math.hypot(at.x, at.z) || 1, step = 0.032 * near - 0.045 * back;
  rig.pelvis.position.x = at.x * step / distance;
  rig.pelvis.position.z = at.z * step / distance;
  rig.spine.rotation.set(0.02 - 0.17 * back + 0.26 * near, 0, 0);
  lookAt(rig, at, 0.95);
  rig.head.rotation.z = 0.22 * back * Math.cos(t * 1.1 - 1.4);
  rig.head.rotation.y += 0.2 * near * Math.sin((t - 2.9) * 2.6);
  rig.head.rotation.x += 0.08 * near * Math.sin((t - 2.9) * 5.2);
  // The right hand comes to the chin while leaning back, the left one holds its elbow.
  const chin = pulse(t, 0.4, 1.1, 2.2, 2.9);
  rig.head.updateWorldMatrix(true, false);
  restHand(rig, 1, goal).lerp(rig.root.worldToLocal(rig.head.localToWorld(b.set(0.034, -0.098, 0.078))), chin);
  reach(rig, 1, around(goal, chin));
  reach(rig, 0, restHand(rig, 0, goal).lerp(self(rig, -0.035, 0.172, 0.08, b), chin));
}

// ------------------------------------------------------------------ ACT-61
// Bent down to the glass. The eyes stay on one fish and move on to the next one each cycle.
function watchFish(rig, t, tank, turn, moving) {
  const at = tank ? inRoot(rig, tank.model, tank.glass, from) : from.set(0, 0.24, 0.16);
  stepTo(rig, at, 0.118, 0.06, 0.03);
  const point = pulse(t, 2.5, 3.2, 4.4, 5.2);
  rig.spine.rotation.x = 0.34 + 0.08 * point;
  const near = Math.abs(turn) % 3;
  if (tank) {
    tank.school[(near + 2) % 3].getWorldPosition(b);
    tank.school[near].getWorldPosition(goal).lerp(b, moving ? 1 - ramp(t, 0, 0.9) : 0);
    rig.root.worldToLocal(goal);
  } else goal.set(at.x + 0.09 * wave(t, 1), at.y, at.z);
  const fish = a.copy(goal);
  lookAt(rig, fish, 0.95);
  rig.head.rotation.z = -0.35 * rig.head.rotation.y;
  // A finger follows it along the glass.
  const x = Math.max(-0.02, Math.min(0.12, fish.x)), y = Math.min(0.25, fish.y);
  restHand(rig, 1, goal).lerp(b.set(x, y, at.z - 0.012), point);
  reach(rig, 1, around(goal, point));
  reach(rig, 0, self(rig, -0.06, 0.135, 0.06, goal));
}

// ------------------------------------------------------------------ ACT-62
// The first time the door is opened and the letter taken out. After that it is read.
function mail(rig, t, { parts: { letter } }, box, first) {
  const { grips } = letter.userData.contacts;
  const slot = box ? inRoot(rig, box.front, box.slot, from) : from.set(0, 0.2, 0.13);
  const swing = box && first ? pulse(t, 0.15, 0.45, 0.7, 1.05) + pulse(t, 4.5, 4.85, 5.05, 5.45) : 0;
  stepTo(rig, slot, 0.085 + 0.055 * swing, 0.05, 0.05);
  const lower = first ? 0 : pulse(t, 3.4, 4, 5, 5.7), read = first ? pulse(t, 2.4, 2.9, 4.2, 4.6) + ramp(t, 5.5, 6) : 1 - lower;
  letter.rotation.set(0.55 + 0.35 * lower, 0, 0.07 * wave(t, 2) * read);
  self(rig, 0, 0.196 - 0.03 * lower, 0.1, letter.position);
  letter.scale.setScalar(1);
  if (!first) {
    rig.spine.rotation.x = 0.05;
    hold(rig, 1, letter, grips[1]);
    reach(rig, 0, on(letter, grips[0], a));
    lookAt(rig, letter.position, 0.9 * (1 - lower));
    rig.head.rotation.y += 0.13 * wave(t, 4) * read;
    rig.head.rotation.z = 0.14 * lower;
    if (lower > 0.6) glad(rig);
    return;
  }
  const open = pulse(t, 0.25, 0.85, 4.6, 5.3), pull = pulse(t, 0, 0.27, 0.32, 0.74), push = pulse(t, 4.35, 4.7, 5.2, 5.6);
  const peek = pulse(t, 0.8, 1.2, 1.85, 2.4), take = ramp(t, 1.3, 1.8), out = ramp(t, 1.8, 2.5);
  if (box) {
    box.door.rotation.y = 1.9 * open;
    box.letter.visible = open > 0.02 && t < 1.8;
  } else letter.scale.setScalar(Math.max(0.01, ramp(t, 1.8, 2.2)));
  letter.visible = t >= 1.8;
  rig.spine.rotation.set(0.05 + 0.22 * peek + 0.24 * pull + 0.1 * push, 0, 0);
  // Upright in the box, tipped back to be read.
  letter.rotation.x *= out;
  letter.position.lerp(b.copy(slot).setZ(slot.z - 0.004), 1 - out);
  on(letter, grips[1], a);
  restHand(rig, 1, goal);
  if (box) goal.lerp(inRoot(rig, box.door, box.knob, b), pull);
  if (letter.visible) hold(rig, 1, letter, grips[1]);
  else reach(rig, 1, around(goal.lerp(a, take), take, 0.01));
  const both = pulse(t, 2.4, 2.9, 4.05, 4.4) + ramp(t, 5.5, 6);
  around(restHand(rig, 0, goal).lerp(on(letter, grips[0], a), both), both);
  if (box) goal.lerp(inRoot(rig, box.door, box.knob, b), push);
  reach(rig, 0, goal);
  lookAt(rig, b.copy(slot).lerp(letter.position, read), 0.85);
  rig.head.rotation.z = 0.16 * peek;
  rig.head.rotation.y += 0.1 * wave(t, 4) * read;
}

// ------------------------------------------------------------------ ACT-63
// One battery out of the drawer, turned in front of the eyes and put back. The next cycle checks
// the one beside it.
function battery(rig, t, { parts: { cell } }, box, done) {
  const index = done % 3, { grip } = cell.userData.contacts;
  const open = pulse(t, 0.45, 1.05, 4.7, 5.3);
  if (box) {
    box.drawer.position.z = mix(box.in, box.out, open);
    box.inside.visible = open > 0.01;
    // Where the row is once the drawer is out.
    inRoot(rig, box.drawer.parent, [0, box.drawer.position.y + box.slots[1][1], box.out + box.slots[1][2]], from);
  } else from.set(0, 0.2, 0.12);
  stepTo(rig, from, 0.092, 0.06, 0.04);
  const held = t >= 1.65 && t < 4.1, out = pulse(t, 1.65, 2.25, 3.45, 4.1), check = pulse(t, 2.2, 2.6, 3.1, 3.5);
  const pull = pulse(t, 0, 0.43, 1, 1.4), push = pulse(t, 4.35, 4.7, 5.25, 5.7), touch = pulse(t, 1.1, 1.65, 4.1, 4.6);
  const slot = box ? inRoot(rig, box.inside, box.slots[index], goal) : goal.copy(from).setX(from.x + 0.03);
  // Half a step along the row, to where the right hand comes down on it.
  rig.pelvis.position.x += 0.7 * (slot.x - 0.033) * touch;
  cell.visible = box ? held : true;
  if (box) box.cells.forEach((other, i) => { other.visible = !(held && i === index); });
  rig.spine.rotation.set(0.1 + 0.2 * touch * (1 - out) + 0.05 * (pull + push), 0.1 * out, 0);
  cell.position.copy(slot).lerp(self(rig, 0.036, 0.232, 0.092, b), out);
  // Up over the front of the drawer.
  cell.position.y += 0.02 * Math.sin(Math.PI * out);
  cell.rotation.set(0.35 * check, 0, -0.5 * check + 0.35 * check * wave(t, 4));
  if (held) hold(rig, 1, cell, grip);
  else {
    on(cell, grip, a);
    reach(rig, 1, around(restHand(rig, 1, goal).lerp(a, touch), touch, 0.012));
  }
  restHand(rig, 0, goal);
  if (box) goal.lerp(inRoot(rig, box.drawer, box.handle, b), pull + push);
  reach(rig, 0, around(goal, pull + push, 0.02));
  lookAt(rig, b.copy(from).lerp(cell.position, out), 0.9);
  rig.head.rotation.z = -0.18 * check;
}

// ------------------------------------------------------------------ ACT-64
const armful = (rig, out) => self(rig, 0, 0.192, 0.112, out);
function collect(rig, t, data, basket, first) {
  const { bundle } = data.parts, { grips } = bundle.userData.contacts;
  const at = basket ? inRoot(rig, basket.model, basket.at, from) : from.set(0, 0.15, 0.24);
  stepTo(rig, at, 0.162, 0.17);
  data.taken = !first || t >= 1;
  bundle.visible = data.taken || !basket;
  const smell = first ? pulse(t, 3.4, 4, 4.7, 5.3) : pulse(t, 0.8, 1.4, 2.4, 3), hitch = first ? pulse(t, 2.3, 2.5, 2.55, 2.85) : pulse(t, 4, 4.2, 4.25, 4.6);
  const down = first ? pulse(t, 0, 0.75, 1.05, 1.9) : 0, up = first ? ramp(t, 1.05, 1.9) : 1;
  rig.spine.rotation.set(0.72 * down - 0.05 * up + 0.05 * smell, 0, 0.035 * wave(t, 2) * up);
  crouchLegs(rig, 0.016 * down, rig.footY);
  armful(rig, bundle.position).lerp(b.copy(at), 1 - up);
  bundle.position.y += 0.014 * hitch;
  bundle.rotation.x = 0.12 * up;
  if (data.taken) holdBoth(rig, bundle, grips);
  else toGrips(rig, bundle, grips, ramp(t, 0.1, 0.9));
  lookAt(rig, bundle.position, first ? 1 - 0.6 * ramp(t, 1.9, 2.6) + 0.6 * smell : 0.4 + 0.6 * smell);
  rig.head.rotation.z = -0.07 * wave(t, 2) * up;
  // The nose goes down into the fresh pile.
  rig.head.rotation.x += 0.1 * smell;
  squint(rig, 0.85 * smell);
}

// ------------------------------------------------------------------ ACT-65, MOT-11
// Where the folded pile is left: on the box at the bottom of the wardrobe.
const SHELF = [0.12, 0.14, 0.02];
// One hand opens its door with the pile on the other arm, they change over, the pile goes in with
// both and each hand shuts its own door.
export function carryBundle(rig, data) {
  const { bundle } = data.parts;
  for (const [name, piece] of Object.entries(data.parts)) piece.visible = name === "bundle";
  armful(rig, bundle.position);
  holdBoth(rig, bundle, bundle.userData.contacts.grips);
}
function store(rig, t, data, wardrobe) {
  const { bundle } = data.parts, { grips } = bundle.userData.contacts;
  bundle.visible = true;
  if (!wardrobe) {
    armful(rig, bundle.position);
    holdBoth(rig, bundle, grips);
    return;
  }
  const rail = inRoot(rig, wardrobe.model, wardrobe.rail, from);
  const inside = pulse(t, 2.4, 3.1, 3.5, 4);
  // Back while the doors swing, in to put the pile down.
  stepTo(rig, rail, mix(0.235, 0.12, inside), 0.17, 0.08);
  for (const [i, door] of wardrobe.doors.entries()) {
    const open = (i ? ramp(t, 0.35, 1.05) : ramp(t, 1.45, 2.15)) * (1 - ramp(t, 4.3, 5.2));
    door.rotation.y = door.userData.side * 1.75 * open;
  }
  wardrobe.inside.visible = wardrobe.doors.some((door) => Math.abs(door.rotation.y) > 0.02);
  const put = ramp(t, 2.5, 3.2), laid = t >= 3.3 && data.lay;
  rig.spine.rotation.set(0.5 * inside, 0, 0);
  crouchLegs(rig, 0.02 * inside, rig.footY);
  if (laid) inRoot(rig, wardrobe.model, data.lay, bundle.position);
  else armful(rig, bundle.position).lerp(inRoot(rig, wardrobe.model, SHELF, b), put);
  bundle.visible = t < 4.9;
  // Which hand is at its door: the right one first, then the left.
  const at = [pulse(t, 1.2, 1.45, 2.15, 2.45), pulse(t, 0, 0.35, 1.05, 1.35)];
  const shut = pulse(t, 3.9, 4.3, 5.2, 5.7);
  for (let hand = 0; hand < 2; hand++) {
    if (!laid) on(bundle, grips[hand], goal);
    else restHand(rig, hand, goal).lerp(on(bundle, grips[hand], a), 1 - ramp(t, 3.3, 3.8));
    goal.lerp(inRoot(rig, wardrobe.doors[hand], wardrobe.knobs[hand], b), Math.max(at[hand], shut));
    reach(rig, hand, goal);
  }
  if (!laid) {
    // The pile stays with the hands that hold it, and is left where they take it.
    if (!at[0] && !at[1] && !shut) holdBoth(rig, bundle, grips);
    data.lay = wardrobe.model.worldToLocal(rig.root.localToWorld(a.copy(bundle.position))).toArray();
  }
  lookAt(rig, laid ? b.copy(rail) : b.copy(bundle.position), 0.8);
}

const hung = new THREE.Quaternion(), facing = new THREE.Quaternion(), front = new THREE.Quaternion(), yaw = new THREE.Vector3(0, 1, 0);
// Where a shirt is: on the rail, held out to the side of its hand, or against the chest.
function placeShirt(rig, hand, shirt, wardrobe, out, chest, forward) {
  const side = hand ? 1 : -1;
  self(rig, side * mix(0.094, 0.006, chest), 0.172 + 0.012 * chest, mix(0.074, 0.089, chest) + 0.016 * forward, shirt.position);
  front.setFromAxisAngle(yaw, side * mix(0.35, 0, chest));
  if (out < 1) {
    if (wardrobe) {
      const own = wardrobe.outfits[hand];
      shirt.position.lerp(inRoot(rig, own, [0, 0, 0], b), 1 - out);
      hung.copy(rig.root.getWorldQuaternion(facing).invert()).multiply(own.getWorldQuaternion(facing));
    } else hung.copy(front);
    front.slerp(hung, 1 - out);
  }
  shirt.quaternion.copy(front);
}

// Twelve seconds: the doors open, one shirt in each hand is tried in turn, one goes back and the
// doors shut. Then the chosen one stays in front of the mirror of the mind.
function outfit(rig, t, { parts, first: began }, wardrobe, round) {
  const shirts = [parts.left, parts.right], chosen = Math.abs(began ?? 0) % 2, free = 1 - chosen;
  const rail = wardrobe ? inRoot(rig, wardrobe.model, wardrobe.rail, from) : from.set(0, 0.22, 0.2);
  const last = round > 1;
  const swing = round === 0 ? pulse(t, 0.15, 0.5, 0.75, 1.1) : round === 1 ? pulse(t, 2.9, 3.35, 4.1, 4.8) : 0;
  const inside = round === 0 ? 1 - ramp(t, 1.6, 2.2) : round === 1 ? pulse(t, 1.7, 2.2, 2.4, 2.9) : 0;
  stepTo(rig, rail, mix(0.15, 0.098, inside) + 0.085 * swing, 0.17, 0.06);
  const pull = round === 0 ? pulse(t, 0, 0.3, 0.36, 0.78) : 0, push = round === 1 ? pulse(t, 2.8, 3.35, 4.1, 4.8) : 0;
  const reached = round === 0 ? ramp(t, 0.95, 1.45) : 1, out = round === 0 ? ramp(t, 1.45, 2.05) : 1;
  const back = round === 1 ? ramp(t, 1.8, 2.4) : last ? 1 : 0, gone = last || (round === 1 && t >= 2.4);
  const first = round === 0 ? pulse(t, 2.1, 2.6, 3.4, 3.9) : 0, second = round === 0 ? pulse(t, 3.6, 4.1, 5.1, 5.6) : 0;
  const pick = round === 0 ? 0 : round === 1 ? ramp(t, 0, 0.6) : 1;
  const happy = round === 1 ? pulse(t, 0.5, 0.8, 1.6, 1.9) : 0;
  const forward = last ? pulse(t, 3, 3.6, 4.6, 5.3) : 0, smooth = last ? pulse(t, 0.4, 0.9, 2.2, 2.8) : 0;
  if (wardrobe) {
    for (const [i, door] of wardrobe.doors.entries()) {
      // The free hand shuts its own door; the other one follows a moment later.
      const late = i === free ? 0 : 0.35;
      const open = round === 0 ? ramp(t, 0.25, 0.95) : round === 1 ? 1 - ramp(t, 3.25 + late, 4.1 + late) : 0;
      door.rotation.y = door.userData.side * 1.75 * open;
    }
    wardrobe.inside.visible = wardrobe.doors.some((door) => Math.abs(door.rotation.y) > 0.02);
  }
  rig.spine.rotation.set(0.04 + 0.12 * reached * (1 - out) + 0.12 * back * (round === 1 ? 1 - ramp(t, 2.4, 2.9) : 0) + 0.06 * (pull + push), 0, (last ? 0.04 * wave(t, 2) : 0));
  for (let hand = 0; hand < 2; hand++) {
    const shirt = shirts[hand], keeps = hand === chosen;
    const chest = keeps ? Math.max(pick, hand ? second : first) : hand ? second : first;
    const held = keeps ? out : out * (1 - back);
    placeShirt(rig, hand, shirt, wardrobe, held, chest, keeps ? forward : 0);
    const inHand = round === 0 ? t >= 1.45 : keeps || !gone;
    shirt.visible = inHand;
    if (wardrobe) wardrobe.outfits[hand].visible = !inHand;
    const { grip } = shirt.userData.contacts;
    if (inHand) { hold(rig, hand, shirt, grip); continue; }
    on(shirt, grip, a);
    restHand(rig, hand, goal);
    if (round === 1) goal.lerp(a, 1 - ramp(t, 2.4, 2.9));
    if (wardrobe) {
      // An open door is beside the body: the hand sweeps it shut from the front.
      inRoot(rig, wardrobe.doors[hand], wardrobe.knobs[hand], b);
      if (round === 1) b.set(b.x, Math.min(b.y, 0.2), Math.max(b.z, rig.pelvis.position.z + 0.1));
      goal.lerp(b, pull + push);
    }
    if (round === 0) goal.lerp(a, reached);
    else {
      // The free hand smooths the front of the chosen one.
      goal.lerp(self(rig, (hand ? 1 : -1) * 0.03, 0.165 + 0.012 * wave(t, 6), 0.106, b), smooth);
    }
    reach(rig, hand, around(goal, push + smooth, 0.02));
  }
  const look = Math.max(first, second, pick * (1 - 0.7 * forward)) * (round === 1 ? 1 - pulse(t, 1.7, 2.1, 3.8, 4.4) : 1);
  lookAt(rig, b.copy(rail).lerp(self(rig, 0, 0.17, 0.09, a), look), 0.85);
  rig.head.rotation.z = 0.15 * first - 0.15 * second + (last ? 0.1 * wave(t, 2) : 0);
  rig.head.rotation.x += 0.1 * happy * Math.sin(t * 12);
  if (happy > 0.5 || forward > 0.6) glad(rig);
}

// ------------------------------------------------------------------ ACT-66
// Up and down across the glass, then side to side on the way down, and a look at the result.
function scrub(rig, t, { parts: { sponge } }, tank) {
  const glass = tank ? inRoot(rig, tank.model, tank.glass, from) : from.set(0, 0.17, 0.115);
  const work = pulse(t, 0, 0.45, 4, 4.5), side = ramp(t, 2.1, 2.5), check = pulse(t, 4.2, 4.7, 5.4, 5.9);
  const x = mix(mix(-0.035, 0.095, ramp(t, 0.3, 2.2)), 0.035 + 0.06 * Math.cos((t - 2.3) * 7), side);
  const y = mix(0.034 * Math.sin((t - 0.4) * 8), mix(0.034, -0.034, ramp(t, 2.3, 4)), side);
  stepTo(rig, glass, 0.08 + 0.044 * check, 0.06, 0.03);
  rig.pelvis.position.x += 0.35 * x * work;
  rig.spine.rotation.set(0.1 + 0.14 * work - 0.12 * check, 0, -0.05 * check);
  self(rig, 0.075, 0.17, 0.075, sponge.position).lerp(b.set(glass.x + x, glass.y + 0.018 + y, glass.z - 0.011), work);
  hold(rig, 1, sponge, sponge.userData.contacts.grip);
  reach(rig, 0, self(rig, -0.08, 0.15, 0.055, goal));
  lookAt(rig, b.copy(glass).lerp(sponge.position, 0.8 * work), 0.9);
  rig.head.rotation.z = 0.2 * check;
  rig.head.rotation.y += 0.25 * check * Math.sin((t - 4.2) * 3.5);
}

// Returns false for a chore that is not one of these. Before the first full cycle it waits, looking
// on, so that nobody misses the opening.
export function poseHome(rig, chore, t, { data, contacts, station, turn, moving }) {
  if (!(chore in HOME_STILL)) return false;
  if (data && moving) data.first = Math.min(data.first ?? (t < 1 ? turn : turn + 1), turn + 1);
  const done = data && moving ? turn - data.first : 0;
  const waiting = done < 0 && ["mail", "battery", "collect", "outfit"].includes(chore);
  const clock = t, round = Math.max(0, done);
  if (waiting) t = 0;
  if (chore === "admire" || chore === "household_admire") admire(rig, t, contacts?.view, station);
  else if (chore === "household_fish") watchFish(rig, t, contacts?.tank, turn, moving);
  else if (chore === "mail") mail(rig, t, data, contacts?.mailbox, round === 0);
  else if (chore === "battery") battery(rig, t, data, contacts?.battery, round);
  else if (chore === "collect") collect(rig, t, data, contacts?.laundry, round === 0);
  else if (chore === "store") store(rig, t, data, contacts?.wardrobe);
  else if (chore === "outfit") outfit(rig, t, data, contacts?.wardrobe, round);
  else scrub(rig, t, data, contacts?.tank);
  if (waiting) {
    rig.head.rotation.z += 0.12 * Math.sin(clock * Math.PI / 3) * (1 - ramp(clock, 5, 6));
    rig.head.rotation.x += 0.1 * pulse(clock, 1.4, 2.2, 4.6, 5.6);
  }
  return true;
}
