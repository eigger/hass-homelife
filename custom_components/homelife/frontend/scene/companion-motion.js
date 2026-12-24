// Feelings, device reactions and rest of the residents that are not people: pets (ACT-70, 71), the
// robot (ACT-72) and Mori (ACT-73). Like social-motion.js every pose is a function of the scene clock
// and the resident's phase. It runs on top of the ordinary pose, which stays as it was for walking,
// greetings, held props and every other activity. Positions are in resident units (+z in front).
import * as THREE from "../vendor/three.module.min.js";
import { FEELINGS, eyelids, poseEating, watchVacuum } from "./social-motion.js";
import { pulse, ramp } from "./work-motion.js";

const mod = (x, n) => ((x % n) + n) % n;
const mix = (x, y, u) => x + (y - x) * u;
const side = (index) => (index % 2 ? 1 : -1);
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ pets
// Lying on the belly by weight `u`, from standing (sit = 0) or sitting up (sit = 1): front paws out
// in front, hind legs folded beside the body.
function lie(rig, u, sit = 0, splay = 0.12) {
  const { body, tailPivot } = rig.petPose;
  for (const [index, leg] of rig.legs.entries()) {
    const front = index < 2;
    leg.rotation.x = mix(front ? 0 : -0.9 * sit, front ? -1.35 : -1.25, u);
    leg.rotation.z = side(index) * (front ? 0.08 : splay) * u;
    leg.position.y = mix(0.068, 0.041, u);
  }
  body.position.y = mix(-0.035 * sit, -0.034, u);
  body.rotation.set(-0.28 * sit * (1 - u), 0, 0);
  tailPivot.rotation.x = -1.05 * u;
}

function ears(rig, back) {
  for (const ear of rig.petPose.ears ?? []) ear.rotation.x = -back;
}

function tongue(rig, out, beat) {
  if (!rig.tongue || out < 0.02) return;
  const [x, y, z] = rig.tongue.userData.rest;
  rig.tongue.visible = true;
  rig.tongue.position.set(x, y - 0.006 - 0.003 * beat, z + 0.005);
  rig.tongue.rotation.set(0.35, 0, 0);
  rig.tongue.scale.setScalar(out * (1.15 + 0.12 * beat));
}

function panting(rig, t) {
  const pant = pulse(t, 0.1, 0.5, 4.3, 4.7), rest = pulse(t, 4.6, 5.3, 6.8, 7.6);
  const beat = Math.sin(t * 19) * pant;
  const { body, head } = rig.petPose;
  lie(rig, 1, 0, 0.42);
  body.position.y += 0.002 * beat;
  head.position.set(0, 0.182 + 0.003 * beat - 0.05 * rest, 0.085 + 0.02 * rest);
  head.rotation.set(-0.12 + 0.05 * beat + 0.3 * rest, 0, 0.07 * Math.sin(t * TAU / 8) + 0.1 * rest);
  ears(rig, 0.25);
  tongue(rig, pant, beat);
  eyelids(rig, 1 - 0.4 * pant - 0.85 * rest);
  rig.tailSway = [1.6, 0.12];
}

function huddled(rig, t, motion) {
  const up = motion ? pulse(t, 4.6, 5.4, 6.8, 7.6) : 0;
  const shiver = motion ? Math.sin(t * 38) * (0.022 - 0.012 * up) : 0;
  const { body, head, tailPivot, tuckedTail } = rig.petPose;
  for (const [index, leg] of rig.legs.entries()) {
    leg.rotation.x = index < 2 ? 1.35 : -1.25;
    leg.position.y = 0.041;
  }
  // All paws under the body and the tail around them; the head is drawn in between the shoulders.
  body.position.y = -0.03;
  body.rotation.set(0, 0, shiver);
  tailPivot.visible = false;
  tuckedTail.visible = true;
  head.position.set(0, 0.148 + 0.03 * up, 0.052 + 0.01 * up);
  head.rotation.set(0.3 - 0.3 * up, 0.35 * up * Math.sin((t - 4.6) * 2), -1.4 * shiver);
  ears(rig, 0.5 - 0.3 * up);
  eyelids(rig, 0.45 + 0.4 * up);
}

function drowsy(rig, t) {
  // Sits up for a big yawn, then sinks down with the chin on the paws.
  const up = 1 - pulse(t, 3.4, 4.8, 14.4, 15.8), down = 1 - up;
  const yawn = pulse(t, 0.8, 1.6, 2.3, 3.1);
  const heavy = pulse(t, 5, 7.5, 13.6, 14.6);
  const { head } = rig.petPose;
  lie(rig, down, 1);
  head.position.set(0, mix(0.222, 0.124, down), mix(0.072, 0.118, down));
  head.rotation.set(mix(0.16, 0.1, down) - 0.62 * yawn, 0.12 * down, 0.06 * up + 0.1 * down);
  ears(rig, 0.15 + 0.4 * yawn);
  if (rig.maw) {
    rig.maw.visible = yawn > 0.02;
    rig.maw.scale.setScalar(Math.max(0.02, yawn));
  }
  tongue(rig, 0.75 * yawn, 0);
  eyelids(rig, Math.max(0.1, 0.6 - 0.5 * yawn - 0.48 * heavy));
  rig.tailSway = [1.6, 0.05];
}

// Turn on the spot, then lift the forepaws while facing the door.
function welcome(rig, t) {
  const up = pulse(t, 1.25, 1.6, 2.6, 3.1);
  rig.welcomeTurn = TAU * ramp(t, 0, 1.2);
  const { body, head } = rig.petPose;
  body.rotation.set(-0.32 * up, 0, 0);
  body.position.y = 0.025 * up;
  head.position.set(0, 0.214 + 0.045 * up, 0.084 - 0.04 * up);
  head.rotation.set(-0.18 * up, 0, 0.16 * up);
  for (const [i, leg] of rig.legs.entries()) {
    leg.rotation.x = i < 2 ? -1.18 * up : 0;
    if (i < 2) leg.position.y = 0.068 + 0.05 * up;
  }
  rig.tailSway = [13, 0.65];
}

