import assert from "node:assert/strict";
import { beforeEach, afterEach, mock, test } from "node:test";

class Node extends EventTarget {
  constructor() { super(); this.children = []; this.dataset = {}; this.style = {}; this.textContent = ""; this.hidden = false; this.attributes = {}; }
  setAttribute(name, value) { this.attributes[name] = value; }
  get firstChild() { return this.children[0]; }
  append(child) { this.insertBefore(child, null); }
  insertBefore(child, before) {
    child.remove();
    const index = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(index, 0, child); child.parent = this;
  }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = undefined; }
}
class Dialog extends Node {
  constructor() { super(); this.open = false; this.nodes = { p: new Node(), ".ok": new Node(), ".cancel": new Node() }; }
  querySelector(selector) { return this.nodes[selector]; }
  showModal() { this.open = true; }
  close(value) { if (!this.open) return; this.open = false; if (value !== undefined) this.returnValue = value; this.dispatchEvent(new Event("close")); }
}

globalThis.HTMLElement = class {};
globalThis.window = {};
globalThis.customElements = { get() {}, define() {} };
globalThis.document = { hidden: false, createElement: () => new Node() };
globalThis.CustomEvent ??= class extends Event { constructor(type, init) { super(type, init); this.detail = init?.detail; } };
const { CardControls, CONFIRM_GUARD_MS, CONFIRM_WAIT_MS } = await import("../../custom_components/homelife/frontend/card-controls.js");
const { HomeLifeCard } = await import("../../custom_components/homelife/frontend/lovelace-card.js");
const { messages } = await import("../../custom_components/homelife/frontend/strings.js");

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

const binding = (entity_id, state, extra = {}) => ({ entity_id, domain: entity_id.split(".")[0], name: entity_id, state, device_class: null, ...extra });

function room() {
  const bindings = {
    "furniture:fan": binding("fan.a", "off"),
    "furniture:tv": binding("media_player.tv", "playing"),
    "furniture:hum": binding("humidifier.a", "on"),
    "furniture:plug": binding("switch.a", "off"),
    "furniture:ac": binding("climate.ac", "cool"),
    "furniture:meter": binding("sensor.power", "ok", { energy: { watts: 350, flow: "use" }, unit: null }),
    "furniture:feeder": binding("sensor.feeder", "ok", { pet: { kind: "pet_feeder", status: "food_low" }, unit: null }),
    "furniture:vac": binding("vacuum.a", "docked"),
    "furniture:cal": binding("calendar.a", "off"),
    "furniture:boiler": binding("water_heater.a", "ok", { water: { status: "ready" } }),
    "furniture:todo": binding("todo.a", "ok", { memo_notes: 2, unit: null }),
    "furniture:dead": binding("light.dead", "unavailable"),
    "opening:curtain": binding("cover.curtain", "closed", { device_class: "curtain" }),
    "opening:garage": binding("cover.garage", "closed", { device_class: "garage" }),
    "opening:front": binding("lock.front", "locked", { code_required: false }),
    "opening:back": binding("lock.back", "locked", { code_required: true }),
    "opening:entry": binding("cover.entry", "closed"),
  };
  const keys = Object.keys(bindings);
  return {
    id: "home",
    lamp: { id: "lamp", entity_id: "light.lamp", name: "Lamp", state: "off", room_id: "living" },
    apartment: {
      spaces: [{ id: "living", kind: "living", name: "Living room" }],
      lights: [{ id: "c1", room_id: "living", entity_id: "light.ceil", name: "Ceiling", state: "on" },
        { id: "virtual", room_id: "living", entity_id: null, state: "off" }],
      furniture: [...keys.filter((k) => k.startsWith("furniture:")).map((k) => ({ id: k.slice(10), room_id: "living", kind: "sofa" })),
        { id: "bare", room_id: "living", kind: "sofa" }],
      openings: keys.filter((k) => k.startsWith("opening:")).map((k) => ({ id: k.slice(8), room_id: "living", kind: k === "opening:entry" ? "entry_door" : "window" })),
      bindings,
    },
  };
}

