import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";

test("metadata does not change visual state; moves and poses are distinguished", () => {
  const a = { id: "a", kind: "cat", color: "#fff", activity: "rest", current_room_id: "home", x: 40, y: 50 };
  const initial = planResidentUpdates(new Map(), [a]);
  assert.equal(initial.changes[0].kind, "rebuild");
  assert.deepEqual(planResidentUpdates(initial.next, [{ ...a, name: "Renamed", needs: { fun: 9 } }]).changes, []);
  assert.equal(planResidentUpdates(initial.next, [{ ...a, x: 41 }]).changes[0].kind, "move");
  assert.equal(planResidentUpdates(initial.next, [{ ...a, activity: "sleep" }]).changes[0].kind, "rebuild");
  assert.equal(planResidentUpdates(initial.next, []).changes[0].kind, "remove");
});

test("resident updates reuse the house and dispose replaced character resources", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.worldOrigin = { cx: 0, cz: 0 };
  renderer.spacesById = new Map([["home", { id: "home", x: 0, y: 0, width: 3, height: 3 }]]);
  renderer.residentRoot = new THREE.Group();
  renderer.houseRoot = new THREE.Group();
  const house = new THREE.Group(); renderer.houseRoot.add(house);
  renderer.residentGroups = new Map(); renderer.residentVisuals = new Map();
  renderer.animatedTails = []; renderer.sharedMaterials = new Set();
  renderer.renderer = { shadowMap: { needsUpdate: false } };
  let created = 0; let disposed = 0;
  renderer._buildCharacterGroup = (_kind, _color, x, z, _sitting, sleeping, _book, parent) => {
    created++;
    const group = new THREE.Group();
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshBasicMaterial();
    geometry.addEventListener("dispose", () => disposed++);
    material.addEventListener("dispose", () => disposed++);
    group.add(new THREE.Mesh(geometry, material)); parent.add(group);
    return { group, baseY: 0, baseScale: 1, sleeping, sleepTilt: 0, labelHeight: 0.48 };
  };
  const member = { id: "a", kind: "cat", color: "#fff", activity: "rest", current_room_id: "home", x: 40, y: 50 };
  const room = { id: "home", apartment: { residents: [member], spaces: [...renderer.spacesById.values()], furniture: [], furniture_sizes: {}, rotations: {} } };
  renderer.setResidents(room);
  const character = renderer.residentGroups.get("a").group;
  renderer.setResidents({ ...room, apartment: { ...room.apartment, residents: [{ ...member, name: "New" }] } });
  assert.equal(created, 1);
  renderer.setResidents({ ...room, apartment: { ...room.apartment, residents: [{ ...member, x: 60 }] } });
  assert.equal(renderer.residentGroups.get("a").group, character);
  assert.equal(renderer.residentGroups.get("a").group.position.x, 1.2);
  assert.ok(renderer.residentGroups.get("a").walk);
  renderer.advanceResidentWalk(renderer.residentGroups.get("a"), 0, false);
  assert.ok(Math.abs(renderer.residentGroups.get("a").group.position.x - 1.8) < 0.001);
  const nextRoom = { id: "next", x: 3, y: 0, width: 3, height: 3 };
  renderer.spacesById.set(nextRoom.id, nextRoom);
  renderer.setResidents({ ...room, apartment: {
    ...room.apartment, spaces: [...renderer.spacesById.values()], residents: [{ ...member, current_room_id: nextRoom.id }],
  } });
  assert.equal(renderer.residentGroups.get("a").currentRoomId, "home");
  assert.ok(Math.abs(character.position.x - 1.8) < 0.001);
  renderer.setResidents({ ...room, apartment: { ...room.apartment, residents: [{ ...member, activity: "sleep" }] } });
  assert.equal(created, 2); assert.equal(disposed, 2);
  renderer.setResidents({ ...room, apartment: { ...room.apartment, residents: [] } });
  assert.equal(disposed, 4); assert.equal(renderer.pickResidentTargets.length, 0);
  assert.equal(renderer.houseRoot.children[0], house);
});
