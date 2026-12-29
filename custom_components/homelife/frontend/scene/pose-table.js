// Pose table (MOT-03, MOT-04): every activity's pose is data here instead of branches in
// applyCharacterMotion. Each entry is a clay person's still pose (shown as is with reduced motion),
// the hands it reaches with, the prop it holds and a beat cycle, plus `simple`: the one-joint motion
// that models without a spine (robots, Mori, pet heads) use, and clay people too while the table
// pose is skipped (player attention, a greeting). Walking, sleeping, sitting and reactions stay in
// character-motion.js.
//
// Joint values are radians in each joint's own frame. Arms are [pitch x, splay change z] (negative
// x lifts the arm forward), elbows bend forward when negative, spine and head bend down when
// positive, hips swing the thigh forward when negative and knees bend back when positive. Points
// are in resident units: "self" points in the resident group's frame (+z in front, y up from the
// feet), "work" points before turning toward the camera,
// "prop" and "book" points in the held prop's or the book's frame, and "furniture" names a
// contact the furniture model lists in userData.contacts (with a "self" point as the fallback;
// spread shifts it along the resident's own x, in resident units).
import { leanToward, reachArm, crouchLegs } from "./arm-ik.js";
import { attachProp, handSocket } from "./character-rig.js";
import { holdBoth } from "./chore-hands.js";
import { throwArm } from "./pet-ball.js";
import * as THREE from "../vendor/three.module.min.js";

// Named beats. reach eases the reaching hands out to their targets, settle brings them back to the
// still pose and hold waits there (hold keeps the hands out when the cycle has no settle). Every other
// name is a "use" beat: a small motion from USE_BEATS on top of the reached pose.
export const USE_BEATS = {
  // wave: radians per second of a steady swing; pulse: one swell over the beat. alternate swings the
  // two hands in opposite phase. The rest are amplitudes for joint channels (arm0/arm1 for one hand).
  type: { wave: 11, alternate: true, arm: 0.05, elbow: 0.07 },
  pad: { wave: 14, alternate: true, elbow: 0.06 },
  watch: { wave: 1.1, head: 0.02 },
  press: { wave: 6, arm1: 0.05 },
  blow: { pulse: true, head: 0.06 },
  sip: { pulse: true }, // Rotation about the rim is solved after the head pose.
  fill: { pulse: true },
  scrub: { wave: 6, alternate: true, arm: 0.07, armZ: 0.04 },
  splash: { wave: 5.5, alternate: true, arm: 0.14, head: 0.03 },
  brush: { wave: 9, prop: 0.18, elbow1: 0.08 },
  pat: { wave: 2.6, alternate: true, arm: 0.07, prop: 0.05 },
  pour: { pulse: true, prop: 0.5, arm1: 0.08, spine: 0.04 },
  stir: { wave: 3.8, arm1: 0.08, elbow1: -0.08, head: 0.02 },
  hang: { pulse: true, arm: -0.22, head: -0.08, lift: 0.02 },
  open: { pulse: true, arm1: 0.22, spine: 0.06, head: 0.04 },
  sprinkle: { pulse: true, prop: 0.45, arm1: 0.06 },
  poke: { wave: 4, arm1: 0.07, head: 0.03 },
  // MOT-04
  thumb: { wave: 12, prop: 0.05, head: 0.01 },
  place: { pulse: true, arm1: -0.18, elbow1: 0.2, head: 0.05 },
  ponder: { wave: 1.2, head: 0.04 },
  cheer: { wave: 12, armZ: 0.16, elbow: 0.15 },
  sigh: { wave: 1.3, head: 0.05, spine: 0.03 },
  keys: { wave: 8, alternate: true, arm: 0.06, elbow: 0.08 },
  strum: { wave: 7, arm0: 0.1, elbow0: 0.12 },
  daub: { wave: 3.8, arm1: 0.12, elbow1: 0.1, head: 0.02 },
  dance: { wave: 2.8, alternate: true, arm: 0.3, elbow: 0.2, head: 0.05 },
  tidy: { pulse: true, arm1: -0.15, elbow1: 0.15, lift: 0.015 },
  curl: { wave: 3, alternate: true, elbow: 0.7 },
  breathe: { wave: 1.2, arm: 0.06, spine: 0.03 },
  fan: { wave: 9, arm1: 0.12, elbow1: 0.2 },
  pull: { pulse: true, arm1: 0.35, elbow1: -0.3, head: -0.04 },
  fold: { wave: 3.8, armZ: 0.18, prop: 0.3 },
  sweep: { wave: 3.8, arm: 0.12, spine: 0.03, prop: 0.2 },
  comb: { wave: 3.8, arm1: 0.1, elbow1: 0.15 },
  tug: { wave: 5, alternate: true, arm: 0.08 },
  warm: { wave: 2.5, alternate: true, arm: 0.03, armZ: 0.03 },
  yawn: { pulse: true, arm: -0.2, head: -0.1, spine: -0.05 },
  point: { pulse: true, arm1: -0.12, elbow1: 0.1 },
  page: { pulse: true, head: 0.03 },
  draw: { stroke: true, head: 0.01 },
  // O-10
  leaf: { pulse: true, arm1: -0.25, elbow1: -0.4, head: 0.05 },
  laugh: { wave: 10, head: 0.14, spine: 0.04 },
  dial: { wave: 3, arm1: 0.04, elbow1: 0.16, head: 0.02 },
  peer: { pulse: true, spine: 0.1, head: 0.2 },
  skyward: { pulse: true, arm1: -1.9, head: -0.08 },
  snip: { wave: 5, prop: 0.16, elbow1: 0.16, head: 0.02 },
  present: { wave: 4, prop: 0.12, head: 0.03 },
  feed: { wave: 2.4, arm: 0.05, elbow: 0.15, head: 0.02 },
  wiggle: { wave: 5, prop: 0.2, head: 0.03 },
  bob: { wave: 3, spine: 0.03, head: 0.05 },
  crane: { pulse: true, spine: 0.32, head: -0.24 },
  rummage: { wave: 9, arm1: 0.05, elbow1: 0.06 },
  shiver: { wave: 17, arm: 0.02, spine: 0.012, head: 0.015 },
  clap: { wave: 11, armZ: 0.14 },
  aim: { wave: 3, elbow1: 0.09, arm1: 0.03 },
  fling: { pulse: true, elbow1: 1.6, arm1: -0.12, spine: 0.08 },
  stir_pieces: { wave: 3.2, alternate: true, arm: 0.1, elbow: 0.2, armZ: 0.08 },
  compare: { wave: 1.6, prop: 0.35, elbow1: 0.14, head: 0.05 },
  croon: { wave: 2.8, arm0: 0.28, elbow0: 0.2, head: 0.06, spine: 0.03 },
  belt: { wave: 2.8, arm0: 0.3, head: 0.08, spine: 0.05 },
  beat: { wave: 5.6, armZ: 0.14, head: 0.04, spine: 0.02 },
  bow: { pulse: true, spine: 0.62, head: 0.22 },
  lick: { wave: 4, head: 0.07, prop: 0.05 },
  whirr: { wave: 9, arm: 0.06, elbow: 0.2, spine: 0.02, head: 0.03 },
  slurp: { wave: 2, head: 0.03, spine: 0.02 },
  scrape: { wave: 6, arm1: 0.1, elbow1: 0.18, prop: 0.1, head: 0.02 },
  smooth_out: { wave: 2.6, alternate: true, arm: 0.07, armZ: 0.12, head: 0.02 },
  press_down: { wave: 1.6, spine: 0.06, head: 0.14 },
  polish: { wave: 5, arm1: 0.1, elbow1: 0.14, armZ: 0.1, spine: 0.015 },
  shake_out: { wave: 9, prop: 0.16, spine: 0.02, head: 0.02 },
  sway: { wave: 3, arm0: 0.2, elbow0: 0.25, head: 0.09, spine: 0.04 },
  salt: { wave: 8, elbow1: 0.16, arm1: 0.06, head: 0.02 },
  knead: { wave: 4.2, alternate: true, arm: 0.1, elbow: 0.16, armZ: 0.06, spine: 0.04 },
  smear: { wave: 5, arm1: 0.12, elbow1: 0.26, spine: 0.035, head: 0.02 },
  look_up: { pulse: true, head: -0.42, spine: -0.06 },
  offer: { wave: 2.4, head: 0.04 },
  lean_in: { pulse: true, spine: 0.4, tilt: 0.4, head: -0.78 },
  savor: { wave: 5, head: 0.1, armZ: 0.05, spine: 0.02 },
  press_in: { wave: 5, spine: 0.03, lift: -0.006, head: 0.03 },
  saw: { wave: 7, arm1: 0.1, elbow1: 0.16, spine: 0.02, head: 0.02 },
  breeze: { wave: 6, prop: 0.5, arm1: 0.07, elbow1: 0.17, head: 0.02 },
  waft: { wave: 3, prop: 0.45, arm1: 0.07, elbow1: 0.15, head: 0.03 },
  munch: { wave: 7, head: 0.06, spine: 0.015 },
  bask: { wave: 1.7, head: 0.14, spine: 0.04, armZ: 0.03 },
  jiggle: { wave: 5, prop: 0.07, lift: 0.006, head: 0.03 },
  bowed: { wave: 1.6, spine: 0.02, head: 0.02 },
  hand_over: { pulse: true, spine: 0.03, head: 0.1 },
  scoop: { wave: 5, arm1: 0.05, elbow1: 0.1, head: 0.02 },
  pinch: { wave: 5, alternate: true, elbow: 0.12, armZ: 0.05, prop: 0.12, head: 0.02 },
  toss: { pulse: true, lift: 0.075, spine: -0.1, head: -0.3 },
  tap: { wave: 9, arm1: 0.05, elbow1: 0.07, head: 0.02 },
  ladle: { wave: 3.4, arm1: 0.05, elbow1: 0.08, armZ: 0.05, head: 0.02 },
  blow_out: { pulse: true, spine: 0.16, tilt: 0.16, head: -0.2 },
  rock: { wave: 1.6, arm: -0.12, spine: 0.06, head: 0.03 },
  nod_off: { pulse: true, head: 0.34, spine: 0.08 },
  sniff: { pulse: true, spine: 0.14, head: 0.12 },
  skyward_look: { pulse: true, head: -0.6, spine: -0.06 },
};

const pose = (spine, head, arms, elbows, extra = {}) => ({ spine, head, arms, elbows, ...extra });
// The motion of models without a spine (robots, Mori), and of clay people while the table pose is
// skipped (player attention, a greeting): one pitch per arm (null leaves that arm to the generic
// fallbacks), a wave of `swing` at `rate` rad/s (3.8 by default) shifted per arm, and the head pitch.
const simple = (head, arms = null, swing = null, extra = {}) => ({ ...(head === null ? {} : { head }), ...(arms ? { arms } : {}), ...(swing ? { swing } : {}), ...extra });
const both = (value) => [value, value];
const sides = (value) => [-value, value];
const ALT = [0, Math.PI];
const PAIR = [0, 1];

// Both hands on a ball of the snowman, at the contacts of one side, bent from the hips only: the
// legs are too short to crouch that low without the soles leaving the ground.
// Where the hands are without the model (`lift` high, `reach` forward) tells the steps apart, and
// `wide` which side one is on.
function snowHands(side, lean, lift, reach, beat) {
  const wide = side === "a" ? 0.035 : 0.09;
  return {
    pose: pose([lean, 0, 0], [0.16, 0, 0], [[-0.8, 0], [-0.8, 0]], [-0.6, -0.6], { kneel: true }),
    reach: [{ hand: 1, on: "furniture", contact: `${side}1`, at: [wide, lift, reach] },
      { hand: 0, on: "furniture", contact: `${side}0`, at: [-wide, lift, reach] }],
    // Kneeling upright: leaning in would bring the two heads together over the snow.
    upright: true,
    cycle: { beats: [[beat, 2.4], ["hold", 0.6]] },
    simple: simple(0.2, both(-1), both(0.15), { rate: 2, busy: true }),
  };
}

// How far a kneeling knee is bent.
const KNEEL_BEND = 2.5;

