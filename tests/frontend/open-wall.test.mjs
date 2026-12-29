// Who walks through a wall taken away between two rooms (SPACE-05b): one cell, some and all of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { residentRadius, residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";
import { floorSpot } from "../../custom_components/homelife/frontend/resident-floor-spot.js";
import { ROBOT_RADIUS, cleaningRooms, planCleaning, poseAt } from "../../custom_components/homelife/frontend/scene/robot-vacuum-path.js";
import { connections, furnitureRect, joinedRooms, sharedWalls } from "../../custom_components/homelife/frontend/scene/shared.js";
import { edgesFor, wallPlacement } from "../../custom_components/homelife/frontend/scene/wall-mount.js";

const SIZES = { block: [25, 25], robot_vacuum: [14, 14], thermostat: [12, 4] };
const CASES = { "one cell": [2], "some cells": [1, 2, 3], "every cell": [0, 1, 2, 3, 4] };
const BODIES = { person: residentRadius("person_casual"), pet: residentRadius("cat"), robot: ROBOT_RADIUS };

// Two 5×5 rooms side by side; the wall between them stands at x = 5.
function home(offsets, { furniture = [], stored = "a" } = {}) {
  return {
    spaces: [{ id: "a", kind: "bedroom", x: 0, y: 0, width: 5, height: 5 }, { id: "b", kind: "bedroom", x: 5, y: 0, width: 5, height: 5 }],
    doors: [], furniture, furniture_sizes: SIZES, rotations: {}, bindings: {},
    openings: offsets.map((offset) => ({ id: `o${offset}`, room_id: stored, side: stored === "a" ? "east" : "west", offset, kind: "open" })),
  };
}
const block = (id, room_id, x, y) => ({ id, room_id, kind: "block", x, y });

function assertClear(world, steps, radius, label) {
  let from = null;
  for (const to of steps) {
    if (from) {
      for (let t = 0; t <= 1; t += 0.02) {
        const x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t;
        for (const item of world.furniture) {
          const rect = furnitureRect(world.spaces.find(({ id }) => id === item.room_id), SIZES[item.kind], item.x, item.y, 0);
          assert.ok(Math.abs(x - rect.x) >= rect.halfWidth + radius - 0.02 || Math.abs(y - rect.y) >= rect.halfDepth + radius - 0.02, `${label}: through ${item.id}`);
        }
      }
    }
    from = to;
  }
}

// Where the walk goes over the wall line.
function crossing(steps) {
  for (let i = 1; i < steps.length; i++) {
    const a = steps[i - 1], b = steps[i];
    if ((a.x - 5) * (b.x - 5) < 0) return a.y + (b.y - a.y) * (5 - a.x) / (b.x - a.x);
    if (b.x === 5) return b.y;
  }
  return null;
}

test("everyone crosses one, some and all open cells both ways, inside what is open", () => {
  for (const [name, offsets] of Object.entries(CASES)) {
    for (const [body, radius] of Object.entries(BODIES)) {
      for (const stored of ["a", "b"]) {
        const world = home(offsets, { stored, furniture: [block("left", "a", 40, 10), block("right", "b", 60, 90)] });
        const left = { x: 1.5, y: 2.5, roomId: "a" }, right = { x: 8.5, y: 2.5, roomId: "b" };
        for (const [from, to] of [[left, right], [right, left]]) {
          const label = `${name}, ${body}, stored in ${stored}, from ${from.roomId}`;
          const steps = residentRoute(world, from, to, { radius });
          assert.ok(steps, label);
          assertClear(world, [from, ...steps], radius, label);
          const at = crossing([from, ...steps]);
          assert.ok(at >= offsets[0] + radius && at <= offsets.at(-1) + 1 - radius, `${label}: crossed at ${at}`);
        }
      }
    }
  }
});

test("a wide way is taken near the goal, and past furniture standing in its middle", () => {
  const world = home(CASES["every cell"]);
  const from = { x: 3.5, y: 4.4, roomId: "a" }, to = { x: 6.5, y: 4.4, roomId: "b" };
  assert.ok(crossing([from, ...residentRoute(world, from, to)]) > 3.9);
  // Right against the middle of the opening.
  const blocked = home(CASES["every cell"], { furniture: [block("middle", "a", 90, 50)] });
  const start = { x: 1.5, y: 2.5, roomId: "a" }, goal = { x: 8.5, y: 2.5, roomId: "b" };
  const steps = residentRoute(blocked, start, goal);
  assert.ok(steps);
  assertClear(blocked, [start, ...steps], residentRadius(), "past the middle");
  assert.ok(Math.abs(crossing([start, ...steps]) - 2.5) > 0.4);
  // With only that cell open, the same piece shuts the way.
  assert.equal(residentRoute(home([2], { furniture: blocked.furniture }), start, goal), null);
  assert.equal(residentRoute(home([]), start, goal), null);
});

