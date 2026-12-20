import assert from "node:assert/strict";
import { test } from "node:test";
import { ViewActionMethods } from "../../custom_components/homelife/frontend/view/actions.js";

test("held camera controls move at the same rate across frame limits", () => {
  for (const fps of [15, 30, 60]) {
    const view = new ViewActionMethods();
    let distance = 0;
    let turns = 0;
    view.renderer = {
      panCamera(x, z) { distance += Math.hypot(x, z); },
      rotateCamera(step) { turns += step; },
    };
    view.cameraInputs = new Map([["KeyW", "panForward"], ["KeyD", "panRight"],
      ["KeyE", "rotateRight"], ["ArrowRight", "rotateRight"]]);
    view.cameraInputTime = 0;
    for (let i = 1; i <= fps; i++) {
      view.advanceCameraInput(1000 * i / fps);
      assert.ok(Math.abs(distance - 4 * i / fps) < 1e-8);
      assert.ok(Math.abs(turns - 3 * i / fps) < 1e-8);
    }
    view.cameraInputs.set("KeyQ", "rotateLeft");
    view.advanceCameraInput(2000);
    assert.ok(Math.abs(turns - 3) < 1e-8);
    assert.ok(Math.abs(distance - 4.4) < 1e-8);
    view.cameraInputs.clear();
    view.advanceCameraInput(2100);
    assert.ok(Math.abs(distance - 4.4) < 1e-8);
  }
});

test("key repeat is ignored and lost focus or pointer cancellation clears held inputs", (t) => {
  const original = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const view = new ViewActionMethods();
  const pad = new EventTarget();
  pad.closest = () => ({ dataset: { direction: "rotateRight" } });
  view.find = () => pad;
  view.canvas = new EventTarget();
  view.wake = view.endDirection = () => {};
  let turns = 0;
  view.renderer = { rotateCamera(step) { turns += step; } };
  view.bindCameraPad();
  const key = (repeat = false) => view.canvas.dispatchEvent(Object.assign(new Event("keydown"), { code: "KeyE", repeat }));
  key();
  key(true);
  assert.equal(turns, 0.2);
  view.canvas.dispatchEvent(new Event("blur"));
  assert.equal(view.cameraInputs.size, 0);
  const pointer = type => pad.dispatchEvent(Object.assign(new Event(type), { pointerId: 5, button: 0 }));
  pointer("pointerdown");
  assert.equal(view.cameraInputs.size, 1);
  pointer("pointercancel");
  assert.equal(view.cameraInputs.size, 0);
  pointer("pointerdown");
  key();
  window.dispatchEvent(new Event("blur"));
  assert.equal(view.cameraInputs.size, 0);
  key(true);
  assert.equal(view.cameraInputs.size, 0);
});
