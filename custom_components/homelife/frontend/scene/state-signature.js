export function structureSignature(room) {
  const world = room?.apartment;
  if (!world) return "";
  return JSON.stringify([
    (world.spaces ?? []).map((s) => [
      s.id,
      s.kind,
      s.x,
      s.y,
      s.width,
      s.height,
      s.wallpaper ?? "default",
      s.floor ?? "default",
    ]),
    world.doors,
    world.openings,
    world.furniture,
    world.furniture_sizes,
    world.rotations,
    (world.lights ?? []).map((light) => [light.id, light.room_id, light.x, light.y]),
    room.lamp
      ? [
          Boolean(room.lamp.hidden),
          room.lamp.room_id ?? null,
          room.lamp.position ?? null,
          Boolean(room.lamp.entity_id),
        ]
      : null,
    room.onboarding?.state === "done",
    (room.traces ?? []).map((trace) => [trace.resident_id, trace.location, trace.furniture_id ?? null]),
  ]);
}

export function liveStateSignature(room) {
  const world = room?.apartment;
  if (!world) return "";
  return JSON.stringify([
    (world.spaces ?? []).map((s) => [s.id, Boolean(s.lit)]),
    (world.lights ?? []).map((light) => [light.id, light.state, light.brightness ?? null, light.rgb_color ?? null]),
    world.bindings ?? null,
    world.bowls ?? null,
    room.lamp?.state ?? null,
    (room.traces ?? []).map((trace) => [trace.resident_id, trace.at]),
  ]);
}
