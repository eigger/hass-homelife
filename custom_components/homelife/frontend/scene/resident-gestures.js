// Small, staggered gestures layered over the ordinary pose, without changing its activity.
export function gestureKind(info, time, focused = false, listening = false) {
  const rig = info.group?.userData?.rig;
  if (info.walk || info.sleeping || rig?.pet) return null;
  const greeting = info.greetingUntil && time < info.greetingUntil;
  if (greeting) return !rig.head || rig.prop || ["read", "computer", "cook", "coffee", "wash", "sweep"].includes(info.activity) ? "eye_greeting" : "bow";
  if (!String(info.residentKind ?? "").startsWith("person_") || focused || info.reaction || info.arrivalPose || rig?.talking) return null;
  const phase = info.idlePhase ?? 0;
  if (listening && !rig?.prop && ["sit", "rest"].includes(info.activity) && (time + phase) % 9 < 1.8) return "applause";
  const period = 45 + Math.abs(Math.floor(phase * 31)) % 76;
  const elapsed = (time + phase * 17) % period;
  if (elapsed >= 2.4) return null;
  if (info.activity === "read" && info.needs?.energy < 35) return "tired_read";
  if (["sit", "rest"].includes(info.activity) && info.needs?.fun < 35) return "foot_tap";
  if (["sit", "rest", "hot_rest", "cold_rest"].includes(info.activity) && info.comfort === "hot") return "fan";
  if (["sit", "rest", "hot_rest", "cold_rest"].includes(info.activity) && info.comfort === "cold") return "rub";
  if (["sit", "rest"].includes(info.activity) && info.comfort === "cozy") return "restful";
  return null;
}

export function applyResidentGesture(info, time, focused = false, listening = false) {
  const kind = gestureKind(info, time, focused, listening);
  if (!kind) return null;
  const rig = info.group.userData.rig;
  const wave = Math.sin(time * 8);
  if (kind === "applause") {
    for (const [index, arm] of (rig.arms ?? []).entries()) {
      arm.userData ??= {};
      arm.userData.gestureBaseZ = arm.rotation.z;
      arm.rotation.x = -1.3;
      arm.rotation.z = (index ? -1 : 1) * (0.4 + 0.32 * Math.sin(time * 14));
    }
  }
  if (["tired_read", "restful", "eye_greeting"].includes(kind)) {
    const envelope = kind === "eye_greeting" ? Math.sin(Math.PI * Math.max(0, Math.min(1, (info.greetingUntil - time) / 1.5))) : 1;
    for (const eye of rig.eyes ?? []) eye.mesh.scale.y *= 1 - envelope * (kind === "tired_read" ? 0.55 : 0.8);
  }
  if (kind === "tired_read" && rig.head) rig.head.rotation.x += 0.12 + Math.sin(time * 3) * 0.08;
  if (kind === "restful") for (const arm of rig.arms ?? []) arm.rotation.x += 0.08;
  if (kind === "foot_tap" && rig.legs?.[0]) rig.legs[0].rotation.x += wave * 0.16;
  // Keep props and chore poses intact.
  if (!rig.prop && ["fan", "rub"].includes(kind) && ["sit", "rest", "hot_rest", "cold_rest"].includes(info.activity)) {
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
  if (kind === "bow" && rig.head) rig.head.rotation.x += 0.25 * Math.sin(Math.min(1, (info.greetingUntil - time) / 1.5) * Math.PI);
  return kind;
}

// Restore shoulder axes before the normal animation or reduced-motion pose.
export function resetGestureAxes(rig) {
  for (const arm of rig?.arms ?? []) {
    if (arm.userData?.gestureBaseZ !== undefined) {
      arm.rotation.z = arm.userData.gestureBaseZ;
      delete arm.userData.gestureBaseZ;
    }
  }
}
