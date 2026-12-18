import * as THREE from "../vendor/three.module.min.js";
import { disposeObjectTree } from "./shared.js";

function makeNote(seed) {
  const group = new THREE.Group();
  const strip = (color, x, y, z, width, depth) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, .003, depth), new THREE.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    group.add(mesh);
  };
  strip(seed % 2 ? "#fff19b" : "#b1f0dc", 0, 0, 0, .18, .15);
  strip("#f69b65", -.05, .003, -.047, .042, .019);
  for (let i = 0; i < 3; i++) strip("#678283", 0, .003, -.012 + i * .025, .12 - i * .014, .006);
  return group;
}

export function syncPaper(scene, room) {
  const data = room.events?.active?.find(event => event.kind === "paper");
  const space = data && scene.spacesById.get(data.room);
  const desk = space && room.apartment.furniture?.find(item => item.id === data.target && item.room_id === data.room);
  if (scene.paper && (!desk || scene.paper.data.id !== data.id)) {
    scene.paper.group.removeFromParent();
    disposeObjectTree(scene.paper.group, scene.sharedMaterials);
    scene.paper = null;
  }
  if (!desk) return;
  if (!scene.paper) {
    const group = makeNote(data.seed);
    scene.houseRoot.add(group);
    scene._tagPick(group, { type: "paper", id: data.id, roomId: data.room });
    scene.paper = { group };
  }
  const ox = space.x - scene.worldOrigin.cx, oz = space.y - scene.worldOrigin.cz;
  const x = space.width * desk.x / 100, z = space.height * desk.y / 100;
  // Use the edge facing the landing point, clear of the central manuscript.
  const [nx, nz] = data.offset;
  Object.assign(scene.paper, { data, x: ox + x + (nx - x) * .32, z: oz + z + (nz - z) * .32,
    floorX: ox + nx, floorZ: oz + nz });
}

export function animatePaper(scene, now, motion) {
  if (!scene.paper) return;
  const { group, data, x, z, floorX, floorZ } = scene.paper;
  const time = scene.eventClock + now / 1000;
  group.visible = time >= data.started && time < data.ends;
  const returning = data.phase === "returning";
  const t = !motion ? 1 : returning ? THREE.MathUtils.smoothstep(time, data.ends - 3, data.ends - .7)
    : THREE.MathUtils.clamp((time - data.started) / 5, 0, 1);
  const flight = t === 1 ? 0 : Math.sin(Math.PI * t);
  const u = returning ? 1 - t : t;
  const flutter = flight * Math.sin(t * Math.PI * 4 + data.seed % 7);
  const sway = returning ? 0 : flutter * .15;
  group.position.set(x + (floorX - x) * u + (floorZ - z) * sway,
    .016 + .54 * (1 - u) + flight * .23, z + (floorZ - z) * u - (floorX - x) * sway);
  group.rotation.set(.32 * flutter, .35 * u + .55 * flutter, .25 * flight);
}