// After the robot vacuum: a gallop, both front paws against both hind ones.
function gallop(rig, gait, strength) {
  const { body, head } = rig.petPose;
  for (const [index, leg] of rig.legs.entries()) {
    const beat = gait + (index % 2 ? 0.45 : 0), way = index < 2 ? -1 : 1;
    leg.rotation.x = way * Math.sin(beat) * 0.78 * strength;
    leg.position.y = 0.068 + Math.max(0, way * -Math.cos(beat)) * 0.012 * strength;
  }
  body.position.y = 0.006 * strength * (0.5 + 0.5 * Math.cos(gait * 2));
  body.rotation.set(-0.02 + 0.1 * strength * Math.cos(gait), 0, 0);
  head.position.set(0, 0.211, 0.09);
  head.rotation.set(0.1 - 0.07 * strength * Math.cos(gait), 0, 0);
  ears(rig, 0.45 * strength);
  rig.tailSway = [9, 0.5];
}

// Beside the robot vacuum: watch it with a tilted head, tail wagging, and now and then bow to play.
function eager(rig, t) {
  const bow = pulse(t, 4.4, 4.9, 6.2, 6.8);
  const { body, head } = rig.petPose;
  for (const [index, leg] of rig.legs.entries()) {
    const front = index < 2;
    leg.rotation.x = front ? -1.1 * bow : 0.12 * bow;
    if (front) leg.position.y = 0.068 - 0.018 * bow;
  }
  body.position.y = -0.012 * bow;
  body.rotation.set(0.32 * bow, 0, 0.03 * Math.sin(t * 9) * bow);
  head.position.set(0, 0.214 - 0.04 * bow, 0.084 + 0.022 * bow);
  head.rotation.set(0.24 - 0.12 * bow, 0, 0.24 * (pulse(t, 0.4, 0.8, 1.8, 2.2) - pulse(t, 2.4, 2.8, 3.7, 4.1)));
  rig.tailSway = [10, 0.6];
}

// Away from it: low steps with the head down and the tail dropped.
function sneak(rig, gait, strength, motion) {
  const { body, head, tailPivot } = rig.petPose;
  for (const [index, leg] of rig.legs.entries()) {
    const way = index === 0 || index === 3 ? 1 : -1;
    leg.rotation.x = motion ? Math.sin(gait) * 0.58 * strength * way : 0;
    leg.position.y = 0.06 + (motion ? Math.max(0, -Math.cos(gait) * way) * 0.008 * strength : 0);
  }
  body.position.y = -0.026;
  body.rotation.set(0.05, 0, motion ? Math.sin(gait) * 0.05 * strength : 0);
  head.position.set(0, 0.166, 0.092);
  head.rotation.set(0.12, 0, 0);
  ears(rig, 0.8);
  tailPivot.rotation.x = -1.1;
  rig.tailSway = [3, 0.05];
}

// At a safe distance: crouched, eyes on the robot, shrinking back with a shiver.
function wary(rig, t, motion) {
  const flinch = motion ? pulse(t, 4.6, 4.8, 5.6, 6.4) : 0;
  const { body, head, tailPivot } = rig.petPose;
  for (const [index, leg] of rig.legs.entries()) leg.rotation.x = index < 2 ? 0.45 : -0.4;
  body.position.y = -0.03 - 0.004 * flinch;
  body.rotation.set(0, motion ? Math.sin(t * 30) * 0.05 * flinch : 0, 0);
  head.position.set(0, 0.176 - 0.012 * flinch, 0.066 - 0.016 * flinch);
  head.rotation.set(0.12 + 0.14 * flinch, motion ? 0.2 * Math.sin(t * TAU / 4) * (1 - flinch) : 0, 0);
  ears(rig, 0.7 + 0.15 * flinch);
  for (const eye of rig.eyes) eye.mesh.scale.y *= 1 + 0.12 * flinch;
  tailPivot.rotation.x = -0.95;
  rig.tailSway = [3, 0.07];
}

// ------------------------------------------------------------------ pet supplies (O-10)
// Lying down with the chew between the front paws, grinding it on one side and then the other.
function gnaw(rig, t, motion) {
  const { body, head } = rig.petPose;
  const way = motion ? Math.sin(t * TAU / 6) : 0.8, bite = motion ? Math.sin(t * TAU * 1.5) : 0;
  lie(rig, 1, 0, 0.3);
  head.position.set(0, 0.136 + 0.004 * bite, 0.118);
  head.rotation.set(0.3 + 0.07 * bite, 0.12 * way, 0.3 * way);
  body.rotation.z = 0.03 * way;
  ears(rig, 0.1 + 0.06 * bite);
  eyelids(rig, 0.65);
  rig.tailSway = [5, 0.35];
}

// Sitting up, it flicks the chew into the air and catches it.
const TOSS = 3.4;
export function tossAt(time, phase) {
  // How far the chew has flown, 0 to 1. Reduced motion shows it at the top of its flight.
  if (time === null) return 0.5;
  return Math.max(0, Math.min(1, (mod(time + phase * 1.913, TOSS) - 0.9) / 0.9));
}
function toss(rig, t) {
  const { head } = rig.petPose;
  const dip = pulse(t, 0.35, 0.7, 0.75, 0.95), up = pulse(t, 0.75, 1, 1.75, 2.2), catching = pulse(t, 1.7, 1.8, 1.9, 2.1);
  lie(rig, 0, 1);
  for (const index of [0, 1]) rig.legs[index].rotation.x = -0.35 * up;
  head.position.set(0, 0.222 - 0.02 * dip, 0.074);
  head.rotation.set(0.3 * dip - 0.55 * up + 0.2 * catching, 0, 0.08 * up);
  ears(rig, 0.35 * up);
  rig.tailSway = [9, 0.55];
}

