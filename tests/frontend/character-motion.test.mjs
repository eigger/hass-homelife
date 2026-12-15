import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";

const makeRig = (pet = false) => ({
  pet,
  legs: Array.from({ length: pet ? 4 : 2 }, () => new THREE.Group()),
  arms: pet ? [] : [new THREE.Group(), new THREE.Group()],
  eyes: [{ mesh: new THREE.Object3D(), x: 0.03 }],
  book: { visible: true },
});

test("walking unseats joints and hides book, then restores the seated pose", () => {
  const rig = makeRig();
  applyCharacterMotion(rig, { walking: true, sitting: true, activity: "read", time: Math.PI / 18 });
  assert.ok(rig.legs[0].rotation.x > 0.5);
  assert.ok(rig.legs[1].rotation.x < -0.5);
  assert.ok(rig.arms[0].rotation.x < 0);
  assert.equal(rig.book.visible, false);
  applyCharacterMotion(rig, { sitting: true, activity: "read", motion: false });
  assert.equal(rig.legs[0].rotation.x, -Math.PI / 2);
  assert.equal(rig.arms[0].rotation.x, -0.65);
  assert.equal(rig.book.visible, true);
});

test("pet diagonal gait, blink, gaze and reduced motion reset", () => {
  const rig = makeRig(true);
  applyCharacterMotion(rig, { walking: true, time: Math.PI / 18 });
  assert.ok(rig.legs[0].rotation.x > 0 && rig.legs[3].rotation.x > 0);
  assert.ok(rig.legs[1].rotation.x < 0 && rig.legs[2].rotation.x < 0);
  applyCharacterMotion(rig, { time: 0 });
  assert.equal(rig.eyes[0].mesh.scale.y, 0.12);
  applyCharacterMotion(rig, { motion: false });
  assert.equal(rig.eyes[0].mesh.scale.y, 1);
  assert.equal(rig.eyes[0].mesh.position.x, 0.03);
  assert.ok(rig.legs.every((leg) => leg.rotation.x === 0));
  applyCharacterMotion(rig, { sleeping: true, motion: false });
  assert.equal(rig.eyes[0].mesh.scale.y, 0.12);
});

test("built human and pet rigs are attached to their disposable character trees", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  renderer.residentRoot = new THREE.Group();
  const human = renderer._buildCharacterGroup("person_casual", "#8899aa", 0, 0, true, false, false, renderer.residentRoot);
  const cat = renderer._buildCharacterGroup("cat", "#eeccaa", 1, 0);
  assert.equal(human.group.userData.rig.legs.length, 2);
  assert.equal(human.group.userData.rig.arms.length, 2);
  assert.equal(cat.group.userData.rig.legs.length, 4);
  assert.equal(human.group.userData.rig.eyes.length, 2);
  assert.equal(cat.group.userData.rig.eyes.length, 2);
  for (const joint of [...human.group.userData.rig.legs, ...cat.group.userData.rig.legs]) assert.ok(joint.parent);
  let disposed = 0;
  human.group.userData.rig.legs[0].children[0].geometry.addEventListener("dispose", () => disposed++);
  renderer.worldOrigin = { cx: 0, cz: 0 };
  renderer.residentGroups = new Map([["a", human]]);
  renderer.residentVisuals = new Map([["a", { pose: "old", location: "old" }]]);
  renderer.sharedMaterials = new Set([renderer.kit.matMetalDark]);
  renderer.renderer = { shadowMap: {} };
  renderer.setResidents({ apartment: { residents: [] } });
  assert.equal(disposed, 1);
  assert.equal(renderer.residentRoot.children.length, 0);
});

test("interaction waves only with motion and without disturbing sleep", () => {
  const rig = makeRig();
  applyCharacterMotion(rig, { reaction: "greet", motion: true, time: 1 });
  assert.ok(rig.arms[1].rotation.x < -0.7);
  applyCharacterMotion(rig, { reaction: "greet", motion: false, time: 1 });
  assert.equal(rig.arms[1].rotation.x, 0);
  applyCharacterMotion(rig, { reaction: "greet", sleeping: true, motion: true, time: 1 });
  assert.equal(rig.arms[1].rotation.x, 0);
});

test("mixer-backed rigs select actions, advance dt, and snap cleanly on reduced motion", () => {
  const updates = [];
  const makeAction = (name) => ({
    name,
    time: 5,
    played: 0,
    stopped: 0,
    fadeIns: 0,
    fadeOuts: 0,
    reset() { this.time = 0; return this; },
    setEffectiveTimeScale() { return this; },
    setEffectiveWeight() { return this; },
    fadeIn() { this.fadeIns++; return this; },
    fadeOut() { this.fadeOuts++; return this; },
    play() { this.played++; return this; },
    stop() { this.stopped++; return this; },
  });
  const rig = {
    mixer: { update(dt) { updates.push(dt); } },
    actions: {
      idle: makeAction("idle"),
      walk: makeAction("walk"),
      sit: makeAction("sit"),
      greet: makeAction("greet"),
    },
    activeAction: null,
  };
  applyCharacterMotion(rig, { walking: true, motion: true, dt: 0.05 });
  assert.equal(rig.activeAction.name, "walk");
  assert.equal(updates.at(-1), 0.05);

  applyCharacterMotion(rig, { sitting: true, motion: true, dt: 0.5 });
  assert.equal(rig.activeAction.name, "sit");
  assert.equal(rig.actions.walk.fadeOuts, 1);
  assert.equal(updates.at(-1), 0.1);

  applyCharacterMotion(rig, { reaction: "pet_fox", motion: false, dt: 0.05 });
  assert.equal(rig.activeAction.name, "greet");
  assert.equal(rig.activeAction.time, 0);
  assert.equal(updates.at(-1), 0);
});

test("mori leaf sway animates when awake and resets when sleeping or reduced motion", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  renderer.residentRoot = new THREE.Group();
  renderer.pickPropTargets = [];
  renderer.residentGroups = new Map();
  renderer._tagPick = () => {};
  renderer._buildMori(0, 0, false, false, "home");
  const leaves = renderer.moriGroup.userData.rig.leaves;
  assert.equal(leaves.length, 2);
  const base0 = leaves[0].baseRotZ;
  applyCharacterMotion(renderer.moriGroup.userData.rig, { motion: true, time: 1.0, sleeping: false });
  assert.notEqual(leaves[0].mesh.rotation.z, base0);
  applyCharacterMotion(renderer.moriGroup.userData.rig, { motion: false, time: 1.0, sleeping: false });
  assert.equal(leaves[0].mesh.rotation.z, base0);
  applyCharacterMotion(renderer.moriGroup.userData.rig, { motion: true, time: 1.0, sleeping: true });
  assert.equal(leaves[0].mesh.rotation.z, base0);
});

test("expanded resident kinds fall back cleanly to procedural rigs", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  renderer.residentRoot = new THREE.Group();
  const person = renderer._buildCharacterGroup("person_glasses", "#6c92b8", 0, 0, false, false, false, renderer.residentRoot);
  const shiba = renderer._buildCharacterGroup("dog_shiba", "#d89252", 0.5, 0, false, false, false, renderer.residentRoot);
  const fox = renderer._buildCharacterGroup("fox", "#d97343", 1.0, 0, false, false, false, renderer.residentRoot);
  assert.equal(person.group.userData.rig.legs.length, 2);
  assert.equal(shiba.group.userData.rig.pet, true);
  assert.equal(fox.group.userData.rig.legs.length, 4);
});
