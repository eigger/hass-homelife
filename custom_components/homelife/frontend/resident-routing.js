import { WALL_T, furnitureIncludingPlacedLamp, furnitureRect, isFloorCovering, wallCellOf } from "./scene/shared.js";

// Plan units, shared with resident_spacing.py. Keep a small gap even when
// both collision discs touch their nominal footprint.
export const RESIDENT_GAP = 0.06;
export function residentRadius(kind) {
  if (kind === "mori") return 0.20;
  if (kind === "fox") return 0.25;
  return ["cat", "dog", "dog_shiba", "dog_husky"].includes(kind) ? 0.24 : 0.22;
}

// Test the whole step, not just its endpoint (including slow frames).
export function crossesResident(a, b, other, radius) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const x = other.x - a.x, y = other.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.min(1, Math.max(0, (x * dx + y * dy) / length2)) : 0;
  return (x - t * dx) ** 2 + (y - t * dy) ** 2 < (radius + other.radius + RESIDENT_GAP) ** 2 - 1e-9;
}

const STEP = 0.25;
const DOOR_HALF_WIDTH = 0.34;
const DOOR_JAMB = 0.042;

function intersects(a, b, box) {
  let enter = 0;
  let exit = 1;
  for (const axis of ["x", "y"]) {
    const lo = box[axis] - box[axis === "x" ? "halfWidth" : "halfDepth"];
    const hi = box[axis] + box[axis === "x" ? "halfWidth" : "halfDepth"];
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-9) {
      if (a[axis] <= lo || a[axis] >= hi) return false;
      continue;
    }
    const t0 = (lo - a[axis]) / delta;
    const t1 = (hi - a[axis]) / delta;
    enter = Math.max(enter, Math.min(t0, t1));
    exit = Math.min(exit, Math.max(t0, t1));
    if (enter >= exit) return false;
  }
  return true;
}

// Every doorway between two of ``spaces``: the plan's own doors and door openings placed on a wall
// that another room shares. A front door joins the yard it opens onto.
export function roomDoors(world, spaces) {
  const doors = [...(world.doors ?? [])];
  for (const opening of world.openings ?? []) {
    if (opening.kind !== "door" && opening.kind !== "entry_door") continue;
    const home = spaces.find(({ id }) => id === opening.room_id);
    if (!home) continue;
    const cell = wallCellOf(home, opening.side, opening.offset);
    const horizontal = cell.axis === "horizontal";
    const x = horizontal ? cell.along + 0.5 : cell.fixed;
    const y = horizontal ? cell.fixed : cell.along + 0.5;
    const other = spaces.find((room) =>
      room.id !== home.id &&
      (horizontal
        ? (y === room.y || y === room.y + room.height) && x > room.x && x < room.x + room.width
        : (x === room.x || x === room.x + room.width) && y > room.y && y < room.y + room.height));
    if (other) doors.push({ x, y, axis: cell.axis, rooms: [home.id, other.id] });
  }
  return doors;
}

