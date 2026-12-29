import { hazardRooms } from "./hazard-markers.js";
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
    // A curtain on its way is moved on the model; only another kind of treatment builds again.
    world.openings?.map(({ shade, ...opening }) => ({ ...opening, shade: shade?.type })),
    // A lid is moved, a tree trimmed and a meter read on the model, without building the room again.
    (world.furniture ?? []).map(({ lid_open, trimmed, energy, ...item }) => item),
    // What has become of the snowman is put on its model, like the lights of a tree.
    world.event_props?.map(({ snow, ...item }) => item) ?? null,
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
  // ``changed_age`` (seconds since a vacuum changed) grows every snapshot; ``last_changed`` says when.
  return JSON.stringify([
    (world.spaces ?? []).map((s) => [s.id, Boolean(s.lit)]),
    (world.lights ?? []).map((light) => [light.id, light.state, light.brightness ?? null, light.rgb_color ?? null, light.color_temp_kelvin ?? null]),
    room.events ?? null,
    hazardRooms(room),
    world.throw ?? null,
    world.bindings ?? null,
    (world.openings ?? []).filter((opening) => opening.shade).map((opening) => [opening.id, opening.shade.layers]),
    world.bowls ?? null,
    world.mower ?? null,
    (world.furniture ?? []).filter((item) => item.lid_open != null).map((item) => [item.id, item.lid_open]),
    (world.furniture ?? []).filter((item) => item.trimmed != null).map((item) => [item.id, item.trimmed]),
    (world.event_props ?? []).filter((item) => item.snow).map((item) => [item.id, item.snow]),
    (world.furniture ?? []).filter((item) => item.energy).map((item) => [item.id, item.energy]),
    room.lamp?.state ?? null,
    room.environment?.room_temperatures ?? null,
    room.environment?.low_batteries ?? null,
    (room.traces ?? []).map((trace) => [trace.resident_id, trace.at]),
  ], (key, value) => (key === "changed_age" ? undefined : value));
}
