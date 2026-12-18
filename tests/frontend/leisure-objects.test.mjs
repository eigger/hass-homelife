import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { applyResidentGesture, resetGestureAxes } from "../../custom_components/homelife/frontend/scene/resident-gestures.js";
import { animateHobby } from "../../custom_components/homelife/frontend/scene/hobby.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";

test("human leisure objects and steps have localized catalog and thoughts", () => {
  for (const kind of ["dumbbells", "exercise_mat", "treadmill", "vacuum_stand", "laundry_basket", "drying_rack", "wardrobe", "curtain", "blinds", "shoe_cabinet", "trash_bin", "turntable", "piano", "guitar", "easel", "aquarium", "planter_box"]) {
    assert.ok(OBJECT_CATEGORIES.props.includes(kind));
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`furniture_${kind}`]);
  }
  for (const kind of ["tea_table", "board_game", "game_console"]) {
    assert.ok(OBJECT_CATEGORIES.furniture.includes(kind));
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`furniture_${kind}`]);
  }
  for (const [field, steps] of [["shared", ["meal", "tea", "clear", "move", "think", "console", "win", "lose"]], ["exercise", ["walk", "run", "lift", "stretch", "yoga", "rest"]], ["household", ["take_tool", "clean_floor", "return_tool", "collect", "load", "hang", "fold", "store", "choose_outfit", "open_shade", "close_shade", "shoes", "bag", "music", "piano", "guitar", "paint", "admire", "fish", "feed_fish", "clean_tank", "sow", "water", "harvest"]]]) {
    for (const step of steps) {
      const member = { [`${field}_step`]: step };
      assert.equal(residentActivityKey(member), `act_${field}_${step}`);
      assert.equal(residentThought(member), `${field}_${step}`);
      for (const lang of ["en", "ko"]) for (const prefix of ["act", "emotion", "thought"]) assert.ok(messages[lang][`${prefix}_${field}_${step}`]);
    }
  }
});

test("board turns move opposite pieces, stop with reduced motion and reset on departure", () => {
  const pawns = [1, -1].map(z => ({ position: { x: 0, z } }));
  const players = [{ seatIndex: 0, sharedStep: "move", furnitureId: "board" }, { seatIndex: 1, sharedStep: "think", furnitureId: "board" }];
  const renderer = { furnitureGroups: new Map([["board", { group: { userData: { pawns } } }]]), residentGroups: players };
  updateLeisureEffects(renderer, 0, false);
  assert.deepEqual(pawns.map(p => p.position.x), [0, -2]);
  players.reverse();
  players[0].sharedStep = "move";
  players[1].sharedStep = "think";
  updateLeisureEffects(renderer, Math.PI / 4, true);
  assert.equal(pawns[0].position.x, 0);
  assert.ok(Math.abs(pawns[1].position.x + 1) < 0.001);
  players.pop();
  updateLeisureEffects(renderer);
  assert.deepEqual(pawns.map(p => p.position.x), [2, -2]);
});

test("treadmill steps alternate legs and stop on focus or reduced motion", () => {
  const rig = { root: new THREE.Group(), legs: [new THREE.Group(), new THREE.Group()] };
  for (const activity of ["exercise_walk", "exercise_run"]) {
    applyCharacterMotion(rig, { activity, time: 1, motion: true });
    assert.ok(Math.abs(rig.legs[0].rotation.x) > 0.01);
    assert.equal(rig.legs[0].rotation.x, -rig.legs[1].rotation.x);
    for (const options of [{ motion: false }, { motion: true, focused: true }]) {
      applyCharacterMotion(rig, { activity, time: 1, ...options });
      assert.ok(rig.legs.every((leg) => leg.rotation.x === 0));
    }
  }
});

test("only a playing instrument prompts idle listeners and restores after release", () => {
  const hobby = { kind: "guitar", note: new THREE.Group(), instrument: new THREE.Group() };
  const player = { currentRoomId: "den", householdId: "g", householdStep: "guitar" };
  const renderer = { furnitureGroups: new Map([["g", { group: { userData: { hobby } } }]]), residentGroups: new Map([["p", player]]) };
  const rig = { arms: [new THREE.Group(), new THREE.Group()] };
  const listener = { group: { userData: { rig } }, activity: "sit", residentKind: "person_active" };
  updateLeisureEffects(renderer, 1);
  assert.deepEqual([...renderer.musicRooms], ["den"]);
  assert.equal(hobby.note.visible, true);
  assert.equal(hobby.instrument.visible, false);
  assert.equal(applyResidentGesture(listener, 1, false, true), "applause");
  resetGestureAxes(rig);
  assert.equal(rig.arms[0].rotation.z, 0);
  assert.equal(applyResidentGesture(listener, 1, true, true), null);
  updateLeisureEffects(renderer, 1, false);
  assert.equal(renderer.musicRooms, undefined);
  player.walk = {};
  updateLeisureEffects(renderer, 2);
  assert.equal(hobby.instrument.visible, true);
  assert.equal(hobby.note.visible, false);
  assert.equal(renderer.musicRooms, undefined);
});