// The last leg, from the floor beside a piece of furniture to the place on it. Someone who stands
// there walks all the way. A seat, a bed or a platform (``raised``) is walked up to; the body
// settles from there (arrivalPose).
const STEP_UP = 0.1;
export function finishRoute(world, path, goal, { furnitureId, raised }) {
  const from = path.at(-1);
  const dx = goal.x - from.x, dy = goal.y - from.y;
  let along = 1;
  const item = raised && (world.furniture ?? []).find((entry) => entry.id === furnitureId);
  const room = item && (world.spaces ?? []).find((space) => space.id === item.room_id);
  const size = item && world.furniture_sizes?.[item.kind];
  if (room && size) {
    const rect = furnitureRect(room, size, item.x, item.y, world.rotations?.[item.id]);
    const halves = { x: rect.halfWidth + STEP_UP, y: rect.halfDepth + STEP_UP };
    let enter = 0, exit = 1;
    for (const [axis, delta] of [["x", dx], ["y", dy]]) {
      const lo = rect[axis] - halves[axis] - from[axis], hi = rect[axis] + halves[axis] - from[axis];
      if (Math.abs(delta) < 1e-9) { if (lo > 0 || hi < 0) exit = -1; continue; }
      enter = Math.max(enter, Math.min(lo / delta, hi / delta));
      exit = Math.min(exit, Math.max(lo / delta, hi / delta));
    }
    if (enter <= exit) along = enter;
  }
  if (along * Math.hypot(dx, dy) < 1e-3) return path;
  return [...path, { x: from.x + dx * along, y: from.y + dy * along, roomId: goal.roomId }];
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// The free floor of every room as a grid of walkable nodes.
function floorGraph(world, { radius, lamp, blockers = [] }) {
  const inset = WALL_T / 2 + radius + 0.02;
  const rooms = new Map();
  const furniture = furnitureIncludingPlacedLamp(world, lamp);
  for (const room of world.spaces ?? []) {
    const minX = room.x + inset;
    const maxX = room.x + room.width - inset;
    const minY = room.y + inset;
    const maxY = room.y + room.height - inset;
    if (minX > maxX || minY > maxY) continue;
    const obstacles = [];
    for (const item of furniture) {
      const size = world.furniture_sizes?.[item.kind];
      if (item.room_id !== room.id || (!size && item.kind !== "lamp") || isFloorCovering(item.kind)) continue;
      const rect = furnitureRect(room, size, item.x, item.y, world.rotations?.[item.id]);
      obstacles.push({
        ...rect, id: item.id, width: rect.halfWidth + TRUNK, depth: rect.halfDepth + TRUNK,
        halfWidth: rect.halfWidth + radius + 0.025,
        halfDepth: rect.halfDepth + radius + 0.025,
      });
    }
    // A place on a piece (a pet bed beside the big bed) may be nearer to its neighbour than a
    // body's width. It is still got to: only the neighbour itself is in the way then.
    // A piece against a wall has its places nearer to the wall than a body's width, too.
    const holds = (point, id) => {
      if (contains(point)) return true;
      const own = id && obstacles.find((box) => box.id === id);
      return Boolean(own) && Math.abs(point.x - own.x) <= own.width - TRUNK && Math.abs(point.y - own.y) <= own.depth - TRUNK
        && point.x > room.x && point.x < room.x + room.width && point.y > room.y && point.y < room.y + room.height;
    };
    const snug = (point, id) => {
      const own = id && obstacles.find((box) => box.id === id);
      if (!own || Math.abs(point.x - own.x) > own.width - TRUNK || Math.abs(point.y - own.y) > own.depth - TRUNK) return null;
      const beside = obstacles.filter((box) => box !== own
        && Math.abs(point.x - box.x) < box.halfWidth && Math.abs(point.y - box.y) < box.halfDepth
        && (Math.abs(point.x - box.x) > box.width - TRUNK || Math.abs(point.y - box.y) > box.depth - TRUNK));
      return beside.length ? new Set(beside) : null;
    };
    const clear = (a, b = a, ignoredId, near) =>
      !obstacles.some((box) => box.id !== ignoredId && intersects(a, b,
        near?.has(box) ? { x: box.x, y: box.y, halfWidth: box.width - TRUNK, halfDepth: box.depth - TRUNK } : box))
      && !blockers.some((peer) => crossesResident(a, b, peer, radius));
    const contains = (p) => p.x >= minX - 1e-8 && p.x <= maxX + 1e-8 && p.y >= minY - 1e-8 && p.y <= maxY + 1e-8;
    const nodes = new Map();
    const roomId = room.id;
    const nx = Math.max(1, Math.ceil((maxX - minX) / STEP));
    const ny = Math.max(1, Math.ceil((maxY - minY) / STEP));
    for (let ix = 0; ix <= nx; ix++) {
      for (let iy = 0; iy <= ny; iy++) {
        const node = { x: minX + (maxX - minX) * ix / nx, y: minY + (maxY - minY) * iy / ny, roomId, links: [] };
        if (!clear(node)) continue;
        nodes.set(ix * (ny + 1) + iy, node);
        for (const previous of [ix > 0 && nodes.get((ix - 1) * (ny + 1) + iy), iy > 0 && nodes.get(ix * (ny + 1) + iy - 1)]) {
          if (previous && clear(node, previous)) {
            node.links.push({ node: previous });
            previous.links.push({ node });
          }
        }
      }
    }
    const over = (a, b, id) => {
      const own = id && obstacles.find((box) => box.id === id);
      return own ? OVER * lengthOver(a, b, own) : 0;
    };
    rooms.set(roomId, { room, nodes: [...nodes.values()], clear, contains, holds, over, snug });
  }
  return rooms;
}

// How much of the way from ``a`` to ``b`` is over a piece's own footprint.
function lengthOver(a, b, box) {
  let enter = 0, exit = 1;
  for (const [axis, half] of [["x", box.width], ["y", box.depth]]) {
    const lo = box[axis] - half - a[axis], hi = box[axis] + half - a[axis], delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-9) {
      if (lo >= 0 || hi <= 0) return 0;
      continue;
    }
    enter = Math.max(enter, Math.min(lo / delta, hi / delta));
    exit = Math.min(exit, Math.max(lo / delta, hi / delta));
  }
  return Math.max(0, exit - enter) * distance(a, b);
}
// A place at a piece is reached over its near edge, and not across the piece, if there is any floor
// to walk round on: a step over it counts as this many beside it.
const OVER = 10;
// A trunk grazes a corner this far beside it.
const TRUNK = 0.08;

