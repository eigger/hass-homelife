import * as THREE from "../vendor/three.module.min.js";

export const WALL_T = 0.14;
export const WALL_H = 1.54;
export const MID_H = 0.54;
export const CAP_H = 0.045;
export const YARD_Y = -0.13;

export function rgbToHex(rgb, fallback = "#ffbe6f") {
  if (!Array.isArray(rgb) || rgb.length < 3) return fallback;
  const channels = rgb.slice(0, 3);
  if (!channels.every((v) => typeof v === "number" && Number.isFinite(v))) return fallback;
  return `#${channels.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
}

export function makeEdgesGeometry(sourceGeo) {
  const edges = new THREE.EdgesGeometry(sourceGeo);
  sourceGeo.dispose();
  return edges;
}

export function disposeObjectTree(root, sharedMaterials, sharedGeometries = null) {
  root.traverse((obj) => {
    if (!obj.isSprite && obj.geometry && !sharedGeometries?.has(obj.geometry)) obj.geometry.dispose();
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of list) {
        if (!sharedMaterials?.has(mat)) mat.dispose();
      }
    }
  });
}

export function wallCellOf(space, side, offset) {
  if (side === "north") return { axis: "horizontal", fixed: space.y, along: space.x + offset, rear: true };
  if (side === "south") return { axis: "horizontal", fixed: space.y + space.height, along: space.x + offset, rear: false };
  if (side === "west") return { axis: "vertical", fixed: space.x, along: space.y + offset, rear: true };
  return { axis: "vertical", fixed: space.x + space.width, along: space.y + offset, rear: false };
}

export function doorKeyOf(door) {
  return `${door.axis},${Number(door.x).toFixed(2)},${Number(door.y).toFixed(2)}`;
}
