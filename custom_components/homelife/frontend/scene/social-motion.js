// Meals and tea for two, talk, stroking a pet and feelings of clay people (ACT-37..46), a pet at its
// bowl, and what people do about a device or a window beside them (ACT-47..52). Every pose is a function of the scene clock and the residents' phases, so the same
// inputs give the same picture. Partners share one clock: the sum of both phases is the same
// number seen from either side. Positions are in resident units (+z in front, y up from the feet).
import * as THREE from "../vendor/three.module.min.js";
import { leanToward, reachArm } from "./arm-ik.js";
import { pulse, ramp } from "./work-motion.js";

const goal = new THREE.Vector3(), point = new THREE.Vector3(), world = new THREE.Vector3();
const mod = (x, n) => ((x % n) + n) % n;
const mix = (x, y, u) => x + (y - x) * u;
// Residents doing the same thing drift apart by their own phase.
const own = (time, phase, cycle) => mod(time + phase * 1.913, cycle);

// ------------------------------------------------------------------ partners
export const settled = (info) => !info.walk && !info.arrivalPose && !info.arrivalTurning;

const STROKES = new Set(["stroke", "brush", "clip_leash"]);

// Who acts with whom right now. Both must have arrived, and both must name the other: a partner who
// is still walking, has left or was interrupted leaves the resident to the ordinary solo motion.
export function linkPartners(residents) {
  for (const [id, info] of residents) {
    const rig = info.group.userData.rig;
    if (!rig) continue;
    const mate = info.sharedPeer != null ? residents.get(info.sharedPeer) : null;
    const together = mate && mate.sharedPeer === id && mate.sharedId === info.sharedId && settled(info) && settled(mate)
      && (info.sharedStep === "meal" || info.sharedStep === "tea") && mate.sharedStep === info.sharedStep;
    rig.pairRole = together ? (id < info.sharedPeer ? 0 : 1) : null;
    rig.pairPhase = together ? (info.idlePhase ?? 0) + (mate.idlePhase ?? 0) : 0;
    const peer = info.socialPeer != null ? residents.get(info.socialPeer) : null;
    rig.peerAway = Boolean(peer?.walk);
    const other = info.petStep ? residents.get(info.petPartner) : null;
    // A pair with a brush or a leash (pet-care.js).
    rig.carePair = Boolean(other && other.petPartner === id && other.petStep && other.furnitureId === info.furnitureId
      && settled(info) && settled(other));
    rig.strokeStep = info.petStep;
    const pet = STROKES.has(info.petStep) ? other : null;
    rig.strokePet = pet && pet.petPartner === id && pet.petStep && pet.furnitureId === info.furnitureId
      && settled(info) && settled(pet) && pet.group.userData.rig?.petPose ? pet.group : null;
  }
}

// ------------------------------------------------------------------ ACT-37
// Eight seconds of eating (the second person starts two seconds later), then four of talk while both
// put the spoon down. The speaker changes every round.
const ROUND = 12;
const meal = { bite: null, time: 0, talk: 0, speaking: false };
export function mealTogether(rig, time) {
  const t = mod(time + rig.pairPhase, ROUND * 2);
  const u = t % ROUND, start = rig.pairRole ? 2 : 0;
  meal.bite = u >= start && u < start + 6 ? u - start : null;
  // The bites are counted on: with kimchi on the table one of the two takes some while the other has rice.
  meal.time = (meal.bite ?? 0) + 6 * ((t < ROUND ? 0 : 1) + rig.pairRole);
  meal.talk = pulse(u, 8, 8.5, 11.4, 12);
  meal.speaking = (t < ROUND ? 0 : 1) === rig.pairRole;
  return meal;
}

// After the meal pose has set the head: the speaker leans in and moves the free hand's spoon, the
// other one nods.
export function poseTableTalk(rig, { talk, speaking }, time) {
  rig.mealTalk = speaking ? talk * (0.6 + 0.4 * Math.sin(time * 4)) : 0;
  if (!talk) return;
  rig.spine.rotation.x += 0.07 * talk * (speaking ? 1 : 0.4);
  if (speaking) speak(rig, time, talk);
  rig.head.rotation.x += talk * (speaking ? 0.07 * Math.sin(time * 5) : listenNod(time));
  rig.head.rotation.z += talk * (speaking ? 0.05 * Math.sin(time * 2.4) : 0.08);
}

