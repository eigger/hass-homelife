import * as THREE from "../vendor/three.module.min.js";

// The toy ball is the one piece of furniture whose mesh moves on its own: in the thrower's hand,
// flying to where it lands, in a dog's mouth on the way back, or nudged along by a pet's nose.
// Only the mesh inside the furniture group moves, so the furniture's own position (and the anchors
// that residents were placed by) never change. Nothing is allocated per frame.
const SIDE = new THREE.Vector3();
const HAND = new THREE.Vector3();
const LAND = new THREE.Vector3();
const OUT = new THREE.Vector3();
const THROW_SECONDS = 2.4;
export const BALL_REST = 0.055;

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
    ahead(HAND, thrower, 0.25, 0.95);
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

export function updateBallEffects(renderer, time, motion) {
  if (!renderer.furnitureGroups) return;
  for (const [id, entry] of renderer.furnitureGroups) {
    const group = entry.group;
    const mesh = group?.userData?.ballMesh;
    if (!mesh) continue;
    const event = renderer.sofaBall;
    if (event?.target === id) {
      const now = renderer.eventClock + performance.now() / 1000;
      const space = renderer.spacesById.get(event.room);
      if (space && now >= event.started && now < event.ends) {
        // Interpolate in the original mesh's local frame, including rotated rooms and furniture.
        group.updateWorldMatrix(true, false);
        OUT.set(space.x + event.offset[0] - renderer.worldOrigin.cx, BALL_REST,
          space.y + event.offset[1] - renderer.worldOrigin.cz);
        group.worldToLocal(OUT);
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
}