const connect = (graph, point, ignoredId, preferred, strict = false) => {
  const near = graph.snug(point, ignoredId);
  if (strict) {
    if (!preferred || !graph.contains(preferred) || !graph.clear(preferred) || !graph.clear(point, preferred, ignoredId)) return null;
    const portal = connect(graph, { ...preferred, roomId: point.roomId });
    if (!portal) return null;
    const endpoint = { ...point, pose: true, links: [{ node: portal }] };
    portal.links.push({ node: endpoint });
    return endpoint;
  }
  const reach = ignoredId ? 1.25 : STEP * 2;
  let nearby = graph.nodes.filter((node) => distance(node, point) <= reach && graph.clear(point, node, ignoredId, near));
  // Furniture used from one side is entered from that side when a floor node is there.
  const front = preferred ? nearby.filter((node) => distance(node, preferred) <= 0.5) : [];
  if (front.length) nearby = front;
  if (!nearby.length) return null;
  const endpoint = { ...point, pose: Boolean(ignoredId), links: [] };
  for (const node of nearby) {
    const extra = graph.over(point, node, ignoredId);
    node.links.push({ node: endpoint, extra });
    endpoint.links.push({ node, extra });
  }
  return endpoint;
};

// Join the rooms of ``floor`` by their doors, for a walk that begins at ``start``.
function linkDoors(world, rooms, start, radius) {
  const inset = WALL_T / 2 + radius + 0.02;
  const doors = roomDoors(world, [...rooms.values()].map(({ room }) => room));
  for (const door of doors) {
    if (door.rooms?.length !== 2 || radius + 0.02 >= DOOR_HALF_WIDTH) continue;
    const a = rooms.get(door.rooms[0]);
    const b = rooms.get(door.rooms[1]);
    if (!a || !b) continue;
    const axis = door.axis ?? (door.x === a.room.x || door.x === a.room.x + a.room.width ? "vertical" : "horizontal");
    const across = axis === "vertical" ? "x" : "y";
    const acrossSize = axis === "vertical" ? "width" : "height";
    const along = across === "x" ? "y" : "x";
    const alongSize = along === "x" ? "width" : "height";
    const wallStart = Math.max(a.room[along], b.room[along]);
    const wallEnd = Math.min(a.room[along] + a.room[alongSize], b.room[along] + b.room[alongSize]);
    if (!(a.room[across] + a.room[acrossSize] === door[across] && b.room[across] === door[across])
        && !(b.room[across] + b.room[acrossSize] === door[across] && a.room[across] === door[across])) continue;
    const openingStart = Math.max(wallStart, door[along] - DOOR_HALF_WIDTH);
    const openingEnd = Math.min(wallEnd, door[along] + DOOR_HALF_WIDTH);
    const clearance = radius + DOOR_JAMB + 0.02;
    const minAlong = Math.max(wallStart + inset, openingStart + clearance);
    const maxAlong = Math.min(wallEnd - inset, openingEnd - clearance);
    if (minAlong > maxAlong) continue;
    const crossing = { x: door.x, y: door.y, [along]: Math.max(minAlong, Math.min(maxAlong, (openingStart + openingEnd) / 2)) };
    const approach = ({ room }) => ({
      ...crossing, roomId: room.id,
      [across]: door[across] + (door[across] === room[across] ? inset : -inset),
    });
    const entry = approach(a);
    const exit = approach(b);
    if (Math.abs(entry[across] - exit[across]) < inset || !a.contains(entry) || !b.contains(exit)) continue;
    if (!a.clear(entry, crossing) || !b.clear(exit, crossing)) continue;
    const entryNode = connect(a, entry);
    const exitNode = connect(b, exit);
    if (!entryNode || !exitNode) continue;
    entryNode.links.push({ node: exitNode, door: { ...crossing, roomId: exit.roomId } });
    exitNode.links.push({ node: entryNode, door: { ...crossing, roomId: entry.roomId } });
    // Also let an interrupted walk continue from inside this doorway.
    const minAcross = Math.min(entry[across], exit[across]);
    const maxAcross = Math.max(entry[across], exit[across]);
    if (start[across] >= minAcross && start[across] <= maxAcross && Math.abs(start[along] - crossing[along]) < 1e-7) {
      if (start.roomId === a.room.id) a.doorStart = entryNode;
      if (start.roomId === b.room.id) b.doorStart = exitNode;
    }
  }
}

