import { WALL_T, furnitureIncludingPlacedLamp, furnitureRect, isFloorCovering } from "./shared.js";
import { residentRoute } from "../resident-routing.js";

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

// The dock's room, the dock's position and which way it faces. The dock never moves; the robot
// only ever uses the room the dock stands in.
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

// Everything the plan depends on, as one string: when it changes the plan is rebuilt.
export function robotLayoutKey(world, dockId, lamp) {
  const dock = dockGeometry(world, dockId);
  if (!dock) return "";
  const rows = furnitureIncludingPlacedLamp(world, lamp)
    .filter((item) => item.room_id === dock.room.id)
    .map((item) => [item.id, item.kind, item.x, item.y, world.rotations?.[item.id] ?? 0]);
  const sizes = world.furniture_sizes ?? {};
  return JSON.stringify([dockId, dock.room.id, dock.room.x, dock.room.y, dock.room.width, dock.room.height, rows,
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

function buildContext(world, dock, lamp) {
  const room = dock.room;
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
  const steps = ctx.route(here, there);
  // A target that the router could only get near (it is inside furniture) is not reached at all.
  if (!steps || Math.hypot(steps.at(-1).x - x, steps.at(-1).y - y) > 0.02) return false;
  for (const step of steps.slice(1)) tl.moveTo(step.x, step.y, { clean });
  tl.moveTo(x, y, { clean });
  return true;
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

// Docked: the body sits on the dock nose in (it drove in forward and backs out when it leaves).
export function dockedPose(world, dockId) {
  const dock = dockGeometry(world, dockId);
  if (!dock) return null;
  const front = dockFront(buildContext(world, dock), dock);
  return { x: dock.x, y: dock.y, yaw: wrap(front.yaw + Math.PI) };
}

// The cleaning plan. ``from`` is where the robot is when it starts: null for the dock (back out,
// turn, go); otherwise it resumes from there. The plan is a preamble (undock or resume, the edge
// pass when leaving the dock, the first rows) and then a loop of two perpendicular row patterns
// that repeats.
export function planCleaning(world, dockId, { lamp, from = null } = {}) {
  const dock = dockGeometry(world, dockId);
  if (!dock) return null;
  const ctx = buildContext(world, dock, lamp);
  const front = dockFront(ctx, dock);
  const seed = hash(dockId);
  const alongX = (seed >> 1 & 1) === 0;
  const flip = (seed >> 2 & 1) === 1;
  const tl = new Timeline(from?.x ?? dock.x, from?.y ?? dock.y, from?.yaw ?? wrap(front.yaw + Math.PI));
  if (!from) {
    // Back out of the dock (it sits there nose in), then turn in place and start.
    const t0 = tl.t;
    tl.moveTo(front.x, front.y, { reverse: true });
    const out = tl.t - t0;
    if (out < UNDOCK_SECONDS) tl.hold(UNDOCK_SECONDS - out);
    edgePass(tl, ctx, seed);
  }
  const pattern = (pass) => zigzag(tl, ctx, pass === 0 ? alongX : !alongX, pass === 0 ? flip : !flip);
  pattern(0);
  const preamble = tl.t;
  // The loop runs the other pattern and then the first again; both end at the same spot (the
  // last row's end), which is where the preamble ended, so it repeats without a jump.
  pattern(1);
  pattern(0);
  const plan = { segments: tl.segments, duration: tl.t, preamble, loopLength: Math.max(0, tl.t - preamble), dock, front };
  if (plan.loopLength < 1) plan.loopLength = 0;
  return plan;
}

// The way home: route to the front of the dock, turn to face it and drive in nose first.
export function planReturn(world, dockId, { lamp, from = null } = {}) {
  const dock = dockGeometry(world, dockId);
  if (!dock) return null;
  const ctx = buildContext(world, dock, lamp);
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
  goTo(tl, ctx, front.x, front.y, false);
  tl.moveTo(dock.x, dock.y);
  tl.hold(0.4);
  return { segments: tl.segments, duration: tl.t, preamble: tl.t, loopLength: 0, dock, front };
}

// Where on a cleaning plan (the one from the dock) the robot at ``from`` is, as seconds into the
// plan; null when it is not on a cleaning stretch of it. Used to resume a paused clean along the
// same rows instead of starting new ones.
export function planProgressNear(plan, from, tolerance = 0.03) {
  let best = null;
  let bestDistance = tolerance;
  for (const seg of plan?.segments ?? []) {
    if (seg.kind !== MOVE || !seg.clean) continue;
    const dx = seg.x1 - seg.x0, dy = seg.y1 - seg.y0;
    const length2 = dx * dx + dy * dy;
    const u = length2 > 0 ? Math.min(1, Math.max(0, ((from.x - seg.x0) * dx + (from.y - seg.y0) * dy) / length2)) : 0;
    const distance = Math.hypot(seg.x0 + dx * u - from.x, seg.y0 + dy * u - from.y);
    if (distance < bestDistance) { bestDistance = distance; best = seg.t0 + (seg.t1 - seg.t0) * u; }
  }
  return best;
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
export function restingPose(plan, out) {
  poseAt(plan, plan ? Math.min(plan.preamble ?? 0, FALLBACK_SECONDS) : 0, out);
  out.moving = false; out.cleaning = false; out.turning = false;
  return out;
}
