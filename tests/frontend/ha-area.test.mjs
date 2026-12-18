import assert from "node:assert/strict";
import { test } from "node:test";
import { rankAreaMatches, linkedEntityForHit } from "../../custom_components/homelife/frontend/ha-area.js";
import { DioramaView, dioramaLayout } from "../../custom_components/homelife/frontend/diorama.js";

test("matching area is recommended without silently selecting an entity", () => {
  const items = [{ entity_id: "a", area_id: "other" }, { entity_id: "b", area_id: "home" }, { entity_id: "c", area_id: "home" }];
  assert.deepEqual(rankAreaMatches(items, "home").map((item) => item.entity_id), ["b", "c", "a"]);
  assert.deepEqual(items.map((item) => item.entity_id), ["a", "b", "c"]);
  assert.deepEqual(rankAreaMatches(items, null), items);
});

test("resolve only linked objects and expose an accessible details action", () => {
  const room = { lamp: { entity_id: "light.lamp" } };
  const world = { lights: [{ id: "l", entity_id: "light.ceiling" }], bindings: { "furniture:tv": { entity_id: "media_player.tv" } } };
  assert.equal(linkedEntityForHit({ type: "lamp" }, room, world), "light.lamp");
  assert.equal(linkedEntityForHit({ type: "fixture", id: "l" }, room, world), "light.ceiling");
  assert.equal(linkedEntityForHit({ type: "furniture", id: "tv" }, room, world), "media_player.tv");
  assert.equal(linkedEntityForHit({ type: "resident", id: "mori" }, room, world), null);
  assert.match(dioramaLayout, /data-diorama-action="open-more-info"/);
});

test("long press opens more-info once and suppresses tap; short tap and drag remain distinct", () => {
  const originalSet = globalThis.setTimeout; const originalClear = globalThis.clearTimeout;
  const timers = new Map(); let next = 1;
  globalThis.setTimeout = (callback) => { const id = next++; timers.set(id, callback); return id; };
  globalThis.clearTimeout = (id) => timers.delete(id);
  try {
    const handlers = {};
    const view = Object.create(DioramaView.prototype);
    view.canvas = { addEventListener: (name, fn) => { handlers[name] = fn; }, classList: { add() {}, remove() {} }, setPointerCapture() {} };
    view.renderer = { pickAt: () => ({ type: "furniture", id: "tv" }), orbit() {} };
    view.room = {}; view.world = { bindings: { "furniture:tv": { entity_id: "media_player.tv" } } };
    view.editing = false; view.viewingMode = false; view.live = true; view.pending = false;
    view.wake = () => {}; view.syncCameraFlags = () => {};
    let taps = 0; const events = [];
    view.handleCanvasTap = () => { taps++; };
    view.root = { dispatchEvent: (event) => events.push(event) };
    view._initCanvasInput();
    const event = (x = 0) => ({ button: 0, pointerId: 1, clientX: x, clientY: 0 });
    handlers.pointerdown(event());
    const callback = [...timers.values()][0]; timers.clear(); callback();
    handlers.pointerup(event());
    assert.equal(taps, 0);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "hass-more-info");
    assert.equal(events[0].detail.entityId, "media_player.tv");
    assert.equal(events[0].composed, true);
    handlers.pointerdown(event()); handlers.pointerup(event());
    assert.equal(taps, 1);
    handlers.pointerdown(event()); handlers.pointermove(event(8)); handlers.pointerup(event(8));
    assert.equal(timers.size, 0); assert.equal(taps, 1); assert.equal(events.length, 1);
    handlers.pointerdown(event());
    view.world.bindings = {};
    const stale = [...timers.values()][0]; timers.clear(); stale();
    handlers.pointerup(event());
    assert.equal(taps, 1); assert.equal(events.length, 1);
    view.world.bindings = { "furniture:tv": { entity_id: "media_player.tv" } };
    handlers.pointerdown(event());
    handlers.pointerdown({ ...event(), pointerId: 2 });
    assert.equal(timers.size, 0);
    handlers.pointerup(event()); handlers.pointerup({ ...event(), pointerId: 2 });
    assert.equal(taps, 1); assert.equal(events.length, 1);
  } finally { globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear; }
});

test("an event disappearing during a tap does not activate its window", () => {
  const handlers = {};
  const view = Object.create(DioramaView.prototype);
  view.canvas = { addEventListener: (name, fn) => { handlers[name] = fn; }, classList: { add() {}, remove() {} }, setPointerCapture() {} };
  view.world = { bindings: { "opening:w": { domain: "switch", state: "on" } } };
  view.wake = view.selectRoom = view.updateEntityBadge = () => {};
  view.request = () => assert.fail("device command");
  view._initCanvasInput();
  const pointer = { button: 0, pointerId: 1, clientX: 20, clientY: 20 };
  for (const type of ["bird", "feather"]) {
    view.renderer = { pickAt: () => ({ type, id: "visit" }) };
    handlers.pointerdown(pointer);
    view.renderer.pickAt = () => ({ type: "opening", id: "w" });
    handlers.pointerup(pointer);
  }
});

test("touch cancellation, timeout and device drops release play without a device tap", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = Object.create(DioramaView.prototype);
  const button = Object.assign(new EventTarget(), { setAttribute() {} });
  const preview = { style: {} };
  const canvas = Object.assign(new EventTarget(), {
    parentElement: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    classList: { remove() {} }, setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {},
  });
  const taps = [];
  Object.assign(view, {
    canvas, live: true, find: selector => selector === ".throw-ball" ? button : preview,
    renderer: { pickAt: () => ({ type: "lamp" }) }, room: { lamp: { entity_id: "light.bedroom" } },
    wake() {}, request: command => taps.push(command), handleCanvasTap: () => taps.push("device"),
  });
  view._initThrow();
  view._initCanvasInput();
  const pointer = (type, x) => canvas.dispatchEvent(Object.assign(new Event(type),
    { pointerId: 3, pointerType: "touch", clientX: x, clientY: 15, button: 0 }));
  for (const end of ["pointercancel", "lostpointercapture", "timeout", "pointerup"]) {
    button.dispatchEvent(new Event("click"));
    pointer("pointerdown", 10);
    assert.equal(preview.hidden, false);
    if (end === "timeout") t.mock.timers.tick(15000);
    else pointer(end, 60);
    pointer("pointerup", 60);
    assert.equal(preview.hidden, true);
    assert.equal(view.throwing, false);
    assert.equal(view.cameraPointers.size, 0);
  }
  assert.deepEqual(taps, []);
});