// Digging in the sand with both front paws in turn, nose close to it.
function dig(rig, t, motion) {
  const { body, head } = rig.petPose;
  const work = motion ? pulse(t, 0, 0.5, 2.9, 3.4) : 1;
  for (const index of [0, 1]) rig.legs[index].rotation.x = -0.45 * work + (motion ? 0.55 : 0.4) * work * (motion ? Math.sin(t * 11) : 1) * side(index);
  for (const index of [2, 3]) rig.legs[index].rotation.x = 0.16;
  body.position.y = -0.012;
  body.rotation.set(0.2 * work, 0, motion ? 0.04 * Math.sin(t * 11) * work : 0);
  head.position.set(0, 0.214 - 0.036 * work, 0.084 + 0.016 * work);
  head.rotation.set(0.5 * work - 0.1 * (1 - work), 0, 0);
  ears(rig, 0.15);
  rig.tailSway = [2.5, 0.12];
}

// Covering it up: one slow paw rakes the sand over while the head is turned to look.
function cover(rig, t, motion) {
  const { body, head } = rig.petPose;
  const rake = motion ? Math.sin(t * TAU / 1.25) : 0.4, sniff = motion ? pulse(t, 3.7, 4, 4.6, 5) : 0;
  rig.legs[1].rotation.x = -0.75 + 0.45 * rake * (1 - sniff);
  rig.legs[0].rotation.x = 0.1;
  body.position.y = -0.014;
  body.rotation.set(0.06, 0.12, -0.07);
  head.position.set(0.012, 0.196 - 0.03 * sniff, 0.088 + 0.014 * sniff);
  head.rotation.set(0.36 + 0.3 * sniff, -0.4 * (1 - sniff), 0.16);
  eyelids(rig, 0.8);
  rig.tailSway = [2, 0.2];
}

// Before a meal: sits, looks up at the feeder with a tilted head, treads and licks its lips.
function awaitMeal(rig, t, motion) {
  const tilt = motion ? pulse(t, 0.6, 1, 2.2, 2.6) - pulse(t, 3, 3.4, 4.6, 5) : 0.8, lick = motion ? pulse(t, 5, 5.2, 5.6, 5.8) : 0;
  lie(rig, 0, 1);
  for (const index of [0, 1]) rig.legs[index].rotation.x = motion ? -0.3 * Math.max(0, side(index) * Math.sin(t * TAU)) : 0;
  rig.petPose.head.position.set(0, 0.226, 0.07);
  rig.petPose.head.rotation.set(-0.3, 0, 0.26 * tilt);
  tongue(rig, 0.7 * lick, 0);
  rig.tailSway = [8, 0.5];
}

// The feeder just poured: sits at the bowl, treads with one front paw after the other, then
// dips to look into it (ACT-94).
function gather(rig, t, motion) {
  const look = motion ? pulse(t, 2.6, 3, 3.6, 4) : 0;
  lie(rig, 0, 1);
  // Sitting up tips the neck back (MOT-10): the whole body leans in so the head still reaches the bowl.
  rig.petPose.body.position.z = 0.025;
  for (const index of [0, 1]) rig.legs[index].rotation.x = -0.6 * (motion ? Math.max(0, side(index) * Math.sin(t * TAU)) * (1 - look) : index);
  rig.petPose.head.position.set(0, 0.226 - 0.028 * look, 0.07 + 0.016 * look);
  rig.petPose.head.rotation.set(-0.24 + 0.66 * look, 0, motion ? 0.1 * Math.sin(t * TAU / 2) * (1 - look) : 0.18);
  ears(rig, -0.1);
  rig.tailSway = [9, 0.55];
}

// Looking into a box that was just used or cleaned: sniffs along the edge, then touches it once
// with a paw and draws back to see what happens (ACT-95).
function inspect(rig, t, motion) {
  const { body, head } = rig.petPose;
  const sniff = motion ? pulse(t, 0.2, 0.7, 2.6, 3.1) : 1;
  const tap = motion ? pulse(t, 3.3, 3.7, 3.9, 4.3) : 0, back = motion ? pulse(t, 4.3, 4.7, 5.4, 5.9) : 0;
  body.rotation.set(0.14 * sniff - 0.08 * back, 0, 0);
  body.position.y = -0.008 * sniff;
  head.position.set(0, 0.214 - 0.03 * sniff, 0.086 + 0.02 * sniff + (motion ? 0.004 * Math.sin(t * 17) * sniff : 0));
  head.rotation.set(0.44 * sniff - 0.1 * back + (motion ? 0.07 * Math.sin(t * 17) * sniff : 0), motion ? 0.34 * Math.sin(t * TAU / 2.4) * sniff : 0, 0.2 * back);
  rig.legs[1].rotation.x = -0.95 * tap;
  ears(rig, 0.25 * back - 0.1);
  rig.tailSway = [3, 0.2];
}

// Being brushed: leans into the strokes with the chin up and the eyes nearly shut.
function brushed(rig, t, motion) {
  const lean = motion ? Math.sin(t * TAU / 4.2) : 0.7;
  const { body, head } = rig.petPose;
  body.rotation.set(-0.04, 0, 0.05 + 0.05 * lean);
  body.position.y = -0.006;
  head.position.set(0, 0.226, 0.068);
  head.rotation.set(-0.3 - 0.06 * lean, 0, 0.14 + 0.12 * lean);
  ears(rig, 0.35);
  eyelids(rig, 0.22);
  rig.tailSway = [2.2, 0.3];
}

