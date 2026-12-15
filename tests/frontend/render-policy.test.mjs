import assert from "node:assert/strict";
import { test } from "node:test";
import { frameDue, bubbleFits, shadowRefreshDue } from "../../custom_components/homelife/frontend/render-policy.js";

test("frameDue and bubbleFits enforce frame pacing and non-overlapping thought bubbles", () => {
  assert.equal(frameDue(0, undefined, 30), true);
  assert.equal(frameDue(16, 0, 30), false);
  assert.equal(frameDue(34, 0, 30), true);
  assert.equal(frameDue(34, 0, 15), false);
  assert.equal(frameDue(67, 0, 15), true);
  assert.equal(bubbleFits(150, 100, 100, 44, 300, 200, []), true);
  assert.equal(bubbleFits(20, 100, 100, 44, 300, 200, []), false);
  assert.equal(bubbleFits(150, 100, 100, 44, 300, 200, [{ left: 120, right: 180, top: 70, bottom: 90 }]), false);
  assert.equal(bubbleFits(150, 100, 100, 44, 300, 200, [{ left: 0, right: 30, top: 0, bottom: 30 }]), true);
});

test("shadowRefreshDue throttles shadow updates while characters move and refreshes once on stop", () => {
  const sh = (o) => shadowRefreshDue({ moving: true, wasMoving: true, enabled: true, now: 1000, lastRefresh: 900, everyFrame: false, ...o });
  assert.equal(sh({}), true);
  assert.equal(sh({ now: 930 }), false);
  assert.equal(sh({ now: 950 }), true);
  assert.equal(sh({ lastRefresh: undefined, now: 10 }), true);
  assert.equal(sh({ now: 901, everyFrame: true }), true);
  assert.equal(sh({ enabled: false }), false);
  assert.equal(sh({ moving: false, wasMoving: false }), false);
  assert.equal(sh({ moving: false, wasMoving: true, now: 901 }), true);
  assert.equal(sh({ moving: false, wasMoving: true, enabled: false }), false);
});