export const POSES = {
  // At the computer (seated): typing leans in with both hands on the keys, gaming holds a pad close
  // together, video leans back with the hands in the lap.
  "computer:type": {
    pose: pose([0.14, 0, 0], [0.12, 0, 0], [[-0.7, 0], [-0.7, 0]], [-0.6, -0.6]),
    reach: [{ hand: 1, on: "self", at: [0.04, 0.2, 0.072] }, { hand: 0, on: "self", at: [-0.04, 0.2, 0.072] }],
    cycle: { beats: [["type", 3.2], ["hold", 0.8]] },
    simple: simple(0.26, both(-0.8), both(0.09), { rate: 11, shift: ALT }),
  },
  "computer:game": {
    pose: pose([0.08, 0, 0], [0.06, 0, 0.14], [[-0.6, 0], [-0.6, 0]], [-0.9, -0.9]),
    reach: [{ hand: 1, on: "self", at: [0.022, 0.215, 0.07] }, { hand: 0, on: "self", at: [-0.022, 0.215, 0.07] }],
    cycle: { beats: [["pad", 4], ["hold", 0.6]] },
    simple: simple(0.12, both(-0.55), both(0.07), { rate: 14, shift: [0, 1.7] }),
  },
  "computer:video": {
    pose: pose([-0.08, 0, 0], [0.02, 0, 0], [[-0.38, 0.05], [-0.38, -0.05]], [-0.7, -0.7]),
    cycle: { beats: [["watch", 5]] },
    simple: simple(-0.06, both(-0.2), both(0.03), { rate: 1.1 }),
  },
  // Coffee: one hand on the machine's button, then waiting while it brews; the cup comes up toward
  // the mouth for a sip and goes back down to chest height (the other hand is too short to cross
  // over and help).
  "coffee:brew": {
    pose: pose([0.1, 0, 0], [0.12, 0, 0], [[-0.2, 0], [-0.3, 0]], [-0.5, -0.6]),
    reach: [{ hand: 1, on: "furniture", contact: "button", at: [0.035, 0.25, 0.085] }],
    cycle: { beats: [["reach", 0.5], ["press", 0.7], ["settle", 0.5], ["hold", 2.6]] },
    simple: simple(0.2, both(-1), both(0.03), { rate: 1.6, shift: PAIR }),
  },
  "coffee:sip": {
    pose: pose([0, 0, 0], [0.06, 0, 0], [[-0.2, 0], [-0.75, -0.3]], [-0.3, -1.15]),
    prop: { hand: 1, upright: true, offset: [0, 0.0, 0.04] },
    cycle: { beats: [["reach", 0.85], ["blow", 0.7], ["sip", 0.85], ["settle", 0.85], ["hold", 1.55]] },
    simple: simple(-0.1),
  },
  // Washbasin: rubbing the hands under the tap, splashing the face bent over the bowl, the
  // toothbrush at the mouth, and both hands pressing the towel to the face.
  "wash:hands": {
    pose: pose([0.2, 0, 0], [0.14, 0, 0], [[-0.6, 0], [-0.6, 0]], [-0.5, -0.5]),
    reach: [
      { hand: 1, on: "work", at: [0.035, 0.18, 0.078], sideAt: [0.075, 0.235, 0.078], spread: 0.035 },
      { hand: 0, on: "work", at: [-0.035, 0.18, 0.078], sideAt: [0.075, 0.235, 0.078], spread: -0.035 },
    ],
    cycle: { beats: [["scrub", 2.4], ["hold", 0.7]] },
    simple: simple(0.3, both(-0.95), both(0.12), { rate: 6, shift: ALT, prop: { at: [0.03, 0.26, 0.1], move: [0, -0.006, 0], turn: [1.3, 0, -0.35], spin: [0, 0, 0.18] } }),
  },
  "wash:face": {
    pose: pose([0.36, 0, 0], [0.26, 0, 0], [[-1.6, 0], [-1.6, 0]], [-1.1, -1.1]),
    reach: [{ hand: 1, on: "self", at: [0.045, 0.27, 0.115] }, { hand: 0, on: "self", at: [-0.045, 0.27, 0.115] }],
    cycle: { beats: [["splash", 1.6], ["hold", 0.6]] },
    simple: simple(0.62, both(-2.05), both(0.16), { rate: 5.5, shift: ALT, prop: { at: [0.03, 0.26, 0.1], move: [0, -0.006, 0], turn: [1.3, 0, -0.35], spin: [0, 0, 0.18] } }),
  },
  // The toothbrush is held up at the mouth, which is past the short arm's reach, so the hand grips
  // the end of the handle.
  "wash:teeth": {
    pose: pose([0.04, 0, 0], [0, 0, 0], [[-0.15, 0], [-1.4, 0]], [-0.2, -1.5]),
    prop: { hand: null, offset: [0.03, 0.26, 0.1], rotation: [1.3, 0, -0.35] },
    reach: [{ hand: 1, on: "prop", at: [0, -0.04, 0] }],
    cycle: { beats: [["brush", 2.4], ["hold", 0.5]] },
    simple: simple(0.04, [-0.15, -2.35], [0, 0.14], { rate: 9, prop: { at: [0.03, 0.26, 0.1], move: [0, -0.006, 0], turn: [1.3, 0, -0.35], spin: [0, 0, 0.18] } }),
  },
  "wash:dry": {
    pose: pose([0.06, 0, 0], [-0.1, 0, 0], [[-1.4, 0], [-1.4, 0]], [-1.2, -1.2]),
    prop: { hand: null, offset: [0, 0.285, 0.105], rotation: [0.15, 0, 0] },
    reach: [{ hand: 1, on: "prop", at: [0.055, 0, -0.012] }, { hand: 0, on: "prop", at: [-0.055, 0, -0.012] }],
    cycle: { beats: [["pat", 2], ["hold", 0.6]] },
    simple: simple(-0.1, both(-1.75), both(0.1), { rate: 2.6, shift: ALT, prop: { at: [0, 0.285, 0.105], turn: [0.15, 0, 0], spin: [0, 0, 0.05] } }),
  },
  // At the mirror: the right hand brushes the hair, the head turns side to side to check (the
  // turn itself is added by character-motion.js), and both hands tug the clothes straight.
  "mirror:brush": {
    pose: pose([0, 0, 0], [-0.05, 0, 0], [[-0.15, 0], [-1.3, 0.25]], [-0.1, -1.6]),
    prop: { hand: 1, offset: [0, -0.005, 0.012], rotation: [-1.6, 0, 0.6] },
    reach: [{ hand: 1, on: "self", at: [0.125, 0.29, 0.02] }],
    cycle: { beats: [["comb", 2.6], ["hold", 0.8]] },
    simple: simple(-0.05, [-0.15, -2.5], [0, 0.18], { prop: { at: [0.07, 0.31, 0.075], move: [0, -0.012, 0], turn: [-0.3, 0, -0.5], spin: [0, 0, 0.12] } }),
  },
  "mirror:turn": {
    pose: pose([-0.04, 0, 0], [0, 0, 0], [[-0.1, -0.12], [-0.1, 0.12]], [-0.9, -0.9]),
    cycle: { beats: [["watch", 4]] },
    simple: simple(0, both(-0.12), both(0.03), { rate: 1.6, prop: { at: [0.07, 0.31, 0.075], move: [0, -0.012, 0], turn: [-0.3, 0, -0.5], spin: [0, 0, 0.12] } }),
  },
  "mirror:straighten": {
    pose: pose([0.12, 0, 0], [0.22, 0, 0], [[-0.45, 0], [-0.45, 0]], [-0.7, -0.7]),
    reach: [{ hand: 1, on: "self", at: [0.045, 0.19, 0.07] }, { hand: 0, on: "self", at: [-0.045, 0.19, 0.07] }],
    cycle: { beats: [["tug", 2.2], ["hold", 1]] },
    simple: simple(0.22, both(-0.78), both(0.1), { rate: 5, shift: ALT, prop: { at: [0.07, 0.31, 0.075], move: [0, -0.012, 0], turn: [-0.3, 0, -0.5], spin: [0, 0, 0.12] } }),
  },
  // Refilling a pet bowl: crouched and bent over it, the food bag tipped toward the bowl.
  refill_bowl: {
    pose: pose([0.34, 0, 0], [0.16, 0, 0], [[-0.25, 0.08], [-0.8, 0]], [-0.5, -0.4], { crouch: 0.016 }),
    prop: { hand: 1, upright: true, offset: [0, -0.01, 0.045], rotation: [0.7, 0, 0] },
    reach: [{ hand: 1, on: "furniture", contact: "bowl_rim", at: [0.02, 0.1, 0.2] }],
    cycle: { beats: [["reach", 0.6], ["pour", 1.4], ["settle", 0.5], ["hold", 1.2]] },
    simple: simple(0.34, both(-1.05), sides(0.06), { prop: { at: [0, 0.2, 0.135], turn: [0.85, 0, 0], spin: [0.08, 0, 0] } }),
  },
  // Filling a humidifier's tank: the can tipped into it, bent in over the unit.
  refill_water: {
    pose: pose([0.26, 0, 0], [0.24, 0, 0], [[-0.3, 0.05], [-0.95, 0]], [-0.5, -0.5]),
    prop: { hand: 1, upright: true, offset: [0, -0.01, 0.05], rotation: [0.55, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.04, 0.2, 0.1] }],
    cycle: { beats: [["reach", 0.6], ["pour", 1.6], ["settle", 0.5], ["hold", 1]] },
    simple: simple(0.34, both(-1.05), sides(0.06), { prop: { at: [0, 0.2, 0.135], turn: [0.85, 0, 0], spin: [0.08, 0, 0] } }),
  },
  // Emptying a dehumidifier: crouched, both hands pulling the tank out low in front.
  empty_tank: {
    pose: pose([0.4, 0, 0], [0.2, 0, 0], [[-0.5, 0], [-0.5, 0]], [-0.3, -0.3], { crouch: 0.012 }),
    reach: [{ hand: 1, on: "self", at: [0.04, 0.16, 0.1] }, { hand: 0, on: "self", at: [-0.04, 0.16, 0.1] }],
    cycle: { beats: [["reach", 0.6], ["pull", 1.2], ["settle", 0.6], ["hold", 1]] },
    simple: simple(0.34, both(-1.05), sides(0.06)),
  },
  // Helping a stuck robot vacuum: crouched low, both hands reaching down to it.
  vacuum_help: {
    pose: pose([0.42, 0, 0], [0.12, 0, 0], [[-0.6, 0], [-0.6, 0]], [-0.4, -0.4], { crouch: 0.02 }),
    reach: [{ hand: 1, on: "furniture", contact: "top", at: [0.03, 0.06, 0.2], spread: 0.022 }, { hand: 0, on: "furniture", contact: "top", at: [-0.03, 0.06, 0.2], spread: -0.022 }],
    cycle: { beats: [["reach", 0.6], ["poke", 1.6], ["settle", 0.5], ["hold", 1]] },
    simple: simple(0.3, both(-1.05), sides(0.06), { legs: -0.75 }),
  },
  // Laundry: the basket held in both hands at the waist (loading, storing, collecting), a piece
  // folded in front of the chest, and a piece held up by its corners to hang or to choose.
  household_hang: {
    pose: pose([-0.06, 0, 0], [-0.16, 0, 0], [[-1.1, 0], [-1.1, 0]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.215, 0.11], sideOffset: [0, 0.205, 0.09], lowered: [0, 0.18, 0.12] },
    reach: [{ hand: 1, on: "prop", at: [0.06, 0.06, 0] }, { hand: 0, on: "prop", at: [-0.06, 0.06, 0] }],
    cycle: { beats: [["reach", 0.7], ["hang", 1.2], ["settle", 0.6], ["hold", 0.9]] },
    simple: simple(null, both(-1.85), both(0.28), { prop: { at: [0, 0.31, 0.145], walking: [0, 0.17, 0.145], move: [0, 0.04, 0] } }),
  },
  household_choose_outfit: {
    pose: pose([0, 0, 0], [0.04, 0.2, 0], [[-1.0, 0], [-1.0, 0]], [-0.7, -0.7]),
    prop: { hand: null, offset: [0, 0.22, 0.105] },
    reach: [{ hand: 1, on: "prop", at: [0.06, 0.06, 0] }, { hand: 0, on: "prop", at: [-0.06, 0.06, 0] }],
    cycle: { beats: [["ponder", 2.4], ["hold", 1]] },
    simple: simple(null, both(-1.85), both(0.28), { prop: { at: [0, 0.31, 0.145], walking: [0, 0.17, 0.145], move: [0, 0.04, 0] } }),
  },
  household_fold: {
    pose: pose([0.16, 0, 0], [0.3, 0, 0], [[-0.55, 0], [-0.55, 0]], [-0.8, -0.8]),
    prop: { hand: null, offset: [0, 0.165, 0.1] },
    reach: [{ hand: 1, on: "prop", at: [0.06, 0.02, 0] }, { hand: 0, on: "prop", at: [-0.06, 0.02, 0] }],
    cycle: { beats: [["fold", 2.2], ["hold", 0.8]] },
    simple: simple(null, both(-1.05), both(0.28), { prop: { at: [0, 0.17, 0.145], move: [0, 0.04, 0], spin: [0.7, 0, 0] } }),
  },
  household_load: {
    pose: pose([0.3, 0, 0], [0.24, 0, 0], [[-0.7, 0], [-0.7, 0]], [-0.4, -0.4], { crouch: 0.01 }),
    prop: { hand: null, offset: [0, 0.15, 0.11] },
    reach: [{ hand: 1, on: "prop", at: [0.075, 0.02, 0] }, { hand: 0, on: "prop", at: [-0.075, 0.02, 0] }],
    cycle: { beats: [["tidy", 1.4], ["hold", 1]] },
    simple: simple(null, both(-1.05), both(0.28), { prop: { at: [0, 0.17, 0.145], move: [0, 0.04, 0] } }),
  },
  household_store: {
    pose: pose([0.02, 0, 0], [0.08, -0.3, 0], [[-1.1, 0], [-1.1, 0]], [-0.5, -0.5]),
    prop: { hand: null, offset: [0, 0.19, 0.11], lowered: [0, 0.175, 0.105] },
    reach: [{ hand: 1, on: "prop", at: [0.075, 0.02, 0] }, { hand: 0, on: "prop", at: [-0.075, 0.02, 0] }],
    cycle: { beats: [["reach", 0.6], ["tidy", 1.2], ["settle", 0.6], ["hold", 1]] },
    simple: simple(null, both(-1.05), both(0.28), { prop: { at: [0, 0.17, 0.145], move: [0, 0.04, 0] } }),
  },
  household_collect: {
    pose: pose([0.12, 0, 0], [0.1, 0.25, 0], [[-0.6, 0], [-0.6, 0]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.17, 0.11] },
    reach: [{ hand: 1, on: "prop", at: [0.075, 0.02, 0] }, { hand: 0, on: "prop", at: [-0.075, 0.02, 0] }],
    cycle: { beats: [["watch", 2.4], ["hold", 1]] },
    simple: simple(null, both(-1.05), both(0.28), { prop: { at: [0, 0.17, 0.145], move: [0, 0.04, 0] } }),
  },
  // Cooking: both hands on the pan's handles, the right one stirring now and then.
  // The dish stays where the older motion puts it (propShift is added to that), turned so a pan's
  // handle points to the right hand instead of into the chest, and its toss tips it less (propTip).
  // The right hand holds the handle end (the near rim for dishes without one), the left the far side.
  // Nothing on the stove yet (MOT-11): a bowl in both hands while one looks about, stirs and tastes.
  browse_kitchen: {
    browse: true,
    pose: pose([0.08, 0, 0], [0.03, 0, 0], [[-0.6, 0], [-0.6, 0]], [-0.9, -0.9]),
    prop: { hand: null, offset: [0, 0.165, 0.1] },
    reach: [{ hand: 1, on: "prop", at: [0.052, 0, 0] }, { hand: 0, on: "prop", at: [-0.052, 0, 0] }],
    cycle: { beats: [["ponder", 2.2], ["watch", 1.8], ["hold", 1]] },
    simple: simple(null, both(-0.9), both(0.2), { prop: { at: [0, 0.165, 0.1] } }),
  },
  cook: {
    pose: pose([0.04, 0, 0], [0.02, 0, 0], [[-0.9, 0], [-0.9, 0]], [-0.4, -0.4]),
    propShift: [0, 0, 0],
    // Keep the handle within reach on both sides while lifting the dish into view.
    leftShift: [-0.045, 0.04, -0.018],
    rightShift: [0.005, 0.04, -0.018],
    propYaw: -1,
    propTip: 0.5,
    reach: [{ hand: 1, on: "prop", at: [0, 0.005, -0.13] }, { hand: 0, on: "prop", at: [-0.075, 0.01, 0] }],
    cycle: { beats: [["stir", 2.6], ["hold", 1.1]] },
    simple: simple(null, both(-0.65), both(0.16), { rate: 2.8, shift: PAIR, free: true }),
  },
  // Peeking into the fridge: the near hand on the door, pulling it, bent in to look.
  peek_fridge: {
    pose: pose([0.18, 0, 0], [0.16, 0.1, 0], [[-0.15, 0], [-1.2, 0]], [-0.2, -0.4]),
    reach: [{ hand: 1, on: "work", at: [0.06, 0.27, 0.1], sideAt: [0.145, 0.27, 0.035] }],
    cycle: { beats: [["reach", 0.5], ["open", 1.2], ["settle", 0.5], ["hold", 1.4]] },
    simple: simple(0.3, [null, -1.2], [0, 0.08]),
  },
  // HA-06 (ACT-86): a step back and an arm toward the sensor.
  safety_look: { device: "point", pose: pose([-0.1, 0, 0], [0.04, -0.12, 0], [[-0.15, -0.18], [-1.45, 0.08]], [-0.35, -0.08]), cycle: { beats: [["hold", 3]] }, simple: simple(0.06, [null, -1.45], [0, 0.04]) },
  // HA-07 (ACT-87): crouched, a finger in the soil, then the head tipped to one side. The watering
  // can waits in the other hand; nothing is poured.
  check_soil: {
    device: "wonder",
    pose: pose([0.68, 0, 0], [0.04, 0, 0], [[-0.2, -0.12], [-0.9, 0]], [-0.3, -0.3], { crouch: 0.029 }),
    prop: { hand: 0, upright: true, offset: [0, -0.01, 0.055], rotation: [0, 0, 0] },
    reach: [{ hand: 1, on: "furniture", contact: "soil", at: [0.04, 0.13, 0.19] }],
    cycle: { beats: [["reach", 0.7], ["poke", 1.6], ["settle", 0.7], ["ponder", 1.6], ["hold", 0.6]], rest: "ponder" },
  },
  // HA-07 (ACT-88): a leaf lifted to look at, then both hands together in delight.
  plant_cheer: {
    device: "bloom", glad: true,
    pose: pose([0.1, 0, 0], [0.08, 0, 0], [[-0.9, 0.3], [-0.9, -0.3]], [-1.5, -1.5]),
    reach: [{ hand: 1, on: "furniture", contact: "leaf", at: [0.05, 0.22, 0.17] }],
    cycle: { beats: [["reach", 0.8], ["present", 1.4], ["settle", 0.8], ["hold", 2]] },
  },
  // HA-11 (ACT-92): a look along the board, one note taken off and folded in both hands.
  take_memo: {
    glad: true,
    pose: pose([0.06, 0, 0], [-0.04, 0, 0], [[-0.85, 0.22], [-0.9, -0.22]], [-1.45, -1.45]),
    prop: { hand: 1, upright: true, offset: [0, 0.008, 0.026], hidden: ["reach", "ponder"], fold: "fold" },
    reach: [{ hand: 1, on: "furniture", contact: "memo", at: [0.03, 0.31, 0.15] }],
    cycle: { rest: "fold", beats: [["reach", 0.8], ["ponder", 1.4], ["pull", 0.7], ["settle", 0.7], ["fold", 1.5], ["hold", 0.9]] },
    simple: simple(-0.06, [null, -1.45], [0, 0.08]),
  },
  // HA-12 (ACT-93): leaning in with the hands behind the back, the head following the needle.
  check_meter: {
    device: "gauge",
    pose: pose([0.2, 0, 0], [-0.1, 0, 0], [[0.32, 0.08], [0.32, -0.08]], [-0.35, -0.35]),
    cycle: { beats: [["hold", 5]] },
    simple: simple(0.18, [0.25, 0.25]),
  },
  // YARD-02 (ACT-98): crouched with the hands on the knees, looking down at the cat in the yard.
  watch_stray: {
    pose: pose([0.34, 0, 0], [0.18, 0, 0], [[-0.7, 0.05], [-0.7, -0.05]], [-0.35, -0.35], { crouch: 0.026 }),
    reach: [{ hand: 1, on: "self", at: [0.05, 0.15, 0.13] }],
    cycle: { beats: [["reach", 0.7], ["open", 1.1], ["poke", 1.4], ["settle", 0.6], ["hold", 1.2]] },
    simple: simple(0.3, both(-0.8), sides(0.06), { legs: -0.75 }),
  },
  // HA-08 (ACT-89): a hand fanning the face while the other pulls the collar away from the neck.
  stuffy: {
    device: "waft",
    pose: pose([-0.06, 0, 0], [-0.16, 0, 0.08], [[-0.55, 0.05], [-1.35, 0.12]], [-1.6, -1.55]),
    reach: [{ hand: 0, on: "self", at: [-0.025, 0.232, 0.085] }],
    cycle: { beats: [["reach", 0.4], ["fan", 2.6], ["tug", 1.6], ["settle", 0.4], ["hold", 0.6]] },
    simple: simple(-0.12, [null, -1.55], [0, 0.22], { rate: 9 }),
  },
  // HA-15. The still poses capture the most legible moment of each gesture.
  device_start: { device: "notice", pose: pose([0, 0.2, 0], [-0.22, 0.38, 0.08], [[-0.2, 0], [-0.4, 0]], [-0.1, -0.4]), cycle: { beats: [["hold", 3]] } },
  cooking_done: { device: "cheer", glad: true, pose: pose([-0.1, 0, 0], [-0.16, 0, 0], [[-2.25, -0.3], [-2.25, 0.3]], [-0.45, -0.45]), cycle: { beats: [["hold", 4]] } },
  await_finish: { device: "tap", pose: pose([0.26, 0, 0], [0.19, 0.1, 0], [[-0.45, 0], [-0.35, 0]], [-0.6, -0.35]), cycle: { beats: [["hold", 5]] } },
  wait_cooking: { device: "waft", pose: pose([0.28, 0, 0], [0.19, 0, 0], [[-0.36, 0], [-1.12, -0.16]], [-0.3, -1.25], { crouch: 0.019 }), cycle: { beats: [["hold", 6]] } },
  smell_coffee: { device: "inhale", pose: pose([0.12, 0, 0], [-0.28, 0, 0], [[-0.4, 0], [-0.52, 0]], [-0.75, -0.9]), cycle: { beats: [["hold", 6]] } },
  enjoy_mist: { device: "mist", pose: pose([0.08, 0, 0], [-0.06, 0, 0], [[-1.12, 0.1], [-1.12, -0.1]], [-1.64, -1.64]), cycle: { beats: [["hold", 5]] } },
  dance_together: { device: "dance", together: true, pose: pose([0, 0, 0.12], [-0.1, 0, 0.13], [[-1.38, 0], [-1.38, 0]], [-0.26, -0.26]), cycle: { beats: [["hold", 4]] } },
  watch_cover: { device: "shade", pose: pose([-0.06, 0, 0], [-0.28, 0.35, 0], [[-0.1, 0], [-1.68, -0.32]], [-0.1, -1.3]), cycle: { beats: [["hold", 4]] } },
  // HA-10 (ACT-90): soft music, so only the head and a toe keep time; the arms stay down.
  music_nod: { device: "nod", pose: pose([0.02, 0, 0], [0.04, 0, 0], [[-0.06, 0], [-0.06, 0]], [-0.18, -0.18]), cycle: { beats: [["hold", 4]] } },
  // HA-10 (ACT-91): leaning in toward the screen, then a fist clenched at the decisive moment.
  watch_game: { device: "clutch", pose: pose([0.16, 0, 0], [-0.08, 0, 0], [[-0.5, 0], [-0.55, 0]], [-0.95, -0.95]), cycle: { beats: [["hold", 5]] } },
  // Watching a machine run: bent in, hands on the knees, the head following the drum.
  watch_machine: {
    pose: pose([0.38, 0, 0], [0.12, 0, 0], [[-0.35, 0.1], [-0.35, -0.1]], [-0.15, -0.15], { crouch: 0.008 }),
    cycle: { beats: [["watch", 4]] },
    simple: simple(0.3),
  },
  // Watering a plant: the can held out low in the right hand and tipped over the pot.
  water_plant: {
    pose: pose([0.2, 0, 0], [0.3, 0, 0], [[-0.2, 0.05], [-0.9, 0]], [-0.3, -0.3], { crouch: 0.008 }),
    prop: { hand: 1, upright: true, offset: [0, -0.01, 0.055], rotation: [0.35, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.05, 0.16, 0.13] }],
    cycle: { beats: [["reach", 0.5], ["sprinkle", 1.5], ["settle", 0.5], ["hold", 1]] },
  },
  // Board games at the table (seated): a console held in both hands, a piece moved on the board, a
  // hand on the chin, gathering the pieces, cheering and slumping.
  shared_console: {
    pose: pose([0.1, 0, 0], [0.22, 0, 0], [[-0.6, 0], [-0.6, 0]], [-0.9, -0.9]),
    prop: { hand: null, offset: [0, 0.2, 0.085] },
    reach: [{ hand: 1, on: "prop", at: [0.066, -0.01, -0.012] }, { hand: 0, on: "prop", at: [-0.066, -0.01, -0.012] }],
    cycle: { beats: [["thumb", 3], ["hold", 0.8]] },
    simple: simple(null, both(-1.12), sides(0.09), { busy: true, prop: { at: [0, 0.16, 0.12], move: [0, 0.006, 0], spin: [0, 0, 0.09] } }),
  },
  shared_move: {
    pose: pose([0.22, 0, 0], [0.3, 0, 0], [[-0.3, 0.05], [-0.9, 0]], [-0.4, -0.5]),
    reach: [{ hand: 1, on: "self", at: [0.03, 0.18, 0.09] }],
    cycle: { beats: [["reach", 0.6], ["place", 0.8], ["settle", 0.6], ["hold", 1.4]] },
    simple: simple(0.28, [-0.72, -1.52], [0, 0.23], { busy: true }),
  },
  shared_think: {
    pose: pose([0.06, 0, 0], [0.14, 0.15, 0.08], [[-0.25, 0], [-1.2, 0]], [-0.4, -1.9]),
    reach: [{ hand: 1, on: "self", at: [0.025, 0.272, 0.085] }],
    cycle: { beats: [["ponder", 3], ["hold", 1]] },
    simple: simple(0.28, [-0.5, -2.1], null, { busy: true }),
  },
  // Lost in thought on one's feet (CHOICE-05): the hand of shared_think, without a board to bend to.
  muse: {
    pose: pose([0.06, 0, 0], [0.14, 0.15, 0.08], [[-0.25, 0], [-1.2, 0]], [-0.4, -1.9]),
    upright: true,
    reach: [{ hand: 1, on: "self", at: [0.025, 0.272, 0.085] }],
    cycle: { beats: [["ponder", 3], ["hold", 1]] },
    simple: simple(0.28, [-0.5, -2.1], null, { busy: true }),
  },
  shared_clear: {
    pose: pose([0.26, 0, 0], [0.32, 0, 0], [[-0.6, 0], [-0.6, 0]], [-0.5, -0.5]),
    prop: { hand: null, offset: [0, 0.21, 0.125] },
    reach: [{ hand: 1, on: "prop", at: [0.05, -0.042, 0] }, { hand: 0, on: "prop", at: [-0.05, -0.042, 0] }],
    cycle: { beats: [["scrub", 2], ["hold", 0.8]] },
    simple: simple(0.28, both(-1.22), both(0.18), { busy: true, prop: { at: [0, 0.23, 0.145], move: [0, 0, 0.035] } }),
  },
  shared_win: {
    pose: pose([-0.1, 0, 0], [-0.25, 0, 0], [[-2.6, -0.3], [-2.6, 0.3]], [-0.3, -0.3]),
    cycle: { beats: [["cheer", 2], ["hold", 0.6]] },
    simple: simple(null, both(-1.3), null, { busy: true, cheer: [0.48, 0.31, 12] }),
  },
  shared_lose: {
    pose: pose([0.3, 0, 0], [0.35, 0, 0.1], [[-0.1, 0.05], [-0.1, -0.05]], [-0.2, -0.2]),
    cycle: { beats: [["sigh", 2.5], ["hold", 1.5]] },
    simple: simple(0.48, both(-0.18), null, { busy: true }),
  },
  // Hobbies: both hands on the piano keys, the guitar held across the body, the brush at the
  // canvas, a hand dipped in the tank, food or seeds shaken out of a box, the watering can, a
  // fruit picked, and dancing to music.
  household_piano: {
    pose: pose([0.12, 0, 0], [0.2, 0, 0], [[-0.7, 0], [-0.7, 0]], [-0.7, -0.7]),
    reach: [{ hand: 1, on: "self", at: [0.05, 0.2, 0.085] }, { hand: 0, on: "self", at: [-0.05, 0.2, 0.085] }],
    cycle: { beats: [["keys", 3.5], ["hold", 0.7]] },
    simple: simple(null, both(-1.48), both(0.13), { rate: 8, shift: [0, 3], phaseless: true, busy: true }),
  },
  household_guitar: {
    pose: pose([0.04, 0, 0], [0.22, -0.2, 0], [[-0.9, 0.2], [-1.3, -0.1]], [-1.2, -0.7]),
    prop: { hand: null, offset: [0, 0.19, 0.1], rotation: [0, 0, 0.38] },
    reach: [{ hand: 1, on: "prop", at: [0.12, 0, 0.016] }, { hand: 0, on: "prop", at: [-0.05, 0, 0.04] }],
    cycle: { beats: [["strum", 2.6], ["hold", 0.9]] },
    simple: simple(null, [-0.9, -1.42], [0.42, 0], { busy: true, prop: { at: [0, 0.19, 0.122], turn: [0, 0, 0.38] } }),
  },
  household_paint: {
    pose: pose([0.02, 0, 0], [0.02, 0, 0], [[-0.3, 0.1], [-1.5, 0.1]], [-0.9, -0.6]),
    prop: { hand: null, offset: [0.02, 0.2, 0.1], rotation: [0, 0.6, 0] },
    reach: [{ hand: 1, on: "prop", at: [0.08, -0.006, 0.015] }],
    cycle: { beats: [["daub", 2.8], ["hold", 1]] },
    simple: simple(null, both(-1.12), both(0.24), { busy: true, prop: { at: [0, 0.23, 0.15], move: [0.04, 0.035, 0] } }),
  },
  household_clean_tank: {
    pose: pose([0.3, 0, 0], [0.26, 0, 0], [[-0.25, 0.05], [-1.0, 0]], [-0.3, -0.5]),
    prop: { hand: 1, upright: true, offset: [0, -0.01, 0.025] },
    reach: [{ hand: 1, on: "self", at: [0.05, 0.22, 0.11] }],
    cycle: { beats: [["scrub", 2.4], ["hold", 0.8]] },
    simple: simple(null, both(-1.12), both(0.24), { busy: true, prop: { at: [0, 0.23, 0.15], move: [0.04, 0.035, 0] } }),
  },
  household_feed_fish: {
    pose: pose([0.04, 0, 0], [0.3, -0.15, 0], [[-0.2, 0.05], [-1.3, 0]], [-0.3, -0.8]),
    prop: { hand: 1, upright: true, offset: [0, -0.005, 0.03], rotation: [0.8, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.05, 0.27, 0.095] }],
    cycle: { beats: [["reach", 0.5], ["sprinkle", 1.2], ["settle", 0.5], ["hold", 1.2]] },
    simple: simple(null, both(-1.12), both(0.24), { busy: true }),
  },
  household_sow: {
    pose: pose([0.4, 0, 0], [0.18, 0, 0], [[-0.4, 0], [-0.75, 0]], [-0.3, -0.4], { crouch: 0.02 }),
    prop: { hand: 1, upright: true, offset: [0, -0.005, 0.03], rotation: [0.6, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.04, 0.16, 0.1] }],
    cycle: { beats: [["reach", 0.5], ["sprinkle", 1.3], ["settle", 0.5], ["hold", 1]] },
    simple: simple(null, both(-1.12), both(0.24), { busy: true }),
  },
  household_water: {
    pose: pose([0.12, 0, 0], [0.28, 0, 0], [[-0.2, 0.05], [-1.05, 0]], [-0.3, -0.3]),
    prop: { hand: 1, upright: true, offset: [0, -0.01, 0.055], rotation: [0.45, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.05, 0.19, 0.11] }],
    cycle: { beats: [["reach", 0.5], ["sprinkle", 1.6], ["settle", 0.5], ["hold", 1]] },
    simple: simple(null, both(-1.12), both(0.24), { busy: true }),
  },
  household_harvest: {
    pose: pose([0.18, 0, 0], [0.04, 0, 0], [[-0.3, 0.05], [-1.7, 0]], [-0.4, -0.5]),
    prop: { hand: 1, upright: true, offset: [0.01, -0.005, 0.045] },
    reach: [{ hand: 1, on: "self", at: [0.075, 0.26, 0.095] }],
    cycle: { beats: [["reach", 0.6], ["pull", 1], ["settle", 0.6], ["hold", 1]] },
    simple: simple(null, both(-1.12), both(0.24), { busy: true }),
  },
  household_music: {
    pose: pose([-0.05, 0, 0], [-0.08, 0, 0.1], [[-0.7, -0.2], [-0.7, 0.2]], [-1.2, -1.2]),
    // A hand sets the tone arm on the record, then the resident keeps time.
    reach: [{ hand: 1, on: "furniture", contact: "arm", at: [0.035, 0.2, 0.09] }],
    cycle: { beats: [["reach", 0.7], ["dial", 0.9], ["settle", 0.7], ["dance", 3], ["hold", 0.5]], rest: "dance" },
    simple: simple(null, both(-0.5), both(0.35), { rate: 2.8, shift: PAIR, busy: true, sway: [0.09, 2.8] }),
  },
  // O-10 pastimes: a comic held in one hand while the other turns its pages, then a good laugh; the
  // focus wheel, an eye to the telescope and up at the sky, an arm toward a star; scissors along the
  // cloth, both hands feeding it under the needle, and the finished pouch held up.
  household_comic: {
    pose: pose([0.04, 0, 0], [0.24, 0, 0], [[-0.9, 0], [-0.75, -0.05]], [-0.7, -0.75]),
    prop: { hand: null, offset: [0, 0.185, 0.112], rotation: [0.6, 0, 0] },
    reach: [{ hand: 0, on: "prop", at: [-0.05, -0.04, -0.006] }],
    cycle: { beats: [["leaf", 0.9], ["hold", 2.6]] },
    simple: simple(0.24, both(-0.9), [0, 0.2], { busy: true, prop: { at: [0, 0.19, 0.15], turn: [0.6, 0, 0] } }),
  },
  household_comic_laugh: {
    pose: pose([-0.12, 0, 0], [-0.22, 0, 0.16], [[-0.8, 0], [-0.8, 0]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.17, 0.112], rotation: [0.75, 0, 0] },
    reach: [{ hand: 1, on: "prop", at: [0.05, -0.04, -0.006] }, { hand: 0, on: "prop", at: [-0.05, -0.04, -0.006] }],
    cycle: { beats: [["laugh", 1.6], ["hold", 1.1]] },
    glad: true,
    simple: simple(-0.08, both(-0.8), null, { busy: true, prop: { at: [0, 0.17, 0.15], turn: [0.75, 0, 0] }, sway: [0.03, 9] }),
  },
  household_focus_scope: {
    pose: pose([0.08, 0, 0], [-0.04, 0, 0], [[-1.0, 0], [-1.0, 0]], [-0.6, -0.6]),
    reach: [{ hand: 1, on: "furniture", contact: "focus", at: [0.048, 0.25, 0.08] }, { hand: 0, on: "furniture", contact: "grip", at: [-0.048, 0.25, 0.08] }],
    upright: true,
    cycle: { beats: [["dial", 2.4], ["hold", 0.8]] },
    simple: simple(0.05, both(-1.4), [0, 0.12], { rate: 3, busy: true }),
  },
  household_stargaze: {
    pose: pose([-0.02, 0, 0], [-0.26, 0, 0], [[-0.25, 0], [-0.25, 0]], [-0.3, -0.3]),
    reach: [{ hand: 1, on: "furniture", contact: "focus", at: [0.048, 0.25, 0.08] }, { hand: 0, on: "furniture", contact: "grip", at: [-0.048, 0.25, 0.08] }],
    upright: true,
    cycle: { beats: [["reach", 0.6], ["peer", 3], ["settle", 0.6], ["hold", 1.4]] },
    simple: simple(-0.2, both(-1.1), both(0.08), { rate: 1.2, busy: true }),
  },
  household_point_star: {
    pose: pose([-0.06, 0, 0], [-0.28, 0.15, 0], [[-0.15, 0], [-0.5, 0.3]], [-0.2, -0.15]),
    cycle: { beats: [["skyward", 2.4], ["hold", 0.8]] },
    glad: true,
    simple: simple(-0.28, [-0.15, -2.2], [0, 0.15], { rate: 2, busy: true }),
  },
  household_cut_cloth: {
    pose: pose([0.24, 0, 0], [0.28, 0, 0], [[-0.7, 0], [-0.8, 0]], [-0.4, -0.5]),
    prop: { hand: 1, upright: true, offset: [0, 0, 0.016], rotation: [0.12, -0.25, 0] },
    reach: [{ hand: 1, on: "furniture", contact: "cloth", at: [0.04, 0.2, 0.11], spread: 0.045 }, { hand: 0, on: "furniture", contact: "cloth", at: [-0.045, 0.2, 0.11], spread: -0.05 }],
    cycle: { beats: [["snip", 2.6], ["hold", 0.8]] },
    simple: simple(0.3, both(-1.1), [0, 0.15], { rate: 5, busy: true, prop: { at: [0.05, 0.19, 0.15] } }),
  },
  household_sew: {
    pose: pose([0.42, 0, 0], [0.1, 0, 0], [[-0.8, 0], [-0.8, 0]], [-0.5, -0.5]),
    reach: [{ hand: 1, on: "furniture", contact: "seam", at: [0.045, 0.2, 0.13], spread: 0.04 }, { hand: 0, on: "furniture", contact: "seam", at: [-0.045, 0.2, 0.13], spread: -0.04 }],
    cycle: { beats: [["feed", 3], ["hold", 0.6]] },
    simple: simple(0.3, both(-1.1), both(0.12), { rate: 2.4, busy: true }),
  },
  household_show_sewing: {
    pose: pose([-0.04, 0, 0], [-0.04, 0, 0.08], [[-0.7, 0], [-0.7, 0]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.225, 0.155], lowered: [0, 0.15, 0.13] },
    reach: [{ hand: 1, on: "prop", at: [0.05, -0.02, -0.018] }, { hand: 0, on: "prop", at: [-0.05, -0.02, -0.018] }],
    cycle: { beats: [["reach", 0.7], ["present", 1.6], ["settle", 0.7], ["hold", 0.6]] },
    glad: true,
    simple: simple(0, both(-1.2), both(0.15), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.16], move: [0, 0.02, 0], rate: 2 } }),
  },
  // Photography, the photo booth and the home theater: a hand on each side of the camera, a finger on
  // the shutter, the print in both hands; fingers up and a big paper heart for the booth, the strip
  // and the friend looking on; popcorn, a film followed from the edge of the seat, and applause.
  household_frame_shot: {
    pose: pose([0.1, 0, 0], [0.12, 0, 0.06], [[-1.0, 0], [-1.0, 0]], [-0.6, -0.6]),
    reach: [{ hand: 1, on: "furniture", contact: "focus", at: [0.04, 0.27, 0.12], spread: 0 }, { hand: 0, on: "furniture", contact: "grip", at: [-0.04, 0.27, 0.12], spread: 0 }],
    upright: true,
    cycle: { beats: [["dial", 2.4], ["hold", 0.9]] },
    simple: simple(0.1, both(-1.4), [0, 0.12], { rate: 3, busy: true }),
  },
  household_take_photo: {
    pose: pose([0.04, 0, 0], [-0.02, 0, 0], [[-1.0, 0], [-2.3, 0.15]], [-0.6, -0.35]),
    reach: [{ hand: 1, on: "furniture", contact: "shutter", at: [0.03, 0.3, 0.12] }, { hand: 0, on: "furniture", contact: "grip", at: [-0.04, 0.27, 0.12] }],
    upright: true,
    cycle: { beats: [["reach", 0.7], ["press", 1.2], ["settle", 0.7], ["hold", 1.2]] },
    simple: simple(0.12, both(-1.4), [0, 0.1], { rate: 6, busy: true }),
  },
  household_check_photo: {
    pose: pose([-0.08, 0, 0.04], [0.3, 0, 0.2], [[-0.8, 0], [-0.8, 0]], [-0.7, -0.7]),
    prop: { hand: null, offset: [0, 0.21, 0.13], rotation: [0.5, 0, 0], lowered: [0, 0.175, 0.125] },
    reach: [{ hand: 1, on: "prop", at: [0.04, -0.025, 0] }, { hand: 0, on: "prop", at: [-0.04, -0.025, 0] }],
    cycle: { beats: [["reach", 0.8], ["present", 1.8], ["settle", 0.8], ["hold", 0.8]] },
    glad: true,
    simple: simple(0.24, both(-1.1), both(0.1), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.16], turn: [0.5, 0, 0] } }),
  },
  shared_booth_pose: {
    pose: pose([-0.04, 0, 0.05], [-0.06, 0, 0.14], [[-0.15, -0.25], [-0.7, 0.1]], [-0.7, -1.3]),
    prop: { hand: 1, upright: true, offset: [0, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.15, 0.27, 0.085] }],
    upright: true,
    cycle: { beats: [["reach", 0.6], ["wiggle", 1.8], ["settle", 0.6], ["hold", 0.7]] },
    glad: true,
    simple: simple(-0.05, [-0.2, -2.1], [0, 0.12], { rate: 5, busy: true, prop: { at: [0.13, 0.3, 0.08] } }),
  },
  shared_booth_heart: {
    pose: pose([-0.04, 0, 0], [0.02, 0, 0], [[-0.8, 0], [-0.8, 0]], [-0.8, -0.8]),
    prop: { hand: null, offset: [0, 0.215, 0.145], lowered: [0, 0.175, 0.125] },
    reach: [{ hand: 1, on: "prop", at: [0.046, 0.004, -0.006] }, { hand: 0, on: "prop", at: [-0.046, 0.004, -0.006] }],
    cycle: { beats: [["reach", 0.8], ["bob", 2.2], ["settle", 0.8], ["hold", 0.4]] },
    glad: true,
    simple: simple(0, both(-1.2), null, { busy: true, sway: [0.05, 3], prop: { at: [0, 0.21, 0.16] } }),
  },
  shared_booth_print: {
    pose: pose([0.14, 0, -0.04], [0.16, 0, -0.18], [[-0.8, 0], [-0.8, 0]], [-0.7, -0.7]),
    prop: { hand: null, offset: [0, 0.21, 0.14], rotation: [0.45, 0, 0], lowered: [0, 0.175, 0.13] },
    reach: [{ hand: 1, on: "prop", at: [0.022, -0.03, 0] }, { hand: 0, on: "prop", at: [-0.022, -0.03, 0] }],
    held: true,
    cycle: { beats: [["reach", 0.7], ["present", 1.6], ["settle", 0.7], ["hold", 0.8]] },
    glad: true,
    simple: simple(0.24, both(-1.1), both(0.1), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.16], turn: [0.45, 0, 0] } }),
  },
  shared_booth_look: {
    pose: pose([0.12, 0.35, 0], [0.16, 0, 0], [[-0.2, 0], [-0.7, 0.05]], [-0.3, -0.6]),
    cycle: { beats: [["point", 1.6], ["laugh", 1], ["hold", 0.8]] },
    glad: true,
    simple: simple(0.16, [-0.2, -1.2], [0, 0.12], { busy: true }),
  },
  shared_popcorn: {
    pose: pose([0.02, 0, 0], [0.02, 0, 0], [[-0.6, 0], [-1.15, 0]], [-0.8, -1.8]),
    prop: { hand: null, offset: [-0.012, 0.2, 0.115] },
    reach: [{ hand: 0, on: "prop", at: [-0.036, -0.012, 0.004] }, { hand: 1, on: "prop", at: [0.03, 0.045, 0] }],
    cycle: { beats: [["reach", 0.7], ["rummage", 0.8], ["settle", 0.7], ["hold", 1.4]] },
    simple: simple(0, both(-1.1), [0, 0.3], { rate: 2.4, busy: true, prop: { at: [0, 0.18, 0.15] } }),
  },
  shared_popcorn_share: {
    pose: pose([0.06, -0.15, 0], [0.04, 0, 0], [[-0.8, -0.05], [-0.8, -0.05]], [-0.6, -0.8]),
    prop: { hand: null, offset: [-0.075, 0.21, 0.12], lowered: [-0.02, 0.2, 0.12] },
    reach: [{ hand: 0, on: "prop", at: [-0.036, -0.012, -0.006] }, { hand: 1, on: "prop", at: [0.036, -0.012, -0.006] }],
    cycle: { beats: [["reach", 0.8], ["present", 2.2], ["settle", 0.8], ["hold", 0.7]] },
    glad: true,
    simple: simple(0, both(-1.1), null, { busy: true, prop: { at: [-0.05, 0.19, 0.15] } }),
  },
  shared_popcorn_take: {
    pose: pose([0.06, 0, -0.14], [0.02, 0, 0.1], [[-0.35, 0], [-1.15, 0]], [-0.5, -1.85]),
    prop: { hand: 1, upright: true, offset: [0, 0.01, 0.014] },
    reach: [{ hand: 1, on: "self", at: [0.175, 0.23, 0.12] }],
    cycle: { beats: [["reach", 0.8], ["rummage", 0.7], ["settle", 0.8], ["hold", 1.2]] },
    glad: true,
    simple: simple(0, [-0.4, -1.4], [0, 0.4], { rate: 2.4, busy: true, prop: { at: [0.08, 0.22, 0.13] } }),
  },
  shared_movie: {
    pose: pose([0.04, 0, 0], [0.02, 0, 0], [[-0.55, 0.05], [-0.55, -0.05]], [-0.9, -0.9]),
    reach: [{ hand: 1, on: "self", at: [0.045, 0.165, 0.11] }, { hand: 0, on: "self", at: [-0.045, 0.165, 0.11] }],
    cycle: { beats: [["watch", 2.4], ["crane", 2.6], ["hold", 0.8]] },
    simple: simple(-0.04, both(-0.6), null, { busy: true }),
  },
  shared_movie_laugh: {
    pose: pose([-0.1, 0, 0], [-0.18, 0, 0.1], [[-0.6, 0.05], [-0.7, 0]], [-1.0, -0.9]),
    reach: [{ hand: 0, on: "self", at: [-0.03, 0.175, 0.085] }],
    cycle: { beats: [["laugh", 1.8], ["hold", 0.9]] },
    glad: true,
    simple: simple(-0.15, both(-0.7), both(0.08), { rate: 10, busy: true }),
  },
  shared_movie_scare: {
    pose: pose([-0.14, 0, 0], [0.1, 0.12, 0], [[-0.75, 0], [-0.75, 0]], [-1.5, -1.5]),
    reach: [{ hand: 1, on: "self", at: [0.055, 0.265, 0.1] }, { hand: 0, on: "self", at: [-0.055, 0.265, 0.1] }],
    cycle: { beats: [["reach", 0.4], ["shiver", 1.8], ["settle", 0.7], ["hold", 0.8]] },
    simple: simple(0.1, both(-1.9), sides(0.04), { rate: 16, busy: true }),
  },
  shared_movie_clap: {
    pose: pose([0.06, 0, 0], [-0.04, 0, 0], [[-0.9, 0], [-0.9, 0]], [-0.8, -0.8]),
    reach: [{ hand: 1, on: "self", at: [0.026, 0.23, 0.115] }, { hand: 0, on: "self", at: [-0.026, 0.23, 0.115] }],
    cycle: { beats: [["clap", 2.4], ["hold", 0.6]] },
    glad: true,
    simple: simple(0, both(-1.2), sides(0.14), { rate: 9, busy: true }),
  },
  // Darts, a puzzle, karaoke and headphones: the dart aimed at eye height and flung, the friend
  // looking on and the arms up for a bull's-eye; pieces sorted, fitted and held up to compare, hands
  // up when it is finished; a microphone, clapping along, a duet and a bow; the headphones held,
  // worn with a hand on the cup, and danced to.
  shared_dart_throw: {
    pose: pose([0.02, -0.25, 0], [0.02, 0, 0], [[-0.15, 0], [-1.35, 0]], [-0.3, -1.75]),
    prop: { hand: 1, upright: true, offset: [0, 0.006, 0.012] },
    reach: [{ hand: 1, on: "self", at: [0.125, 0.285, 0.1] }],
    upright: true,
    cycle: { beats: [["aim", 1.7], ["fling", 0.55], ["hold", 1.25]] },
    simple: simple(0, [-0.2, -1.8], [0, 0.4], { rate: 3, busy: true, prop: { at: [0.1, 0.28, 0.12] } }),
  },
  shared_dart_watch: {
    pose: pose([0.1, 0, 0], [-0.04, 0, 0.1], [[-0.5, 0], [-1.05, 0]], [-1.6, -1.75]),
    reach: [{ hand: 0, on: "self", at: [0.02, 0.2, 0.09] }],
    cycle: { beats: [["crane", 2], ["watch", 1.2], ["hold", 0.8]] },
    simple: simple(0, [-0.7, -1.6], null, { busy: true }),
  },
  shared_dart_bull: {
    pose: pose([-0.1, 0, 0], [-0.16, 0, 0], [[-0.4, 0.05], [-2.7, 0.2]], [-1.3, -0.3]),
    cycle: { beats: [["cheer", 1.8], ["hold", 0.8]] },
    glad: true,
    simple: simple(-0.1, [-0.4, -2.6], [0, 0.3], { rate: 8, busy: true }),
  },
  shared_puzzle_sort: {
    pose: pose([0.06, 0, 0], [0.26, 0, 0], [[-0.8, 0], [-0.8, 0]], [-0.5, -0.5]),
    upright: true,
    reach: [{ hand: 1, on: "self", at: [0.06, 0.18, 0.105] }, { hand: 0, on: "self", at: [-0.06, 0.18, 0.105] }],
    cycle: { beats: [["stir_pieces", 3], ["hold", 0.8]] },
    simple: simple(0.3, both(-1.0), both(0.2), { shift: ALT, busy: true }),
  },
  shared_puzzle_place: {
    pose: pose([0.1, 0, 0], [0.22, 0, 0.08], [[-0.5, 0], [-0.85, 0]], [-0.7, -1.2]),
    prop: { hand: 1, upright: true, offset: [0, -0.004, 0.018] },
    reach: [{ hand: 1, on: "self", at: [0.02, 0.19, 0.13] }],
    upright: true,
    cycle: { beats: [["reach", 0.7], ["rummage", 1], ["settle", 0.7], ["hold", 1.2]] },
    simple: simple(0.3, [-0.5, -1.3], [0, 0.25], { busy: true, prop: { at: [0.05, 0.2, 0.14] } }),
  },
  shared_puzzle_find: {
    pose: pose([0.04, 0, 0], [0.1, 0.1, -0.14], [[-0.45, 0], [-1.3, 0]], [-0.8, -1.35]),
    prop: { hand: 1, upright: true, offset: [0, 0.01, 0.016], rotation: [1.2, 0, 0] },
    cycle: { beats: [["compare", 2.6], ["hold", 0.9]] },
    simple: simple(0.1, [-0.5, -1.7], [0, 0.2], { rate: 2, busy: true, prop: { at: [0.06, 0.26, 0.13] } }),
  },
  shared_puzzle_done: {
    pose: pose([-0.04, 0, 0], [0.04, 0, 0], [[-1.9, -0.15], [-1.9, 0.15]], [-0.9, -0.9]),
    cycle: { beats: [["cheer", 2], ["hold", 0.9]] },
    glad: true,
    simple: simple(0, both(-1.9), both(0.2), { rate: 8, busy: true }),
  },
  shared_karaoke_sing: {
    pose: pose([-0.06, 0, 0], [-0.14, 0, 0.08], [[-0.7, -0.35], [-1.1, 0]], [-0.5, -1.6]),
    prop: { hand: 1, upright: true, offset: [0, 0.02, 0.014], rotation: [-0.55, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.032, 0.212, 0.135] }],
    upright: true,
    cycle: { beats: [["croon", 4], ["hold", 0.6]] },
    simple: simple(-0.1, [-0.7, -1.6], [0.3, 0], { rate: 2.8, busy: true, prop: { at: [0.04, 0.24, 0.13] }, sway: [0.05, 2.8] }),
  },
  shared_karaoke_duet: {
    pose: pose([-0.1, 0, 0], [-0.2, 0, -0.06], [[-2.3, -0.3], [-1.1, 0]], [-0.4, -1.6]),
    prop: { hand: 1, upright: true, offset: [0, 0.02, 0.014], rotation: [-0.55, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.032, 0.212, 0.135] }],
    upright: true,
    cycle: { beats: [["belt", 4], ["hold", 0.4]] },
    glad: true,
    simple: simple(-0.18, [-2.3, -1.6], [0.25, 0], { rate: 2.8, busy: true, prop: { at: [0.04, 0.24, 0.13] }, sway: [0.07, 2.8] }),
  },
  shared_karaoke_clap: {
    pose: pose([0.02, 0, 0.04], [0, 0, 0.1], [[-1.15, 0], [-1.15, 0]], [-0.7, -0.7]),
    reach: [{ hand: 1, on: "self", at: [0.03, 0.245, 0.115] }, { hand: 0, on: "self", at: [-0.03, 0.245, 0.115] }],
    upright: true,
    cycle: { beats: [["beat", 3.6], ["hold", 0.4]] },
    glad: true,
    simple: simple(0, both(-1.4), sides(0.14), { rate: 5.6, busy: true, sway: [0.05, 2.8] }),
  },
  shared_karaoke_bow: {
    pose: pose([0.05, 0, 0], [0.05, 0, 0], [[0.05, -0.05], [-0.6, 0]], [-0.1, -1.5]),
    reach: [{ hand: 1, on: "self", at: [0.005, 0.185, 0.085] }],
    upright: true,
    cycle: { beats: [["bow", 2.2], ["hold", 1.2]] },
    glad: true,
    simple: simple(0.25, [0, -0.9], null, { busy: true }),
  },
  household_headphones_pick: {
    pose: pose([0.06, 0, 0], [0.42, 0, 0], [[-0.8, -0.1], [-0.8, 0.1]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.175, 0.17], lowered: [0, 0.145, 0.155], rotation: [-0.5, 0, 0] },
    reach: [{ hand: 1, on: "prop", at: [0.094, 0.05, -0.004] }, { hand: 0, on: "prop", at: [-0.094, 0.05, -0.004] }],
    cycle: { beats: [["reach", 1], ["present", 1.4], ["settle", 1], ["hold", 0.6]] },
    simple: simple(0.25, both(-1.2), both(0.1), { rate: 2, busy: true, prop: { at: [0, 0.18, 0.18] } }),
  },
  household_headphones: {
    pose: pose([0, 0, 0], [0.12, 0.1, 0.1], [[-0.1, 0], [-1.9, 0.15]], [-0.2, -1.9]),
    prop: { hand: "head", offset: [0, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.125, 0.3, 0.02] }],
    upright: true,
    cycle: { beats: [["sway", 4], ["hold", 0.6]] },
    glad: true,
    simple: simple(0.12, [-0.1, -2.2], [0.1, 0], { rate: 3, busy: true, sway: [0.05, 3], prop: { at: [0, 0.18, 0.18] } }),
  },
  household_headphones_groove: {
    pose: pose([0.04, 0, 0], [0.04, 0, -0.08], [[-0.95, -0.3], [-0.95, 0.3]], [-1.35, -1.35]),
    prop: { hand: "head", offset: [0, 0, 0] },
    cycle: { beats: [["dance", 3.4], ["hold", 0.4]] },
    glad: true,
    simple: simple(0.05, both(-0.9), both(0.4), { rate: 2.8, shift: PAIR, busy: true, sway: [0.09, 2.8], prop: { at: [0, 0.18, 0.18] } }),
  },
  // Treats: a hand down in the freezer while the other rests on its edge, licking a cone; one hand on
  // the blender's lid and the other on its button, juice through a straw; a plate scraped into the bin.
  household_pick_ice_cream: {
    pose: pose([0.36, 0, 0], [0.2, 0.12, 0], [[-0.8, -0.05], [-0.9, 0]], [-0.5, -0.4]),
    reach: [{ hand: 1, on: "furniture", contact: "tub", at: [0.04, 0.24, 0.16], spread: 0.03 }, { hand: 0, on: "furniture", contact: "edge", at: [-0.07, 0.26, 0.1], spread: 0 }],
    cycle: { beats: [["reach", 0.8], ["rummage", 1.6], ["settle", 0.8], ["hold", 1]] },
    simple: simple(0.3, [-0.9, -1.3], [0, 0.2], { rate: 3, busy: true }),
  },
  household_ice_cream: {
    pose: pose([0, 0, 0], [0.02, 0, -0.1], [[-0.15, 0.05], [-1.3, 0]], [-0.25, -1.3]),
    prop: { hand: 1, upright: true, offset: [0, 0.008, 0.045] },
    reach: [{ hand: 1, on: "self", at: [0.055, 0.19, 0.15] }],
    cycle: { beats: [["reach", 0.7], ["lick", 1.8], ["settle", 0.7], ["hold", 1]] },
    glad: true,
    simple: simple(0, [-0.2, -1.5], [0, 0.12], { rate: 3, busy: true, prop: { at: [0, 0.17, 0.16] } }),
  },
  household_blend: {
    pose: pose([0.1, 0, 0], [0.16, 0, -0.08], [[-1.0, 0], [-1.2, 0]], [-0.6, -0.5]),
    reach: [{ hand: 1, on: "furniture", contact: "lid", at: [0.02, 0.35, 0.14] }, { hand: 0, on: "furniture", contact: "button", at: [-0.03, 0.23, 0.1] }],
    cycle: { beats: [["whirr", 2.6], ["hold", 0.7]] },
    simple: simple(0.16, [-1.0, -1.4], both(0.04), { rate: 17, busy: true }),
  },
  household_juice: {
    pose: pose([-0.04, 0, 0.03], [0.14, 0, 0.18], [[-0.8, 0], [-0.8, 0]], [-0.8, -0.8]),
    prop: { hand: null, offset: [0, 0.205, 0.14], lowered: [0, 0.165, 0.14] },
    reach: [{ hand: 1, on: "prop", at: [0.03, -0.008, 0] }, { hand: 0, on: "prop", at: [-0.03, -0.008, 0] }],
    cycle: { beats: [["reach", 0.8], ["slurp", 1.8], ["settle", 0.8], ["hold", 1.2]] },
    glad: true,
    simple: simple(0.12, both(-1.1), both(0.08), { rate: 2, busy: true, prop: { at: [0, 0.17, 0.16] } }),
  },
  household_scrape_plate: {
    pose: pose([0.2, 0, 0], [0.34, -0.1, 0.16], [[-0.7, 0], [-0.45, 0.05]], [-0.5, -0.5]),
    prop: { hand: null, offset: [-0.02, 0.19, 0.15], rotation: [0.5, 0, -0.35] },
    reach: [{ hand: 0, on: "prop", at: [-0.046, 0, 0] }, { hand: 1, on: "prop", at: [0.03, 0.022, 0] }],
    cycle: { beats: [["reach", 0.5], ["scrape", 1.8], ["settle", 0.5], ["hold", 0.6]] },
    simple: simple(0.32, [-1.0, -1.1], [0, 0.22], { rate: 6, busy: true, prop: { at: [0, 0.18, 0.15], turn: [0.5, 0, 0] } }),
  },
  // Housework: a shirt smoothed on the board, ironed with the hand on the moving iron and held up; a
  // cloth taken from the cabinet, rubbed over furniture and folded away; both hands deep in a box, then
  // an old bear held up; the dustbin pulled out of a robot vacuum and shaken out.
  household_lay_shirt: {
    pose: pose([0.22, 0, 0], [0.36, 0.2, 0], [[-1.0, 0], [-1.0, 0]], [-0.3, -0.3]),
    reach: [{ hand: 1, on: "furniture", contact: "board", at: [0.045, 0.2, 0.13], spread: 0.045 }, { hand: 0, on: "furniture", contact: "board", at: [-0.045, 0.2, 0.13], spread: -0.045 }],
    cycle: { beats: [["reach", 0.6], ["smooth_out", 2.4], ["settle", 0.6], ["hold", 0.8]] },
    simple: simple(0.26, both(-1.15), both(0.12), { rate: 2.6, shift: ALT, busy: true }),
  },
  household_iron: {
    pose: pose([0.18, 0, 0], [0.3, 0, 0], [[-0.7, 0], [-0.9, 0]], [-0.5, -0.6]),
    reach: [{ hand: 1, on: "furniture", contact: "iron", at: [0.04, 0.23, 0.13] }, { hand: 0, on: "furniture", contact: "hem", at: [-0.07, 0.2, 0.12] }],
    cycle: { beats: [["press_down", 4], ["hold", 0.5]] },
    simple: simple(0.3, [-1.0, -1.25], [0, 0.2], { rate: 1.6, busy: true }),
  },
  household_show_shirt: {
    pose: pose([-0.04, 0, 0], [0, 0, 0.1], [[-1.1, 0], [-1.1, 0]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.2, 0.125], lowered: [0, 0.18, 0.12] },
    reach: [{ hand: 1, on: "prop", at: [0.05, 0.03, 0] }, { hand: 0, on: "prop", at: [-0.05, 0.03, 0] }],
    cycle: { beats: [["reach", 0.7], ["present", 1.8], ["settle", 0.7], ["hold", 0.8]] },
    glad: true,
    simple: simple(0, both(-1.4), both(0.08), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.15] } }),
  },
  household_take_cloth: {
    pose: pose([0.12, 0, 0], [0.24, 0, 0], [[-0.3, 0], [-0.9, 0]], [-0.4, -0.5]),
    reach: [{ hand: 1, on: "furniture", contact: "cloth", at: [0.04, 0.21, 0.13] }],
    cycle: { beats: [["reach", 0.7], ["rummage", 1.2], ["settle", 0.7], ["hold", 0.9]] },
    simple: simple(0.24, [-0.3, -1.2], [0, 0.15], { rate: 3, busy: true }),
  },
  household_wipe: {
    pose: pose([0.22, 0, 0], [0.34, -0.18, 0], [[-0.2, -0.05], [-0.9, 0]], [-0.4, -0.6]),
    prop: { hand: 1, upright: true, offset: [0, -0.012, 0.012] },
    reach: [{ hand: 1, on: "furniture", contact: "wipe", at: [0.03, 0.21, 0.14] }],
    cycle: { beats: [["reach", 0.4], ["polish", 2.8], ["settle", 0.4], ["hold", 0.6]] },
    simple: simple(0.26, [-0.2, -1.2], [0, 0.25], { rate: 5, busy: true, prop: { at: [0.05, 0.19, 0.15] } }),
  },
  household_return_cloth: {
    pose: pose([0.02, 0, 0], [0.3, 0, 0.08], [[-0.98, 0], [-0.98, 0]], [-0.8, -0.8]),
    prop: { hand: null, offset: [0, 0.185, 0.115] },
    reach: [{ hand: 1, on: "prop", at: [0.034, 0, 0] }, { hand: 0, on: "prop", at: [-0.034, 0, 0] }],
    cycle: { beats: [["reach", 0.7], ["tidy", 1.4], ["settle", 0.7], ["hold", 0.8]] },
    simple: simple(0.3, both(-1.05), both(0.2), { busy: true, prop: { at: [0, 0.18, 0.145], spin: [0.5, 0, 0] } }),
  },
  household_search_box: {
    pose: pose([0.42, 0, 0], [0.24, 0.1, 0], [[-0.8, 0], [-0.9, 0]], [-0.3, -0.3]),
    reach: [{ hand: 1, on: "furniture", contact: "inside", at: [0.04, 0.15, 0.15], spread: 0.04 }, { hand: 0, on: "furniture", contact: "inside", at: [-0.04, 0.15, 0.15], spread: -0.04 }],
    cycle: { beats: [["reach", 0.6], ["stir_pieces", 2.4], ["settle", 0.6], ["hold", 0.7]] },
    simple: simple(0.34, both(-1.0), both(0.2), { rate: 5, shift: ALT, busy: true }),
  },
  household_found_item: {
    pose: pose([-0.04, 0, 0], [0.04, 0, -0.12], [[-1.1, 0], [-1.1, 0]], [-0.8, -0.8]),
    prop: { hand: null, offset: [0, 0.21, 0.14], lowered: [0, 0.18, 0.135], rotation: [0, 2.6, 0] },
    reach: [{ hand: 1, on: "prop", at: [-0.034, -0.012, 0] }, { hand: 0, on: "prop", at: [0.034, -0.012, 0] }],
    cycle: { beats: [["reach", 0.7], ["present", 1.8], ["settle", 0.7], ["hold", 0.9]] },
    glad: true,
    simple: simple(0, both(-1.4), both(0.08), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.15] } }),
  },
  household_take_dustbin: {
    pose: pose([0.4, 0, 0], [0.32, 0, 0.1], [[-0.75, 0], [-0.75, 0]], [-0.75, -0.75], { crouch: 0.026 }),
    reach: [{ hand: 1, on: "furniture", contact: "dustbin", at: [0.03, 0.06, 0.18], spread: 0.024 }, { hand: 0, on: "furniture", contact: "dustbin", at: [-0.03, 0.06, 0.18], spread: -0.024 }],
    cycle: { beats: [["reach", 0.7], ["tug", 1.6], ["settle", 0.6], ["hold", 0.8]] },
    simple: simple(0.34, both(-1.05), sides(0.06), { legs: -0.75, busy: true }),
  },
  // Crouched at the litter box: the scoop goes through the sand with the right hand.
  household_scoop_litter: {
    pose: pose([0.46, 0, 0], [0.22, -0.14, 0], [[-0.35, -0.08], [-0.85, 0]], [-0.7, -0.5], { crouch: 0.028 }),
    prop: { hand: 1, upright: true, offset: [0, -0.004, 0.012] },
    reach: [{ hand: 1, on: "furniture", contact: "sand", at: [0.03, 0.08, 0.17] }],
    cycle: { beats: [["reach", 0.5], ["polish", 2], ["settle", 0.6], ["hold", 0.6]] },
    simple: simple(0.4, [-0.25, -1.0], [0, 0.22], { rate: 3, busy: true, legs: -0.75, prop: { at: [0.05, 0.12, 0.17] } }),
  },
  // At the jar stand (O-12): the ladle goes round in the open jar with one hand on its rim, and one
  // bends over it to smell; then the lid put on with both hands, and pressed down.
  household_check_jars: {
    pose: pose([0.26, 0, 0], [0.3, 0, 0.05], [[-0.7, -0.05], [-0.9, 0]], [-0.6, -0.6]),
    prop: { hand: 1, upright: true, offset: [0, 0.004, 0.012], rotation: [-0.3, 0, 0.12] },
    reach: [{ hand: 1, on: "furniture", contact: "stir", at: [0.02, 0.23, 0.15] }, { hand: 0, on: "furniture", contact: "rim", at: [-0.045, 0.17, 0.14] }],
    cycle: { beats: [["reach", 1.2], ["ladle", 2.6], ["sniff", 1.6], ["ladle", 1.6], ["settle", 0.7], ["hold", 0.8]] },
    simple: simple(0.34, [-0.8, -1.1], [0, 0.14], { rate: 3, busy: true, prop: { at: [0.05, 0.2, 0.17] } }),
  },
  household_cover_jars: {
    pose: pose([0.38, 0, 0], [0.2, 0, -0.08], [[-1, 0.06], [-1, -0.06]], [-0.3, -0.3]),
    reach: [{ hand: 1, on: "furniture", contact: "lid", at: [0.035, 0.25, 0.14], spread: 0.045 }, { hand: 0, on: "furniture", contact: "lid", at: [-0.035, 0.25, 0.14], spread: -0.045 }],
    cycle: { beats: [["reach", 0.4], ["press_down", 2.8], ["settle", 0.8], ["skyward_look", 1.4], ["hold", 0.8]], rest: "skyward_look" },
    simple: simple(0.32, both(-1.0), both(0.08), { rate: 2, busy: true }),
  },
  household_empty_dustbin: {
    pose: pose([0.24, 0, 0], [0.3, 0, 0.08], [[-0.7, 0], [-0.7, 0]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.19, 0.135], rotation: [0.5, 0, -0.5] },
    reach: [{ hand: 1, on: "prop", at: [0.05, 0, 0] }, { hand: 0, on: "prop", at: [-0.05, 0, 0] }],
    cycle: { beats: [["reach", 0.5], ["shake_out", 1.8], ["settle", 0.5], ["hold", 0.7]] },
    simple: simple(0.3, both(-1.1), both(0.1), { rate: 9, busy: true, prop: { at: [0, 0.19, 0.15], turn: [0.5, 0, -0.5] } }),
  },
  // Kimjang, kneeling on the mat across from each other: salt over a cabbage and seasoning mixed by
  // hand, both rubbing it between the leaves and looking up at the friend, a piece held out and
  // tasted (on one clock, so the mouth meets the hand), cabbages pressed into the box; then all
  // washed up and the box put into the refrigerator, standing.
  shared_kimjang_salt: {
    pose: pose([0.12, 0, 0], [0.3, 0, 0], [[-0.8, 0], [-0.9, 0]], [-0.5, -0.9], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.012, 0.215, 0.112] }, { hand: 0, on: "self", at: [-0.05, 0.158, 0.105] }],
    cycle: { beats: [["reach", 0.5], ["salt", 2.4], ["look_up", 1.2], ["settle", 0.5], ["hold", 0.5]] },
    simple: simple(0.3, [-0.9, -1.4], [0, 0.2], { rate: 8, busy: true }),
  },
  shared_kimjang_season: {
    pose: pose([0.16, 0, 0], [0.34, 0, 0], [[-0.85, 0], [-0.85, 0]], [-0.5, -0.5], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.032, 0.146, 0.105] }, { hand: 0, on: "self", at: [-0.032, 0.146, 0.105] }],
    cycle: { beats: [["knead", 3.4], ["look_up", 1.2], ["hold", 0.5]] },
    simple: simple(0.32, both(-1.1), both(0.2), { rate: 4.2, shift: ALT, busy: true }),
  },
  shared_kimjang_rub: {
    pose: pose([0.18, 0, 0], [0.32, 0, 0.05], [[-0.85, 0], [-0.9, 0]], [-0.5, -0.6], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.012, 0.166, 0.122] }, { hand: 0, on: "self", at: [-0.05, 0.156, 0.108] }],
    cycle: { beats: [["smear", 3], ["look_up", 1.3], ["hold", 0.5]] },
    simple: simple(0.32, both(-1.1), [0, 0.3], { rate: 5, busy: true }),
  },
  shared_kimjang_feed: {
    pose: pose([0.06, 0, 0], [0.06, 0, 0.06], [[-0.7, 0], [-0.7, 0]], [-0.8, -0.9], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [-0.034, 0.012, 0.05] },
    reach: [{ hand: 1, on: "self", at: [0.036, 0.215, 0.085] }, { hand: 0, on: "self", at: [-0.03, 0.18, 0.075] }],
    upright: true,
    cycle: { beats: [["reach", 0.8], ["offer", 1.6], ["settle", 1.6], ["hold", 1.2]] },
    together: true,
    glad: true,
    simple: simple(0.05, [-0.8, -1.5], [0, 0.1], { rate: 2, busy: true, prop: { at: [0.05, 0.24, 0.17] } }),
  },
  shared_kimjang_taste: {
    pose: pose([0.04, 0, 0], [0.02, 0, 0], [[-0.35, 0], [-0.5, 0]], [-0.7, -0.9], { kneel: true }),
    cycle: { beats: [["lean_in", 2.8], ["savor", 1.2], ["hold", 1.2]] },
    together: true,
    glad: true,
    simple: simple(0, both(-0.5), both(0.12), { rate: 3, busy: true, sway: [0.04, 3] }),
  },
  shared_kimjang_pack: {
    pose: pose([0.12, 0, 0], [0.28, 0, 0], [[-0.85, 0], [-0.85, 0]], [-0.7, -0.7], { kneel: true }),
    prop: { hand: null, offset: [0, 0.155, 0.122], lowered: [0, 0.215, 0.1] },
    reach: [{ hand: 1, on: "prop", at: [0.034, 0.018, -0.004] }, { hand: 0, on: "prop", at: [-0.034, 0.018, -0.004] }],
    held: true,
    cycle: { beats: [["reach", 1], ["press_in", 1.6], ["settle", 1], ["hold", 0.8]] },
    simple: simple(0.28, both(-1.2), both(0.1), { rate: 3, busy: true, prop: { at: [0, 0.18, 0.13], move: [0, 0.03, 0] } }),
  },
  shared_kimjang_tidy: {
    pose: pose([0.24, 0, 0], [0.26, 0.12, 0], [[-0.6, -0.05], [-0.9, 0]], [-0.4, -0.5], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [0, -0.014, 0.014] },
    reach: [{ hand: 1, on: "self", at: [0.03, 0.166, 0.122] }],
    cycle: { beats: [["reach", 0.4], ["polish", 3], ["look_up", 1], ["settle", 0.4], ["hold", 0.4]] },
    simple: simple(0.3, [-0.5, -1.2], [0, 0.25], { rate: 5, busy: true, prop: { at: [0.05, 0.14, 0.14] } }),
  },
  shared_kimjang_store: {
    pose: pose([0.08, 0, 0], [0.24, 0, 0], [[-0.9, 0], [-0.9, 0]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.16, 0.175], lowered: [0, 0.205, 0.11] },
    reach: [{ hand: 1, on: "prop", at: [0.06, 0.03, 0] }, { hand: 0, on: "prop", at: [-0.06, 0.03, 0] }],
    cycle: { beats: [["reach", 1.1], ["press_in", 1.3], ["settle", 1], ["hold", 0.6]] },
    simple: simple(0.24, both(-1.2), both(0.06), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.15], move: [0, 0.015, 0] } }),
  },
  // The pyeongsang, kneeling across from each other (O-12): a watermelon cut by one while the other
  // fans the heat away and peeks at it, a slice each (on one clock, so they look up at each other
  // together), a friend fanned who basks in it, a sleeper fanned slowly; then a good stretch while
  // the friend gathers up the tray.
  shared_pyeongsang_slice: {
    pose: pose([0.14, 0, 0], [0.3, 0, 0], [[-0.8, 0], [-0.9, 0]], [-0.5, -0.7], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [0, 0, 0.02], rotation: [0.25, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.03, 0.2, 0.1] }, { hand: 0, on: "self", at: [-0.05, 0.19, 0.11] }],
    cycle: { beats: [["reach", 0.5], ["saw", 3], ["look_up", 1.2], ["settle", 0.5], ["hold", 0.4]] },
    simple: simple(0.3, [-0.9, -1.3], [0, 0.2], { rate: 7, busy: true, prop: { at: [0.05, 0.17, 0.12] } }),
  },
  shared_pyeongsang_wait: {
    pose: pose([0, 0, 0], [0.04, 0, 0.05], [[-0.35, 0], [-1.2, 0.1]], [-0.6, -1.2], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [0, 0.004, 0.012], rotation: [-0.3, -0.5, 0] },
    reach: [{ hand: 1, on: "self", at: [0.085, 0.2, 0.125] }],
    upright: true,
    cycle: { beats: [["breeze", 2.8], ["crane", 1.4], ["hold", 0.4]] },
    simple: simple(0.04, [-0.4, -1.5], [0, 0.2], { rate: 6, busy: true, prop: { at: [0.07, 0.19, 0.15] } }),
  },
  shared_pyeongsang_eat: {
    pose: pose([0.08, 0, 0], [0.12, 0, 0], [[-0.8, 0], [-0.8, 0]], [-0.8, -0.8], { kneel: true }),
    prop: { hand: null, offset: [0, 0.196, 0.128], lowered: [0, 0.165, 0.14], rotation: [-0.6, 0, 0] },
    reach: [{ hand: 1, on: "prop", at: [0.042, -0.008, 0] }, { hand: 0, on: "prop", at: [-0.042, -0.008, 0] }],
    held: true,
    cycle: { beats: [["reach", 0.7], ["munch", 2], ["settle", 0.7], ["look_up", 1.1], ["hold", 0.6]], rest: "look_up" },
    together: true,
    glad: true,
    simple: simple(0.1, both(-1.1), both(0.08), { rate: 5, busy: true, prop: { at: [0, 0.17, 0.15] } }),
  },
  shared_pyeongsang_fan: {
    pose: pose([0.08, 0, 0], [0.02, 0, -0.04], [[-0.5, 0], [-1.3, 0]], [-0.6, -0.5], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [0, 0.004, 0.012], rotation: [0.75, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.07, 0.165, 0.175] }],
    cycle: { beats: [["breeze", 3.6], ["hold", 0.6]] },
    glad: true,
    simple: simple(0.02, [-0.5, -1.4], [0, 0.2], { rate: 6, busy: true, prop: { at: [0.05, 0.19, 0.18] } }),
  },
  shared_pyeongsang_cool: {
    pose: pose([-0.05, 0, 0], [-0.14, 0, 0.06], [[-0.45, 0], [-0.45, 0]], [-0.7, -0.7], { kneel: true }),
    cycle: { beats: [["bask", 3.7], ["savor", 1.2], ["hold", 0.5]] },
    glad: true,
    simple: simple(-0.12, both(-0.5), both(0.06), { rate: 1.7, busy: true, sway: [0.05, 1.7] }),
  },
  shared_pyeongsang_nap: { simple: simple(0, both(0), both(0)) },
  shared_pyeongsang_lull: {
    pose: pose([0.12, 0, 0], [0.26, 0, 0.06], [[-0.4, 0], [-1.1, 0]], [-0.6, -0.5], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [0, 0.004, 0.012], rotation: [0.8, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.05, 0.17, 0.17] }],
    cycle: { beats: [["waft", 5.2], ["hold", 0.9]] },
    simple: simple(0.26, [-0.4, -1.2], [0, 0.18], { rate: 3, busy: true, prop: { at: [0.05, 0.17, 0.18] } }),
  },
  shared_pyeongsang_stretch: {
    pose: pose([-0.08, 0, 0], [-0.16, 0, 0], [[-2.6, -0.3], [-2.6, 0.3]], [-0.6, -0.6], { kneel: true }),
    cycle: { beats: [["yawn", 2.4], ["sway", 1.8], ["hold", 0.8]] },
    simple: simple(-0.15, both(-2.4), sides(0.12)),
  },
  shared_pyeongsang_tidy: {
    pose: pose([0.1, 0, 0], [0.22, 0, 0], [[-0.55, 0], [-0.55, 0]], [-1.1, -1.1], { kneel: true }),
    prop: { hand: null, offset: [0, 0.185, 0.16], lowered: [0, 0.14, 0.16] },
    reach: [{ hand: 1, on: "prop", at: [0.088, 0.004, -0.015] }, { hand: 0, on: "prop", at: [-0.088, 0.004, -0.015] }],
    cycle: { beats: [["reach", 1], ["jiggle", 1.6], ["look_up", 1.2], ["settle", 0.8], ["hold", 0.4]] },
    simple: simple(0.22, both(-1.1), both(0.06), { rate: 5, busy: true, prop: { at: [0, 0.17, 0.16], move: [0, 0.01, 0] } }),
  },
  // The holidays, kneeling across from each other (O-12). Seollal: a deep bow with the hands on the
  // floor, answered with a small one; a pouch passed over and taken with both hands; soup, on one
  // clock, so they look up at each other. Chuseok: dough filled and pinched shut, a silly one held
  // up and laughed at, one put into the friend's mouth. The table is cleared and wiped after both.
  shared_seollal_bow: {
    pose: pose([0.5, 0, 0], [0.22, 0, 0], [[-1.5, 0.5], [-1.5, -0.5]], [-1.3, -1.3], { kneel: true, tilt: 0.75 }),
    away: { spine: -0.46, tilt: -0.75, head: -0.1 },
    reach: [{ hand: 1, on: "self", at: [0.045, 0.094, 0.155] }, { hand: 0, on: "self", at: [-0.045, 0.094, 0.155] }],
    upright: true,
    cycle: { beats: [["reach", 1.5], ["bowed", 1.6], ["settle", 1.5], ["hold", 1.4]] },
    together: true,
    simple: simple(0.5, both(-1), both(0.1), { rate: 1.6, busy: true, sway: [0.05, 1.6] }),
  },
  shared_seollal_receive: {
    pose: pose([0.3, 0, 0], [0.24, 0, 0], [[-0.55, 0.12], [-0.55, -0.12]], [-0.7, -0.7], { kneel: true }),
    away: { spine: -0.28, head: -0.2 },
    cycle: { beats: [["reach", 1.5], ["savor", 1.6], ["settle", 1.5], ["hold", 1.4]] },
    together: true,
    glad: true,
    simple: simple(0.2, both(-0.5), both(0.06), { rate: 2, busy: true, sway: [0.04, 2] }),
  },
  shared_seollal_give: {
    pose: pose([0.2, 0, 0], [-0.02, 0, 0], [[-0.7, 0], [-0.7, 0]], [-0.8, -0.9], { kneel: true, tilt: 0.12 }),
    away: { spine: -0.16, tilt: -0.12, head: 0.06 },
    prop: { hand: 1, upright: true, offset: [-0.026, 0.012, 0.03] },
    reach: [{ hand: 1, on: "self", at: [0.03, 0.2, 0.2] }, { hand: 0, on: "self", at: [-0.03, 0.2, 0.2] }],
    upright: true,
    cycle: { beats: [["reach", 0.9], ["hand_over", 1], ["settle", 0.9], ["hold", 2]] },
    together: true,
    glad: true,
    simple: simple(0.05, [-1.2, -1.5], [0, 0.1], { rate: 2, busy: true, prop: { at: [0.03, 0.24, 0.17] } }),
  },
  shared_seollal_thank: {
    pose: pose([0.34, 0, 0], [-0.1, 0, 0], [[-0.8, 0], [-0.9, 0]], [-0.9, -1.1], { kneel: true, tilt: 0.26 }),
    away: { spine: -0.28, tilt: -0.26, head: 0.36 },
    prop: { hand: 1, upright: true, offset: [-0.026, 0.012, 0.03] },
    reach: [{ hand: 1, on: "self", at: [0.028, 0.17, 0.25] }, { hand: 0, on: "self", at: [-0.028, 0.17, 0.25] }],
    upright: true,
    cycle: { beats: [["reach", 0.9], ["hand_over", 1], ["settle", 0.9], ["hold", 2]] },
    together: true,
    glad: true,
    simple: simple(0.1, both(-1.3), both(0.1), { rate: 3, busy: true, prop: { at: [0, 0.2, 0.15] } }),
  },
  shared_seollal_eat: {
    pose: pose([0.06, 0, 0], [0.08, 0, 0], [[-0.75, 0.1], [-1.15, -0.35]], [-0.7, -1.35], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [0, 0.004, 0.012] },
    reach: [{ hand: 1, on: "self", at: [0.03, 0.222, 0.07] }, { hand: 0, on: "self", at: [-0.055, 0.18, 0.105] }],
    away: { spine: -0.02, head: -0.04 },
    cycle: { beats: [["reach", 0.7], ["scoop", 0.9], ["look_up", 1.1], ["settle", 0.8], ["hold", 1.5]] },
    together: true,
    glad: true,
    simple: simple(0.15, [-0.9, -1.4], [0, 0.25], { rate: 3, busy: true, prop: { at: [0.04, 0.2, 0.14] } }),
  },
  shared_chuseok_fill: {
    pose: pose([0.12, 0, 0], [0.28, 0, 0], [[-0.85, 0], [-0.9, 0]], [-0.6, -0.8], { kneel: true }),
    prop: { hand: null, offset: [-0.018, 0.2, 0.112] },
    reach: [{ hand: 0, on: "prop", at: [-0.022, -0.012, -0.012] }, { hand: 1, on: "self", at: [0.022, 0.224, 0.108] }],
    cycle: { beats: [["salt", 2.6], ["look_up", 1.2], ["pinch", 1.6], ["hold", 0.5]] },
    simple: simple(0.28, [-1.1, -1.3], [0, 0.2], { rate: 7, busy: true, prop: { at: [0, 0.19, 0.13] } }),
  },
  shared_chuseok_shape: {
    pose: pose([0.06, 0, 0], [0.34, 0, -0.16], [[-0.95, 0], [-0.95, 0]], [-0.8, -0.8], { kneel: true }),
    prop: { hand: null, offset: [0, 0.216, 0.108] },
    reach: [{ hand: 1, on: "prop", at: [0.03, 0.006, -0.008] }, { hand: 0, on: "prop", at: [-0.03, 0.006, -0.008] }],
    cycle: { beats: [["pinch", 3.2], ["look_up", 1.3], ["hold", 0.5]] },
    simple: simple(0.28, both(-1.15), both(0.15), { rate: 5, shift: ALT, busy: true, prop: { at: [0, 0.19, 0.13] } }),
  },
  shared_chuseok_show: {
    pose: pose([-0.02, 0, 0], [0.02, 0, 0.08], [[-1.1, 0], [-1.1, 0]], [-0.8, -0.8], { kneel: true }),
    prop: { hand: null, offset: [0, 0.225, 0.135], lowered: [0, 0.185, 0.115] },
    reach: [{ hand: 1, on: "prop", at: [0.048, 0.01, -0.008] }, { hand: 0, on: "prop", at: [-0.048, 0.01, -0.008] }],
    cycle: { beats: [["reach", 0.8], ["present", 2.2], ["settle", 0.8], ["hold", 1]] },
    together: true,
    glad: true,
    simple: simple(0, both(-1.4), both(0.08), { rate: 3, busy: true, prop: { at: [0, 0.22, 0.15] } }),
  },
  shared_chuseok_laugh: {
    pose: pose([0, 0, 0], [-0.04, 0, -0.06], [[-0.9, 0.2], [-0.9, -0.2]], [-0.9, -0.9], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.024, 0.22, 0.09] }, { hand: 0, on: "self", at: [-0.024, 0.22, 0.09] }],
    upright: true,
    cycle: { beats: [["crane", 1.2], ["laugh", 1.5], ["clap", 1.1], ["hold", 1]] },
    together: true,
    glad: true,
    simple: simple(-0.05, both(-1.1), both(0.18), { rate: 9, busy: true, sway: [0.05, 9] }),
  },
  shared_chuseok_feed: {
    pose: pose([0.18, 0, 0], [-0.1, 0, 0.06], [[-0.7, 0], [-0.7, 0]], [-0.8, -0.9], { kneel: true, tilt: 0.12 }),
    away: { spine: -0.14, tilt: -0.12, head: 0.14 },
    prop: { hand: 1, upright: true, offset: [-0.016, 0.004, 0.038] },
    reach: [{ hand: 1, on: "self", at: [0.006, 0.212, 0.28] }, { hand: 0, on: "self", at: [-0.03, 0.18, 0.12] }],
    upright: true,
    cycle: { beats: [["reach", 0.9], ["offer", 1], ["settle", 1.9], ["hold", 1.2]] },
    together: true,
    glad: true,
    simple: simple(0.05, [-0.8, -1.5], [0, 0.1], { rate: 2, busy: true, prop: { at: [0.05, 0.24, 0.17] } }),
  },
  shared_chuseok_taste: {
    pose: pose([0.1, 0, 0], [-0.2, 0, 0], [[-0.6, 0], [-0.6, 0]], [-0.7, -0.9], { kneel: true, tilt: 0.08 }),
    cycle: { beats: [["lean_in", 2.8], ["savor", 1], ["hold", 1.2]] },
    together: true,
    glad: true,
    simple: simple(0, both(-0.6), both(0.12), { rate: 3, busy: true, sway: [0.04, 3] }),
  },
  shared_holiday_clear: {
    pose: pose([0.02, 0.14, 0], [0.04, 0.2, -0.12], [[-0.8, 0], [-0.8, 0]], [-0.9, -0.9], { kneel: true }),
    prop: { hand: null, offset: [0, 0.222, 0.14], lowered: [0, 0.18, 0.15] },
    reach: [{ hand: 1, on: "prop", at: [0.08, 0.004, -0.015] }, { hand: 0, on: "prop", at: [-0.08, 0.004, -0.015] }],
    cycle: { beats: [["reach", 1], ["jiggle", 1.6], ["look_up", 1.2], ["settle", 0.8], ["hold", 0.4]] },
    simple: simple(0.2, both(-1.1), both(0.06), { rate: 5, busy: true, prop: { at: [0, 0.18, 0.16], move: [0, 0.01, 0] } }),
  },
  shared_holiday_wipe: {
    pose: pose([0.24, 0, 0], [0.12, -0.14, 0.12], [[-0.8, -0.05], [-0.9, 0]], [-0.4, -0.5], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [0, -0.014, 0.014] },
    reach: [{ hand: 1, on: "self", at: [0.03, 0.176, 0.12] }, { hand: 0, on: "self", at: [-0.08, 0.18, 0.1] }],
    cycle: { beats: [["reach", 0.4], ["polish", 3], ["look_up", 1], ["settle", 0.4], ["hold", 0.4]] },
    simple: simple(0.28, [-0.5, -1.2], [0, 0.25], { rate: 5, busy: true, prop: { at: [0.05, 0.16, 0.14] } }),
  },
  // Yutnori, kneeling across the board (O-12): the sticks shaken and thrown up while the other follows
  // them on the same clock, a piece tapped along, a hint, arms up or hands to the cheeks, then the
  // sticks knocked even and the pieces put into their pouch.
  shared_yut_throw: {
    pose: pose([0, -0.2, 0], [0.06, 0, 0.16], [[-1.05, 0], [-1.05, 0]], [-0.9, -0.9], { kneel: true }),
    prop: { hand: null, offset: [0, 0.205, 0.1], lowered: [0, 0.175, 0.098] },
    reach: [{ hand: 1, on: "prop", at: [0.034, 0, -0.004] }, { hand: 0, on: "prop", at: [-0.034, 0, -0.004] }],
    cycle: { beats: [["reach", 0.8], ["jiggle", 1], ["toss", 1.1], ["bob", 1.2], ["settle", 0.7], ["hold", 1]] },
    together: true,
    simple: simple(0.1, both(-1.2), both(0.12), { rate: 5, busy: true, prop: { at: [0, 0.2, 0.14], move: [0, 0.02, 0] } }),
  },
  shared_yut_watch: {
    pose: pose([0.12, 0, 0], [0.12, 0, 0.06], [[-0.6, 0.1], [-0.6, -0.1]], [-1.4, -1.4], { kneel: true }),
    cycle: { beats: [["watch", 1.8], ["look_up", 1.1], ["clap", 1.9], ["hold", 1]] },
    together: true,
    simple: simple(0.1, both(-0.9), both(0.12), { rate: 5, busy: true }),
  },
  shared_yut_move: {
    pose: pose([0.42, 0, 0], [0.12, 0, 0], [[-0.4, 0], [-0.9, 0]], [-0.6, -0.4], { kneel: true, tilt: 0.42 }),
    away: { spine: -0.3, tilt: -0.42, head: 0.1 },
    reach: [{ hand: 1, on: "self", at: [0.018, 0.105, 0.14] }],
    upright: true,
    cycle: { beats: [["reach", 0.9], ["tap", 1.2], ["settle", 0.9], ["hold", 1.6]] },
    together: true,
    simple: simple(0.35, [-0.4, -1.1], [0, 0.15], { rate: 5, busy: true }),
  },
  shared_yut_point: {
    pose: pose([0.2, 0, 0], [0.12, 0, -0.1], [[-0.4, 0.05], [-1, 0]], [-0.8, -0.4], { kneel: true, tilt: 0.12 }),
    away: { spine: -0.1, tilt: -0.12, head: 0 },
    reach: [{ hand: 1, on: "self", at: [0.04, 0.165, 0.18] }],
    upright: true,
    cycle: { beats: [["reach", 0.8], ["point", 1.3], ["look_up", 1.2], ["settle", 0.8], ["hold", 0.9]] },
    simple: simple(0.2, [-0.4, -1.3], [0, 0.12], { rate: 3, busy: true }),
  },
  shared_yut_cheer: {
    pose: pose([-0.08, 0, 0], [-0.2, 0, 0], [[-2.6, -0.3], [-2.6, 0.3]], [-0.3, -0.3], { kneel: true }),
    cycle: { beats: [["cheer", 2], ["clap", 1.4], ["hold", 0.6]] },
    glad: true,
    simple: simple(null, both(-1.3), null, { busy: true, cheer: [0.48, 0.31, 12] }),
  },
  shared_yut_groan: {
    pose: pose([0.2, 0, 0], [0.24, 0, 0.12], [[-1.2, 0], [-1.2, 0]], [-1.8, -1.8], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.075, 0.235, 0.085] }, { hand: 0, on: "self", at: [-0.075, 0.235, 0.085] }],
    upright: true,
    cycle: { beats: [["sigh", 2.4], ["look_up", 1.2], ["hold", 1]] },
    simple: simple(0.4, both(-1.6), both(0.05), { rate: 2, busy: true }),
  },
  shared_yut_gather: {
    pose: pose([0.14, 0.2, 0], [0.18, 0, -0.2], [[-0.8, 0], [-0.8, 0]], [-0.95, -0.95], { kneel: true }),
    prop: { hand: null, offset: [0, 0.2, 0.1], lowered: [0, 0.17, 0.098] },
    reach: [{ hand: 1, on: "prop", at: [0.034, 0, -0.004] }, { hand: 0, on: "prop", at: [-0.034, 0, -0.004] }],
    cycle: { beats: [["reach", 0.8], ["jiggle", 1.4], ["look_up", 1.1], ["settle", 0.8], ["hold", 0.5]] },
    simple: simple(0.2, both(-1.15), both(0.08), { rate: 5, busy: true, prop: { at: [0, 0.19, 0.14], move: [0, 0.01, 0] } }),
  },
  shared_yut_tidy: {
    pose: pose([0.28, 0, 0], [0.16, 0, 0.06], [[-0.8, 0], [-0.9, 0]], [-0.8, -0.5], { kneel: true, tilt: 0.2 }),
    away: { spine: -0.18, tilt: -0.2, head: 0.04 },
    prop: { hand: 0, upright: true, offset: [0.016, 0.004, 0.03] },
    reach: [{ hand: 1, on: "self", at: [0.035, 0.13, 0.16] }, { hand: 0, on: "self", at: [-0.045, 0.165, 0.115] }],
    upright: true,
    cycle: { beats: [["reach", 0.8], ["rummage", 0.9], ["settle", 0.8], ["hold", 0.9]] },
    simple: simple(0.3, [-1.1, -0.9], [0.05, 0.2], { rate: 4, busy: true, prop: { at: [-0.04, 0.18, 0.13] } }),
  },
  // The floor table, kneeling across a portable burner (O-12): a stew stirred and smelled or pork belly
  // turned with tongs while the other waits, and a lettuce wrap eaten alone. The rest is done as on a
  // holiday (SAME_POSE).
  shared_stew_cook: {
    pose: pose([0.24, 0, 0], [0.1, 0, 0.05], [[-0.6, 0], [-0.9, 0]], [-0.8, -0.6], { kneel: true, tilt: 0.18 }),
    prop: { hand: 1, upright: true, offset: [0, 0.004, 0.012], rotation: [-0.95, 0, -0.37] },
    reach: [{ hand: 1, on: "self", at: [0.012, 0.236, 0.2] }, { hand: 0, on: "self", at: [-0.07, 0.17, 0.1] }],
    cycle: { beats: [["ladle", 2.6], ["sniff", 1.4], ["ladle", 1.8], ["look_up", 1.1], ["hold", 0.6]] },
    simple: simple(0.22, [-0.6, -1.2], [0, 0.14], { rate: 3, busy: true, prop: { at: [0.03, 0.22, 0.18] } }),
  },
  shared_stew_wait: {
    pose: pose([0.12, 0, 0], [0.02, 0, 0.06], [[-0.75, 0.1], [-0.75, -0.1]], [-1.3, -1.3], { kneel: true }),
    cycle: { beats: [["sniff", 1.8], ["look_up", 1.2], ["clap", 1.2], ["hold", 0.9]] },
    glad: true,
    simple: simple(0.05, both(-0.8), both(0.12), { rate: 3, busy: true, sway: [0.04, 3] }),
  },
  shared_pork_grill: {
    pose: pose([0.24, 0, 0], [0.12, 0, -0.1], [[-0.6, 0], [-0.9, 0]], [-0.8, -0.6], { kneel: true, tilt: 0.18 }),
    prop: { hand: 1, upright: true, offset: [0, 0.004, 0.012], rotation: [-0.95, 0, -0.37] },
    reach: [{ hand: 1, on: "self", at: [0.02, 0.226, 0.19] }, { hand: 0, on: "self", at: [-0.07, 0.17, 0.1] }],
    cycle: { beats: [["tap", 1.6], ["look_up", 1.1], ["ladle", 1.8], ["hold", 0.7]] },
    simple: simple(0.22, [-0.6, -1.2], [0, 0.12], { rate: 5, busy: true, prop: { at: [0.03, 0.22, 0.18] } }),
  },
  shared_pork_wait: {
    pose: pose([-0.02, 0.1, 0], [0.14, 0, 0.2], [[-0.95, 0], [-0.95, 0]], [-0.8, -0.8], { kneel: true }),
    prop: { hand: null, offset: [0, 0.226, 0.118] },
    reach: [{ hand: 1, on: "prop", at: [0.034, 0, -0.008] }, { hand: 0, on: "prop", at: [-0.034, 0, -0.008] }],
    cycle: { beats: [["wiggle", 1.8], ["look_up", 1.4], ["bob", 1.6], ["hold", 0.6]] },
    glad: true,
    simple: simple(0.15, both(-1.15), both(0.12), { rate: 3, busy: true, prop: { at: [0, 0.19, 0.13] } }),
  },
  // The birthday table (O-12): a bowl of soup held out, the things on the table looked over, one tried
  // in the hand and held up high. The rest is done as at the other low tables (SAME_POSE).
  shared_birthday_serve: {
    pose: pose([0.2, 0, 0], [-0.06, 0, 0], [[-0.8, 0], [-0.8, 0]], [-0.8, -0.8], { kneel: true, tilt: 0.14 }),
    away: { spine: -0.16, tilt: -0.14, head: 0.16 },
    prop: { hand: null, offset: [0, 0.19, 0.215], lowered: [0, 0.19, 0.13] },
    reach: [{ hand: 1, on: "prop", at: [0.036, 0.012, -0.006] }, { hand: 0, on: "prop", at: [-0.036, 0.012, -0.006] }],
    cycle: { beats: [["reach", 1.1], ["offer", 1.6], ["settle", 1], ["hold", 0.9]] },
    glad: true,
    simple: simple(0.1, both(-1.2), both(0.05), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.17] } }),
  },
  shared_dol_look: {
    pose: pose([0.16, 0, 0], [0.16, 0, 0.1], [[-0.6, 0.08], [-0.6, -0.08]], [-0.9, -0.9], { kneel: true, tilt: 0.1 }),
    cycle: { beats: [["peer", 2.2], ["look_up", 1.3], ["ponder", 1.8], ["hold", 0.7]] },
    glad: true,
    simple: simple(0.3, both(-0.6), both(0.05), { rate: 2, busy: true, sway: [0.05, 2] }),
  },
  shared_dol_pick: {
    pose: pose([0.3, 0, 0], [0.1, 0, 0], [[-0.75, 0.05], [-0.95, 0]], [-1.25, -0.8], { kneel: true, tilt: 0.3 }),
    away: { spine: -0.24, tilt: -0.3, head: 0.06 },
    prop: { hand: 1, upright: true, offset: [0, -0.008, 0.016] },
    reach: [{ hand: 1, on: "self", at: [0.023, 0.157, 0.145] }],
    upright: true,
    cycle: { beats: [["reach", 1], ["tap", 1], ["settle", 1], ["hold", 2]] },
    together: true,
    simple: simple(0.3, [-0.4, -1.1], [0, 0.12], { rate: 3, busy: true, prop: { at: [0.04, 0.19, 0.16] } }),
  },
  shared_dol_raise: {
    pose: pose([-0.08, 0, 0], [-0.16, 0, 0], [[-0.8, 0.05], [-2.6, 0.6]], [-1.3, -0.1], { kneel: true }),
    prop: { hand: 1, upright: true, offset: [0.012, 0.034, 0.006] },
    cycle: { beats: [["cheer", 2.2], ["sway", 1.6], ["hold", 0.7]] },
    glad: true,
    simple: simple(null, both(-1.3), null, { busy: true, cheer: [0.48, 0.31, 12] }),
  },
  // The cake: a wish and a breath over the candles. They are lit as the stew is stirred (SAME_POSE).
  shared_cake_blow: {
    pose: pose([0.16, 0, 0], [-0.32, 0, 0], [[-0.9, 0.2], [-0.9, -0.2]], [-1, -1], { kneel: true, tilt: 0.1 }),
    reach: [{ hand: 1, on: "self", at: [0.016, 0.205, 0.09] }, { hand: 0, on: "self", at: [-0.016, 0.205, 0.09] }],
    upright: true,
    cycle: { beats: [["ponder", 2.2], ["blow_out", 2.2], ["look_up", 1.2], ["hold", 0.7]] },
    glad: true,
    simple: simple(0.1, both(-1.1), both(0.05), { rate: 2, busy: true, sway: [0.04, 2] }),
  },
  // The snowman (PLAY-03), kneeling on either side of it: hands breathed on, a ball pushed to and
  // fro, the upper one lifted on together, shaped and dressed, and then looked at. The hands go to
  // the contacts of the model (scene/snowman.js), which move with the snow.
  shared_snow_warm: {
    pose: pose([0.08, 0, 0], [0.12, 0, 0], [[-0.9, 0], [-0.9, 0]], [-1.2, -1.2], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.018, 0.232, 0.095] }, { hand: 0, on: "self", at: [-0.018, 0.232, 0.095] }],
    upright: true,
    cycle: { beats: [["warm", 2], ["clap", 1.2], ["blow", 1.4]] },
    simple: simple(0.1, both(-1.1), both(0.05), { rate: 3, busy: true }),
  },
  shared_snow_base_a: snowHands("a", 0.1, 0.1, 0.14, "stir_pieces"),
  shared_snow_base_b: snowHands("b", 0.1, 0.1, 0.14, "stir_pieces"),
  shared_snow_head_a: snowHands("a", -0.04, 0.25, 0.07, "knead"),
  shared_snow_head_b: snowHands("b", -0.04, 0.25, 0.07, "knead"),
  shared_snow_lift_a: snowHands("a", -0.08, 0.27, 0.11, "knead"),
  shared_snow_lift_b: snowHands("b", -0.08, 0.27, 0.11, "knead"),
  shared_snow_trim_a: snowHands("a", -0.02, 0.22, 0.04, "knead"),
  shared_snow_trim_b: snowHands("b", -0.02, 0.22, 0.04, "knead"),
  shared_snow_admire: {
    pose: pose([-0.2, 0, 0], [0.04, 0, 0.1], [[-0.9, 0.2], [-0.9, -0.2]], [-1, -1], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.018, 0.2, 0.095] }, { hand: 0, on: "self", at: [-0.018, 0.2, 0.095] }],
    upright: true,
    cycle: { beats: [["bask", 3], ["clap", 1.2], ["hold", 0.9]] },
    glad: true,
    simple: simple(-0.1, both(-1.1), both(0.06), { rate: 2, busy: true }),
  },
  // Christmas (O-12), standing at the tree: an ornament hung, the box held out, the star held up, the
  // switch pressed. Then kneeling with the presents: one held out, the ribbon pulled, what was in it hugged.
  shared_tree_hang: {
    pose: pose([0.04, 0, 0], [-0.06, 0, 0], [[-0.3, 0], [-0.75, 0.1]], [-0.6, -0.9]),
    prop: { hand: 1, upright: true, offset: [0, 0.006, 0.02] },
    reach: [{ hand: 1, on: "self", at: [0.075, 0.205, 0.165] }],
    upright: true,
    cycle: { beats: [["reach", 1], ["place", 1.4], ["settle", 0.9], ["hold", 1.1]] },
    simple: simple(-0.05, [-0.3, -1.8], [0, 0.2], { rate: 2.5, busy: true, prop: { at: [0.06, 0.28, 0.14] } }),
  },
  shared_tree_pass: {
    pose: pose([0.04, 0, 0], [0.04, 0, 0.08], [[-0.8, 0], [-0.8, 0]], [-0.8, -0.8]),
    prop: { hand: null, offset: [0, 0.195, 0.155], lowered: [0, 0.175, 0.135] },
    reach: [{ hand: 1, on: "prop", at: [0.05, -0.006, -0.02] }, { hand: 0, on: "prop", at: [-0.05, -0.006, -0.02] }],
    cycle: { beats: [["reach", 1], ["offer", 2], ["settle", 1], ["hold", 0.9]] },
    glad: true,
    simple: simple(0.05, both(-1.2), both(0.05), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.17] } }),
  },
  shared_tree_star: {
    pose: pose([-0.08, 0, 0], [-0.3, 0, 0], [[-0.6, 0.05], [-2.6, 0.35]], [-1.2, -0.1]),
    prop: { hand: 1, upright: true, offset: [0.004, 0.04, 0.006] },
    cycle: { beats: [["cheer", 2], ["skyward_look", 1.6], ["hold", 0.8]] },
    glad: true,
    simple: simple(-0.2, [-0.4, -2.6], [0, 0.15], { rate: 4, busy: true, prop: { at: [0.09, 0.38, 0.04] } }),
  },
  shared_tree_light: {
    pose: pose([0.06, 0, 0], [0.06, 0, 0], [[-0.7, 0], [-0.8, 0]], [-0.9, -1.1]),
    prop: { hand: 1, upright: true, offset: [-0.012, 0.012, 0.018] },
    reach: [{ hand: 1, on: "self", at: [0.026, 0.2, 0.12] }, { hand: 0, on: "self", at: [-0.026, 0.2, 0.12] }],
    upright: true,
    cycle: { beats: [["press", 1.2], ["skyward_look", 2.6], ["hold", 1]] },
    glad: true,
    simple: simple(-0.1, both(-1.2), both(0.04), { rate: 3, busy: true, prop: { at: [0, 0.2, 0.14] } }),
  },
  shared_tree_admire: {
    pose: pose([-0.04, 0, 0], [-0.22, 0, 0.1], [[-0.9, 0.2], [-0.9, -0.2]], [-1, -1]),
    reach: [{ hand: 1, on: "self", at: [0.018, 0.2, 0.095] }, { hand: 0, on: "self", at: [-0.018, 0.2, 0.095] }],
    upright: true,
    cycle: { beats: [["bask", 3], ["clap", 1.2], ["hold", 0.9]] },
    glad: true,
    simple: simple(-0.2, both(-1.1), both(0.06), { rate: 2, busy: true, sway: [0.04, 2] }),
  },
  shared_gift_give: {
    pose: pose([0.18, 0, 0], [-0.1, 0, 0.18], [[-0.8, 0], [-0.8, 0]], [-0.8, -0.8], { kneel: true, tilt: 0.1 }),
    away: { spine: -0.14, tilt: -0.1, head: 0.14 },
    prop: { hand: null, offset: [0.03, 0.2, 0.18], lowered: [0, 0.19, 0.125] },
    reach: [{ hand: 1, on: "prop", at: [0.034, 0, -0.012] }, { hand: 0, on: "prop", at: [-0.034, 0, -0.012] }],
    held: true,
    cycle: { beats: [["reach", 1.1], ["offer", 1.8], ["settle", 1.1], ["hold", 1]] },
    together: true,
    glad: true,
    simple: simple(0.05, both(-1.2), both(0.05), { rate: 2, busy: true, prop: { at: [0, 0.2, 0.17] } }),
  },
  shared_gift_open: {
    pose: pose([0.3, 0, 0], [0.34, 0, 0], [[-0.8, 0], [-0.8, 0]], [-1.1, -1.1], { kneel: true, tilt: 0.24 }),
    away: { spine: -0.2, tilt: -0.24, head: -0.18 },
    reach: [{ hand: 1, on: "self", at: [0.036, 0.125, 0.13] }, { hand: 0, on: "self", at: [-0.036, 0.125, 0.13] }],
    upright: true,
    cycle: { beats: [["reach", 0.9], ["tug", 2.2], ["look_up", 1.1], ["settle", 0.9], ["hold", 0.8]] },
    glad: true,
    simple: simple(0.3, both(-0.9), both(0.12), { rate: 6, shift: ALT, busy: true }),
  },
  shared_gift_hug: {
    pose: pose([0.02, 0, 0], [0.12, 0, 0.12], [[-0.9, -0.1], [-0.9, 0.1]], [-1.2, -1.2], { kneel: true }),
    prop: { hand: null, offset: [0, 0.195, 0.098] },
    reach: [{ hand: 1, on: "prop", at: [0.026, -0.004, 0.012] }, { hand: 0, on: "prop", at: [-0.026, -0.004, 0.012] }],
    cycle: { beats: [["bask", 3.2], ["look_up", 1.2], ["hold", 0.9]] },
    glad: true,
    simple: simple(0.1, both(-1.2), both(0.03), { rate: 2, busy: true, sway: [0.06, 2], prop: { at: [0, 0.2, 0.12] } }),
  },
  // The warm floor and the fire (O-12), kneeling: nodding off, the flames watched with the hands in the
  // lap and the palms held out to them. The azalea is smelled with the eyes near the flowers and watered.
  // At the hammock, standing: pushed to the clock it swings by, and a stretch after the nap.
  shared_ondol_doze: {
    pose: pose([0.1, 0, 0.04], [0.26, 0, 0.18], [[-0.7, 0], [-0.7, 0]], [-0.9, -0.9], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.03, 0.172, 0.085] }, { hand: 0, on: "self", at: [-0.03, 0.172, 0.085] }],
    upright: true,
    cycle: { beats: [["nod_off", 3.4], ["look_up", 1.1], ["nod_off", 2.6], ["hold", 0.8]] },
    simple: simple(0.2, both(-0.6), both(0.04), { rate: 1.3, busy: true, sway: [0.05, 1.3] }),
  },
  shared_fire_gaze: {
    pose: pose([0.02, 0, 0], [0.06, 0, 0.1], [[-0.75, 0], [-0.75, 0]], [-0.9, -0.9], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.028, 0.17, 0.09] }, { hand: 0, on: "self", at: [-0.028, 0.17, 0.09] }],
    upright: true,
    cycle: { beats: [["bask", 4.2], ["peer", 1.8], ["sigh", 2.4], ["hold", 0.8]] },
    glad: true,
    simple: simple(0.06, both(-0.6), both(0.05), { rate: 1.5, busy: true, sway: [0.05, 1.5] }),
  },
  shared_fire_warm: {
    pose: pose([0.14, 0, 0], [-0.02, 0, -0.08], [[-1, 0.05], [-1, -0.05]], [-0.6, -0.6], { kneel: true, tilt: 0.08 }),
    away: { spine: -0.1, tilt: -0.08, head: 0.06 },
    reach: [{ hand: 1, on: "self", at: [0.045, 0.19, 0.17] }, { hand: 0, on: "self", at: [-0.045, 0.19, 0.17] }],
    upright: true,
    cycle: { beats: [["reach", 1.3], ["warm", 3.4], ["look_up", 1.1], ["settle", 1.2], ["hold", 0.8]] },
    glad: true,
    simple: simple(0.05, both(-1.2), both(0.1), { rate: 2.5, shift: ALT, busy: true }),
  },
  shared_azalea_smell: {
    pose: pose([0.2, 0, 0], [0.02, 0, 0.06], [[-0.8, 0.1], [-0.8, -0.1]], [-0.9, -0.9], { kneel: true, tilt: 0.16 }),
    reach: [{ hand: 1, on: "self", at: [0.05, 0.19, 0.15] }, { hand: 0, on: "self", at: [-0.05, 0.17, 0.1] }],
    upright: true,
    cycle: { beats: [["reach", 0.8], ["sniff", 2], ["savor", 1.4], ["look_up", 1.2], ["settle", 0.8], ["hold", 0.6]] },
    glad: true,
    simple: simple(0.2, both(-0.9), both(0.06), { rate: 2, busy: true, sway: [0.05, 2] }),
  },
  shared_azalea_water: {
    pose: pose([0.12, 0, 0], [0.14, 0, 0], [[-0.4, 0.05], [-1, 0]], [-0.8, -0.5], { kneel: true, tilt: 0.1 }),
    prop: { hand: 1, upright: true, offset: [0, -0.004, 0.006], rotation: [0.1, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.03, 0.29, 0.17] }],
    cycle: { beats: [["reach", 0.9], ["sprinkle", 2.2], ["look_up", 1.1], ["settle", 0.9], ["hold", 0.7]] },
    glad: true,
    simple: simple(0.15, [-0.4, -1.3], [0, 0.12], { rate: 2.5, busy: true, prop: { at: [0.05, 0.22, 0.16] } }),
  },
  shared_hammock_push: {
    pose: pose([0.12, 0, 0], [0.18, 0, 0.06], [[-0.8, 0], [-0.8, 0]], [-0.5, -0.5]),
    reach: [{ hand: 1, on: "self", at: [0.045, 0.172, 0.13] }, { hand: 0, on: "self", at: [-0.045, 0.172, 0.13] }],
    upright: true,
    cycle: { beats: [["rock", 7.8], ["hold", 0.1]] },
    together: true,
    glad: true,
    simple: simple(0.15, both(-1), both(0.18), { rate: 1.6, busy: true }),
  },
  shared_hammock_stretch: {
    pose: pose([-0.1, 0, 0], [-0.18, 0, 0], [[-2.6, -0.3], [-2.6, 0.3]], [-0.5, -0.5]),
    cycle: { beats: [["yawn", 2.4], ["sway", 1.8], ["hold", 0.8]] },
    simple: simple(-0.15, both(-2.4), sides(0.12)),
  },
  // The tent and the photo (O-12): hands held up together before the lantern and a warm mug in both,
  // kneeling. Then standing: the photos looked over, one held with a hand on the heart and the glass wiped.
  shared_camp_shadow: {
    pose: pose([-0.06, 0, 0], [-0.2, 0, 0.08], [[-1.5, 0.1], [-1.5, -0.1]], [-0.5, -0.5], { kneel: true }),
    reach: [{ hand: 1, on: "self", at: [0.016, 0.262, 0.145] }, { hand: 0, on: "self", at: [-0.016, 0.262, 0.145] }],
    upright: true,
    cycle: { beats: [["pinch", 3.4], ["look_up", 1.1], ["pinch", 2.6], ["hold", 0.6]] },
    glad: true,
    simple: simple(-0.15, both(-1.6), both(0.04), { rate: 5, shift: ALT, busy: true }),
  },
  shared_camp_cocoa: {
    pose: pose([0, 0, 0], [-0.1, 0, 0.3], [[-0.8, 0], [-0.8, 0]], [-0.8, -0.8], { kneel: true }),
    prop: { hand: null, offset: [0, 0.2, 0.09] },
    reach: [{ hand: 1, on: "prop", at: [0.024, 0, -0.004] }, { hand: 0, on: "prop", at: [-0.024, 0, -0.004] }],
    cycle: { beats: [["slurp", 2.1], ["bask", 2.8], ["look_up", 1.2], ["hold", 0.9]] },
    glad: true,
    simple: simple(0, both(-1.25), both(0.08), { rate: 2, busy: true, prop: { at: [0, 0.19, 0.13] } }),
  },
  shared_frame_look: {
    pose: pose([0.12, 0, 0], [0.12, 0, 0.1], [[-0.4, 0], [-0.9, 0]], [-1.2, -1.3]),
    reach: [{ hand: 1, on: "self", at: [0.02, 0.215, 0.1] }, { hand: 0, on: "self", at: [0.005, 0.165, 0.09] }],
    upright: true,
    cycle: { beats: [["crane", 2.6], ["look_up", 1.2], ["peer", 2.2], ["hold", 0.8]] },
    simple: simple(0.2, both(-0.6), both(0.05), { rate: 1.6, busy: true, sway: [0.05, 1.6] }),
  },
  shared_frame_hold: {
    pose: pose([0.02, 0, 0], [0.22, 0, 0.12], [[-0.9, 0], [-0.6, 0]], [-0.8, -1.5]),
    prop: { hand: null, offset: [-0.012, 0.19, 0.115] },
    // One hand under the frame, the other on the heart.
    reach: [{ hand: 0, on: "prop", at: [-0.03, -0.034, 0] }, { hand: 1, on: "self", at: [0.014, 0.178, 0.08] }],
    cycle: { beats: [["bask", 3.4], ["look_up", 1.6], ["ponder", 2.6], ["hold", 0.7]] },
    glad: true,
    simple: simple(0.2, [-1.2, -0.6], both(0.03), { rate: 1.6, busy: true, sway: [0.05, 1.6], prop: { at: [0, 0.2, 0.15] } }),
  },
  shared_frame_return: {
    pose: pose([0.1, 0, 0], [0.1, 0, 0], [[-0.3, 0], [-0.9, 0]], [-0.6, -0.7]),
    prop: { hand: 1, upright: true, offset: [0, -0.004, 0.012], rotation: [1.4, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.024, 0.248, 0.19] }],
    cycle: { beats: [["reach", 1], ["polish", 2.2], ["settle", 1], ["hold", 1]] },
    glad: true,
    simple: simple(0.12, [-0.3, -1.3], [0, 0.08], { rate: 4, busy: true, prop: { at: [0.03, 0.23, 0.17] } }),
  },
  shared_hammock_sway: { simple: simple(0, both(0), both(0)) },
  shared_hammock_nap: { simple: simple(0, both(0), both(0)) },
  shared_pork_eat: {
    pose: pose([-0.04, 0, 0], [-0.08, 0, 0.1], [[-0.8, 0], [-0.8, 0]], [-0.8, -0.8], { kneel: true }),
    prop: { hand: null, offset: [0, 0.224, 0.112], lowered: [0, 0.18, 0.125] },
    reach: [{ hand: 1, on: "prop", at: [0.028, -0.006, -0.004] }, { hand: 0, on: "prop", at: [-0.028, -0.006, -0.004] }],
    cycle: { beats: [["reach", 0.9], ["munch", 2.2], ["look_up", 1.1], ["settle", 0.9], ["hold", 0.7]] },
    together: true,
    glad: true,
    simple: simple(0.1, both(-1.2), both(0.08), { rate: 5, busy: true, prop: { at: [0, 0.2, 0.13] } }),
  },
  // Getting ready to go out: a shoe held up to put on, the bag lifted onto the shoulder.
  household_shoes: {
    pose: pose([0.45, 0, 0], [0.16, 0.2, 0], [[-0.5, 0.05], [-0.55, 0]], [-0.3, -0.4], { crouch: 0.022 }),
    prop: { hand: 1, upright: true, offset: [0, -0.012, 0.04] },
    reach: [{ hand: 1, on: "self", at: [0.035, 0.16, 0.095] }],
    cycle: { beats: [["tidy", 1.4], ["hold", 1]] },
    simple: simple(null, both(-0.9), both(0.2), { rate: 3, shift: PAIR, busy: true, prop: { at: [0, 0.175, 0.135], move: [0, 0.045, 0.045], rate: 2, loose: true } }),
  },
  household_bag: {
    pose: pose([0, 0, 0], [0.06, 0.25, 0], [[-0.15, 0], [-1.9, 0.2]], [-0.2, -1.4]),
    prop: { hand: 1, upright: true, offset: [0.03, -0.06, 0] },
    reach: [{ hand: 1, on: "self", at: [0.09, 0.27, 0.03] }],
    cycle: { beats: [["tidy", 1.6], ["hold", 1.2]] },
    simple: simple(null, both(-0.9), both(0.2), { rate: 3, shift: PAIR, busy: true, prop: { at: [0, 0.175, 0.135], move: [0, 0.045, 0.045], rate: 2, loose: true } }),
  },
  // Exercise: curling the dumbbells (in the hand sockets), arms stretched overhead, and a yoga
  // balance with one arm up and one out.
  exercise_lift: {
    pose: pose([0, 0, 0], [0.04, 0, 0], [[-0.6, -0.35], [-0.6, 0.35]], [-0.9, -0.9]),
    cycle: { beats: [["curl", 3.4], ["hold", 0.6]] },
    simple: simple(null, both(-1.05), both(-0.65), { rate: 3, busy: true }),
  },
  exercise_stretch: {
    pose: pose([-0.08, 0, 0], [-0.3, 0, 0], [[-2.9, 0.12], [-2.9, -0.12]], [-0.1, -0.1]),
    cycle: { beats: [["breathe", 3], ["hold", 1]] },
    simple: simple(null, both(-2.5), null, { busy: true }),
  },
  exercise_yoga: {
    pose: pose([0, 0, 0.18], [0, 0, 0.12], [[-0.2, -1.2], [-3, 0.1]], [0, 0]),
    cycle: { beats: [["breathe", 3.5], ["hold", 1.2]] },
    simple: simple(null, [-2.1, -1.5], null, { busy: true }),
  },
  // Playing ball (a person): the right arm winds up and throws in time with the ball's flight
  // (scene/pet-ball.js), then a hand is held out for the dog to bring it back.
  "ball:throw": {
    pose: pose([-0.04, 0, 0], [-0.12, 0, 0], [[-0.3, 0], [-2.2, 0]], [-0.2, -0.6]),
    throw: true,
    cycle: { beats: [["hold", 2.4]] },
  },
  "ball:wait": {
    pose: pose([0.24, 0, 0], [0.2, 0, 0], [[-0.3, 0.05], [-0.8, 0]], [-0.3, -0.2], { crouch: 0.012 }),
    reach: [{ hand: 1, on: "self", at: [0.03, 0.17, 0.1] }],
    cycle: { beats: [["watch", 3]] },
  },
  // Cooling off after the walk: fanning the face with the right hand.
  hot_rest: {
    pose: pose([-0.06, 0, 0], [-0.12, 0, 0], [[-0.1, 0.05], [-1.5, 0.2]], [-0.2, -1.4]),
    reach: [{ hand: 1, on: "self", at: [0.06, 0.29, 0.085] }],
    cycle: { beats: [["fan", 2.4], ["hold", 0.8]] },
    simple: simple(null, [null, -1.9], [0, 0.22], { active: true }),
  },
  // Window shades: reaching up for the cord and pulling it down.
  household_open_shade: {
    pose: pose([-0.08, 0, 0], [-0.3, 0, 0], [[-0.2, 0.05], [-2.7, 0.1]], [-0.2, -0.3]),
    cycle: { beats: [["pull", 1.6], ["hold", 1]] },
    simple: simple(null, both(-2), both(0.32)),
  },
  household_close_shade: {
    pose: pose([-0.06, 0, 0], [-0.26, 0, 0], [[-2.5, -0.1], [-2.5, 0.1]], [-0.4, -0.4]),
    cycle: { beats: [["pull", 1.6], ["hold", 1]] },
    simple: simple(null, both(-2), both(0.32)),
  },
  // Floor cleaning: both hands low on the tool's handle, sweeping side to side; fetching and
  // putting back the tool carries it at the side.
  household_take_tool: {
    pose: pose([0.06, 0, 0], [0.1, 0.2, 0], [[-0.15, 0], [-0.7, 0.1]], [-0.2, -0.6]),
    cycle: { beats: [["watch", 3]] },
    simple: simple(null, [-0.18, -0.97], [0, 0.22], { prop: { at: [0.09, 0, 0], move: [-0.024, 0, 0], spin: [0, 0.36, 0] } }),
  },
  household_clean_floor: {
    pose: pose([0.24, 0, 0], [0.22, 0, 0], [[-0.5, 0.1], [-0.65, -0.05]], [-0.6, -0.5]),
    reach: [{ hand: 1, on: "self", at: [0.035, 0.18, 0.085] }, { hand: 0, on: "self", at: [-0.015, 0.205, 0.065] }],
    cycle: { beats: [["sweep", 3], ["hold", 0.6]] },
    simple: simple(null, [-0.18, -0.97], [0, 0.22], { prop: { at: [0.09, 0, 0], move: [-0.024, 0, 0], spin: [0, 0.36, 0] } }),
  },
  household_return_tool: {
    pose: pose([0.02, 0, 0], [0.06, -0.15, 0], [[-0.1, 0], [-0.45, 0.15]], [-0.1, -0.4]),
    cycle: { beats: [["watch", 3]] },
    simple: simple(null, [-0.18, -0.97], [0, 0.22], { prop: { at: [0.09, 0, 0], move: [-0.024, 0, 0], spin: [0, 0.36, 0] } }),
  },
  sweep: {
    pose: pose([0.2, 0, 0], [0.26, 0, 0], [[-0.45, 0.1], [-0.6, -0.05]], [-0.7, -0.5]),
    reach: [{ hand: 1, on: "self", at: [0.03, 0.18, 0.085] }, { hand: 0, on: "self", at: [-0.02, 0.21, 0.06] }],
    cycle: { beats: [["sweep", 3.2], ["hold", 0.5]] },
    simple: simple(null, [-0.18, -0.97], [0, 0.22], { prop: { at: [0.09, 0, 0], move: [-0.024, 0, 0], spin: [0, 0.36, 0] } }),
  },
  // Notices and small chores: hands held out to a heater, a wake-up stretch, peering into the
  // battery box, a hand out to the door, the mailbox or the umbrellas, pointing up at the calendar
  // or the panel.
  warm_hands: {
    pose: pose([0.16, 0, 0], [0.18, 0, 0], [[-0.9, 0], [-0.9, 0]], [-0.3, -0.3]),
    reach: [{ hand: 1, on: "self", at: [0.035, 0.2, 0.1] }, { hand: 0, on: "self", at: [-0.035, 0.2, 0.1] }],
    cycle: { beats: [["warm", 3], ["hold", 1]] },
    simple: simple(0.18, both(-1.1), sides(0.04)),
  },
  // Sitting on a heated floor: legs stretched out, leaning on one palm to feel the warm boards,
  // the other hand in the lap. The head stays level.
  warm_floor: {
    pose: pose([0.1, 0, 0.4], [-0.1, 0, -0.22], [[0.1, -0.3], [-0.5, 0]], [-0.1, -0.7]),
    reach: [{ hand: 0, on: "self", at: [-0.17, 0.03, 0.01] }, { hand: 1, on: "self", at: [0.02, 0.13, 0.09] }],
    upright: true,
    cycle: { beats: [["bask", 4.2], ["sigh", 2.4], ["hold", 1]] },
    simple: simple(0.06, both(-0.3), sides(0.12), { rate: 1.2, busy: true }),
  },
  wake_alarm: {
    pose: pose([-0.14, 0, 0], [-0.3, 0, 0], [[-2.8, -0.35], [-2.8, 0.35]], [-0.6, -0.6]),
    // A long yawn, then a hand down on the clock to stop it.
    reach: [{ hand: 1, on: "furniture", contact: "button", at: [0.03, 0.26, 0.1] }],
    cycle: { beats: [["yawn", 2.2], ["reach", 0.6], ["press", 0.9], ["settle", 0.6], ["hold", 0.6]], rest: "yawn" },
    simple: simple(-0.2, both(-2.4), sides(0.12)),
  },
  check_batteries: {
    pose: pose([0.34, 0, 0], [0.3, 0.2, 0], [[-0.6, 0], [-0.6, 0]], [-0.6, -0.6], { crouch: 0.014 }),
    reach: [{ hand: 1, on: "self", at: [0.03, 0.17, 0.09] }, { hand: 0, on: "self", at: [-0.03, 0.17, 0.09] }],
    cycle: { beats: [["poke", 2.4], ["hold", 1]] },
    simple: simple(0.26, both(-0.95), sides(0.05)),
  },
  welcome_home: {
    device: "welcome", glad: true,
    pose: pose([0, 0, -0.06], [-0.12, 0, 0.07], [[-0.25, -0.28], [-2.65, 0.62]], [-0.21, -0.38]),
    cycle: { beats: [["hold", 3]] },
    simple: simple(-0.12, [-0.25, -2.65], [-0.28, 0.62]),
  },
  // LIFE-10 (ACT-36): straightening the clothes at the door before leaving, and setting the
  // shoulders down again on coming home. With a shoe cabinet, the shoes go on there instead.
  outing_prepare: {
    pose: pose([-0.04, 0, 0.07], [0.05, 0.3, -0.05], [[-0.6, 0.1], [-0.6, -0.1]], [-1.5, -1.5]),
    reach: [{ hand: 0, on: "self", at: [-0.035, 0.222, 0.072] }, { hand: 1, on: "self", at: [0.035, 0.222, 0.072] }],
    cycle: { beats: [["reach", 0.6], ["tidy", 1.4], ["settle", 0.6], ["hold", 0.8]] },
    simple: simple(0.1, both(-0.7), both(0.2), { rate: 3, busy: true }),
  },
  outing_return: {
    pose: pose([0, 0, 0], [-0.04, 0, 0], [[-0.1, 0], [-0.2, 0]], [-0.2, -0.3]),
    reach: [{ hand: 1, on: "self", at: [0.05, 0.215, 0.085] }],
    cycle: { beats: [["reach", 0.7], ["present", 1.6], ["settle", 0.7], ["hold", 0.8]] },
    simple: simple(-0.04, [null, -1.1], [0, 0.1]),
  },
  answer_door: {
    pose: pose([0.06, 0, 0], [0.08, 0, 0], [[-0.1, 0], [-1.5, 0.1]], [-0.1, -0.3]),
    reach: [{ hand: 1, on: "self", at: [0.06, 0.25, 0.115] }],
    cycle: { beats: [["reach", 0.5], ["open", 1.2], ["settle", 0.5], ["hold", 1.4]] },
    simple: simple(0.08, [null, -1.25], [0, 0.08]),
  },
  check_mail: {
    pose: pose([0.2, 0, 0], [0.26, 0, 0], [[-0.4, 0], [-0.9, 0]], [-0.5, -1.1]),
    reach: [{ hand: 1, on: "self", at: [0.035, 0.22, 0.085] }, { hand: 0, on: "self", at: [-0.025, 0.2, 0.08] }],
    cycle: { beats: [["page", 2], ["hold", 1.2]] },
    simple: simple(0.26, [null, -1.25], [0, 0.08]),
  },
  take_umbrella: {
    pose: pose([0.14, 0, 0], [0.12, 0.2, 0], [[-0.1, 0], [-0.8, 0.3]], [-0.1, -0.2]),
    reach: [{ hand: 1, on: "self", at: [0.11, 0.17, 0.08] }],
    cycle: { beats: [["reach", 0.5], ["pull", 1], ["settle", 0.5], ["hold", 1.2]] },
    simple: simple(0.08, [null, -1.25], [0, 0.08]),
  },
  look_calendar: {
    pose: pose([-0.08, 0, 0], [-0.3, 0, 0], [[-0.1, 0.05], [-2.2, 0.05]], [-0.1, -0.5]),
    cycle: { beats: [["point", 1.4], ["hold", 1.6]] },
    simple: simple(-0.2, [null, -0.55], [0, 0.06]),
  },
  check_panel: {
    pose: pose([0, 0, 0], [-0.22, 0, 0], [[-0.1, 0.05], [-1.7, 0]], [-0.1, -0.8]),
    reach: [{ hand: 1, on: "self", at: [0.04, 0.29, 0.08] }],
    cycle: { beats: [["reach", 0.5], ["point", 1.2], ["settle", 0.5], ["hold", 1.4]] },
    simple: simple(-0.2, [null, -0.55], [0, 0.06]),
  },
  // Creating at the easel or desk: the pen in the right hand (in its socket), stroking at the rate
  // and range of the project's tool, the other hand steadying the page.
  create: {
    pose: pose([0.2, 0, 0], [0.3, 0, 0], [[-0.6, 0], [-0.9, 0]], [-0.8, -0.8]),
    reach: [{ hand: 1, on: "self", at: [0.035, 0.2, 0.085] }, { hand: 0, on: "self", at: [-0.05, 0.19, 0.08] }],
    cycle: { beats: [["draw", 4], ["hold", 0.6]] },
  },
  // Reading: both hands under the open book's near corners (seated readers hold it up higher), a
  // page turned now and then.
  read: {
    pose: pose([0.08, 0, 0], [0.24, 0, 0], [[-1.1, 0], [-1.1, 0]], [-0.7, -0.7]),
    reach: [{ hand: 1, on: "book", at: [0.07, -0.012, -0.055] }, { hand: 0, on: "book", at: [-0.07, -0.012, -0.055] }],
    cycle: { beats: [["page", 1.2], ["hold", 3.4]] },
    simple: simple(0.24, both(-0.65), both(0.16), { rate: 2.8, shift: PAIR, free: true, lounge: 0.1 }),
  },
  drink: {
    fillCycle: { beats: [["reach", 1], ["fill", 1.6], ["settle", 1], ["hold", 1.2]] },
    pose: pose([0.06, 0, 0], [0.14, 0, 0], [[-0.5, 0.1], [-0.75, -0.3]], [-1.0, -1.15]),
    prop: { hand: 1, upright: true, offset: [0, 0.0, 0.04] },
    cycle: { beats: [["reach", 1.2], ["sip", 1.3], ["settle", 0.8], ["hold", 1.5]] },
    simple: simple(null, both(-0.65), both(0.16), { rate: 2.8, shift: PAIR, free: true }),
  },
  // In the bath: arms resting on the rim, splashing a little.
  bathe: {
    pose: pose([-0.1, 0, 0], [-0.08, 0, 0], [[-0.6, -0.45], [-0.6, 0.45]], [-0.5, -0.5]),
    cycle: { beats: [["splash", 1.4], ["hold", 2.6]] },
    simple: simple(null, both(-0.88), sides(0.18)),
  },
  play: { simple: simple(null, both(-0.65), both(0.16), { rate: 2.8, shift: PAIR, free: true }) },
  pet_alert: { simple: simple(-0.2) },
};