function setup({ enabled = true, call } = {}) {
  const canvas = new Node(), list = new Node(), toast = new Node(), dialog = new Dialog();
  const sent = [], info = [];
  const card = {
    canvas, room: room(), copy: messages.en, isConnected: true, active: () => true, renderer: { pickAt: () => card.hit },
    shadowRoot: { activeElement: null, querySelector: (s) => ({ ".devices ul": list, ".toast": toast, ".control-confirm": dialog })[s] },
    _hass: { states: {}, callWS: async (message) => { sent.push(message); return call?.(message); } },
    dispatchEvent: (event) => info.push(event.detail.entityId),
  };
  const controls = new CardControls(card);
  controls.configure(enabled);
  controls.update();
  const fire = (type, extra = {}) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }),
    { pointerId: 1, button: 0, buttons: 0, pointerType: "touch", clientX: 10, clientY: 10, deltaY: 1, ...extra }));
  const tap = async (hit) => { card.hit = hit; fire("pointerdown"); fire("pointerup"); fire("click"); await flush(); };
  return { card, controls, sent, info, dialog, toast, list, fire, tap };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const at = (type, id) => ({ type, id });
const LAMP = at("lamp", "lamp");
const obj = (id) => at(id.startsWith("o:") ? "opening" : "furniture", id.replace("o:", ""));
const answer = async (view, value = "confirm") => { mock.timers.tick(CONFIRM_GUARD_MS); view.dialog.close(value); await flush(); };

test("controls are off by default, send nothing, and the option must be boolean", async () => {
  const view = setup({ enabled: false });
  await view.tap(LAMP);
  view.card.hit = LAMP; view.fire("pointerdown"); mock.timers.tick(700); view.fire("pointerup");
  assert.deepEqual([view.sent, view.info, view.list.children.length, view.list.hidden], [[], [], 0, true]);
  const card = Object.create(HomeLifeCard.prototype);
  card.toggleAttribute = () => {};
  assert.throws(() => card.setConfig({ controls: "yes" }));
  const configured = [];
  card.controls = { configure: (value) => configured.push(value), render() {} };
  card.setConfig({}); card.setConfig({ controls: false }); card.setConfig({ controls: true });
  assert.deepEqual(configured, [false, false, true]);
});

test("a tap sends; drag, pinch, wheel, cancel and a second button do not", async () => {
  const view = setup(); view.card.hit = LAMP;
  view.fire("pointerdown"); view.fire("pointermove", { clientX: 30 }); view.fire("pointermove"); view.fire("pointerup"); view.fire("click");
  view.fire("pointerdown"); view.fire("pointerup", { clientY: 40 }); view.fire("click");
  view.fire("pointerdown"); view.fire("pointerdown", { pointerId: 2 }); view.fire("pointerup", { pointerId: 2 }); view.fire("pointerup"); view.fire("click");
  view.fire("pointerdown"); view.fire("wheel"); view.fire("pointerup"); view.fire("click");
  view.fire("pointerdown"); view.fire("pointercancel"); view.fire("pointerup"); view.fire("click");
  view.fire("pointerdown", { button: 2 }); view.fire("pointerup", { button: 2 }); view.fire("click");
  view.fire("pointerdown", { ctrlKey: true }); view.fire("pointerup", { ctrlKey: true }); view.fire("click");
  view.fire("click");
  await flush();
  assert.deepEqual(view.sent, []);
  view.fire("pointerdown"); view.fire("pointermove", { clientX: 13 }); view.fire("pointerup", { clientX: 13 }); view.fire("click");
  await flush();
  assert.equal(view.sent.length, 1);
});

test("long press opens more-info and never toggles", async () => {
  const view = setup(); view.card.hit = LAMP;
  view.fire("pointerdown"); mock.timers.tick(600); view.fire("pointerup"); view.fire("click");
  await flush();
  assert.deepEqual([view.sent, view.info], [[], ["light.lamp"]]);
});

test("each toggleable domain sends exactly the panel's payload", async () => {
  const view = setup();
  for (const hit of [LAMP, at("fixture", "c1"), obj("fan"), obj("tv"), obj("hum"), obj("plug"), obj("o:curtain")]) await view.tap(hit);
  const object = (target_type, target_id, expected_state) => ({ type: "homelife/toggle_object", target_type, target_id, expected_state });
  assert.deepEqual(view.sent, [
    { type: "homelife/light", entity_id: "light.lamp", on: true },
    { type: "homelife/set_fixture", light_id: "c1", entity_id: "light.ceil", on: false },
    object("furniture", "fan", "off"), object("furniture", "tv", "playing"), object("furniture", "hum", "on"), object("furniture", "plug", "off"),
    object("opening", "curtain", "closed"),
  ]);
  assert.deepEqual(view.info, []);
});

