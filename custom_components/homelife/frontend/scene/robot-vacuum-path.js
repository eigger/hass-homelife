import { WALL_T, furnitureIncludingPlacedLamp, furnitureRect, isFloorCovering } from "./shared.js";
import { residentRoute, roomDoors } from "../resident-routing.js";

// The robot vacuum's path planner. Everything here is pure: given the layout (metres, the same
// coordinates as residentRoute) it builds a deterministic timeline of straight moves and turns in
// place, and answers "where is the robot t seconds after the state began". Nothing is allocated when
// asking, and nothing is persisted. Headings are yaw angles with forward = (sin yaw, cos yaw) in
// (x, y), the same as a Three.js group's rotation.y.
export const ROBOT_RADIUS = 0.165;
export const ROW_SPACING = 0.33;
export const ROBOT_SPEED = 0.3;
export const TURN_RATE = 3.2;
export const UNDOCK_SECONDS = 2;
export const BACK_OUT = 0.4;
const OBSTACLE_MARGIN = 0.025;
const FALLBACK_SECONDS = 25;

const MOVE = 0;
const TURN = 1;
const HOLD = 2;

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}

const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const yawOf = (dx, dy) => Math.atan2(dx, dy);

function slabHit(a, b, box) {
  let enter = 0;
  let exit = 1;
  for (const axis of ["x", "y"]) {
    const lo = box[axis] - (axis === "x" ? box.halfWidth : box.halfDepth);
    const hi = box[axis] + (axis === "x" ? box.halfWidth : box.halfDepth);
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

// The dock's room, the dock's position and which way it faces. The dock never moves.
export function dockGeometry(world, dockId) {
  const item = (world?.furniture ?? []).find((entry) => entry.id === dockId);
  const room = item && (world.spaces ?? []).find((space) => space.id === item.room_id);
  const size = item && world.furniture_sizes?.[item.kind];
  if (!room || !size) return null;
  const rect = furnitureRect(room, size, item.x, item.y, world.rotations?.[item.id]);
  const rotation = (world.rotations?.[item.id] ?? 0) * Math.PI / 180;
  // The group is rotated by -rotation about y; its local +z ("front") points to (sin, cos) of that.
  const yaw = wrap(-rotation);
  return { item, room, x: rect.x, y: rect.y, halfWidth: rect.halfWidth, halfDepth: rect.halfDepth, yaw };
}

// The room a point of the plan is in; one on a shared wall (a doorway) is in the first of them.
export function roomAt(world, point) {
  return (world?.spaces ?? []).find((room) => point.x >= room.x && point.x <= room.x + room.width
    && point.y >= room.y && point.y <= room.y + room.height) ?? null;
}

// The rooms the robot cleans, in order: from ``startId`` through the doors, each room before the
// ones behind it. ``allowed`` (room IDs) limits it to those the real robot is known to clean; the
// others are only driven through. The dock's own room always counts.
export function cleaningRooms(world, startId, dockRoomId, allowed = null) {
  const rooms = new Set((world.spaces ?? []).map(({ id }) => id));
  const doors = roomDoors(world, world.spaces ?? []).filter((door) => door.rooms?.length === 2 && door.rooms.every((id) => rooms.has(id)));
  const order = [];
  const visit = (id) => {
    order.push(id);
    const next = doors.filter((door) => door.rooms.includes(id))
      .map((door) => door.rooms[door.rooms[0] === id ? 1 : 0]).sort();
    for (const other of next) if (!order.includes(other)) visit(other);
  };
  visit(startId);
  return order.filter((id) => id === dockRoomId || !allowed || allowed.includes(id));
}

// Everything the plan depends on, as one string: when it changes the plan is rebuilt.
export function robotLayoutKey(world, dockId, lamp, allowed = null) {
  const dock = dockGeometry(world, dockId);
  if (!dock) return "";
  const rows = furnitureIncludingPlacedLamp(world, lamp)
    .map((item) => [item.id, item.kind, item.room_id, item.x, item.y, world.rotations?.[item.id] ?? 0]);
  const sizes = world.furniture_sizes ?? {};
  return JSON.stringify([dockId, allowed, world.spaces.map((room) => [room.id, room.x, room.y, room.width, room.height]),
    roomDoors(world, world.spaces).map((door) => [door.x, door.y, door.axis, door.rooms]), rows,
    rows.map(([, kind]) => sizes[kind] ?? null)]);
}

class Timeline {
  constructor(x, y, yaw) {
    this.x = x; this.y = y; this.yaw = yaw; this.t = 0;
    this.segments = [];
  }
  turnTo(yaw) {
    const delta = wrap(yaw - this.yaw);
    if (Math.abs(delta) < 0.04) return;
    const duration = Math.max(0.25, Math.abs(delta) / TURN_RATE);
    this.segments.push({ kind: TURN, t0: this.t, t1: this.t + duration, x0: this.x, y0: this.y, x1: this.x, y1: this.y, yaw0: this.yaw, yaw1: this.yaw + delta, clean: false });
    this.t += duration;
    this.yaw += delta;
  }
  hold(seconds) {
    this.segments.push({ kind: HOLD, t0: this.t, t1: this.t + seconds, x0: this.x, y0: this.y, x1: this.x, y1: this.y, yaw0: this.yaw, yaw1: this.yaw, clean: false });
    this.t += seconds;
  }
  moveTo(x, y, { reverse = false, clean = false } = {}) {
    const dx = x - this.x, dy = y - this.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-4) return;
    this.turnTo(yawOf(dx, dy) + (reverse ? Math.PI : 0));
    const duration = length / ROBOT_SPEED;
    this.segments.push({ kind: MOVE, t0: this.t, t1: this.t + duration, x0: this.x, y0: this.y, x1: x, y1: y, yaw0: this.yaw, yaw1: this.yaw, clean });
    this.t += duration;
    this.x = x; this.y = y;
  }
}

function buildContext(world, room, lamp) {
  const inset = WALL_T / 2 + ROBOT_RADIUS + 0.02;
  const bounds = { minX: room.x + inset, maxX: room.x + room.width - inset, minY: room.y + inset, maxY: room.y + room.height - inset };
  const items = furnitureIncludingPlacedLamp(world, lamp).filter((item) => item.room_id === room.id);
  const obstacles = [];
  for (const item of items) {
    const size = world.furniture_sizes?.[item.kind];
    if ((!size && item.kind !== "lamp") || isFloorCovering(item.kind)) continue;
    const rect = furnitureRect(room, size, item.x, item.y, world.rotations?.[item.id]);
    obstacles.push({
      id: item.id, x: rect.x, y: rect.y,
      halfWidth: rect.halfWidth + ROBOT_RADIUS + OBSTACLE_MARGIN,
      halfDepth: rect.halfDepth + ROBOT_RADIUS + OBSTACLE_MARGIN,
    });
  }
  obstacles.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // A small world for residentRoute: this room alone, with the furniture that blocks it.
  const mini = {
    spaces: [room], doors: [], openings: [], furniture: items, rotations: world.rotations ?? {},
    furniture_sizes: world.furniture_sizes ?? {},
  };
  const inside = (p) => p.x >= bounds.minX - 1e-6 && p.x <= bounds.maxX + 1e-6 && p.y >= bounds.minY - 1e-6 && p.y <= bounds.maxY + 1e-6;
  const pointFree = (p, ignored) => inside(p) && !obstacles.some((box) => box.id !== ignored && slabHit(p, p, box));
  const segmentFree = (a, b, ignored) => !obstacles.some((box) => box.id !== ignored && slabHit(a, b, box));
  const route = (a, b) => {
    if (segmentFree(a, b)) return [a, b];
    try { return residentRoute(mini, { x: a.x, y: a.y, roomId: room.id }, { x: b.x, y: b.y, roomId: room.id }, { radius: ROBOT_RADIUS }); }
    catch { return null; }
  };
  return { room, bounds, obstacles, inside, pointFree, segmentFree, route, mini };
}

// Where the robot waits in front of the dock. It is the dock's own front unless a wall or a piece
// of furniture is there; then the first free side.
function dockFront(ctx, dock) {
  const distance = Math.max(dock.halfWidth, dock.halfDepth) + ROBOT_RADIUS + OBSTACLE_MARGIN + 0.02;
  for (const turn of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const yaw = wrap(dock.yaw + turn);
    const point = { x: dock.x + Math.sin(yaw) * distance, y: dock.y + Math.cos(yaw) * distance };
    if (ctx.pointFree(point)) return { ...point, yaw };
  }
  return { x: dock.x, y: dock.y, yaw: dock.yaw };
}

// Move to a point by the straight line or around furniture; false when it cannot be reached.
function goTo(tl, ctx, x, y, clean) {
  const here = { x: tl.x, y: tl.y };
  const there = { x, y };
  // In a doorway a straight line would cut through the wall (enterRoom gets it out).
  if (!ctx.inside(here)) return false;
  const steps = ctx.route(here, there);
  // A target that the router could only get near (it is inside furniture) is not reached at all.
  if (!steps || Math.hypot(steps.at(-1).x - x, steps.at(-1).y - y) > 0.02) return false;
  for (const step of steps.slice(1)) tl.moveTo(step.x, step.y, { clean });
  tl.moveTo(x, y, { clean });
  return true;
}

// Shortest way from corner to corner of the furniture and through the doors, for gaps that are
// too narrow for the router's floor grid but not for the robot. Null when there is none.
function cornerRoute(world, lamp, here, goal) {
  const contexts = new Map(world.spaces.map((room) => [room.id, buildContext(world, room, lamp)]));
  const nodes = new Map([...contexts].map(([id, ctx]) => [id, ctx.obstacles.flatMap((box) => [-1, 1].flatMap((sx) => [-1, 1].map((sy) => (
    { x: box.x + sx * (box.halfWidth + 0.006), y: box.y + sy * (box.halfDepth + 0.006), roomId: id })))).filter((p) => ctx.pointFree(p))]));
  const start = { ...here, roomId: null, links: [] };
  for (const door of roomDoors(world, world.spaces)) {
    const sides = (door.rooms ?? []).map((id) => contexts.get(id)).filter(Boolean).map((ctx) => ({
      x: Math.min(ctx.bounds.maxX, Math.max(ctx.bounds.minX, door.x)), y: Math.min(ctx.bounds.maxY, Math.max(ctx.bounds.minY, door.y)),
      roomId: ctx.room.id, links: [],
    }));
    const [a, b] = sides;
    // Straight across, or furniture or a corner is in the way.
    if (sides.length !== 2 || (a.x !== b.x && a.y !== b.y) || !sides.every((p) => contexts.get(p.roomId).pointFree(p))) continue;
    a.links.push(b); b.links.push(a);
    for (const side of sides) nodes.get(side.roomId).push(side);
    const between = Math.hypot(here.x - a.x, here.y - a.y) + Math.hypot(here.x - b.x, here.y - b.y) - Math.hypot(a.x - b.x, a.y - b.y);
    if (between < 1e-6) start.links.push(a, b);
  }
  if (!contexts.get(goal.roomId)?.pointFree(goal)) return null;
  nodes.get(goal.roomId).push(goal);
  for (const [id, ctx] of contexts) if (ctx.pointFree(here)) start.roomId = id;
  const cost = new Map([[start, 0]]), previous = new Map(), closed = new Set();
  while (true) {
    let node = null;
    for (const [candidate, value] of cost) if (!closed.has(candidate) && (!node || value < cost.get(node))) node = candidate;
    if (!node) return null;
    if (node === goal) break;
    closed.add(node);
    const ctx = contexts.get(node.roomId);
    const next = [...(node.links ?? []), ...(ctx ? nodes.get(node.roomId).filter((p) => !closed.has(p) && ctx.segmentFree(node, p)) : [])];
    for (const other of next) {
      const value = cost.get(node) + Math.hypot(other.x - node.x, other.y - node.y);
      if (value < (cost.get(other) ?? Infinity)) { cost.set(other, value); previous.set(other, node); }
    }
  }
  const steps = [];
  for (let node = goal; node; node = previous.get(node)) steps.unshift(node);
  return steps;
}

// The way to ``goal`` through the house, ending on it, or null. In a doorway the robot is in both
// rooms at once and only one of them may lead on.
function houseRoute(tl, world, lamp, goal) {
  const here = { x: tl.x, y: tl.y };
  for (const from of world.spaces.filter((space) => roomAt({ spaces: [space] }, here))) {
    try {
      const steps = residentRoute(world, { ...here, roomId: from.id }, goal, { radius: ROBOT_RADIUS, lamp });
      if (steps && Math.hypot(steps.at(-1).x - goal.x, steps.at(-1).y - goal.y) < 0.02) return steps;
    } catch { /* no way from this side */ }
  }
  return cornerRoute(world, lamp, here, goal);
}

// Drive through the doors until the robot is inside the room of ``ctx``; false when there is no way.
function enterRoom(tl, ctx, world, lamp) {
  if (ctx.inside(tl)) return true;
  const { room, bounds } = ctx;
  // Aim just inside each of its doors first: the middle may be furnished or cut off from them.
  const goals = roomDoors(world, world.spaces).filter((door) => door.rooms?.includes(room.id))
    .concat({ x: room.x + room.width / 2, y: room.y + room.height / 2 })
    .map(({ x, y }) => ({
      x: Math.min(bounds.maxX, Math.max(bounds.minX, x)), y: Math.min(bounds.maxY, Math.max(bounds.minY, y)), roomId: room.id,
    }));
  for (const goal of goals) {
    const steps = houseRoute(tl, world, lamp, goal);
    const end = steps?.findIndex((step) => step.roomId === room.id && ctx.inside(step)) ?? -1;
    if (end < 0) continue;
    for (const step of steps.slice(0, end + 1)) tl.moveTo(step.x, step.y);
    return true;
  }
  return false;
}

// A robot that stopped where it could not start from drives straight clear first: out of the dock
// to its front, or out from under furniture that was put on it. False when there is nowhere to go.
function driveClear(tl, world, dock, front, lamp) {
  const ctx = buildContext(world, roomAt(world, tl), lamp);
  const box = ctx.obstacles.find((entry) => slabHit(tl, tl, entry));
  if (!box) return true;
  const pad = 0.006;
  const exits = box.id === dock.item.id ? [front] : [
    { x: box.x - box.halfWidth - pad, y: tl.y }, { x: box.x + box.halfWidth + pad, y: tl.y },
    { x: tl.x, y: box.y - box.halfDepth - pad }, { x: tl.x, y: box.y + box.halfDepth + pad },
  ];
  const near = (p) => Math.hypot(p.x - tl.x, p.y - tl.y);
  const exit = exits.filter((p) => ctx.pointFree(p)).sort((a, b) => near(a) - near(b))[0];
  if (exit) tl.moveTo(exit.x, exit.y);
  return Boolean(exit);
}

function edgePass(tl, ctx, seed) {
  const { minX, maxX, minY, maxY } = ctx.bounds;
  const corners = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
  // Start at the corner nearest the robot and go round once.
  let first = 0;
  for (let i = 1; i < 4; i++) {
    if (Math.hypot(corners[i].x - tl.x, corners[i].y - tl.y) < Math.hypot(corners[first].x - tl.x, corners[first].y - tl.y) - 1e-6) first = i;
  }
  const order = [0, 1, 2, 3, 0].map((i) => corners[(first + i) % 4]);
  if (seed & 1) order.reverse();
  for (const corner of order) goTo(tl, ctx, corner.x, corner.y, true);
  // Then once round every piece of furniture, the nearest first.
  const pending = ctx.obstacles.filter((box) => box.halfWidth > 0);
  while (pending.length) {
    let best = 0;
    for (let i = 1; i < pending.length; i++) {
      if (Math.hypot(pending[i].x - tl.x, pending[i].y - tl.y) < Math.hypot(pending[best].x - tl.x, pending[best].y - tl.y) - 1e-6) best = i;
    }
    const box = pending.splice(best, 1)[0];
    const pad = 0.006;
    const ring = [
      { x: box.x - box.halfWidth - pad, y: box.y - box.halfDepth - pad }, { x: box.x + box.halfWidth + pad, y: box.y - box.halfDepth - pad },
      { x: box.x + box.halfWidth + pad, y: box.y + box.halfDepth + pad }, { x: box.x - box.halfWidth - pad, y: box.y + box.halfDepth + pad },
    ].filter((p) => ctx.pointFree(p, box.id));
    if (ring.length < 2) continue;
    ring.push(ring[0]);
    for (const p of ring) goTo(tl, ctx, p.x, p.y, true);
  }
}

// Lawnmower rows over the free floor. ``alongX`` rows run in x and step in y.
function zigzag(tl, ctx, alongX, flip) {
  const { minX, maxX, minY, maxY } = ctx.bounds;
  const lo = alongX ? minX : minY, hi = alongX ? maxX : maxY;
  const cLo = alongX ? minY : minX, cHi = alongX ? maxY : maxX;
  const span = cHi - cLo;
  const count = span <= 0 ? 1 : Math.ceil(span / ROW_SPACING - 1e-6) + 1;
  for (let i = 0; i < count; i++) {
    const c = count === 1 ? (cLo + cHi) / 2 : cLo + (span * (flip ? count - 1 - i : i)) / (count - 1);
    // Free intervals of this row.
    const cuts = [];
    for (const box of ctx.obstacles) {
      const centre = alongX ? box.y : box.x, half = alongX ? box.halfDepth : box.halfWidth;
      if (c <= centre - half || c >= centre + half) continue;
      const along = alongX ? box.x : box.y, extent = alongX ? box.halfWidth : box.halfDepth;
      cuts.push([along - extent, along + extent]);
    }
    cuts.sort((a, b) => a[0] - b[0]);
    const free = [];
    let cursor = lo;
    for (const [a, b] of cuts) {
      if (a > cursor) free.push([cursor, Math.min(a, hi)]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < hi) free.push([cursor, hi]);
    const forward = i % 2 === 0;
    const intervals = free.filter(([a, b]) => b - a >= 0.04);
    if (!forward) intervals.reverse();
    for (const [a, b] of intervals) {
      const from = forward ? a : b, to = forward ? b : a;
      const start = alongX ? { x: from, y: c } : { x: c, y: from };
      const end = alongX ? { x: to, y: c } : { x: c, y: to };
      if (!goTo(tl, ctx, start.x, start.y, true)) continue;
      tl.moveTo(end.x, end.y, { clean: true });
    }
  }
}

function finish(tl) {
  return { segments: tl.segments, duration: tl.t, end: { x: tl.x, y: tl.y, yaw: tl.yaw } };
}

// Docked: the body sits on the dock facing out, as if it had reversed in.
export function dockedPose(world, dockId) {
  const dock = dockGeometry(world, dockId);
  if (!dock) return null;
  const front = dockFront(buildContext(world, dock.room), dock);
  return { x: dock.x, y: dock.y, yaw: front.yaw };
}

// The cleaning plan. ``from`` is where the robot is when it starts: null for the dock (back out,
// turn, go); otherwise it resumes from there. The plan is a preamble (undock or resume, the edge
// pass when leaving the dock, the first rows), the same in every other room it can reach through
// the doors, and then a loop of two perpendicular row patterns over all of them that repeats.
// ``allowed`` limits the rooms (cleaningRooms).
export function planCleaning(world, dockId, { lamp, from = null, allowed = null } = {}) {
  const dock = dockGeometry(world, dockId);
  if (!dock) return null;
  const front = dockFront(buildContext(world, dock.room, lamp), dock);
  const seed = hash(dockId);
  const alongX = (seed >> 1 & 1) === 0;
  const flip = (seed >> 2 & 1) === 1;
  const tl = new Timeline(from?.x ?? dock.x, from?.y ?? dock.y, from?.yaw ?? front.yaw);
  // Its room is gone, or it cannot get out of where it is: start over from the dock.
  const fromDock = () => planCleaning(world, dockId, { lamp, allowed });
  if (from && (!roomAt(world, from) || !driveClear(tl, world, dock, front, lamp))) return fromDock();
  const startRoom = from ? roomAt(world, tl) : dock.room;
  const contexts = cleaningRooms(world, startRoom.id, dock.room.id, allowed)
    .map((id) => buildContext(world, world.spaces.find((space) => space.id === id), lamp));
  if (!from) {
    // Pull out of the dock (it sits there facing out, as if it had reversed in), then turn in
    // place and start.
    const t0 = tl.t;
    tl.moveTo(front.x, front.y);
    const out = tl.t - t0;
    if (out < UNDOCK_SECONDS) tl.hold(UNDOCK_SECONDS - out);
  }
  const pattern = (ctx, pass) => zigzag(tl, ctx, pass === 0 ? alongX : !alongX, pass === 0 ? flip : !flip);
  const reached = [];
  for (const ctx of contexts) {
    // The room the robot starts in is always cleaned; one it cannot get into is left out.
    const starting = ctx.room.id === startRoom.id;
    if ((!starting || from) && !enterRoom(tl, ctx, world, lamp) && !starting) continue;
    if (!from || !starting) edgePass(tl, ctx, seed);
    pattern(ctx, 0);
    reached.push(ctx);
  }
  // The loop runs the other pattern in every room and then the first again. It normally ends where
  // the preamble ended (the last row's end in the last room), so it repeats without a jump. In a
  // room that furniture cuts in two the first round can end in the other part; the next round then
  // starts there, so it becomes part of the preamble.
  let preamble = tl.t;
  let closed = false;
  for (let round = 0; round < 3 && !closed; round++) {
    preamble = tl.t;
    const start = { x: tl.x, y: tl.y };
    for (const pass of [1, 0]) {
      for (const ctx of reached) if (reached.length === 1 || enterRoom(tl, ctx, world, lamp)) pattern(ctx, pass);
    }
    closed = Math.hypot(tl.x - start.x, tl.y - start.y) < 1e-3;
  }
  const plan = { segments: tl.segments, duration: tl.t, preamble, loopLength: closed ? tl.t - preamble : 0, dock, front };
  if (plan.loopLength < 1) plan.loopLength = 0;
  if (from && closed && !plan.loopLength) return fromDock();
  return plan;
}

// The way home: route to the front of the dock, turn so the tail points at it and reverse in. Null
// when there is no way.
export function planReturn(world, dockId, { lamp, from = null } = {}) {
  const dock = dockGeometry(world, dockId);
  if (!dock) return null;
  const ctx = buildContext(world, dock.room, lamp);
  const front = dockFront(ctx, dock);
  let start = from;
  if (!start) {
    // Deterministic: the free corner farthest from the dock.
    const { minX, maxX, minY, maxY } = ctx.bounds;
    const corners = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }]
      .filter((p) => ctx.pointFree(p));
    const far = corners.reduce((best, p) => (!best || Math.hypot(p.x - dock.x, p.y - dock.y) > Math.hypot(best.x - dock.x, best.y - dock.y) + 1e-6 ? p : best), null);
    start = far ? { ...far, yaw: front.yaw } : { x: front.x, y: front.y, yaw: front.yaw };
  }
  const tl = new Timeline(start.x, start.y, start.yaw ?? front.yaw);
  // No way home (its room or a door is gone): no plan, and the robot is shown on the dock.
  if (from && (!roomAt(world, from) || !driveClear(tl, world, dock, front, lamp))) return null;
  if (!goTo(tl, ctx, front.x, front.y, false) && from) {
    const steps = houseRoute(tl, world, lamp, { x: front.x, y: front.y, roomId: dock.room.id });
    if (!steps) return null;
    for (const step of steps) tl.moveTo(step.x, step.y);
    tl.moveTo(front.x, front.y);
  }
  tl.turnTo(front.yaw);
  tl.moveTo(dock.x, dock.y, { reverse: true });
  tl.hold(0.4);
  return { segments: tl.segments, duration: tl.t, preamble: tl.t, loopLength: 0, dock, front };
}

