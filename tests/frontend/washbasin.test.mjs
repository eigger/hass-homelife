import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { planResidentUpdates, residentVisual } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentSeatAnchor } from "../../custom_components/homelife/frontend/resident-seats.js";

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
const STEPS = ["hands", "face", "teeth", "dry"];

test("washbasin is in the editor catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.appliances.includes("washbasin"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    for (const other of ["bathtub", "washer", "chair", "pet_bowl"]) {
      assert.notEqual(furnitureIcon("washbasin").innerHTML, furnitureIcon(other).innerHTML, other);
    }
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("washbasin"));
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    assert.ok(copy.furniture_washbasin?.trim(), `${lang} name`);
    for (const key of ["act_wash", ...STEPS.flatMap((s) => [`act_wash_${s}`, `thought_wash_${s}`, `emotion_wash_${s}`])]) {
      assert.ok(copy[key]?.trim(), `${lang}.${key}`);
    }
  }
});

test("washbasin model stays in its footprint, has a front anchor facing it and toggles the water without allocating", () => {
  const ctx = context();
  const g = new THREE.Group();
  const built = buildFurnitureModel(ctx, g, "washbasin", 0.48, 0.36, {});
  const outline = new THREE.Group();
  buildFurnitureModel(context(), outline, "washbasin", 0.48, 0.36, { ghost: true });
  const bounds = new THREE.Box3().setFromObject(outline);
  assert.ok(bounds.max.y > 0.75 && bounds.max.y < 1.1, `height ${bounds.max.y}`);
  assert.ok(bounds.max.x <= 0.24 + 0.02 && bounds.min.x >= -0.24 - 0.02, "inside the width");
  assert.ok(bounds.max.z <= 0.18 + 0.02 && bounds.min.z >= -0.18 - 0.02, "inside the depth");
  // The standing spot is in front of the vanity, turned to face it.
  const anchor = residentSeatAnchor({ residentAnchor: built.residentAnchor }, null, false);
  assert.equal(anchor.yaw, Math.PI);
  assert.ok(anchor.z > 0.18 && anchor.y === 0);
  // The water is pre-built and only shown while someone washes.
  assert.equal(ctx.breezeFX.length, 2, "splash puffs are registered for animation");
  const water = g.children.find((node) => node.isGroup && node.children.length === 3);
  assert.ok(water, "water group");
  assert.equal(water.visible, false);
  const count = () => { let n = 0; g.traverse(() => n++); return n; };
  const before = count();
  built.setRunning(true);
  assert.equal(water.visible, true);
  assert.equal(count(), before, "no nodes created while the tap runs");
  built.setRunning(false);
  assert.equal(water.visible, false);
});

test("washbasin ghost registers no animation and everything is disposed with the tree", () => {
  const ghostCtx = context();
  buildFurnitureModel(ghostCtx, new THREE.Group(), "washbasin", 0.48, 0.36, { ghost: true });
  assert.equal(ghostCtx.breezeFX.length, 0);
  const ctx = context();
  const g = new THREE.Group();
  buildFurnitureModel(ctx, g, "washbasin", 0.48, 0.36, {});
  let disposed = 0;
  let geometries = 0;
  g.traverse((node) => {
    if (node.material && !ctx.sharedMaterials.has(node.material)) node.material.addEventListener("dispose", () => disposed++);
    if (node.geometry && !ctx.sharedGeometries.has(node.geometry)) node.geometry.addEventListener("dispose", () => geometries++);
  });
  disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  // The stream and the two splash puffs own their materials; the bowl, tap and stream their geometry.
  assert.ok(disposed >= 3, `materials disposed ${disposed}`);
  assert.ok(geometries >= 8, `geometries disposed ${geometries}`);
});

test("labels and thoughts follow the washing step", () => {
  for (const step of STEPS) {
    const member = { activity: "wash", wash_step: step, needs: {} };
    assert.equal(residentActivityKey(member), `act_wash_${step}`);
    assert.equal(residentThought(member), `wash_${step}`);
  }
  assert.equal(residentActivityKey({ activity: "wash" }), "act_wash");
  assert.equal(residentThought({ activity: "wash", needs: {} }), "wash_hands");
});

