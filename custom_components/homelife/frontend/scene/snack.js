// A snack handed over (PLAY-05): receive, look at it, eat it, react. It lies over the pose of
// whatever the resident is doing while their hands are free. People and the robot hold it in the
// hand socket; Mori has no hands and a pet eats with its mouth, so for them it lies on the floor.
// The stages follow the server's clock, so every screen shows the same moment.
import * as THREE from "../vendor/three.module.min.js";
import { reachArm } from "./arm-ik.js";
import { handSocket } from "./character-rig.js";
import { buildCup } from "./cup.js";

const { lerp, smoothstep, clamp } = THREE.MathUtils;
// Seconds from the gift: it is taken, looked at, and eaten in bites until the reaction.
export const EAT_FROM = 4, EAT_UNTIL = 10, BITE = 2;
// Lying on the floor it is a little larger than in a hand, so it can be seen from the room; from
// its middle down to the floor, before that.
const FLOOR_SIZE = 1.5;
const HALF = { cookie: 0.006, fruit: 0.028, tea: 0.032, pet_treat: 0.011, battery: 0.029 };
const socketAt = new THREE.Vector3(), mouth = new THREE.Vector3(), aim = new THREE.Vector3(), chest = new THREE.Vector3();
const offset = new THREE.Vector3(), turn = new THREE.Quaternion(), own = new THREE.Quaternion();
const tip = new THREE.Quaternion(), across = new THREE.Vector3(1, 0, 0);
const before = new Float32Array(3);

function mesh(parent, geometry, color, x = 0, y = 0, z = 0) {
  const part = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
  part.position.set(x, y, z);
  parent.add(part);
  return part;
}

// `food` is what gets smaller as it is eaten; a cup stays and only its drink goes down.
export function buildSnack(ctx, kind) {
  const prop = new THREE.Group();
  prop.name = "snack";
  let food = prop.userData.food = new THREE.Group();
  if (kind === "tea") {
    const cup = buildCup({ lid: false, liquid: "#b8742f", ctx });
    cup.scale.setScalar(0.8);
    prop.add(cup);
    return prop;
  }
  if (kind === "cookie") {
    mesh(food, new THREE.CylinderGeometry(0.03, 0.03, 0.012, 16), "#d39a55").rotation.x = Math.PI / 2;
    for (const [x, y] of [[-0.012, 0.008], [0.01, 0.012], [0.002, -0.01]])
      mesh(food, new THREE.SphereGeometry(0.0055, 6, 5), "#5b3520", x, y, 0.007);
  } else if (kind === "fruit") {
    mesh(food, new THREE.SphereGeometry(0.028, 14, 12), "#e2574c");
    mesh(food, new THREE.CylinderGeometry(0.003, 0.003, 0.016, 6), "#6b4226", 0, 0.033, 0);
    mesh(food, new THREE.SphereGeometry(0.009, 8, 6), "#6f9b4a", 0.01, 0.032, 0).scale.y = 0.35;
  } else if (kind === "pet_treat") {
    mesh(food, new THREE.CylinderGeometry(0.008, 0.008, 0.044, 8), "#d8a869").rotation.z = Math.PI / 2;
    for (const x of [-0.024, 0.024]) for (const z of [-0.007, 0.007])
      mesh(food, new THREE.SphereGeometry(0.01, 8, 6), "#d8a869", x, 0, z);
  } else {
    // The battery stays; its three charge bars go out one by one.
    mesh(prop, new THREE.CylinderGeometry(0.022, 0.022, 0.058, 14), "#4f5d6b");
    mesh(prop, new THREE.CylinderGeometry(0.009, 0.009, 0.008, 10), "#d8dee4", 0, 0.033, 0);
    prop.userData.bars = [-0.016, 0, 0.016].map((y) =>
      mesh(prop, new THREE.BoxGeometry(0.022, 0.011, 0.006), "#8ff2be", 0, y, 0.021));
    food = prop.userData.food = null;
  }
  if (food) prop.add(food);
  return prop;
}

export function removeSnack(rig) {
  const prop = rig?.snackProp;
  if (!prop) return;
  prop.removeFromParent();
  // The drawn cup may carry a shared model: only what was built here is freed.
  if (rig.snackKind !== "tea") prop.traverse((node) => { node.geometry?.dispose(); node.material?.dispose(); });
  rig.snackProp = rig.snackKind = null;
}

// How much is left, 1 to 0: one bite at the top of every lift of the hand.
export function snackLeft(age) {
  const bites = (EAT_UNTIL - EAT_FROM) / BITE;
  return 1 - clamp(Math.floor((age - EAT_FROM) / BITE + 0.5), 0, bites) / bites;
}

