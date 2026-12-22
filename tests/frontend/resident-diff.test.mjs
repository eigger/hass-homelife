import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { residentPhase, smoothProgress } from "../../custom_components/homelife/frontend/scene/resident-animation.js";

test("resident idle phases are stable by id and pose transitions ease to rest", () => {
  assert.equal(residentPhase("alice"), residentPhase("alice"));
  assert.notEqual(residentPhase("alice"), residentPhase("bob"));
  assert.equal(smoothProgress(-1, 1), 0);
  assert.equal(smoothProgress(0.5, 1), 0.5);
  assert.equal(smoothProgress(2, 1), 1);
  assert.ok(smoothProgress(0.1, 1) < 0.1);
});

test("a sitting arrival retains its starting pose until the transition runs", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.worldOrigin = { cx: 0, cz: 0 };
  renderer.renderer = { shadowMap: {} };
  renderer.updateShowerEffects = () => {};
  const group = new THREE.Group();
  group.position.y = 0.02;
  group.userData.rig = { legs: [new THREE.Group()], arms: [new THREE.Group()] };
  group.userData.rig.legs[0].rotation.x = 0.3;
  const info = { group, sitting: true, baseY: 0.4, sleepTilt: 0, finalRotation: 0,
    walk: { points: [{ x: 0, y: 0 }], index: 0, goal: { x: 0, y: 0 } } };
  renderer.advanceResidentWalk(info, 0.02, true);
  assert.equal(info.group.position.y, 0.02);
  assert.equal(info.arrivalPose.legs[0], 0.3);
  assert.equal(info.arrivalPose.elapsed, 0);
});

test("walking accelerates and slows, advances gait by distance, and reduced motion arrives immediately", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.worldOrigin = { cx: 0, cz: 0 };
  renderer.renderer = { shadowMap: {} };
  renderer.updateShowerEffects = () => {};
  const make = (cleaning = false) => ({
    group: new THREE.Group(), baseY: 0, sleepTilt: 0, finalRotation: Math.PI,
    walk: { points: [{ x: 0, y: 0 }, { x: 2, y: 0 }], index: 0, goal: { x: 2, y: 0 }, cleaning },
  });
  const person = make();
  const speeds = [];
  while (person.walk && speeds.length < 500) {
    renderer.advanceResidentWalk(person, 0.02, true);
    if (person.walk) speeds.push(person.walk.speed);
  }
  assert.equal(person.walk, null);
  assert.ok(speeds[0] < speeds[10]);
  assert.ok(speeds.at(-1) < Math.max(...speeds));
  assert.ok(Math.abs(person.gaitPhase - 2 * 9 / 0.85) < 1e-8);
  assert.equal(person.arrivalTurning, true);
  assert.notEqual(person.group.rotation.y, person.finalRotation);
  const pet = make();
  pet.group.userData.rig = { pet: true };
  for (let i = 0; i < 500 && pet.walk; i++) renderer.advanceResidentWalk(pet, 0.02, true);
  assert.equal(pet.walk, null);
  assert.ok(Math.abs(pet.gaitPhase - 2 * 11 / 0.85) < 1e-8);
  const cleaner = make(true);
  for (let i = 0; i < 20; i++) renderer.advanceResidentWalk(cleaner, 0.02, true);
  assert.ok(cleaner.walk.speed <= 0.33);
  assert.ok(Math.abs(cleaner.gaitPhase - cleaner.group.position.x * 9 / 0.85) < 1e-8);
  const reduced = make();
  renderer.advanceResidentWalk(reduced, 0, false);
  assert.equal(reduced.walk, null);
  assert.equal(reduced.group.position.x, 2);
  assert.equal(reduced.group.rotation.y, Math.PI);
});

test("walks arrive at nearby goals with a shifted world origin", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.worldOrigin = { cx: 2, cz: 0 };
  renderer.renderer = { shadowMap: {} };
  renderer.updateShowerEffects = () => {};
  for (let n = 1; n <= 200; n++) {
    const goal = { x: 2 + n / 100, y: 0 };
    const group = new THREE.Group();
    const info = { group, baseY: 0, sleepTilt: 0, finalRotation: 0, walk: { points: [goal], index: 0, goal } };
    for (let frame = 0; frame < 300 && info.walk; frame++) renderer.advanceResidentWalk(info, 1 / 30, true);
    assert.equal(info.walk, null, `goal ${goal.x}`);
    assert.ok(Math.abs(group.position.x - (goal.x - 2)) < 1e-9);
  }
});

test("metadata does not change visual state; moves and poses are distinguished", () => {
  const a = { id: "a", kind: "cat", color: "#fff", activity: "rest", current_room_id: "home", x: 40, y: 50 };
  const initial = planResidentUpdates(new Map(), [a]);
  assert.equal(initial.changes[0].kind, "rebuild");
  assert.deepEqual(planResidentUpdates(initial.next, [{ ...a, name: "Renamed", needs: { fun: 9 } }]).changes, []);
  assert.equal(planResidentUpdates(initial.next, [{ ...a, x: 41 }]).changes[0].kind, "move");
  assert.equal(planResidentUpdates(initial.next, [{ ...a, activity: "sleep" }]).changes[0].kind, "rebuild");
  assert.equal(planResidentUpdates(initial.next, []).changes[0].kind, "remove");
});

