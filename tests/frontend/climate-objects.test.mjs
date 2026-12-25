import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS, THERMOMETER_RANGE } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { adaptationLines, residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { ViewObjectMethods } from "../../custom_components/homelife/frontend/view/object-info.js";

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
const KINDS = ["thermometer", "humidifier", "fan"];
const ACTIVITIES = ["clean_air", "warm_floor", "refill_water", "empty_tank"];
const COPING = ["fan", "check_thermometer", "humidifier", "dehumidifier"];

test("the air objects are in the editor catalog with distinct icons and both languages", () => {
  for (const kind of KINDS) assert.ok(OBJECT_CATEGORIES.appliances.includes(kind), kind);
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    const icons = KINDS.map((kind) => furnitureIcon(kind).innerHTML);
    assert.equal(new Set(icons).size, KINDS.length);
    for (const other of ["air_purifier", "air_conditioner", "plant"]) {
      for (const icon of icons) assert.notEqual(icon, furnitureIcon(other).innerHTML, other);
    }
  } finally {
    delete globalThis.document;
  }
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    for (const kind of KINDS) {
      assert.ok(PROCEDURAL_FURNITURE_KINDS.includes(kind));
      assert.ok(copy[`furniture_${kind}`]?.trim(), `${lang} ${kind}`);
    }
    for (const key of ACTIVITIES) {
      for (const prefix of ["act", "emotion", "thought"]) assert.ok(copy[`${prefix}_${key}`]?.trim(), `${lang}.${prefix}_${key}`);
    }
    for (const kind of COPING) {
      assert.ok(copy[`coping_${kind}`] && copy[`emotion_coping_${kind}`] && copy[`thought_coping_${kind}`], kind);
    }
    for (const kind of ["fan", "humidifier", "dehumidifier"]) assert.ok(copy[`adapt_${kind}`], kind);
    assert.ok(copy.readingStale);
  }
});

test("thermometer column follows a usable reading and rests grey at neutral without one", () => {
  const ctx = context();
  const g = new THREE.Group();
  const built = buildFurnitureModel(ctx, g, "thermometer", 0.14, 0.12, {});
  assert.equal(built.liveTarget.kind, "thermometer");
  const parts = g.getObjectByName("wall-fixture").children;
  const tube = parts.find(node => node.geometry?.type === "CylinderGeometry" && node.material.transparent);
  assert.ok(tube && tube.material.opacity < 0.5 && !tube.material.depthWrite);
  const column = parts.find(node => node.geometry?.type === "CylinderGeometry" && node !== tube);
  assert.ok(column, "column");
  ctx.furnitureLiveTargets = new Map([["t", { target: built.liveTarget }]]);
  ctx._roomIsLit = () => true;
  const sync = reading => ctx._syncFurnitureLiveEffects({ bindings: {
    "furniture:t": reading && { domain: "sensor", reading },
  } }, {});
  sync({ value: 30, stale: false });
  assert.equal(column.material.color.getHex(), 0xd9473f);
  const hot = column.scale.y;
  for (const reading of [{ value: null, stale: true }, null]) {
    sync(reading);
    assert.equal(column.material.color.getHex(), 0x9aa1a8);
    assert.ok(column.scale.y < hot);
  }
  const height = (value) => { built.liveTarget.setReading(value); return column.scale.y; };
  assert.ok(height(30) > height(20));
  assert.ok(height(20) > height(5));
  assert.equal(height(null), height(THERMOMETER_RANGE.neutral));
  assert.equal(height(Number.NaN), height(null));
  assert.ok(height(1000) <= height(THERMOMETER_RANGE.max) + 1e-9, "clamped");
});

test("humidifier mist and fan breeze are prebuilt and ghosts register no animation", () => {
  const ctx = context();
  const unit = buildFurnitureModel(ctx, new THREE.Group(), "humidifier", 0.2, 0.2, {});
  assert.equal(unit.liveTarget.kind, "humidifier");
  assert.equal(unit.liveTarget.mist.visible, false);
  const fan = buildFurnitureModel(ctx, new THREE.Group(), "fan", 0.2, 0.2, {});
  assert.equal(fan.liveTarget.breezeGroup.visible, false);
  const ghostCtx = context();
  buildFurnitureModel(ghostCtx, new THREE.Group(), "humidifier", 0.2, 0.2, { ghost: true });
  buildFurnitureModel(ghostCtx, new THREE.Group(), "fan", 0.2, 0.2, { ghost: true });
  assert.equal(ghostCtx.breezeFX.length, 0);
});

test("labels and thoughts follow the new reactions and chores", () => {
  assert.equal(residentActivityKey({ activity: "fresh_air", furniture_kind: "air_purifier" }), "act_clean_air");
  assert.equal(residentActivityKey({ activity: "fresh_air", furniture_kind: null }), "act_fresh_air");
  assert.equal(residentThought({ activity: "fresh_air", furniture_kind: "air_purifier" }), "clean_air");
  assert.equal(residentThought({ activity: "fresh_air" }), "fresh_air");
  for (const activity of ["warm_floor", "refill_water", "empty_tank"]) {
    assert.equal(residentThought({ activity }), activity);
    assert.equal(residentActivityKey({ activity }), `act_${activity}`);
  }
  for (const kind of COPING) assert.equal(residentThought({ coping: { axis: "hot", kind } }), `coping_${kind}`);
  assert.equal(adaptationLines({ prefers: [{ axis: "hot", kind: "fan" }], asks_less: [] }, messages.en).length, 1);
});