// ------------------------------------------------------------------ ACT-38
// Both raise the cup, then take turns: nobody sips while the other one does.
const TEA = 16, SIP = 3.3;
const SIPS = [[2.6, 9.2], [5.9, 12.5]];
const tea = { name: "hold", u: 0, reach: 0, toast: 0 };
export function teaTogether(rig, time) {
  const t = mod(time + rig.pairPhase, TEA);
  tea.name = "hold"; tea.u = tea.reach = 0;
  tea.toast = pulse(t, 0, 0.8, 1.7, 2.5);
  for (const start of SIPS[rig.pairRole]) {
    const s = t - start;
    if (s < 0 || s >= SIP) continue;
    if (s < 1.2) { tea.name = "reach"; tea.u = s / 1.2; tea.reach = ramp(s, 0, 1.2); }
    else if (s < 2.5) { tea.name = "sip"; tea.u = (s - 1.2) / 1.3; tea.reach = 1; }
    else { tea.name = "settle"; tea.u = (s - 2.5) / 0.8; tea.reach = 1 - ramp(s, 2.5, SIP); }
  }
  return tea;
}

// ------------------------------------------------------------------ hands and face
// Gestures in the air stop a little short of a straight arm, softly, so that the elbow never snaps.
const BENT = 0.082, SLACK = 0.01;
const shoulder = new THREE.Vector3();
export function reach(rig, hand, target) {
  rig.root.worldToLocal(rig.arms[hand].getWorldPosition(shoulder));
  world.copy(target).sub(shoulder);
  const far = world.length();
  if (far > BENT) world.multiplyScalar((BENT + SLACK * Math.tanh((far - BENT) / SLACK)) / far);
  reachArm(rig, hand, rig.root.localToWorld(world.add(shoulder)));
}
const side = (hand) => (hand ? 1 : -1);
// A free hand hanging beside the body, or lying on the lap of a sitter. It moves with a shifted hip.
function loose(rig, hand, sitting, out) {
  if (sitting) out.set(side(hand) * 0.05, 0.158, 0.074);
  else out.set(side(hand) * 0.094, 0.157, 0.026);
  out.x += rig.pelvis.position.x;
  return out;
}
// Bring one hand from its loose place to a point, by weight. The way there bows forward, past the
// shoulder: straight up beside the body the elbow would have to fold shut and snap open.
export const bow = (weight) => 0.015 * Math.sin(Math.PI * weight) ** 2;
function bring(rig, hand, sitting, x, y, z, weight) {
  loose(rig, hand, sitting, goal).lerp(point.set(x + rig.pelvis.position.x, y, z), weight);
  goal.z += bow(weight);
  reach(rig, hand, goal);
}
// A point on the head, in the resident's frame: it follows the bow and the turn.
export function onHead(rig, x, y, z) {
  rig.head.updateWorldMatrix(true, false);
  return rig.root.worldToLocal(rig.head.localToWorld(point.set(x, y, z)));
}
function bringToHead(rig, hand, sitting, x, y, z, weight) {
  onHead(rig, x, y, z);
  const { x: px, y: py, z: pz } = point;
  loose(rig, hand, sitting, goal).lerp(point.set(px, py, pz), weight);
  goal.z += bow(weight);
  reach(rig, hand, goal);
}

// How much of a face shows: less than 1 only while a short gesture eases in or out.
let share = 1;
export function eyelids(rig, open) {
  for (const eye of rig.eyes) eye.mesh.scale.y *= mix(1, open, share);
}

// Widen or open the drawn mouth about the lips. resetFace() puts it back every frame.
function mouth(rig, wide, open) {
  const lips = rig.smile;
  if (!lips) return;
  const [, y] = rig.head.userData.contacts.mouth;
  wide = mix(1, wide, share);
  open = mix(1, open, share);
  lips.userData.restY ??= lips.position.y;
  lips.scale.x = wide;
  lips.scale.y = open;
  lips.position.y = y - (y - lips.userData.restY) * open;
}
export function resetFace(rig) {
  const lips = rig.smile;
  if (lips?.userData?.restY !== undefined) {
    lips.scale.x = lips.scale.y = 1;
    lips.position.y = lips.userData.restY;
  }
}
function speak(rig, time, weight = 1) {
  const syllable = 0.5 + 0.5 * Math.sin(time * 11) * Math.sin(time * 3.1);
  mouth(rig, 1 - 0.25 * weight * syllable, 1 + 0.55 * weight * syllable);
}

// ------------------------------------------------------------------ ACT-39
// Two short nods every four seconds, the length of one spoken line.
export function listenNod(time) {
  const t = mod(time, 4);
  return 0.17 * (pulse(t, 0.7, 0.95, 1, 1.3) + pulse(t, 1.35, 1.6, 1.65, 1.95));
}

const TALKING = new Set(["", "rest", "sit", "window", "groom", "play"]);
export const canGesture = (rig, activity) => TALKING.has(activity) && !rig.prop && !rig.book && !rig.instrument && !rig.weights;