// Stepped entries by activity and step, made once so looking one up builds no strings per frame.
const STEPS = {};
for (const key of Object.keys(POSES)) {
  const [activity, step] = key.split(":");
  if (step) (STEPS[activity] ??= {})[step] = key;
}

Object.assign(STEPS.computer, {
  design: "computer:type", coding: "computer:type", debug: "computer:type",
  launch: "computer:video", trial: "computer:game",
});

// Steps that move just like another one, with something else in the hands.
export const SAME_POSE = {
  shared_stew_eat: "shared_seollal_eat",
  shared_pork_feed: "shared_chuseok_feed",
  shared_pork_taste: "shared_chuseok_taste",
  shared_floor_clear: "shared_holiday_clear",
  shared_floor_wipe: "shared_holiday_wipe",
  shared_birthday_wait: "shared_stew_wait",
  shared_birthday_soup: "shared_seollal_eat",
  shared_birthday_clear: "shared_holiday_clear",
  shared_birthday_wipe: "shared_holiday_wipe",
  shared_dol_offer: "shared_yut_move",
  shared_dol_cheer: "shared_yut_point",
  shared_dol_clap: "shared_chuseok_laugh",
  shared_dol_feed: "shared_chuseok_feed",
  shared_dol_taste: "shared_chuseok_taste",
  shared_dol_eat: "shared_pork_eat",
  shared_dol_clear: "shared_holiday_clear",
  shared_dol_wipe: "shared_holiday_wipe",
  shared_cake_wait: "shared_stew_wait",
  shared_cake_light: "shared_stew_cook",
  shared_cake_sing: "shared_chuseok_laugh",
  shared_cake_eat: "shared_seollal_eat",
  shared_cake_clear: "shared_holiday_clear",
  shared_cake_wipe: "shared_holiday_wipe",
  shared_tree_cheer: "shared_dart_bull",
  shared_gift_show: "shared_dol_raise",
  shared_gift_clap: "shared_chuseok_laugh",
  shared_gift_tidy: "shared_holiday_clear",
  shared_ondol_tuck: "shared_gift_open",
  shared_ondol_peel: "shared_chuseok_shape",
  shared_ondol_feed: "shared_chuseok_feed",
  shared_ondol_taste: "shared_chuseok_taste",
  shared_ondol_warm: "shared_pyeongsang_cool",
  shared_ondol_fold: "shared_pyeongsang_tidy",
  shared_ondol_gather: "shared_holiday_clear",
  shared_fire_light: "shared_stew_cook",
  shared_fire_wait: "shared_stew_wait",
  shared_fire_bank: "shared_stew_cook",
  shared_fire_drowse: "shared_ondol_doze",
  shared_azalea_look: "shared_dol_look",
  shared_azalea_point: "shared_yut_point",
  shared_azalea_admire: "shared_chuseok_laugh",
  shared_hammock_hum: "shared_tree_admire",
  shared_hammock_greet: "shared_dart_bull",
  shared_camp_lamp: "shared_yut_point",
  shared_camp_unroll: "shared_gift_open",
  shared_camp_guess: "shared_yut_point",
  shared_camp_dim: "shared_yut_point",
  shared_camp_roll: "shared_pyeongsang_tidy",
  shared_frame_listen: "shared_frame_look",
  shared_frame_smile: "shared_tree_admire",
  // LIFE-11: a linked person's resident leaves and comes back as on any trip.
  family_leave: "outing_prepare",
  family_return: "outing_return",
};