test("a step change is a pose change", () => {
  const a = { id: "a", kind: "person_casual", color: "#fff", activity: "wash", furniture_kind: "washbasin", wash_step: "face", current_room_id: "bath", x: 1, y: 1 };
  const first = planResidentUpdates(new Map(), [a]);
  assert.equal(planResidentUpdates(first.next, [{ ...a, wash_step: "teeth" }]).changes[0].kind, "rebuild");
  assert.notEqual(residentVisual(a).pose, residentVisual({ ...a, wash_step: "dry" }).pose);
});

test("the four steps differ by static pose even with reduced motion", () => {
  const pose = (options) => {
    const r = rig();
    applyCharacterMotion(r, { motion: false, ...options });
    return [r.head.rotation.x, r.head.rotation.y, r.arms[0].rotation.x, r.arms[1].rotation.x].map((v) => Math.round(v * 100)).join();
  };
  const poses = STEPS.map((washStep) => pose({ activity: "wash", washStep }));
  assert.equal(new Set(poses).size, 4, poses.join(" | "));
  const idle = pose({ activity: "rest" });
  for (const washStep of STEPS) assert.notEqual(pose({ activity: "wash", washStep }), idle);
  assert.notEqual(poses[2], pose({ activity: "mirror", mirrorStep: "brush" }), "not the hairbrush pose");
  // Hands under the tap hang forward, the face is bent over the bowl, the toothbrush hand is at the mouth.
  const make = (washStep) => { const r = rig(); applyCharacterMotion(r, { activity: "wash", washStep, motion: false }); return r; };
  assert.ok(make("hands").arms[0].rotation.x > -1.2 && make("hands").arms[0].rotation.x < -0.6);
  assert.ok(make("face").head.rotation.x > make("hands").head.rotation.x, "head down for the splash");
  assert.ok(make("face").arms[0].rotation.x < -1.8 && make("face").arms[1].rotation.x < -1.8, "both hands at the face");
  assert.ok(make("teeth").arms[1].rotation.x < -2 && make("teeth").arms[0].rotation.x > -0.5, "one hand at the mouth");
  assert.ok(make("dry").arms[0].rotation.x < -1.5 && make("dry").arms[1].rotation.x < -1.5, "towel held with both hands");
});

test("with motion the washing hands and the brush keep moving", () => {
  const spread = (washStep, joint) => {
    const values = [0, 0.2, 0.4, 0.6, 0.8, 1].map((time) => {
      const r = rig();
      applyCharacterMotion(r, { activity: "wash", washStep, motion: true, time, phase: 0 });
      return r.arms[joint].rotation.x;
    });
    return Math.max(...values) - Math.min(...values);
  };
  assert.ok(spread("hands", 0) > 0.05);
  assert.ok(spread("face", 1) > 0.05);
  assert.ok(spread("teeth", 1) > 0.05);
});

test("the toothbrush and the towel stay in hand while washing and are hidden while walking", () => {
  for (const washStep of ["teeth", "dry"]) {
    const r = rig();
    r.prop = new THREE.Group();
    applyCharacterMotion(r, { activity: "wash", washStep, motion: false });
    assert.equal(r.prop.visible, true);
    applyCharacterMotion(r, { activity: "wash", washStep, walking: true, motion: false });
    assert.equal(r.prop.visible, false);
  }
  const towel = rig();
  towel.prop = new THREE.Group();
  applyCharacterMotion(towel, { activity: "wash", washStep: "dry", motion: false });
  const brush = rig();
  brush.prop = new THREE.Group();
  applyCharacterMotion(brush, { activity: "wash", washStep: "teeth", motion: false });
  assert.notEqual(towel.prop.position.z + towel.prop.position.y, brush.prop.position.z + brush.prop.position.y);
});

test("bathtub water sits below the rim and above the bathing anchor", () => {
  const g = context()._buildFurnitureItem(new THREE.Group(), "bathtub", 0, 0, 1.26, 0.78);
  const shell = g.children.find(child => child.geometry?.type === "LatheGeometry");
  const water = g.children.find(child => child.geometry?.type === "CircleGeometry");
  const rim = new THREE.Box3().setFromObject(shell);
  const surface = new THREE.Box3().setFromObject(water);
  assert.ok(rim.containsBox(surface));
  assert.ok(surface.max.y < rim.max.y);
  assert.ok(surface.min.y > g.userData.residentAnchor.y);
  assert.equal(water.position.z, g.userData.residentAnchor.z);
});
