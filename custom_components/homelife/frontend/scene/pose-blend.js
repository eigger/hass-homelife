// Pose transitions: when a resident's pose changes (a new activity or step, sitting down, starting
// to walk), the joints cross-fade from where they were to the new motion instead of snapping in
// one frame. Steady poses pass through untouched, so cyclic motion keeps its full amplitude and the
// new cycle eases in from rest. Elapsed seconds only; nothing is saved.
export const POSE_BLEND_SECONDS = 0.3;
// A longer gap (hidden tab, reduced motion, a rebuilt model) starts the next pose without a blend.
const STALE_SECONDS = 0.5;

const smooth = (x) => x * x * (3 - 2 * x);

// The motion inputs that pick a pose. Time, phase and speech only animate within one. Written into
// a reused array so a steady frame allocates nothing.
const KEY_LENGTH = 26;
const scratch = new Array(KEY_LENGTH);
function writeKey(values, info, rig, sleeping) {
  scratch[0] = info.activity; scratch[1] = Boolean(info.walk); scratch[2] = Boolean(info.sitting);
  scratch[3] = Boolean(sleeping); scratch[4] = Boolean(info.reclined); scratch[5] = info.computerMode;
  scratch[6] = info.coffeeStage; scratch[7] = info.mirrorStep; scratch[8] = info.washStep;
  scratch[9] = info.petBedStep; scratch[10] = info.catTreeStep; scratch[11] = info.ballStep;
  scratch[12] = info.reaction; scratch[13] = rig.parcelPose; scratch[14] = Boolean(rig.prop);
  scratch[15] = Boolean(rig.talking); scratch[16] = Boolean(info.filling); scratch[17] = Boolean(rig.cupFocused || rig.mealFocused);
  scratch[18] = rig.mealRaise ? "arriving" : rig.mealCarry ? "carry" : rig.mealTable ? "table" : null;
  scratch[19] = rig.choreReady ?? null;
  // A change of speaker, partner or feeling (social-motion.js).
  scratch[20] = rig.speaking ?? null; scratch[21] = rig.social ?? null; scratch[22] = rig.pairRole ?? null;
  // Play with the cat wand poses the cat on top (cat-play.js).
  scratch[23] = Boolean(rig.playing);
  scratch[24] = info.photoActive ?? null;
  scratch[25] = info.snackActive ?? null;
  let changed = false;
  for (let i = 0; i < KEY_LENGTH; i++) {
    if (values[i] !== scratch[i]) { values[i] = scratch[i]; changed = true; }
  }
  return changed;
}

// Every joint channel applyCharacterMotion writes, in a fixed order, as [object, axis] pairs.
function channelsOf(rig) {
  const channels = [];
  const add = (target, axes) => { for (const axis of axes) channels.push([target, axis]); };
  if (rig.head) add(rig.head.rotation, "xyz");
  if (rig.root) add(rig.root.rotation, "z");
  for (const arm of rig.arms ?? []) add(arm.rotation, "xz");
  for (const leg of rig.legs ?? []) { add(leg.rotation, "xz"); add(leg.position, "y"); }
  if (rig.pelvis) { add(rig.pelvis.rotation, "xyz"); add(rig.pelvis.position, "xyz"); }
  if (rig.spine) {
    add(rig.spine.rotation, "xyz");
    add(rig, ["cupTip", "cupYaw", "mealLift", "mealDip", "mealCarry", "mealRaise", "mealTable", "mealTalk", "mealRest", "cupToast"]);
  }
  for (const knee of rig.knees ?? []) add(knee.rotation, "x");
  for (const elbow of rig.elbows ?? []) add(elbow.rotation, "x");
  const pet = rig.petPose;
  if (pet) {
    add(pet.body.position, "y"); add(pet.body.rotation, "xyz");
    add(pet.head.position, "xyz"); add(pet.head.rotation, "xyz");
    add(pet.tailPivot.rotation, "x");
    for (const ear of pet.ears ?? []) add(ear.rotation, "x");
  }
  // Mori leans with its whole body and moves its leaves (companion-motion.js).
  if (rig.trunk) { add(rig.trunk.position, "y"); add(rig.trunk.rotation, "xyz"); add(rig.trunk.scale, "xyz"); }
  for (const leaf of rig.leaves ?? []) add(leaf.mesh.rotation, "z");
  return channels;
}

// Joints are added after the model is built (Mori's drawing arms), so the channel list follows them.
const shapeOf = (rig) => (rig.head ? 1 : 0) + (rig.root ? 2 : 0) + (rig.petPose ? 4 : 0) +
  8 * (rig.arms?.length ?? 0) + 256 * (rig.legs?.length ?? 0) +
  4096 * ((rig.pelvis ? 1 : 0) + (rig.spine ? 2 : 0)) + 16384 * (rig.knees?.length ?? 0) + 262144 * (rig.elbows?.length ?? 0);

// Call right after applyCharacterMotion (before gestures add to it) with the same sleeping value it
// was given. Returns the blend weight, 1 when no transition is running.
export function blendPose(rig, info, time, sleeping = info.sleeping) {
  if (!rig) return 1;
  const shape = shapeOf(rig);
  let state = rig.poseBlend;
  if (!state || state.shape !== shape) {
    const channels = channelsOf(rig);
    state = rig.poseBlend = {
      shape, channels, key: new Array(KEY_LENGTH), start: -Infinity, seen: -Infinity,
      from: new Float32Array(channels.length), last: new Float32Array(channels.length),
    };
    writeKey(state.key, info, rig, sleeping);
  }
  const fresh = time >= state.seen && time - state.seen <= STALE_SECONDS;
  if (writeKey(state.key, info, rig, sleeping)) {
    if (fresh) state.from.set(state.last);
    state.start = fresh ? time : -Infinity;
  } else if (!fresh) {
    state.start = -Infinity;
  }
  state.seen = time;
  const elapsed = time - state.start;
  const weight = elapsed >= POSE_BLEND_SECONDS ? 1 : smooth(Math.max(0, elapsed) / POSE_BLEND_SECONDS);
  const { channels, from, last } = state;
  for (let i = 0; i < channels.length; i++) {
    const [target, axis] = channels[i];
    if (weight < 1) target[axis] = from[i] + (target[axis] - from[i]) * weight;
    last[i] = target[axis];
  }
  return weight;
}

// What was posed on top of the blend counts as the last pose, so the next change starts from it.
export function keepPose(rig) {
  const state = rig.poseBlend;
  if (!state) return;
  for (let i = 0; i < state.channels.length; i++) state.last[i] = state.channels[i][0][state.channels[i][1]];
}

// A changed pose rebuilds the resident's model. The new rig starts from the old one's last pose so
// the change still cross-fades; a rig with different joints starts fresh.
export function carryPoseBlend(fromRig, toRig) {
  const state = fromRig?.poseBlend;
  if (!state || !toRig || shapeOf(toRig) !== state.shape) return;
  toRig.poseBlend = { ...state, key: [...state.key], channels: channelsOf(toRig) };
}