test("display-only bindings open more-info; unavailable ones only say so", async () => {
  const view = setup();
  for (const id of ["ac", "meter", "feeder", "vac", "cal", "boiler", "todo"]) await view.tap(obj(id));
  assert.deepEqual(view.info, ["climate.ac", "sensor.power", "sensor.feeder", "vacuum.a", "calendar.a", "water_heater.a", "todo.a"]);
  await view.tap(obj("dead"));
  assert.equal(view.toast.textContent, "Living room Sofa is unavailable");
  assert.deepEqual(view.sent, []);
});

test("unlinked devices, residents, props, works and floors do nothing", async () => {
  const view = setup();
  view.card.room.lamp.entity_id = null;
  for (const hit of [LAMP, at("fixture", "virtual"), obj("bare"), at("resident", "mori"), at("paper", "p"), at("work", "w"), at("room"), null]) await view.tap(hit);
  assert.deepEqual([view.sent, view.info, view.dialog.open], [[], [], false]);
});

test("unlocking asks first; cancel and Escape send nothing, confirm sends confirmed_unlock", async () => {
  const view = setup();
  await view.tap(obj("o:front"));
  assert.equal(view.dialog.open, true);
  assert.equal(view.dialog.nodes.p.textContent, "Unlock lock.front?");
  await view.tap(LAMP);
  await answer(view, "cancel");
  await view.tap(obj("o:front")); await answer(view, "");
  assert.deepEqual(view.sent, []);
  await view.tap(obj("o:front")); await answer(view);
  assert.deepEqual(view.sent, [{ type: "homelife/toggle_object", target_type: "opening", target_id: "front", expected_state: "locked", confirmed_unlock: "lock.front" }]);
});

test("the dialog survives an unrelated snapshot and closes when its device changes", async () => {
  const changes = [
    (view) => { view.card.room.apartment.bindings["opening:front"] = binding("lock.other", "locked"); },
    (view) => { view.card.room.apartment.bindings["opening:front"].state = "unlocked"; },
    (view) => { view.card.room.apartment.bindings["opening:front"].code_required = true; },
    (view) => { delete view.card.room.apartment.bindings["opening:front"]; },
    (view) => { view.controls.invalidate(); },
    (view) => { view.controls.configure(false); },
  ];
  for (const change of changes) {
    const view = setup();
    await view.tap(obj("o:front"));
    view.controls.update();
    assert.equal(view.dialog.open, true);
    change(view); view.controls.update();
    await flush();
    assert.equal(view.dialog.open, false);
    assert.deepEqual(view.sent, []);
  }
  // Even an agreement that raced the change is dropped.
  const view = setup();
  await view.tap(obj("o:front"));
  view.card.room.apartment.bindings["opening:front"].state = "unlocked";
  await answer(view);
  assert.deepEqual(view.sent, []);
});

test("a coded lock opens more-info and locking is immediate", async () => {
  const view = setup();
  await view.tap(obj("o:back"));
  assert.deepEqual([view.info, view.dialog.open, view.sent], [["lock.back"], false, []]);
  view.card.room.apartment.bindings["opening:front"].state = "unlocked";
  await view.tap(obj("o:front"));
  assert.deepEqual(view.sent, [{ type: "homelife/toggle_object", target_type: "opening", target_id: "front", expected_state: "unlocked" }]);
});

