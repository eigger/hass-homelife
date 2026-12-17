// Small, staggered gestures layered over the ordinary pose, without changing its activity.
export function gestureKind(info, time) {
  if (info.walk || info.sleeping || info.group?.userData?.rig?.pet || !String(info.residentKind ?? "").startsWith("person_")) return null;
  const greeting = info.greetingUntil && time < info.greetingUntil;
  if (greeting) return info.group.userData.rig.prop ? "eye_greeting" : "bow";
  const phase = info.idlePhase ?? 0;
  const period = 45 + Math.abs(Math.floor(phase * 31)) % 76;
  const elapsed = (time + phase * 17) % period;
  if (elapsed >= 2.4) return null;
  if (info.activity === "read" && info.needs?.energy < 35) return "tired_read";
  if (["sit", "rest"].includes(info.activity) && info.comfort === "cozy") return "restful";
  if (["sit", "rest"].includes(info.activity) && info.needs?.fun < 35) return "foot_tap";
  if (info.coping && info.comfort === "hot") return "fan";
  if (info.coping && info.comfort === "cold") return "rub";
  return null;
}

export function applyResidentGesture(info, time) {
  const kind = gestureKind(info, time);
  if (!kind) return null;
  const rig = info.group.userData.rig;
  const wave = Math.sin(time * 8);
  if (["tired_read", "restful", "eye_greeting"].includes(kind)) {
    for (const eye of rig.eyes ?? []) eye.mesh.scale.y *= kind === "tired_read" ? 0.45 : 0.2;
  }
  if (kind === "tired_read" && rig.head) rig.head.rotation.x += 0.12 + Math.sin(time * 3) * 0.08;
  if (kind === "restful") for (const arm of rig.arms ?? []) arm.rotation.x += 0.08;
  if (kind === "foot_tap" && rig.legs?.[0]) rig.legs[0].rotation.x += wave * 0.16;
  // Keep props and chore poses intact.
  if (!rig.prop && ["fan", "rub"].includes(kind) && ["sit", "rest", "hot_rest", "cold_rest"].includes(info.activity)) {
    if (rig.arms?.[1]) rig.arms[1].rotation.x = -1.1 + wave * 0.2;
    if (kind === "rub" && rig.arms?.[0]) rig.arms[0].rotation.x = -1.1 - wave * 0.2;
  }
  if (kind === "bow" && rig.head) rig.head.rotation.x += 0.25 * Math.sin(Math.min(1, (info.greetingUntil - time) / 1.5) * Math.PI);
  return kind;
}
