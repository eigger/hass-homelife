import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS, CAT_TREE_PLATFORMS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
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

// A pet rig with four legs (front pair first) and the parts the pet poses move.
const pet = () => {
  const head = new THREE.Group();
  head.position.set(0, 0.218, 0.072);
  return {
    pet: true, arms: [], eyes: [], head: null,
    legs: [0, 1, 2, 3].map(() => { const leg = new THREE.Group(); leg.position.y = 0.068; return leg; }),
    petPose: { body: new THREE.Group(), head, tailPivot: new THREE.Group(), tuckedTail: new THREE.Group(), fox: false },
  };
};
const key = (rig) => [
  ...rig.legs.map((leg) => leg.rotation.x),
  rig.petPose.body.rotation.x, rig.petPose.body.rotation.y, rig.petPose.body.position.y,
  rig.petPose.head.rotation.x, rig.petPose.head.rotation.y, rig.petPose.head.position.y,
].map((v) => Math.round(v * 100)).join();
const pose = (options) => {
  const rig = pet();
  applyCharacterMotion(rig, { motion: false, activity: "play", ...options });
  return rig;
};
const STEPS = ["climb", "perch", "descend"];

test("cat tree is in the editor catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.props.includes("cat_tree"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    for (const other of ["pet_bed", "pet_bowl", "plant", "bookcase", "chair"]) {
      assert.notEqual(furnitureIcon("cat_tree").innerHTML, furnitureIcon(other).innerHTML);
    }
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("cat_tree"));
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    assert.ok(copy.furniture_cat_tree?.trim(), `${lang} name`);
    for (const step of STEPS) {
      for (const field of ["act", "emotion", "thought"]) assert.ok(copy[`${field}_cat_tree_${step}`]?.trim(), `${lang}.${field}_cat_tree_${step}`);
    }
  }
});

test("tree model is tall with a small footprint and an anchor on each platform at its height", () => {
  const outline = new THREE.Group();
  buildFurnitureModel(context(), outline, "cat_tree", 0.36, 0.36, { ghost: true });
  const bounds = new THREE.Box3().setFromObject(outline);
  assert.ok(bounds.max.y > 0.8 && bounds.max.y < 1.2, `tall ${bounds.max.y}`);
  assert.ok(bounds.max.x <= 0.18 + 0.01 && bounds.min.x >= -0.18 - 0.01, "inside the width");
  assert.ok(bounds.max.z <= 0.18 + 0.01 && bounds.min.z >= -0.18 - 0.01, "inside the depth");
  const built = buildFurnitureModel(context(), new THREE.Group(), "cat_tree", 0.36, 0.36, {});
  const userData = { residentAnchor: built.residentAnchor, residentSeats: built.residentSeats };
  const middle = residentSeatAnchor(userData, 0, false);
  const top = residentSeatAnchor(userData, 1, false);
  assert.ok(Math.abs(middle.y - CAT_TREE_PLATFORMS.middle) < 0.02, "middle platform height");
  assert.ok(Math.abs(top.y - CAT_TREE_PLATFORMS.top) < 0.02, "top platform height");
  assert.ok(top.y - middle.y > 0.3, "a clear step between the platforms");
  assert.equal(built.residentAnchor.y, top.y, "the single anchor is the lookout");
  for (const anchor of [middle, top]) assert.ok(Math.abs(anchor.x) <= 0.18 && Math.abs(anchor.z) <= 0.18, "within the footprint");
});

test("the tree has a scratching post and two platforms, and is disposed with its tree", () => {
  const ctx = context();
  const g = new THREE.Group();
  buildFurnitureModel(ctx, g, "cat_tree", 0.36, 0.36, {});
  const posts = [];
  g.traverse((node) => { if (node.geometry?.type === "CylinderGeometry" && node.geometry.parameters.height > 0.5) posts.push(node); });
  assert.equal(posts.length, 1, "one tall scratching post");
  let privateMaterials = 0;
  g.traverse((node) => node.material && !ctx.sharedMaterials.has(node.material) && node.material.addEventListener("dispose", () => privateMaterials++));
  let geometries = 0;
  g.traverse((node) => node.geometry && !ctx.sharedGeometries.has(node.geometry) && node.geometry.addEventListener("dispose", () => geometries++));
  const meshes = [];
  g.traverse((node) => node.geometry && meshes.push(node));
  disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  assert.ok(geometries >= 6, `geometries ${geometries}`);
  assert.ok(privateMaterials <= meshes.length);
});