function talk(rig, speaking, time, sitting) {
  if (!speaking) {
    rig.spine.rotation.x += 0.07;
    rig.head.rotation.z += 0.07;
    for (let hand = 0; hand < 2; hand++) reach(rig, hand, loose(rig, hand, sitting, goal));
    return;
  }
  // One open hand leads, then the other, and now and then both explain together.
  const lead = 0.5 + 0.5 * Math.sin(time * Math.PI / 2);
  const beat = Math.sin(time * 5);
  rig.spine.rotation.x += 0.05 + 0.02 * beat;
  speak(rig, time);
  for (let hand = 0; hand < 2; hand++) {
    const lift = hand ? 0.35 + 0.65 * lead : 1 - 0.65 * lead;
    bring(rig, hand, sitting, side(hand) * (0.082 + 0.018 * beat * lift), 0.213 + 0.018 * beat, 0.086, lift);
  }
}

// ------------------------------------------------------------------ ACT-40
// The hand lands between the ears, follows the neck and the back, lifts off and starts over.
// Points on the animal's coat in its own frame, on the side of the person (+x); the palm stays a
// little above them. The tail is left alone.
const COAT = [[0.03, 0.322, 0.045], [0.03, 0.3, 0.016], [0.03, 0.222, -0.016], [0.03, 0.18, -0.055]];
const STROKE = 4.2;
export const strokeTime = (time) => mod(time, STROKE);
// How far along the back the hand is, and how high it is lifted for the way back.
const along = (t) => ramp(t, 0.5, 2.6) * (1 - ramp(t, 2.9, 4.1));
const lifted = (t) => pulse(t, 2.6, 3.1, 3.7, 4.2);

export function strokePoint(pet, u, lift, out) {
  const s = Math.min(COAT.length - 1.0001, u * (COAT.length - 1)), i = Math.floor(s);
  out.fromArray(COAT[i]).lerp(point.fromArray(COAT[i + 1]), s - i);
  out.y += 0.03 * lift;
  return pet.localToWorld(out);
}

function stroke(rig, pet, motion, time) {
  const t = strokeTime(time);
  let u = motion ? along(t) : 0.15, lift = motion ? lifted(t) : 0;
  if (rig.strokeStep === "brush") {
    // The brush works down the back, held clear of the coat.
    u = motion ? 0.25 + 0.75 * along(t) : 0.6;
    lift = 0.6 + 0.8 * lift;
  } else if (rig.strokeStep === "clip_leash") {
    // Both hands stay at the collar, feeling for the ring.
    u = 0.42 + (motion ? 0.04 * Math.sin(time * 3) : 0);
    lift = 0.2;
  }
  pet.updateWorldMatrix(true, true);
  // Step up to the middle of the back once; from there the shoulders turn after the hand.
  rig.root.worldToLocal(strokePoint(pet, 0.5, 0, goal));
  const distance = Math.hypot(goal.x, goal.z);
  const step = Math.max(0, Math.min(0.1, distance - 0.1)) / (distance || 1);
  rig.pelvis.position.x = goal.x * step;
  rig.pelvis.position.z = goal.z * step;
  rig.root.worldToLocal(strokePoint(pet, u, lift, goal));
  const yaw = Math.max(-0.8, Math.min(0.8, Math.atan2(goal.x - rig.pelvis.position.x, goal.z - rig.pelvis.position.z)));
  rig.spine.rotation.set(0.3, yaw * 0.3, 0);
  leanToward(rig, 1, strokePoint(pet, u, lift, goal), 0.62);
  rig.head.rotation.set(0.12, yaw * 0.6, 0.06 * Math.sin(time * 1.4) * (motion ? 1 : 0), "YXZ");
  // The free hand stays on the thigh.
  reach(rig, 0, goal.set(rig.pelvis.position.x - 0.06, 0.15, rig.pelvis.position.z + 0.07));
  reachArm(rig, 1, strokePoint(pet, u, lift, world));
}

// The animal presses its head into the hand while it is there and shuts its eyes along the back.
export function enjoyStroke(rig, motion, time) {
  const t = strokeTime(time);
  const near = motion ? 1 - along(t) : 0.85;
  const { head, body } = rig.petPose;
  head.rotation.set(-0.2 * near, motion ? 0.1 * Math.sin(time * 1.5) : 0, 0.1 + 0.12 * near);
  body.rotation.x = 0.05 * (1 - near);
  if (motion) eyelids(rig, 1 - 0.75 * pulse(t, 0.4, 0.9, 2.6, 3.2));
}

// ------------------------------------------------------------------ ACT-41
const BOWL = 6;
// 0 with the head up, 1 with the nose in the bowl.
const dip = (t) => 1 - pulse(t, 3.6, 4.1, 5.5, 6);

