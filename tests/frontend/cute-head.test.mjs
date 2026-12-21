import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { buildClayHuman } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";

const PEOPLE = ["person_casual", "person_cozy", "person_glasses", "person_formal", "person_active", "person_classic", "person_relaxed", "person_maker"];

function person(kind, quality, outfit = null) {
  const g = new THREE.Group();
  g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: false, root: g };
  buildClayHuman({ quality, sharedMaterials: new Set() }, g, kind, "#c86a4a", outfit);
  g.updateMatrixWorld(true);
  return { g, rig: g.userData.rig };
}

test("the drawn head stays a few merged meshes with finite geometry on every quality", () => {
  for (const quality of ["low", "balanced", "high"]) {
    for (const kind of PEOPLE) {
      const { g, rig } = person(kind, quality);
      const headMeshes = [];
      rig.head.traverse((node) => { if (node.isMesh) headMeshes.push(node); });
      assert.ok(headMeshes.length >= 8 && headMeshes.length <= 12, `${kind} ${quality}: ${headMeshes.length} head meshes`);
      let all = 0;
      g.traverse((node) => { if (node.isMesh) all++; });
      assert.ok(all <= 16, `${kind} ${quality}: ${all} meshes in all`);
      for (const mesh of headMeshes) {
        const pos = mesh.geometry.getAttribute("position").array;
        assert.ok(pos.every(Number.isFinite), `${kind} ${quality}: non-finite vertex`);
        assert.ok(mesh.geometry.hasAttribute("color"), `${kind} ${quality}: head parts carry vertex colours`);
      }
    }
  }
});

test("the head sits on the collar: chin just above the neck, top of the face below the hair", () => {
  for (const kind of PEOPLE) {
    const { g, rig } = person(kind, "low");
    const face = rig.head.getObjectByName("cute-face");
    const box = new THREE.Box3().setFromObject(face);
    const chin = g.worldToLocal(new THREE.Vector3(0, box.min.y, 0)).y;
    assert.ok(chin > 0.25 && chin < 0.275, `${kind}: chin at ${chin}`);
  }
});

test("eyes blink, squint and turn happy through the shared rig hooks", () => {
  for (const kind of PEOPLE) {
    const { rig } = person(kind, "low");
    assert.equal(rig.eyes.length, 2);
    assert.ok(rig.smile, `${kind}: smile`);
    const [left, right] = rig.eyes;
    assert.ok(left.x < 0 && right.x > 0, `${kind}: eyes on either side`);
    assert.ok(left.baseScaleY > 1);
    applyCharacterMotion(rig, { motion: false, sleeping: true });
    assert.ok(Math.abs(left.mesh.scale.y - 0.12 * left.baseScaleY) < 1e-6);
    applyCharacterMotion(rig, { motion: false, sleeping: false });
    assert.equal(left.mesh.scale.y, left.baseScaleY);
    assert.equal(left.happy.visible, false);
  }
});

test("hair and hats are left out of the sleeping bounds", () => {
  for (const kind of ["person_maker", "person_relaxed", "person_active"]) {
    const { rig } = person(kind, "low");
    const hair = rig.head.getObjectByName("cute-hair");
    hair.traverse((node) => { if (node.isMesh) assert.equal(node.userData.ignoreSleepBounds, true, kind); });
  }
});

test("outfits keep the slim torso: accessories narrow with the body", () => {
  for (const outfit of ["coat", "pajamas", "apron", null]) {
    const { g } = person("person_casual", "low", outfit);
    g.traverse((node) => {
      if (node.userData?.outfitAccessory || node.userData?.garmentTrim) assert.ok(node.scale.x < 1 && node.scale.z < 1, `${outfit}`);
    });
  }
});

test("rebuilding a resident reuses the cached hair without shrinking or recolouring it", () => {
  for (const kind of ["person_casual", "person_relaxed", "person_maker"]) {
    const hairOf = () => {
      const { rig } = person(kind, "low");
      const hair = rig.head.getObjectByName("cute-hair");
      const mesh = hair.children.find((node) => node.isMesh && node.material.customProgramCacheKey?.() === "homelife-clay");
      return { box: new THREE.Box3().setFromObject(hair), colors: Array.from(mesh.geometry.getAttribute("color").array.slice(0, 30)) };
    };
    const first = hairOf();
    for (let i = 0; i < 2; i++) {
      const again = hairOf();
      for (const key of ["min", "max"]) {
        assert.ok(first.box[key].distanceTo(again.box[key]) < 1e-9, `${kind}: hair bounds changed on rebuild`);
      }
      assert.deepEqual(again.colors, first.colors, `${kind}: hair colours changed on rebuild`);
    }
  }
});