// The leash is out: hops on the hind legs, tail going as fast as it can.
function walkies(rig, t, motion) {
  const hop = motion ? Math.max(0, Math.sin(t * TAU / 0.8)) : 0.7;
  const { body, head } = rig.petPose;
  for (const [index, leg] of rig.legs.entries()) {
    leg.rotation.x = index < 2 ? -0.85 * hop : 0.25 * hop;
    leg.position.y = 0.068 + (index < 2 ? 0.024 * hop : 0);
  }
  body.position.y = 0.012 * hop;
  body.rotation.set(-0.3 * hop, 0, 0);
  head.position.set(0, 0.22 + 0.02 * hop, 0.07);
  head.rotation.set(-0.3 - 0.15 * hop, 0, 0.12 * Math.sin(t * TAU * 0.75) * (motion ? 1 : 0));
  tongue(rig, 0.8, motion ? Math.sin(t * 15) : 0);
  rig.tailSway = [15, 0.7];
}

// Holding still for the clip: sits tall and looks ahead, only the tail cannot wait.
function holdStill(rig, t, motion) {
  const peek = motion ? pulse(t, 2.4, 2.8, 3.6, 4) : 0;
  lie(rig, 0, 1);
  rig.petPose.head.position.set(0, 0.228, 0.07);
  rig.petPose.head.rotation.set(-0.12, -0.35 * peek, 0);
  rig.tailSway = [11, 0.4];
}

// Wag a tail at `rate` (radians per second) and `amount`. A new rate carries on from where the tail
// is and the amount eases over, so a pet that stops running does not snap its tail to another side.
export function wagTail(tail, time, dt, rate, amount) {
  if (tail.rate !== undefined && tail.rate !== rate) tail.phase += time * (tail.rate - rate);
  tail.rate = rate;
  tail.amount = tail.amount === undefined ? amount : tail.amount + (amount - tail.amount) * (1 - Math.exp(-8 * dt));
  tail.pivot.rotation.z = Math.sin(time * rate + tail.phase) * tail.amount;
}

// The dark inside of a yawning mouth. It belongs to the disposable resident tree, like the tongue.
export function addYawn(rig) {
  const at = rig.petPose?.head.userData.contacts?.mouth;
  if (!at || rig.maw) return;
  const maw = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial({ color: "#6d2f38", roughness: 0.8 }));
  maw.geometry.scale(0.014, 0.018, 0.006);
  maw.position.set(at[0], at[1] - 0.007, at[2]);
  maw.visible = false;
  rig.petPose.head.add(maw);
  rig.maw = maw;
}

// ------------------------------------------------------------------ robot
const GREEN = new THREE.Color("#8ff2be"), AMBER = new THREE.Color("#ffa23a"), ICE = new THREE.Color("#7cc4ff"),
  RED = new THREE.Color("#ff6a5e"), CYAN = new THREE.Color("#4fe6ff"), PINK = new THREE.Color("#ff8fd0"), DARK = new THREE.Color("#2b3a40");

// The chest light and the antenna: one color, from dark (0) to full (1).
function light(rig, color, level) {
  for (const lamp of rig.lamps) lamp.material.color.copy(DARK).lerp(color, Math.max(0, Math.min(1, level)));
  rig.lamps[1].scale.setScalar(0.85 + 0.35 * level);
}
// Shoulder pitch (negative lifts the arm forward) and how far the arm points away from the body.
const SPLAY = 0.34;
function arm(rig, index, pitch, out = SPLAY) {
  rig.arms[index].rotation.x = pitch;
  rig.arms[index].rotation.z = side(index) * out;
}