function consume(prop, left) {
  const data = prop.userData;
  if (data.food) {
    data.food.visible = left > 0;
    data.food.scale.setScalar(0.45 + 0.55 * left);
  }
  data.bars?.forEach((bar, i) => { bar.visible = i < Math.round(left * 3); });
}

// The hand goes to the mouth and back once a bite, resting between.
function lift(age) {
  if (age < EAT_FROM || age >= EAT_UNTIL) return 0;
  const u = ((age - EAT_FROM) % BITE) / BITE;
  return smoothstep(u, 0.12, 0.42) * (1 - smoothstep(u, 0.62, 0.92));
}

// The splay is nobody else's to write back: keep it for resetGestureAxes (resident-gestures.js).
const keepSplay = (arm) => { arm.userData.gestureBaseZ ??= arm.rotation.z; };

function easeArm(rig, weight, solve) {
  const arm = rig.arms[1], elbow = rig.elbows?.[1];
  keepSplay(arm);
  before[0] = arm.rotation.x; before[1] = arm.rotation.z; before[2] = elbow?.rotation.x ?? 0;
  solve(arm, elbow);
  arm.rotation.x = lerp(before[0], arm.rotation.x, weight);
  arm.rotation.z = lerp(before[1], arm.rotation.z, weight);
  if (elbow) elbow.rotation.x = lerp(before[2], elbow.rotation.x, weight);
}

function inHand(ctx, info, rig, shot, age, weight, length) {
  // Somebody who is full only looks at it.
  const socket = handSocket(rig, 1), prop = rig.snackProp, raise = shot.full ? 0 : lift(age);
  // The other thing this hand can hold is put by until the snack is over (rest-motion.js).
  if (rig.remote) rig.remote.visible = false;
  if (prop.parent !== socket) socket.add(prop);
  const eating = age >= EAT_FROM && !shot.full;
  const gone = !shot.full && age >= EAT_UNTIL && shot.kind !== "tea";
  prop.visible = !gone && weight > 0.2;
  const held = 1 - smoothstep(age, EAT_UNTIL, EAT_UNTIL + 0.6);
  const work = shot.full ? weight : weight * (shot.kind === "tea" ? 1 : held);
  if (rig.spine && rig.elbows) {
    rig.spine.rotation.x += 0.03 * work;
    rig.head.rotation.x = lerp(rig.head.rotation.x, eating ? 0.12 : 0.24, work);
    rig.head.rotation.y = lerp(rig.head.rotation.y, 0, work);
    easeArm(rig, work, () => {
      // Taken with the hand held out, then drawn in to look at.
      const near = smoothstep(age, 0.5, 1.6);
      rig.root.updateWorldMatrix(true, true);
      chest.set(0.04, lerp(0.21, 0.232, near), lerp(0.17, 0.115, near));
      rig.root.localToWorld(chest);
      if (raise > 0 && rig.head.userData.contacts?.mouth) {
        rig.head.localToWorld(mouth.fromArray(rig.head.userData.contacts.mouth));
        rig.root.worldToLocal(mouth);
        mouth.y -= 0.01;
        mouth.z += 0.018;
        mouth.x += 0.004;
        chest.lerp(rig.root.localToWorld(mouth), raise);
      }
      reachArm(rig, 1, chest);
    });
  } else {
    // The robot's short arm has no elbow: it holds the battery out and up to its chest light.
    easeArm(rig, work, (arm) => {
      arm.rotation.x = -1.15 - 0.55 * raise;
      arm.rotation.z = 0.08;
    });
    rig.head.rotation.x = lerp(rig.head.rotation.x, 0.18, work);
  }
  // Upright in the resident's frame, just above the hand.
  socket.updateWorldMatrix(true, false);
  socket.getWorldQuaternion(turn).invert();
  prop.quaternion.copy(turn).multiply(rig.root.getWorldQuaternion(own));
  // A cup tips toward the lips for the sip.
  if (shot.kind === "tea") prop.quaternion.multiply(tip.setFromAxisAngle(across, -0.5 * raise));
  prop.position.copy(offset.set(0, 0.012, 0.01).applyQuaternion(prop.quaternion));
  return work;
}

