// What Mori and the robot work with is in their hands (MOT-11). Mori has no arms: two round hands
// float at the thing itself. The robot's short rigid arms cannot go far, so the thing comes to them.
import * as THREE from "../vendor/three.module.min.js";
import { HEAD_FITS } from "./party.js";
import { STALE_SECONDS, walkFeet } from "./foot-steps.js";
import { CRATE, DISH_ACTIVITIES, dishPlan, moveMachine, placePlate } from "./dish-motion.js";
import { pulse } from "./work-motion.js";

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
const inside = new THREE.Vector3(), rest = new THREE.Vector3();

// Moves the whole small body toward what it works on, as far as `hold` short of it. Writes nothing
// back to the plan: the shift is undone before the next one (characters.js reads `rig.workShift`).
export function shiftBody(rig, x, z) {
  const was = rig.workShift ??= { x: 0, z: 0 };
  rig.root.position.x += x - was.x;
  rig.root.position.z += z - was.z;
  was.x = x;
  was.z = z;
}
const basis = new THREE.Matrix3(), turn = new THREE.Quaternion();

// Up to `target` (in the resident's frame, before any step), stopping short by the reach of the
// hands. Sets `knob` to where it then is, and `way` to the step taken. The robot takes real steps
// there and Mori, who has no legs, goes in little hops; `time` null is a still picture.
function comeUp(rig, weight, time) {
  const distance = Math.hypot(target.x, target.z), hold = rig.handReach ? 0.12 : 0.17;
  const step = Math.max(0, distance - hold) * weight;
  front.set(target.x / (distance || 1) * step, 0, target.z / (distance || 1) * step);
  stepUp(rig, time);
  knob.copy(target).sub(front);
  front.multiplyScalar(rig.root.scale.x).applyQuaternion(rig.root.quaternion);
  shiftBody(rig, front.x, front.z);
  // Things stay where they are in the room while the body moves to them.
  way.copy(front).applyQuaternion(rig.root.quaternion.clone().invert()).divideScalar(rig.root.scale.x);
}

// The robot's feet stay where they are on the floor until the body at `front` has gone far enough,
// then step after it one at a time (foot-steps.js). Mori's one "foot" is its whole body, so `front`
// is moved to where the hops have got to.
const SOLE = 0.082, DOWN = new THREE.Vector3(0, -1, 0);
function stepUp(rig, time) {
  const robot = Boolean(rig.handReach);
  const state = rig.smallSteps ??= { time: -Infinity, step: null, feet: (robot ? rig.legs : [null]).map(() => ({ x: 0, z: 0, lift: 0 })) };
  const dt = time - state.time;
  state.time = time ?? -Infinity;
  if (time !== null && dt >= 0 && dt <= STALE_SECONDS) walkFeet(state, front.x, front.z, state.feet.map(() => false), dt, robot ? 0.35 : 1);
  else {
    state.step = null;
    for (const place of state.feet) { place.x = front.x; place.z = front.z; place.lift = 0; }
  }
  if (!robot) {
    const [body] = state.feet;
    front.set(body.x, 0, body.z);
    if (rig.trunk) rig.trunk.position.y += body.lift;
    return;
  }
  for (const [index, leg] of rig.legs.entries()) {
    const place = state.feet[index];
    way.set(place.x - front.x, place.lift - SOLE, place.z - front.z);
    const length = way.length();
    leg.quaternion.setFromUnitVectors(DOWN, way.divideScalar(length));
    leg.scale.setScalar(length / SOLE);
  }
}

// Both of the small one's hands about `at`, `wide` apart.
function cradle(rig, at, wide) {
  if (rig.handReach) {
    for (let i = 0; i < 2; i++) aim(rig, i, at.x + (i ? wide : -wide), at.y, at.z);
  } else {
    nubs(rig).forEach((hand, i) => place(hand, point.set(at.x + (i ? wide : -wide), at.y, at.z)));
  }
}

// Past this far along the fridge's own width one stands at its side, not before it.
const BESIDE = 0.2;

