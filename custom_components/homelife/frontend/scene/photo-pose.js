import { MathUtils } from "../vendor/three.module.min.js";
import { handsFree } from "./resident-gestures.js";

const { clamp, lerp, smoothstep } = MathUtils;

// Express over the base pose, leaving the legs, seat, props and idle clock alone.
// The replay holds the shutter's peak; the live view uses the shared server window.
export function applyPhotoPose(info, time, motion) {
  const shot = info.photoPose;
  const rig = info.group.userData.rig;
  const head = rig?.head ?? rig?.petPose?.head ?? rig?.trunk;
  if (rig?.peaceFingers) rig.peaceFingers.visible = false;
  if (!shot || !head || info.sleeping || info.walk || info.seatMove || info.arrivalPose ||
      info.arrivalTurning || info.reaction || rig.talking || !handsFree(rig)) return false;
  const age = time - shot.at;
  if (shot.until != null && !(age >= 0 && time < shot.until)) return false;
  const weight = !motion || shot.until == null ? 1 :
    smoothstep(age, 0.08, 0.52) * (1 - smoothstep(age, shot.until - shot.at - 0.54, shot.until - shot.at));
  if (!weight) return false;

  const angle = shot.angle - info.group.rotation.y;
  const yaw = Math.atan2(Math.sin(angle), Math.cos(angle));
  // A standing person can turn their shoulders as well. A seated resident and a pet
  // keep their weight over their seat or paws and only turn as far as the neck allows.
  const shoulder = rig.spine && !info.sitting ? clamp(yaw * 0.42, -0.48, 0.48) : 0;
  if (shoulder) rig.spine.rotation.y += shoulder * weight;
  if (head !== rig.trunk) head.rotation.x = lerp(head.rotation.x, -0.14, weight);
  head.rotation.y = lerp(head.rotation.y, clamp(yaw - shoulder, -0.95, 0.95), weight);
  if (shot.kind === "tilt") head.rotation.z = lerp(head.rotation.z, 0.19, weight);
  if (rig.smile) rig.smile.visible = true;

  if (!info.sitting && rig.spine && (shot.kind === "peace" || shot.kind === "wave")) {
    const wave = shot.kind === "wave";
    const arm = rig.arms[1], elbow = rig.elbows[1];
    const sway = wave && motion && age > 0.52 ? Math.sin((age - 0.52) * 14) * 0.2 : 0;
    arm.rotation.x = lerp(arm.rotation.x, -2.15, weight);
    arm.rotation.z = lerp(arm.rotation.z, 0.91 + sway, weight);
    elbow.rotation.x = lerp(elbow.rotation.x, -0.67, weight);
    if (!wave && rig.peaceFingers) {
      rig.peaceFingers.visible = weight > 0.18;
      rig.peaceFingers.scale.y = weight;
    }
  }
  return true;
}