function findSegment(segments, t) {
  let lo = 0, hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].t0 <= t) lo = mid; else hi = mid - 1;
  }
  return segments[lo];
}

// The robot's pose ``seconds`` after the plan began, written into ``out`` (no allocation).
// ``moving`` is true while it drives or turns, ``cleaning`` while it drives over floor it cleans,
// ``turning`` during a turn in place, ``finished`` once a one-off plan (the way home) is over.
export function poseAt(plan, seconds, out) {
  out.moving = false; out.cleaning = false; out.turning = false; out.finished = false;
  const segments = plan?.segments;
  if (!segments?.length) { out.finished = true; return out; }
  let t = Math.max(0, seconds);
  if (t >= plan.duration) {
    if (plan.loopLength > 0) t = plan.preamble + ((t - plan.preamble) % plan.loopLength);
    else {
      const last = segments[segments.length - 1];
      out.x = last.x1; out.y = last.y1; out.yaw = last.yaw1; out.finished = true;
      return out;
    }
  }
  const seg = findSegment(segments, t);
  const u = seg.t1 > seg.t0 ? Math.min(1, Math.max(0, (t - seg.t0) / (seg.t1 - seg.t0))) : 1;
  out.x = seg.x0 + (seg.x1 - seg.x0) * u;
  out.y = seg.y0 + (seg.y1 - seg.y0) * u;
  out.yaw = seg.yaw0 + (seg.yaw1 - seg.yaw0) * u;
  out.moving = seg.kind !== HOLD;
  out.turning = seg.kind === TURN;
  out.cleaning = seg.kind === MOVE && seg.clean;
  return out;
}

// A fixed free spot for reduced motion and for a robot found stopped: the start of the loop.
export const restingSeconds = (plan) => (plan ? Math.min(plan.preamble ?? 0, FALLBACK_SECONDS) : 0);
export function restingPose(plan, out) {
  poseAt(plan, restingSeconds(plan), out);
  out.moving = false; out.cleaning = false; out.turning = false;
  return out;
}
