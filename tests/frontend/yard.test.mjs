// The yard: the shared rules the editor and the scene read it by.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cellTakes, furniturePlacementError, indoorWorld, ownDoors } from "../../custom_components/homelife/frontend/scene/shared.js";
import { edgesFor, wallPlacement } from "../../custom_components/homelife/frontend/scene/wall-mount.js";
import { residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

const room = { id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 };
const yard = { id: "out", kind: "yard", x: 0, y: 3, width: 3, height: 3 };
const world = {
  spaces: [room, yard],
  doors: [{ rooms: ["home", "out"], x: 1.5, y: 3, axis: "horizontal" }],
  furniture: [{ id: "bench", room_id: "out", kind: "chair", x: 50, y: 50 }],
  furniture_sizes: { chair: [20, 20], sofa: [42, 24] },
  yard_furniture: ["chair"],
  openings: [],
};

test("the door to the yard does not hold a room, and the yard is left out indoors", () => {
  assert.deepEqual(ownDoors(world, "home"), []);
  assert.equal(ownDoors(world, "out").length, 1);
  const indoors = indoorWorld(world);
  assert.deepEqual(indoors.spaces, [room]);
  assert.deepEqual(indoors.doors, []);
  assert.deepEqual(indoors.furniture, []);
  const without = { spaces: [room] };
  assert.equal(indoorWorld(without), without);
});

test("a window may face the yard, and only a door joins it", () => {
  const cell = { axis: "horizontal", fixed: 3, along: 1 };
  assert.equal(cellTakes(world.spaces, "window", cell), true);
  assert.equal(cellTakes(world.spaces, "door", cell), true);
});

test("only what may stand outdoors goes into the yard, and nothing hangs on it", () => {
  assert.equal(furniturePlacementError(world, { roomId: "out", kind: "sofa", x: 30, y: 30 }), "furniture_not_outdoor");
  assert.equal(furniturePlacementError(world, { roomId: "out", kind: "chair", x: 20, y: 20 }), null);
  assert.ok(edgesFor(world.spaces).every((edge) => edge.room.id !== "out"));
  assert.equal(wallPlacement(world, { roomId: "out", kind: "chair", x: 50, y: 50 }), null);
});

test("a resident walks out of the house through the yard door", () => {
  const route = residentRoute(world, { x: 1.5, y: 1.5, roomId: "home" }, { x: 1.5, y: 4.5, roomId: "out" });
  assert.ok(route?.length > 1);
  assert.equal(route.at(-1).roomId, "out");
});

test("the yard and its refusals are worded in both languages", () => {
  for (const copy of Object.values(messages)) {
    for (const key of ["yard", "yard_exists", "yard_enclosed", "furniture_not_outdoor"]) assert.ok(copy[key], key);
  }
});