// The table key for a resident's current activity and step, or null when it has no entry.
// A person playing ball (ballStep throw or wait) takes the ball pose whatever the activity says.
export function poseKeyOf(activity, { computerMode = null, coffeeStage = null, washStep = null, mirrorStep = null, ballStep = null } = {}) {
  if (ballStep && STEPS.ball[ballStep]) return STEPS.ball[ballStep];
  if (activity === "computer") return STEPS.computer[computerMode ?? "type"] ?? null;
  if (activity === "coffee") return STEPS.coffee[coffeeStage ?? "sip"] ?? null;
  if (activity === "wash" || activity === "toilet") return STEPS.wash[washStep ?? "hands"] ?? null;
  if (activity === "shower") return STEPS.wash.dry;
  if (activity === "mirror") return STEPS.mirror[mirrorStep ?? "brush"] ?? null;
  const key = SAME_POSE[activity] ?? activity;
  return POSES[key] ? key : null;
}

const smooth = (x) => x * x * (3 - 2 * x);
const hash = (n) => {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
};

// Where a cycle is at `time`: the beat's name, its progress u (0..1), its length, and how far out
// the reaching hands are (0 at the still pose, 1 on the target). Cycles come in pairs: the first
// one's hold is longer by up to 20% and the second one's shorter by the same, so residents doing the
// same thing drift apart while the beat stays a pure function of time and phase.
const beat = { name: "", u: 0, length: 1, reach: 1 };
export function beatAt(cycle, time, phase = 0) {
  const beats = cycle.beats;
  let total = 0, hold = 0, settles = false;
  for (const [name, length] of beats) {
    total += length;
    if (name === "hold") hold += length;
    if (name === "settle") settles = true;
  }
  const t = time + phase * 1.913;
  const pair = Math.floor(t / (2 * total));
  const shift = hold * 0.2 * hash(pair + phase * 7.1);
  let local = t - pair * 2 * total;
  let stretch = shift;
  if (local >= total + shift) { local -= total + shift; stretch = -shift; }
  for (const [name, length] of beats) {
    const own = name === "hold" ? length + stretch * (length / hold) : length;
    if (local < own || name === beats.at(-1)[0]) {
      const u = Math.max(0, Math.min(1, local / own));
      beat.name = name; beat.u = u; beat.length = own;
      // `rest` names a use beat played with the hands already back, after settle.
      beat.reach = name === "reach" ? smooth(u) : name === "settle" ? 1 - smooth(u)
        : (name === "hold" || name === cycle.rest) && settles ? 0 : 1;
      return beat;
    }
    local -= own;
  }
  return beat;
}

