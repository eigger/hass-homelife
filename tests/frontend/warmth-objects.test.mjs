import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { isFloorCovering, furniturePlacementError } from "../../custom_components/homelife/frontend/scene/shared.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { adaptationLines, residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";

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
  ctx.pulseFX = [];
  for (const m of Object.values(ctx.kit)) if (m.isMaterial) ctx.sharedMaterials.add(m);
  return ctx;
}

const rig = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] });
const KINDS = ["circulator", "heater", "electric_blanket", "charging_station"];
const ACTIVITIES = ["warm_hands", "charge"];
const COPING = ["heater", "electric_blanket"];

test("the warmth objects are in the editor catalog with distinct icons and both languages", () => {
  for (const kind of KINDS) assert.ok(OBJECT_CATEGORIES.appliances.includes(kind), kind);
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    const icons = KINDS.map((kind) => furnitureIcon(kind).innerHTML);
    assert.equal(new Set(icons).size, KINDS.length);
    for (const other of ["fan", "air_conditioner", "air_purifier", "humidifier", "rug", "bed"]) {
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
      assert.ok(copy[`coping_${kind}`] && copy[`emotion_coping_${kind}`] && copy[`thought_coping_${kind}`] && copy[`adapt_${kind}`], `${lang} ${kind}`);
    }
  }
});

test("every warmth model builds, ghosts register no animation and nothing starts lit", () => {
  const ctx = context();
  for (const kind of KINDS) {
    const built = buildFurnitureModel(ctx, new THREE.Group(), kind, 0.4, 0.4, {});
    assert.ok(built, kind);
    assert.ok(built.residentAnchor, kind);
  }
  const heater = buildFurnitureModel(ctx, new THREE.Group(), "heater", 0.4, 0.4, {});
  assert.equal(heater.liveTarget.kind, "heater");
  const circulator = buildFurnitureModel(ctx, new THREE.Group(), "circulator", 0.4, 0.4, {});
  assert.equal(circulator.liveTarget.kind, "fan");
  assert.equal(circulator.liveTarget.breezeGroup.visible, false);
  const ghostCtx = context();
  for (const kind of KINDS) buildFurnitureModel(ghostCtx, new THREE.Group(), kind, 0.4, 0.4, { ghost: true });
  assert.equal(ghostCtx.breezeFX.length, 0);
  assert.equal(ghostCtx.pulseFX.length, 0);
});

test("a heater and an electric blanket glow only while switched on", () => {
  const ctx = context();
  const find = (group, predicate) => { let found = null; group.traverse((node) => { if (!found && node.isMesh && predicate(node)) found = node; }); return found; };
  const heaterGroup = new THREE.Group();
  const heater = buildFurnitureModel(ctx, heaterGroup, "heater", 0.4, 0.4, {});
  const element = find(heaterGroup, (node) => node.material?.emissive && node.material.color.getHexString() === "6b6b6b");
  assert.ok(element, "element");
  assert.equal(element.material.emissiveIntensity, 0);
  heater.liveTarget.setOn(true);
  assert.ok(element.material.emissiveIntensity > 0.5);
  heater.liveTarget.setOn(false);
  assert.equal(element.material.emissiveIntensity, 0);

  const blanketGroup = new THREE.Group();
  const blanket = buildFurnitureModel(ctx, blanketGroup, "electric_blanket", 0.78, 0.9, {});
  const pad = find(blanketGroup, (node) => node.material?.emissive && node.material.roughness === 0.92);
  assert.ok(pad, "pad");
  assert.equal(pad.material.emissiveIntensity, 0);
  blanket.liveTarget.setOn(true);
  assert.ok(pad.material.emissiveIntensity > 0);
  blanket.liveTarget.setOn(false);
  assert.equal(pad.material.emissiveIntensity, 0);
  // A pet curls up on the pad, at its height.
  assert.ok(blanket.residentAnchor.y > 0.2);
});

test("a charging station's light pulses only while a robot charges", () => {
  const ctx = context();
  const station = buildFurnitureModel(ctx, new THREE.Group(), "charging_station", 0.36, 0.36, {});
  assert.equal(station.liveTarget, null);
  assert.equal(ctx.pulseFX.length, 1);
  const [fx] = ctx.pulseFX;
  assert.equal(fx.active, false);
  assert.equal(fx.mat.emissiveIntensity, 0);
  station.setCharging(true);
  assert.equal(fx.active, true);
  assert.ok(fx.mat.emissiveIntensity > 0);
  station.setCharging(false);
  assert.equal(fx.active, false);
  assert.equal(fx.mat.emissiveIntensity, 0);
});

test("an electric blanket is a floor covering layer that only meets other blankets", () => {
  assert.ok(isFloorCovering("electric_blanket"));
  const world = {
    spaces: [{ id: "home", x: 0, y: 0, width: 3, height: 3 }],
    furniture_sizes: { bed: [28, 42], electric_blanket: [26, 30], rug: [40, 33], chair: [22, 22] },
    furniture: [{ id: "bed0", kind: "bed", room_id: "home", x: 50, y: 50 }, { id: "rug0", kind: "rug", room_id: "home", x: 50, y: 50 }],
    rotations: {},
  };
  const draft = (kind, objectId) => ({ roomId: "home", kind, x: 50, y: 50, rotation: 0, objectId });
  assert.equal(furniturePlacementError(world, draft("electric_blanket"), null), null);
  assert.equal(furniturePlacementError(world, draft("chair"), null), "furniture_overlaps");
  world.furniture.push({ id: "blanket0", kind: "electric_blanket", room_id: "home", x: 50, y: 50 });
  assert.equal(furniturePlacementError(world, draft("electric_blanket"), null), "furniture_overlaps");
  assert.equal(furniturePlacementError(world, draft("electric_blanket", "blanket0"), null), null);
});

test("labels and thoughts follow the warmth reactions", () => {
  for (const activity of ACTIVITIES) {
    assert.equal(residentThought({ activity }), activity);
    assert.equal(residentActivityKey({ activity }), `act_${activity}`);
  }
  // A robot on its station is charging however low its energy is.
  assert.equal(residentThought({ activity: "charge", needs: { energy: 5 } }), "charge");
  for (const kind of COPING) {
    assert.equal(residentThought({ coping: { axis: "cold", kind } }), `coping_${kind}`);
    assert.equal(residentActivityKey({ coping: { axis: "cold", kind } }), `coping_${kind}`);
    assert.equal(adaptationLines({ prefers: [{ axis: "cold", kind }], asks_less: [] }, messages.en).length, 1);
  }
});

test("warming hands differs from standing, even without motion", () => {
  const stand = rig();
  const warm = rig();
  applyCharacterMotion(stand, { activity: "rest", motion: false });
  applyCharacterMotion(warm, { activity: "warm_hands", motion: false });
  assert.ok(warm.head.rotation.x > stand.head.rotation.x);
  assert.notEqual(warm.arms[0].rotation.x, stand.arms[0].rotation.x);
  assert.notEqual(warm.arms[1].rotation.x, stand.arms[1].rotation.x);
});
