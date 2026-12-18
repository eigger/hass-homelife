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
  applyCharacterMotion(rig, { motion: false, ...options });
  return rig;
};

test("pet bed is in the editor catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.props.includes("pet_bed"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    for (const other of ["pet_bowl", "plant", "rug", "bed", "chair"]) {
      assert.notEqual(furnitureIcon("pet_bed").innerHTML, furnitureIcon(other).innerHTML);
    }
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("pet_bed"));
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    assert.ok(copy.furniture_pet_bed?.trim(), `${lang} name`);
    for (const step of ["circle", "curl", "stretch"]) {
      for (const field of ["act", "emotion", "thought"]) assert.ok(copy[`${field}_pet_bed_${step}`]?.trim(), `${lang}.${field}_pet_bed_${step}`);
    }
  }
});

test("bed model is a low cushion inside its footprint with the anchor in the middle of it", () => {
  const outline = new THREE.Group();
  buildFurnitureModel(context(), outline, "pet_bed", 0.42, 0.42, { ghost: true });
  const bounds = new THREE.Box3().setFromObject(outline);
  assert.ok(bounds.max.y < 0.15 && bounds.max.y > 0.05, `low ${bounds.max.y}`);
  assert.ok(bounds.max.x <= 0.21 + 0.01 && bounds.min.x >= -0.21 - 0.01, "inside the width");
  assert.ok(bounds.max.z <= 0.21 + 0.01 && bounds.min.z >= -0.21 - 0.01, "inside the depth");
  const built = buildFurnitureModel(context(), new THREE.Group(), "pet_bed", 0.42, 0.42, {});
  const anchor = residentSeatAnchor({ residentAnchor: built.residentAnchor }, null, true);
  assert.equal(anchor.x, 0);
  assert.equal(anchor.z, 0, "the pet curls up in the middle");
  assert.ok(anchor.y > 0.03 && anchor.y <= built.height + 0.02, "on top of the cushion");
});

test("the bed has a raised rim around a soft middle, and is disposed with its tree", () => {
  const ctx = context();
  const g = new THREE.Group();
  buildFurnitureModel(ctx, g, "pet_bed", 0.42, 0.42, {});
  const rims = [];
  g.traverse((node) => { if (node.geometry?.type === "TorusGeometry") rims.push(node); });
  assert.equal(rims.length, 1, "one plump rim");
  let disposed = 0;
  g.traverse((node) => node.material && !ctx.sharedMaterials.has(node.material) && node.material.addEventListener("dispose", () => disposed++));
  let geometries = 0;
  g.traverse((node) => node.geometry && !ctx.sharedGeometries.has(node.geometry) && node.geometry.addEventListener("dispose", () => geometries++));
  disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  // Its fabrics come from the shared pool, so only the geometries are the model's own to free.
  assert.equal(disposed, 0, "no private materials left behind");
  assert.ok(geometries >= 3, `geometries ${geometries}`);
});

test("circling, curling up and stretching are three different poses, even with reduced motion", () => {
  const keys = {
    circle: key(pose({ activity: "sleep", petBedStep: "circle" })),
    curl: key(pose({ activity: "sleep", sleeping: true, petBedStep: "curl" })),
    stretch: key(pose({ activity: "rest", petBedStep: "stretch" })),
    idle: key(pose({ activity: "rest" })),
  };
  assert.equal(new Set(Object.values(keys)).size, 4, JSON.stringify(keys));
  // The curl is the usual sleeping pose; the others are not curled.
  assert.equal(keys.curl, key(pose({ activity: "sleep", sleeping: true })));
  const stretch = pose({ activity: "rest", petBedStep: "stretch" });
  assert.ok(stretch.legs[0].rotation.x < -0.8 && stretch.legs[1].rotation.x < -0.8, "front legs forward");
  assert.ok(stretch.legs[2].rotation.x > -0.2, "back legs stay");
  assert.ok(stretch.petPose.body.rotation.x > 0.25, "back raised, front down");
  assert.ok(stretch.petPose.head.position.y < 0.218 && stretch.petPose.head.rotation.x > 0.4, "head low");
  const circle = pose({ activity: "sleep", petBedStep: "circle" });
  assert.ok(Math.abs(circle.petPose.body.rotation.y) > 0.3, "body mid-turn");
  assert.ok(Math.abs(circle.petPose.head.rotation.y) > 0.5, "looking round");
  assert.equal(circle.petPose.tailPivot.visible, true, "the tail is up while turning");
});

test("with motion the circle sweeps and the stretch breathes", () => {
  const sample = (options) => [0, 0.3, 0.6, 0.9, 1.2].map((time) => {
    const rig = pet();
    applyCharacterMotion(rig, { motion: true, time, phase: 0, ...options });
    return rig;
  });
  const turns = sample({ activity: "sleep", petBedStep: "circle" }).map((rig) => rig.petPose.body.rotation.y);
  assert.ok(Math.max(...turns) - Math.min(...turns) > 0.5, turns.join());
  const breaths = sample({ activity: "rest", petBedStep: "stretch" }).map((rig) => rig.petPose.body.rotation.x);
  assert.ok(Math.max(...breaths) - Math.min(...breaths) > 0.02 && breaths.every((x) => x > 0.25));
});