// Each use beat's per-hand amplitudes, read once from USE_BEATS.
const AMPLITUDES = {};
for (const [name, m] of Object.entries(USE_BEATS)) {
  AMPLITUDES[name] = {
    arm: [(m.arm ?? 0) + (m.arm0 ?? 0), (m.arm ?? 0) + (m.arm1 ?? 0)],
    elbow: [(m.elbow ?? 0) + (m.elbow0 ?? 0), (m.elbow ?? 0) + (m.elbow1 ?? 0)],
  };
}

// The use beat's motion this frame, as amplitudes for each channel (zero outside a use beat).
const use = { arm: [0, 0], armZ: [0, 0], elbow: [0, 0], spine: 0, head: 0, prop: 0, lift: 0, tilt: 0 };
function useMotion(current, time, phase, stroke = null) {
  use.arm[0] = use.arm[1] = use.armZ[0] = use.armZ[1] = use.elbow[0] = use.elbow[1] = 0;
  use.spine = use.head = use.prop = use.lift = use.tilt = 0;
  const motion = current && USE_BEATS[current.name];
  if (!motion) return use;
  // Ease the swing in and out over 0.2 s at the beat's edges so it never snaps.
  const edge = Math.min(1, current.u * current.length / 0.2, (1 - current.u) * current.length / 0.2);
  const pulse = motion.pulse ? Math.sin(Math.PI * current.u) : 0;
  const amp = AMPLITUDES[current.name];
  if (motion.stroke) {
    // The pen strokes at the project tool's own rate and range (scene/projects.js).
    const wave = stroke ? Math.sin(time * stroke.rate + phase) * edge * stroke.range : 0;
    use.arm[1] = wave * 0.6;
    use.elbow[1] = wave * 0.8;
    use.head = (motion.head ?? 0) * wave;
    return use;
  }
  for (let i = 0; i < 2; i++) {
    const wave = motion.pulse ? pulse : Math.sin(time * motion.wave + phase + (motion.alternate && i === 0 ? Math.PI : 0)) * edge;
    use.arm[i] = amp.arm[i] * wave;
    use.armZ[i] = (motion.armZ ?? 0) * wave * (i === 0 ? -1 : 1);
    use.elbow[i] = amp.elbow[i] * wave;
  }
  const wave = motion.pulse ? pulse : Math.sin(time * motion.wave + phase) * edge;
  use.spine = (motion.spine ?? 0) * wave;
  use.head = (motion.head ?? 0) * wave;
  use.prop = (motion.prop ?? 0) * wave;
  use.lift = (motion.lift ?? 0) * wave;
  use.tilt = (motion.tilt ?? 0) * wave;
  return use;
}

