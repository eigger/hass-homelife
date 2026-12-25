// Real steps for standing clay people (MOT-07). Work at furniture moves the pelvis toward what the
// short arms cannot reach (stepTo and friends); the legs hang from it, so without this the shoes
// would slide. Each foot keeps its own place on the floor until the body has gone far enough, then
// it is lifted and set down again, one foot at a time. Only the legs change: pelvis, spine and
// hands stay where the pose put them. Runs after the whole pose; elapsed seconds only, nothing saved.
import * as THREE from "../vendor/three.module.min.js";

// How far the body may move over a planted foot before that foot steps after it.
export const STEP_TRIGGER = 0.026;
export const STEP_SECONDS = 0.2;
// A foot left far behind steps faster.
const HURRY = 0.045, HURRY_SECONDS = 0.14;
export const STEP_LIFT = 0.022;
// A step travels only while the shoe is off the floor, and aims until it starts to come down.
const LEAVE = 0.15, LAND = 0.85, AIMED = 0.6;
// The pose itself has this foot off the floor (a shoe being put on, a hop): it goes with the body.
const RAISED = 0.008, AIR_SPEED = 0.25;
// How far the sole reaches ahead of and behind the ankle.
const TOE = 0.056, HEEL = 0.036;
// A longer gap (hidden tab, a rebuilt model) starts with the feet under the body.
export const STALE_SECONDS = 0.5;

const foot = new THREE.Vector3(), was = new THREE.Vector3(), from = new THREE.Vector3(), to = new THREE.Vector3();
const turn = new THREE.Quaternion(), back = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
const smooth = (x) => x * x * (3 - 2 * x);

// The bottom of the shoe under the hip at rest, measured from the hip.
const soleDrop = (rig) => (rig.soles?.[0][0] ?? 0.02) - rig.pelvisY;

// The sole under one leg as posed, in the pelvis frame.
function soleOf(rig, index, out) {
  const hip = rig.legs[index], knee = rig.knees[index];
  return out.set(0, soleDrop(rig) - knee.position.y, -knee.position.z)
    .applyQuaternion(knee.quaternion).add(knee.position).applyQuaternion(hip.quaternion).add(hip.position);
}

// Take back the correction of the last frame, before the joints are posed again.
export function unplantFeet(rig) {
  const state = rig?.feet;
  if (!state?.applied) return;
  for (const [index, hip] of rig.legs.entries()) {
    hip.rotation.copy(state.posed[index]);
    hip.scale.setScalar(1);
  }
  state.applied = false;
}

const stateOf = (rig) => rig.feet ??= {
  time: -Infinity, applied: false, step: null,
  feet: rig.legs.map(() => ({ x: 0, z: 0, lift: 0 })),
  posed: rig.legs.map(() => new THREE.Euler()),
};

// A rebuilt model keeps its feet where the old one had them, so a changed pose still steps there.
export function carryFeet(fromRig, toRig) {
  const state = fromRig?.feet;
  if (!state || !toRig?.knees || toRig.legs.length !== state.feet.length) return;
  toRig.feet = { ...state, applied: false, step: null, feet: state.feet.map((place) => ({ ...place, lift: 0 })),
    posed: state.posed.map(() => new THREE.Euler()) };
}

// Where each foot is, as an offset of the floor under the body (x, z) and a lift.
// Short legs take shorter, quicker steps: `pace` scales both.
export function walkFeet(state, x, z, raised, dt, pace = 1) {
  const { feet } = state;
  let { step } = state;
  for (const [index, place] of feet.entries()) {
    place.lift = 0;
    if (!raised[index]) continue;
    const far = Math.hypot(x - place.x, z - place.z), share = far > 0 ? Math.min(1, AIR_SPEED * dt / far) : 1;
    place.x += (x - place.x) * share;
    place.z += (z - place.z) * share;
    if (step?.index === index) step = state.step = null;
  }
  // Standing on one leg, the other one is not picked up.
  if (!step) {
    if (raised.some(Boolean)) return;
    let worst = -1, far = STEP_TRIGGER * pace;
    for (const [index, place] of feet.entries()) {
      const gap = Math.hypot(x - place.x, z - place.z);
      if (!raised[index] && gap > far) { worst = index; far = gap; }
    }
    if (worst < 0) return;
    const { x: fromX, z: fromZ } = feet[worst];
    step = state.step = { index: worst, fromX, fromZ, x, z, u: 0, seconds: pace * (far > HURRY * pace ? HURRY_SECONDS : STEP_SECONDS) };
  }
  step.u = Math.min(1, step.u + dt / step.seconds);
  if (step.u < AIMED) { step.x = x; step.z = z; }
  const place = feet[step.index], along = smooth(Math.max(0, Math.min(1, (step.u - LEAVE) / (LAND - LEAVE))));
  place.x = step.fromX + (step.x - step.fromX) * along;
  place.z = step.fromZ + (step.z - step.fromZ) * along;
  place.lift = STEP_LIFT * pace * Math.sin(Math.PI * step.u);
  if (step.u >= 1) state.step = null;
}

