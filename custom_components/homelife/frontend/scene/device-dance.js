import * as THREE from "../vendor/three.module.min.js";
import { residentRoute } from "../resident-routing.js";
import { reachArm } from "./arm-ik.js";

const grip = new THREE.Vector3();
const settled = info => info?.activity === "dance_together" && !info.walk && !info.arrivalPose &&
  !info.arrivalTurning && !info.reaction && info.group.userData.rig?.spine;

// Both partners use the same clock and the same two world-space hand targets.
export function dancePairs(scene, time, motion) {
  const groups = scene.residentGroups;
  for (const [id, a] of groups) {
    if (!a.dancePeer || id >= a.dancePeer) continue;
    const b = groups.get(a.dancePeer);
    if (b?.dancePeer !== id || !settled(a) || !settled(b)) continue;
    if (!a.danceOrigin || !b.danceOrigin) {
      a.danceOrigin = a.group.position.clone();
      b.danceOrigin = b.group.position.clone();
      const { cx, cz } = scene.worldOrigin;
      const p = a.danceOrigin, q = b.danceOrigin;
      const center = { x: cx + (p.x + q.x) / 2, y: cz + (p.z + q.z) / 2, roomId: a.currentRoomId };
      const path = residentRoute(scene.routingWorld, null, center, { radius: 0.35, lamp: scene.routingLamp });
      // Stay on the beat in place if the two routes ended too far apart or the circle is obstructed.
      a.danceSpace = p.distanceTo(q) <= 0.85 && path && Math.hypot(path[0].x - center.x, path[0].y - center.y) < 0.001;
      a.danceStart = time;
    }
    const p = a.danceOrigin, q = b.danceOrigin;
    const x = (p.x + q.x) / 2, z = (p.z + q.z) / 2;
    const t = motion ? Math.max(0, time - a.danceStart) % 8 : 2;
    const turn = THREE.MathUtils.smoothstep(t, 2, 7);
    const angle = Math.atan2(q.x - p.x, q.z - p.z) + 2 * Math.PI * turn;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    if (!a.danceSpace) {
      a.group.rotation.y = angle - 2 * Math.PI * turn;
      b.group.rotation.y = a.group.rotation.y + Math.PI;
      continue;
    }
    const join = THREE.MathUtils.smoothstep(t, 0, 2) * (1 - THREE.MathUtils.smoothstep(t, 7, 8));
    const radius = THREE.MathUtils.lerp(Math.hypot(p.x - q.x, p.z - q.z) / 2, 0.15, join);
    a.group.position.set(x - radius * dx, a.group.position.y, z - radius * dz);
    b.group.position.set(x + radius * dx, b.group.position.y, z + radius * dz);
    a.group.rotation.y = angle;
    b.group.rotation.y = angle + Math.PI;
    if (join < 0.95) continue;
    for (let hand = 0; hand < 2; hand++) {
      const side = hand ? 0.125 : -0.125;
      grip.set(x + dz * side, a.baseY + 0.36, z - dx * side);
      a.group.parent.localToWorld(grip);
      reachArm(a.group.userData.rig, hand, grip);
      reachArm(b.group.userData.rig, 1 - hand, grip);
    }
  }
}
