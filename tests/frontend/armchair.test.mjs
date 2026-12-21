import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { addBlanket } from "../../custom_components/homelife/frontend/scene/characters.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentActivityKey } from "../../custom_components/homelife/frontend/resident-thought.js";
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

const rig = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [{ mesh: new THREE.Mesh(), x: 0 }] });

test("armchair is in the editor catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.furniture.includes("armchair"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    assert.notEqual(furnitureIcon("armchair").innerHTML, furnitureIcon("chair").innerHTML);
    assert.notEqual(furnitureIcon("armchair").innerHTML, furnitureIcon("sofa").innerHTML);
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("armchair"));
  for (const lang of ["en", "ko"]) {
    assert.ok(messages[lang].furniture_armchair?.trim(), `${lang} name`);
    assert.ok(messages[lang].act_doze?.trim(), `${lang} doze`);
  }
  assert.equal(residentActivityKey({ activity: "nap", furniture_kind: "armchair" }), "act_doze");
  assert.equal(residentActivityKey({ activity: "nap", furniture_kind: "bed" }), "act_nap");
});

test("armchair model has one front seat anchor inside its footprint and disposes cleanly", () => {
  const ctx = context();
  const ghost = new THREE.Group();
  const built = buildFurnitureModel(ctx, ghost, "armchair", 0.78, 0.72, { ghost: true });
  assert.equal(built.residentAnchor.yaw, 0);
  assert.equal(built.residentSeats, undefined);
  assert.equal(residentSeatAnchor({ residentAnchor: built.residentAnchor }, 1), built.residentAnchor);
  const bounds = new THREE.Box3().setFromObject(ghost);
  assert.ok(bounds.max.z <= 0.36 + 0.01 && bounds.min.z >= -0.36 - 0.01, "inside the depth");
  assert.ok(bounds.max.x <= 0.39 + 0.01 && bounds.min.x >= -0.39 - 0.01, "inside the width");
  const g = new THREE.Group();
  buildFurnitureModel(ctx, g, "armchair", 0.78, 0.72, {});
  const legs = g.children.find(node => node.isInstancedMesh);
  assert.equal(legs.count, 4);
  assert.ok(legs.castShadow && legs.receiveShadow);
  const owned = new Set([legs]);
  g.traverse(node => {
    if (node.geometry && !ctx.sharedGeometries.has(node.geometry)) owned.add(node.geometry);
  });
  for (const resource of owned) resource.addEventListener("dispose", () => owned.delete(resource));
  disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  assert.equal(owned.size, 0);
});

test("blanket prop shows on a seated lap, hides while walking and is disposed with the resident", () => {
  const group = new THREE.Group();
  group.userData.rig = rig();
  addBlanket(group);
  addBlanket(group);
  assert.equal(group.children.length, 1, "one blanket only");
  const r = group.userData.rig;
  applyCharacterMotion(r, { sitting: true, activity: "sit", reclined: true, motion: false });
  assert.equal(r.blanket.visible, true);
  applyCharacterMotion(r, { walking: true, activity: "sit", motion: false });
  assert.equal(r.blanket.visible, false);
  const pet = new THREE.Group();
  pet.userData.rig = { ...rig(), pet: true };
  addBlanket(pet);
  assert.equal(pet.children.length, 0, "pets get no blanket");
  let disposed = 0;
  const pool = createResourcePool();
  group.traverse((node) => node.material && node.material.addEventListener("dispose", () => disposed++));
  disposeObjectTree(group, pool.sharedMaterials, pool.sharedGeometries);
  assert.equal(disposed, 4);
});

test("the armchair leans back and dozing closes the eyes, unlike a plain chair, even without motion", () => {
  const pose = (options) => {
    const r = rig();
    applyCharacterMotion(r, { sitting: true, motion: false, ...options });
    return [r.head.rotation.x, r.arms[0].rotation.x, r.eyes[0].mesh.scale.y].map((v) => Math.round(v * 100)).join();
  };
  assert.notEqual(pose({ activity: "sit", reclined: true }), pose({ activity: "sit" }));
  assert.notEqual(pose({ activity: "tv", reclined: true }), pose({ activity: "tv" }));
  assert.notEqual(pose({ activity: "read", reclined: true }), pose({ activity: "read" }));
  const doze = pose({ activity: "nap", reclined: true });
  assert.notEqual(doze, pose({ activity: "sit", reclined: true }));
  const r = rig();
  applyCharacterMotion(r, { sitting: true, activity: "nap", reclined: true, motion: false });
  assert.ok(r.eyes[0].mesh.scale.y < 0.2, "eyes closed");
  const standing = rig();
  applyCharacterMotion(standing, { activity: "nap", motion: false });
  assert.equal(standing.eyes[0].mesh.scale.y, 1, "only a seated nap is a doze");
});

test("coping with a blanket and the furniture kind are pose changes", () => {
  const a = { id: "a", kind: "person_casual", color: "#fff", activity: "sit", furniture_kind: "armchair", current_room_id: "home", x: 1, y: 1, coping: null };
  const first = planResidentUpdates(new Map(), [a]);
  assert.equal(planResidentUpdates(first.next, [{ ...a, coping: { axis: "cold", kind: "blanket" } }]).changes[0].kind, "rebuild");
  assert.equal(planResidentUpdates(first.next, [{ ...a, furniture_kind: "chair" }]).changes[0].kind, "rebuild");
});
