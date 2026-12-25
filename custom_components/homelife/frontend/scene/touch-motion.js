// Hands on things that move under them (MOT-11): a curtain or a blind's cord drawn a little, an
// umbrella taken out of its stand, a humidifier's tank pulled out, held or topped up. The object's
// path is set first and the hands follow its real place, so a turned piece and a short arm agree.
// Positions are in the resident's frame (+z in front, y up from the feet) unless a model gives one.
import * as THREE from "../vendor/three.module.min.js";
import { leanToward, reachArm } from "./arm-ik.js";
import { attachProp } from "./character-rig.js";
import { handAt, lookAt, restHand } from "./chore-hands.js";
import { pulse, ramp, workTime } from "./work-motion.js";

// A hand this far from the handle cannot take it, so the object stays where it is (resident units).
const HOLD = 0.04;
const goal = new THREE.Vector3(), from = new THREE.Vector3(), aim = new THREE.Vector3(), world = new THREE.Vector3();
const grip = new THREE.Vector3(), tip = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0);

const inRoot = (rig, node, at, out) => {
  node.updateWorldMatrix(true, false);
  return rig.root.worldToLocal(node.localToWorld(out.fromArray(at)));
};

// Hand `hand` goes from where it rests to `point` as far as `weight` says, leaning in as needed.
// Returns how far short of the point it ends up.
export function touch(rig, hand, point, weight = 1, lean = 0.45) {
  restHand(rig, hand, goal).lerp(point, weight);
  rig.root.localToWorld(world.copy(goal));
  leanToward(rig, hand, world, Math.max(rig.spine.rotation.x, lean));
  reachArm(rig, hand, world);
  return handAt(rig, hand, from).distanceTo(goal);
}

// Both hands at once: the spine leans for the farther of the two before either arm is solved, so
// the second hand does not carry the first one off. The lean is the one the full reach needs, taken
// as far as `weight` says, so that it does not start all at once where the arms run out.
const goals = [new THREE.Vector3(), new THREE.Vector3()];
export function touchBoth(rig, points, weight = 1, lean = 0.45) {
  const start = rig.spine.rotation.x;
  for (let hand = 0; hand < 2; hand++) {
    leanToward(rig, hand, rig.root.localToWorld(world.copy(points[hand])), Math.max(rig.spine.rotation.x, lean));
    restHand(rig, hand, goals[hand]).lerp(points[hand], weight);
  }
  rig.spine.rotation.x = start + (rig.spine.rotation.x - start) * weight;
  for (let hand = 0; hand < 2; hand++) reachArm(rig, hand, rig.root.localToWorld(world.copy(goals[hand])));
}

const ends = [new THREE.Vector3(), new THREE.Vector3()];
function shade(rig, contacts, station, open, t, moving) {
  // A shade with a real state stays as that says; a plain one gives a little to the hands.
  const real = station.userData.shadeOpen;
  const amount = real != null ? Number(real)
    : moving ? 0.3 * (open ? pulse(t, 0.8, 2.4, 3.8, 4.8) : pulse(t, 0.8, 1.3, 2.2, 4.4)) : 0.12;
  const weight = moving ? pulse(t, 0, 0.7, 5.2, 5.9) : 1;
  station.userData.working = true;
  contacts.shade(amount);
  const [x, y, z] = contacts.pull;
  for (let hand = 0; hand < 2; hand++) {
    const side = hand ? 1 : -1, aim = ends[hand];
    // A cord is pulled down hand over hand; the curtain's two inner edges part.
    if (contacts.cord) inRoot(rig, station, [x, y + (hand ? 0 : 0.05) - 0.2 * amount, z], aim);
    else inRoot(rig, station, [0, y, z], aim).x += side * (0.014 + contacts.width * 0.38 * amount) * station.scale.x / rig.root.scale.x;
  }
  touchBoth(rig, ends, weight, 0.3);
  rig.head.rotation.x = -0.12;
}