export function poseEating(rig, motion, time, phase, depth = 1) {
  const t = own(time, phase, BOWL);
  const down = (motion ? dip(t) : 1) * depth, bite = motion ? Math.sin(t * 7) * down : 0;
  const { head, body } = rig.petPose;
  head.position.set(0, mix(0.214, 0.125, down), mix(0.086, 0.118, down));
  head.rotation.set(mix(-0.1, 0.95, down) + 0.09 * bite, 0, 0.05 * Math.sin(t * 2.2) * (motion ? down : 0));
  body.rotation.x = 0.09 * down;
  const tongue = rig.tongue;
  if (!tongue) return;
  // Three laps around the muzzle: one side, the other side, straight up over the nose.
  const lick = motion ? pulse(t, 4, 4.15, 5.45, 5.6) : 0;
  tongue.visible = lick > 0.02;
  if (!tongue.visible) return;
  const lap = (t - 4) / 0.5, sweep = Math.sin((lap % 1) * Math.PI);
  const way = lap < 1 ? -1 : lap < 2 ? 1 : 0;
  const [x, y, z] = tongue.userData.rest;
  tongue.position.set(x + way * 0.012 * sweep, y - 0.003 + 0.009 * sweep, z + 0.003);
  tongue.rotation.set(-0.5 * sweep, 0, -way * 0.7 * sweep);
  tongue.scale.setScalar(lick * (0.55 + 0.45 * sweep));
}

// A tongue for a pet at its bowl. It belongs to the disposable resident tree.
export function addTongue(rig) {
  const at = rig.petPose?.head.userData.contacts?.mouth;
  if (!at || rig.tongue) return;
  const tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial({ color: "#ee8796", roughness: 0.6 }));
  tongue.geometry.scale(0.0095, 0.014, 0.005);
  tongue.userData.rest = at;
  tongue.visible = false;
  rig.petPose.head.add(tongue);
  rig.tongue = tongue;
}

// ------------------------------------------------------------------ ACT-42
function hot(rig, t, sitting) {
  const fan = pulse(t, 0, 0.5, 3.7, 4.2), wipe = pulse(t, 4.3, 4.9, 6.7, 7.3);
  const wave = Math.sin(t * 14);
  rig.spine.rotation.set(-0.05 * fan + 0.1 * wipe, 0, 0);
  rig.head.rotation.x += -0.12 * fan + 0.26 * wipe;
  rig.head.rotation.z += 0.07 * fan - 0.14 * wipe;
  eyelids(rig, 1 - 0.35 * fan - 0.55 * wipe);
  mouth(rig, 1 - 0.2 * fan, 1 + 0.35 * fan);
  if (t < 4.25) bringToHead(rig, 1, sitting, 0.078 + 0.014 * wave, -0.092, 0.1 - 0.012 * wave, fan);
  else {
    // Along the temple and down the cheek, twice.
    const down = 0.5 - 0.5 * Math.cos((t - 4.9) * Math.PI * 2 / 0.9);
    bringToHead(rig, 1, sitting, 0.092 - 0.012 * down, -0.028 - 0.04 * down, 0.066 + 0.018 * down, wipe);
  }
  reach(rig, 0, loose(rig, 0, sitting, goal));
}

// ------------------------------------------------------------------ ACT-43
const BLOWS = [6.5, 7.7], BLOW = 0.8;
function cold(rig, t, sitting, motion) {
  const hug = motion ? 1 - pulse(t, 3.4, 4, 8.5, 9) : 1;
  const rub = motion ? pulse(t, 3.5, 4, 5.8, 6.2) : 0, blow = motion ? pulse(t, 5.8, 6.3, 8.5, 9) : 0;
  const shiver = motion ? Math.sin(t * 38) * 0.012 * (hug + 0.4 * rub) : 0;
  rig.spine.rotation.set(0.14 + 0.05 * hug, 0, shiver);
  rig.head.rotation.x += 0.1 * hug + 0.14 * rub + 0.2 * blow;
  rig.head.rotation.z -= shiver;
  eyelids(rig, 1 - 0.35 * hug);
  const slide = Math.sin(t * 13) * 0.016 * rub;
  for (let hand = 0; hand < 2; hand++) {
    const s = side(hand);
    // Folded across the chest, one forearm above the other; palms together; cupped at the lips.
    goal.set(0, 0, 0)
      .addScaledVector(point.set(s * 0.004, hand ? 0.216 : 0.19, 0.082), hug)
      .addScaledVector(point.set(s * 0.017, 0.214 + s * slide, 0.09 + s * slide * 0.6), rub)
      .addScaledVector(point.set(s * 0.019, 0.25, 0.097), blow);
    reach(rig, hand, goal.multiplyScalar(1 / (hug + rub + blow)));
  }
  const from = t < BLOWS[1] ? BLOWS[0] : BLOWS[1];
  const out = motion ? pulse(t, from, from + 0.15, from + BLOW, from + BLOW + 0.2) : 0;
  mouth(rig, 1 - 0.4 * out, 1 + 0.25 * out);
  breathe(rig, motion ? (t - from) / (BLOW + 0.4) : -1);
}