test("a clear lane across the line between two cells is walked", () => {
  // Every cell's middle is shut; only where the second and third cell meet is there room.
  const world = home(CASES["every cell"], { furniture: [20, 60, 90].map((y) => block(`at${y}`, "a", 90, y)) });
  const from = { x: 1.5, y: 2, roomId: "a" }, to = { x: 8.5, y: 2, roomId: "b" };
  const steps = residentRoute(world, from, to);
  assert.ok(steps);
  assertClear(world, [from, ...steps], residentRadius(), "the lane");
  assert.ok(Math.abs(crossing([from, ...steps]) - 2) < 0.2, `crossed at ${crossing([from, ...steps])}`);
});

test("cells apart from each other are two ways, not one", () => {
  const world = home([0, 4]);
  const from = { x: 3.5, y: 2.5, roomId: "a" }, to = { x: 6.5, y: 2.5, roomId: "b" };
  const at = crossing([from, ...residentRoute(world, from, to)]);
  assert.ok(at < 1 || at > 4, `crossed at ${at}`);
});

test("nobody settles in an open cell, seen from either room", () => {
  for (const [name, offsets] of Object.entries(CASES)) {
    const world = home(offsets);
    for (const space of world.spaces) {
      const spot = floorSpot(world, space, {
        shape: "sit", kind: "person_casual", preferred: { x: 5, y: offsets[0] + 0.5 }, yaws: () => [0],
      });
      assert.ok(spot, name);
      for (const door of connections(world, space.id)) assert.ok(Math.hypot(spot.x - door.x, spot.y - door.y) > 0.4, `${name}: ${space.id}`);
    }
  }
});

test("the robot cleans the room behind an open wall without driving through furniture", () => {
  for (const [name, offsets] of Object.entries(CASES)) {
    const world = home(offsets, { furniture: [{ id: "dock", room_id: "a", kind: "robot_vacuum", x: 20, y: 12 }, block("table", "b", 60, 40)] });
    assert.deepEqual(cleaningRooms(world, "a", "a"), ["a", "b"], name);
    const plan = planCleaning(world, "dock");
    const table = furnitureRect(world.spaces[1], SIZES.block, 60, 40, 0);
    const pose = {};
    let there = false;
    for (let t = 0; t < plan.duration; t += 0.25) {
      poseAt(plan, t, pose);
      there ||= pose.x > 6;
      // Over the wall only where it is open.
      if (Math.abs(pose.x - 5) < 0.05) assert.ok(pose.y > offsets[0] && pose.y < offsets.at(-1) + 1, `${name}: y ${pose.y}`);
      assert.ok(Math.abs(pose.x - table.x) >= table.halfWidth + ROBOT_RADIUS - 0.02 || Math.abs(pose.y - table.y) >= table.halfDepth + ROBOT_RADIUS - 0.02, name);
    }
    assert.ok(there, `${name}: never got there`);
  }
});

test("an open cell takes no wall fixture and the rest of the wall still does", () => {
  const draft = { kind: "thermostat", roomId: "a", x: 97, y: 50, rotation: 90 };
  const closed = wallPlacement(home([]), draft);
  assert.equal(closed.rotation, 90);
  assert.ok(Math.abs(closed.y - 50) < 2);
  const some = home([1, 2, 3]);
  const moved = wallPlacement(some, draft);
  assert.ok(moved.rotation !== 90 || moved.y < 20 || moved.y > 80, JSON.stringify(moved));
  assert.ok(wallPlacement(home(CASES["every cell"]), draft).rotation !== 90);
  // The wall is still an edge to the drawing, which leaves it out itself.
  assert.ok(edgesFor(some.spaces).some((edge) => edge.shared));
});

test("the shared walls of a room say which of their cells are open, from both sides", () => {
  const world = home([1, 2]);
  for (const [id, side, neighbor] of [["a", "east", "b"], ["b", "west", "a"]]) {
    const [wall, ...more] = sharedWalls(world, id);
    assert.deepEqual([wall.side, wall.neighbor, more.length], [side, neighbor, 0]);
    assert.deepEqual(wall.cells.map((cell) => cell.open), [false, true, true, false, false]);
    assert.deepEqual([...joinedRooms(world, id)], [neighbor]);
  }
  assert.equal(joinedRooms(home([]), "a").size, 0);
});
