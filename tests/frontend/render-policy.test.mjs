import assert from "node:assert/strict";
import { test } from "node:test";
import { BalancedResolution, frameDue, advanceFrameTime, bubbleFits, overlayRect, thoughtPosition, shadowRefreshDue } from "../../custom_components/homelife/frontend/render-policy.js";

test("mobile thought markers try alternatives against current projected overlays", () => {
  const obstacles = [overlayRect(190, 192, 22, 22)];
  const fallback = thoughtPosition(190, 200, 390, 400, obstacles);
  assert.deepEqual(fallback, { x: 218, y: 192 });
  assert.equal(bubbleFits(fallback.x, fallback.y, 22, 22, 390, 400, obstacles), true);
  assert.deepEqual(thoughtPosition(190, 200, 390, 400, []), { x: 190, y: 192 });
  assert.equal(thoughtPosition(190, 200, 390, 400, [{ left: 0, top: 0, right: 390, bottom: 400 }]), null);
});

test("frame pacing maintains its target across display refresh rates and missed frames", () => {
  for (const refresh of [60, 90, 120, 144]) {
    for (const fps of [15, 30, 60]) {
      let last, count = 0;
      for (let tick = 0; tick < refresh * 10; tick++) {
        const time = tick * 1000 / refresh;
        if (!frameDue(time, last, fps)) continue;
        last = advanceFrameTime(time, last, fps);
        count++;
      }
      assert.ok(Math.abs(count - fps * 10) <= 1, `${refresh}Hz at ${fps}fps: ${count}`);
    }
  }
  assert.ok(Math.abs(advanceFrameTime(1000, 0, 30) - 1000) < 0.001);
  assert.equal(frameDue(1001, advanceFrameTime(1000, 0, 30), 30), false);
});

test("rounded animation timestamps keep evenly spaced frames on divisible refresh rates", () => {
  for (const refresh of [60, 120]) {
    for (const fps of [15, 30, 60]) {
      let last;
      for (let tick = 0; tick < 5 * refresh; tick++) {
        const time = Math.round((tick + 1) * 10000 / refresh) / 10;
        const due = frameDue(time, last, fps);
        assert.equal(due, tick % (refresh / fps) === 0, `${refresh}Hz at ${fps}fps, tick ${tick}`);
        if (due) last = advanceFrameTime(time, last, fps);
      }
    }
  }
});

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

test("balanced resolution filters pauses and isolated stalls, then recovers gradually", () => {
  const policy = new BalancedResolution(1.5);
  let now = 0;
  function frames(count, interval) {
    const changes = [];
    for (let i = 0; i < count; i++) {
      const ratio = policy.sample(now += interval);
      if (ratio != null) changes.push(ratio);
    }
    return changes;
  }
  assert.deepEqual(frames(31, 50), []);
  assert.deepEqual(frames(1, 800), []);
  assert.deepEqual(frames(30, 50), []);
  assert.deepEqual(frames(30, 50), [1.25]);
  assert.deepEqual(frames(150, 50), [1]);
  assert.deepEqual(frames(400, 33), [1.25]);
  assert.equal(policy.restore(), 1.5);
  assert.equal(policy.restore(), undefined);
  assert.deepEqual(frames(500, 33), []);
});
