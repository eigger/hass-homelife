// The cat wand (MOT-10). One clock and one feather drive the person and the cat: the feather follows
// its own path in front of the cat, the wand's tip leads it from the person's hand, and everything
// the cat does — where it looks, turns, crouches, rears, pounces and swats — is read from where the
// feather is or was a moment ago. A cat that is interrupted is put back the way it was posed.
// Lengths along the path are in the cat's own units (scaled with the cat).
import * as THREE from "../vendor/three.module.min.js";
import { residentRadius, residentRoute } from "../resident-routing.js";
import { handSocket } from "./character-rig.js";
import { PET_HEAD_AT, seatHead } from "./pet-neck.js";
import { keepPose } from "./pose-blend.js";

export const PLAY_SECONDS = 10;
export const LURE_RADIUS = 0.045;
const WAND_LENGTH = 0.46;
// The feather stays this far from the middle of the person.
const PERSON_ROOM = 0.13;
// How far apart the two stand when the floor allows: the stick, the string and the cat's room to
// play between them. Each pair of numbers is tried along the stand's own axis, the widest first.
const APART = [0.92, 0.8, 0.68, 0.58];
const SHIFTS = [0, 0.16, -0.16, 0.32, -0.32, 0.48, -0.48];
// [seconds, side, height, ahead]: drag on the floor, stop, be pounced on, jerk up, offer to each paw,
// circle overhead and settle again.
const PATH = [
  [0, -0.22, 0.04, 0.36], [0.8, 0.2, 0.04, 0.4], [1.6, -0.14, 0.035, 0.34], [2.3, 0.03, 0.035, 0.36],
  [3.15, 0.02, 0.035, 0.36], [3.6, -0.08, 0.28, 0.38], [4.3, -0.16, 0.2, 0.28], [5, 0.11, 0.13, 0.22],
  [5.4, 0.07, 0.12, 0.17], [5.85, 0.22, 0.22, 0.28], [6.4, -0.07, 0.13, 0.17], [6.85, -0.22, 0.23, 0.28],
  [7.6, 0, 0.38, 0.34], [8.4, 0.26, 0.26, 0.36], [9.2, 0.06, 0.08, 0.4], [PLAY_SECONDS, -0.22, 0.04, 0.36],
];
// Held still with reduced motion.
const CALM = [0.03, 0.12, 0.26];

const smooth = (x) => x * x * (3 - 2 * x);
const step = (from, to, x) => smooth(Math.min(1, Math.max(0, (x - from) / (to - from))));
// 0 → 1 between a and b, 1 until c, back to 0 at d.
const bump = (t, a, b, c, d) => step(a, b, t) * (1 - step(c, d, t));
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const mod = (x, n) => ((x % n) + n) % n;

// Where the feather is `seconds` into play: [side, height, ahead] written into ``out``.
export function featherPath(seconds, out = new THREE.Vector3()) {
  const t = mod(seconds, PLAY_SECONDS);
  let i = 0;
  while (t > PATH[i + 1][0]) i++;
  const a = PATH[i], b = PATH[i + 1], u = smooth((t - a[0]) / (b[0] - a[0]));
  return out.set(a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + (b[3] - a[3]) * u);
}

const HAND = new THREE.Vector3(), HOME = new THREE.Vector3(), AHEAD = new THREE.Vector3(), SIDE = new THREE.Vector3();
const NOW = new THREE.Vector3(), LATE = new THREE.Vector3(), EYE = new THREE.Vector3(), FEATHER = new THREE.Vector3();
const AIM = new THREE.Vector3(), LOCAL = new THREE.Vector3(), TIP = new THREE.Vector3(), DIR = new THREE.Vector3();
const PIVOT = new THREE.Vector3(), PAW = new THREE.Vector3(), PERSON = new THREE.Vector3();
const TURN = new THREE.Quaternion(), LOOK = new THREE.Quaternion();
const EULER = new THREE.Euler(0, 0, 0, "YXZ");
const Z = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0);
const HEAD = new THREE.Vector3(...PET_HEAD_AT);
// Ellipsoids the feather stays out of: the head in its own frame, the trunk in the body's.
export const HEAD_SHAPE = { center: [0, 0, 0], radius: [0.107, 0.094, 0.087] };
export const BODY_SHAPE = { center: [0, 0.108, -0.012], radius: [0.074, 0.07, 0.094] };