const robot = {
  hot(rig, t) {
    // Fans itself, then shakes the heat off with both arms held away from the body.
    const fan = pulse(t, 0.1, 0.8, 3.6, 4.3), vent = pulse(t, 4.3, 5, 6.7, 7.4);
    rig.head.rotation.set(-0.16 * fan + 0.12 * vent, 0.3 * vent * Math.sin((t - 4.3) * 7), 0.12 * fan);
    arm(rig, 0, -0.2 * vent, SPLAY + 0.75 * vent);
    arm(rig, 1, -2.1 * fan + 0.24 * fan * Math.sin(t * 13) - 0.2 * vent, SPLAY + 0.12 * fan + 0.75 * vent);
    light(rig, AMBER, 0.55 + 0.45 * Math.sin(t * TAU / 0.95));
    eyelids(rig, 1 - 0.4 * fan);
  },
  cold(rig, t, { motion }) {
    const rub = pulse(t, 3.4, 4.1, 6.2, 6.9), shiver = motion ? Math.sin(t * 38) * 0.014 : 0;
    rig.root.rotation.z = shiver;
    rig.head.rotation.set(0.2 + 0.08 * rub, 0, -1.5 * shiver);
    for (const index of [0, 1]) arm(rig, index, -1.2 + side(index) * 0.22 * rub * Math.sin(t * 13), -0.5);
    light(rig, ICE, 0.35 + 0.3 * Math.sin(t * TAU / 1.5));
    eyelids(rig, 0.6);
  },
  tired(rig, t) {
    // The charge runs low: head and light sink, then it catches itself.
    const sink = ramp(t, 0.4, 5.6) - ramp(t, 6, 6.5), wake = pulse(t, 6, 6.5, 7.4, 9);
    rig.head.rotation.set(0.16 + 0.4 * sink - 0.3 * wake, 0.2 * wake * Math.sin((t - 6) * 4), 0.1 * sink);
    for (const index of [0, 1]) arm(rig, index, -0.1 - 0.15 * sink, 0.18);
    light(rig, AMBER, 0.5 - 0.4 * sink + 0.3 * wake);
    eyelids(rig, 0.6 - 0.48 * sink + 0.4 * wake);
  },
  win(rig, t) {
    const clap = pulse(t, 0, 0.35, 1.6, 2.2), cheer = pulse(t, 1.65, 2.35, 3.2, 3.95);
    const open = 0.5 + 0.5 * Math.cos(t * TAU * 3);
    rig.head.rotation.set(-0.08 * clap - 0.2 * cheer, 0, 0.14 * Math.sin(t * TAU / 1));
    for (const index of [0, 1]) {
      arm(rig, index, -1.3 * clap - 2.7 * cheer,
        SPLAY + (0.35 * open - 0.1 - SPLAY) * clap + (0.26 + side(index) * 0.18 * Math.sin(t * 9)) * cheer);
    }
    light(rig, Math.sin(t * TAU * 2) > 0 ? PINK : CYAN, 1);
  },
  lose(rig, t) {
    const sigh = pulse(t, 0.4, 1.4, 1.8, 2.8), shake = pulse(t, 2.9, 3.2, 4.4, 4.8);
    rig.head.rotation.set(0.48 - 0.16 * sigh, 0.24 * shake * Math.sin((t - 2.9) * 5), 0);
    for (const index of [0, 1]) arm(rig, index, -0.18 - 0.12 * sigh, 0.18 + 0.12 * sigh);
    light(rig, RED, 0.3 + 0.35 * sigh);
    eyelids(rig, 0.6);
  },
  breeze(rig, t) {
    const open = pulse(t, 0.2, 1.4, 8, 9.6), sway = Math.sin(t * TAU / 5);
    rig.head.rotation.set(-0.26 * open, 0, 0.08 * sway);
    for (const index of [0, 1]) arm(rig, index, -0.25 * open, SPLAY + open * (0.85 + side(index) * 0.1 * sway));
    light(rig, CYAN, 0.6 + 0.25 * sway);
    eyelids(rig, 1 - 0.55 * open);
  },
  groove(rig, t, { sitting }) {
    const swing = Math.sin(t * Math.PI / 0.8), beat = Math.cos(t * TAU / 0.8), high = pulse(t, 4, 4.8, 7, 7.8);
    if (!sitting) rig.root.rotation.z = 0.05 * swing;
    rig.head.rotation.set(0.09 * beat, 0.1 * swing, 0.15 * swing);
    for (const index of [0, 1]) arm(rig, index, -0.95 - 1.3 * high + side(index) * 0.45 * swing, SPLAY + 0.15 * high);
    light(rig, swing > 0 ? PINK : GREEN, 0.6 + 0.4 * beat);
  },
  follow(rig, t, { furniture, motion }) {
    // A machine meets a machine: it signals with the antenna and waves.
    const { yaw, pitch } = watchVacuum(rig, furniture, t);
    const wave = pulse(t, 4, 4.8, 6.6, 7.4);
    rig.head.rotation.set(pitch, yaw, 0.1 * wave);
    arm(rig, 0, 0);
    arm(rig, 1, -2.2 * wave, SPLAY + wave * (0.3 + 0.3 * Math.sin(t * 9)));
    light(rig, CYAN, !motion || Math.sin(t * TAU * 1.5) + Math.sin(t * TAU * 2.5) > 0 ? 1 : 0.15);
  },
  inhale(rig, t) {
    const air = pulse(t, 0.4, 2, 2.6, 4.2) + pulse(t, 4.9, 6.5, 7.1, 8.7);
    rig.head.rotation.set(0.05 - 0.28 * air, 0, 0);
    for (const index of [0, 1]) arm(rig, index, -2.3 * air, SPLAY + 0.35 * air);
    light(rig, GREEN, 0.35 + 0.65 * air);
    eyelids(rig, 1 - 0.75 * air);
  },
  gaze(rig, t) {
    const look = pulse(t, 0.3, 1.5, 2.6, 3.6) - pulse(t, 3.4, 4.6, 5.8, 6.8), shade = pulse(t, 8, 8.9, 11.6, 12.6);
    rig.head.rotation.set(-0.08, 0.5 * look + 0.25 * shade * Math.sin((t - 8) * 1.6), 0);
    arm(rig, 0, 0);
    arm(rig, 1, -2.5 * shade, SPLAY - 0.1 * shade);
    light(rig, GREEN, 0.7);
  },
  warm(rig, t) {
    const rub = pulse(t, 3.6, 4.3, 6.4, 7.1), drift = Math.sin(t * TAU / 4) * (1 - rub);
    rig.head.rotation.set(0.2 + 0.08 * rub, 0, 0.06 * drift);
    for (const index of [0, 1]) arm(rig, index, -1.38 + side(index) * (0.06 * drift + 0.2 * rub * Math.sin(t * 12)), 0.12 - 0.5 * rub);
    light(rig, AMBER, 0.65 + 0.2 * Math.sin(t * TAU / 4));
    eyelids(rig, 0.7);
  },
  idle(rig, t, { round }) {
    const look = pulse(t, 0.4, 1.4, 2.4, 3.4) - pulse(t, 3.2, 4.2, 5.2, 6.4);
    const act = pulse(t, 8, 9, 12, 13.2);
    rig.head.rotation.set(0, 0.5 * look, 0);
    if (round % 3 === 0) {
      // Looks its own hand over.
      rig.head.rotation.x = 0.24 * act;
      rig.head.rotation.y += 0.3 * act;
      arm(rig, 0, 0);
      arm(rig, 1, -1.35 * act, SPLAY + 0.2 * act * Math.sin((t - 8) * 4));
      light(rig, GREEN, 0.8);
    } else if (round % 3 === 1) {
      // Listens for a signal.
      rig.head.rotation.z = 0.2 * act;
      arm(rig, 0, 0);
      arm(rig, 1, 0);
      light(rig, act > 0.3 && Math.sin(t * TAU * 2) > 0 ? CYAN : GREEN, 0.8 + 0.2 * act);
    } else {
      for (const index of [0, 1]) arm(rig, index, -2.6 * act, SPLAY + 0.25 * act);
      rig.head.rotation.x = -0.2 * act;
      eyelids(rig, 1 - 0.6 * act);
      light(rig, GREEN, 0.8 + 0.2 * act);
    }
  },
  sit(rig, t, { round, reclined, motion }) {
    const act = motion ? pulse(t, 0.6, 2, 7.8, 9.4) : 0, kind = round % 3;
    // Hands in the lap, or on the arms of an armchair.
    const lap = reclined ? -0.3 : -0.62;
    rig.head.rotation.set(reclined ? -0.14 : 0, 0, 0);
    for (const index of [0, 1]) arm(rig, index, lap, reclined ? SPLAY : 0.1);
    light(rig, GREEN, kind === 2 ? 0.8 - 0.6 * act * (0.6 + 0.4 * Math.sin(t * 2)) : 0.8);
    if (kind === 0) {
      rig.head.rotation.y = 0.55 * (pulse(t, 0.6, 1.8, 3.4, 4.6) - pulse(t, 4.6, 5.8, 7.6, 9)) * (motion ? 1 : 0);
    } else if (kind === 1) {
      rig.head.rotation.x += 0.16 * act;
      rig.head.rotation.z = 0.12 * act * Math.sin(t * 1.7);
      for (const [index, leg] of rig.legs.entries()) leg.rotation.x -= 0.32 * act * (0.5 - 0.5 * Math.cos(t * 3.4 + index * Math.PI));
    } else {
      // Standby: head down, eyes and lights dimmed.
      rig.head.rotation.x += 0.34 * act;
      eyelids(rig, 1 - 0.88 * act);
    }
  },
};

