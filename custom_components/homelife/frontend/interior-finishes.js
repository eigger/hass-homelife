const COLORS = { cream: "#e8ddc8", sage: "#8ca481", navy: "#5c7792", clay: "#c47e67" };
export const WALL_COLORS = { cream: "#f6e7cf", sage: "#bed0b5", blue: "#c2d2df", blush: "#ecc5c7", lavender: "#d3c6e3", gold: "#ead5a2" };
export const OPENING_COLORS = { white: "#f2eee6", charcoal: "#2d333b", oak: "#b98a5b", walnut: "#5c4030", sage: "#7a9276", navy: "#465c75" };

// Recolor one primary surface, never shared materials or animated/emissive effects.
export function applyFurnitureFinish(group, finish, sharedMaterials) {
  if (!finish || ((finish.color ?? "default") === "default" && (finish.material ?? "default") === "default")) return null;
  let original = null;
  let fallback = null;
  group.traverse((object) => {
    const mat = object.material;
    if (!object.isMesh || !mat?.isMeshStandardMaterial || mat.transparent
      || (mat.emissive && mat.emissive.getHex() !== 0)) return;
    if (!original && object.userData?.modelRole === "primary") {
      original = mat;
    } else if (!fallback) {
      fallback = mat;
    }
  });
  original = original ?? fallback;
  if (!original) return null;
  const replacement = original.clone();
  if (COLORS[finish.color]) replacement.color.set(COLORS[finish.color]);
  if (finish.material === "matte") replacement.roughness = 0.95;
  if (finish.material === "satin") replacement.roughness = 0.4;
  group.traverse((object) => { if (object.material === original) object.material = replacement; });
  if (!sharedMaterials.has(original)) original.dispose();
  return replacement;
}

export function sharedWallMaterials(axis, fixed, along, spaces, materials, fallback) {
  const horizontal = axis === "horizontal";
  const touching = spaces.filter((room) => horizontal
    ? along + 0.5 > room.x && along + 0.5 < room.x + room.width && (room.y === fixed || room.y + room.height === fixed)
    : along + 0.5 > room.y && along + 0.5 < room.y + room.height && (room.x === fixed || room.x + room.width === fixed));
  const positive = touching.find((room) => horizontal ? room.y === fixed : room.x + room.width === fixed);
  const negative = touching.find((room) => horizontal ? room.y + room.height === fixed : room.x === fixed);
  return [fallback, fallback, fallback, fallback, materials.get(positive?.id) ?? fallback, materials.get(negative?.id) ?? fallback];
}