// Push a point (in the pet's frame) out of one part of the pet.
function pushOut(point, node, shape) {
  const { center, radius } = shape;
  LOCAL.copy(point).sub(node.position).applyQuaternion(TURN.copy(node.quaternion).invert());
  const x = (LOCAL.x - center[0]) / (radius[0] + LURE_RADIUS), y = (LOCAL.y - center[1]) / (radius[1] + LURE_RADIUS),
    z = (LOCAL.z - center[2]) / (radius[2] + LURE_RADIUS);
  const d = Math.hypot(x, y, z);
  if (d >= 1 || d === 0) return;
  LOCAL.set(center[0] + (LOCAL.x - center[0]) / d, center[1] + (LOCAL.y - center[1]) / d, center[2] + (LOCAL.z - center[2]) / d);
  point.copy(LOCAL.applyQuaternion(node.quaternion).add(node.position));
}

// A front paw onto a point (pet frame) by weight `weight`: the leg turns at a raised shoulder and
// stretches as far as it has to.
function reachPaw(leg, index, target, weight) {
  if (weight <= 0) return;
  const rest = leg.userData.play ??= { x: leg.position.x, z: leg.position.z };
  const side = index % 2 ? 1 : -1;
  PIVOT.set(rest.x, 0.096, rest.z + 0.032);
  leg.position.lerp(PIVOT, weight);
  DIR.copy(target).x += side * 0.014;
  DIR.sub(leg.position);
  const stretch = clamp(DIR.length() / 0.051, 1, 1.75);
  PAW.set(0, -0.051 * stretch, 0.012).normalize();
  leg.quaternion.slerp(LOOK.setFromUnitVectors(PAW, DIR.normalize()), weight);
  leg.scale.y = 1 + (stretch - 1) * weight;
}

// Everything play moves that the ordinary pose does not write again.
function restLimbs(rig) {
  for (const leg of rig.legs) {
    const rest = leg.userData.play;
    if (!rest) continue;
    leg.position.x = rest.x;
    leg.position.z = rest.z;
    leg.rotation.y = 0;
    leg.scale.y = 1;
    delete leg.userData.play;
  }
}

// Move the cat away from where it sits by `x`, `z` and `yaw`, replacing what play added last frame.
function shiftCat(pet, x, z, yaw) {
  const was = pet.playShift ??= { x: 0, z: 0, yaw: 0, time: null };
  pet.group.position.x += x - was.x;
  pet.group.position.z += z - was.z;
  pet.group.rotation.y += yaw - was.yaw;
  was.x = x; was.z = z; was.yaw = yaw;
}

// The wand is gone or one of the two left: settle the cat back on its place. A cat already walking
// off keeps the ground it stands on.
export function releaseCat(pet, time, motion) {
  const was = pet.playShift;
  const rig = pet.group.userData.rig;
  // Mori's playing hands are kept in `playing` too (projects.js): only a cat's flag is cleared.
  if (rig?.playing === true) {
    rig.playing = false;
    restLimbs(rig);
  }
  pet.playStart = null;
  if (!was) return;
  if (pet.walk || !motion) {
    if (pet.walk) pet.playShift = null;
    else { shiftCat(pet, 0, 0, 0); pet.playShift = null; }
    return;
  }
  const keep = Math.exp(-7 * clamp(time - (was.time ?? time), 0, 0.1));
  shiftCat(pet, was.x * keep, was.z * keep, was.yaw * keep);
  was.time = time;
  if (Math.hypot(was.x, was.z) < 0.002 && Math.abs(was.yaw) < 0.01) { shiftCat(pet, 0, 0, 0); pet.playShift = null; }
}

