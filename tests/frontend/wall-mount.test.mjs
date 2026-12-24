import assert from "node:assert/strict";
import { test } from "node:test";
import { isWallMounted, wallPlacement, wallPosition } from "../../custom_components/homelife/frontend/scene/wall-mount.js";
import { furniturePlacementError, WALL_T } from "../../custom_components/homelife/frontend/scene/shared.js";

const space = { id: "r", x: 2, y: 3, width: 4, height: 3 };
const world = {
  spaces: [space, { id: "s", x: 2, y: 6, width: 4, height: 3 }],
  furniture_sizes: { wall_air_conditioner: [32, 9], doorbell: [8, 8], chair: [22, 22] },
};
const draft = { kind: "wall_air_conditioner", roomId: "r", rotation: 0 };

test("wall fixtures face inward on all four sides with server-compatible integer coordinates", () => {
  for (const kind of ["wall_air_conditioner", "thermostat", "doorbell", "wall_calendar", "memo_board", "energy_meter", "smart_panel", "thermometer"]) {
    assert.ok(isWallMounted(kind));
  }
  assert.equal(isWallMounted("air_conditioner"), false);
  const inset = WALL_T / 2 + 0.27 / 2;
  for (const [x, y, rotation, px, pz] of [[50, 0, 0, 2, inset], [100, 50, 90, 4 - inset, 1.5],
    [50, 100, 180, 2, 3 - inset], [0, 50, 270, inset, 1.5]]) {
    const pose = wallPlacement(world, { ...draft, x, y });
    assert.equal(pose.rotation, rotation);
    assert.ok(Number.isInteger(pose.x) && Number.isInteger(pose.y));
    assert.equal(furniturePlacementError(world, { ...draft, ...pose }), null);
    const placed = wallPosition(space, pose, 0.27, 2, 3);
    assert.ok(Math.abs(placed.x - px) < 1e-6 && Math.abs(placed.z - pz) < 1e-6);
    assert.deepEqual(wallPlacement(world, { ...draft, ...pose }), pose);
    assert.equal(wallPlacement(world, { ...draft, ...pose }, null, true).rotation, (rotation + 90) % 360);
  }
});

test("skip low cutaways, doors, window cells, furniture and the placed lamp", () => {
  const home = { ...world, spaces: [space] };
  assert.notEqual(wallPlacement(home, { ...draft, x: 50, y: 100 }).rotation, 180);
  const atTop = { ...draft, kind: "doorbell", x: 38, y: 0 };
  const window = { id: "w", room_id: "r", side: "north", offset: 1, kind: "window" };
  const pose = wallPlacement({ ...home, openings: [window] }, atTop);
  assert.ok(pose.x < 25 || pose.x > 50);
  const door = { axis: "horizontal", x: 3.5, y: 6 };
  assert.notEqual(wallPlacement({ ...world, doors: [door] }, { ...atTop, y: 100 }).x, 38);
  const item = { id: "a", room_id: "r", kind: "chair", x: 38, y: 15 };
  assert.notEqual(wallPlacement({ ...home, furniture: [item] }, atTop).x, 38);
  assert.notEqual(wallPlacement(home, atTop, { room_id: "r", position: [38, 10] }).x, 38);
  assert.equal(wallPlacement({ ...home, furniture: [item] }, { ...atTop, objectId: "a" }).x, 38);
  const blocked = { ...home, spaces: [{ ...space, width: 1, height: 1 }],
    openings: ["north", "west", "east"].map(side => ({ ...window, side, offset: 0 })) };
  assert.equal(wallPlacement(blocked, atTop), null);
});

test("a square fixture at a corner preserves the wall chosen with Rotate", () => {
  const corner = { ...draft, kind: "doorbell", x: 6, y: 8, rotation: 270 };
  const pose = wallPlacement(world, corner);
  assert.deepEqual(pose, { x: 6, y: 8, rotation: 270 });
  assert.equal(wallPlacement(world, corner, null, true).rotation, 0);
});
