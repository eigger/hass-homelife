import assert from "node:assert/strict";
import test from "node:test";

import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applySoil } from "../../custom_components/homelife/frontend/scene/plant-soil.js";

function context() {
  const materials = new Map();
  return {
    sharedGeometries: new Set(), sharedMaterials: new Set(),
    _stdMat(color) {
      if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color }));
      return materials.get(color);
    },
  };
}

const geometry = new THREE.SphereGeometry(0.1, 8, 6).translate(0, 0.3, 0);
const material = new THREE.MeshStandardMaterial({ color: "#558844" });

function glbPot() {
  const visual = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  pot.name = "primary_pot";
  const leaves = new THREE.Mesh(geometry, material);
  leaves.name = "foliage_leaves";
  visual.add(pot, leaves);
  const group = new THREE.Group();
  group.add(visual);
  group.userData.glbVisual = visual;
  return { group, pot, leaves };
}

const top = (mesh) => (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox.max.y);

test("HA-07 copies of the GLB pot wilt alone, from shared stage geometry", () => {
  const ctx = context();
  const [a, b] = [glbPot(), glbPot()];
  const source = [...geometry.attributes.position.array];
  const color = material.color.getHex();
  applySoil(ctx, a.group, "dry");
  applySoil(ctx, b.group, "parched");
  assert.ok(top(a.leaves) < top({ geometry }) && top(b.leaves) < top(a.leaves));
  assert.deepEqual([...geometry.attributes.position.array], source);
  assert.equal(material.color.getHex(), color);
  const dry = a.leaves.geometry;
  applySoil(ctx, b.group, "dry");
  assert.equal(b.leaves.geometry, dry);
  assert.equal(b.leaves.material, a.leaves.material);
  assert.equal(b.pot.children.filter((child) => child.name === "soil-overlay").length, 1);
  for (const stage of ["fine", null, undefined]) {
    applySoil(ctx, a.group, stage);
    assert.equal(a.leaves.geometry, geometry);
    assert.equal(a.leaves.material, material);
    assert.equal(a.pot.getObjectByName("soil-overlay").visible, false);
  }
});

test("HA-07 the built pot changes its soil and leaves and comes back exactly", () => {
  const ctx = context();
  const group = new THREE.Group();
  const parts = [["soil", 0, 0], ["leaf", 0.1, 0.05]].map(([part, x, z]) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), ctx._stdMat("#333333"));
    mesh.userData.plantPart = part;
    mesh.position.set(x, 0.3, z);
    group.add(mesh);
    return mesh;
  });
  const [soil, leaf] = parts;
  applySoil(ctx, group, "parched");
  assert.notEqual(soil.material, ctx._stdMat("#333333"));
  assert.ok(leaf.position.y < 0.3 && leaf.rotation.x > 0 && leaf.rotation.z < 0);
  applySoil(ctx, group, "parched");
  assert.equal(leaf.position.y, 0.3 - 0.064);
  applySoil(ctx, group, "fine");
  assert.equal(soil.material, ctx._stdMat("#333333"));
  assert.deepEqual([leaf.position.y, leaf.rotation.x, leaf.rotation.z], [0.3, 0, 0]);
});
