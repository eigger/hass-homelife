import assert from "node:assert/strict";
import test from "node:test";
import { BIRD_ASIDE, FLIGHT_SECONDS, fledgePose, nestPlace } from "../../custom_components/homelife/frontend/scene/bird-nest.js";

test("the nest sits on the outer side of the sill, beside the visiting bird", () => {
  for (const interiorSign of [1, -1]) {
    const place = nestPlace({ interiorSign, sillH: 0.4 });
    assert.ok(place.z * interiorSign < 0, "outside");
    // A visiting bird moves aside; both stay between the curtains.
    assert.ok(place.x - BIRD_ASIDE >= 0.2 && place.x <= 0.15);
    assert.ok(place.y > 0.4);
  }
});

test("the chick waits on the rim and leaves only at the end", () => {
  assert.deepEqual(fledgePose(1, 100, true), { flight: 0, lift: 0, away: 0, wing: 0 });
  assert.equal(fledgePose(100, FLIGHT_SECONDS, true).flight, 0);
  const flying = fledgePose(100, 1, true);
  assert.ok(flying.flight > 0.5 && flying.lift > 0 && flying.away > 0);
});

test("without motion it sits still until it is gone", () => {
  for (const left of [100, 3, 0]) assert.deepEqual(fledgePose(6, left, false), { flight: 0, lift: 0, away: 0, wing: 0 });
});
