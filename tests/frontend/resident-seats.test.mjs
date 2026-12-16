import assert from "node:assert/strict";
import { test } from "node:test";
import { residentSeatAnchor } from "../../custom_components/homelife/frontend/resident-seats.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";

const one = { x: 1, y: 2, z: 3, yaw: 0 };
const two = { x: -1, y: 2, z: 3, yaw: 0 };

test("seat anchors fall back to the single anchor", () => {
  const data = { residentAnchor: one, residentSeats: [one, two] };
  assert.equal(residentSeatAnchor(data, 0), one);
  assert.equal(residentSeatAnchor(data, 1), two);
  assert.equal(residentSeatAnchor(data, undefined), one);
  assert.equal(residentSeatAnchor(data, null), one);
  assert.equal(residentSeatAnchor(data, 5), one);
  assert.equal(residentSeatAnchor(data, 1, true), one);
  assert.equal(residentSeatAnchor({ residentAnchor: one }, 1), one);
  assert.equal(residentSeatAnchor(undefined, 0), null);
  assert.equal(residentSeatAnchor({}, 0), null);
});

test("the sofa has two seats; seat 0 stays at the old single anchor", () => {
  const mesh = () => ({ position: { set() {} }, rotation: { set() {} } });
  const ctx = new Proxy({}, { get: () => mesh });
  const built = buildFurnitureModel(ctx, { add() {} }, "sofa", 1.6, 0.8, { lit: true, ghost: true });
  assert.equal(built.residentSeats.length, 2);
  assert.deepEqual(built.residentSeats[0], built.residentAnchor);
  const [right, left] = built.residentSeats;
  assert.ok(right.x > 0 && Math.abs(right.x + left.x) < 1e-9);
  assert.equal(right.z, left.z);
  assert.equal(right.y, left.y);
});
