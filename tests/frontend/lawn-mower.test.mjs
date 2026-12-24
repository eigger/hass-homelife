import assert from "node:assert/strict";
import test from "node:test";
import { MOWER_RADIUS, mowerLawn, mowerLoop, mowerPose } from "../../custom_components/homelife/frontend/scene/lawn-mower.js";

// A house of the given size with the way out on the front, as the yard records it.
function yard(width, depth, entranceX = 0) {
  const baseW = width + 2.25;
  const baseD = depth + 0.5 + 1.85;
  const baseZ = 0.25 + 0.08;
  const front = depth / 2;
  const obstacles = [];
  const add = (x, z, hw, hd = hw) => obstacles.push({ x, z, hw, hd });
  for (let i = 0; i < 3; i++) add(entranceX, front + 0.58 + i * 0.31, 0.23, 0.17);
  add(entranceX + 0.55, front + 0.68, 0.12);
  for (const side of [-1, 1]) {
    add(side * (baseW / 2 - 0.54), baseZ - (side < 0 ? 0.98 : 0.53), 0.5);
    add(side * (baseW / 2 - 0.54), baseZ + baseD / 2 - 0.54, 0.36);
    add(side * (baseW / 2 - 0.92), baseZ + baseD / 2 - 0.28, 0.05);
  }
  return { baseW, baseD, baseZ, houseMaxZ: front, obstacles };
}

const clear = (layout, x, z) => {
  assert.ok(z >= layout.houseMaxZ + 0.1 + MOWER_RADIUS - 0.11, `house ${z}`);
  assert.ok(Math.abs(x) <= layout.baseW / 2 - 0.3, `off the yard ${x}`);
  assert.ok(z <= layout.baseZ + layout.baseD / 2 - 0.3, `off the yard ${z}`);
  for (const o of layout.obstacles) {
    const inside = Math.abs(x - o.x) < o.hw + MOWER_RADIUS - 1e-6 && Math.abs(z - o.z) < o.hd + MOWER_RADIUS - 1e-6;
    assert.ok(!inside, `through ${JSON.stringify(o)} at ${x},${z}`);
  }
};

test("the mower keeps clear of the house, trees, path and mailbox in houses of every size", () => {
  for (let width = 3; width <= 14; width += 1) {
    for (let depth = 3; depth <= 12; depth += 1) {
      for (const entrance of [0, -width / 2 + 0.5, width / 2 - 0.5]) {
        const layout = yard(width, depth, entrance);
        const lawn = mowerLawn(layout);
        assert.ok(lawn, `no lawn ${width}x${depth}`);
        const loop = mowerLoop(lawn);
        for (let seconds = 0; seconds < loop.length / 0.13; seconds += 0.5) {
          const pose = mowerPose(loop, "mowing", 0, seconds);
          clear(layout, pose.x, pose.z);
        }
        for (let since = 0; since < 200; since += 7) {
          for (const passed of [0, 3, 20, 500]) {
            const pose = mowerPose(loop, "returning", since, since + passed);
            clear(layout, pose.x, pose.z);
          }
        }
      }
    }
  }
});

test("the same moment is the same place, and each activity has its own", () => {
  const loop = mowerLoop(mowerLawn(yard(6, 5)));
  const spot = (status, since, wall) => ({ ...mowerPose(loop, status, since, wall) });
  assert.deepEqual(spot("mowing", 0, 1000.5), spot("mowing", 900, 1000.5));
  assert.notDeepEqual(spot("mowing", 0, 1000), spot("mowing", 0, 1004));
  for (const status of ["paused", "idle", "error"]) {
    assert.deepEqual(spot(status, 300, 300), spot(status, 300, 9000));
    assert.deepEqual(spot(status, 300, 9000), spot("mowing", 0, 300));
  }
  assert.deepEqual([spot("docked", 0, 1).x, spot("docked", 0, 1).z], loop.dock);
  const home = spot("returning", 300, 9000);
  assert.deepEqual([home.x, home.z], loop.dock);
});

test("a yard too shallow or wholly taken has no mower rather than one through things", () => {
  const layout = yard(5, 4);
  assert.equal(mowerLawn({ ...layout, baseD: 1 }), null);
  assert.equal(mowerLawn({ ...layout, obstacles: [{ x: 0, z: layout.houseMaxZ + 0.5, hw: 20, hd: 2 }] }), null);
});