// The path's frame: from the cat's place toward the person, at the cat's size.
function world(out, path, scale, reach) {
  return out.copy(HOME).addScaledVector(SIDE, path.x * scale).addScaledVector(AHEAD, Math.min(path.z * scale, reach))
    .setY(HOME.y + path.y * scale);
}

// Where the cat (first) and the person (second) stand to play at `furniture`, in plan coordinates
// with the way each faces; null when there is no more room than the stand's own two places. It reads
// only the room and its furniture, so both of the pair arrive at the same answer.
export function wandSpots(world, space, furniture, lamp) {
  const turn = -(world.rotations?.[furniture.id] ?? 0) * Math.PI / 180;
  const ax = Math.sin(turn), ay = Math.cos(turn);
  const x = space.x + (space.width * furniture.x) / 100, y = space.y + (space.height * furniture.y) / 100;
  const free = (px, py, radius) => {
    if (px < space.x + radius || px > space.x + space.width - radius ||
        py < space.y + radius || py > space.y + space.height - radius) return false;
    const end = residentRoute(world, null, { x: px, y: py, roomId: space.id }, { radius, goalFurnitureId: furniture.id, lamp })?.at(-1);
    return Boolean(end) && Math.hypot(end.x - px, end.y - py) < 1e-6;
  };
  for (const apart of APART) {
    for (const shift of SHIFTS) {
      const at = (along) => ({ x: x + ax * (shift + along), y: y + ay * (shift + along), roomId: space.id });
      const cat = at(apart / 2), person = at(-apart / 2), between = at(0);
      if (!free(cat.x, cat.y, residentRadius("cat")) || !free(person.x, person.y, residentRadius("person_casual")) ||
          !free(between.x, between.y, residentRadius("cat"))) continue;
      return [{ ...cat, yaw: turn + Math.PI }, { ...person, yaw: turn }];
    }
  }
  return null;
}