const up = new THREE.Vector3(0, 1, 0);
const world = new THREE.Vector3();
const shift = new THREE.Vector3();
const rest = { arm: [0, 0], armZ: [0, 0], elbow: [0, 0] };
const quat = new THREE.Quaternion();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler();

// The world point a reach aims at, or null when its object is missing.
function targetOf(rig, spec, furniture) {
  if (spec.on === "prop" || spec.on === "book") {
    const held = spec.on === "prop" ? rig.prop : rig.book;
    if (!held) return null;
    held.updateWorldMatrix(true, false);
    return held.localToWorld(world.set(spec.at[0], spec.at[1], spec.at[2]));
  }
  // A contact is a point in the furniture's frame, or { node, at } for a part that moves (a robot
  // vacuum's body leaves its dock). spread then moves it along the resident's own x, so each hand
  // takes its side whichever way the resident faces.
  const contact = spec.on === "furniture" ? furniture?.userData?.contacts?.[spec.contact] : null;
  if (contact) {
    const node = Array.isArray(contact) ? furniture : contact.node;
    const at = Array.isArray(contact) ? contact : contact.at;
    node.updateWorldMatrix(true, false);
    node.localToWorld(world.set(at[0], at[1], at[2]));
    if (spec.spread) {
      rig.root.updateWorldMatrix(true, false);
      world.add(shift.setFromMatrixColumn(rig.root.matrixWorld, 0).multiplyScalar(spec.spread));
    }
    return world;
  }
  if (!spec.at) return null;
  rig.root.updateWorldMatrix(true, false);
  // Keep the button, tap and handle in the original working frame. Face
  // gestures and grips on carried props follow the turned resident instead.
  if (spec.on === "work" && rig.workTurn) {
    world.fromArray(spec.sideAt);
    world.x = world.x * Math.sign(rig.workTurn) + (spec.spread ?? 0);
    world.applyAxisAngle(up, -rig.workTurn);
  } else world.fromArray(spec.at);
  return rig.root.localToWorld(world);
}