// The folded umbrella at the front of the stand: taken by the neck, lifted out, looked over and put
// back where it stood.
function umbrella(rig, contacts, station, t, moving) {
  const { spare, home, umbrella: handle } = contacts;
  const out = moving ? pulse(t, 0.9, 1.8, 3.8, 4.7) : 1;
  const weight = moving ? pulse(t, 0, 0.8, 4.9, 5.7) : 1;
  spare.position.copy(home);
  station.userData.working = true;
  const short = touch(rig, 1, inRoot(rig, spare, handle.at, aim), weight);
  if (weight > 0.99 && short < HOLD) {
    // Up past the rim first, then a little toward the body.
    spare.position.y += 0.2 * out;
    spare.position.z += 0.07 * ramp(out, 0.6, 1);
    touch(rig, 1, inRoot(rig, spare, handle.at, aim), 1);
    // Where the arm stops short of the path, the umbrella stays in the hand.
    spare.parent.worldToLocal(rig.root.localToWorld(handAt(rig, 1, from)));
    spare.parent.worldToLocal(rig.root.localToWorld(grip.copy(aim)));
    spare.position.add(from.sub(grip));
  }
  lookAt(rig, aim, 0.8);
  rig.head.rotation.x = Math.max(rig.head.rotation.x, 0.05);
}

// The round tank's two sides as the resident sees them, the left hand's first.
const sides = [new THREE.Vector3(), new THREE.Vector3()];
function tankSides(rig, contacts, station, lift = 0) {
  const { at: [x, y, z], radius } = contacts.sides;
  for (let hand = 0; hand < 2; hand++) {
    inRoot(rig, contacts.drawer, [x, y + lift, z], sides[hand]).x += (hand ? 1 : -1) * radius * station.scale.x / rig.root.scale.x;
  }
  return sides;
}

// Both hands on the tank: it slides out toward the resident and back.
function emptyTank(rig, contacts, station, t, moving) {
  const out = moving ? pulse(t, 1, 2, 3.6, 4.6) : 1;
  const weight = moving ? pulse(t, 0, 0.8, 4.9, 5.6) : 1;
  station.userData.working = true;
  contacts.drawer.position.set(0, 0, 0.06 * (weight > 0.99 ? out : 0));
  touchBoth(rig, tankSides(rig, contacts, station), weight, 0.65);
  lookAt(rig, inRoot(rig, contacts.drawer, contacts.tank.at, aim), 0.6);
}

// The hands cup the tank's sides while the face takes in the mist.
function enjoyMist(rig, contacts, station, t, moving) {
  station.userData.working = true;
  const drift = moving ? 0.006 * Math.sin(t * Math.PI / 1.5) : 0;
  touchBoth(rig, tankSides(rig, contacts, station, drift), 1, 0.65);
  lookAt(rig, inRoot(rig, station, [0, 0.72, 0], aim), 0.7);
  rig.head.rotation.z = moving ? 0.12 * Math.sin(t * Math.PI / 3) : 0.1;
}

// The watering can held by its body, its spout brought over the tank and tipped.
const CAN_GRIP = [0, 0, -0.05], CAN_TIP = [0, 0.041, 0.137], CAN_SIZE = 0.62;
function refill(rig, contacts, station, t, moving) {
  const can = rig.prop;
  const near = moving ? pulse(t, 0, 0.9, 4.8, 5.7) : 1;
  const pour = moving ? pulse(t, 1.1, 2, 3.8, 4.6) : 1;
  const tilt = 0.15 + 0.6 * pour;
  station.userData.working = true;
  if (can.parent !== rig.root) attachProp(rig, can);
  can.scale.setScalar(CAN_SIZE);
  can.rotation.set(tilt, 0, 0);
  // Where the can is while the spout is over the opening, and where it waits.
  const { fill } = contacts;
  if (Array.isArray(fill)) inRoot(rig, station, fill, tip).y += 0.02;
  else inRoot(rig, fill.node, fill.at, tip).y += 0.02;
  can.position.copy(tip).sub(grip.fromArray(CAN_TIP).multiplyScalar(CAN_SIZE).applyAxisAngle(X, tilt));
  restHand(rig, 1, aim).y += 0.02;
  aim.sub(grip.fromArray(CAN_GRIP).multiplyScalar(CAN_SIZE).applyAxisAngle(X, tilt));
  can.position.lerp(aim, 1 - near);
  touch(rig, 1, aim.fromArray(CAN_GRIP).multiplyScalar(CAN_SIZE).applyAxisAngle(X, tilt).add(can.position), 1);
  // The can stays in the hand where the arm ends up.
  can.position.add(handAt(rig, 1, from).sub(aim));
  lookAt(rig, tip, 0.8);
}