// ------------------------------------------------------------------ Mori
// The whole body leans from the ground: pitch (forward), yaw, roll and squash (flatter and wider).
function lean(rig, pitch, yaw, roll, squash = 0) {
  rig.trunk.rotation.set(pitch, yaw, roll);
  rig.trunk.scale.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
}
// Leaves hang down (positive) or stand up (negative); `flap` moves them against each other.
function foliage(rig, droop, flap = 0) {
  for (const [index, leaf] of rig.leaves.entries()) leaf.mesh.rotation.z += Math.sign(leaf.baseRotZ) * droop + side(index) * flap;
}
function glance(rig, x) {
  for (const eye of rig.eyes) eye.mesh.position.x = eye.x + 0.011 * x;
}

const mori = {
  hot(rig, t) {
    const pant = Math.sin(t * TAU / 0.95), fan = pulse(t, 0.4, 1, 3.8, 4.6);
    lean(rig, -0.1, 0, 0.07 * Math.sin(t * TAU / 7.6), 0.05 + 0.03 * pant);
    // Fans itself with its leaves until they hang again.
    foliage(rig, 0.6 - 0.75 * fan + 0.34 * fan * Math.sin(t * 15));
    eyelids(rig, 0.55);
  },
  cold(rig, t, { motion }) {
    const shiver = motion ? Math.sin(t * 38) * 0.02 : 0, peek = pulse(t, 5, 5.8, 7.2, 8);
    lean(rig, 0.1, 0.25 * peek * Math.sin((t - 5) * 2.8), shiver, 0.13 - 0.04 * peek);
    foliage(rig, -0.95 + 0.2 * peek, 2 * shiver);
    eyelids(rig, 0.4 + 0.35 * peek);
  },
  tired(rig, t) {
    // Tips over to one side as the eyes fall shut, then starts up.
    const sink = ramp(t, 0.4, 5.6) - ramp(t, 6, 6.5), wake = pulse(t, 6, 6.4, 7.4, 9);
    lean(rig, 0.06 + 0.1 * sink, 0, 0.24 * sink - 0.06 * wake, 0.06 * sink - 0.05 * wake);
    foliage(rig, 0.45 + 0.25 * sink - 0.6 * wake);
    eyelids(rig, 0.6 - 0.48 * sink + 0.4 * wake);
  },
  win(rig, t, { sitting }) {
    const hop = Math.abs(Math.sin(t * TAU / 1.0)) * pulse(t, 0, 0.3, 3.7, 4), roll = Math.sin(t * TAU / 2);
    rig.trunk.position.y = (sitting ? 0.014 : 0.04) * hop;
    lean(rig, -0.06, 0, 0.14 * roll, 0.1 - 0.17 * hop);
    foliage(rig, -0.5, 0.3 * Math.sin(t * TAU * 2));
    rig.smile.visible = true;
  },
  lose(rig, t) {
    const sigh = pulse(t, 0.4, 1.4, 1.8, 2.8), shake = pulse(t, 2.9, 3.2, 4.4, 4.8);
    lean(rig, 0.22 - 0.1 * sigh, 0.25 * shake * Math.sin((t - 2.9) * 5), 0, 0.1 - 0.13 * sigh);
    foliage(rig, 0.8 - 0.2 * sigh);
    eyelids(rig, 0.5);
  },
  breeze(rig, t) {
    const open = pulse(t, 0.2, 1.4, 8, 9.6);
    lean(rig, -0.17 * open, 0, 0.05 * Math.sin(t * TAU / 5), -0.03 * open);
    foliage(rig, -0.25 * open, 0.22 * open * Math.sin(t * 11));
    eyelids(rig, 1 - 0.75 * open);
    rig.smile.visible = open > 0.5;
  },
  groove(rig, t) {
    const swing = Math.sin(t * Math.PI / 0.8), beat = Math.cos(t * TAU / 0.8);
    lean(rig, 0, 0.12 * swing, 0.17 * swing, 0.05 * beat);
    foliage(rig, -0.2, 0.4 * swing);
    rig.smile.visible = true;
  },
  follow(rig, t, { furniture }) {
    const { yaw, pitch } = watchVacuum(rig, furniture, t);
    const wonder = pulse(t, 4, 4.8, 6.6, 7.4);
    lean(rig, 0.45 * pitch, 0.8 * yaw, 0.14 * wonder);
    foliage(rig, -0.55, 0.12 * wonder * Math.sin(t * 9));
    glance(rig, Math.max(-1, Math.min(1, yaw)));
  },
  inhale(rig, t) {
    const air = pulse(t, 0.4, 2, 2.6, 4.2) + pulse(t, 4.9, 6.5, 7.1, 8.7);
    lean(rig, 0.03 - 0.1 * air, 0, 0, 0.05 - 0.14 * air);
    foliage(rig, 0.25 - 0.95 * air);
    eyelids(rig, 1 - 0.85 * air);
  },
  gaze(rig, t) {
    const look = pulse(t, 0.3, 1.5, 2.6, 3.6) - pulse(t, 3.4, 4.6, 5.8, 6.8), closer = pulse(t, 8, 8.9, 11.6, 12.6);
    lean(rig, -0.08 + 0.2 * closer, 0.4 * look, 0.08 * look, -0.03 * closer);
    foliage(rig, -0.3 * closer);
    glance(rig, look + closer * Math.sin((t - 8) * 1.6));
  },
  warm(rig, t) {
    lean(rig, 0.16, 0, 0.09 * Math.sin(t * TAU / 4), 0.05 + 0.015 * Math.sin(t * TAU / 2));
    foliage(rig, 0.3);
    eyelids(rig, 0.35);
    rig.smile.visible = true;
  },
  idle(rig, t, { round }) {
    const look = pulse(t, 0.4, 1.4, 2.4, 3.4) - pulse(t, 3.2, 4.2, 5.2, 6.4), act = pulse(t, 8, 9, 12, 13.2);
    const kind = round % 3;
    // Rocks from side to side, basks with closed eyes, or stretches up to its leaf tips.
    const rock = kind === 0 ? act * Math.sin((t - 8) * TAU / 2.6) : 0, bask = kind === 1 ? act : 0, stretch = kind === 2 ? act : 0;
    lean(rig, -0.12 * bask, 0.35 * look, 0.07 * look + 0.15 * rock, 0.04 * bask - 0.1 * stretch);
    foliage(rig, 0.3 * bask - 0.8 * stretch, 0.18 * rock);
    glance(rig, look);
    eyelids(rig, 1 - 0.8 * bask - 0.6 * stretch);
  },
  sit(rig, t, { round, motion }) {
    const act = motion ? pulse(t, 0.6, 2, 7.8, 9.4) : 0, kind = round % 3;
    // Settled into the seat: a little flatter, leaves at ease.
    const look = motion && kind === 1 ? pulse(t, 0.6, 1.8, 3.4, 4.6) - pulse(t, 4.6, 5.8, 7.6, 9) : 0;
    const doze = kind === 0 ? act : 0, sway = kind === 2 ? act * Math.sin(t * TAU / 2.5) : 0;
    lean(rig, 0.1 * doze, 0.38 * look, 0.07 * look + 0.13 * sway, 0.06 + doze * (0.03 + 0.02 * Math.sin(t * 1.8)));
    foliage(rig, 0.2 + 0.4 * doze - 0.35 * Math.abs(look), 0.15 * sway);
    glance(rig, look);
    eyelids(rig, 1 - 0.88 * doze);
    if (kind === 2) rig.smile.visible = act > 0.5;
  },
};

