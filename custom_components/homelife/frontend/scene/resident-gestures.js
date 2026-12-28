// Elapsed seconds only. Frame count and snapshot cadence never advance a gesture.
import { heightIn } from "./character-rig.js";
import { poseExcerpt } from "./social-motion.js";

const LENGTH = 2.4;
const EXCERPTS = new Set(["fan", "rub", "yawn", "sigh"]);

export function handsFree(rig) {
  return !rig.prop && !rig.snackProp && !rig.book && !rig.instrument && !rig.weights;
}

const periodOf = (phase) => 45 + Math.abs(Math.floor(phase * 31)) % 76;

function recent(time, at) {
  return Number.isFinite(at) && time >= at && time - at < 2.4;
}

export function gestureKind(info, time, focused = false, listening = false, serverTime = NaN) {
  const rig = info.group?.userData?.rig;
  if (!rig || info.walk || info.sleeping || info.activity === "nap" || info.arrivalTurning ||
      info.arrivalPose || focused || info.reaction || rig.talking) return null;
  if (rig.watchingBird && recent(serverTime, info.discovery)) return "discovery";
  const human = info.residentKind?.startsWith("person_");
  if (!human && !["robot", "mori"].includes(info.residentKind)) return null;
  const resting = info.activity === "sit" || info.activity === "rest";
  const reading = info.activity === "read";
  if ((resting || reading || info.activity === "create") && info.work?.id &&
      recent(serverTime, info.work.created_at)) return "proud";
  if (!resting && !reading && info.activity !== "cold_rest") return null;
  // Acted out in full already (social-motion.js).
  if (rig.social === "cold") return null;
  const phase = info.idlePhase ?? 0;
  if (human && listening && resting && handsFree(rig) && (time + phase) % 9 < 1.8) return "applause";
  const period = periodOf(phase);
  const clock = time + phase * 17;
  if (clock % period >= LENGTH) return null;
  // Vary every third beat even when the same need persists.
  const alternate = Math.floor(clock / period) % 3 === 2;
  const calm = info.mood?.valence > 0 && info.mood.arousal < 0.45;
  if (reading && info.needs?.energy < 35) return alternate ? "heavy_eyes" : "tired_read";
  if (!reading && ["hot", "cold"].includes(info.comfort)) {
    if (alternate) return "heavy_eyes";
    if (!human || !handsFree(rig)) return "squint";
    return info.comfort === "hot" ? "fan" : "rub";
  }
  if (human && resting && handsFree(rig)) {
    // Below the levels where the thought bubble says so.
    if (info.needs?.energy < 30) return "yawn";
    if (info.mood?.valence < -0.5) return "sigh";
  }
  if (resting && info.needs?.fun < 35) {
    if (!human) return alternate ? "soft_eyes" : "glance";
    return alternate ? "glance" : "foot_tap";
  }
  if (info.comfort === "cozy" && (resting || (reading && calm))) {
    if (reading || info.mood?.arousal > 0.65 || info.mood?.valence < 0) return alternate ? "squint" : "soft_eyes";
    return alternate ? "soft_eyes" : "restful";
  }
  return null;
}

function react(info, kind, serverTime, motion) {
  const rig = info.group.userData.rig;
  const proud = kind === "proud";
  const age = serverTime - (proud ? info.work.created_at : info.discovery);
  const blend = motion ? Math.min(1, age * 4, (2.4 - age) * 2) : 1;
  const head = rig.head ?? rig.petPose?.head;
  let yaw = 0;
  let pitch = -0.14;
  if (proud && rig.smile) {
    rig.smile.visible = true;
    rig.smile.scale.x = 1 + blend * 0.5;
  }
  if (!proud && motion) {
    const target = info.bird.group;
    const local = info.group.worldToLocal(target.getWorldPosition(target.position.clone()));
    yaw = Math.max(-0.7, Math.min(0.7, Math.atan2(local.x, local.z)));
    pitch = -Math.max(-0.25, Math.min(0.5, Math.atan2(local.y - (head ? heightIn(head, info.group) : 0.16), Math.hypot(local.x, local.z))));
  }
  for (const eye of rig.eyes) {
    eye.mesh.scale.y *= 1 + (proud ? -0.42 : 0.22) * blend;
    if (!proud && motion) eye.mesh.position.x += (eye.x + yaw * 0.012 - eye.mesh.position.x) * blend;
  }
  if (!motion) return;
  // A finished work deserves a clap and a hop when the hands are free.
  if (proud && rig.spine && ["rest", "sit"].includes(info.activity) && handsFree(rig)) poseExcerpt(rig, "proud", age, LENGTH, Boolean(info.sitting));
  else if (head) {
    head.rotation.x += (pitch - head.rotation.x) * blend;
    head.rotation.y += (yaw - head.rotation.y) * blend;
  }
  for (const leaf of rig.leaves ?? []) leaf.mesh.rotation.z += Math.sign(leaf.baseRotZ) * 0.32 * blend;
  if (rig.petPose) rig.petPose.tailPivot.rotation.x = 0.35 * blend;
}

