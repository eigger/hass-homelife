import * as THREE from "../vendor/three.module.min.js";
import { CONTACT_Y } from "./shared.js";

const MAX = 24;
const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]];

// One transient batch per layout. The material kit owns the two-print atlas.
function createBatch(scene) {
  const geometry = new THREE.BufferGeometry();
  const indices = [];
  for (let i = 0; i < MAX * 4; i += 4) indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  geometry.setIndex(indices);
  for (const [name, size] of [["position", 3], ["uv", 2], ["color", 4]]) {
    const attr = new THREE.BufferAttribute(new Float32Array(MAX * 4 * size), size);
    geometry.setAttribute(name, attr.setUsage(THREE.DynamicDrawUsage));
  }
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    map: scene.kit.texFootprints, vertexColors: true, color: "#405968",
    transparent: true, opacity: 0.32, depthWrite: false,
  }));
  geometry.boundingSphere = new THREE.Sphere();
  mesh.raycast = () => {};
  scene.houseRoot.add(mesh);
  return { mesh, marks: [], point: new THREE.Vector3() };
}

export function recordStep(scene, info, fromX, fromZ, now, dt, motion) {
  const { entryFloor, worldOrigin, weather, quality } = scene;
  const { x, z } = info.group.position;
  const dx = x - fromX, dz = z - fromZ;
  const distance = Math.hypot(dx, dz);
  if (!motion || !info.walk || quality === "low" || weather.sky !== "rain" || weather.motion === "snow" ||
      dt <= 0 || dt > 0.2 || distance > dt * 1.5 ||
      Math.hypot(x + worldOrigin.cx - entryFloor.x, z + worldOrigin.cz - entryFloor.y) > 1.55) {
    info.strideDistance = 0;
    return;
  }
  if (!distance) return;
  const cat = info.residentKind === "cat";
  const stride = cat ? 0.16 : 0.22;
  info.strideDistance = (info.strideDistance ?? 0) + distance;
  if (info.strideDistance < stride) return;
  info.strideDistance %= stride;
  const side = info.stepSide = -(info.stepSide ?? 1);
  const u = dx / distance, v = dz / distance;
  const px = x + side * v * 0.05, pz = z - side * u * 0.05;
  const s = entryFloor.space;
  const a = px + worldOrigin.cx - s.x, b = pz + worldOrigin.cz - s.y;
  if (Math.min(a, b, s.width - a, s.height - b) < 0.17) return;
  let height = 0.007;
  for (const rug of entryFloor.rugs) {
    const edge = Math.min(rug.w / 2 - Math.abs(px - rug.x), rug.d / 2 - Math.abs(pz - rug.z));
    if (Math.abs(edge) < 0.09) return;
    if (edge > 0) height = CONTACT_Y;
  }
  const batch = scene.footprints ??= createBatch(scene);
  if (batch.marks.length >= MAX) batch.marks.shift();
  batch.marks.push({ px, pz, height, u, v, cat, now });
}

export function updateFootprints(scene, now, motion) {
  const batch = scene.footprints;
  const { marks, mesh, point } = batch;
  const high = scene.quality === "high";
  const life = high ? 9000 : 6000;
  if (!motion || scene.quality === "low") marks.length = 0;
  while (marks.length && (marks.length > (high ? MAX : 12) || now - marks[0].now >= life)) marks.shift();
  mesh.visible = marks.length > 0;
  mesh.geometry.setDrawRange(0, marks.length * 6);
  if (!mesh.visible) {
    batch.newest = null;
    return;
  }
  const { position, uv, color } = mesh.geometry.attributes;
  // A zoomed card may exclude the whole trail. Ignore unused buffer slots,
  // and upload only opacity while the same set of marks dries.
  const changed = batch.newest !== marks.at(-1) || batch.oldest !== marks[0];
  const sphere = mesh.geometry.boundingSphere;
  if (changed) {
    batch.newest = marks.at(-1);
    batch.oldest = marks[0];
    sphere.makeEmpty();
  }
  let i = 0;
  for (const mark of marks) {
    const { px, pz, height, u, v, cat } = mark;
    const alpha = Math.min(1, 1.5 * (1 - (now - mark.now) / life));
    for (const [across, along] of corners) {
      if (changed) {
        const w = across * 0.052, d = along * (cat ? 0.052 : 0.07);
        point.set(px + w * v + d * u, height, pz - w * u + d * v);
        position.setXYZ(i, point.x, point.y, point.z);
        sphere.expandByPoint(point);
        uv.setXY(i, (cat ? 0.75 : 0.25) + across * 0.25, (along + 1) / 2);
      }
      color.setXYZW(i++, 1, 1, 1, alpha);
    }
  }
  if (changed) position.needsUpdate = uv.needsUpdate = true;
  color.needsUpdate = true;
}
