import { handsFree } from "./resident-gestures.js";
import * as THREE from "../vendor/three.module.min.js";
import { heightIn } from "./character-rig.js";

const birdPosition = new THREE.Vector3();
const resting = new Set(["sit", "rest", "idle", "stand", "tv", "watch_game", "hot_rest", "cold_rest", "relax"]);

function asleep(info) {
  return info.sleeping || info.activity === "nap" || (info.petBedStep === "circle" && info.bedCircleTime >= 3.7);
}

function available(info) {
  return !asleep(info) && !info.walk && !info.arrivalPose && !info.arrivalTurning &&
    !info.reaction && !info.group.userData.rig?.talking &&
    (resting.has(info.activity) || info.activity === "read" || !info.activity);
}

function unobstructed(ray, scene, group) {
  return !ray.intersectObjects(scene.children, true).some(({ object, face }) => {
    if (!object.isMesh) return false;
    for (let node = object; node; node = node.parent) {
      if (!node.visible || node === group) return false;
    }
    const material = Array.isArray(object.material) ? object.material[face?.materialIndex] : object.material;
    return material?.visible && material.colorWrite && (!material.transparent || material.opacity >= 0.5);
  });
}

// Run projection and ray tests once per visit, after rendering the current camera.
export function chooseViewerResident({ scene, camera, canvas, residentGroups, lastViewerId }) {
  const bounds = canvas?.getBoundingClientRect();
  const candidates = [];
  for (const [id, info] of residentGroups) {
    if (!available(info) || !info.group.visible) continue;
    const rig = info.group.userData.rig;
    const eyes = rig?.eyes?.map(({ mesh }) => mesh.getWorldPosition(new THREE.Vector3()));
    if (!eyes?.length) continue;
    const face = eyes[0].clone().lerp(eyes.at(-1), 0.5);
    const forward = (rig.head ?? rig.petPose?.head ?? info.group).getWorldDirection(new THREE.Vector3());
    if (forward.dot(camera.position.clone().sub(face)) <= 0) continue;
    const point = face.clone().project(camera);
    if (Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) > 1) continue;
    if (bounds) {
      const x = bounds.left + (point.x + 1) * bounds.width / 2;
      const y = bounds.top + (1 - point.y) * bounds.height / 2;
      if (x < 0 || x > window.innerWidth || y < 0 || y > window.innerHeight) continue;
    }
    const size = eyes[0].clone().project(camera).distanceTo(eyes.at(-1).clone().project(camera));
    const score = (size + 0.001) / (1 + Math.hypot(point.x, point.y))
      * (info.activity === "read" ? 0.6 : 1) * (id === lastViewerId ? 0.5 : 1);
    candidates.push({ id, info, point, face, score });
  }
  const ray = new THREE.Raycaster();
  for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
    ray.setFromCamera(candidate.point, camera);
    ray.far = camera.position.distanceTo(candidate.face);
    if (unobstructed(ray, scene, candidate.info.group)) return candidate;
  }
  return null;
}

export function viewerGreeting(id, info, start, { automatic = false, card = false, reduced = false, repeat = false } = {}) {
  const chance = info.personality === "social" ? 0.5 : info.personality === "calm" ? 0.2 : 1 / 3;
  const wave = !card && !reduced && !repeat && (!automatic || Math.random() < chance);
  return { id, start, automatic, card, repeat, wave, duration: repeat || reduced ? 550 : card ? 1300 : automatic ? 2200 : 2500 };
}

export function applyViewerGreeting(info, greeting, camera, now, motion) {
  if (!greeting || info.reaction || (greeting.automatic && !available(info))) return;
  const progress = (now - greeting.start) / greeting.duration;
  if (progress < 0 || progress >= 1) return;
  const blend = Math.min(1, progress * 7, (1 - progress) * 3);
  const { group } = info;
  const rig = group.userData.rig;
  const large = !greeting.automatic && !greeting.repeat;
  const sleepy = asleep(info);
  const eyesOnly = !motion || sleepy || greeting.repeat;
  // Turn back toward the actual window in the second half of a direct greeting.
  const bird = info.greetingBird;
  const turn = large && !eyesOnly && !info.walk && !info.arrivalPose && handsFree(rig) &&
    (resting.has(info.activity) || info.activity === "window") && bird?.visible && bird.parent
    ? THREE.MathUtils.smoothstep(progress, 0.42, 0.68) : 0;
  const dx = camera.position.x - group.position.x;
  const dz = camera.position.z - group.position.z;
  const angle = Math.atan2(dx, dz) - group.rotation.y;
  const cameraYaw = THREE.MathUtils.clamp(Math.atan2(Math.sin(angle), Math.cos(angle)), -0.72, 0.72);
  const local = turn && group.worldToLocal(bird.getWorldPosition(birdPosition));
  const yaw = turn ? THREE.MathUtils.lerp(cameraYaw,
    THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -0.72, 0.72), turn) : cameraYaw;
  for (const eye of rig.eyes) {
    const squint = eyesOnly ? 0.65 : info.residentKind === "cat" ? 0.7 : large ? 0.4 : 0.15;
    if (sleepy) eye.mesh.scale.y += blend * 0.32 * (eye.baseScaleY ?? 1);
    else eye.mesh.scale.y *= 1 - squint * blend;
    if (!eyesOnly) eye.mesh.position.x += yaw * blend * 0.009;
  }
  if (eyesOnly) return;
  const head = rig.head ?? rig.petPose?.head;
  const sway = Math.sin(progress * Math.PI * (info.personality === "calm" ? 2 : 6));
  if (head) {
    const cameraPitch = -Math.min(0.42, Math.atan2(camera.position.y - group.position.y, Math.hypot(dx, dz)));
    const pitch = turn ? THREE.MathUtils.lerp(cameraPitch, THREE.MathUtils.clamp(
      -Math.atan2(local.y - heightIn(head, group), Math.hypot(local.x, local.z)), -0.3, 0.3), turn) : cameraPitch;
    head.rotation.x += (pitch - head.rotation.x + (large ? sway * 0.1 : 0)) * blend;
    head.rotation.y += (yaw - head.rotation.y) * blend;
    head.rotation.z += blend * (info.personality === "playful" ? 0.22 : 0.06);
  }
  if (greeting.card || info.walk || info.arrivalPose || !handsFree(rig) || !resting.has(info.activity)) return;
  if (large) group.rotation.z += 0.12 * blend;
  for (const leaf of rig.leaves ?? []) leaf.mesh.rotation.z += blend * (large ? 0.55 * sway : 0.16);
  const arm = rig.arms?.[1];
  if (arm && greeting.wave) {
    arm.rotation.x += ((large ? -2.35 : -1.35) - arm.rotation.x) * blend;
    arm.userData.gestureBaseZ = arm.rotation.z;
    arm.rotation.z += (0.45 + (large ? 0.34 * sway : 0)) * blend;
  }
}
