// The floor sunlight of a room where a pet lies in it (SUN-01). The server says where that light
// falls; the drawn patch goes there, so what one sees is what the pet lies in.
import { floorSpot } from "../resident-floor-spot.js";

/**
 * The server's spot as the screen uses it. The server keeps a sunbather clear of everyone, so only
 * walls, furniture and doorways may move it here: no extra room is made around others.
 */
export function sunNapSpot(world, space, options) {
  return floorSpot(world, space, { ...options, peers: [], bodies: [] });
}
export function sunNaps(room) {
  const naps = new Map();
  for (const member of room?.apartment?.residents ?? []) {
    const light = member.sun_spot?.lit ? member.sun_spot.light : null;
    if (light && !naps.has(member.current_room_id)) naps.set(member.current_room_id, light.join());
  }
  return naps;
}

/** Lay a room's flat sunlight plane over the light a pet lies in, or put it back. */
export function placeSunNap(scene, item, nap) {
  const { beam, space } = item;
  if (!nap) {
    if (!item.napped) return;
    beam.position.copy(item.position);
    beam.scale.copy(item.scale);
  } else {
    const [x, y, radius] = nap.split(",").map(Number);
    beam.position.set(space.x + x - scene.worldOrigin.cx, 0.02, space.y + y - scene.worldOrigin.cz);
    beam.scale.set(2 * radius, 2 * radius, 1);
  }
  item.napped = Boolean(nap);
}