// Where the walk from ``start`` enters the grid.
function sourceNode(sourceRoom, start, departure, strict = false) {
  return sourceRoom.holds(start, start.furnitureId)
    && sourceRoom.clear(start, start, start.furnitureId, sourceRoom.snug(start, start.furnitureId))
    ? connect(sourceRoom, start, start.furnitureId, departure, strict)
    : sourceRoom.doorStart;
}

// Route to safe floor positions. A furniture pose is applied after arriving at
// the edge of that piece, so the walking animation never enters its footprint.
export function residentRoute(world, start, goal, { radius = 0.22, goalFurnitureId, approach, departure, strictApproach = false, strictDeparture = false, lamp, reserved = [], blockers = [] } = {}) {
  const rooms = floorGraph(world, { radius, lamp, blockers });

  const destinationRoom = rooms.get(goal.roomId);
  if (!destinationRoom) return null;
  // Destinations remain reserved while their owners are still walking.
  // They do not block corridors until the owner actually reaches them.
  const available = (p) => !reserved.some((peer) => crossesResident(p, p, peer, radius));
  const closest = (graph, point) => graph.nodes.reduce((best, node) =>
    available(node) && (!best || distance(node, point) < distance(best, point)) ? node : best, null);
  const pointIsClear = available(goal) && destinationRoom.holds(goal, goalFurnitureId) && destinationRoom.clear(goal, goal, goalFurnitureId, destinationRoom.snug(goal, goalFurnitureId));
  const destination = pointIsClear && connect(destinationRoom, goal, goalFurnitureId, approach, strictApproach);
  if (goalFurnitureId && !destination) return null;
  const target = destination || closest(destinationRoom, goal);
  if (!target) return null;

  const asPoint = ({ x, y, roomId }) => ({ x, y, roomId });
  if (!start) return [asPoint(target)];
  const sourceRoom = rooms.get(start.roomId);
  if (!sourceRoom) return null;
  if (!start.furnitureId && !goalFurnitureId && start.roomId === target.roomId
      && sourceRoom.contains(start) && sourceRoom.clear(start, target)) {
    return distance(start, target) < 0.001 ? [asPoint(target)] : [asPoint(start), asPoint(target)];
  }

  linkDoors(world, rooms, start, radius);

  const source = sourceNode(sourceRoom, start, departure, strictDeparture);
  if (!source) return null;
  const open = [{ node: source, score: distance(source, target) }];
  const cost = new Map([[source, 0]]);
  const previous = new Map();
  const closed = new Set();
  while (open.length) {
    let bestIndex = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].score < open[bestIndex].score) bestIndex = i;
    }
    const current = open.splice(bestIndex, 1)[0].node;
    if (closed.has(current)) continue;
    if (current === target) {
      const steps = target.pose ? [] : [asPoint(target)];
      let cursor = target;
      while (cursor !== source) {
        const link = previous.get(cursor);
        if (link.door) steps.push(link.door);
        cursor = link.from;
        if (!cursor.pose) steps.push(asPoint(cursor));
      }
      return steps.reverse();
    }
    closed.add(current);
    for (const link of current.links) {
      if (closed.has(link.node)) continue;
      const nextCost = cost.get(current) + distance(link.node, current) + (link.extra ?? 0);
      if (nextCost >= (cost.get(link.node) ?? Infinity)) continue;
      cost.set(link.node, nextCost);
      previous.set(link.node, { from: current, door: link.door });
      open.push({ node: link.node, score: nextCost + distance(link.node, target) });
    }
  }
  return null;
}

