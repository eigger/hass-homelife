import * as THREE from "../vendor/three.module.min.js";

// The longest side of a room or yard, in cells (see apartment.py).
export const MAX_ROOM_SIZE = 20;
// How far the sun or moon light stands from the middle of the home.
export const LIGHT_DISTANCE = 11.5;
export const WALL_T = 0.14;
export const WALL_H = 1.54;
export const MID_H = 0.54;
export const CAP_H = 0.045;
// Above the floor (0.005) and rug top (0.016), below standing residents.
export const CONTACT_Y = 0.018;
export const YARD_Y = -0.13;
// The top of the grass in a yard that is one of the home's spaces.
export const YARD_FLOOR_Y = 0.005;
export const FURNITURE_WALL_CLEARANCE = 0.10;
// The lens of the ordinary view and of the floor plan (top view), and how flat the plan looks down.
export const VIEW_FOV = 34;
export const TOP_FOV = 10;
export const TOP_PHI = 0.001;
export const FOG_DENSITY = 0.032;
// Camera distances are kept as for the ordinary lens. A narrower one stands this much farther off,
// so that the same part of the home stays in view.
export const lensStretch = (fov) => Math.tan(VIEW_FOV * Math.PI / 360) / Math.tan(fov * Math.PI / 360);

// A point's size on screen follows its distance but not the lens: keep it through a narrow one.
export function followLens(points) {
  const { size } = points.material;
  points.onBeforeRender = (renderer, scene, camera) => { points.material.size = size * lensStretch(camera.fov); };
  return points;
}
export const PLACED_LAMP_DIAMETER = 0.21;

// The room as it is drawn: the props laid out for an event stand among the furniture,
// marked so that they cannot be picked. Editing keeps reading the saved furniture only.
export function withEventProps(room) {
  if (!room?.apartment?.event_props?.length) return room;
  const { event_props: props, ...apartment } = room.apartment;
  const furniture = [...(apartment.furniture ?? []), ...props.map((item) => ({ ...item, temporary: true }))];
  return { ...room, apartment: { ...apartment, furniture } };
}

// How each kind of room is drawn and cleaned; the server's table is room_kinds.py.
//   floor: the kit material of an unfinished floor, sunbeam: a patch of sun on it,
//   prints: the first framed print hung on its walls (null hangs none),
//   brush: swept with a brush because its floor is wet or outdoors.
export const ROOM_LOOKS = Object.freeze({
  bedroom: { floor: "matOakFloor", sunbeam: true, prints: 2, brush: false },
  hallway: { floor: "matHallFloor", sunbeam: false, prints: null, brush: false },
  kitchen: { floor: "matKitchenFloor", sunbeam: false, prints: 5, brush: false },
  living: { floor: "matLivingFloor", sunbeam: true, prints: 0, brush: false },
  bathroom: { floor: "matBathFloor", sunbeam: false, prints: null, brush: true },
  yard: { floor: null, sunbeam: false, prints: null, brush: true },
  entrance: { floor: "matHallFloor", sunbeam: false, prints: null, brush: false },
  utility: { floor: "matHallFloor", sunbeam: false, prints: null, brush: false },
  study: { floor: "matOakFloor", sunbeam: true, prints: 2, brush: false },
});

// The yard is a space with no walls and no ceiling (see yard.py).
export const isYard = (space) => space?.kind === "yard";

// The kind of an opening that is one wall cell taken away between two rooms.
export const OPEN_WALL = "open";

// Every doorway of the home, or those of one room: the plan's own doors, the door openings placed
// on a wall and the cells without a wall, so both rooms see them. A patio door is not walked
// through and is not one.
// Twin of connections() in connections.py; tests/connection_cases.json holds both to one list.
//   via: "structural" (the plan's own, also in `door`), "door", "entry_door" or "open"
//   to: "room", "yard" (one side is the yard) or "outside" (no other side, `rooms` has one)
export function connections(world, roomId) {
  const spaces = world.spaces ?? [];
  const yard = spaces.find(isYard)?.id;
  const to = (rooms) => (rooms.length < 2 ? "outside" : rooms.includes(yard) ? "yard" : "room");
  const found = (world.doors ?? []).map((door) => ({
    x: door.x, y: door.y, axis: door.axis, rooms: door.rooms ?? [], via: "structural", to: to(door.rooms ?? []), door,
  }));
  for (const opening of world.openings ?? []) {
    if (opening.kind !== "door" && opening.kind !== "entry_door" && opening.kind !== OPEN_WALL) continue;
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
    const rooms = other ? [home.id, other.id] : [home.id];
    // With no room behind it, a cell without a wall leads nowhere.
    if (opening.kind === OPEN_WALL && (!other || rooms.includes(yard))) continue;
    found.push({ x, y, axis: cell.axis, rooms, via: opening.kind, to: to(rooms) });
  }
  return roomId === undefined ? found : found.filter((link) => link.rooms.includes(roomId));
}

