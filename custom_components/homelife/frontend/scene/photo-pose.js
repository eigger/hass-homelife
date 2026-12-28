import { MathUtils } from "../vendor/three.module.min.js";
import { handsFree } from "./resident-gestures.js";

const { clamp, lerp, smoothstep } = MathUtils;

// Express over the base pose, leaving the legs, seat, props and idle clock alone.
// The replay holds the shutter's peak; the live view uses the shared server window.
export function applyPhotoPose(info, time, motion) {
  const shot = info.photoPose;
  const rig = info.group.userData.rig;
  const head = rig?.head ?? rig?.petPose?.head ?? rig?.trunk;
  const fingers = rig?.peaceFingers;
  if (fingers) fingers.visible = false;
  if (!shot || !head || info.sleeping || info.walk || info.seatMove || info.arrivalPose ||
      info.arrivalTurning || info.reaction || rig.talking || !handsFree(rig)) {
    fingers?.removeFromParent();
    return false;
  }
  const age = time - shot.at;
  if (shot.until != null && !(age >= 0 && time < shot.until)) {
    fingers?.removeFromParent();
    return false;
  }
  const angle = shot.angle - info.group.rotation.y;
  const yaw = Math.atan2(Math.sin(angle), Math.cos(angle));
  // A shutter behind a resident keeps their current pose. They cannot look that far
  // without leaving a seat or moving their feet, and the shutter never moves anyone.
  if (Math.abs(yaw) > (rig.spine && !info.sitting ? 1.43 : 0.95)) {
    fingers?.removeFromParent();
    return false;
  }
  const weight = !motion || shot.until == null ? 1 :
    smoothstep(age, 0.08, 0.52) * (1 - smoothstep(age, shot.until - shot.at - 0.54, shot.until - shot.at));
  // A standing person can turn their shoulders as well. A seated resident and a pet
  // keep their weight over their seat or paws and only turn as far as the neck allows.
  const shoulder = rig.spine && !info.sitting ? clamp(yaw * 0.42, -0.48, 0.48) : 0;
  if (shoulder) rig.spine.rotation.y += shoulder * weight;
  if (head !== rig.trunk) head.rotation.x = lerp(head.rotation.x, -0.14, weight);
  head.rotation.y = lerp(head.rotation.y, clamp(yaw - shoulder, -0.95, 0.95), weight);
  if (shot.kind === "tilt") head.rotation.z = lerp(head.rotation.z, 0.19, weight);
  if (shot.kind === "together" && rig.spine) {
    rig.spine.rotation.x = lerp(rig.spine.rotation.x, -0.09, weight);
    head.rotation.z = lerp(head.rotation.z, -0.1, weight);
  }
  if (rig.smile) rig.smile.visible = true;

  if (!info.sitting && rig.spine && (shot.kind === "peace" || shot.kind === "wave")) {
    const wave = shot.kind === "wave";
    const arm = rig.arms[1], elbow = rig.elbows[1];
    const sway = wave && motion && age > 0.52 ? Math.sin((age - 0.52) * 14) * 0.2 : 0;
    arm.rotation.x = lerp(arm.rotation.x, -2.15, weight);
    arm.rotation.z = lerp(arm.rotation.z, 0.91 + sway, weight);
    elbow.rotation.x = lerp(elbow.rotation.x, -0.67, weight);
    if (!wave && fingers && weight > 0.18) {
      if (!fingers.parent) rig.hands[1].add(fingers);
      fingers.visible = true;
      fingers.scale.y = weight;
    }
  }
  if (fingers && !fingers.visible) fingers.removeFromParent();
  return true;
}
