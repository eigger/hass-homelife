import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { bowlFraction } from "../../custom_components/homelife/frontend/scene/room.js";
import { liveStateSignature, structureSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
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

const person = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] });
const pet = () => {
  const head = new THREE.Group();
  head.position.set(0, 0.218, 0.072);
  return {
    pet: true, legs: [], arms: [], eyes: [], head: null,
    petPose: { body: new THREE.Group(), head, tailPivot: new THREE.Group(), tuckedTail: new THREE.Group(), fox: false },
  };
};
// The food mound is the one mesh with its own (unshared) material in the bowl.
function foodOf(group) {
  let food = null;
  group.traverse((node) => { if (node.isMesh && node.material?.color?.getHexString() === "a2663a") food = node; });
  return food;
}

test("pet bowl is in the editor catalog with an icon and both languages", () => {
  assert.ok(Object.values(OBJECT_CATEGORIES).some((kinds) => kinds.includes("pet_bowl")));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    for (const other of ["coffee_machine", "plant", "rug", "chair"]) {
      assert.notEqual(furnitureIcon("pet_bowl").innerHTML, furnitureIcon(other).innerHTML);
    }
    assert.notEqual(furnitureIcon("pet_bowl").innerHTML, furnitureIcon("chair").innerHTML, "not the fallback icon");
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("pet_bowl"));
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    assert.ok(copy.furniture_pet_bowl?.trim(), `${lang} name`);
    for (const key of ["act_eat_bowl", "act_refill_bowl", "emotion_eat_bowl", "thought_eat_bowl", "emotion_refill_bowl", "thought_refill_bowl"]) {
      assert.ok(copy[key]?.trim(), `${lang}.${key}`);
    }
  }
});

test("bowl model is small, stays inside its footprint and has a front anchor facing it", () => {
  const outline = new THREE.Group();
  buildFurnitureModel(context(), outline, "pet_bowl", 0.3, 0.24, { ghost: true });
  const bounds = new THREE.Box3().setFromObject(outline);
  assert.ok(bounds.max.y < 0.15, `low ${bounds.max.y}`);
  assert.ok(bounds.max.x <= 0.15 + 0.01 && bounds.min.x >= -0.15 - 0.01, "inside the width");
  assert.ok(bounds.max.z <= 0.12 + 0.01 && bounds.min.z >= -0.12 - 0.01, "inside the depth");
  const built = buildFurnitureModel(context(), new THREE.Group(), "pet_bowl", 0.3, 0.24, {});
  const anchor = residentSeatAnchor({ residentAnchor: built.residentAnchor }, null, false);
  assert.equal(anchor.yaw, Math.PI);
  assert.ok(anchor.z > 0.12 && anchor.y === 0);
});

test("the food mound follows the level, hides when empty and allocates nothing", () => {
  const ctx = context();
  const g = new THREE.Group();
  const built = buildFurnitureModel(ctx, g, "pet_bowl", 0.3, 0.24, {});
  const food = foodOf(g);
  assert.ok(food, "the mound exists");
  const count = () => { let n = 0; g.traverse(() => n++); return n; };
  const nodes = count();
  built.setLevel(1);
  const full = { height: food.scale.y, top: food.position.y + food.scale.y / 2 };
  assert.equal(food.visible, true);
  built.setLevel(0.5);
  assert.ok(food.visible && food.scale.y < full.height, "half is lower");
  assert.ok(food.position.y + food.scale.y / 2 < full.top);
  built.setLevel(0.1);
  assert.ok(food.visible && food.scale.y < full.height / 2);
  built.setLevel(0);
  assert.equal(food.visible, false, "an empty bowl shows no food");
  built.setLevel(0.8);
  assert.equal(food.visible, true);
  // The base of the mound never sinks below the dish floor, however low the level.
  for (const level of [0.02, 0.05, 0.3, 1]) {
    built.setLevel(level);
    assert.ok(food.position.y - food.scale.y / 2 >= 0.012, `base at ${level}`);
  }
  // Junk levels mean a full bowl (no data) or an empty one, never NaN scales.
  built.setLevel(undefined);
  assert.ok(Number.isFinite(food.scale.y) && food.visible);
  built.setLevel(-3);
  assert.equal(food.visible, false);
  assert.equal(count(), nodes, "no nodes created while the level changes");
});

test("the bowl and its food are disposed with the model tree", () => {
  const ctx = context();
  const g = new THREE.Group();
  buildFurnitureModel(ctx, g, "pet_bowl", 0.3, 0.24, {});
  let disposed = 0;
  g.traverse((node) => node.material && !ctx.sharedMaterials.has(node.material) && node.material.addEventListener("dispose", () => disposed++));
  let geometries = 0;
  g.traverse((node) => node.geometry && !ctx.sharedGeometries.has(node.geometry) && node.geometry.addEventListener("dispose", () => geometries++));
  disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  assert.ok(disposed >= 2, `materials ${disposed}`);
  assert.ok(geometries >= 3, `geometries ${geometries}`);
});

test("saved levels reach the bowls: a missing level is full, and each bowl has its own", () => {
  assert.equal(bowlFraction({ bowls: { a: 40 } }, "a"), 0.4);
  assert.equal(bowlFraction({ bowls: { a: 40 } }, "b"), 1);
  assert.equal(bowlFraction({}, "a"), 1);
  assert.equal(bowlFraction({ bowls: { a: 0 } }, "a"), 0);
  assert.equal(bowlFraction({ bowls: { a: 400 } }, "a"), 1);
  assert.equal(bowlFraction({ bowls: { a: "x" } }, "a"), 1);
  // The renderer pushes the levels into the model of every bowl that has a setter.
  const ctx = context();
  const seen = new Map();
  ctx.furnitureGroups = new Map([
    ["a", { group: { userData: { setLevel: (v) => seen.set("a", v) } } }],
    ["b", { group: { userData: { setLevel: (v) => seen.set("b", v) } } }],
    ["chair", { group: { userData: {} } }],
  ]);
  ctx._syncBowls({ bowls: { a: 25 } });
  assert.deepEqual([...seen], [["a", 0.25], ["b", 1]]);
});