// Small clouds that leave the lips, grow and thin out.
function breathe(rig, u) {
  const { breath } = rig;
  if (!breath) return;
  breath.visible = u >= 0 && u < 1;
  if (!breath.visible) return;
  const [x, y, z] = rig.head.userData.contacts.mouth;
  onHead(rig, x, y, z);
  goal.copy(point);
  for (let i = 0; i < breath.children.length; i++) {
    const cloud = breath.children[i], v = Math.max(0, Math.min(1, u * 1.5 - i * 0.18));
    cloud.position.set(goal.x + (i - 1) * 0.022 * v, goal.y + 0.012 + 0.045 * v, goal.z + 0.02 + 0.075 * v);
    cloud.scale.setScalar(0.5 + 1.1 * v);
    cloud.material.opacity = 0.6 * Math.sin(Math.PI * v);
  }
}
export function addBreath(rig) {
  if (!rig.spine || rig.breath) return;
  const breath = new THREE.Group();
  const geometry = new THREE.SphereGeometry(0.014, 10, 8);
  for (let i = 0; i < 3; i++) {
    breath.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0, depthWrite: false })));
  }
  breath.visible = false;
  rig.root.add(breath);
  rig.breath = breath;
}

// ------------------------------------------------------------------ ACT-44
function tired(rig, t, sitting, motion) {
  const rub = motion ? pulse(t, 1, 1.7, 3.5, 4.2) : 0, yawn = motion ? pulse(t, 5.2, 6.1, 7.4, 8.4) : 0;
  // The whole upper body hangs, and only the yawn straightens it for a moment.
  rig.spine.rotation.set(0.2 - 0.2 * yawn, 0, motion ? 0.025 * Math.sin(t * Math.PI / 5) : 0);
  rig.head.rotation.x += 0.2 + 0.16 * rub - 0.36 * yawn;
  rig.head.rotation.z += 0.06;
  eyelids(rig, motion ? 0.5 - 0.42 * Math.max(rub, yawn) : 0.5);
  mouth(rig, 1 - 0.3 * yawn, 1 + 1.1 * yawn);
  const knuckle = Math.sin(t * 9) * 0.007;
  if (t < 4.7) bringToHead(rig, 1, sitting, 0.04 + knuckle, -0.034, 0.098, rub);
  else bringToHead(rig, 1, sitting, 0.026, -0.09, 0.112, yawn);
  // The other arm hangs forward with the shoulder.
  loose(rig, 0, sitting, goal);
  if (!sitting) goal.set(-0.08, 0.142, 0.05);
  reach(rig, 0, goal);
}

// ------------------------------------------------------------------ ACT-45
const IDLE = 16;
// Standing on one leg more than the other: the hips slide over while both shoes stay put
// (foot-steps.js holds them).
function shiftWeight(rig, amount) {
  rig.pelvis.position.x = 0.013 * amount;
  rig.pelvis.rotation.z = -0.035 * amount;
  for (const hip of rig.legs) hip.rotation.z = 0.035 * amount;
  rig.spine.rotation.z = 0.05 * amount;
  rig.head.rotation.z -= 0.03 * amount;
}

function idle(rig, time, phase, personality) {
  const clock = time + phase * 1.913, t = mod(clock, IDLE), round = Math.floor(clock / IDLE);
  const wide = personality === "playful" ? 1.4 : personality === "calm" ? 0.75 : 1;
  const look = pulse(t, 0.3, 1.2, 1.9, 2.6) - 0.85 * pulse(t, 2.4, 3.3, 3.9, 4.8);
  rig.head.rotation.y += 0.42 * wide * look;
  rig.spine.rotation.y = 0.1 * wide * look;
  for (const eye of rig.eyes) eye.mesh.position.x = eye.x + 0.004 * look;
  shiftWeight(rig, (round % 2 ? -1 : 1) * pulse(t, 5.2, 6.2, 9.2, 10.2));
  // Every third round ends with a stretch.
  const stretch = mod(round, 3) === 2 ? pulse(t, 11, 12.2, 13.4, 14.6) : 0;
  if (!stretch) return;
  rig.spine.rotation.x = -0.1 * stretch;
  rig.head.rotation.x -= 0.2 * stretch;
  eyelids(rig, 1 - 0.8 * stretch);
  for (let hand = 0; hand < 2; hand++) {
    rig.arms[hand].rotation.x = -2.75 * stretch;
    rig.arms[hand].rotation.z += side(hand) * 0.3 * Math.sin(Math.PI * stretch) + side(hand) * 0.16 * stretch;
    rig.elbows[hand].rotation.x = -0.9 * Math.sin(Math.PI * stretch) - 0.12 * stretch;
  }
}

