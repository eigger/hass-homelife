import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";

let draws = 0;
const context = { clearRect() {}, fillText() { draws++; }, measureText: () => ({ width: 100 }), createRadialGradient: () => ({ addColorStop() {} }),
  translate() {}, rotate() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, bezierCurveTo() {}, arc() {}, fillRect() {} };
globalThis.HTMLElement = class {};
globalThis.window = {};
globalThis.customElements = { get() {}, define() {} };
globalThis.document = { hidden: false, createElement: () => ({ getContext: () => context }) };
const { HomeLifeCard } = await import("../../custom_components/homelife/frontend/lovelace-card.js");
const { ClimateLayer, SceneClimateMethods } = await import("../../custom_components/homelife/frontend/scene/climate-rugs.js");

const space = { id: "a", kind: "living", x: 0, y: 0, width: 3, height: 3 };
const data = (extra) => ({ id: "a", space, rug: { x: 1.5, y: 2.3, scale: 1, raised: false },
  lines: [{ text: "22°", color: "#000000" }], border: "#00ff00", tint: null, effect: null, ...extra });
const scene = () => ({ scene: new THREE.Scene(), worldOrigin: { cx: 1.5, cz: 1.5 }, camera: new THREE.PerspectiveCamera(34), quality: "balanced" });

test("rugs redraw only on change, are not pickable and dispose everything they made", () => {
  const renderer = scene(), layer = new ClimateLayer(renderer);
  const made = new Set(Object.values(layer.geometry));
  draws = 0;
  layer.update([data()]);
  layer.update([data()]);
  assert.equal(draws, 1);
  layer.update([data({ lines: [{ text: "23°", color: "#000000" }], tint: { color: "#ff0000", strength: 0.5 }, effect: "hot" })]);
  assert.equal(draws, 2);
  assert.equal(new THREE.Raycaster(new THREE.Vector3(0, 5, 0.8), new THREE.Vector3(0, -1, 0)).intersectObject(renderer.scene, true).length, 0);
  renderer.scene.traverse((object) => {
    if (object.geometry) made.add(object.geometry);
    if (object.material) for (const item of [object.material, object.material.map, object.material.alphaMap]) if (item) made.add(item);
  });
  let disposed = 0;
  for (const item of made) item.addEventListener("dispose", () => disposed++);
  layer.dispose();
  assert.equal(disposed, made.size);
  assert.equal(renderer.scene.children.length, 0);
});

test("low quality draws no particles, still motion holds them, raised rugs draw on top", () => {
  const renderer = { ...scene(), quality: "low" }, layer = new ClimateLayer(renderer);
  layer.update([data({ effect: "cold" })]);
  assert.equal(layer.rooms.get("a").points, null);
  renderer.quality = "balanced";
  layer.update([data({ effect: "cold", rug: { x: 1.5, y: 2.3, scale: 1, raised: true } })]);
  const room = layer.rooms.get("a");
  const positions = () => Array.from(room.points.geometry.attributes.position.array);
  const still = positions();
  layer.animate(5000, false);
  assert.deepEqual(positions(), still);
  layer.animate(5000, true);
  assert.notDeepEqual(positions(), still);
  assert.equal(room.border.material.depthTest, false);
  layer.update([]);
  assert.equal(layer.rooms.size, 0);
  layer.dispose();
});

test("the renderer creates nothing until the card asks for it", () => {
  const renderer = Object.assign(scene(), { setClimate: SceneClimateMethods.prototype.setClimate });
  renderer.setClimate([]);
  assert.equal(renderer.scene.children.length, 0);
  renderer.setClimate([data()]);
  assert.equal(renderer.scene.children.length, 1);
  renderer.setClimate(null);
  assert.equal(renderer.scene.children.length, 0);
});

test("a card without the new options never touches the climate or the camera lock", () => {
  const calls = [];
  const card = Object.create(HomeLifeCard.prototype);
  Object.assign(card, { toggleAttribute() {}, copy: null, wake() {}, renderer: {
    setQuality() {}, setClimate: () => calls.push("climate"), frameTopView: () => calls.push("top"),
    focusRoom: () => calls.push("room"), showWholeHome: () => calls.push("whole") } });
  card.setConfig({ type: "custom:homelife-card" });
  card.room = { apartment: { spaces: [space] } };
  card.updateClimate();
  card.focus = "a";
  card.applyFocus();
  assert.deepEqual(calls, ["room"]);
});