// ------------------------------------------------------------------ entry points
function breeze(rig, t) {
  const gust = 0.5 + 0.5 * Math.sin(t * TAU / 5);
  rig.petPose.head.rotation.x = -0.18 - 0.34 * gust;
  ears(rig, 0.3 + 0.6 * gust);
  eyelids(rig, 0.56 - 0.42 * gust);
}

function bask(rig, t) {
  const stretch = pulse(t, 1, 2.5, 3.2, 5);
  const { body, head } = rig.petPose;
  // Roll the skinned trunk and all four joints around the same longitudinal axis.
  const roll = 1.72 + 0.23 * stretch;
  const c = Math.cos(roll), s = Math.sin(roll);
  body.rotation.z = roll;
  body.position.set(0.12 * s, 0.096 - 0.12 * c, 0);
  head.position.set(-0.032, 0.128, 0.125);
  head.rotation.set(-0.18, 0, 1.21);
  for (const [i, leg] of rig.legs.entries()) {
    const x = leg.userData.restX ??= leg.position.x;
    leg.position.setX(x * c + 0.052 * s);
    leg.position.y = 0.096 + x * s - 0.052 * c;
    leg.rotation.set((i < 2 ? -1 : 1) * (0.48 + 0.85 * stretch), 0, roll, "ZXY");
  }
  eyelids(rig, 0.16);
  rig.tailSway = [1, 0.08];
}

function watchScreen(rig, t) {
  lie(rig, 0, 1);
  rig.petPose.head.rotation.set(-0.14, 0.56 * Math.sin(t * TAU / 5), 0.11 * Math.sin(t * TAU / 2.5));
}

function groove(rig, t) {
  const beat = Math.sin(t * TAU);
  rig.petPose.body.rotation.z = 0.14 * beat;
  rig.petPose.head.rotation.set(-0.08, 0.25 * beat, -0.24 * beat);
  rig.petPose.tailPivot.rotation.x = -0.4 + 0.38 * beat;
  rig.tailSway = [TAU, 0.55];
}

function followShade(rig, t) {
  rig.petPose.head.rotation.set(-0.32, 0.68 * Math.sin(t * TAU / 4), 0.12);
  ears(rig, 0.22);
}

