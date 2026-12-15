import assert from "node:assert/strict";
import { test } from "node:test";
import { residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";
const rooms = [{ id: "a", x: 0, y: 0, width: 3, height: 3 }, { id: "b", x: 3, y: 0, width: 3, height: 3 }];
const base = { spaces: rooms, doors: [{ x: 3, y: 1.5, rooms: ["a", "b"] }], furniture: [], furniture_sizes: {}, rotations: {} };
const start = { roomId: "a", x: 0.5, y: 0.5 };
const goal = { roomId: "b", x: 5.5, y: 2.5 };
test("routes across connected rooms through the doorway", () => {
  const route = residentRoute(base, start, goal);
  assert.ok(route);
  assert.ok(route.some((p) => p.x === 3 && p.y === 1.5));
  assert.equal(route.at(-1).roomId, "b");
  assert.equal(residentRoute({ ...base, doors: [] }, start, goal), null);
});
test("routes around furniture and reports a blocked doorway", () => {
  const barrier = { id: "table", kind: "table", room_id: "a", x: 50, y: 50 };
  const world = { ...base, furniture: [barrier], furniture_sizes: { table: [30, 70] } };
  const route = residentRoute(world, start, goal);
  assert.ok(route);
  assert.ok(route.every((p) => p.roomId !== "a" || Math.abs(p.x - 1.5) >= 0.53 || Math.abs(p.y - 1.5) >= 1.13));
  const blocked = { ...base, furniture: [{ id: "block", kind: "block", room_id: "a", x: 92, y: 50 }], furniture_sizes: { block: [20, 100] } };
  assert.equal(residentRoute(blocked, start, goal), null);
});
test("uses placed interior doors and rejects unknown rooms", () => {
  const world = { ...base, doors: [], openings: [{ kind: "door", room_id: "a", side: "east", offset: 1 }] };
  assert.ok(residentRoute(world, start, goal));
  assert.equal(residentRoute(world, start, { ...goal, roomId: "missing" }), null);
});

test("rotated furniture collision box in a non-square room swaps rendered world dimensions", () => {
  // Room is 4x2; furniture [50, 20] -> unrotated 2.0m wide x 0.4m deep.
  // Rotated 90 deg -> 0.4m wide x 2.0m deep (blocks full height y=0..2 around x=2.0).
  const rectRooms = [{ id: "r1", x: 0, y: 0, width: 4, height: 2 }];
  const world = {
    spaces: rectRooms,
    doors: [],
    furniture: [{ id: "bar", kind: "counter", room_id: "r1", x: 50, y: 50 }],
    furniture_sizes: { counter: [50, 20] },
    rotations: { bar: 90 },
  };
  assert.equal(residentRoute(world, { roomId: "r1", x: 0.4, y: 1.0 }, { roomId: "r1", x: 3.6, y: 1.0 }), null);
});