function onFloor(info, rig, shot, age, weight) {
  const prop = rig.snackProp, pet = rig.petPose, kind = rig.snackKind;
  if (prop.parent !== rig.root) rig.root.add(prop);
  // A full one only glances down at it: the mouth stays clear.
  const down = smoothstep(age, 1.4, 2.4) * (1 - smoothstep(age, EAT_UNTIL - 0.2, EAT_UNTIL + 0.6)) * weight *
    (shot.full ? 0.4 : 1);
  const bob = shot.full ? 0 : lift(age);
  let z = 0.19;
  if (pet) {
    // The head comes down as it does over a bowl (poseEating, social-motion.js); the treat
    // lies where the mouth of this very pet arrives.
    const { head, body } = pet;
    head.position.y = lerp(head.position.y, 0.125 + 0.012 * bob, down);
    head.position.z = lerp(head.position.z, 0.118, down);
    head.rotation.x = lerp(head.rotation.x, 0.95 - 0.18 * bob, down);
    head.rotation.y = lerp(head.rotation.y, 0, down);
    head.rotation.z = lerp(head.rotation.z, 0, down);
    body.rotation.x = lerp(body.rotation.x, 0.09, down);
    const [, my, mz] = head.userData.contacts?.mouth ?? [0, -0.03, 0.09];
    z = 0.118 + my * Math.sin(0.95) + mz * Math.cos(0.95) + 0.014;
  } else {
    rig.trunk.rotation.x = lerp(rig.trunk.rotation.x, 0.42 - 0.16 * bob, down);
    z = 0.21;
  }
  prop.position.set(0, HALF[kind] * FLOOR_SIZE - info.group.position.y / info.group.scale.y, z);
  // A cookie lies flat.
  prop.rotation.set(kind === "cookie" ? -Math.PI / 2 : 0, 0, 0);
  prop.scale.setScalar(FLOOR_SIZE);
  // It is set down, not grown out of the floor.
  prop.visible = age >= 0.3 && age < EAT_UNTIL;
}

// Liked: the free arm goes up and the head tips to one side and the other. Not so much: a nod of
// thanks. A full one shakes the head a little and keeps it for later.
function react(rig, shot, age, length) {
  const head = rig.head ?? rig.petPose?.head ?? rig.trunk;
  if (!head) return;
  const from = shot.full ? EAT_FROM : EAT_UNTIL;
  const amount = smoothstep(age, from, from + 0.5) * (1 - smoothstep(age, length - 0.6, length));
  if (amount <= 0) return;
  const beat = Math.sin((age - from) * 7);
  if (shot.full) {
    head.rotation.y += 0.14 * beat * amount;
  } else if (shot.liked) {
    head.rotation.z += 0.16 * Math.sin((age - from) * 5) * amount;
    head.rotation.x -= 0.14 * amount;
    if (rig.arms?.[0]) {
      keepSplay(rig.arms[0]);
      rig.arms[0].rotation.x = lerp(rig.arms[0].rotation.x, -2.1 - 0.12 * beat, amount);
      rig.arms[0].rotation.z = lerp(rig.arms[0].rotation.z, -0.85, amount);
      if (rig.elbows?.[0]) rig.elbows[0].rotation.x = lerp(rig.elbows[0].rotation.x, -0.5, amount);
    }
    if (rig.petPose) rig.petPose.tailPivot.rotation.x = -0.3 + 0.3 * beat * amount;
    if (rig.smile) { rig.smile.visible = true; rig.smile.scale.x = 1.2; }
  } else {
    head.rotation.x += 0.2 * Math.max(0, Math.sin((age - from) * 4)) * amount;
  }
}

// Somebody on the way stops where they are to take it, on every screen alike. Getting off a
// seat is finished first.
export function snackHolds(info, time) {
  const shot = info.snack;
  return Boolean(info.walk && !info.stepDown && !info.seatMove && shot && time >= shot.at && time < shot.until);
}

export function applySnack(ctx, info, time, motion) {
  const shot = info.snack, rig = info.group.userData.rig;
  if (!rig) return false;
  const length = shot ? shot.until - shot.at : 0, since = shot ? time - shot.at : -1;
  if (!shot || !(since >= 0 && since < length) || info.sleeping || (info.walk && !info.held) || info.seatMove ||
      info.arrivalPose || info.arrivalTurning || rig.talking || rig.prop || rig.book || rig.instrument || rig.weights) {
    removeSnack(rig);
    return false;
  }
  if (rig.snackProp && rig.snackKind !== shot.kind) removeSnack(rig);
  if (!rig.snackProp) {
    rig.snackProp = buildSnack(ctx, shot.kind);
    rig.snackKind = shot.kind;
  }
  // Without motion: one still moment, holding it.
  const age = motion ? since : shot.full ? 3 : EAT_FROM + 1;
  const weight = motion ? smoothstep(age, 0, 0.5) * (1 - smoothstep(age, length - 0.5, length)) : 1;
  consume(rig.snackProp, shot.full ? 1 : motion ? snackLeft(age) : 1);
  const hands = !rig.petPose && !rig.trunk;
  if (hands) inHand(ctx, info, rig, shot, age, weight, length);
  else onFloor(info, rig, shot, age, weight);
  if (motion) react(rig, shot, age, length);
  return true;
}
