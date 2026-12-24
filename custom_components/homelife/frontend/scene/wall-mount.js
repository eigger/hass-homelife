import { WALL_T, FURNITURE_WALL_CLEARANCE, furnitureFootprint, furniturePlacementError, isYard, wallCellOf } from "./shared.js";

const MOUNTED = new Set(["wall_air_conditioner", "thermostat", "thermometer", "doorbell", "wall_calendar", "memo_board", "energy_meter", "smart_panel"]);
export const isWallMounted = kind => MOUNTED.has(kind);

export function edgesFor(spaces) {
  const edges = new Map();
  // The yard has no walls of its own, so a wall it touches is an outer wall of the house.
  // It still counts below, to keep that wall low enough to see over.
  for (const room of spaces) {
    if (isYard(room)) continue;
    const { x, y, width, height } = room;
    for (const [axis, fixed, start, length, rear] of [
      ["horizontal", y, x, width, true],
      ["horizontal", y + height, x, width, false],
      ["vertical", x, y, height, true],
      ["vertical", x + width, y, height, false],
    ]) {
      for (let index = 0; index < length; index++) {
        const along = start + index;
        const key = `${axis},${fixed},${along}`;
        const existing = edges.get(key);
        if (existing) existing.shared = true;
        else edges.set(key, { axis, fixed, along, rear, index, room, shared: false });
      }
    }
  }
  for (const edge of edges.values()) {
    if (edge.shared) continue;
    if (edge.axis === "horizontal" && edge.rear) {
      edge.occluded = spaces.some((s) => s.y < edge.fixed && s.x + s.width > edge.along - 0.5 && s.x < edge.along + 1.5);
    } else if (edge.axis === "vertical") {
      edge.occluded = spaces.some((s) =>
        edge.rear
          ? s.x < edge.fixed && s.y + s.height > edge.along - 0.5 && s.y < edge.along + 1.5
          : s.x >= edge.fixed && s.y + s.height > edge.along - 0.5 && s.y < edge.along + 1.5
      );
    }
  }
  return [...edges.values()];
}

// A shared edge can be used from either room. Exclude the diorama's low front
// curb and shortened walls, and leave the whole opening cell clear of fixtures.
function clearRuns(world, space, edges) {
  const blocked = new Set();
  for (const op of world.openings ?? []) {
    const room = world.spaces.find(s => s.id === op.room_id);
    if (!room) continue;
    const { axis, fixed, along } = wallCellOf(room, op.side, op.offset);
    blocked.add(`${axis},${fixed},${along}`);
  }
  const full = new Set();
  for (const { axis, fixed, along, occluded, shared, rear } of edges) {
    const key = `${axis},${fixed},${along}`;
    if (occluded || (!shared && axis === "horizontal" && !rear) || blocked.has(key)) continue;
    const horizontal = axis === "horizontal";
    if ((world.doors ?? []).some(door => door.axis === axis &&
      Math.abs((horizontal ? door.y : door.x) - fixed) < 0.05 &&
      Math.abs((horizontal ? door.x : door.y) - along - 0.5) < 0.84)) continue;
    full.add(key);
  }
  const runs = [];
  for (const [rotation, side] of ["north", "east", "south", "west"].entries()) {
    const length = rotation % 2 ? space.height : space.width;
    let run;
    for (let i = 0; i < length; i++) {
      const { axis, fixed, along } = wallCellOf(space, side, i);
      if (!full.has(`${axis},${fixed},${along}`)) { run = null; continue; }
      if (!run) {
        run = { rotation: rotation * 90, start: i, end: i + 1 };
        runs.push(run);
      } else run.end++;
    }
  }
  return runs;
}

// Retain integer room percentages and the same collision rectangle used by the
// server. Snap along continuous wall runs, including across cell boundaries.
export function wallPlacement(world, draft, lamp, cycle = false, edges = edgesFor(world.spaces)) {
  const room = world.spaces.find(s => s.id === draft.roomId);
  const size = world.furniture_sizes?.[draft.kind];
  if (!room || !size) return null;
  const [width, depth] = furnitureFootprint(size, room);
  const candidates = [];
  for (const { rotation, start, end } of clearRuns(world, room, edges)) {
    const vertical = rotation % 180 === 90;
    const length = vertical ? room.height : room.width;
    const cross = vertical ? room.width : room.height;
    const inset = Math.ceil((depth / 2 + FURNITURE_WALL_CLEARANCE) * 100 / cross - 1e-9);
    const fixed = rotation === 0 || rotation === 270 ? inset : 100 - inset;
    const margin = width / 2 + 0.01; // Room bounds independently enforce corner clearance.
    const low = Math.ceil((start + margin) * 100 / length - 1e-9);
    const high = Math.floor((end - margin) * 100 / length + 1e-9);
    for (let along = low; along <= high; along++) {
      const x = vertical ? fixed : along;
      const y = vertical ? along : fixed;
      const distance = ((x - draft.x) * room.width) ** 2 + ((y - draft.y) * room.height) ** 2;
      const turn = (rotation - (draft.rotation ?? 0) + 360) % 360;
      // At a corner a square fixture can legally face either way.
      const order = cycle ? turn || 360 : distance === 0 && turn === 0 ? -1 : 0;
      candidates.push({ x, y, rotation, distance, order });
    }
  }
  candidates.sort((a, b) => a.order - b.order || a.distance - b.distance);
  for (const { x, y, rotation } of candidates) {
    if (!furniturePlacementError(world, { ...draft, x, y, rotation }, lamp)) return { x, y, rotation };
  }
  return null;
}

// Close the floor clearance and percentage rounding gap in the rendered pose.
// The rear of each model meets the interior face of the wall.
export function wallPosition(space, pose, depth, cx, cz) {
  const inset = WALL_T / 2 + depth / 2;
  let x = space.width * pose.x / 100;
  let z = space.height * pose.y / 100;
  if (pose.rotation === 0) z = inset;
  if (pose.rotation === 90) x = space.width - inset;
  if (pose.rotation === 180) z = space.height - inset;
  if (pose.rotation === 270) x = inset;
  return { x: space.x + x - cx, z: space.y + z - cz };
}
