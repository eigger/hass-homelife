// Pose table (MOT-03): activities whose clay-person pose is data instead of branches in
// applyCharacterMotion. Each entry is a still pose (shown as is with reduced motion), the hands it
// reaches with, the prop it holds and a beat cycle. Activities missing here keep the older motion
// in character-motion.js, and models without a spine (robots, Mori, pets) always do.
//
// Joint values are radians in each joint's own frame. Arms are [pitch x, splay change z] (negative
// x lifts the arm forward), elbows bend forward when negative, spine and head bend down when
// positive, hips swing the thigh forward when negative and knees bend back when positive. Points
// are in resident units: "self" points in the resident group's frame (+z in front, y up from the
// feet), "prop" points in the held prop's frame, and "furniture" names a contact the furniture model
// lists in userData.contacts (with a "self" point as the fallback; spread shifts it along the
// resident's own x, in resident units).
import { leanToward, reachArm, crouchLegs } from "./arm-ik.js";
import { attachProp, handSocket } from "./character-rig.js";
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
  sip: { pulse: true, arm1: -0.18, elbow1: -0.3, head: -0.18 },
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
};

const pose = (spine, head, arms, elbows, extra = {}) => ({ spine, head, arms, elbows, ...extra });

export const POSES = {
  // At the computer (seated): typing leans in with both hands on the keys, gaming holds a pad close
  // together, video leans back with the hands in the lap.
  "computer:type": {
    pose: pose([0.14, 0, 0], [0.12, 0, 0], [[-0.7, 0], [-0.7, 0]], [-0.6, -0.6]),
    reach: [{ hand: 1, on: "self", at: [0.04, 0.2, 0.072] }, { hand: 0, on: "self", at: [-0.04, 0.2, 0.072] }],
    cycle: { beats: [["type", 3.2], ["hold", 0.8]] },
  },
  "computer:game": {
    pose: pose([0.08, 0, 0], [0.06, 0, 0.14], [[-0.6, 0], [-0.6, 0]], [-0.9, -0.9]),
    reach: [{ hand: 1, on: "self", at: [0.022, 0.215, 0.07] }, { hand: 0, on: "self", at: [-0.022, 0.215, 0.07] }],
    cycle: { beats: [["pad", 4], ["hold", 0.6]] },
  },
  "computer:video": {
    pose: pose([-0.08, 0, 0], [0.02, 0, 0], [[-0.38, 0.05], [-0.38, -0.05]], [-0.7, -0.7]),
    cycle: { beats: [["watch", 5]] },
  },
  // Coffee: one hand on the machine's button, then waiting while it brews; the cup comes up toward
  // the mouth for a sip and goes back down to chest height (the other hand is too short to cross
  // over and help).
  "coffee:brew": {
    pose: pose([0.1, 0, 0], [0.12, 0, 0], [[-0.2, 0], [-0.3, 0]], [-0.5, -0.6]),
    reach: [{ hand: 1, on: "self", at: [0.035, 0.25, 0.085] }],
    cycle: { beats: [["reach", 0.5], ["press", 0.7], ["settle", 0.5], ["hold", 2.6]] },
  },
  "coffee:sip": {
    pose: pose([0, 0, 0], [0.06, 0, 0], [[-0.2, 0], [-0.75, -0.3]], [-0.3, -1.15]),
    prop: { hand: 1, upright: true, offset: [0, 0.0, 0.04] },
    cycle: { beats: [["sip", 1.3], ["hold", 2.2]] },
  },
  // Washbasin: rubbing the hands under the tap, splashing the face bent over the bowl, the
  // toothbrush at the mouth, and both hands pressing the towel to the face.
  "wash:hands": {
    pose: pose([0.2, 0, 0], [0.14, 0, 0], [[-0.6, 0], [-0.6, 0]], [-0.5, -0.5]),
    reach: [{ hand: 1, on: "self", at: [0.035, 0.18, 0.078] }, { hand: 0, on: "self", at: [-0.035, 0.18, 0.078] }],
    cycle: { beats: [["scrub", 2.4], ["hold", 0.7]] },
  },
  "wash:face": {
    pose: pose([0.36, 0, 0], [0.26, 0, 0], [[-1.6, 0], [-1.6, 0]], [-1.1, -1.1]),
    reach: [{ hand: 1, on: "self", at: [0.045, 0.27, 0.115] }, { hand: 0, on: "self", at: [-0.045, 0.27, 0.115] }],
    cycle: { beats: [["splash", 1.6], ["hold", 0.6]] },
  },
  // The toothbrush is held up at the mouth, which is past the short arm's reach, so the hand grips
  // the end of the handle.
  "wash:teeth": {
    pose: pose([0.04, 0, 0], [0, 0, 0], [[-0.15, 0], [-1.4, 0]], [-0.2, -1.5]),
    prop: { hand: null, offset: [0.03, 0.26, 0.1], rotation: [1.3, 0, -0.35] },
    reach: [{ hand: 1, on: "prop", at: [0, -0.04, 0] }],
    cycle: { beats: [["brush", 2.4], ["hold", 0.5]] },
  },
  "wash:dry": {
    pose: pose([0.06, 0, 0], [-0.1, 0, 0], [[-1.4, 0], [-1.4, 0]], [-1.2, -1.2]),
    prop: { hand: null, offset: [0, 0.285, 0.105], rotation: [0.15, 0, 0] },
    reach: [{ hand: 1, on: "prop", at: [0.055, 0, -0.012] }, { hand: 0, on: "prop", at: [-0.055, 0, -0.012] }],
    cycle: { beats: [["pat", 2], ["hold", 0.6]] },
  },
  // Refilling a pet bowl: crouched and bent over it, the food bag tipped toward the bowl.
  refill_bowl: {
    pose: pose([0.34, 0, 0], [0.16, 0, 0], [[-0.25, 0.08], [-0.8, 0]], [-0.5, -0.4], { crouch: 0.016 }),
    prop: { hand: 1, upright: true, offset: [0, -0.01, 0.045], rotation: [0.7, 0, 0] },
    reach: [{ hand: 1, on: "furniture", contact: "bowl_rim", at: [0.02, 0.1, 0.2] }],
    cycle: { beats: [["reach", 0.6], ["pour", 1.4], ["settle", 0.5], ["hold", 1.2]] },
  },
  // Helping a stuck robot vacuum: crouched low, both hands reaching down to it.
  vacuum_help: {
    pose: pose([0.42, 0, 0], [0.12, 0, 0], [[-0.6, 0], [-0.6, 0]], [-0.4, -0.4], { crouch: 0.02 }),
    reach: [{ hand: 1, on: "furniture", contact: "top", at: [0.03, 0.06, 0.2], spread: 0.022 }, { hand: 0, on: "furniture", contact: "top", at: [-0.03, 0.06, 0.2], spread: -0.022 }],
    cycle: { beats: [["reach", 0.6], ["poke", 1.6], ["settle", 0.5], ["hold", 1]] },
  },
  // Hanging laundry: the cloth is held up by its top corners in front of the chest (the big head
  // leaves no room higher up) and lifted to the line, the head tipped up to it.
  household_hang: {
    pose: pose([-0.06, 0, 0], [-0.16, 0, 0], [[-1.1, 0], [-1.1, 0]], [-0.6, -0.6]),
    prop: { hand: null, offset: [0, 0.215, 0.11], lowered: [0, 0.18, 0.12] },
    reach: [{ hand: 1, on: "prop", at: [0.06, 0.06, 0] }, { hand: 0, on: "prop", at: [-0.06, 0.06, 0] }],
    cycle: { beats: [["reach", 0.7], ["hang", 1.2], ["settle", 0.6], ["hold", 0.9]] },
  },
  // Cooking: both hands on the pan's handles, the right one stirring now and then.
  // The dish stays where the older motion puts it (propShift is added to that), turned so a pan's
  // handle points to the right hand instead of into the chest, and its toss tips it less (propTip).
  // The right hand holds the handle end (the near rim for dishes without one), the left the far side.
  cook: {
    pose: pose([0.04, 0, 0], [0.02, 0, 0], [[-0.9, 0], [-0.9, 0]], [-0.4, -0.4]),
    propShift: [0, 0, 0],
    propYaw: -1,
    propTip: 0.5,
    reach: [{ hand: 1, on: "prop", at: [0, 0.005, -0.13] }, { hand: 0, on: "prop", at: [-0.075, 0.01, 0] }],
    cycle: { beats: [["stir", 2.6], ["hold", 1.1]] },
  },
  // Peeking into the fridge: the right hand on the door, pulling it, bent in to look.
  peek_fridge: {
    pose: pose([0.18, 0, 0], [0.16, 0.1, 0], [[-0.15, 0], [-1.2, 0]], [-0.2, -0.4]),
    reach: [{ hand: 1, on: "self", at: [0.06, 0.27, 0.1] }],
    cycle: { beats: [["reach", 0.5], ["open", 1.2], ["settle", 0.5], ["hold", 1.4]] },
  },
  // Watering a plant: the can held out low in the right hand and tipped over the pot.
  water_plant: {
    pose: pose([0.2, 0, 0], [0.3, 0, 0], [[-0.2, 0.05], [-0.9, 0]], [-0.3, -0.3], { crouch: 0.008 }),
    prop: { hand: 1, upright: true, offset: [0, -0.01, 0.055], rotation: [0.35, 0, 0] },
    reach: [{ hand: 1, on: "self", at: [0.05, 0.16, 0.13] }],
    cycle: { beats: [["reach", 0.5], ["sprinkle", 1.5], ["settle", 0.5], ["hold", 1]] },
  },
};

