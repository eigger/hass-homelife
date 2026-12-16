import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { buildCup } from "../../custom_components/homelife/frontend/scene/cup.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";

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

test("coffee machine is in the editor catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.appliances.includes("coffee_machine"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    assert.notEqual(furnitureIcon("coffee_machine").innerHTML, furnitureIcon("computer").innerHTML);
    assert.notEqual(furnitureIcon("coffee_machine").innerHTML, furnitureIcon("chair").innerHTML);
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("coffee_machine"));
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    assert.ok(copy.furniture_coffee_machine?.trim(), `${lang} name`);
    for (const key of ["act_coffee", ...["brew", "sip"].flatMap((s) => [`act_coffee_${s}`, `thought_coffee_${s}`, `emotion_coffee_${s}`])]) {
      assert.ok(copy[key]?.trim(), `${lang}.${key}`);
    }
  }
});

test("coffee machine model stays in its footprint and toggles cup and steam without allocating", () => {
  const ctx = context();
  const g = new THREE.Group();
  const built = buildFurnitureModel(ctx, g, "coffee_machine", 0.48, 0.42, {});
  assert.equal(built.residentAnchor, undefined);
  const outline = new THREE.Group();
  buildFurnitureModel(context(), outline, "coffee_machine", 0.48, 0.42, { ghost: true });
  const bounds = new THREE.Box3().setFromObject(outline);
  assert.ok(bounds.max.z <= 0.21 + 0.01 && bounds.min.z >= -0.21 - 0.01, "inside the footprint");
  assert.ok(bounds.max.x <= 0.24 + 0.02 && bounds.min.x >= -0.24 - 0.02, "inside the width");
  const hidden = () => {
    const nodes = [];
    g.traverse((node) => { if (node.isGroup && node !== g) nodes.push(node.visible); });
    return nodes;
  };
  assert.deepEqual(hidden(), [false, false], "cup and steam are hidden while idle");
  assert.equal(ctx.breezeFX.length, 3, "steam puffs are registered for animation");
  const count = () => { let n = 0; g.traverse(() => n++); return n; };
  const before = count();
  built.setBrewing(true);
  assert.deepEqual(hidden(), [true, true]);
  assert.equal(count(), before, "no nodes created while brewing");
  built.setBrewing(false);
  assert.deepEqual(hidden(), [false, false]);
});

test("coffee machine ghost has no steam animation entries and everything is disposed with the tree", () => {
  const ctx = context();
  const g = new THREE.Group();
  buildFurnitureModel(ctx, g, "coffee_machine", 0.48, 0.42, { ghost: true });
  assert.equal(ctx.breezeFX.length, 0);
  const ctx2 = context();
  const g2 = new THREE.Group();
  buildFurnitureModel(ctx2, g2, "coffee_machine", 0.48, 0.42, {});
  let disposed = 0;
  g2.traverse((node) => node.material && !ctx2.sharedMaterials.has(node.material) && node.material.addEventListener("dispose", () => disposed++));
  disposeObjectTree(g2, ctx2.sharedMaterials, ctx2.sharedGeometries);
  assert.ok(disposed >= 6, `disposed ${disposed}`);
});

test("one cup model serves the carried cup and the machine", () => {
  const lidded = buildCup();
  const open = buildCup({ lid: false });
  assert.equal(lidded.children.length, open.children.length);
  assert.notEqual(lidded.children.at(-1).material.color.getHexString(), open.children.at(-1).material.color.getHexString());
  const ctx = context();
  const g = new THREE.Group();
  buildFurnitureModel(ctx, g, "coffee_machine", 0.48, 0.42, {});
  const cupColors = [];
  g.traverse((node) => { if (node.material?.color && node.material.color.getHexString() === "84d2d7") cupColors.push(node); });
  assert.ok(cupColors.length >= 2, "the machine's cup is the shared cup");
});

test("labels and thoughts follow the coffee stage", () => {
  const brew = { activity: "coffee", coffee_stage: "brew", needs: {} };
  assert.equal(residentActivityKey(brew), "act_coffee_brew");
  assert.equal(residentThought(brew), "coffee_brew");
  assert.equal(residentActivityKey({ activity: "coffee", coffee_stage: "sip" }), "act_coffee_sip");
  assert.equal(residentThought({ activity: "coffee", coffee_stage: "sip", needs: {} }), "coffee_sip");
  assert.equal(residentActivityKey({ activity: "coffee" }), "act_coffee");
});

test("a stage change is a pose change", () => {
  const a = { id: "a", kind: "person_casual", color: "#fff", activity: "coffee", furniture_kind: "coffee_machine", coffee_stage: "brew", current_room_id: "home", x: 1, y: 1 };
  const first = planResidentUpdates(new Map(), [a]);
  assert.equal(planResidentUpdates(first.next, [{ ...a, coffee_stage: "sip" }]).changes[0].kind, "rebuild");
});

test("coffee stages differ by static pose, and from the computer, even with reduced motion", () => {
  const pose = (options) => {
    const r = rig();
    applyCharacterMotion(r, { motion: false, ...options });
    return [r.head.rotation.x, r.arms[0].rotation.x].map((v) => Math.round(v * 100)).join();
  };
  const brew = pose({ activity: "coffee", coffeeStage: "brew" });
  const sip = pose({ activity: "coffee", coffeeStage: "sip", sitting: true });
  assert.notEqual(brew, sip);
  for (const mode of ["type", "game", "video"]) {
    assert.notEqual(pose({ activity: "computer", computerMode: mode, sitting: true }), sip);
    assert.notEqual(pose({ activity: "computer", computerMode: mode, sitting: true }), brew);
  }
});

test("the carried cup stays visible while walking with coffee, but not an empty-handed brew walk", () => {
  const r = rig();
  r.prop = new THREE.Group();
  applyCharacterMotion(r, { walking: true, activity: "coffee", coffeeStage: "sip", motion: false });
  assert.equal(r.prop.visible, true);
  applyCharacterMotion(r, { walking: true, activity: "read", motion: false });
  assert.equal(r.prop.visible, false);
  applyCharacterMotion(r, { activity: "coffee", coffeeStage: "sip", motion: false });
  assert.equal(r.prop.visible, true);
});