// `standing` is false for walking, sitting and lying: the pose owns the legs then. `upright` is false
// for walking and lying: a rocking body carries the legs along. With `motion` off the picture is
// still, so the feet simply stand under the body. A pose lifts a foot straight up with `footLift`.
export function plantFeet(rig, { standing, upright = standing, time, motion = true }) {
  if (!rig?.spine || !rig.knees?.length || rig.pelvisY === undefined) return;
  unplantFeet(rig);
  const state = stateOf(rig);
  const { pelvis, root } = rig, { x, z } = pelvis.position;
  const dt = time - state.time;
  const fresh = motion && standing && dt >= 0 && dt <= STALE_SECONDS;
  state.time = motion && standing ? time : -Infinity;
  // A body bent from the hips turns the pelvis over legs that stay upright: take that turn along.
  const raised = rig.legs.map((_, i) => pelvis.position.y + soleOf(rig, i, foot).applyQuaternion(pelvis.quaternion).y
    - (rig.pelvisY + soleDrop(rig)) > RAISED);
  if (fresh) walkFeet(state, x, z, raised, dt);
  else {
    state.step = null;
    for (const place of state.feet) { place.x = x; place.z = z; place.lift = 0; }
  }
  // A rocking body (root roll) leaves the shoes where they are too.
  const roll = upright ? root?.rotation.z ?? 0 : 0;
  back.setFromAxisAngle(Z, -roll);
  for (const [index, hip] of rig.legs.entries()) {
    const place = state.feet[index];
    const dx = place.x - x, dz = place.z - z, lift = place.lift + (rig.footLift?.[index] ?? 0);
    if (Math.abs(dx) + Math.abs(dz) + lift + Math.abs(roll) < 1e-5) continue;
    soleOf(rig, index, was);
    // Where the sole belongs: moved over the floor, then back into the pelvis frame.
    foot.copy(was).applyQuaternion(pelvis.quaternion).add(pelvis.position);
    foot.x += dx;
    foot.z += dz;
    // The shoe tips with the leg: raise the ankle so that the toe (or the heel) stays out of the floor.
    // Over the floor, not along the pelvis, which a bow has turned.
    const tip = dz / was.distanceTo(hip.position);
    foot.y += lift + Math.abs(tip) * (tip < 0 ? TOE : HEEL);
    foot.applyQuaternion(back).sub(pelvis.position).applyQuaternion(turn.copy(pelvis.quaternion).invert());
    from.subVectors(was, hip.position);
    to.subVectors(foot, hip.position);
    // The leg swings from the hip and stretches a little, so that the sole lands exactly.
    const length = from.length(), goal = to.length();
    if (!state.applied) for (const [i, leg] of rig.legs.entries()) state.posed[i].copy(leg.rotation);
    state.applied = true;
    hip.quaternion.premultiply(turn.setFromUnitVectors(from.divideScalar(length), to.divideScalar(goal)));
    hip.scale.setScalar(Math.max(0.85, Math.min(1.35, goal / length)));
    // A shoe that is being worn is a piece of its own and goes with the foot.
    const shoe = rig.footwear?.[index];
    if (shoe) shoe.position.add(to.multiplyScalar(goal).add(hip.position).applyQuaternion(pelvis.quaternion)
      .sub(from.multiplyScalar(length).add(hip.position).applyQuaternion(pelvis.quaternion)));
  }
  if (rig.footwear) rig.footwear.length = 0;
  if (rig.footLift) rig.footLift.length = 0;
}
