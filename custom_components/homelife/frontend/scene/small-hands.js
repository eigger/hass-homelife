// What Mori and the robot work with is in their hands (MOT-11). Mori has no arms: two round hands
// float at the thing itself. The robot's short rigid arms cannot go far, so the thing comes to them.
import * as THREE from "../vendor/three.module.min.js";
import { HEAD_FITS } from "./party.js";
import { DISH_ACTIVITIES, dishPlan, moveMachine, placePlate } from "./dish-motion.js";

const point = new THREE.Vector3(), mid = new THREE.Vector3(), way = new THREE.Vector3();
// A nub hangs this far below its pivot (projects.js).
const HANG = 0.084;

// A point of the prop, or of one of its parts, in the resident's frame. Writes `point`.
function on(rig, piece, x, y, z) {
  piece.updateWorldMatrix(true, false);
  return rig.root.worldToLocal(piece.localToWorld(point.set(x, y, z)));
}

// Mori's hands: the playing pair when there is one (projects.js), else a pair of its own.
function nubs(rig) {
  if (rig.playing?.length) return rig.playing;
  if (!rig.nubs) {
    const skin = new THREE.MeshStandardMaterial({ color: "#dae891" });
    rig.nubs = [-1, 1].map(() => {
      const hand = new THREE.Group();
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), skin);
      ball.position.y = -HANG;
      hand.add(ball);
      rig.root.add(hand);
      return hand;
    });
  }
  return rig.nubs;
}

function place(hand, at) {
  hand.visible = true;
  hand.rotation.set(0, 0, 0);
  hand.position.set(at.x, at.y + HANG, at.z);
}

// Turn a rigid arm (hanging along -y) from its shoulder toward a point in the resident's frame.
function aim(rig, index, x, y, z) {
  const arm = rig.arms[index];
  way.set(x, y, z).sub(arm.position).normalize();
  const splay = Math.asin(Math.max(-1, Math.min(1, way.x)));
  arm.rotation.set(Math.atan2(-way.z, -way.y), 0, splay);
}

// Where the robot's hands are now, midway, in the resident's frame before any lean. Writes `mid`.
function between(rig) {
  mid.set(0, 0, 0);
  for (const arm of rig.arms) {
    way.set(0, -rig.handReach, 0).applyEuler(arm.rotation).add(arm.position);
    mid.addScaledVector(way, 0.5);
  }
  return mid;
}

const wave = (t, rate) => Math.sin(t * rate);

const target = new THREE.Vector3(), knob = new THREE.Vector3(), front = new THREE.Vector3();

// Moves the whole small body toward what it works on, as far as `hold` short of it. Writes nothing
// back to the plan: the shift is undone before the next one (characters.js reads `rig.workShift`).
export function shiftBody(rig, x, z) {
  const was = rig.workShift ??= { x: 0, z: 0 };
  rig.root.position.x += x - was.x;
  rig.root.position.z += z - was.z;
  was.x = x;
  was.z = z;
}

// The dishwasher for the small ones: the door opens, they come up to it with a plate in their hands.
function dishwasher(rig, machine, unloading, t, round) {
  const robot = Boolean(rig.handReach);
  const { parts } = rig.prop.userData;
  const plan = dishPlan(t, unloading, round);
  shiftBody(rig, 0, 0);
  rig.root.updateWorldMatrix(true, false);
  moveMachine(machine, plan);
  parts.crate.visible = true;
  parts.plate.visible = plan.holding;
  if (plan.u >= 0) placePlate(rig, parts.plate, machine, plan);
  // What the hands are on now.
  let weight = 0;
  target.set(0, 0.17, 0.1);
  if (plan.u >= 0) {
    target.copy(parts.plate.position);
    weight = plan.busy;
  }
  for (const [name, at, part] of [["handle", machine.handle, machine.door], ["rim", machine.rim, machine.rack], ["press", machine.button, machine.model]]) {
    if (plan[name] <= weight) continue;
    part.updateWorldMatrix(true, false);
    rig.root.worldToLocal(part.localToWorld(target.fromArray(at)));
    weight = Math.min(1, plan[name]);
  }
  // Up to it, stopping short by the reach of the hands.
  const distance = Math.hypot(target.x, target.z), hold = robot ? 0.12 : 0.17;
  const step = Math.max(0, distance - hold) * weight;
  front.set(target.x / (distance || 1) * step, 0, target.z / (distance || 1) * step);
  knob.copy(target).sub(front);
  front.multiplyScalar(rig.root.scale.x).applyQuaternion(rig.root.quaternion);
  shiftBody(rig, front.x, front.z);
  // The plate and the crate stay where they are in the room while the body moves to them.
  way.copy(front).applyQuaternion(rig.root.quaternion.clone().invert()).divideScalar(rig.root.scale.x);
  rig.prop.position.set(-way.x, 0, -way.z);
  rig.prop.rotation.set(0, 0, 0);
  if (plan.u >= 0) knob.copy(parts.plate.position).add(rig.prop.position);
  if (robot) {
    for (let i = 0; i < 2; i++) aim(rig, i, knob.x * weight + (i ? 0.06 : -0.06), 0.17 + (knob.y - 0.17) * weight, 0.09 + (knob.z - 0.09) * weight);
  } else {
    const hands = nubs(rig);
    hands.forEach((hand, i) => place(hand, point.set((i ? 0.12 : -0.12) * (1 - weight) + (knob.x + (i ? 0.055 : -0.055)) * weight,
      0.12 * (1 - weight) + knob.y * weight, 0.1 * (1 - weight) + knob.z * weight)));
  }
}

