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