test("a level change is a live change, not a rebuild of the room", () => {
  const room = (bowls) => ({
    apartment: { spaces: [], doors: [], openings: [], furniture: [{ id: "a", kind: "pet_bowl" }], furniture_sizes: {}, rotations: {}, lights: [], bowls },
    onboarding: { state: "done" },
  });
  assert.equal(structureSignature(room({})), structureSignature(room({ a: 10 })));
  assert.notEqual(liveStateSignature(room({})), liveStateSignature(room({ a: 10 })));
  assert.equal(liveStateSignature(room({ a: 10 })), liveStateSignature(room({ a: 10 })));
});

test("labels and thoughts name the meal and the refill, even for a hungry pet", () => {
  for (const activity of ["eat_bowl", "refill_bowl"]) {
    assert.equal(residentActivityKey({ activity }), `act_${activity}`);
    assert.equal(residentThought({ activity, needs: { hunger: 10, energy: 90, fun: 90 } }), activity);
  }
  for (const lang of ["en", "ko"]) {
    assert.ok(messages[lang].act_eat_bowl && messages[lang].thought_eat_bowl);
  }
  // The usual hunger thought is unchanged for anyone not at the bowl.
  assert.equal(residentThought({ activity: "rest", needs: { hunger: 10, energy: 90, fun: 90 } }), "hungry");
});

test("starting, ending and changing between the meal and the refill rebuild the pose", () => {
  const cat = { id: "c", kind: "cat", color: "#fff", activity: "eat_bowl", furniture_kind: "pet_bowl", current_room_id: "home", x: 1, y: 1 };
  const first = planResidentUpdates(new Map(), [cat]);
  assert.equal(planResidentUpdates(first.next, [{ ...cat, activity: "rest", furniture_kind: null }]).changes[0].kind, "rebuild");
  const walker = { ...cat, id: "p", kind: "person_casual", activity: "refill_bowl" };
  const second = planResidentUpdates(new Map(), [walker]);
  assert.equal(planResidentUpdates(second.next, [{ ...walker, activity: "sit" }]).changes[0].kind, "rebuild");
});

test("the pet's head goes down to the bowl, even with reduced motion", () => {
  const pose = (activity) => {
    const rig = pet();
    applyCharacterMotion(rig, { activity, motion: false });
    const head = rig.petPose.head;
    return { x: head.rotation.x, y: head.position.y, z: head.position.z, key: [head.rotation.x, head.rotation.y, head.position.y].map((v) => Math.round(v * 100)).join() };
  };
  const eating = pose("eat_bowl");
  const idle = pose("rest");
  assert.ok(eating.x > 0.8, "nose pointing down");
  assert.ok(eating.y < idle.y - 0.05, "head lower than a standing pet's");
  assert.ok(eating.z > idle.z, "and reaching forward");
  assert.notEqual(eating.key, pose("groom").key, "not the grooming pose");
  assert.notEqual(eating.key, idle.key);
  // A hungry pet with no bowl to go to eats the same way (MOT-11).
  assert.equal(pose("snack").key, eating.key);
  // Walking to the bowl keeps the usual head; walking away restores it.
  const walking = pet();
  applyCharacterMotion(walking, { activity: "eat_bowl", walking: true, motion: false });
  assert.ok(walking.petPose.head.rotation.x < 0.3);
  const rig = pet();
  applyCharacterMotion(rig, { activity: "eat_bowl", motion: false });
  applyCharacterMotion(rig, { activity: "rest", motion: false });
  assert.equal(rig.petPose.head.position.y, 0.218);
  // A sleeping pet curled up is not at the bowl.
  const curled = pet();
  applyCharacterMotion(curled, { activity: "eat_bowl", sleeping: true, motion: false });
  assert.ok(curled.petPose.head.position.y < 0.15);
});

test("with motion the head bobs with each mouthful", () => {
  const xs = [0, 0.2, 0.4, 0.6, 0.8, 1].map((time) => {
    const rig = pet();
    applyCharacterMotion(rig, { activity: "eat_bowl", motion: true, time, phase: 0 });
    return rig.petPose.head.rotation.x;
  });
  assert.ok(Math.max(...xs) - Math.min(...xs) > 0.05, xs.join());
  assert.ok(xs.every((x) => x > 0.7));
});

test("a person pouring leans over the bowl with the bag held out and tipped", () => {
  const pose = (options) => {
    const rig = person();
    rig.prop = new THREE.Group();
    applyCharacterMotion(rig, { motion: false, ...options });
    return { rig, key: [rig.head.rotation.x, rig.arms[0].rotation.x, rig.arms[1].rotation.x, rig.prop.rotation.x, rig.prop.position.y].map((v) => Math.round(v * 100)).join() };
  };
  const pouring = pose({ activity: "refill_bowl" });
  for (const other of ["rest", "wash_dishes", "water_plant", "laundry", "drink"]) {
    assert.notEqual(pouring.key, pose({ activity: other }).key, other);
  }
  assert.ok(pouring.rig.head.rotation.x > 0.25, "looking down at the bowl");
  assert.ok(pouring.rig.prop.rotation.x > 0.6, "the bag is tipped");
  assert.equal(pouring.rig.prop.visible, true);
  assert.equal(pose({ activity: "refill_bowl", walking: true }).rig.prop.visible, false, "carried out of sight while walking");
});