// ------------------------------------------------------------------ ACT-46
const WIN = 4, LOSE = 5;
// Claps in front of the chest, then both arms go up with small hops (a bounce on a chair).
function joy(rig, t, sitting) {
  const clap = pulse(t, 0, 0.3, 1.7, 2), cheer = pulse(t, 1.75, 2.3, 3.35, 3.95);
  const open = 0.5 + 0.5 * Math.cos(t * Math.PI * 2 * 3.2);
  const hop = Math.abs(Math.sin((t - 2.1) * Math.PI / 0.44)) * pulse(t, 2.1, 2.2, 3.2, 3.42);
  rig.pelvis.position.y += (sitting ? 0.008 : 0.026) * hop;
  rig.spine.rotation.set(0.06 * clap - 0.08 * cheer, 0, 0.05 * Math.sin(t * 6) * cheer);
  rig.head.rotation.x -= 0.1 * clap + 0.16 * cheer;
  rig.head.rotation.z += 0.08 * Math.sin(t * 5);
  mouth(rig, 1.2, 1.25);
  for (const eye of rig.eyes) {
    if (!eye.happy) continue;
    eye.happy.visible = cheer > 0.3;
    eye.mesh.visible = !eye.happy.visible;
  }
  for (let hand = 0; hand < 2; hand++) {
    loose(rig, hand, sitting, goal).lerp(point.set(side(hand) * (0.015 + 0.032 * open), 0.226, 0.07), clap);
    // Out to the side and up, past the wide head.
    reach(rig, hand, goal.lerp(point.set(side(hand) * 0.14, 0.29, 0.03), cheer));
  }
}

// The head sinks, one long breath goes in and out with the shoulders, then a slow shake.
function sigh(rig, t, sitting) {
  const breath = pulse(t, 0.4, 1.4, 1.6, 2.8), out = pulse(t, 1.5, 1.8, 2.5, 3), shake = pulse(t, 3, 3.3, 4.4, 4.8);
  rig.spine.rotation.set(0.28 - 0.16 * breath, 0, 0);
  rig.head.rotation.x += 0.36 - 0.16 * breath;
  rig.head.rotation.y += 0.2 * shake * Math.sin((t - 3) * 5);
  eyelids(rig, 0.62 - 0.4 * out);
  mouth(rig, 0.8 - 0.15 * out, 1 + 0.3 * out);
  for (let hand = 0; hand < 2; hand++) {
    loose(rig, hand, sitting, goal);
    if (!sitting) goal.set(side(hand) * 0.078, 0.14, 0.055);
    reach(rig, hand, goal);
  }
}

// ------------------------------------------------------------------ ACT-47
// Facing a fan or an air conditioner: chin up, arms a little open, then the hair is brushed back.
function breeze(rig, t, sitting) {
  const open = pulse(t, 0.2, 1.3, 4.6, 5.7), brush = pulse(t, 5.9, 6.7, 8.7, 9.5);
  const sway = Math.sin(t * Math.PI * 2 / 5);
  rig.spine.rotation.set(-0.09 * open, 0, 0.03 * sway);
  rig.head.rotation.x += -0.22 * open + 0.06 * brush;
  rig.head.rotation.z += 0.05 * sway - 0.1 * brush;
  eyelids(rig, 1 - 0.7 * open - 0.25 * brush);
  mouth(rig, 1 + 0.2 * open, 1);
  bring(rig, 0, sitting, -0.124, 0.18 + 0.006 * sway, 0.034, open);
  if (t < 5.8) bring(rig, 1, sitting, 0.124, 0.18 - 0.006 * sway, 0.034, open);
  else {
    const back = 0.5 - 0.5 * Math.cos((t - 6.7) * Math.PI * 2);
    bringToHead(rig, 1, sitting, 0.092, -0.034 - 0.014 * back, 0.074 - 0.02 * back, brush);
  }
}