// Reach one hand: the IK result, mixed with the still pose by the beat's reach weight.
function reachHand(rig, spec, furniture, weight, lean, hand = spec.hand) {
  const target = targetOf(rig, spec, furniture);
  if (!target) return;
  const arm = rig.arms[hand], elbow = rig.elbows[hand];
  const x = arm.rotation.x, z = arm.rotation.z, e = elbow.rotation.x;
  const spine = rig.spine.rotation.x;
  if (lean) leanToward(rig, hand, target, Math.max(spine, 0.5));
  const leaned = rig.spine.rotation.x;
  rig.spine.rotation.x = spine + (leaned - spine) * weight;
  if (!reachArm(rig, hand, target)) return;
  arm.rotation.x = x + (arm.rotation.x - x) * weight;
  arm.rotation.z = z + (arm.rotation.z - z) * weight;
  elbow.rotation.x = e + (elbow.rotation.x - e) * weight;
}

// Put the prop where the entry holds it: in a hand socket (optionally kept upright in the
// resident's frame) or at a point in front of the resident.
function placeProp(rig, spec, reach, useProp, useLift) {
  const prop = rig.prop;
  // A meal's dish stays where the meal motion puts it.
  if (prop.userData?.dish) return;
  if (spec.hand === 0 || spec.hand === 1) {
    const socket = handSocket(rig, spec.hand);
    if (prop.parent !== socket) attachProp(rig, prop, { hand: spec.hand });
    const r = spec.rotation ?? [0, 0, 0];
    if (spec.upright) {
      // Offset and rotation in the resident's frame, so the prop sits in front of the hand and stays
      // level however the arm turns: undo the arm's turn, then tip it by the pose and beat.
      rig.root.updateWorldMatrix(true, false);
      socket.updateWorldMatrix(true, false);
      socket.getWorldQuaternion(quat).invert();
      rig.root.getWorldQuaternion(turn);
      quat.multiply(turn);
      prop.position.set(spec.offset[0], spec.offset[1], spec.offset[2]).applyQuaternion(quat);
      prop.quaternion.copy(quat).multiply(turn.setFromEuler(euler.set(r[0] + useProp, r[1], r[2])));
    } else {
      prop.position.set(spec.offset[0], spec.offset[1], spec.offset[2]);
      prop.rotation.set(r[0] + useProp, r[1], r[2]);
    }
    return;
  }
  if (spec.hand === "head") {
    // Worn: it follows every nod.
    if (prop.parent !== rig.head) rig.head.add(prop);
    prop.position.fromArray(spec.offset);
    prop.rotation.set(0, 0, 0);
    return;
  }
  if (prop.parent !== rig.root) attachProp(rig, prop);
  const at = rig.workTurn && spec.sideOffset ? spec.sideOffset : spec.offset, low = spec.lowered ?? at;
  prop.position.set(low[0] + (at[0] - low[0]) * reach, low[1] + (at[1] - low[1]) * reach + useLift, low[2] + (at[2] - low[2]) * reach);
  const r = spec.rotation ?? [0, 0, 0];
  prop.rotation.set(r[0], r[1], r[2] + useProp);
}