test("a seat change on the same furniture is a move; seat 0 is not an absent seat", () => {
  const a = { id: "a", kind: "cat", color: "#fff", activity: "tv", furniture_kind: "sofa", furniture_id: "sofa", current_room_id: "home", x: 50, y: 60, seat_index: 0 };
  const initial = planResidentUpdates(new Map(), [a]);
  assert.equal(planResidentUpdates(initial.next, [{ ...a }]).changes.length, 0);
  assert.equal(planResidentUpdates(initial.next, [{ ...a, seat_index: 1 }]).changes[0].kind, "move");
  assert.equal(planResidentUpdates(initial.next, [{ ...a, seat_index: null }]).changes[0].kind, "move");
  const legacy = { ...a }; delete legacy.seat_index;
  const old = planResidentUpdates(new Map(), [legacy]);
  assert.equal(planResidentUpdates(old.next, [{ ...legacy, seat_index: null }]).changes.length, 0);
  assert.equal(planResidentUpdates(old.next, [{ ...legacy, seat_index: 0 }]).changes[0].kind, "move");
});

test("two residents on one sofa stand on different seats, and a missing seat keeps the old anchor", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.worldOrigin = { cx: 0, cz: 0 };
  renderer.spacesById = new Map([["home", { id: "home", x: 0, y: 0, width: 4, height: 4 }]]);
  renderer.residentRoot = new THREE.Group();
  renderer.houseRoot = new THREE.Group();
  renderer.residentGroups = new Map(); renderer.residentVisuals = new Map();
  renderer.animatedTails = []; renderer.sharedMaterials = new Set();
  renderer.renderer = { shadowMap: { needsUpdate: false } };
  renderer._buildCharacterGroup = (_kind, _color, x, z, sitting, sleeping, _book, parent) => {
    const group = new THREE.Group(); parent.add(group);
    return { group, baseY: 0, baseScale: 1, sleeping, sleepTilt: 0, labelHeight: 0.48 };
  };
  const sofa = new THREE.Group();
  sofa.position.set(2, 0, 2);
  const anchor = (x) => ({ x, y: 0.2, z: 0.04, yaw: 0 });
  sofa.userData.residentAnchor = anchor(0.3);
  sofa.userData.residentSeats = [anchor(0.3), anchor(-0.3)];
  renderer.furnitureGroups = new Map([["sofa", { group: sofa }]]);
  const base = { kind: "person_casual", color: "#fff", activity: "tv", furniture_kind: "sofa", furniture_id: "sofa", current_room_id: "home", x: 50, y: 50 };
  const place = (residents, rotations = {}) => {
    renderer.setResidents({ id: "home", apartment: {
      residents, spaces: [...renderer.spacesById.values()], rotations, furniture_sizes: {},
      furniture: [{ id: "sofa", room_id: "home", kind: "sofa", x: 50, y: 50 }],
    } });
    // Moving over to another seat takes a moment.
    for (const info of renderer.residentGroups.values()) while (info.walk) renderer.advanceResidentWalk(info, 0, false);
    return (id) => renderer.residentGroups.get(id).group.position;
  };
  let at = place([{ ...base, id: "a", seat_index: 0 }, { ...base, id: "b", seat_index: 1 }]);
  assert.ok(Math.abs(at("a").x - 2.3) < 1e-6 && Math.abs(at("b").x - 1.7) < 1e-6);
  assert.ok(Math.abs(at("a").z - at("b").z) < 1e-6);
  // Without a seat number the single anchor is used, as for older snapshots.
  at = place([{ ...base, id: "a" }, { ...base, id: "b", seat_index: null }]);
  assert.ok(Math.abs(at("a").x - 2.3) < 1e-6 && Math.abs(at("b").x - 2.3) < 1e-6);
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
  const walker = renderer.residentGroups.get("a");
  renderer.advanceResidentWalk(walker, 0.1, true);
  const speed = walker.walk.speed;
  const phase = walker.gaitPhase;
  renderer.setResidents({ ...room, apartment: { ...room.apartment, residents: [{ ...member, x: 60, activity: "play" }] } });
  assert.ok(speed > 0 && phase > 0);
  assert.equal(renderer.residentGroups.get("a").walk.speed, speed);
  assert.equal(renderer.residentGroups.get("a").gaitPhase, phase);
  renderer.advanceResidentWalk(renderer.residentGroups.get("a"), 0, false);
  assert.ok(Math.abs(renderer.residentGroups.get("a").group.position.x - 1.8) < 0.001);
  const playing = renderer.residentGroups.get("a").group;
  const nextRoom = { id: "next", x: 3, y: 0, width: 3, height: 3 };
  renderer.spacesById.set(nextRoom.id, nextRoom);
  renderer.setResidents({ ...room, apartment: {
    ...room.apartment, spaces: [...renderer.spacesById.values()], residents: [{ ...member, activity: "play", current_room_id: nextRoom.id }],
  } });
  // No door leads there: stand in the planned room, as after a reload, instead of staying behind.
  assert.equal(renderer.residentGroups.get("a").currentRoomId, "next");
  assert.equal(renderer.residentGroups.get("a").walk, null);
  // The old body fades where it was while a new one appears there.
  const appeared = renderer.residentGroups.get("a").group;
  assert.notEqual(appeared, playing);
  assert.ok(Math.abs(appeared.position.x - 4.2) < 0.001 && Math.abs(playing.position.x - 1.8) < 0.001);
  assert.deepEqual(renderer.pickResidentTargets, [appeared]);
  renderer.updateFadingResidents(0.1, true);
  assert.ok(playing.parent && playing.scale.x < 1);
  renderer.updateFadingResidents(0.2, true);
  assert.equal(playing.parent, null);
  renderer.setResidents({ ...room, apartment: { ...room.apartment, residents: [{ ...member, activity: "sleep" }] } });
  renderer.updateFadingResidents(0, false);
  assert.equal(created, 4); assert.equal(disposed, 6);
  renderer.setResidents({ ...room, apartment: { ...room.apartment, residents: [] } });
  assert.equal(disposed, 8); assert.equal(renderer.pickResidentTargets.length, 0);
  assert.equal(renderer.houseRoot.children[0], house);
});