const PET_FEELINGS = { pet_welcome: "welcome", pet_breeze: "breeze", pet_bask: "bask", pet_watch_tv: "screen", pet_groove: "groove", watch_cover: "shade", device_start: "notice", hot_rest: "hot", cold_rest: "cold", tired_rest: "tired",
  pet_care_gnaw: "gnaw", pet_care_toss: "toss", pet_care_dig: "dig", pet_care_cover: "cover", pet_care_wait_meal: "wait", pet_care_feed: "feed",
  pet_gather: "gather", cat_inspect: "inspect" };
// With a person who holds the brush or the leash; only while both are there.
const PET_PAIRS = { pet_care_brushed: "brushed", pet_care_leash_wag: "walkies", pet_care_leash_sit: "still" };
// The cycle of an act in seconds and the moment reduced motion holds. Without a moment (idle) reduced
// motion keeps the ordinary pose.
const PET_ACTS = { welcome: [welcome, 4, 2], breeze: [breeze, 5, 1], bask: [bask, 9, 2.8], screen: [watchScreen, 5, 1], groove: [groove, 4, 0.25], shade: [followShade, 4, 1], notice: [eager, 7, 1.3], hot: [panting, 8, 2], cold: [huddled, 8, 0], tired: [drowsy, 16, 10], eager: [eager, 7, 1.3], wary: [wary, 8, 0],
  gnaw: [gnaw, 6, 1], toss: [toss, TOSS, 1.35], dig: [dig, 4, 1], cover: [cover, 5, 1], wait: [awaitMeal, 6, 1], feed: [(rig, t, motion) => poseEating(rig, motion, t, 0), 6, 1],
  gather: [gather, 4, 0.25], inspect: [inspect, 6, 1.5], brushed: [brushed, 4.2, 1], walkies: [walkies, 4, 0.2], still: [holdStill, 5, 0] };
const CYCLES = { hot: [7.6, 2], cold: [9, 1], tired: [10, 4.6], win: [4, 2.8], lose: [5, 2], breeze: [10, 3], groove: [8, 0.4], follow: [8, 0],
  inhale: [9, 2.3], gaze: [14, 9.4], warm: [8, 0], idle: [16, null], sit: [10, 0] };

function petPoseOf(rig, activity, { active, walking, sleeping, cleaning, focused, reaction, busy }) {
  if (!rig.petPose || busy || rig.parcelPose || focused || sleeping || cleaning) return null;
  // Petting and talk do not calm a pet that has the vacuum near it.
  if (activity === "chase_vacuum") return walking ? "gallop" : "eager";
  if (activity === "flee_vacuum") return walking ? "sneak" : "wary";
  if (!active || reaction || rig.talking || rig.watchingBird) return null;
  return PET_FEELINGS[activity] ?? (rig.carePair ? PET_PAIRS[activity] : null) ?? null;
}

// The pose this pet, robot or Mori acts out itself now, or null. `busy` is a step of its own (a pet
// bed, a cat tree, a ball). The rules for the robot and Mori are those of socialPose().
export function companionPose(rig, activity, state) {
  if (rig.pet) return petPoseOf(rig, activity, state);
  if (!rig.lamps && !rig.trunk) return null;
  const { active, quiet, arriving, reaction, sitting, busy } = state;
  if (!active || quiet || arriving || reaction || busy || rig.parcelPose || rig.watchingBird || rig.talking ||
      rig.prop || rig.book || rig.instrument || rig.weights) return null;
  if (activity === "sit") return sitting ? "sit" : null;
  const kind = FEELINGS[activity ?? ""] ?? null;
  return kind === "idle" && sitting ? null : kind;
}

// Undo what only this module moves. Runs before the ordinary pose, every frame.
export function resetCompanion(rig) {
  rig.welcomeTurn = 0;
  rig.tailSway = null;
  if (rig.maw) rig.maw.visible = false;
  if (rig.petPose) {
    rig.petPose.body.position.x = rig.petPose.body.position.z = 0;
    for (const leg of rig.legs) {
      if (leg.userData.restX !== undefined) {
        leg.position.x = leg.userData.restX;
        leg.rotation.order = "XYZ";
      }
      leg.rotation.z = 0;
    }
    for (const ear of rig.petPose.ears ?? []) ear.rotation.x = 0;
    rig.petPose.tailPivot.rotation.x = 0;
  }
  if (rig.lamps) {
    light(rig, GREEN, 1);
    rig.lamps[1].scale.setScalar(1);
    for (const index of [0, 1]) rig.arms[index].rotation.z = side(index) * SPLAY;
  }
  if (rig.trunk) {
    rig.trunk.position.y = 0;
    rig.trunk.rotation.set(0, 0, 0);
    rig.trunk.scale.setScalar(1);
    rig.smile.visible = false;
  }
}

const scene = { motion: true, sitting: false, reclined: false, furniture: null, round: 0 };
export function poseCompanion(rig, kind, { motion, time, phase, sitting, reclined, furniture, gait, strength }) {
  if (kind === "gallop") return void (motion && gallop(rig, gait, strength));
  if (kind === "sneak") return void sneak(rig, gait, strength, motion);
  const clock = time + phase * 1.913;
  if (rig.pet) {
    const [act, cycle, still] = PET_ACTS[kind];
    act(rig, motion ? mod(clock, cycle) : still, motion);
    return;
  }
  const [cycle, still] = CYCLES[kind];
  if (!motion && still === null) return;
  scene.motion = motion; scene.sitting = sitting; scene.reclined = reclined; scene.furniture = furniture;
  scene.round = motion ? mod(Math.floor(clock / cycle), 3) : 0;
  (rig.lamps ? robot : mori)[kind](rig, motion ? mod(clock, cycle) : still, scene);
}