// ------------------------------------------------------------------ ACT-48
// Ten beats to a round: the hips and the hands swing along, then a few claps on the beat.
const BEAT = 0.8;
function groove(rig, t, sitting) {
  const swing = Math.sin(t * Math.PI / BEAT), beat = Math.cos(t * Math.PI * 2 / BEAT);
  const clap = pulse(t, 4.4, 5, 7, 7.6);
  if (!sitting) shiftWeight(rig, 0.9 * swing);
  rig.spine.rotation.x = 0.04 + 0.02 * beat;
  rig.spine.rotation.y = 0.12 * swing * (1 - clap);
  rig.head.rotation.x += 0.09 * beat;
  rig.head.rotation.z += 0.09 * swing;
  mouth(rig, 1.2, 1.15);
  const open = 0.5 - 0.5 * beat;
  for (let hand = 0; hand < 2; hand++) {
    const s = side(hand), x = rig.pelvis.position.x;
    goal.set(s * 0.078 + x, 0.196 + 0.022 * s * swing, 0.078)
      .lerp(point.set(s * (0.015 + 0.032 * open) + x, 0.222, 0.074), clap);
    reach(rig, hand, goal);
  }
}

// ------------------------------------------------------------------ ACT-49
// The eyes stay on the robot vacuum's body while it drives; without one in the scene they sweep the
// floor. Straight behind the resident the look fades out, so it never snaps from side to side.
const watched = { yaw: 0, pitch: 0 };
export function watchVacuum(rig, furniture, t) {
  const body = furniture?.userData.contacts?.top?.node;
  watched.yaw = 0.6 * Math.sin(t * Math.PI / 4);
  watched.pitch = 0.26;
  if (body) {
    body.updateWorldMatrix(true, false);
    rig.root.updateWorldMatrix(true, false);
    rig.root.worldToLocal(body.getWorldPosition(goal));
    const angle = Math.atan2(goal.x, goal.z);
    watched.yaw = Math.max(-1.2, Math.min(1.2, angle)) * (1 - ramp(Math.abs(angle), 1.7, 2.9));
    watched.pitch = Math.max(0.12, Math.min(0.42, Math.atan2(0.2, Math.hypot(goal.x, goal.z))));
  }
  return watched;
}
function follow(rig, t, sitting, furniture) {
  const { yaw, pitch } = watchVacuum(rig, furniture, t);
  const think = pulse(t, 4.2, 5, 6.8, 7.6);
  rig.spine.rotation.set(0.08 + 0.04 * think, 0.35 * yaw, 0);
  rig.head.rotation.x += pitch;
  rig.head.rotation.y = 0.65 * yaw;
  rig.head.rotation.z += 0.08 * think;
  bringToHead(rig, 1, sitting, 0.026, -0.09, 0.112, think);
  reach(rig, 0, loose(rig, 0, sitting, goal));
}

// ------------------------------------------------------------------ ACT-50
// Two deep breaths of fresh air: the arms open and the chest rises, then everything sinks again.
function inhale(rig, t, sitting) {
  const air = pulse(t, 0.4, 2, 2.6, 4.2) + pulse(t, 4.9, 6.5, 7.1, 8.7);
  const out = pulse(t, 2.7, 3.1, 3.7, 4.2) + pulse(t, 7.2, 7.6, 8.2, 8.7);
  rig.spine.rotation.set(0.05 - 0.15 * air, 0, 0);
  rig.head.rotation.x += 0.04 - 0.22 * air;
  eyelids(rig, 1 - 0.85 * air);
  mouth(rig, 1 - 0.3 * out, 1 + 0.3 * out);
  for (let hand = 0; hand < 2; hand++) bring(rig, hand, sitting, side(hand) * 0.13, 0.205, 0.036, air);
}

// ------------------------------------------------------------------ ACT-51
// Looking out: the gaze wanders along the view, the weight changes over, and a hand shades the eyes.
function gaze(rig, t, sitting) {
  const look = pulse(t, 0.3, 1.5, 2.6, 3.6) - pulse(t, 3.4, 4.6, 5.8, 6.8), shade = pulse(t, 8, 8.9, 11.6, 12.6);
  if (!sitting) shiftWeight(rig, pulse(t, 1, 2.2, 6, 7.2));
  rig.spine.rotation.x = 0.03 + 0.09 * shade;
  rig.spine.rotation.y = 0.1 * look;
  rig.head.rotation.x -= 0.06;
  rig.head.rotation.y += 0.38 * look + 0.2 * shade * Math.sin((t - 8) * 1.6);
  eyelids(rig, 1 - 0.3 * shade);
  bringToHead(rig, 1, sitting, 0.084, -0.028, 0.08, shade);
  reach(rig, 0, loose(rig, 0, sitting, goal));
}