// Returns false when there is nothing to hold.
export function poseSmallHands(rig, activity, { moving = false, walking = false, time = 0, phase = 0, station = null } = {}) {
  for (const hand of rig.nubs ?? []) hand.visible = false;
  if (rig.spine || !rig.root) return false;
  const robot = Boolean(rig.handReach), mori = Boolean(rig.trunk);
  if (!robot && !mori) return false;
  const t = moving ? time + phase : 0.3;
  const prop = rig.prop;
  // Headphones are worn, on the robot's head and round Mori's body.
  if (prop?.userData.headphones) {
    const { x, y, z } = robot ? HEAD_FITS.robot : HEAD_FITS.mori;
    const body = rig.trunk ?? rig.root;
    if (prop.parent !== body) body.add(prop);
    prop.visible = true;
    prop.position.set(x, y, z);
    prop.rotation.set(0, 0, 0);
    return true;
  }
  const machine = DISH_ACTIVITIES.has(activity) && prop?.userData.parts?.crate ? station?.userData?.contacts?.dishes : null;
  if (prop?.userData.parts?.crate) prop.visible = !walking;
  if (machine && !walking && !machine.load.visible) {
    station.userData.working = true;
    const clock = moving ? time + phase * 1.913 : 2.3;
    dishwasher(rig, machine, prop.userData.unloading, ((clock % 6) + 6) % 6, moving ? Math.floor(clock / 6) % 2 : 0);
    return true;
  }
  if (rig.workShift) shiftBody(rig, 0, 0);
  if (robot) {
    if (!prop?.visible) return false;
    if (activity === "wash_dishes") {
      // A hand on each side of the plate, which comes up out of the sink to them.
      for (let i = 0; i < 2; i++) aim(rig, i, i ? 0.078 : -0.078, 0.165, 0.11);
      prop.position.copy(between(rig)).z += 0.04;
      const sponge = prop.userData.sponge;
      if (sponge) sponge.position.x = 0.022 * wave(t, 5);
    } else if (["laundry", "unload_laundry", "fold_laundry"].includes(activity)) {
      for (let i = 0; i < 2; i++) aim(rig, i, i ? 0.108 : -0.108, 0.17, 0.09);
      prop.position.copy(between(rig)).z += 0.045;
      prop.position.y -= 0.012;
      prop.rotation.set(0, 0, 0);
    } else return false;
    return true;
  }
  if (rig.music && rig.playing?.length && prop) {
    // The guitar rests across the body below the face, one hand on the neck, one on the strings.
    prop.position.set(0, 0.11, 0.165);
    prop.rotation.set(0, 0, 0.22);
    const [strum, fret] = rig.playing;
    place(strum, on(rig, prop, -0.035, moving ? 0.022 * wave(t, rig.music.level ? 12 : 6) : 0, 0.062));
    place(fret, on(rig, prop, 0.16, 0, 0.035));
    strum.visible = fret.visible = !walking;
    return true;
  }
  if (!prop?.visible || walking) return false;
  if (activity === "cook" && prop.userData.dish === "induction") {
    // The right hand on the pan's handle; the left waits by the body.
    const [left, right] = nubs(rig);
    place(right, on(rig, prop, 0, moving ? 0.004 * wave(t, 3) : 0, -0.128));
    place(left, point.set(-0.135, 0.125, 0.085));
  } else if (activity === "wash_dishes") {
    const [left, right] = nubs(rig);
    place(left, on(rig, prop, -0.078, 0, 0));
    place(right, on(rig, prop, 0.022 * wave(t, 5) + 0.012, 0.045, 0.02));
    const sponge = prop.userData.sponge;
    if (sponge) sponge.position.x = 0.022 * wave(t, 5);
  } else if (["laundry", "unload_laundry", "fold_laundry"].includes(activity)) {
    const [left, right] = nubs(rig);
    prop.position.set(0, 0.11, 0.2);
    place(left, on(rig, prop, -0.11, 0.01, 0));
    place(right, on(rig, prop, 0.11, 0.01, 0));
  } else return false;
  return true;
}