// While a finger is in the soil the watering can stands on the floor, the other hand on its handle
// (bottom 0.045 under the can's middle, the handle's ring above it). It is put down, not dropped there.
const SOIL_CAN = [-0.11, 0.045, 0.06], SOIL_HANDLE = [0, 0.082, 0];
function soilCan(rig, moving, time) {
  const can = rig.prop, state = can.userData;
  if (!(Math.abs(time - state.heldAt) < 0.3)) state.downFrom = time;
  state.heldAt = time;
  const down = moving ? ramp(time - state.downFrom, 0, 0.7) : 1;
  restHand(rig, 0, from);
  if (can.parent !== rig.root) attachProp(rig, can);
  can.visible = true;
  can.rotation.set(0, 0, 0);
  can.position.copy(from).sub(grip.fromArray(SOIL_HANDLE)).lerp(aim.fromArray(SOIL_CAN), down);
  touch(rig, 0, aim.copy(can.position).add(grip), 1, 0);
}

// Writing or painting: the pen's point on the near half of the sheet, moving a little across it.
const PEN_TIP = [0, -0.09, 0], SHEET = [0, 0.515, 0.05];
function draw(rig, station, moving, time, phase) {
  const { rate, range } = rig.stroke;
  const sweep = moving ? Math.sin(time * rate + phase) : 0;
  inRoot(rig, station, [SHEET[0] + sweep * range * 0.12, SHEET[1], station.userData.paperZ + SHEET[2]], tip);
  // The pen turns with the forearm, so the hand's place is found in a few steps.
  for (let step = 0; step < 4; step++) {
    rig.instrument.updateWorldMatrix(true, false);
    rig.root.worldToLocal(rig.instrument.localToWorld(grip.fromArray(PEN_TIP)));
    touch(rig, 1, aim.copy(tip).sub(grip).add(handAt(rig, 1, from)), 1, 0.3);
  }
  lookAt(rig, tip, 0.6);
}

// Returns false when the activity is none of these or the station does not offer it.
export function poseTouch(rig, activity, station, moving, time, phase) {
  if (activity === "check_soil" && rig.spine && rig.hands?.[1] && rig.prop) {
    rig.root.updateWorldMatrix(true, false);
    soilCan(rig, moving, time);
    return true;
  }
  if (activity === "create" && rig.spine && rig.instrument && rig.stroke && station?.userData?.paper) {
    station.updateWorldMatrix(true, false);
    rig.root.updateWorldMatrix(true, false);
    draw(rig, station, moving, time, phase);
    return true;
  }
  const contacts = station?.userData?.contacts;
  if (!rig.spine || !rig.hands?.[1] || !contacts || !station.updateWorldMatrix) return false;
  const t = moving ? workTime(time, phase) : 2.5;
  station.updateWorldMatrix(true, false);
  rig.root.updateWorldMatrix(true, false);
  if ((activity === "household_open_shade" || activity === "household_close_shade") && contacts.shade) {
    shade(rig, contacts, station, activity === "household_open_shade", t, moving);
  } else if (activity === "take_umbrella" && contacts.spare) umbrella(rig, contacts, station, t, moving);
  else if (activity === "empty_tank" && contacts.drawer) emptyTank(rig, contacts, station, t, moving);
  else if (activity === "enjoy_mist" && contacts.drawer) enjoyMist(rig, contacts, station, t, moving);
  else if (activity === "refill_water" && contacts.fill && rig.prop) refill(rig, contacts, station, t, moving);
  else return false;
  return true;
}
