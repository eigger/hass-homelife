import assert from "node:assert/strict";
import { test } from "node:test";
import { floorSpot } from "../../custom_components/homelife/frontend/resident-floor-spot.js";
import { residentVisual } from "../../custom_components/homelife/frontend/resident-diff.js";
import { placeSunNap, sunNapSpot, sunNaps } from "../../custom_components/homelife/frontend/scene/sun-nap.js";

const nap = { id: "a", kind: "cat", activity: "nap", current_room_id: "home", x: 46, y: 25, sun_spot: { yaw: 0, lit: true, light: [1.4, 0.73, 0.55] } };

test("the light a pet lies in is drawn where the server says, and put back after", () => {
  const room = { apartment: { residents: [nap, { ...nap, id: "b", current_room_id: "hall", sun_spot: { yaw: 0, lit: false } }] } };
  const naps = sunNaps(room);
  assert.deepEqual([...naps], [["home", "1.4,0.73,0.55"]]);
  const vector = () => ({ value: null, set(...v) { this.value = v; }, copy(o) { this.value = o.value; } });
  const home = () => ({ value: "home" });
  const item = { beam: { position: vector(), scale: vector() }, space: { x: 3, y: 1 }, position: home(), scale: home() };
  const scene = { worldOrigin: { cx: 2, cz: 2 } };
  placeSunNap(scene, item, naps.get("home"));
  assert.deepEqual(item.beam.scale.value, [1.1, 1.1, 1]);
  assert.ok(Math.abs(item.beam.position.value[0] - 2.4) < 1e-9 && Math.abs(item.beam.position.value[2] + 0.27) < 1e-9);
  placeSunNap(scene, item, undefined);
  assert.equal(item.beam.position.value, "home");
});

test("a sunbather is moved by the server and walks there", () => {
  const moved = { ...nap, x: 60 };
  assert.equal(residentVisual(nap).pose, residentVisual(moved).pose);
  assert.notEqual(residentVisual(nap).location, residentVisual(moved).location);
  assert.notEqual(residentVisual(nap).pose, residentVisual({ ...nap, sun_spot: undefined }).pose);
});

test("the screen keeps the server's spot when it is clear", () => {
  // The server's clearances are never looser than the screen's (sunbathe.py).
  const space = { id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 };
  const world = { spaces: [space], doors: [], openings: [], furniture: [], furniture_sizes: {}, rotations: {} };
  const preferred = { x: 1.404, y: 0.731 };
  const spot = floorSpot(world, space, { shape: "bask", kind: "cat", preferred, yaws: () => [0] });
  assert.deepEqual([spot.x, spot.y], [preferred.x, preferred.y]);
});

test("two pets lying as close as they may are drawn where the server put them", () => {
  const space = { id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 };
  const world = { spaces: [space], doors: [], openings: [], furniture: [], furniture_sizes: {}, rotations: {} };
  const first = { x: 1.5, y: 1.1 };
  const second = { x: 1.5, y: 1.1 + 2 * 0.36 + 0.06 + 0.01 };
  const body = [{ ...first, radius: 0.36, roomId: "home" }];
  const options = { shape: "bask", kind: "cat", preferred: second, yaws: () => [0], peers: [{ ...first, radius: 0.24, roomId: "home" }], bodies: body };
  const spot = sunNapSpot(world, space, options);
  assert.deepEqual([spot.x, spot.y], [second.x, second.y]);
  // Any other body on the floor is given more room than that.
  const roomy = floorSpot(world, space, options);
  assert.ok(roomy.y > second.y + 0.05, JSON.stringify(roomy));
});

