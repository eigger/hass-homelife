import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyFurnitureFinish, sharedWallMaterials } from "../../custom_components/homelife/frontend/interior-finishes.js";

test("furniture finish clones shared material and leaves emissive effects alone", () => {
  const shared = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.8 });
  const emissive = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#ff2200" });
  const root = new THREE.Group();
  const effect = new THREE.Mesh(new THREE.BoxGeometry(), emissive);
  const surface = new THREE.Mesh(new THREE.BoxGeometry(), shared);
  root.add(effect, surface);
  const material = applyFurnitureFinish(root, { color: "sage", material: "satin" }, new Set([shared]));
  assert.notEqual(material, shared);
  assert.equal(shared.color.getHexString(), "ffffff");
  assert.equal(surface.material, material);
  assert.equal(material.roughness, 0.4);
  assert.equal(effect.material, emissive);
  assert.equal(applyFurnitureFinish(root, { color: "default", material: "default" }, new Set([shared])), null);
});

test("shared wall faces receive the finish of the room on each side", () => {
  const rooms = [{ id: "west", x: 0, y: 0, width: 2, height: 2 }, { id: "east", x: 2, y: 0, width: 2, height: 2 }];
  const materials = new Map([["west", "W"], ["east", "E"]]);
  const faces = sharedWallMaterials("vertical", 2, 0, rooms, materials, "D");
  assert.equal(faces[4], "W");
  assert.equal(faces[5], "E");
});