export function applyResidentGesture(info, time, focused = false, listening = false, motion = true, serverTime = NaN) {
  const kind = gestureKind(info, time, focused, listening, serverTime);
  if (!kind) return null;
  const rig = info.group.userData.rig;
  if (kind === "proud" || kind === "discovery") {
    react(info, kind, serverTime, motion);
    return kind;
  }
  const eyelids = { tired_read: 0.45, heavy_eyes: 0.26, restful: 0.2, soft_eyes: 0.76, squint: 0.56 }[kind];
  if (eyelids) for (const eye of rig.eyes ?? []) eye.mesh.scale.y *= eyelids;
  if (!motion) return eyelids ? kind : null;
  if (kind === "glance") {
    const turn = Math.sin(time * 3);
    if (rig.head) rig.head.rotation.y += turn * 0.26;
    else for (const eye of rig.eyes) eye.mesh.position.x += turn * 0.006;
  }
  if (rig.spine && EXCERPTS.has(kind)) {
    const phase = info.idlePhase ?? 0;
    poseExcerpt(rig, kind, (time + phase * 17) % periodOf(phase), LENGTH, Boolean(info.sitting));
    return kind;
  }
  const wave = Math.sin(time * 8);
  if (kind === "applause") {
    for (const [index, arm] of (rig.arms ?? []).entries()) {
      arm.userData ??= {};
      arm.userData.gestureBaseZ = arm.rotation.z;
      arm.rotation.x = -1.3;
      arm.rotation.z = (index ? -1 : 1) * (0.4 + 0.32 * Math.sin(time * 14));
    }
  }
  if (kind === "tired_read" && rig.head) rig.head.rotation.x += 0.12 + Math.sin(time * 3) * 0.08;
  if (kind === "restful" && handsFree(rig)) for (const arm of rig.arms ?? []) arm.rotation.x += 0.08;
  if (kind === "foot_tap" && rig.legs?.[0]) rig.legs[0].rotation.x += wave * 0.16;
  // Keep props and chore poses intact.
  if (kind === "fan" || kind === "rub") {
    if (rig.arms?.[1]) rig.arms[1].rotation.x = -1.1 + wave * 0.2;
    if (kind === "rub" && rig.arms?.[0]) {
      rig.arms[0].rotation.x = -1.1 - wave * 0.2;
      for (const [index, arm] of rig.arms.entries()) {
        arm.userData ??= {};
        arm.userData.gestureBaseZ = arm.rotation.z;
        arm.rotation.z += (index ? -1 : 1) * 0.55;
      }
    }
  }
  return kind;
}

// Restore the axes and face parts that the activity pose does not set.
export function resetGestureAxes(rig, info) {
  if (!rig) return;
  rig.watchingBird = Boolean(info?.bird?.group.visible && info.bird.group.parent);
  if (rig.petPose) rig.petPose.tailPivot.rotation.x = 0;
  if (rig.smile) {
    rig.smile.scale.x = 1;
    rig.smile.visible = info?.residentKind !== "mori";
  }
  for (const arm of rig?.arms ?? []) {
    if (arm.userData?.gestureBaseZ !== undefined) {
      arm.rotation.z = arm.userData.gestureBaseZ;
      delete arm.userData.gestureBaseZ;
    }
  }
}