// One frame of play. `person` and `pet` have both arrived at `model`, a cat wand.
export function playWand(model, person, pet, time, motion) {
  const { wand, lure, cord } = model.userData;
  const rig = pet.group.userData.rig, human = person.group.userData.rig;
  const { body, head, tailPivot } = rig.petPose;
  if (!motion) pet.playStart = time;
  const start = pet.playStart ??= time;
  const t = motion ? time - start : 0;
  const u = mod(t, PLAY_SECONDS);
  // How far into play the two are: the feather and the cat ease in from the ordinary pose.
  const into = motion ? step(0, 0.9, t) : 1;
  shiftCat(pet, 0, 0, 0);
  const scale = pet.baseScale ?? pet.group.scale.x;
  HOME.copy(pet.group.position).setY(pet.baseY ?? pet.group.position.y);
  PERSON.copy(person.group.position);
  AHEAD.set(PERSON.x - HOME.x, 0, PERSON.z - HOME.z);
  const apart = AHEAD.length() || 1;
  AHEAD.divideScalar(apart);
  SIDE.set(AHEAD.z, 0, -AHEAD.x);
  // Short of the person's feet however close the two sit.
  const reach = Math.max(Math.min(0.245 * scale, apart - 0.13), apart - 0.2);
  const path = (seconds, out) => (motion ? featherPath(seconds, out) : out.set(...CALM));

  // What the cat is reacting to: the feather a moment ago.
  path(t - 0.25, LATE);
  const low = 1 - step(0.06, 0.13, LATE.y);
  const rear = motion ? bump(u, 4.4, 4.9, 6.75, 7.15) : 0;
  const high = step(0.19, 0.27, LATE.y);
  const pounce = motion ? bump(u, 2.75, 3.12, 3.3, 3.85) : 0;
  const hop = motion && u > 2.75 && u < 3.15 ? Math.sin((u - 2.75) / 0.4 * Math.PI) : 0;
  const wiggle = motion ? bump(u, 1.9, 2.15, 2.6, 2.75) : 0;
  const swipes = [motion ? bump(u, 6.05, 6.38, 6.48, 6.75) : 0, motion ? bump(u, 5.05, 5.38, 5.48, 5.75) : 0];
  // A lunge only as long as there is floor in front of the person.
  const ahead = (clamp(reach / scale - 0.2, 0, 0.18) * pounce + (motion ? 0.02 * bump(u, 7.4, 8, 8.8, 9.4) : 0)) * scale;
  const across = clamp(LATE.x * 0.4, -0.08, 0.08) * scale;
  const forward = Math.atan2(AHEAD.x, AHEAD.z);
  const turned = Math.atan2(Math.sin(forward - pet.group.rotation.y), Math.cos(forward - pet.group.rotation.y));
  shiftCat(pet, into * (AHEAD.x * ahead + SIDE.x * across), into * (AHEAD.z * ahead + SIDE.z * across),
    into * (turned + clamp(Math.atan2(LATE.x, LATE.z) * 0.8, -0.75, 0.75)));
  pet.group.position.y += into * hop * 0.09 * scale;

  const mix = (from, to) => from + (to - from) * into;
  const sway = motion ? Math.sin(u * 23) * wiggle : 0;
  body.position.y = mix(body.position.y, -0.022 * low * (1 - pounce) + 0.026 * rear);
  body.rotation.set(
    mix(body.rotation.x, 0.11 * low * (1 - rear) - 0.52 * rear - 0.22 * high * (1 - rear) + 0.1 * pounce),
    mix(body.rotation.y, 0.13 * sway),
    mix(body.rotation.z, 0.05 * sway),
  );
  for (const [index, leg] of rig.legs.entries()) {
    const front = index < 2;
    const crouch = front ? -0.18 * low : 0.12 * low;
    leg.rotation.x = mix(leg.rotation.x, crouch + (front ? -0.5 * rear - 0.7 * pounce : 0.15 * rear + 0.75 * pounce));
    leg.position.y = mix(leg.position.y, (front ? 0.068 + 0.022 * rear : 0.068 - 0.006 * low) + (index % 2 ? 0.004 : -0.004) * sway);
  }
  tailPivot.rotation.x = mix(tailPivot.rotation.x, -0.55 * low + 0.25 * rear);

  // The head rides the neck and turns to the feather.
  HEAD.set(...PET_HEAD_AT).applyQuaternion(body.quaternion).add(body.position);
  HEAD.y -= 0.012 * low;
  head.position.lerp(HEAD, into);
  seatHead(body, head);
  path(t - 0.06, NOW);
  world(FEATHER, NOW, scale, reach);
  pet.group.updateWorldMatrix(true, false);
  pet.group.worldToLocal(AIM.copy(FEATHER));
  pushOut(AIM, head, HEAD_SHAPE);
  pushOut(AIM, body, BODY_SHAPE);
  EYE.copy(AIM).sub(head.position);
  EULER.set(clamp(-Math.atan2(EYE.y, Math.hypot(EYE.x, EYE.z)), -0.95, 0.95), clamp(Math.atan2(EYE.x, EYE.z), -0.95, 0.95), 0);
  head.quaternion.slerp(LOOK.setFromEuler(EULER), into);
  seatHead(body, head);
  // Nothing of the cat is where the feather is, but for the paws that swat at it.
  pushOut(AIM, head, HEAD_SHAPE);
  pushOut(AIM, body, BODY_SHAPE);
  restLimbs(rig);
  for (const index of [0, 1]) reachPaw(rig.legs[index], index, AIM, into * Math.max(swipes[index], 0.9 * bump(u, 2.95, 3.14, 3.3, 3.6) * (motion ? 1 : 0)));
  rig.playing = true;
  keepPose(rig);
  FEATHER.copy(AIM);
  pet.group.localToWorld(FEATHER);
  // Nor in the person.
  const off = Math.hypot(FEATHER.x - person.group.position.x, FEATHER.z - person.group.position.z);
  if (off < PERSON_ROOM && off > 0) {
    FEATHER.x = person.group.position.x + (FEATHER.x - person.group.position.x) * PERSON_ROOM / off;
    FEATHER.z = person.group.position.z + (FEATHER.z - person.group.position.z) * PERSON_ROOM / off;
  }

  // The person: the arm drives the stick after the feather, the eyes rest on it.
  path(t + 0.15, NOW);
  const arm = human.arms?.[1];
  if (arm) {
    arm.rotation.x = clamp(-1.2 - 2.6 * (NOW.y - 0.12), -2.2, -0.6);
    arm.rotation.z = (arm.rotation.z || 0) + clamp(NOW.x * 2.2, -0.3, 0.55);
  }
  if (human.head) {
    person.group.updateWorldMatrix(true, false);
    person.group.worldToLocal(EYE.copy(FEATHER));
    human.head.rotation.set(clamp(Math.atan2(0.36 - EYE.y, Math.hypot(EYE.x, EYE.z)), -0.2, 0.55),
      clamp(Math.atan2(EYE.x, EYE.z), -0.7, 0.7), 0);
  }
  const socket = arm ? handSocket(human, 1) : null;
  if (socket) {
    socket.updateWorldMatrix(true, false);
    socket.localToWorld(HAND.set(0, 0, 0.003));
  } else {
    // No hand to hold it: in front of the chest.
    HAND.copy(person.group.position).addScaledVector(AHEAD, -0.15).y += 0.35;
  }
  // The stick keeps its length and turns about the hand: its tip hangs over the feather, raised the
  // higher the nearer the feather is. The string takes up the rest.
  world(TIP, NOW, scale, reach);
  DIR.subVectors(TIP, HAND);
  const flat = Math.hypot(DIR.x, DIR.z) || 1;
  const lift = clamp(Math.acos(clamp(flat / WAND_LENGTH, 0, 0.97)), 0.2, 1.3);
  TIP.set(HAND.x + (DIR.x / flat) * Math.cos(lift) * WAND_LENGTH, HAND.y + Math.sin(lift) * WAND_LENGTH,
    HAND.z + (DIR.z / flat) * Math.cos(lift) * WAND_LENGTH);
  model.updateWorldMatrix(true, false);
  model.worldToLocal(HAND);
  model.worldToLocal(TIP);
  model.worldToLocal(FEATHER);
  wand.position.copy(HAND);
  DIR.subVectors(TIP, HAND);
  // The stand is pressed to its footprint, so the length is given back along the way it points.
  wand.scale.set(1, 1, DIR.length() / WAND_LENGTH);
  wand.quaternion.setFromUnitVectors(Z, DIR.normalize());
  placeLure(lure, cord, TIP, FEATHER, motion ? Math.sin(t * 7) * 0.3 : 0.2);
  lure.scale.set(1 / model.scale.x, 1 / model.scale.y, 1 / model.scale.z);
}

// The feather and its string: from the wand's tip to the feather, in the model's frame.
function placeLure(lure, cord, tip, feather, swing) {
  lure.position.copy(feather);
  lure.rotation.set(0, 0, swing);
  DIR.subVectors(feather, tip);
  const length = DIR.length();
  cord.position.copy(tip).addScaledVector(DIR, 0.5);
  cord.scale.y = Math.max(0.001, length);
  cord.quaternion.setFromUnitVectors(UP, DIR.divideScalar(length || 1));
}

// Lying in its stand.
export function restWand(model) {
  const { wand, lure, cord } = model.userData;
  wand.position.set(0, 0.035, -0.08);
  wand.rotation.set(-1.25, 0, 0);
  wand.scale.set(1, 1, 1);
  if (!lure) return;
  lure.scale.set(1, 1, 1);
  TIP.set(0, 0, WAND_LENGTH).applyQuaternion(wand.quaternion).add(wand.position);
  FEATHER.set(0, -0.2, WAND_LENGTH).applyQuaternion(wand.quaternion).add(wand.position);
  placeLure(lure, cord, TIP, FEATHER, 0);
}
