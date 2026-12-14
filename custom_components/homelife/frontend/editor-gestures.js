export function snapToEdges(value, min, max, enabled, threshold = 4) {
  const bounded = Math.max(min, Math.min(max, Math.round(value)));
  if (!enabled) return bounded;
  if (bounded - min <= threshold) return min;
  if (max - bounded <= threshold) return max;
  return bounded;
}

export function furnitureHistoryState(item, world) {
  if (!item || item.id === "chair") return null;
  return {
    id: item.id, room_id: item.room_id, kind: item.kind, x: item.x, y: item.y,
    color: item.color ?? "default", material: item.material ?? "default",
    rotation: world?.rotations?.[item.id] ?? 0,
    label: world?.labels?.[`furniture:${item.id}`] ?? "",
    entity_id: world?.bindings?.[`furniture:${item.id}`]?.entity_id ?? null,
  };
}

export function canStartFurnitureDrag({ editing, pending, draft, openingDraft, hit }) {
  return Boolean(editing && !pending && !draft && !openingDraft && hit?.type === "furniture");
}
