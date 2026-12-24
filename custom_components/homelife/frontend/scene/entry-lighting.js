import * as THREE from "../vendor/three.module.min.js";
import { YARD_Y } from "./shared.js";
import { placeSunNap } from "./sun-nap.js";

function buildContacts(scene, contacts) {
  const mesh = new THREE.InstancedMesh(scene.pool.unitPlane, new THREE.MeshBasicMaterial({
    map: scene.kit.texEntryShade, transparent: true, opacity: 0.6, depthWrite: false,
  }), contacts.length);
  const transform = new THREE.Object3D();
  transform.rotation.x = -Math.PI / 2;
  contacts.forEach(([x, z, width, depth, ground = YARD_Y], index) => {
    transform.position.set(x, ground + 0.002, z);
    transform.scale.set(width, depth, 1);
    transform.updateMatrix();
    mesh.setMatrixAt(index, transform.matrix);
  });
  mesh.computeBoundingSphere();
  mesh.raycast = () => {};
  scene.houseRoot.add(mesh);
  return mesh;
}

const inward = { north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0] };

// Project the clear middle of a window along the same vector as the shadow map.
// Inset both ends of the strip inside the convex room, including its full width.
export function windowProjection(windows, space, origin, light) {
  if (!light || light.y <= 0) return null;
  const left = space.x - origin.cx, back = space.y - origin.cz;
  let best = null;
  for (const window of windows) {
    if (!window.visible || window.scale.y < 0.99) continue;
    const [nx, nz] = inward[window.userData.windowSide];
    const incidence = -(nx * light.x + nz * light.z) / light.y;
    if (incidence <= (best?.incidence ?? 0.18)) continue;
    const height = window.userData.animTarget.glass.position.y;
    const dx = -light.x / light.y, dz = -light.z / light.y;
    const inset = 0.105 / incidence;
    const x = window.position.x + height * dx, z = window.position.z + height * dz;
    const clearance = Math.min(x - left, left + space.width - x, z - back, back + space.height - z);
    const radius = Math.min(0.55, clearance - 0.09);
    if (radius < 0.13 || height - inset < 0.15) continue;
    const start = nx ? window.position.z + dz * inset - back : window.position.x + dx * inset - left;
    const margin = Math.min(start, (nx ? space.height : space.width) - start) - 0.09;
    const width = Math.min(0.62, radius * 2, margin * 2);
    if (width < 0.2) continue;
    best = { incidence, x, z, radius, width, nx, nz, dx, dz, rise: height - inset - 0.02 };
  }
  return best;
}

function makeShaft(scene) {
  const mesh = new THREE.Mesh(scene.pool.unitPlane, new THREE.MeshBasicMaterial({
    map: scene.kit.texShaft, color: "#ffdfa1", transparent: true, depthWrite: false,
    side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  }));
  mesh.material.forceSinglePass = true;
  mesh.matrixAutoUpdate = false;
  mesh.raycast = () => {};
  scene.houseRoot.add(mesh);
  return mesh;
}

export function updateEntryLighting(scene) {
  const high = scene.quality === "high";
  const shadows = scene.entryShadows;
  if (shadows) {
    const detailed = high && !scene.snowGroup.visible;
    shadows.mailbox.visible = !detailed;
    if (detailed) shadows.mesh ??= buildContacts(scene, shadows.contacts);
    if (shadows.mesh) shadows.mesh.visible = detailed;
  }
  for (const item of scene.windowBeams ?? []) {
    const { beam, space, windows } = item;
    const nap = scene.sunNaps?.get(space.id);
    if (!high) {
      if (item.detailed) {
        item.detailed = false;
        if (item.shaft) item.shaft.visible = false;
        beam.visible = true;
        beam.position.copy(item.position);
        beam.scale.copy(item.scale);
      }
      if (nap || item.napped) placeSunNap(scene, item, nap);
      continue;
    }
    // Celestial updates replace the vector. Only a cutaway or hidden draft can
    // change which panes admit light between those updates.
    let dirty = !item.detailed || item.light !== scene.windowLight || item.opacity !== beam.material.opacity || item.nap !== nap;
    for (const pane of windows) {
      const clear = pane.visible && pane.scale.y >= 0.99;
      if (clear !== pane.userData.admitsLight) dirty = true;
      pane.userData.admitsLight = clear;
    }
    if (!dirty) continue;
    item.detailed = true;
    item.light = scene.windowLight;
    item.opacity = beam.material.opacity;
    item.nap = nap;
    item.napped = false;
    if (item.shaft) item.shaft.visible = false;
    const p = item.opacity && windowProjection(windows, space, scene.worldOrigin, item.light);
    beam.visible = Boolean(p);
    if (!p) {
      // The wall may be cut away from here: the light the pet lies in is still there.
      if (item.opacity && nap) {
        beam.visible = true;
        placeSunNap(scene, item, nap);
      }
      continue;
    }
    beam.position.set(p.x, 0.02, p.z);
    beam.scale.set(2 * p.radius, 2 * p.radius, 1);
    const shaft = item.shaft ??= makeShaft(scene);
    shaft.visible = true;
    shaft.material.opacity = beam.material.opacity * 0.56 * Math.min(1, p.incidence * 1.6);
    const sx = -p.dx * p.rise, sz = -p.dz * p.rise;
    shaft.matrix.set(
      p.nz * p.width, sx, p.nx, p.x + sx / 2,
      0, p.rise, 0, 0.02 + p.rise / 2,
      -p.nx * p.width, sz, p.nz, p.z + sz / 2,
      0, 0, 0, 1,
    );
    shaft.matrixWorldNeedsUpdate = true;
  }
}
