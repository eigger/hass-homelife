// HA-06: a still sign over each room with a water, smoke or gas notice. An aid, not an alarm.
import * as THREE from "../vendor/three.module.min.js";
import { WALL_H, disposeObjectTree } from "./shared.js";

export const HAZARD_CLASSES = ["smoke", "carbon_monoxide", "gas", "moisture"];
const DETECTED = 0xe0523a, UNKNOWN = 0x8d8a80, INK = 0xfff6e8;

export const isHazardBinding = (binding) => binding?.domain === "binary_sensor" && HAZARD_CLASSES.includes(binding.device_class);

// A safety sensor linked to an object says nothing about that object being on or open.
export function quietHazards(world) {
  const entries = Object.entries(world?.bindings ?? {});
  if (!entries.some(([, binding]) => isHazardBinding(binding))) return world;
  return { ...world, bindings: Object.fromEntries(entries.filter(([, binding]) => !isHazardBinding(binding))) };
}

// One entry per room with a notice; "detected" outranks "cannot be read".
export function hazardRooms(room) {
  const rooms = new Map();
  for (const { kind, params } of room?.notices ?? []) {
    if (kind !== "hazard" || !params?.room_id) continue;
    rooms.set(params.room_id, (rooms.get(params.room_id) ?? true) && Boolean(params.unknown));
  }
  return [...rooms].sort(([a], [b]) => a.localeCompare(b));
}

function marker(space, unknown) {
  const group = new THREE.Group();
  const paint = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1, side: THREE.DoubleSide });
  const color = unknown ? UNKNOWN : DETECTED;
  const radius = Math.min(space.width, space.height) * 0.42;
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.09, radius, 48), paint(color, 0.75));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  // A block with an exclamation mark on each side, readable from every camera angle.
  const sign = new THREE.Group();
  sign.position.y = WALL_H + 0.42;
  sign.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.36, 0.3), paint(color)));
  const ink = paint(INK);
  for (const turn of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const face = new THREE.Group();
    face.rotation.y = turn;
    const stroke = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.16, 0.012), ink);
    stroke.position.set(0, 0.04, 0.156);
    const dot = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.012), ink);
    dot.position.set(0, -0.105, 0.156);
    face.add(stroke, dot);
    sign.add(face);
  }
  group.add(ring, sign);
  group.traverse((node) => { node.raycast = () => {}; });
  group.userData.hazard = { room: space.id, unknown };
  return group;
}

export function syncHazardMarkers(scene, room) {
  const world = room?.apartment;
  const rooms = hazardRooms(room).map(([id, unknown]) => [world?.spaces?.find((space) => space.id === id), unknown]).filter(([space]) => space);
  const signature = JSON.stringify([rooms.map(([s, unknown]) => [s.id, s.x, s.y, s.width, s.height, unknown]), scene.worldOrigin]);
  const current = scene.hazardGroup;
  if (current?.userData.signature === signature && current.parent === scene.houseRoot) return;
  if (current) {
    current.removeFromParent();
    disposeObjectTree(current);
    scene.hazardGroup = null;
  }
  if (!rooms.length) return;
  const group = scene.hazardGroup = new THREE.Group();
  group.userData.signature = signature;
  for (const [space, unknown] of rooms) {
    const item = marker(space, unknown);
    item.position.set(space.x + space.width / 2 - scene.worldOrigin.cx, 0, space.y + space.height / 2 - scene.worldOrigin.cz);
    group.add(item);
  }
  scene.houseRoot.add(group);
}