test("garage, gate and door covers ask before opening only", async () => {
  const view = setup();
  for (const hit of [obj("o:garage"), obj("o:entry")]) {
    await view.tap(hit); assert.equal(view.dialog.open, true); await answer(view, "cancel");
  }
  view.card.room.apartment.openings.find(({ id }) => id === "entry").kind = "patio_door";
  await view.tap(obj("o:entry")); assert.equal(view.dialog.open, true); await answer(view, "cancel");
  for (const device_class of ["gate", "door", 7]) {
    view.card.room.apartment.bindings["opening:curtain"].device_class = device_class;
    await view.tap(obj("o:curtain")); assert.equal(view.dialog.open, true); await answer(view, "cancel");
  }
  view.card.room.apartment.bindings["opening:curtain"].device_class = null;
  view.card._hass.states["cover.curtain"] = { state: "closed", attributes: { device_class: "garage" } };
  await view.tap(obj("o:curtain")); assert.equal(view.dialog.open, true); await answer(view, "cancel");
  assert.deepEqual(view.sent, []);
  await view.tap(obj("o:garage")); await answer(view);
  assert.deepEqual(view.sent, [{ type: "homelife/toggle_object", target_type: "opening", target_id: "garage", expected_state: "closed" }]);
  const closing = setup();
  closing.card.room.apartment.bindings["opening:garage"].state = "open";
  await closing.tap(obj("o:garage"));
  assert.deepEqual([closing.dialog.open, closing.sent.length], [false, 1]);
});

test("one request per device until the snapshot confirms; success toast only then", async () => {
  const view = setup();
  await view.tap(LAMP); await view.tap(LAMP);
  assert.equal(view.sent.length, 1);
  assert.equal(view.toast.textContent, "");
  view.controls.update();
  assert.equal(view.toast.textContent, "");
  view.card.room.lamp.state = "on"; view.controls.update();
  assert.equal(view.toast.textContent, "Living room Desk lamp on");
  await view.tap(LAMP);
  assert.equal(view.sent.length, 2);
  view.card.copy = messages.ko; view.card.room.lamp.state = "off"; view.controls.update();
  assert.match(view.toast.textContent, /꺼짐$/);
});

test("no confirmation in time says sent; a failure says why", async () => {
  const view = setup();
  await view.tap(LAMP);
  mock.timers.tick(CONFIRM_WAIT_MS);
  assert.equal(view.toast.textContent, "Living room Desk lamp: request sent");
  await view.tap(LAMP);
  assert.equal(view.sent.length, 2);
  const failing = setup({ call: () => { throw { code: "home_assistant_error", message: "light_busy" }; } });
  await failing.tap(LAMP);
  assert.equal(failing.toast.textContent, `Living room Desk lamp: ${messages.en.light_busy}`);
  await failing.tap(LAMP);
  assert.equal(failing.sent.length, 2);
});

test("nothing is sent once the card is hidden, disconnected or has no room", async () => {
  const breaks = [
    (view) => view.controls.invalidate(),
    (view) => { view.card.contextLost = true; },
    (view) => { view.card.active = () => false; },
    (view) => { view.card.isConnected = false; },
    (view) => { view.card._hass.connected = false; },
    (view) => { view.card.room = undefined; },
  ];
  for (const stop of breaks) {
    const view = setup(); view.card.hit = LAMP;
    view.fire("pointerdown"); stop(view); view.fire("pointerup"); view.fire("click");
    view.fire("pointerdown"); mock.timers.tick(700); view.fire("pointerup");
    await flush();
    assert.deepEqual([view.sent, view.info], [[], []]);
  }
  // Coming back before the release does not revive the old gesture.
  const view = setup(); view.card.hit = LAMP;
  view.fire("pointerdown"); view.controls.invalidate(); view.controls.update(); view.fire("pointerup"); view.fire("click");
  await flush();
  assert.deepEqual(view.sent, []);
});

test("disconnect clears the dialog, timers and toast; the card's own hooks invalidate", async () => {
  const view = setup();
  await view.tap(LAMP);
  await view.tap(obj("o:front"));
  view.controls.invalidate();
  await flush();
  mock.timers.tick(CONFIRM_WAIT_MS);
  assert.deepEqual([view.dialog.open, view.toast.textContent, view.sent.length, view.list.hidden], [false, "", 1, true]);
  const card = Object.create(HomeLifeCard.prototype);
  let invalidated = 0;
  card.controls = { invalidate: () => { invalidated++; } };
  card.endSubscription();
  assert.equal(invalidated, 1);
});

