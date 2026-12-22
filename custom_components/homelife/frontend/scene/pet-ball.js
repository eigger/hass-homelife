import * as THREE from "../vendor/three.module.min.js";
import { handSocket } from "./character-rig.js";
import { updatePetCare } from "./pet-care.js";
import { enjoyStroke } from "./social-motion.js";

// The toy ball moves independently of its anchor: in the thrower's hand,
// flying to where it lands, in a dog's mouth on the way back, or nudged along by a pet's nose.
// Only the mesh inside the furniture group moves, so the furniture's own position (and the anchors
// that residents were placed by) never change. Nothing is allocated per frame.
const SIDE = new THREE.Vector3();
const HAND = new THREE.Vector3();
const LAND = new THREE.Vector3();
const OUT = new THREE.Vector3();
const THROW_SECONDS = 2.4;
export const BALL_REST = 0.055;

const smooth = (x) => x * x * (3 - 2 * x);
const ease = (from, to, u) => from + (to - from) * smooth(Math.max(0, Math.min(1, u)));

// The throwing arm's pitch at `time`, in step with the ball (one throw every THROW_SECONDS): raised
// and wound back while the ball is held, swung forward to the release at 30%, held out while it
// flies so the release point stays put, then brought back up. Reduced motion holds it raised.
export function throwArm(time, motion = true) {
  if (!motion) return -2.2;
  const u = ((time % THROW_SECONDS) + THROW_SECONDS) % THROW_SECONDS / THROW_SECONDS;
  if (u < 0.2) return ease(-2.2, -2.8, u / 0.2);
  if (u < 0.3) return ease(-2.8, -1.5, (u - 0.2) / 0.1);
  if (u < 0.7) return -1.5;
  return ease(-1.5, -2.2, (u - 0.7) / 0.3);
}

// Where a thrower holds the ball: its right hand socket, or a point in front of a model without arms.
function heldAt(target, info) {
  const socket = handSocket(info.group.userData?.rig, 1);
  if (!socket) return ahead(target, info, 0.25, 0.95);
  socket.updateWorldMatrix(true, false);
  return socket.getWorldPosition(target);
}

// A point in front of a resident (at its own scale), at a height above the floor.
function ahead(target, info, distance, height) {
  const yaw = info.group.rotation.y;
  const scale = info.baseScale ?? 1;
  return target.set(
    info.group.position.x + Math.sin(yaw) * distance * scale,
    height * scale,
    info.group.position.z + Math.cos(yaw) * distance * scale,
  );
}

// Where the ball is (world space, written into ``out``), or null when it is just lying at home.
export function ballWorldPosition(out, { thrower = null, fetcher = null, chaser = null, roller = null }, time, motion) {
  if (fetcher) return ahead(out, fetcher, 0.2, 0.17);
  if (thrower) {
    heldAt(HAND, thrower);
    if (!motion) return out.copy(HAND);
    const u = (time % THROW_SECONDS) / THROW_SECONDS;
    if (u < 0.3) return out.copy(HAND);
    // It lands a little way in front of the dog, which is where it is running to.
    if (chaser) ahead(LAND, chaser, 0.55, BALL_REST);
    else LAND.set(HAND.x, BALL_REST, HAND.z);
    const flight = Math.min(1, (u - 0.3) / 0.4);
    out.lerpVectors(HAND, LAND, flight);
    out.y += Math.sin(flight * Math.PI) * 0.45;
    return out;
  }
  if (chaser) return ahead(out, chaser, 0.55, BALL_REST);
  if (roller) {
    // The nose pushes it along: a little way ahead, rolling from side to side.
    ahead(out, roller, 0.16, BALL_REST);
    if (motion) {
      const yaw = roller.group.rotation.y;
      SIDE.set(Math.cos(yaw), 0, -Math.sin(yaw));
      out.addScaledVector(SIDE, Math.sin(time * 2.2) * 0.14 * (roller.baseScale ?? 1));
    }
    return out;
  }
  return null;
}

