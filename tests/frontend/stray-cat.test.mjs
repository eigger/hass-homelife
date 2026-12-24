import assert from "node:assert/strict";
import test from "node:test";
import { WALK_SECONDS, strayPath, strayPose } from "../../custom_components/homelife/frontend/scene/stray-cat.js";

// The front of a house of the given size, with the path and the planting of the yard.
function yard(width, depth) {
  const baseW = width + 2.25, baseD = depth + 2.35, baseZ = 0.33, front = depth / 2;
  const obstacles = [];
  for (let i = 0; i < 3; i++) obstacles.push({ x: 0, z: front + 0.58 + i * 0.31, hw: 0.23, hd: 0.17 });
  for (const side of [-1, 1]) obstacles.push({ x: side * (baseW / 2 - 0.54), z: baseZ + baseD / 2 - 0.54, hw: 0.36, hd: 0.36 });
  return { baseW, baseD, baseZ, houseMaxZ: front, obstacles };
}

test("the cat stays on the front lawn, clear of everything, and comes closer as it grows familiar", () => {
  for (let width = 3; width <= 14; width++) {
    for (let depth = 3; depth <= 12; depth += 3) {
      const layout = yard(width, depth);
      for (const x of [-width / 2, 0, width / 2]) {
        const depths = [0, 1, 2].map((level) => {
          const { spot, from } = strayPath(layout, { x, z: depth / 2 }, level);
          for (const point of [spot, from, { x: (spot.x + from.x) / 2, z: spot.z }]) {
            assert.ok(point.z > layout.houseMaxZ + 0.2, "outdoors");
            assert.ok(Math.abs(point.x) <= layout.baseW / 2 - 0.4, "on the yard");
            for (const o of layout.obstacles) {
              assert.ok(Math.abs(point.x - o.x) >= o.hw + 0.2 - 0.001 || Math.abs(point.z - o.z) >= o.hd + 0.2 - 0.001, "clear");
            }
          }
          return spot.z;
        });
        assert.ok(depths[0] >= depths[1] && depths[1] >= depths[2]);
      }
    }
  }
});

test("it walks in and out, and stays put without motion", () => {
  const path = { spot: { x: 1, z: 3 }, from: { x: 2, z: 3 } };
  assert.deepEqual([strayPose(path, { x: 0 }, 0, 100, true).x, strayPose(path, { x: 0 }, WALK_SECONDS, 100, true).x], [2, 1]);
  assert.equal(strayPose(path, { x: 0 }, 100, 0, true).x, 2);
  const still = strayPose(path, { x: 0 }, 0, 100, false);
  assert.deepEqual([still.x, still.walking], [1, false]);
});

test("there is no place without a lawn", () => {
  assert.equal(strayPath({ baseW: 4, baseD: 1, baseZ: 0, houseMaxZ: 3 }, { x: 0, z: 3 }), null);
});
