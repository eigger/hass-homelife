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
import { planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";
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
  for (const m of Object.values(ctx.kit)) if (m.isMaterial) ctx.sharedMaterials.add(m);
  return ctx;
}

const rig = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] });
const STEPS = ["brush", "turn", "straighten"];

test("full-length mirror is in the editor catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.furniture.includes("full_length_mirror"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    assert.notEqual(furnitureIcon("full_length_mirror").innerHTML, furnitureIcon("bookcase").innerHTML);
    assert.notEqual(furnitureIcon("full_length_mirror").innerHTML, furnitureIcon("computer").innerHTML);
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("full_length_mirror"));
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    assert.ok(copy.furniture_full_length_mirror?.trim(), `${lang} name`);
    for (const key of ["act_mirror", ...STEPS.flatMap((s) => [`act_mirror_${s}`, `thought_mirror_${s}`, `emotion_mirror_${s}`])]) {
      assert.ok(copy[key]?.trim(), `${lang}.${key}`);
    }
  }
});

test("mirror model is tall and thin, has a front anchor facing it and a glossy panel, and is disposed with the tree", () => {
  const ctx = context();
  const g = new THREE.Group();
  const built = buildFurnitureModel(ctx, g, "full_length_mirror", 0.36, 0.18, {});
  const outline = new THREE.Group();
  buildFurnitureModel(context(), outline, "full_length_mirror", 0.36, 0.18, { ghost: true });
  const bounds = new THREE.Box3().setFromObject(outline);
  assert.ok(bounds.max.y - bounds.min.y > 1, "tall");
  assert.ok(bounds.max.x - bounds.min.x <= 0.36 + 0.02, `thin ${bounds.min.x} ${bounds.max.x}`);
  assert.ok(bounds.max.z <= 0.09 + 0.01 && bounds.min.z >= -0.09 - 0.01, "inside the footprint");
  // The anchor is the standing spot in front of the glass, turned to face it.
  const anchor = residentSeatAnchor({ residentAnchor: built.residentAnchor }, null, false);
  assert.equal(anchor.yaw, Math.PI);
  assert.ok(anchor.z > 0.09 && anchor.y === 0);
  let glossy = 0;
  g.traverse((node) => { if (node.material?.metalness >= 0.8 && node.material.roughness <= 0.1) glossy++; });
  assert.equal(glossy, 1, "one glossy reflective panel");
  let disposed = 0;
  g.traverse((node) => node.material && !ctx.sharedMaterials.has(node.material) && node.material.addEventListener("dispose", () => disposed++));
  disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  assert.ok(disposed >= 2, `disposed ${disposed}`);
});

test("labels and thoughts follow the grooming step", () => {
  for (const step of STEPS) {
    const member = { activity: "mirror", mirror_step: step, needs: {} };
    assert.equal(residentActivityKey(member), `act_mirror_${step}`);
    assert.equal(residentThought(member), `mirror_${step}`);
  }
  assert.equal(residentActivityKey({ activity: "mirror" }), "act_mirror");
  assert.equal(residentThought({ activity: "mirror", needs: {} }), "mirror_brush");
});

test("a step change is a pose change", () => {
  const a = { id: "a", kind: "person_casual", color: "#fff", activity: "mirror", furniture_kind: "full_length_mirror", mirror_step: "brush", current_room_id: "home", x: 1, y: 1 };
  const first = planResidentUpdates(new Map(), [a]);
  assert.equal(planResidentUpdates(first.next, [{ ...a, mirror_step: "turn" }]).changes[0].kind, "rebuild");
});

test("the three steps differ by static pose even with reduced motion", () => {
  const pose = (options) => {
    const r = rig();
    applyCharacterMotion(r, { motion: false, ...options });
    return [r.head.rotation.x, r.head.rotation.y, r.arms[0].rotation.x, r.arms[1].rotation.x].map((v) => Math.round(v * 100)).join();
  };
  const poses = STEPS.map((mirrorStep) => pose({ activity: "mirror", mirrorStep }));
  assert.equal(new Set(poses).size, 3, poses.join(" | "));
  // None of them is the plain standing or a coffee pose.
  const idle = pose({ activity: "rest" });
  for (const mirrorStep of STEPS) assert.notEqual(pose({ activity: "mirror", mirrorStep }), idle);
  assert.notEqual(poses[0], pose({ activity: "coffee", coffeeStage: "brew" }));
  // The head turn really turns the head; brushing raises the brush hand.
  const turned = rig();
  applyCharacterMotion(turned, { activity: "mirror", mirrorStep: "turn", motion: false });
  assert.ok(Math.abs(turned.head.rotation.y) > 0.4);
  const brushing = rig();
  applyCharacterMotion(brushing, { activity: "mirror", mirrorStep: "brush", motion: false });
  assert.ok(brushing.arms[1].rotation.x < -2);
});

test("with motion the head sweeps both ways during the turn", () => {
  const yaws = [0, 1, 2, 3, 4].map((time) => {
    const r = rig();
    applyCharacterMotion(r, { activity: "mirror", mirrorStep: "turn", motion: true, time, phase: 0 });
    return r.head.rotation.y;
  });
  assert.ok(Math.max(...yaws) > 0.2 && Math.min(...yaws) < -0.2, yaws.join());
});

test("the brush stays in hand while grooming and is hidden while walking", () => {
  const r = rig();
  r.prop = new THREE.Group();
  applyCharacterMotion(r, { activity: "mirror", mirrorStep: "brush", motion: false });
  assert.equal(r.prop.visible, true);
  applyCharacterMotion(r, { activity: "mirror", mirrorStep: "brush", walking: true, motion: false });
  assert.equal(r.prop.visible, false);
});