// Stepped entries by activity and step, made once so looking one up builds no strings per frame.
const STEPS = {};
for (const key of Object.keys(POSES)) {
  const [activity, step] = key.split(":");
  if (step) (STEPS[activity] ??= {})[step] = key;
}

// The table key for a resident's current activity and step, or null when it has no entry.
export function poseKeyOf(activity, { computerMode = null, coffeeStage = null, washStep = null } = {}) {
  if (activity === "computer") return STEPS.computer[computerMode ?? "type"] ?? null;
  if (activity === "coffee") return STEPS.coffee[coffeeStage ?? "sip"] ?? null;
  if (activity === "wash" || activity === "toilet") return STEPS.wash[washStep ?? "hands"] ?? null;
  if (activity === "shower") return STEPS.wash.dry;
  return POSES[activity] ? activity : null;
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
      beat.reach = name === "reach" ? smooth(u) : name === "settle" ? 1 - smooth(u) : name === "hold" && settles ? 0 : 1;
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
const use = { arm: [0, 0], armZ: [0, 0], elbow: [0, 0], spine: 0, head: 0, prop: 0, lift: 0 };
function useMotion(current, time, phase) {
  use.arm[0] = use.arm[1] = use.armZ[0] = use.armZ[1] = use.elbow[0] = use.elbow[1] = 0;
  use.spine = use.head = use.prop = use.lift = 0;
  const motion = current && USE_BEATS[current.name];
  if (!motion) return use;
  // Ease the swing in and out over 0.2 s at the beat's edges so it never snaps.
  const edge = Math.min(1, current.u * current.length / 0.2, (1 - current.u) * current.length / 0.2);
  const pulse = motion.pulse ? Math.sin(Math.PI * current.u) : 0;
  const amp = AMPLITUDES[current.name];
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
  return use;
}

const world = new THREE.Vector3();
const shift = new THREE.Vector3();
const rest = { arm: [0, 0], armZ: [0, 0], elbow: [0, 0] };
const quat = new THREE.Quaternion();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler();

// The world point a reach aims at, or null when its object is missing.
function targetOf(rig, spec, furniture) {
  if (spec.on === "prop") {
    if (!rig.prop) return null;
    rig.prop.updateWorldMatrix(true, false);
    return rig.prop.localToWorld(world.set(spec.at[0], spec.at[1], spec.at[2]));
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
  return rig.root.localToWorld(world.set(spec.at[0], spec.at[1], spec.at[2]));
}

// Reach one hand: the IK result, mixed with the still pose by the beat's reach weight.
function reachHand(rig, spec, furniture, weight, lean) {
  const hand = spec.hand;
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
  if (prop.parent !== rig.root) attachProp(rig, prop);
  const at = spec.offset, low = spec.lowered ?? at;
  prop.position.set(low[0] + (at[0] - low[0]) * reach, low[1] + (at[1] - low[1]) * reach + useLift, low[2] + (at[2] - low[2]) * reach);
  const r = spec.rotation ?? [0, 0, 0];
  prop.rotation.set(r[0], r[1], r[2] + useProp);
}

// Apply a table entry on top of what applyCharacterMotion already wrote. `look` is the head yaw and
// `nod` the speaking nod. Standing entries also set the legs (crouching when asked); seated ones keep
// the seat's legs. Returns true when it applied.
export function applyPoseEntry(rig, entry, { sitting = false, motion = true, time = 0, phase = 0, look = 0, nod = 0, furniture = null, footY = null } = {}) {
  if (!rig?.spine || !entry) return false;
  const p = entry.pose;
  const current = motion && entry.cycle ? beatAt(entry.cycle, time, phase) : null;
  const weight = current ? current.reach : 1;
  const u = useMotion(current, time, phase);
  rig.spine.rotation.set(p.spine[0] + u.spine, p.spine[1], p.spine[2]);
  rig.pelvis.rotation.set(0, 0, 0);
  rig.head.rotation.set(p.head[0] + u.head + nod, look + p.head[1], p.head[2], "YXZ");
  for (let i = 0; i < 2; i++) {
    const splay = rig.restSplay?.[i] ?? 0;
    rest.arm[i] = p.arms[i][0] + u.arm[i];
    rest.armZ[i] = splay + p.arms[i][1] + u.armZ[i];
    rest.elbow[i] = p.elbows[i] + u.elbow[i];
    rig.arms[i].rotation.x = rest.arm[i];
    rig.arms[i].rotation.z = rest.armZ[i];
    rig.elbows[i].rotation.x = rest.elbow[i];
  }
  if (!sitting) {
    rig.pelvis.position.y = rig.pelvisY ?? rig.pelvis.position.y;
    for (const leg of rig.legs) leg.rotation.x = 0;
    for (const knee of rig.knees) knee.rotation.x = 0;
    if (p.crouch && footY !== null) crouchLegs(rig, p.crouch, footY);
  }
  const reaches = entry.reach ?? [];
  let leaned = false;
  for (const spec of reaches) {
    if (spec.on === "prop") continue;
    reachHand(rig, spec, furniture, weight, !leaned);
    leaned = true;
    // Keep the use beat's motion on top of the reached arm.
    rig.arms[spec.hand].rotation.x += u.arm[spec.hand];
    rig.arms[spec.hand].rotation.z += u.armZ[spec.hand];
    rig.elbows[spec.hand].rotation.x += u.elbow[spec.hand];
  }
  if (entry.prop && rig.prop) placeProp(rig, entry.prop, weight, u.prop, u.lift);
  else if (entry.propShift && rig.prop) {
    rig.prop.position.add(shift.fromArray(entry.propShift));
    if (entry.propTip !== undefined) rig.prop.rotation.x *= entry.propTip;
    if (entry.propYaw !== undefined) rig.prop.rotation.y = entry.propYaw;
  }
  for (const spec of reaches) {
    if (spec.on !== "prop") continue;
    reachHand(rig, spec, furniture, weight, false);
  }
  return true;
}