// Looking through the fridge (MOT-11): the door opens, something comes out, is looked over and
// goes back, and the door shuts. It walks up to the shut door and home again at an easy pace, so
// that short legs can keep up, and backs off while the door swings out.
function lookInFridge(rig, station, t, time) {
  const { fridge } = station.userData.contacts;
  const open = pulse(t, 0.9, 2, 4.1, 5.1), take = pulse(t, 2.4, 3.1, 3.5, 4);
  fridge.door.rotation.y = -0.81 * open;
  if (rig.head) rig.head.rotation.x = 0.1 * open;
  fridge.door.updateWorldMatrix(true, false);
  shiftBody(rig, 0, 0);
  rig.root.updateWorldMatrix(true, false);
  rig.root.worldToLocal(fridge.door.localToWorld(inside.fromArray(fridge.inside)));
  rig.root.worldToLocal(fridge.door.localToWorld(target.fromArray(fridge.handle)));
  const atHandle = pulse(t, 0, 0.8, 1.7, 2.4) + pulse(t, 3.9, 4.4, 5.1, 5.8);
  target.lerp(inside, 1 - atHandle);
  const busy = pulse(t, 0, 0.9, 5.1, 6);
  // Beside the swing of the door one stays put, so that the door passes in front; only from before
  // the fridge (no room at its side) does one go up to it.
  const beside = station.worldToLocal(rig.root.getWorldPosition(rest)).x > BESIDE;
  comeUp(rig, beside ? 0 : busy, time);
  const fruit = rig.prop;
  fruit.visible = t > 2 && t < 4.5;
  fruit.position.set(0, rig.handReach ? 0.18 : 0.12, rig.handReach ? 0.11 : 0.18).add(way).lerp(inside, 1 - take);
  fruit.position.y += 0.03 * Math.sin(Math.PI * take);
  fruit.position.sub(way);
  const hands = pulse(t, 1.9, 2.4, 4, 4.4);
  point.copy(fruit.position).lerp(knob, atHandle);
  rest.set(0, rig.handReach ? 0.15 : 0.11, 0.09).lerp(point, Math.max(atHandle, hands));
  // From the side the handle is too far off: the hands reach its way and stay by the body.
  const far = Math.hypot(rest.x, rest.z), most = rig.handReach ? 0.12 : 0.17;
  if (beside && far > most) rest.set(rest.x * most / far, rest.y, rest.z * most / far);
  cradle(rig, rest, rig.handReach ? 0.04 : 0.05);
}

// How far across the machine a small one's middle stands, and where its crate is (resident units).
const CLEAR = 0.53, MORI_CRATE = [0.24, 0.12, 0.08], ROBOT_CRATE = [0.22, 0.14, 0.08];
function clearDoor(rig, model) {
  model.updateWorldMatrix(true, false);
  rig.root.getWorldPosition(front);
  const short = Math.max(0, CLEAR - model.worldToLocal(front).x);
  front.set(short, 0, 0).applyMatrix3(basis.setFromMatrix4(model.matrixWorld));
  front.applyQuaternion(rig.root.parent.getWorldQuaternion(turn).invert());
  shiftBody(rig, front.x, front.z);
  rig.root.updateWorldMatrix(true, false);
}

// The dishwasher for the small ones: the door opens, and they stand by it with a plate in their hands.
function dishwasher(rig, machine, unloading, t, round) {
  const robot = Boolean(rig.handReach);
  const { parts } = rig.prop.userData;
  const plan = dishPlan(t, unloading, round);
  shiftBody(rig, 0, 0);
  rig.root.updateWorldMatrix(true, false);
  moveMachine(machine, plan);
  // Broader than a person, they stand further out from the door, with the crate at their side.
  const crate = robot ? ROBOT_CRATE : MORI_CRATE;
  clearDoor(rig, machine.model);
  parts.crate.visible = true;
  parts.crate.position.set(crate[0] - CRATE[0], crate[1] - CRATE[1], crate[2] - CRATE[2]);
  parts.plate.visible = plan.holding;
  if (plan.u >= 0) placePlate(rig, parts.plate, machine, plan, crate);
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
  knob.copy(target);
  rig.prop.position.set(0, 0, 0);
  rig.prop.rotation.set(0, 0, 0);
  if (plan.u >= 0) knob.copy(parts.plate.position);
  if (robot) {
    for (let i = 0; i < 2; i++) aim(rig, i, knob.x * weight + (i ? 0.06 : -0.06), 0.17 + (knob.y - 0.17) * weight, 0.09 + (knob.z - 0.09) * weight);
  } else {
    const hands = nubs(rig);
    hands.forEach((hand, i) => place(hand, point.set((i ? 0.12 : -0.12) * (1 - weight) + (knob.x + (i ? 0.055 : -0.055)) * weight,
      0.12 * (1 - weight) + knob.y * weight, 0.1 * (1 - weight) + knob.z * weight)));
  }
}

