// What Mori and the robot work with is in their hands (MOT-11). Mori has no arms: two round hands
// float at the thing itself. The robot's short rigid arms cannot go far, so the thing comes to them.
import * as THREE from "../vendor/three.module.min.js";
import { HEAD_FITS } from "./party.js";

const point = new THREE.Vector3(), mid = new THREE.Vector3(), way = new THREE.Vector3();
// A nub hangs this far below its pivot (projects.js).
const HANG = 0.084;

// A point of the prop, or of one of its parts, in the resident's frame. Writes `point`.
function on(rig, piece, x, y, z) {
  piece.updateWorldMatrix(true, false);
  return rig.root.worldToLocal(piece.localToWorld(point.set(x, y, z)));
}

// Mori's hands: the playing pair when there is one (projects.js), else a pair of its own.
function nubs(rig) {
  if (rig.playing?.length) return rig.playing;
  if (!rig.nubs) {
    const skin = new THREE.MeshStandardMaterial({ color: "#dae891" });
    rig.nubs = [-1, 1].map(() => {
      const hand = new THREE.Group();
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), skin);
      ball.position.y = -HANG;
      hand.add(ball);
      rig.root.add(hand);
      return hand;
    });
  }
  return rig.nubs;
}

function place(hand, at) {
  hand.visible = true;
  hand.rotation.set(0, 0, 0);
  hand.position.set(at.x, at.y + HANG, at.z);
}

// Turn a rigid arm (hanging along -y) from its shoulder toward a point in the resident's frame.
function aim(rig, index, x, y, z) {
  const arm = rig.arms[index];
  way.set(x, y, z).sub(arm.position).normalize();
  const splay = Math.asin(Math.max(-1, Math.min(1, way.x)));
  arm.rotation.set(Math.atan2(-way.z, -way.y), 0, splay);
}

// Where the robot's hands are now, midway, in the resident's frame before any lean. Writes `mid`.
function between(rig) {
  mid.set(0, 0, 0);
  for (const arm of rig.arms) {
    way.set(0, -rig.handReach, 0).applyEuler(arm.rotation).add(arm.position);
    mid.addScaledVector(way, 0.5);
  }
  return mid;
}

const wave = (t, rate) => Math.sin(t * rate);

// Returns false when there is nothing to hold.
export function poseSmallHands(rig, activity, { moving = false, walking = false, time = 0, phase = 0 } = {}) {
  for (const hand of rig.nubs ?? []) hand.visible = false;
  if (rig.spine || !rig.root) return false;
  const robot = Boolean(rig.handReach), mori = Boolean(rig.trunk);
  if (!robot && !mori) return false;
  const t = moving ? time + phase : 0.3;
  const prop = rig.prop;
  // Headphones are worn, on the robot's head and round Mori's body.
  if (prop?.userData.headphones) {
    const { x, y, z } = robot ? HEAD_FITS.robot : HEAD_FITS.mori;
    const body = rig.trunk ?? rig.root;
    if (prop.parent !== body) body.add(prop);
    prop.visible = true;
    prop.position.set(x, y, z);
    prop.rotation.set(0, 0, 0);
    return true;
  }
  if (robot) {
    if (!prop?.visible) return false;
    if (activity === "wash_dishes") {
      // A hand on each side of the plate, which comes up out of the sink to them.
      for (let i = 0; i < 2; i++) aim(rig, i, i ? 0.078 : -0.078, 0.165, 0.11);
      prop.position.copy(between(rig)).z += 0.04;
      const sponge = prop.userData.sponge;
      if (sponge) sponge.position.x = 0.022 * wave(t, 5);
    } else if (["laundry", "unload_laundry", "fold_laundry"].includes(activity)) {
      for (let i = 0; i < 2; i++) aim(rig, i, i ? 0.108 : -0.108, 0.17, 0.09);
      prop.position.copy(between(rig)).z += 0.045;
      prop.position.y -= 0.012;
      prop.rotation.set(0, 0, 0);
    } else return false;
    return true;
  }
  if (rig.music && rig.playing?.length && prop) {
    // The guitar rests across the body below the face, one hand on the neck, one on the strings.
    prop.position.set(0, 0.11, 0.165);
    prop.rotation.set(0, 0, 0.22);
    const [strum, fret] = rig.playing;
    place(strum, on(rig, prop, -0.035, moving ? 0.022 * wave(t, rig.music.level ? 12 : 6) : 0, 0.062));
    place(fret, on(rig, prop, 0.16, 0, 0.035));
    strum.visible = fret.visible = !walking;
    return true;
  }
  if (!prop?.visible || walking) return false;
  if (activity === "cook" && prop.userData.dish === "induction") {
    // The right hand on the pan's handle; the left waits by the body.
    const [left, right] = nubs(rig);
    place(right, on(rig, prop, 0, moving ? 0.004 * wave(t, 3) : 0, -0.128));
    place(left, point.set(-0.135, 0.125, 0.085));
  } else if (activity === "wash_dishes") {
    const [left, right] = nubs(rig);
    place(left, on(rig, prop, -0.078, 0, 0));
    place(right, on(rig, prop, 0.022 * wave(t, 5) + 0.012, 0.045, 0.02));
    const sponge = prop.userData.sponge;
    if (sponge) sponge.position.x = 0.022 * wave(t, 5);
  } else if (["laundry", "unload_laundry", "fold_laundry"].includes(activity)) {
    const [left, right] = nubs(rig);
    prop.position.set(0, 0.11, 0.2);
    place(left, on(rig, prop, -0.11, 0.01, 0));
    place(right, on(rig, prop, 0.11, 0.01, 0));
  } else return false;
  return true;
}
