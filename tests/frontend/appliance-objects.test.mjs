import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS, addDoorLoad } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { applyAppliancePhase, appliancePhase, doorOpen } from "../../custom_components/homelife/frontend/appliance-state.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { FOOD_KINDS, addDish } from "../../custom_components/homelife/frontend/scene/kitchen.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { APPLIANCE_ACTIVITIES, residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = () => new THREE.MeshStandardMaterial();
  ctx.kit = { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), matStainless: mat(), texBlob: new THREE.Texture() };
  ctx.pool = pool;
  ctx.quality = "balanced";
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = pool.sharedMaterials;
  ctx.breezeFX = [];
  for (const m of Object.values(ctx.kit)) if (m.isMaterial) ctx.sharedMaterials.add(m);
  return ctx;
}

const rig = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] });
const KINDS = ["dryer", "dishwasher", "water_purifier"];

test("the phase classifier matches the LG status options and the power switch", () => {
  const table = {
    washer: { prewash: "running", add_drain: "running", detecting: "running", dispensing: "running", spinning: "running", refreshing: "running", drying: "running", steam_softening: "running", rinse_hold: "running", running: "running", end: "done", initial: null, pause: null, reserved: null, error: null, power_off: null, detergent_amount: null, frozen_prevent_running: null },
    dryer: { running: "running", detecting: "running", wrinkle_care: "running", cooling: "running", end: "done", error: null, reserved: null, pause: null, power_off: null, initial: null },
    dishwasher: { rinsing: "running", night_dry: "running", drying: "running", running: "running", end: "done", cancel: null, power_fail: null, pause: null, power_off: null, initial: null, reserved: null, error: null },
  };
  for (const [kind, options] of Object.entries(table)) {
    for (const [state, phase] of Object.entries(options)) assert.equal(appliancePhase("sensor", state), phase, `${kind} ${state}`);
  }
  assert.equal(appliancePhase("switch", "on"), "running");
  assert.equal(appliancePhase("switch", "off"), null);
  for (const state of ["unavailable", "unknown", "", "mystery", undefined, null]) {
    assert.equal(appliancePhase("sensor", state), null, String(state));
    assert.equal(appliancePhase("switch", state), null, String(state));
  }
  assert.equal(appliancePhase("binary_sensor", "on"), null);
  assert.equal(appliancePhase("sensor", " Running "), "running");
});

test("a fridge door is open only when the sensor says so", () => {
  assert.ok(doorOpen("binary_sensor", "on") && doorOpen("binary_sensor", "open"));
  for (const state of ["off", "closed", "unavailable", "unknown", "", undefined]) assert.equal(doorOpen("binary_sensor", state), false, String(state));
  assert.equal(doorOpen("switch", "on"), false);
});

test("the phase drives the status light, the door glass and the load", () => {
  const ctx = context();
  for (const kind of ["dryer", "dishwasher"]) {
    const built = buildFurnitureModel(ctx, new THREE.Group(), kind, 0.5, 0.5, {});
    const target = built.liveTarget;
    assert.equal(target.kind, "appliance", kind);
    assert.equal(target.load.visible, false, "idle at first");
    applyAppliancePhase(target, "running");
    assert.equal(target.load.visible, true);
    assert.ok(target.ledMat.emissiveIntensity > 0);
    assert.ok(target.glassMat.emissiveIntensity > 0);
    const runningLight = target.ledMat.emissive.getHexString();
    applyAppliancePhase(target, "done");
    assert.equal(target.load.visible, false);
    assert.ok(target.ledMat.emissiveIntensity > 0);
    assert.notEqual(target.ledMat.emissive.getHexString(), runningLight);
    applyAppliancePhase(target, null);
    assert.equal(target.ledMat.emissiveIntensity, 0);
    assert.equal(target.glassMat.emissiveIntensity, 0);
  }
  const group = new THREE.Group();
  const load = addDoorLoad(ctx, group, 0.3, 0.3, 0.1);
  assert.equal(load.visible, false);
});

test("the water purifier has no live state and ghosts register no animation", () => {
  const ctx = context();
  const built = buildFurnitureModel(ctx, new THREE.Group(), "water_purifier", 0.2, 0.2, {});
  assert.ok(built.height > 0);
  assert.equal(built.liveTarget, undefined);
  for (const kind of KINDS) assert.ok(PROCEDURAL_FURNITURE_KINDS.includes(kind), kind);
  assert.equal(ctx.breezeFX.length, 0);
});