// Returns false when there is nothing to hold.
export function poseSmallHands(rig, activity, { computerMode = null, moving = false, walking = false, time = 0, phase = 0, station = null } = {}) {
  for (const hand of rig.nubs ?? []) hand.visible = false;
  if (rig.spine || !rig.root) return false;
  const robot = Boolean(rig.handReach), mori = Boolean(rig.trunk);
  if (!robot && !mori) return false;
  const t = moving ? time + phase : 0.3;
  const prop = rig.prop;
  if (rig.browsing) rig.root.rotation.y = rig.browsing = 0;
  // Legs that stepped last frame are put back under the body; the pose has written their swing.
  if (rig.smallSteps) for (const leg of rig.legs ?? []) {
    leg.rotation.y = leg.rotation.z = 0;
    leg.scale.setScalar(1);
  }
  if (mori && !walking && activity === "computer" && station?.userData.contacts?.keys
      && (computerMode === "design" || computerMode === "coding" || computerMode === "debug" || computerMode === "launch")) {
    const { keys, mouse } = station.userData.contacts;
    const hands = nubs(rig);
    const slide = Math.min(1, Math.max(0, (1.4 - Math.abs(t % 6 - 3.4)) / 0.8));
    for (let i = 0; i < 2; i++) {
      point.fromArray(keys);
      point.x += i ? -0.075 : 0.085;
      if (i) point.lerp(way.fromArray(mouse), slide);
      point.y += (1 - slide) * (1 + Math.sin(t * 13 + i * Math.PI)) * 0.008;
      rig.root.worldToLocal(station.localToWorld(point));
      if (computerMode === "launch") point.set(i ? 0.14 : -0.14, 0.36, 0.07);
      if (computerMode === "design" && !i) point.set(-0.06, 0.14, 0.13);
      place(hands[i], point);
    }
    if (computerMode === "debug") rig.root.rotation.z = 0.13 * Math.sin(t * 2);
    return true;
  }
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
  if (activity === "snack" && prop && !walking) {
    // A small dish held under the face, lifted a little for each mouthful.
    const clock = ((moving ? time + phase * 1.3 : 0) % 5 + 5) % 5;
    const bite = pulse(clock, 0.8, 1.5, 2.2, 2.9);
    if (rig.trunk) rig.trunk.rotation.x = 0.1 * bite;
    // At the dining table their bowl is on the table; one in the hands would be under its top.
    prop.visible = !station?.userData?.contacts?.meals;
    if (!prop.visible) return true;
    prop.scale.setScalar(robot ? 0.6 : 0.55);
    prop.position.set(0, (robot ? 0.135 : 0.065) + 0.022 * bite, (robot ? 0.115 : 0.2) - 0.012 * bite);
    prop.rotation.set(-0.2 - 0.2 * bite, 0, 0);
    cradle(rig, rest.copy(prop.position).setY(prop.position.y - 0.01), 0.045);
    return true;
  }
  const fridge = activity === "peek_fridge" ? station?.userData?.contacts?.fridge : null;
  if (fridge && !walking) {
    station.userData.working = true;
    lookInFridge(rig, station, moving ? (((time + phase) % 6) + 6) % 6 : 3.4, moving ? time : null);
    return true;
  }
  if (activity === "browse_kitchen" && prop && !walking) {
    // An empty bowl with something small in it: they turn to one side and the other, shifting their
    // weight, then tip the bowl up to taste from it.
    const clock = moving ? (((time + phase) % 8) + 8) % 8 : 0;
    const side = pulse(clock, 0.1, 0.9, 1.7, 2.6) - pulse(clock, 2, 2.9, 3.6, 4.4);
    const stir = pulse(clock, 4.2, 4.8, 5.8, 6.3), taste = pulse(clock, 6, 6.7, 7.2, 7.9);
    rig.root.rotation.y = 0.45 * side;
    rig.root.rotation.z = 0.07 * side;
    rig.browsing = true;
    if (rig.head) rig.head.rotation.y += 0.35 * side;
    prop.visible = true;
    prop.position.set(0.012 * stir * Math.sin(clock * 5), (robot ? 0.14 : 0.085) + 0.035 * taste, (robot ? 0.12 : 0.205) - 0.012 * taste);
    prop.rotation.set(-0.4 * taste, 0.5 * side + 0.35 * stir * Math.sin(clock * 5), 0);
    cradle(rig, rest.copy(prop.position), 0.055);
    return true;
  }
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
