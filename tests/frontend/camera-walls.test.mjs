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