// A room's own doors, the ones that move or go with it: the plan's, without door openings. A door
// to the yard holds nothing up, so it does not count.
export function ownDoors(world, roomId) {
  const yardRoom = world.spaces.some((space) => space.id === roomId && isYard(space));
  return connections(world, roomId)
    .filter((link) => link.door && (yardRoom || link.to !== "yard"))
    .map((link) => link.door);
}

// The rooms walked to from one, as if the room `without` were gone. Twin of Apartment._reached:
// the front door is no way to a room, and the yard is no way through.
function reachedRooms(world, start, without) {
  const yard = world.spaces.find(isYard)?.id;
  const reached = new Set([start]);
  const pending = [start];
  const links = connections(world).filter((link) =>
    link.via !== "entry_door" && link.rooms.length === 2 && !link.rooms.includes(without));
  while (pending.length) {
    const here = pending.pop();
    if (here === yard) continue;
    for (const { rooms } of links) {
      if (!rooms.includes(here)) continue;
      const other = rooms[0] === here ? rooms[1] : rooms[0];
      if (!reached.has(other)) { reached.add(other); pending.push(other); }
    }
  }
  return reached;
}

// The indoor rooms that reach the anchor only through this room, so it may not be moved.
// Twin of cut_off_by_taking_out() in room_move.py.
export function moveCutOff(world, roomId, anchorId) {
  const joined = reachedRooms(world, anchorId);
  const rest = reachedRooms(world, anchorId, roomId);
  return world.spaces
    .filter((space) => space.id !== roomId && !isYard(space) && joined.has(space.id) && !rest.has(space.id))
    .map((space) => space.id);
}

// Where the form starts when a room is picked up: the wall it hangs on now, else the first other
// room indoors. null when there is nowhere to hang it. `cutOff` names what taking it out leaves.
export function roomMoveStart(world, roomId) {
  const space = world.spaces.find(({ id }) => id === roomId);
  const others = world.spaces.filter((other) => other.id !== roomId && !isYard(other));
  if (!space || !others.length) return null;
  const rank = { structural: 0, open: 1 };
  const linked = connections(world, roomId)
    .slice()
    .sort((a, b) => (rank[a.via] ?? 2) - (rank[b.via] ?? 2))
    .flatMap((link) => link.rooms)
    .map((id) => others.find((other) => other.id === id))
    .find(Boolean);
  const anchor = linked ?? others[0];
  const side = space.x + space.width <= anchor.x ? "west"
    : space.x >= anchor.x + anchor.width ? "east"
    : space.y < anchor.y ? "north" : "south";
  const offset = side === "east" || side === "west" ? space.y - anchor.y : space.x - anchor.x;
  return { anchorId: anchor.id, side, offset, cutOff: moveCutOff(world, roomId, anchor.id) };
}

// The rooms this one hangs on: by the plan's own doors or an open wall. Twin of
// Apartment._joined_rooms; a room that hangs on more than one is not removed.
export function joinedRooms(world, roomId) {
  const yard = world.spaces.find(isYard)?.id;
  return new Set(connections(world, roomId)
    .filter((link) => (link.door || link.via === OPEN_WALL) && (roomId === yard || !link.rooms.includes(yard)))
    .flatMap((link) => link.rooms)
    .filter((id) => id !== roomId));
}

const FACING = { north: "south", south: "north", east: "west", west: "east" };

// Where one wall of a room lies, and from where to where it runs.
function wallEdge(space, side) {
  const across = side === "east" || side === "west";
  const line = across ? space.x + (side === "east" ? space.width : 0) : space.y + (side === "south" ? space.height : 0);
  return across ? [line, space.y, space.y + space.height] : [line, space.x, space.x + space.width];
}

// The rooms whose walls move with this one, each with the wall that moves: the shortest stretch of
// the line where the rooms on both sides end together. Twin of wall_segment() in wall_move.py.
export function wallSegment(spaces, roomId, side) {
  const first = spaces.find(({ id }) => id === roomId);
  let [line, start, end] = wallEdge(first, side);
  const moving = { [roomId]: side };
  for (let grown = true; grown;) {
    grown = false;
    for (const space of spaces) {
      if (moving[space.id]) continue;
      for (const wall of [side, FACING[side]]) {
        const [at, low, high] = wallEdge(space, wall);
        if (at === line && low < end && start < high) {
          moving[space.id] = wall;
          start = Math.min(start, low);
          end = Math.max(end, high);
          grown = true;
          break;
        }
      }
    }
  }
  return moving;
}