test("the new objects are in the editor catalog with distinct icons and both languages", () => {
  const kinds = [...KINDS, ...FOOD_KINDS];
  for (const kind of kinds) assert.ok(OBJECT_CATEGORIES[kind === "fruit_basket" ? "props" : "appliances"].includes(kind), kind);
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    const icons = kinds.map((kind) => furnitureIcon(kind).innerHTML);
    assert.equal(new Set(icons).size, kinds.length);
    for (const other of ["washer", "fridge", "air_purifier", "humidifier"]) {
      for (const icon of icons) assert.notEqual(icon, furnitureIcon(other).innerHTML, other);
    }
  } finally {
    delete globalThis.document;
  }
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    for (const meal_kind of FOOD_KINDS) {
      for (const activity of ["cook", "snack"]) assert.ok(copy[residentActivityKey({ activity, meal_kind })]);
    }
    for (const kind of kinds) assert.ok(copy[`furniture_${kind}`]?.trim(), `${lang} ${kind}`);
    for (const key of APPLIANCE_ACTIVITIES) {
      for (const prefix of ["act", "emotion", "thought"]) assert.ok(copy[`${prefix}_${key}`]?.trim(), `${lang}.${prefix}_${key}`);
    }
  }
  assert.deepEqual([...APPLIANCE_ACTIVITIES].sort(), ["fold_laundry", "load_dishwasher", "peek_fridge", "unload_dishes", "unload_laundry", "watch_machine"]);
});

test("labels and thoughts follow the appliance reactions", () => {
  for (const activity of APPLIANCE_ACTIVITIES) {
    assert.equal(residentThought({ activity }), activity);
    assert.equal(residentActivityKey({ activity }), `act_${activity}`);
  }
});

test("leaning toward a machine or reaching into the fridge differs from standing, even without motion", () => {
  const stand = rig();
  applyCharacterMotion(stand, { activity: "rest", motion: false });
  const watch = rig();
  applyCharacterMotion(watch, { activity: "watch_machine", motion: false });
  assert.ok(watch.head.rotation.x > stand.head.rotation.x);
  const peek = rig();
  applyCharacterMotion(peek, { activity: "peek_fridge", motion: false });
  assert.ok(peek.head.rotation.x > stand.head.rotation.x);
  assert.notEqual(peek.arms[1].rotation.x, stand.arms[1].rotation.x);
  assert.equal(watch.arms[1].rotation.x, stand.arms[1].rotation.x);
});

test("dishes stay in both hands on the way to the table and toast appears only once", () => {
  const chef = rig();
  const prop = chef.prop = new THREE.Group();
  const part = (geometry) => prop.add(new THREE.Mesh(geometry));
  const group = new THREE.Group();
  group.userData.rig = chef;
  const toaster = new THREE.Group();
  buildFurnitureModel(context(), toaster, "toaster", 0.3, 0.25, {});
  const renderer = {
    furnitureGroups: new Map([["t", { group: toaster }]]),
    residentGroups: new Map([["a", { group, furnitureId: "t", mealKind: "toaster" }]]),
  };
  addDish(prop, part, "toaster", true);
  prop.userData.dish = "toaster";
  for (const [time, motion, popping] of [[2, true, true], [1, true, false], [1, false, true]]) {
    applyCharacterMotion(chef, { activity: "cook", time, motion });
    updateLeisureEffects(renderer, time, motion);
    assert.equal(toaster.userData.toast.visible, popping);
    if (popping) {
      const toast = toaster.userData.toast;
      assert.ok(toast.position.y > toast.userData.restY && toast.position.y < 0.21);
    }
    assert.equal(prop.children[0].visible, !popping);
    assert.equal(prop.userData.cloth.visible, popping);
  }
  renderer.residentGroups.clear();
  updateLeisureEffects(renderer);
  assert.equal(toaster.userData.toast.visible, false);
  prop.clear();
  prop.userData = { dish: "toaster", served: true };
  addDish(prop, part, "toaster", false);
  for (const time of [0.2, 0.8]) {
    applyCharacterMotion(chef, { activity: "snack", walking: true, time });
    assert.ok(prop.visible);
    assert.deepEqual(chef.arms.map(arm => arm.rotation.x), [-1.1, -1.1]);
  }
});