test("switching climate on and off in the editor adds and removes the rugs", () => {
  const rooms = [];
  const card = Object.create(HomeLifeCard.prototype);
  Object.assign(card, { toggleAttribute() {}, wake() {}, drawRoom() {}, applyFocus() {}, renderer: { setQuality() {}, setClimate: (list) => rooms.push(list) },
    room: { apartment: { spaces: [space], furniture: [], furniture_sizes: {} },
      room_sensors: { a: [{ entity_id: "sensor.t", name: "t", device_class: "temperature", state: "22", unit: "°C", updated_at: new Date().toISOString() }] } } });
  card.setConfig({ climate: "auto" });
  assert.equal(rooms.at(-1).length, 1);
  card.setConfig({ climate: "off" });
  assert.deepEqual(rooms.at(-1), []);
  const count = rooms.length;
  card.updateClimate();
  assert.equal(rooms.length, count);
  assert.throws(() => card.setConfig({ view: "up" }));
});

test("a unit change through hass redraws once, also without motion, and disconnecting clears the list", () => {
  let wakes = 0;
  const list = { hidden: false, dataset: {}, items: [], setAttribute() {}, replaceChildren(...items) { this.items = items; } };
  const card = Object.create(HomeLifeCard.prototype);
  Object.assign(card, { wake: () => { wakes++; }, drawWeather() {}, translate() {}, renderer: { setClimate() {} },
    shadowRoot: { querySelector: (selector) => selector === ".climate-list" ? list : null },
    options: { mode: "auto", comfort: {} }, _translatedOnce: true, _lang: "en",
    room: { apartment: { spaces: [space], furniture: [], furniture_sizes: {} },
      room_sensors: { a: [{ entity_id: "sensor.t", name: "t", device_class: "temperature", state: "22", unit: "°C", updated_at: new Date().toISOString() }] } } });
  globalThis.document.createElement = () => ({ getContext: () => context });
  const hass = (temperature) => ({ language: "en", config: { unit_system: { temperature } }, states: {} });
  card.hass = hass("°C");
  assert.equal(wakes, 1);
  card.hass = hass("°C");
  card.updateClimate();
  assert.equal(wakes, 1);
  card.hass = hass("°F");
  assert.equal(wakes, 2);
  assert.match(list.items[0].textContent, /71\.6°F/);
  card.clearClimateList();
  assert.deepEqual([list.hidden, list.items, list.dataset.sig], [true, [], undefined]);
});

test("disconnecting clears the screen reader list", () => {
  let cleared = 0;
  const card = Object.create(HomeLifeCard.prototype);
  const nothing = () => {};
  Object.assign(card, { activityIcons: new Map(), sleepDreams: new Map(), pointers: new Map(), visit: null, endSubscription: nothing, unwatch: nothing,
    visibility: nothing, motion: { removeEventListener: nothing }, resize: { disconnect: nothing }, clearClimateList: () => { cleared++; } });
  globalThis.document.removeEventListener = nothing;
  card.disconnectedCallback();
  assert.equal(cleared, 1);
});

test("a clamped top framing is not mistaken for the viewer's zoom on resize", () => {
  const renderer = Object.assign(new SceneClimateMethods(), { spacesById: new Map([["a", space]]), camera: new THREE.PerspectiveCamera(34, 0.2),
    defaultRadius: 5, targetRadius: 5, setTopView() {} });
  renderer.frameTopView();
  assert.equal(renderer.targetRadius, 5 * 1.65);
  renderer.camera.aspect = 1.6;
  renderer.frameTopView(true);
  assert.equal(renderer.targetRadius, renderer.topFit);
  renderer.targetRadius = renderer.topFit * 0.8;
  renderer.frameTopView(true);
  assert.ok(Math.abs(renderer.targetRadius - renderer.topFit * 0.8) < 1e-9);
});