// The rooms as a pushed wall would leave them and why they may not be so (null when they may).
// delta counts cells to the east or south. Twin of moved_rooms() in wall_move.py.
export function movedRooms(spaces, roomId, side, delta) {
  const rooms = Object.entries(wallSegment(spaces, roomId, side)).map(([id, wall]) => {
    const { x, y, width, height, kind } = spaces.find((space) => space.id === id);
    const room = { id, kind, x, y, width, height };
    const [start, size] = wall === "east" || wall === "west" ? ["x", "width"] : ["y", "height"];
    if (wall === "east" || wall === "south") room[size] += delta;
    else { room[start] += delta; room[size] -= delta; }
    return room;
  });
  if (rooms.some((room) => [room.width, room.height].some((length) => length < 1 || length > MAX_ROOM_SIZE))) {
    return { rooms, error: "invalid_room_size" };
  }
  const after = spaces.map((space) => rooms.find(({ id }) => id === space.id) ?? space);
  const overlaps = rooms.some((room) => after.some((other) => other.id !== room.id
    && room.x < other.x + other.width && other.x < room.x + room.width
    && room.y < other.y + other.height && other.y < room.y + room.height));
  return { rooms, error: overlaps ? "room_overlap" : null };
}

// The walls this room shares with other rooms, one row per side and neighbour, with every cell of
// it and whether that wall has been taken away (from either side).
export function sharedWalls(world, roomId) {
  const rooms = world.spaces.filter((space) => !isYard(space));
  const space = rooms.find(({ id }) => id === roomId);
  if (!space) return [];
  const key = ({ axis, fixed, along }) => `${axis},${fixed},${along}`;
  const open = new Set((world.openings ?? []).filter((opening) => opening.kind === OPEN_WALL).map((opening) => {
    const owner = rooms.find(({ id }) => id === opening.room_id);
    return owner ? key(wallCellOf(owner, opening.side, opening.offset)) : "";
  }));
  const walls = [];
  for (const side of ["north", "east", "south", "west"]) {
    const length = side === "east" || side === "west" ? space.height : space.width;
    for (let offset = 0; offset < length; offset++) {
      const cell = wallCellOf(space, side, offset);
      const horizontal = cell.axis === "horizontal";
      const x = horizontal ? cell.along + 0.5 : cell.fixed;
      const y = horizontal ? cell.fixed : cell.along + 0.5;
      const other = rooms.find((room) => room.id !== space.id && (horizontal
        ? (y === room.y || y === room.y + room.height) && x > room.x && x < room.x + room.width
        : (x === room.x || x === room.x + room.width) && y > room.y && y < room.y + room.height));
      if (!other) continue;
      let wall = walls.find((item) => item.side === side && item.neighbor === other.id);
      if (!wall) walls.push(wall = { side, neighbor: other.id, cells: [] });
      wall.cells.push({ offset, x, y, axis: cell.axis, open: open.has(key(cell)) });
    }
  }
  return walls;
}

// Whether two spaces meet at a wall cell (two rooms only, without the yard among them).
export function isSharedCell(spaces, cell) {
  if (cell.axis === "horizontal") {
    return spaces.some((s) => s.y + s.height === cell.fixed && cell.along >= s.x && cell.along < s.x + s.width)
      && spaces.some((s) => s.y === cell.fixed && cell.along >= s.x && cell.along < s.x + s.width);
  }
  return spaces.some((s) => s.x + s.width === cell.fixed && cell.along >= s.y && cell.along < s.y + s.height)
    && spaces.some((s) => s.x === cell.fixed && cell.along >= s.y && cell.along < s.y + s.height);
}

// A door joins any two spaces; a window or outer door faces no other room.
export function cellTakes(spaces, kind, cell) {
  return kind === "door" ? isSharedCell(spaces, cell) : !isSharedCell(spaces.filter((s) => !isYard(s)), cell);
}

// The front door may be the way into the yard, so the two share a wall cell (see apartment.py).
export function sharesDoorway(spaces, kind, door) {
  return kind === "entry_door" && spaces.some((space) => isYard(space) && door.rooms?.includes(space.id));
}

// The home as the indoor things see it: without the yard, its doors and what stands in it.
export function indoorWorld(world) {
  const yard = world?.spaces?.find(isYard);
  if (!yard) return world;
  return {
    ...world,
    spaces: world.spaces.filter((space) => space !== yard),
    doors: (world.doors ?? []).filter((door) => !door.rooms?.includes(yard.id)),
    furniture: (world.furniture ?? []).filter((item) => item.room_id !== yard.id),
  };
}