test("painting and garden props show progress and reset without saved state", () => {
  const data = { sun: new THREE.Group(), landscape: new THREE.Group(), plants: new THREE.Group() };
  animateHobby(data, "paint", 0, false);
  assert.equal(data.sun.visible, false);
  animateHobby(data, "admire", 1, false);
  assert.equal(data.sun.visible, true);
  animateHobby(data, "sow", 0, false);
  const seedling = data.plants.scale.y;
  animateHobby(data, "water", 1, false);
  assert.ok(data.plants.scale.y > seedling && data.plants.scale.y < 1);
  animateHobby(data, "harvest", 2, false);
  assert.equal(data.plants.scale.y, 1);
});

test("equipment restores at rest and record turns only while occupied", () => {
  const weights = new THREE.Group(), disc = new THREE.Group();
  const renderer = { furnitureGroups: new Map([["w", { group: { userData: { floorWeights: weights } } }], ["r", { group: { userData: { turntableDisc: disc } } }]]), residentGroups: new Map([["a", { exerciseId: "w", walk: null }], ["b", { householdId: "r", householdStep: "music", walk: null }]]) };
  updateLeisureEffects(renderer, 2);
  assert.equal(weights.visible, false);
  assert.equal(disc.rotation.y, 6);
  updateLeisureEffects(renderer, 0, false);
  assert.equal(disc.rotation.y, 6, "reduced motion retains the record position");
  renderer.residentGroups.clear();
  updateLeisureEffects(renderer, 3);
  assert.equal(weights.visible, true);
  assert.equal(disc.rotation.y, 6);
});

test("music sways only while active and lifting moves both arms", () => {
  const root = new THREE.Group();
  const rig = { root, arms: [new THREE.Group(), new THREE.Group()], legs: [], eyes: [] };
  applyCharacterMotion(rig, { activity: "household_music", motion: true, time: 1 });
  assert.notEqual(root.rotation.z, 0);
  applyCharacterMotion(rig, { activity: "household_music", motion: false });
  assert.equal(root.rotation.z, 0);
  applyCharacterMotion(rig, { activity: "exercise_lift", motion: true, time: 1 });
  assert.ok(rig.arms.every((arm) => arm.rotation.x < -0.4));
});

test("shoe returns to its model position and unrelated furniture skips resident lookup", () => {
  const shoe = new THREE.Group();
  shoe.position.x = -0.13;
  const residents = new Map([["a", { householdId: "shoe", householdStep: "shoes", walk: null }]]);
  const renderer = { furnitureGroups: new Map([["shoe", { group: { userData: { organizedShoe: shoe, shoeRestX: -0.13 } } }]]), residentGroups: residents };
  updateLeisureEffects(renderer, 1);
  assert.notEqual(shoe.position.x, -0.13);
  residents.clear();
  updateLeisureEffects(renderer, 2);
  assert.equal(shoe.position.x, -0.13);
  renderer.furnitureGroups = new Map([["other", { group: { userData: {} } }]]);
  renderer.residentGroups = { values() { throw new Error("unrelated furniture should not inspect residents"); } };
  updateLeisureEffects(renderer, 2);
});


test("the tool returns on arrival and the rack clears when folding or interrupted", () => {
  const resident = { householdId: "stand", householdStep: "return_tool", walk: {} };
  const tool = [{}], towels = [{}];
  const renderer = { furnitureGroups: new Map([
    ["stand", { group: { userData: { tool } } }],
    ["rack", { group: { userData: { towels } } }],
  ]), residentGroups: [resident] };
  for (const walking of [true, false]) {
    resident.walk = walking ? {} : null;
    updateLeisureEffects(renderer, 0, false);
    assert.equal(tool[0].visible, !walking);
    const prop = new THREE.Group();
    applyCharacterMotion({ prop }, { walking, activity: "household_return_tool", motion: false });
    assert.equal(prop.visible, walking);
  }
  resident.householdId = "rack";
  for (const step of ["hang", "fold", "hang", null]) {
    resident.householdStep = step;
    updateLeisureEffects(renderer, 0, false);
    assert.equal(towels[0].visible, step === "hang");
  }
});
