import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { animateParcel, syncParcel } from "../../custom_components/homelife/frontend/scene/parcel.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";

test("a parcel follows server time, folds and disposes only its own meshes", () => {
  const scene = {
    spacesById: new Map([["home", { x: 3, y: 2, width: 3, height: 3 }]]),
    worldOrigin: { cx: 2, cz: 2 }, houseRoot: new THREE.Group(), eventClock: 100,
    _tagPick(group, pick) { group.userData.pick = pick; },
  };
  const art = new THREE.Group();
  scene.houseRoot.add(art);
  const data = { kind: "parcel", id: "p", room: "home", offset: [.4, 1.5], seed: 42, ends: 1300 };
  const room = { events: { active: [data] } };
  syncParcel(scene, room);
  const { group, hinges, gift } = scene.parcel;
  assert.equal(group.userData.pick.type, "parcel");
  assert.equal(group.rotation.y, Math.PI / 2);
  assert.equal(group.position.x, 1.4);
  animateParcel(scene, 1000, true);
  assert.equal(hinges[0].hinge.rotation.z, 0);
  assert.ok(!gift.visible);
  Object.assign(data, { phase: "opened", opened: 120, transition: 128, ends: 218 });
  syncParcel(scene, room);
  animateParcel(scene, 25000, false);
  assert.ok(gift.visible && gift.position.y > .3 && hinges[0].hinge.rotation.z > 1);
  Object.assign(data, { phase: "folding", ends: 134 });
  animateParcel(scene, 31000, true);
  assert.ok(!gift.visible && group.scale.y < .6);
  animateParcel(scene, 34000, false);
  assert.ok(!group.visible);
  let disposed = 0;
  group.children[0].geometry.addEventListener("dispose", () => disposed++);
  syncParcel(scene, {});
  syncParcel(scene, {});
  assert.equal(disposed, 1);
  assert.deepEqual(scene.houseRoot.children, [art]);
});

test("a cat curls and a dog sniffs only after arriving", () => {
  const rig = { pet: true, legs: [], arms: [], eyes: [], leaves: [], parcelPose: "curl",
    petPose: { tuckedTail: new THREE.Group(), head: new THREE.Group(), body: new THREE.Group(), tailPivot: new THREE.Group() } };
  const { head } = rig.petPose;
  applyCharacterMotion(rig, { motion: false });
  assert.ok(head.rotation.y < -.5);
  rig.parcelPose = "sniff";
  applyCharacterMotion(rig, { motion: false });
  assert.ok(head.rotation.x > .4);
  applyCharacterMotion(rig, { walking: true, motion: false });
  assert.equal(head.rotation.x, 0);
});