export function isFloorCovering(kind) {
  return kind === "rug" || kind === "runner_rug" || kind === "electric_blanket";
}

// Pieces only collide with pieces of their own layer: a blanket lies on a bed or sofa, so it
// overlaps them and rugs; only other blankets are in its way.
export function placementLayer(kind) {
  return kind === "electric_blanket" ? "blanket" : kind === "rug" || kind === "runner_rug" ? "rug" : "floor";
}

export function furnitureFootprint(size, space) {
  // The catalog proportions describe a standard 3-cell room. Larger rooms
  // add floor space without stretching the furniture along either axis.
  return [size[0] * Math.min(space.width, 3) / 100, size[1] * Math.min(space.height, 3) / 100];
}

export function furnitureRect(space, size, x, y, rotation = 0) {
  const [width, depth] = size ? furnitureFootprint(size, space) : [PLACED_LAMP_DIAMETER, PLACED_LAMP_DIAMETER];
  const swapped = rotation % 180 === 90;
  return {
    x: space.x + x * space.width / 100,
    y: space.y + y * space.height / 100,
    halfWidth: (swapped ? depth : width) / 2,
    halfDepth: (swapped ? width : depth) / 2,
  };
}

export function furnitureIncludingPlacedLamp(world, lamp) {
  const furniture = world.furniture ?? [];
  if (lamp?.hidden || !lamp?.room_id || lamp.position?.length !== 2) return furniture;
  const [x, y] = lamp.position;
  return [...furniture, { id: "lamp", kind: "lamp", room_id: lamp.room_id, x, y }];
}

// Whether this room takes no new piece of the kind: it belongs out in the yard (yard.py).
export function yardOnly(world, kind, space) {
  return Boolean(space && !isYard(space) && world?.yard_only_furniture?.includes(kind));
}

export function furniturePlacementError(world, draft, lamp) {
  const space = world?.spaces?.find(({ id }) => id === draft.roomId);
  const size = world?.furniture_sizes?.[draft.kind];
  if (!space || (!size && draft.targetType !== "lamp")) return null;
  if (isYard(space) && !world.yard_furniture?.includes(draft.kind)) return "furniture_not_outdoor";
  if (yardOnly(world, draft.kind, space)
      && world.furniture?.find((item) => item.id === draft.objectId)?.room_id !== space.id) return "furniture_yard_only";
  const rect = furnitureRect(space, size, draft.x, draft.y, draft.rotation);
  const minX = Math.min(rect.x - space.x, space.x + space.width - rect.x);
  const minY = Math.min(rect.y - space.y, space.y + space.height - rect.y);
  if (minX + 1e-9 < rect.halfWidth + FURNITURE_WALL_CLEARANCE
      || minY + 1e-9 < rect.halfDepth + FURNITURE_WALL_CLEARANCE) return "furniture_outside_room";
  for (const item of furnitureIncludingPlacedLamp(world, lamp)) {
    const otherSize = world.furniture_sizes?.[item.kind];
    if ((!otherSize && item.kind !== "lamp") || item.room_id !== space.id || item.id === draft.objectId
        || placementLayer(item.kind) !== placementLayer(draft.kind)) continue;
    const other = furnitureRect(space, otherSize, item.x, item.y, world.rotations?.[item.id]);
    if (Math.abs(rect.x - other.x) + 1e-9 < rect.halfWidth + other.halfWidth
        && Math.abs(rect.y - other.y) + 1e-9 < rect.halfDepth + other.halfDepth) return "furniture_overlaps";
  }
  return null;
}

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

// Each batch belongs to a single moving/visible parent. Only its geometry may be pooled.
export function addInstances(parent, geometry, material, transforms, shadows = true) {
  const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
  mesh.castShadow = mesh.receiveShadow = shadows;
  const transform = new THREE.Object3D();
  transforms.forEach(([x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0], i) => {
    transform.position.set(x, y, z);
    transform.scale.set(sx, sy, sz);
    transform.rotation.set(rx, 0, rz);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
  });
  mesh.computeBoundingSphere();
  mesh.computeBoundingBox();
  parent.add(mesh);
  return mesh;
}

export function disposeObjectTree(root, sharedMaterials, sharedGeometries = null) {
  root.traverse((obj) => {
    if (obj.isInstancedMesh) obj.dispose();
    // Clay residents create a private skeleton with a GPU bone texture per skin.
    if (obj.isSkinnedMesh) obj.skeleton?.dispose();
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