// ------------------------------------------------------------------ ACT-52
// Palms held out to the heater, then rubbed together and held out again.
function warm(rig, t) {
  const rub = pulse(t, 3.6, 4.3, 6.4, 7.1);
  const slide = Math.sin(t * 12) * 0.015 * rub, drift = Math.sin(t * Math.PI / 2) * (1 - rub);
  rig.spine.rotation.set(0.17 - 0.05 * rub, 0, 0.02 * drift);
  rig.head.rotation.x += 0.16 + 0.08 * rub;
  rig.head.rotation.z += 0.05 * drift;
  eyelids(rig, 0.75);
  mouth(rig, 1.15, 1);
  for (let hand = 0; hand < 2; hand++) {
    const s = side(hand);
    goal.set(s * 0.042, 0.202 + s * 0.008 * drift, 0.1)
      .lerp(point.set(s * 0.017, 0.21 + s * slide, 0.092 + s * slide * 0.6), rub);
    reach(rig, hand, goal);
  }
}

// ------------------------------------------------------------------ entry points
export const FEELINGS = { hot_rest: "hot", cold_rest: "cold", tired_rest: "tired", shared_win: "win", shared_lose: "lose", rest: "idle", "": "idle",
  airflow: "breeze", music: "groove", vacuum: "follow", fresh_air: "inhale", window: "gaze", warm_hands: "warm" };
// What people do about something beside them: the act, its cycle and the moment reduced motion holds.
// Warm hands have their still pose in the pose table.
const REACTIONS = { breeze: [breeze, 10, 3], groove: [groove, 8, 0.4], follow: [follow, 8, 0], inhale: [inhale, 9, 2.3], gaze: [gaze, 14, 10], warm: [warm, 8, null] };

// The pose this resident acts out itself now, or null. `quiet` (a greeting) and reactions keep the
// hands free for the answer.
export function socialPose(rig, activity, { active, quiet, arriving, reaction, sitting }) {
  if (!active || quiet || arriving || reaction || rig.parcelPose || rig.watchingBird || rig.waking) return null;
  if (rig.strokePet) return "stroke";
  if (rig.talking) return !rig.peerAway && canGesture(rig, activity) ? "talk" : null;
  const kind = FEELINGS[activity ?? ""] ?? null;
  if (!kind || rig.prop || rig.book || rig.instrument || rig.weights) return null;
  return kind === "idle" && sitting ? null : kind;
}

export function poseSocial(rig, kind, { motion, time, phase, sitting, speaking, personality, furniture = null }) {
  const reaction = REACTIONS[kind];
  if (reaction) {
    const [act, cycle, still] = reaction;
    if (!motion && still === null) return;
    rig.head.rotation.x = rig.head.rotation.z = 0;
    act(rig, motion ? own(time, phase, cycle) : still, sitting, furniture);
    return;
  }
  // Feelings bring their own head; talk and idle add to where it already looks.
  if (kind !== "talk" && kind !== "idle" && (motion || kind === "cold" || kind === "tired")) rig.head.rotation.x = rig.head.rotation.z = 0;
  if (kind === "stroke") stroke(rig, rig.strokePet, motion, time);
  else if (kind === "cold") cold(rig, own(time, phase, 9), sitting, motion);
  else if (kind === "tired") tired(rig, own(time, phase, 10), sitting, motion);
  else if (!motion) return;
  else if (kind === "talk") talk(rig, speaking, time, sitting);
  else if (kind === "hot") hot(rig, own(time, phase, 7.6), sitting);
  else if (kind === "win") joy(rig, own(time, phase, WIN), sitting);
  else if (kind === "lose") sigh(rig, own(time, phase, LOSE), sitting);
  else if (kind === "idle") idle(rig, time, phase, personality);
}

// Short versions for the gesture layer: they ease in from the pose that is already there and back.
const EXCERPTS = { fan: [hot, 0.5], rub: [cold, 3.7], yawn: [tired, 5.6], sigh: [sigh, 0.5], proud: [joy, 0.2] };
const saved = new Float32Array(20);
function joints(rig, visit) {
  let i = 0;
  const { spine, head, pelvis } = rig;
  for (const axis of "xyz") visit(spine.rotation, axis, i++);
  for (const axis of "xyz") visit(head.rotation, axis, i++);
  for (let hand = 0; hand < 2; hand++) {
    visit(rig.arms[hand].rotation, "x", i++);
    visit(rig.arms[hand].rotation, "z", i++);
    visit(rig.elbows[hand].rotation, "x", i++);
  }
  visit(pelvis.position, "y", i++);
}
const save = (node, axis, i) => { saved[i] = node[axis]; };
const ease = (node, axis, i) => { node[axis] = mix(saved[i], node[axis], share); };

export function poseExcerpt(rig, kind, age, length, sitting) {
  const [act, start] = EXCERPTS[kind];
  share = pulse(age, 0, 0.35, length - 0.4, length);
  joints(rig, save);
  rig.spine.rotation.set(0, 0, 0);
  // Two seconds of the full scene, a little faster for joy so that the hop fits in.
  act(rig, start + age * (kind === "proud" ? 1.5 : 1), sitting, true);
  joints(rig, ease);
  share = 1;
}