test("the accessible list names linked devices, uses the same path and keeps its buttons", async () => {
  const view = setup();
  const buttons = () => view.list.children.map((item) => item.firstChild);
  const texts = () => buttons().map((button) => button.textContent);
  assert.equal(buttons().length, 19);
  assert.equal(texts()[0], "Desk lamp, Living room: Off");
  assert.ok(texts().includes("Ceiling, Living room: On"));
  for (const shown of ["350", messages.en.pet_feeder_food_low, messages.en.water_ready, messages.en.memoNotes.replace("{count}", "2")]) {
    assert.ok(texts().some((text) => text.includes(shown)), shown);
  }
  assert.ok(!texts().some((text) => /: (ok|eco)\b/.test(text)));
  const [lamp] = buttons();
  view.card.room.lamp.state = "on"; view.controls.update();
  assert.equal(buttons()[0], lamp);
  assert.equal(lamp.textContent, "Desk lamp, Living room: On");
  lamp.dispatchEvent(new Event("click")); await flush();
  assert.deepEqual(view.sent, [{ type: "homelife/light", entity_id: "light.lamp", on: false }]);
  lamp.dispatchEvent(new Event("contextmenu", { cancelable: true }));
  assert.deepEqual(view.info, ["light.lamp"]);
  const front = buttons().find((button) => button.textContent.includes("lock.front"));
  front.dispatchEvent(new Event("click")); await flush();
  assert.equal(view.dialog.open, true);
});

test("the pointer cursor marks only controllable objects under a mouse", () => {
  const view = setup();
  view.card.hit = LAMP; view.fire("pointermove", { pointerType: "mouse" });
  assert.equal(view.card.canvas.style.cursor, "pointer");
  view.card.hit = at("room"); view.fire("pointermove", { pointerType: "mouse" });
  assert.equal(view.card.canvas.style.cursor, "");
});

test("a held key neither repeats a command nor answers the dialog, and OK waits", async () => {
  const view = setup();
  const repeat = () => Object.assign(new Event("keydown", { cancelable: true }), { repeat: true });
  for (const node of [view.list.children[0].firstChild, view.dialog]) {
    const event = repeat(); node.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
  }
  await view.tap(obj("o:front"));
  assert.equal(view.dialog.nodes[".ok"].disabled, true);
  mock.timers.tick(CONFIRM_GUARD_MS - 1);
  assert.equal(view.dialog.nodes[".ok"].disabled, true);
  mock.timers.tick(1);
  assert.equal(view.dialog.nodes[".ok"].disabled, false);
});

test("confirm requires a fresh pointer press after the guard, but accepts keyboard activation", async () => {
  const view = setup();
  await view.tap(obj("o:front"));
  const ok = view.dialog.nodes[".ok"];
  const fire = (type, pointerId, detail = 1, pointerType = "") =>
    ok.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId, detail, pointerType }));
  fire("pointerdown", 4);
  mock.timers.tick(CONFIRM_GUARD_MS);
  assert.equal(fire("click", 4), false);
  assert.equal(fire("click", 4, 0, "touch"), false);
  fire("pointerdown", 5);
  fire("pointercancel", 5);
  assert.equal(fire("click", 5), false);
  fire("pointerdown", 6);
  assert.equal(fire("click", 7), false);
  fire("pointerdown", 8);
  assert.equal(fire("click", 8), true);
  assert.equal(fire("click", 8), false);
  assert.equal(fire("click", -1, 0), true);
});

test("a state that is already old is not acted on", async () => {
  const stale = `Living room Sofa: the state changed, try again`;
  const view = setup();
  view.card._hass.states["fan.a"] = { state: "on" };
  await view.tap(obj("fan"));
  assert.deepEqual([view.sent, view.toast.textContent], [[], stale]);
  view.card.hit = obj("plug"); view.fire("pointerdown");
  view.card.room.apartment.bindings["furniture:plug"].state = "on";
  view.fire("pointerup"); view.fire("click"); await flush();
  assert.deepEqual(view.sent, []);
  view.card.room.apartment.bindings["opening:garage"].state = "open";
  view.card._hass.states["cover.garage"] = { state: "closed", attributes: {} };
  await view.tap(obj("o:garage"));
  assert.deepEqual([view.sent, view.dialog.open], [[], false]);
  // Home Assistant moves while the question is open.
  await view.tap(obj("o:front"));
  view.card._hass.states["lock.front"] = { state: "unlocked" };
  await answer(view);
  assert.deepEqual(view.sent, []);
  const refused = setup({ call: () => { throw { code: "home_assistant_error", message: "state_changed" }; } });
  await refused.tap(obj("o:curtain"));
  assert.equal(refused.toast.textContent, `Living room Window: ${messages.en.state_changed}`);
});
