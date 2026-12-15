import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.HTMLElement = class {};
globalThis.window = {};
globalThis.customElements = { get() {}, define() {} };
globalThis.document = { hidden: false };
const { HomeLifeCard } = await import("../../custom_components/homelife/frontend/lovelace-card.js");

function card() {
  const instance = Object.create(HomeLifeCard.prototype);
  instance.isConnected = true;
  instance.visible = true;
  instance.status = (value) => { instance.error = value; };
  instance.showLive = () => {};
  instance.toggleAttribute = () => {};
  instance.pointers = new Map();
  instance.drawRoom = () => { instance.draws = (instance.draws ?? 0) + 1; };
  return instance;
}

test("card subscribes only to the admin-only read API and rejects stale subscriptions", async () => {
  const view = card(); let finish; let callback; let unsubscribed = 0;
  view.connection = { subscribeMessage: (cb, message, options) => {
    callback = cb;
    assert.deepEqual(message, { type: "homelife/subscribe" });
    assert.deepEqual(options, { resubscribe: false });
    return new Promise((resolve) => { finish = resolve; });
  } };
  const pending = view.subscribe();
  callback({ apartment: {} }); assert.equal(view.draws, 1);
  view.endSubscription(); callback({ apartment: {} }); assert.equal(view.draws, 1);
  finish(() => { unsubscribed++; }); await pending;
  assert.equal(unsubscribed, 1);
});

test("hidden card unsubscribes and stops; showing resubscribes and wakes", () => {
  const view = card(); let unsubscribed = 0, stopped = 0, subscribed = 0, woken = 0;
  view.unsubscribe = () => { unsubscribed++; };
  view.subscription = Symbol(); view.stop = () => { stopped++; }; view.subscribe = () => { subscribed++; }; view.wake = () => { woken++; };
  view.visible = false; view.syncVisibility();
  assert.equal(unsubscribed, 1); assert.equal(stopped, 1);
  view.visible = true; view.syncVisibility();
  assert.equal(subscribed, 1); assert.equal(woken, 1);
});

test("room focus falls back to whole home for stale room and config validates", () => {
  const view = card(); const calls = [];
  view.renderer = { focusRoom: (id) => calls.push(id), showWholeHome: () => calls.push("whole") };
  view.room = { apartment: { spaces: [{ id: "bedroom" }] } }; view.wake = () => {};
  view.focus = "bedroom"; view.applyFocus(); view.focus = "deleted"; view.applyFocus();
  assert.deepEqual(calls, ["bedroom", "whole"]);
  assert.throws(() => view.setConfig({ room: 1 }));
  assert.throws(() => view.setConfig({ mini: "yes" }));
  assert.throws(() => view.setConfig({ quality: "ultra" }));
});

test("card retries on unknown_command, provides getGridOptions, and skips redundant translate on hass updates", async () => {
  const view = card();
  view.setConfig({ type: "custom:homelife-card", mini: true });
  assert.deepEqual(view.getGridOptions(), { columns: 12, min_columns: 6, rows: 4, min_rows: 3 });

  let translations = 0;
  view.translate = () => { translations++; };
  view.unwatch = () => {};
  view.watch = () => {};
  const conn = {};
  view.hass = { locale: { language: "en" }, connection: conn, states: {} };
  view.hass = { locale: { language: "en" }, connection: conn, states: { "sensor.noise": { state: "1" } } };
  assert.equal(translations, 1);
  view.hass = { locale: { language: "ko" }, connection: conn, states: {} };
  assert.equal(translations, 2);

  view.connection = {
    subscribeMessage: async () => {
      const err = new Error("missing");
      err.code = "unknown_command";
      throw err;
    },
  };
  await view.subscribe();
  assert.equal(view.error, "reconnecting");
  assert.ok(view.retry !== undefined);
  view.endSubscription();
  assert.equal(view.retry, undefined);
});
