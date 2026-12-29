// The server and the screen read the same doorways from the same home.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { placeRug } from "../../custom_components/homelife/frontend/climate-model.js";
import { connections, ownDoors } from "../../custom_components/homelife/frontend/scene/shared.js";

const { world, expected } = JSON.parse(readFileSync(new URL("../connection_cases.json", import.meta.url), "utf8"));

test("connections match the shared cases", () => {
  for (const [roomId, links] of Object.entries(expected)) {
    assert.deepEqual(connections(world, roomId).map(({ x, y, axis, rooms, via, to }) => (
      { x, y, axis, rooms: [...rooms].sort(), via, to })), links, roomId);
  }
});

test("a room's own doors are the plan's, without the yard door or door openings", () => {
  assert.deepEqual(ownDoors(world, "home"), [world.doors[0]]);
  assert.deepEqual(ownDoors(world, "yard"), [world.doors[1]]);
  assert.deepEqual(ownDoors(world, "south"), []);
});

test("a rug keeps clear of a door stored on the other side of its wall", () => {
  const spaces = [
    { id: "a", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 },
    { id: "b", kind: "bedroom", x: 0, y: 3, width: 3, height: 3 },
  ];
  const rug = (opening) => placeRug({
    apartment: { spaces, doors: [], openings: [opening], furniture: [], furniture_sizes: {} },
  }, spaces[0]);
  const near = rug({ id: "o", room_id: "a", side: "south", offset: 1, kind: "door" });
  const far = rug({ id: "o", room_id: "b", side: "north", offset: 1, kind: "door" });
  assert.deepEqual(far, near);
  assert.notDeepEqual(far, placeRug({ apartment: { spaces, doors: [], openings: [], furniture: [], furniture_sizes: {} } }, spaces[0]));
});
