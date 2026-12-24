// Where a body that settles on the bare floor goes (no seat or bed): sitting on a heated floor, a
// pet basking, someone asleep without a bed. A walking body only needs its own radius; a settled
// one reaches further, so the whole of it has to be clear of walls, doorways, furniture and others.
import { RESIDENT_GAP, residentRadius, residentRoute, roomDoors, walkableFrom } from "./resident-routing.js";
import { WALL_T, furnitureIncludingPlacedLamp, furnitureRect, isFloorCovering, wallCellOf } from "./scene/shared.js";

const STEP = 0.15;
const DOORWAY = 0.22;
// Room to spare between two who rest, when there is room.
const APART = 0.25;

// Discs along the body, as [distance ahead of the origin, radius], in plan units.
export const FOOTPRINTS = {
  sit: [[0, 0.26]],
  bask: [[0, 0.36]],
  // Lying on the back the body reaches from the feet at the origin to the head behind them.
  lie: [[-0.02, 0.2], [-0.25, 0.2], [-0.5, 0.2]],
};

export function footprint(shape, x, y, yaw) {
  return FOOTPRINTS[shape].map(([ahead, radius]) => ({
    x: x + Math.sin(yaw) * ahead, y: y + Math.cos(yaw) * ahead, radius,
  }));
}

function doorways(world, space) {
  const points = roomDoors(world, world.spaces ?? []).filter((door) => door.rooms?.includes(space.id));
  // The front door has no room on its other side.
  for (const opening of world.openings ?? []) {
    if (opening.kind !== "door" || opening.room_id !== space.id) continue;
    const cell = wallCellOf(space, opening.side, opening.offset);
    const horizontal = cell.axis === "horizontal";
    points.push({ x: horizontal ? cell.along + 0.5 : cell.fixed, y: horizontal ? cell.fixed : cell.along + 0.5 });
  }
  return points;
}

export function insideWalls(space, discs) {
  return discs.every(({ x, y, radius }) => {
    const inset = WALL_T / 2 + radius;
    return x >= space.x + inset - 1e-6 && x <= space.x + space.width - inset + 1e-6
      && y >= space.y + inset - 1e-6 && y <= space.y + space.height - inset + 1e-6;
  });
}

const touches = (a, b, extra = 0) => Math.hypot(a.x - b.x, a.y - b.y) < a.radius + b.radius + extra - 1e-6;

export const overlaps = (discs, others) => discs.some((disc) => others.some((other) => touches(disc, other)));

function endsAt(route, point) {
  const end = route?.at(-1);
  return Boolean(end) && Math.hypot(end.x - point.x, end.y - point.y) < 0.02;
}

/**
 * The free spot nearest to ``preferred`` for a body of this shape, or null when the room has none.
 * ``keep`` is where it already rests: that stays while it is still free, so nobody wanders about.
 * ``peers`` are the claims of the others and ``bodies`` the discs of those already on the floor.
 */
export function floorSpot(world, space, { shape, kind, preferred, from, keep, yaws, lamp, peers = [], bodies = [] }) {
  const furniture = furnitureIncludingPlacedLamp(world, lamp)
    .filter((item) => item.room_id === space.id && !isFloorCovering(item.kind)
      && (world.furniture_sizes?.[item.kind] || item.kind === "lamp"))
    .map((item) => furnitureRect(space, world.furniture_sizes?.[item.kind], item.x, item.y, world.rotations?.[item.id]));
  const doors = doorways(world, space);
  const radius = residentRadius(kind);
  const others = [...peers.filter((peer) => peer.roomId === space.id), ...bodies];

  const free = (discs, apart) => insideWalls(space, discs) && discs.every((disc) =>
    !furniture.some((rect) => Math.abs(disc.x - rect.x) < rect.halfWidth + disc.radius
      && Math.abs(disc.y - rect.y) < rect.halfDepth + disc.radius)
    && !doors.some((door) => touches(disc, { ...door, radius: DOORWAY }))
    && !others.some((other) => touches(disc, other, RESIDENT_GAP + apart)));

  // Walked to from where one is, or from just inside one of the room's doors. A start that is
  // itself boxed in (furniture right there) tells nothing about what can be reached.
  const entry = [from, ...doors.map((door) => ({
    x: Math.max(space.x + 0.33, Math.min(space.x + space.width - 0.33, door.x)),
    y: Math.max(space.y + 0.33, Math.min(space.y + space.height - 0.33, door.y)),
    roomId: space.id,
  }))].find((point) => point && endsAt(residentRoute(world, null, point, { radius, lamp }), point));
  // The floor that can be walked to is worked out once, and only when a spot has to be chosen.
  let walkable = null;
  const reachable = (point) => !entry || (walkable ??= walkableFrom(world, entry, { radius, lamp }))(point);

  if (keep?.roomId === space.id && free(footprint(shape, keep.x, keep.y, keep.yaw), 0)) return keep;

  const points = [{ x: preferred.x, y: preferred.y }];
  for (let x = space.x + STEP; x < space.x + space.width; x += STEP) {
    for (let y = space.y + STEP; y < space.y + space.height; y += STEP) points.push({ x, y });
  }
  const distance = (point) => Math.hypot(point.x - preferred.x, point.y - preferred.y);
  points.sort((a, b) => distance(a) - distance(b));
  for (const apart of others.length ? [APART, 0] : [0]) {
    for (const { x, y } of points) {
      for (const yaw of yaws(x, y)) {
        if (!free(footprint(shape, x, y, yaw), apart)) continue;
        const spot = { x, y, yaw, roomId: space.id };
        if (reachable(spot)) return spot;
        break;
      }
    }
  }
  return null;
}