test("leaning over a tank differs from standing, even without motion", () => {
  const stand = rig();
  const lean = rig();
  applyCharacterMotion(stand, { activity: "rest", motion: false });
  applyCharacterMotion(lean, { activity: "refill_water", motion: false });
  assert.ok(lean.head.rotation.x > stand.head.rotation.x);
  assert.notEqual(lean.arms[0].rotation.x, stand.arms[0].rotation.x);
  const dump = rig();
  applyCharacterMotion(dump, { activity: "empty_tank", motion: false });
  assert.equal(dump.head.rotation.x, lean.head.rotation.x);
});

test("a thermometer reading too old to show says so; fresh and plain states stay as they were", () => {
  const view = Object.create(ViewObjectMethods.prototype);
  view.copy = { ...messages.en, on: "On" };
  assert.match(view.formatEntityState({ domain: "sensor", state: "22.4", unit: "°C", reading: { value: null, stale: true } }), /outdated/);
  assert.equal(view.formatEntityState({ domain: "sensor", state: "22.4", unit: "°C", reading: { value: 22.4, stale: false } }), "22.4 °C");
  assert.equal(view.formatEntityState({ domain: "sensor", state: "22.4", unit: "°C" }), "22.4 °C");
});

test("a linked feeder or litter box shows one plain word for its state, never the raw one", () => {
  const view = Object.create(ViewObjectMethods.prototype);
  view.copy = messages.en;
  const text = (kind, status, state = "ok") => view.formatEntityState({ domain: "sensor", state, pet: { kind, status } });
  for (const [kind, words] of [["pet_feeder", ["feeding", "food_low", "idle"]], ["litter_box", ["in_use", "cleaning", "full", "ready"]]]) {
    for (const word of words) {
      assert.equal(text(kind, word), messages.en[`${kind}_${word}`]);
      assert.ok(messages.ko[`${kind}_${word}`]);
    }
  }
  for (const status of [null, "rdy", "constructor"]) assert.equal(text("litter_box", status), messages.en.petUnknown);
});

test("both AC models share live climate effects but mount at different heights", () => {
  for (const kind of ["air_conditioner", "wall_air_conditioner"]) {
    assert.ok(OBJECT_CATEGORIES.appliances.includes(kind));
    const ctx = context();
    const g = ctx._buildFurnitureItem(new THREE.Group(), kind, 0, 0, 0.96, 0.27, true, false, undefined, { domain: "climate", state: "cool" });
    const target = g.userData.liveTarget;
    assert.equal(target.kind, "air_conditioner");
    assert.equal(target.breezeGroup.visible, true);
    assert.equal(new THREE.Box3().setFromObject(g).min.y > 1, kind === "wall_air_conditioner");
    ctx.furnitureLiveTargets = new Map([["ac", { target }]]);
    for (const [state, action, visible] of [["cool", "idle", false], ["heat", "heating", true],
      ["heat", "off", false], ["cool", "cooling", true], ["off", null, false]]) {
      const binding = { domain: "climate", state, hvac_action: action };
      ctx._syncFurnitureLiveEffects({ bindings: { "furniture:ac": binding } }, {});
      assert.equal(target.breezeGroup.visible, visible);
    }
  }
});

test("tabletop objects stand above the floor while anchors and shadows stay down", () => {
  for (const kind of ["water_purifier", "coffee_machine", "turntable", "alarm_clock", "game_console",
    "battery_box", "humidifier", "toaster", "rice_cooker", "microwave", "induction", "fruit_basket"]) {
    const g = new THREE.Group();
    const built = buildFurnitureModel(context(), g, kind, 0.36, 0.32);
    const item = g.getObjectByName("tabletop");
    const bottom = new THREE.Box3().setFromObject(item).min.y;
    // The humidifier is tall itself and stands low, so that hands reach its tank (MOT-11).
    assert.ok(bottom >= (kind === "humidifier" ? 0.09 : 0.3) && Math.abs(bottom - item.position.y) < 0.003, kind);
    const stand = g.children.filter(child => child.isMesh && !child.userData.floorShadow);
    assert.equal(stand.length, 5, kind);
    const legs = stand.filter(child => new THREE.Box3().setFromObject(child).min.y < 0.01);
    assert.equal(legs.length, 4, kind);
    for (const leg of legs) {
      const size = new THREE.Box3().setFromObject(leg).getSize(new THREE.Vector3());
      assert.ok(size.x < 0.025 && size.z < 0.025, kind);
    }
    assert.ok(g.children.some(child => child.userData.floorShadow), kind);
    assert.ok(new THREE.Box3().setFromObject(g).min.y < 0.01, kind);
    if (built.residentAnchor) assert.equal(built.residentAnchor.y, 0, kind);
    if (kind === "turntable") assert.equal(g.userData.turntableDisc.parent, item);
    if (kind === "water_purifier") assert.equal(g.userData.waterStream.parent, item);
  }
});
