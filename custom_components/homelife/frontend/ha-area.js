export function rankAreaMatches(items, areaId) {
  if (!areaId) return [...items];
  return [...items].sort((a, b) => Number(b.area_id === areaId) - Number(a.area_id === areaId));
}

export function linkedEntityForHit(hit, room, world) {
  if (!hit) return null;
  if (hit.type === "lamp") return room?.lamp?.entity_id ?? null;
  if (hit.type === "fixture") return world?.lights?.find((item) => item.id === hit.id)?.entity_id ?? null;
  if (["furniture", "opening", "shade"].includes(hit.type)) return world?.bindings?.[`${hit.type}:${hit.id}`]?.entity_id ?? null;
  return null;
}

export function createLongPress(onFire, schedule = setTimeout, clear = clearTimeout) {
  let timer = null;
  let fired = false;
  const cancel = () => { if (timer !== null) clear(timer); timer = null; };
  return {
    start(target) {
      cancel(); fired = false;
      if (target) timer = schedule(() => { timer = null; fired = true; onFire(target); }, 600);
    },
    move(distance) { if (distance >= 6) cancel(); },
    cancel,
    finish() { cancel(); const result = fired; fired = false; return result; },
    get fired() { return fired; },
  };
}