// Both partners must actually reach the same object. Walking, interruption or
// a blocked approach leaves the wand in its stand and the residents at rest.
function updatePetPairs(renderer, time, motion) {
  for (const [id, person] of renderer.residentGroups) {
    if (person.petStep !== "wave" && person.petStep !== "stroke") continue;
    const pet = renderer.residentGroups.get(person.petPartner);
    if (person.walk || !pet || pet.walk || pet.petPartner !== id ||
        pet.furnitureId !== person.furnitureId || !pet.petStep) continue;
    const arm = person.group.userData.rig.arms[1];
    const rig = pet.group.userData.rig;
    const beat = motion ? Math.sin(time * 4) : -.45;
    if (person.petStep === "stroke") {
      // The person's hand is posed with the rest of the body (social-motion.js).
      enjoyStroke(rig, motion, time);
      continue;
    }
    const model = renderer.furnitureGroups.get(person.furnitureId)?.group;
    const wand = model?.userData.wand;
    if (!wand) continue;
    arm.rotation.x = -2 + .28 * beat;
    const socket = handSocket(person.group.userData.rig, 1);
    socket.updateWorldMatrix(true, false);
    socket.localToWorld(HAND.set(0, 0, .003));
    wand.position.copy(model.worldToLocal(HAND));
    wand.rotation.set(-.24 + .16 * beat, motion ? .24 * Math.cos(time * 4) : .08, 0);
    const jump = Math.max(0, 1 - Math.pow((beat + .45) * 1.2, 2));
    pet.group.position.y = pet.baseY + .15 * jump;
    rig.petPose.body.rotation.x = -.22 - .48 * jump;
    rig.petPose.head.rotation.x = -.42;
    for (let i = 0; i < 2; i++) rig.legs[i].rotation.x = -.7 - .95 * jump;
  }
}

export function updateBallEffects(renderer, time, motion) {
  if (!renderer.furnitureGroups) return;
  updatePetCare(renderer, time, motion);
  for (const [id, entry] of renderer.furnitureGroups) {
    const group = entry.group;
    const wand = group?.userData?.wand;
    if (wand) {
      wand.position.set(0, .035, -.08);
      wand.rotation.set(-1.25, 0, 0);
    }
    const mesh = group?.userData?.ballMesh;
    if (!mesh) continue;
    const direct = renderer.directThrow?.target === id;
    const event = direct ? renderer.directThrow : renderer.sofaBall;
    if (event?.target === id) {
      const now = renderer.eventClock + performance.now() / 1000;
      const space = renderer.spacesById.get(event.room);
      if (space && now >= event.started && now < event.ends) {
        // Interpolate in the original mesh's local frame, including rotated rooms and furniture.
        group.updateWorldMatrix(true, false);
        OUT.set(space.x + event.offset[0] - renderer.worldOrigin.cx, BALL_REST,
          space.y + event.offset[1] - renderer.worldOrigin.cz);
        group.worldToLocal(OUT);
        if (direct) {
          const flight = motion ? THREE.MathUtils.smoothstep(now, event.started, event.started + .7) : 1;
          const back = motion ? THREE.MathUtils.smoothstep(now, event.ends - .7, event.ends) : 0;
          mesh.position.set(0, BALL_REST, 0).lerp(OUT, flight * (1 - back));
          mesh.position.y += Math.sin(flight * Math.PI) * .55 / group.scale.y;
          continue;
        }
        const progress = motion ? THREE.MathUtils.smoothstep(now, event.started, event.started + 5)
          * (1 - THREE.MathUtils.smoothstep(now, event.ends - 3, event.ends))
          : event.phase === "returning" ? 0 : 1;
        mesh.position.set(0, BALL_REST, 0).lerp(OUT, progress);
        continue;
      }
    }
    const roles = {};
    for (const info of renderer.residentGroups.values()) {
      if (info.ballId !== id || !info.ballStep || info.walk) continue;
      if (info.ballStep === "throw") roles.thrower = info;
      else if (info.ballStep === "fetch") roles.fetcher = info;
      else if (info.ballStep === "chase") roles.chaser = info;
      else if (info.ballStep === "roll") roles.roller = info;
    }
    group.updateWorldMatrix(true, false);
    const world = ballWorldPosition(OUT, roles, time, motion);
    if (world) mesh.position.copy(group.worldToLocal(world));
    else mesh.position.set(0, BALL_REST, 0);
  }
  updatePetPairs(renderer, time, motion);
}