// Apply a table entry on top of what applyCharacterMotion already wrote. `look` is the head yaw and
// `nod` the speaking nod. Standing entries also set the legs (crouching when asked); seated ones keep
// the seat's legs. Returns true when it applied.
export function applyPoseEntry(rig, entry, { sitting = false, motion = true, time = 0, phase = 0, look = 0, nod = 0, furniture = null, footY = null } = {}) {
  if (!rig?.spine || !entry) return false;
  // Mirror the one-handed button press or door pull, including its beat.
  const mirror = rig.workTurn < 0 && entry.reach?.length === 1 && entry.reach[0].on === "work";
  const p = entry.pose;
  const current = motion && entry.cycle ? beatAt(entry.cycle, time, phase) : null;
  const weight = current ? current.reach : 1;
  const u = useMotion(current, time, phase, rig.stroke);
  // Where the body is while the hands are not out (a bow straightens up again).
  if (entry.away && weight < 1) {
    u.spine += (entry.away.spine ?? 0) * (1 - weight);
    u.head += (entry.away.head ?? 0) * (1 - weight);
    u.tilt += (entry.away.tilt ?? 0) * (1 - weight);
  }
  rig.spine.rotation.set(p.spine[0] + u.spine, p.spine[1], p.spine[2]);
  rig.pelvis.rotation.set(0, 0, 0);
  rig.head.rotation.set(p.head[0] + u.head + nod, look + p.head[1], p.head[2], "YXZ");
  for (let i = 0; i < 2; i++) {
    const splay = rig.restSplay?.[i] ?? 0;
    const source = mirror ? 1 - i : i;
    rest.arm[i] = p.arms[source][0] + u.arm[source];
    rest.armZ[i] = splay + p.arms[i][1] + u.armZ[i];
    rest.elbow[i] = p.elbows[source] + u.elbow[source];
    rig.arms[i].rotation.x = rest.arm[i];
    rig.arms[i].rotation.z = rest.armZ[i];
    rig.elbows[i].rotation.x = rest.elbow[i];
  }
  // The throwing arm follows the ball's flight instead of a beat: wound up while the ball is held,
  // straight out at the release.
  if (entry.throw) {
    const swing = throwArm(time, motion);
    rig.arms[1].rotation.x = swing;
    rig.elbows[1].rotation.x = p.elbows[1] * Math.max(0, Math.min(1, (-swing - 1.5) / 0.7));
  }
  if (!sitting) {
    rig.pelvis.position.y = rig.pelvisY ?? rig.pelvis.position.y;
    for (const leg of rig.legs) leg.rotation.x = 0;
    for (const knee of rig.knees) knee.rotation.x = 0;
    if (p.crouch && footY !== null) crouchLegs(rig, p.crouch, footY);
  }
  // Kneeling: the thighs forward and the shins folded back beneath them. The seat height fits it.
  // Bending over from the hips (tilt) leaves the knees where they are.
  const tilt = (p.tilt ?? 0) + u.tilt;
  if (sitting && p.kneel) rig.pelvis.rotation.x = tilt;
  if (sitting && p.kneel) rig.legs.forEach((leg, i) => {
    leg.rotation.x = -1.5 - tilt;
    leg.rotation.z = i ? 0.2 : -0.2;
    rig.knees[i].rotation.x = KNEEL_BEND;
  });
  if (entry.glad) for (const eye of rig.eyes ?? []) {
    if (!eye.happy) continue;
    eye.happy.visible = true;
    eye.mesh.visible = false;
  }
  const reaches = entry.reach ?? [];
  // An upright entry keeps its head where the pose puts it (an eye at an eyepiece).
  let leaned = Boolean(entry.upright);
  for (const spec of reaches) {
    if (spec.on === "prop") continue;
    const hand = mirror ? 1 - spec.hand : spec.hand;
    reachHand(rig, spec, furniture, weight, !leaned, hand);
    leaned = true;
    // Keep the use beat's motion on top of the reached arm.
    rig.arms[hand].rotation.x += u.arm[spec.hand];
    rig.arms[hand].rotation.z += u.armZ[spec.hand];
    rig.elbows[hand].rotation.x += u.elbow[spec.hand];
  }
  if (entry.prop && rig.prop && !rig.prop.userData?.contacts?.grip) {
    placeProp(rig, entry.prop, weight, u.prop, u.lift);
    // Something not yet taken is not in the hand, and paper folded stays folded.
    if (entry.prop.hidden) rig.prop.visible = !entry.prop.hidden.includes(current?.name);
    if (entry.prop.fold) {
      const folded = current?.name === entry.prop.fold ? current.u : current?.name === "hold" ? 1 : 0;
      rig.prop.scale.x = 1 - folded / 2;
    }
  }
  else if (entry.propShift && rig.prop) {
    const offset = rig.workTurn < 0 ? entry.leftShift : rig.workTurn > 0 ? entry.rightShift : null;
    rig.prop.position.add(shift.fromArray(offset ?? entry.propShift));
    if (entry.propTip !== undefined) rig.prop.rotation.x *= entry.propTip;
    if (entry.propYaw !== undefined) rig.prop.rotation.y = entry.propYaw;
  }
  // Before the hands go to it, so that they stay on the bowl.
  if (entry.browse && motion && !sitting) browseAbout(rig, time + phase);
  const onProp = reaches.filter((spec) => spec.on === "prop");
  // Carried in both hands all round: it goes up and down with the beat and stays between the hands,
  // wherever the short arms can really take it.
  if (entry.held && rig.prop) holdBoth(rig, rig.prop, [0, 1].map((hand) => onProp.find((spec) => spec.hand === hand).at));
  else for (const spec of onProp) reachHand(rig, spec, furniture, weight, false);
  if (entry.device) deviceGesture(rig, entry.device, motion, time + phase);
  return true;
}

// A round of looking through a kitchen: along the shelves to one side and the other, weight going
// from foot to foot with it, then down to the bowl to turn it, stir and taste from it.
export const BROWSE_ROUND = 8;
function browseAbout(rig, time) {
  const t = ((time % BROWSE_ROUND) + BROWSE_ROUND) % BROWSE_ROUND;
  const window = (from, full, until, gone) => {
    const u = Math.max(0, Math.min(1, (t - from) / (full - from), (gone - t) / (gone - until)));
    return u * u * (3 - 2 * u);
  };
  const side = window(0.1, 0.9, 1.7, 2.6) - window(2, 2.9, 3.6, 4.4);
  const stir = window(4.2, 4.8, 5.8, 6.3), taste = window(6, 6.7, 7.2, 7.9);
  rig.head.rotation.y += 0.62 * side;
  rig.head.rotation.x += 0.12 * stir - 0.14 * taste;
  rig.head.rotation.z += 0.1 * side;
  rig.spine.rotation.y += 0.24 * side;
  rig.spine.rotation.z -= 0.05 * side;
  rig.pelvis.position.x += 0.016 * side;
  const prop = rig.prop;
  if (!prop) return;
  const circle = (t - 4.2) * 5;
  prop.position.x += 0.016 * side + 0.012 * stir * Math.sin(circle);
  prop.position.y += 0.035 * taste;
  prop.position.z += 0.01 * stir * Math.cos(circle) - 0.012 * taste;
  prop.rotation.y += 0.5 * side + 0.35 * stir * Math.sin(circle);
  prop.rotation.x -= 0.4 * taste;
}

function deviceGesture(rig, kind, moving, t) {
  const wave = moving ? Math.sin(t * Math.PI / 2) : 0;
  const lift = moving ? (1 + wave) / 2 : 1;
  switch (kind) {
    case "welcome":
      if (moving) {
        rig.arms[1].rotation.z += 0.43 * Math.sin(t * 9);
        rig.spine.rotation.z += 0.09 * Math.sin(t * 4.5);
      }
      break;
    case "point":
      rig.legs[1].rotation.x = 0.22 * (moving ? Math.min(1, lift * 2) : 1);
      if (rig.knees) rig.knees[1].rotation.x = rig.legs[1].rotation.x * -0.9; // the shin stays upright, the sole down
      rig.arms[1].rotation.x += 0.7 * (1 - lift);
      rig.head.rotation.y += 0.1 * wave;
      break;
    case "gauge": {
      // The needle wavers, and the eyes go with it. A still pose looks to one side of the dial.
      const swing = moving ? Math.sin(t * 1.6) : 0.7;
      rig.head.rotation.y += 0.3 * swing;
      rig.head.rotation.z += 0.08 * swing;
      break;
    }
    case "wonder":
      rig.head.rotation.z = moving ? 0.24 * Math.max(0, Math.sin(t * 1.3)) : 0.2;
      break;
    case "bloom":
      // A little bounce while the hands are together; a still pose keeps the head tipped up.
      rig.spine.rotation.z = 0.09 * wave;
      if (moving) for (const elbow of rig.elbows) elbow.rotation.x += 0.34 * Math.max(0, Math.sin(t * 7));
      rig.head.rotation.x -= moving ? 0.12 * lift : 0.1;
      break;
    case "nod": {
      // Two beats a second. A still pose keeps the head down and the toe up.
      const beat = moving ? Math.max(0, Math.sin(t * Math.PI * 2)) : 1;
      rig.head.rotation.x += 0.3 * beat;
      rig.head.rotation.z += moving ? 0.05 * Math.sin(t * Math.PI) : 0.05;
      rig.legs[1].rotation.x -= 0.14 * beat;
      break;
    }
    case "clutch": {
      // Every five seconds: in closer, the fist comes up and pumps, then back.
      const at = moving ? t % 5 : 3.4;
      const rise = Math.max(0, Math.min(1, (at - 2.6) / 0.5, (4.6 - at) / 0.5));
      rig.spine.rotation.x += 0.12 * rise + (moving ? 0.03 * Math.sin(t * 2) : 0);
      rig.arms[1].rotation.x -= 0.6 * rise;
      rig.elbows[1].rotation.x -= (0.85 + (moving ? 0.25 * Math.sin(t * 14) : 0)) * rise;
      rig.head.rotation.y += moving ? 0.08 * Math.sin(t * 1.7) * (1 - rise) : 0;
      break;
    }
    case "notice":
      rig.head.rotation.y -= 0.55 * (1 - lift);
      rig.head.rotation.x += 0.24 * (1 - lift);
      break;
    case "cheer":
      for (const arm of rig.arms) arm.rotation.x += 1.45 * (1 - lift);
      rig.spine.rotation.z = 0.12 * wave;
      break;
    case "tap":
      rig.legs[1].rotation.x = moving ? -0.25 * Math.max(0, Math.sin(8 * t)) * (1 - lift) : -0.17;
      rig.spine.rotation.x -= 0.31 * (1 - lift);
      rig.head.rotation.y += 0.22 * wave;
      break;
    case "waft":
      rig.spine.rotation.x -= 0.21 * lift;
      rig.head.rotation.x -= 0.36 * lift;
      rig.elbows[1].rotation.x += 0.95 * (1 - lift) + (moving ? 0.39 * lift * Math.sin(8 * t) : 0);
      break;
    case "inhale":
      rig.head.rotation.x += 0.43 * (1 - lift);
      rig.spine.rotation.x += 0.14 * (1 - lift);
      for (const arm of rig.arms) arm.rotation.x += 0.32 * (1 - lift);
      for (const eye of rig.eyes) eye.mesh.scale.y *= 1 - 0.93 * Math.min(1, lift * 2);
      break;
    case "mist":
      for (const elbow of rig.elbows) elbow.rotation.x += 1.52 * (1 - lift);
      rig.head.rotation.z = 0.15 * wave;
      break;
    case "shade":
      rig.head.rotation.y -= 0.8 * (1 - lift);
      if (rig.shadeEyes) rig.arms[1].rotation.x += 1.3 * (1 - lift);
      else {
        rig.arms[1].rotation.x = -0.26;
        rig.elbows[1].rotation.x = -0.32;
      }
      break;
    case "dance":
      if (moving) {
        const beat = Math.sin(t * Math.PI * 2);
        rig.spine.rotation.z = 0.18 * beat;
        rig.head.rotation.z = -0.11 * beat;
        rig.legs[0].rotation.x = -0.29 * Math.max(0, beat);
        rig.legs[1].rotation.x = 0.29 * Math.min(0, beat);
      }
  }
}
