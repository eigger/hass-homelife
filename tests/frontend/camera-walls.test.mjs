import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldCutWall } from "../../custom_components/homelife/frontend/camera-walls.js";

test("shouldCutWall hides walls between camera and focused room only when enabled and not top view", () => {
  const room = { x: 0, z: 0, halfAlong: 2 };
  const camera = { x: 0, z: 10 };
  const front = { axis: "horizontal", fixed: 2, along: 0 };
  assert.equal(shouldCutWall(front, camera, room, true, false), true);
  assert.equal(shouldCutWall({ ...front, fixed: -2 }, camera, room, true, false), false);
  assert.equal(shouldCutWall({ ...front, along: 8 }, camera, room, true, false), false);
  assert.equal(shouldCutWall(front, camera, room, false, false), false);
  assert.equal(shouldCutWall(front, camera, room, true, true), false);
  assert.equal(shouldCutWall({ axis: "vertical", fixed: -2, along: 0 }, { x: -10, z: 0 }, room, true, false), true);
  assert.equal(shouldCutWall(front, { x: 10, z: 0 }, room, true, false), false);
});

test("shouldCutWall keeps wall cells that only touch the focused room's edge in a straight-on view", () => {
  const room = { x: 4.5, z: 0, halfAlong: 1.5 };
  const camera = { x: 4.5, z: 10 };
  const wall = (along) => ({ axis: "horizontal", fixed: 2, along });
  assert.equal(shouldCutWall(wall(2), camera, room, true, false), false);
  assert.equal(shouldCutWall(wall(3), camera, room, true, false), true);
  assert.equal(shouldCutWall(wall(5), camera, room, true, false), true);
  assert.equal(shouldCutWall(wall(6), camera, room, true, false), false);
});

test("whole-home cutaway lowers only exterior walls facing the camera", () => {
  const east = { axis: "vertical", fixed: 3, along: 0, rear: false, shared: false };
  const camera = { x: 8, z: 0 };
  assert.equal(shouldCutWall(east, camera, null, true, false), true);
  assert.equal(shouldCutWall({ ...east, rear: true }, camera, null, true, false), false);
  assert.equal(shouldCutWall({ ...east, shared: true }, camera, null, true, false), false);
  assert.equal(shouldCutWall(east, camera, null, false, false), false);
  assert.equal(shouldCutWall(east, camera, null, true, true), false);
});