/**
 * Whether a walk from ``start`` can end at each of many points, searched out once: the same answer as
 * residentRoute for a free spot, without a search for every point.
 */
export function walkableFrom(world, start, { radius = 0.22, lamp } = {}) {
  const rooms = floorGraph(world, { radius, lamp });
  const sourceRoom = rooms.get(start.roomId);
  if (!sourceRoom) return () => false;
  linkDoors(world, rooms, start, radius);
  const source = sourceNode(sourceRoom, start);
  const reached = new Set(source ? [source] : []);
  // A set takes in what is added while it is being walked through.
  for (const node of reached) for (const link of node.links) reached.add(link.node);
  // Reached nodes by room and by cell of the reach to a point, so a point looks only nearby.
  const cell = STEP * 2;
  const near = new Map();
  for (const node of reached) {
    const key = `${node.roomId}:${Math.floor(node.x / cell)}:${Math.floor(node.y / cell)}`;
    if (!near.has(key)) near.set(key, []);
    near.get(key).push(node);
  }
  return (point) => {
    const room = rooms.get(point.roomId);
    if (!source || !room) return false;
    const straight = (end) => !start.furnitureId && room === sourceRoom && room.contains(start) && room.clear(start, end);
    // Just outside the walkable floor the walk ends at the nearest node, which may be as good as there.
    if (!room.contains(point) || !room.clear(point)) {
      const node = room.nodes.reduce((best, next) => (!best || distance(next, point) < distance(best, point) ? next : best), null);
      return Boolean(node) && distance(node, point) < 0.02 && (reached.has(node) || straight(node));
    }
    if (straight(point)) return true;
    const x = Math.floor(point.x / cell), y = Math.floor(point.y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (near.get(`${point.roomId}:${x + dx}:${y + dy}`)?.some((node) => distance(node, point) <= cell && room.clear(point, node))) return true;
      }
    }
    return false;
  };
}
