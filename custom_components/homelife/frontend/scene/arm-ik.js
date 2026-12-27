// Two-joint inverse kinematics for clay people (MOT-03): a shoulder (pitch x after the splay z) and
// an elbow (x) put the hand socket on a target, leaning the spine forward when the target is past
// the arm's reach; a target still out of reach gets the arm stretched straight toward it. A crouch
// drops the pelvis and bends hips and knees so the feet stay on the floor. Module-level scratch
// objects only: nothing is allocated per frame.
import * as THREE from "../vendor/three.module.min.js";

const local = new THREE.Vector3();
const shoulderAt = new THREE.Vector3();

// The arm's two segments, read from the rig: shoulder to elbow, and elbow to the hand socket (which
// sits a little in front of the forearm line, so the forearm's angle is offset by delta).
const lengths = { upper: 0, fore: 0, delta: 0 };
function armLengths(rig, hand) {
  const elbow = rig.elbows[hand], socket = rig.hands[hand];
  const fy = -socket.position.y, fz = socket.position.z;
  lengths.upper = -elbow.position.y;
  lengths.fore = Math.hypot(fy, fz);
  lengths.delta = Math.atan2(fz, fy);
  return lengths;
}

// The target (world space) in the spine's frame, relative to the shoulder pivot. Writes `local`.
function towardTarget(rig, hand, world) {
  rig.spine.updateWorldMatrix(true, false);
  local.copy(world);
  rig.spine.worldToLocal(local);
  shoulderAt.copy(rig.arms[hand].position);
  return local.sub(shoulderAt);
}

// Lean the spine forward (up to maxLean in total) until the target is within the arm's reach.
// Returns the lean that was added.
export function leanToward(rig, hand, world, maxLean = 0.5) {
  if (!rig?.spine || !rig.elbows?.[hand] || !rig.hands?.[hand]) return 0;
  const { upper, fore } = armLengths(rig, hand);
  const reach = (upper + fore) * 0.995;
  const start = rig.spine.rotation.x;
  // Shoulder height above the spine pivot: each radian of lean moves the shoulder about this far.
  const lever = Math.max(0.01, rig.arms[hand].position.y);
  for (let i = 0; i < 4; i++) {
    const over = towardTarget(rig, hand, world).length() - reach;
    if (over <= 1e-4 || rig.spine.rotation.x >= maxLean) break;
    rig.spine.rotation.x = Math.min(maxLean, rig.spine.rotation.x + over / lever);
  }
  return rig.spine.rotation.x - start;
}

// Solve one arm so its hand socket reaches `world` (or points straight at it). Writes the
// shoulder's x and z and the elbow's x. The splay keeps the arm on its own side of the body.
export function reachArm(rig, hand, world) {
  if (!rig?.spine || !rig.elbows?.[hand] || !rig.hands?.[hand]) return false;
  const v = towardTarget(rig, hand, world);
  const { upper, fore, delta } = armLengths(rig, hand);
  const r = Math.max(Math.abs(upper - fore) + 1e-4, Math.min(upper + fore - 1e-6, v.length()));
  // Elbow: the angle between the segments from the law of cosines; negative folds the forearm forward.
  const cosE = (r * r - upper * upper - fore * fore) / (2 * upper * fore);
  const bend = -Math.acos(Math.max(-1, Math.min(1, cosE)));
  // The hand in the arm's own plane: p down the upper arm, q forward.
  const p = upper + fore * Math.cos(bend);
  const q = -fore * Math.sin(bend);
  // Splay (z) swings the plane sideways to the target's x; pitch (x) turns it onto the target's y, z.
  const side = hand === 0 ? -1 : 1;
  // A target out of reach is pulled in along its direction, so the arm points straight at it.
  const scale = r / Math.max(1e-6, v.length());
  const sinA = Math.max(-1, Math.min(1, v.x * scale / Math.max(1e-6, p)));
  const splay = side * Math.max(-0.75, Math.min(1.2, side * Math.asin(sinA)));
  const pitch = Math.atan2(v.z, v.y) - Math.atan2(q, -p * Math.cos(splay));
  const arm = rig.arms[hand];
  arm.rotation.x = Math.atan2(Math.sin(pitch), Math.cos(pitch));
  arm.rotation.z = splay;
  rig.elbows[hand].rotation.x = bend + delta;
  return true;
}

// Crouch: drop the pelvis by `depth` (resident units) and bend each leg so its foot stays where it
// was standing. `foot` is the foot point's height in the hip's rest frame (negative, below the hip).
export function crouchLegs(rig, depth, foot) {
  if (!rig?.pelvis || !rig.knees?.length || !(depth > 0)) return;
  rig.pelvis.position.y = rig.pelvisY - depth;
  for (const [index, hip] of rig.legs.entries()) {
    const knee = rig.knees[index];
    const thigh = Math.hypot(knee.position.y, knee.position.z);
    const shin = Math.max(1e-4, -foot - thigh);
    const d = Math.max(Math.abs(thigh - shin) + 1e-4, Math.min(thigh + shin - 1e-6, -foot - depth));
    // The thigh swings forward and the knee bends back so the foot stays under the hip.
    const swing = Math.acos(Math.max(-1, Math.min(1, (thigh * thigh + d * d - shin * shin) / (2 * thigh * d))));
    const inner = Math.acos(Math.max(-1, Math.min(1, (thigh * thigh + shin * shin - d * d) / (2 * thigh * shin))));
    hip.rotation.x = -swing;
    knee.rotation.x = Math.PI - inner;
  }
  // The shoe turns with the shin, so its toe would dip into the floor: lift the body until the
  // lowest sole point is back on the floor (the heel comes up, as in a real squat).
  const under = soleDepth(rig);
  if (under > 0) rig.pelvis.position.y += under;
}

// How far the lowest sole point is below the floor (negative: above it).
function soleDepth(rig) {
  if (!rig.soles) return 0;
  let lowest = Infinity;
  for (const [index, hip] of rig.legs.entries()) {
    const knee = rig.knees[index];
    const a = hip.rotation.x, b = a + knee.rotation.x;
    const ky = rig.pelvis.position.y + hip.position.y + knee.position.y * Math.cos(a) - knee.position.z * Math.sin(a);
    for (const [y, z] of rig.soles) {
      // The sole point relative to the knee at rest, turned with the shin.
      const ry = y - (rig.pelvisY + hip.position.y + knee.position.y), rz = z - knee.position.z;
      lowest = Math.min(lowest, ky + ry * Math.cos(b) - rz * Math.sin(b));
    }
  }
  rig.soleFloor ??= Math.min(...rig.soles.map(([y]) => y));
  return rig.soleFloor - lowest;
}

const sole = new THREE.Vector3();
// Where the soles of one standing on the floor are, under the knees and below the floor's height.
const SOLE_DROP = -0.0907, STANDS = 0.02;

// Set the body's height, between `low` and the floor's, so that the lower foot is where it stands.
export function groundKneeler(group, rig, low) {
  group.updateMatrixWorld(true);
  const height = group.matrixWorld.elements[13];
  const foot = Math.min(...rig.knees.map((knee) => knee.localToWorld(sole.set(0, SOLE_DROP, -knee.position.z)).y - height));
  group.position.y = Math.max(low, Math.min(STANDS, STANDS - foot));
}
