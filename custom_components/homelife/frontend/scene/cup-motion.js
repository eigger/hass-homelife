import * as THREE from "../vendor/three.module.min.js";
import { reachArm } from "./arm-ik.js";
import { attachProp } from "./character-rig.js";

// Held out to a friend across the table before the first sip.
const TOAST = new THREE.Vector3(0.036, 0.246, 0.134);
const target = new THREE.Vector3(), grip = new THREE.Vector3(), rest = new THREE.Vector3(), toast = new THREE.Vector3();
const rotation = new THREE.Quaternion(), rootRotation = new THREE.Quaternion();
const angles = new THREE.Euler(0, 0, 0, "YXZ");
const smooth = x => x * x * (3 - 2 * x);

// Keep the socket on the grip even when another animation turns the forearm.
export function alignCup(rig) {
  const prop = rig.prop;
  const data = prop.userData;
  rig.hands[1].getWorldQuaternion(prop.quaternion).invert();
  prop.quaternion.multiply(rig.root.getWorldQuaternion(rootRotation)).multiply(
    rotation.setFromEuler(angles.set(rig.cupTip, rig.cupYaw, 0)));
  prop.position.fromArray(data.contacts.grip).negate().applyQuaternion(prop.quaternion);
}

// `table` is the piece a sitter drinks at: between sips the cup stands on its top, not in the lap.
export function poseCup(rig, beat, coffee, filling, spout, table) {
  const { root, head, prop } = rig;
  const data = prop.userData;
  if (prop.parent !== rig.hands[1]) attachProp(rig, prop, { hand: 1 });
  const lift = filling ? (spout ? beat?.reach ?? 1 : 0) : beat?.reach ?? 0;
  const sip = beat?.name === "sip";
  const blow = beat?.name === "blow";
  data.receiving = Boolean(spout && (!beat || beat.name === "fill"));
  rest.set(0.047, 0.213, 0.106);
  // Where a sitter's hands rest is just above the top (furniture-models.js).
  const edge = table?.userData?.contacts?.edges?.[0]?.[1];
  if (edge != null) {
    table.updateWorldMatrix(true, false);
    // Half the cup stands above where its middle is.
    rest.y = Math.max(rest.y, root.worldToLocal(table.localToWorld(target.set(0, edge - 0.012, 0))).y + 0.0405);
  }
  if (spout) {
    rig.spine.rotation.x = 0.06 + 0.12 * lift;
    head.rotation.x = 0.14 + 0.1 * lift;
    root.worldToLocal(spout.getWorldPosition(target));
    target.y -= 0.09;
    target.lerp(rest, 1 - lift);
  } else if (lift > 0) {
    // Pause just short of contact to blow, then close the gap before tipping.
    const gap = coffee && beat.name !== "settle" ? 0.017 * (sip ? 1 - smooth(Math.min(1, beat.u * 5)) : 1) : 0;
    const u = sip ? Math.max(0, (beat.u - (coffee ? 0.2 : 0)) / (coffee ? 0.8 : 1)) : 0;
    const tip = Math.sin(Math.PI * u) ** 2;
    head.rotation.x += lift * (0.16 - 0.07 * tip);
    head.rotation.y += (0.29 - head.rotation.y * 0.88) * lift;
    rig.cupYaw = head.rotation.y * lift;
    rig.cupTip = -0.51 * tip;
    rotation.setFromEuler(angles.set(rig.cupTip, rig.cupYaw, 0));
    root.worldToLocal(head.localToWorld(target.fromArray(head.userData.contacts.mouth)));
    target.sub(grip.fromArray(data.contacts.rim).applyQuaternion(rotation));
    target.z += gap + (blow ? Math.sin(beat.u * Math.PI) * 0.004 : 0);
    target.lerp(rest, 1 - lift);
  } else {
    target.copy(rest).lerp(toast.copy(TOAST).setY(Math.max(TOAST.y, rest.y + 0.033)), rig.cupToast);
    head.rotation.x -= 0.1 * rig.cupToast;
    rig.spine.rotation.x += 0.06 * rig.cupToast;
  }
  rotation.setFromEuler(angles.set(rig.cupTip, rig.cupYaw, 0));
  target.add(grip.fromArray(data.contacts.grip).applyQuaternion(rotation));
  reachArm(rig, 1, root.localToWorld(target));
  // A different rig or a distant station may exceed the arm's reach.
  if (lift === 1 && root.worldToLocal(rig.hands[1].getWorldPosition(grip))
    .distanceTo(root.worldToLocal(target)) > 0.012) {
    rig.cupTip = rig.cupYaw = 0;
    data.receiving = false;
    reachArm(rig, 1, root.localToWorld(rest.add(grip.fromArray(data.contacts.grip))));
  }
  alignCup(rig);
}