test("climbing, perching and coming down are three different poses, even with reduced motion", () => {
  const keys = {
    climb: key(pose({ catTreeStep: "climb" })),
    perch: key(pose({ catTreeStep: "perch" })),
    descend: key(pose({ catTreeStep: "descend" })),
    idle: key(pose({})),
    stretch: key(pose({ activity: "rest", petBedStep: "stretch" })),
  };
  assert.equal(new Set(Object.values(keys)).size, 5, JSON.stringify(keys));
  const climb = pose({ catTreeStep: "climb" });
  assert.ok(climb.legs[0].rotation.x < -1 && climb.legs[1].rotation.x < -1, "front paws up");
  assert.ok(climb.petPose.body.rotation.x < -0.3, "stretched upward, nose up");
  assert.ok(climb.petPose.head.rotation.x < -0.3, "looking up");
  const perch = pose({ catTreeStep: "perch" });
  assert.ok(perch.legs[2].rotation.x < -0.5 && perch.legs[0].rotation.x === 0, "sitting upright");
  assert.ok(Math.abs(perch.petPose.head.rotation.y) > 0.4, "head turned to look round");
  const descend = pose({ catTreeStep: "descend" });
  assert.ok(descend.petPose.body.rotation.x > 0.4, "nose down");
  assert.ok(descend.petPose.head.rotation.x > 0.7 && descend.petPose.head.position.y < 0.218, "head down");
  assert.ok(descend.legs[0].rotation.x < 0 && descend.legs[0].rotation.x > climb.legs[0].rotation.x, "front paws lower than the climb");
});

test("with motion the perch looks round and the climb scrambles", () => {
  const sample = (options) => [0, 0.7, 1.4, 2.1, 2.8].map((time) => {
    const rig = pet();
    applyCharacterMotion(rig, { motion: true, time, phase: 0, activity: "play", ...options });
    return rig;
  });
  const looks = sample({ catTreeStep: "perch" }).map((rig) => rig.petPose.head.rotation.y);
  assert.ok(Math.max(...looks) - Math.min(...looks) > 0.8, looks.join());
  const paws = sample({ catTreeStep: "climb" }).map((rig) => rig.legs[0].rotation.x);
  assert.ok(Math.max(...paws) - Math.min(...paws) > 0.1, paws.join());
});

test("steps never apply while walking, focused, or asleep, and are undone afterwards", () => {
  for (const options of [{ walking: true }, { focused: true }, { sleeping: true }]) {
    for (const step of STEPS) {
      const rig = pet();
      applyCharacterMotion(rig, { activity: "play", catTreeStep: step, motion: false, ...options });
      assert.equal(rig.petPose.body.rotation.x, 0, JSON.stringify([options, step]));
    }
  }
  const rig = pet();
  applyCharacterMotion(rig, { activity: "play", catTreeStep: "perch", motion: false });
  applyCharacterMotion(rig, { activity: "play", motion: false });
  assert.equal(key(rig), key(pose({})), "back to the standing pose");
  const person = { legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] };
  assert.doesNotThrow(() => applyCharacterMotion(person, { activity: "play", catTreeStep: "climb", motion: false }));
  assert.equal(person.legs[0].rotation.x, 0);
});

test("labels and thoughts name each step, and steps change the pose key so the cat is rebuilt", () => {
  for (const step of STEPS) {
    assert.equal(residentActivityKey({ activity: "play", cat_tree_step: step }), `act_cat_tree_${step}`);
    assert.equal(residentThought({ activity: "play", cat_tree_step: step, needs: { energy: 10, hunger: 90, fun: 90 } }), `cat_tree_${step}`);
  }
  assert.equal(residentActivityKey({ activity: "play" }), "act_play");
  const cat = { id: "c", kind: "cat", color: "#fff", activity: "play", furniture_id: "t", furniture_kind: "cat_tree", cat_tree_step: "climb", current_room_id: "home", x: 1, y: 1 };
  const first = planResidentUpdates(new Map(), [cat]);
  assert.equal(planResidentUpdates(first.next, [cat]).changes.length, 0);
  for (const step of ["perch", "descend"]) {
    const before = planResidentUpdates(new Map(), [{ ...cat, cat_tree_step: step === "perch" ? "climb" : "perch" }]);
    assert.equal(planResidentUpdates(before.next, [{ ...cat, cat_tree_step: step }]).changes[0].kind, "rebuild");
  }
});