test("steps never apply while walking, focused, or curled, and are undone afterwards", () => {
  for (const options of [{ walking: true }, { focused: true }, { sleeping: true }]) {
    const rig = pet();
    applyCharacterMotion(rig, { activity: "sleep", petBedStep: "stretch", motion: false, ...options });
    assert.ok(rig.petPose.body.rotation.x === 0, JSON.stringify(options));
    applyCharacterMotion(rig, { activity: "sleep", petBedStep: "circle", motion: false, ...options });
    assert.equal(rig.petPose.body.rotation.y, 0, JSON.stringify(options));
  }
  const rig = pet();
  applyCharacterMotion(rig, { activity: "rest", petBedStep: "stretch", motion: false });
  applyCharacterMotion(rig, { activity: "rest", motion: false });
  assert.equal(key(rig), key(pose({ activity: "rest" })), "back to the standing pose");
  // A person is never posed by a pet step.
  const person = { legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] };
  assert.doesNotThrow(() => applyCharacterMotion(person, { activity: "rest", petBedStep: "stretch", motion: false }));
  assert.equal(person.legs[0].rotation.x, 0);
});

test("labels and thoughts name each step, and steps change the pose key so the pet is rebuilt", () => {
  for (const step of ["circle", "curl", "stretch"]) {
    assert.equal(residentActivityKey({ activity: "sleep", pet_bed_step: step }), `act_pet_bed_${step}`);
    assert.equal(residentThought({ activity: "sleep", pet_bed_step: step, needs: { energy: 10, hunger: 90, fun: 90 } }), `pet_bed_${step}`);
  }
  assert.equal(residentActivityKey({ activity: "sleep" }), "act_sleep");
  assert.equal(residentThought({ activity: "sleep", needs: { energy: 10, hunger: 90, fun: 90 } }), "sleepy");
  const cat = { id: "c", kind: "cat", color: "#fff", activity: "sleep", furniture_kind: "pet_bed", pet_bed_step: "circle", current_room_id: "home", x: 1, y: 1 };
  const first = planResidentUpdates(new Map(), [cat]);
  assert.equal(planResidentUpdates(first.next, [cat]).changes.length, 0);
  assert.equal(planResidentUpdates(first.next, [{ ...cat, pet_bed_step: "curl" }]).changes[0].kind, "rebuild");
  const second = planResidentUpdates(new Map(), [{ ...cat, pet_bed_step: "curl" }]);
  assert.equal(planResidentUpdates(second.next, [{ ...cat, activity: "rest", pet_bed_step: "stretch" }]).changes[0].kind, "rebuild");
});


test("dog cushion has a model, catalog entry, and localized resting thoughts", () => {
  assert.ok(OBJECT_CATEGORIES.props.includes("dog_cushion"));
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("dog_cushion"));
  for (const lang of ["en", "ko"]) {
    for (const key of ["furniture_dog_cushion", "act_dog_cushion", "emotion_dog_cushion", "thought_dog_cushion"]) assert.ok(messages[lang][key]);
  }
  const member = { activity: "play", furniture_kind: "dog_cushion" };
  assert.equal(residentActivityKey(member), "act_dog_cushion");
  assert.equal(residentThought(member), "dog_cushion");
  const first = planResidentUpdates(new Map(), [{ ...member, id: "dog" }]);
  assert.equal(planResidentUpdates(first.next, [{ id: "dog", activity: "play" }]).changes[0].kind, "rebuild");
});

test("cat props have models, localized steps and distinct poses", () => {
  for (const kind of ["cat_wand", "scratching_post", "cardboard_box"]) {
    assert.ok(OBJECT_CATEGORIES.props.includes(kind));
    assert.ok(PROCEDURAL_FURNITURE_KINDS.includes(kind));
    const model = buildFurnitureModel(context(), new THREE.Group(), kind, 0.42, 0.42, {});
    assert.ok(model.residentAnchor);
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`furniture_${kind}`]);
  }
  for (const [kind, steps] of [["scratching_post", ["scratch", "stretch"]], ["cardboard_box", ["hide", "peek"]]]) {
    for (const step of steps) {
      const member = { furniture_kind: kind, cat_prop_step: step };
      assert.equal(residentActivityKey(member), `act_cat_prop_${step}`);
      assert.equal(residentThought(member), `cat_prop_${step}`);
      for (const lang of ["en", "ko"]) for (const field of ["act", "emotion", "thought"]) assert.ok(messages[lang][`${field}_cat_prop_${step}`]);
    }
  }
  assert.notEqual(key(pose({ catTreeStep: "scratch" })), key(pose({ catTreeStep: "stretch" })));
});

test("paired pet poses override cushion rest and refresh on partner changes", () => {
  for (const step of ["wave", "pounce", "stroke", "nuzzle"]) {
    const member = { id: "a", activity: "play", pet_step: step, pet_partner_id: "b",
      furniture_kind: ["wave", "pounce"].includes(step) ? "cat_wand" : "dog_cushion" };
    assert.equal(residentActivityKey(member), `act_pet_${step}`);
    assert.equal(residentThought(member), `pet_${step}`);
    for (const lang of ["en", "ko"]) for (const field of ["act", "emotion", "thought"]) assert.ok(messages[lang][`${field}_pet_${step}`]);
    const first = planResidentUpdates(new Map(), [member]);
    assert.equal(planResidentUpdates(first.next, [{ ...member, pet_partner_id: "c" }]).changes[0].kind, "rebuild");
  }
});
