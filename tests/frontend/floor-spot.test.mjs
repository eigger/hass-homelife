import assert from "node:assert/strict";
import { test } from "node:test";
import { floorSpot } from "../../custom_components/homelife/frontend/resident-floor-spot.js";

// A long barrier leaves only a strip by the door to walk on, too tight to sit in: the wide floor
// behind it is free but cannot be walked to.
function walledOff() {
  const spaces = [{ id: "home", kind: "living", x: 0, y: 0, width: 8, height: 7 }];
  let builds = 0;
  const world = {
    get spaces() { builds++; return spaces; },
    doors: [], openings: [{ kind: "door", room_id: "home", side: "south", offset: 4 }],
    // Sizes are shares of a three-cell room, so it takes three pieces to cross this one.
    furniture: [18.75, 56.25, 81.25].map((x, i) => ({ id: `barrier${i}`, kind: "barrier", room_id: "home", x, y: 88.9 })),
    furniture_sizes: { barrier: [100, 12] }, rotations: {},
  };
  return { world, space: spaces[0], builds: () => builds };
}

test("a room whose free floor cannot be walked to is given up on in a few searches", () => {
  const { world, space, builds } = walledOff();
  const spot = floorSpot(world, space, {
    shape: "sit", kind: "person_casual", preferred: { x: 4, y: 2 }, yaws: () => [0],
    // Someone else is in the room, so both spacings are tried.
    peers: [{ x: 1, y: 1, radius: 0.22, roomId: "home" }],
  });
  assert.equal(spot, null);
  // Each route search reads the rooms of the home once.
  assert.ok(builds() <= 4, `${builds()} searches`);
});
