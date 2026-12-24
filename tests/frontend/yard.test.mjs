// The yard: the shared rules the editor and the scene read it by.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cellTakes, furniturePlacementError, indoorWorld, ownDoors, sharesDoorway } from "../../custom_components/homelife/frontend/scene/shared.js";
import { edgesFor, wallPlacement } from "../../custom_components/homelife/frontend/scene/wall-mount.js";
import { residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { yardPath } from "../../custom_components/homelife/frontend/scene/stray-cat.js";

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

test("the front door, and nothing else, shares the doorway to the yard", () => {
  assert.equal(sharesDoorway(world.spaces, "entry_door", world.doors[0]), true);
  assert.equal(sharesDoorway(world.spaces, "window", world.doors[0]), false);
  assert.equal(sharesDoorway(world.spaces, "entry_door", { rooms: ["home", "hall"] }), false);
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
    for (const key of ["yard", "yard_exists", "yard_enclosed", "furniture_not_outdoor", "project_yard"]) assert.ok(copy[key], key);
  }
});

test("a yard piece is only newly put in the yard, and one indoors stays movable there", () => {
  const home = {
    ...world,
    yard_only_furniture: ["hammock"],
    yard_furniture: ["chair", "hammock"],
    furniture_sizes: { hammock: [30, 20] },
    furniture: [{ id: "old", room_id: "home", kind: "hammock", x: 50, y: 50 }],
    spaces: [room, { ...room, id: "other", x: 3 }, yard],
  };
  const draft = { kind: "hammock", x: 30, y: 30 };
  assert.equal(furniturePlacementError(home, { ...draft, roomId: "home" }), "furniture_yard_only");
  assert.equal(furniturePlacementError(home, { ...draft, roomId: "other", objectId: "old" }), "furniture_yard_only");
  assert.equal(furniturePlacementError(home, { ...draft, roomId: "home", objectId: "old" }), null);
  assert.equal(furniturePlacementError(home, { ...draft, roomId: "out", objectId: "old" }), null);
});

test("the stray walks up to its spot inside the yard", () => {
  const origin = { cx: 1.5, cz: 3 };
  for (const x of [20, 80]) {
    const { spot, from } = yardPath(yard, { x, y: 50 }, origin);
    for (const point of [spot, from]) {
      assert.ok(point.x > yard.x - origin.cx && point.x < yard.x + yard.width - origin.cx);
      assert.ok(point.z > yard.y - origin.cz && point.z < yard.y + yard.height - origin.cz);
    }
    assert.notEqual(spot.x, from.x);
  }
});

test("the yard guides and the watcher are worded in both languages", () => {
  for (const copy of Object.values(messages)) {
    for (const key of ["furniture_yard_only", "yardNeeded", "yardOnlyHere", "act_watch_stray", "emotion_watch_stray", "thought_watch_stray"]) assert.ok(copy[key], key);
  }
});
