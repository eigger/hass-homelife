import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { applyResidentGesture, resetGestureAxes } from "../../custom_components/homelife/frontend/scene/resident-gestures.js";
import { animatePastime, buildPastime, sharedPastimeStep } from "../../custom_components/homelife/frontend/scene/pastimes.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { POSES } from "../../custom_components/homelife/frontend/scene/pose-table.js";
import { animateHobby } from "../../custom_components/homelife/frontend/scene/hobby.js";
import { addTreatProp } from "../../custom_components/homelife/frontend/scene/treats.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";

test("human leisure objects and steps have localized catalog and thoughts", () => {
  for (const kind of ["dumbbells", "exercise_mat", "treadmill", "vacuum_stand", "laundry_basket", "drying_rack", "wardrobe", "curtain", "blinds", "shoe_cabinet", "trash_bin", "turntable", "piano", "guitar", "easel", "aquarium", "planter_box", "comic_shelf", "telescope", "sewing_machine", "camera", "photo_booth", "dartboard", "karaoke", "headphone_stand", "ironing_board", "cleaning_cabinet", "storage_box"]) {
    assert.ok(OBJECT_CATEGORIES.props.includes(kind));
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`furniture_${kind}`]);
  }
  for (const kind of ["ice_cream_freezer", "blender", "food_waste_bin"]) {
    assert.ok(OBJECT_CATEGORIES.appliances.includes(kind));
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`furniture_${kind}`]);
  }
  for (const kind of ["tea_table", "board_game", "game_console"]) {
    assert.ok(OBJECT_CATEGORIES.furniture.includes(kind));
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`furniture_${kind}`]);
  }
  for (const kind of ["home_theater", "puzzle_table"]) {
    assert.ok(OBJECT_CATEGORIES.furniture.includes(kind));
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`furniture_${kind}`]);
  }
  for (const [field, steps] of [["shared", ["meal", "tea", "clear", "move", "think", "console", "win", "lose", "booth_pose", "booth_heart", "booth_print", "booth_look", "popcorn", "popcorn_share", "popcorn_take", "movie", "movie_laugh", "movie_scare", "movie_clap", "dart_throw", "dart_watch", "dart_bull", "puzzle_sort", "puzzle_place", "puzzle_find", "puzzle_done", "karaoke_sing", "karaoke_clap", "karaoke_duet", "karaoke_bow"]], ["exercise", ["walk", "run", "lift", "stretch", "yoga", "rest"]], ["household", ["take_tool", "clean_floor", "return_tool", "collect", "load", "hang", "fold", "store", "choose_outfit", "open_shade", "close_shade", "shoes", "bag", "music", "piano", "guitar", "paint", "admire", "fish", "feed_fish", "clean_tank", "sow", "water", "harvest", "comic", "comic_laugh", "focus_scope", "stargaze", "point_star", "cut_cloth", "sew", "show_sewing", "frame_shot", "take_photo", "check_photo", "headphones_pick", "headphones", "headphones_groove", "pick_ice_cream", "ice_cream", "blend", "juice", "scrape_plate", "lay_shirt", "iron", "show_shirt", "take_cloth", "wipe", "return_cloth", "search_box", "found_item", "take_dustbin", "empty_dustbin"]]]) {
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

test("pastime objects react to each step, hold still with reduced motion and reset when free", () => {
  const ctx = { _stdMat: () => new THREE.MeshStandardMaterial() };
  const build = (kind) => {
    const group = new THREE.Group();
    const { residentAnchor } = buildPastime(ctx, group, kind, 0.5, 0.33);
    assert.ok(Object.values(residentAnchor).every(Number.isFinite), kind);
    return group.userData.pastime;
  };
  const shelf = build("comic_shelf");
  for (const [step, there] of [["comic", false], ["comic_laugh", false], [null, true]]) {
    animatePastime(shelf, step, 1, true);
    assert.equal(shelf.book.visible, there);
  }
  const scope = build("telescope");
  animatePastime(scope, "focus_scope", 1, true);
  assert.notEqual(scope.tube.rotation.x, scope.pitch);
  assert.equal(scope.stars.visible, false);
  animatePastime(scope, "stargaze", 1, false);
  assert.equal(scope.stars.visible, true);
  assert.equal(scope.stars.children[0].scale.x, 1);
  animatePastime(scope, null, 2, true);
  assert.equal(scope.stars.visible, false);
  assert.equal(scope.tube.rotation.x, scope.pitch);
  const machine = build("sewing_machine");
  animatePastime(machine, "cut_cloth", 1, true);
  assert.equal(machine.cloth.visible, true);
  assert.equal(machine.wheel.rotation.x, 0);
  animatePastime(machine, "sew", 1, true);
  assert.notEqual(machine.wheel.rotation.x, 0);
  assert.ok(machine.cloth.position.z < machine.clothZ);
  animatePastime(machine, "show_sewing", 1, true);
  assert.equal(machine.cloth.visible, false);
  assert.equal(machine.needle.position.y, machine.needleY);
  const camera = build("camera");
  animatePastime(camera, "frame_shot", 1, true);
  assert.notEqual(camera.ring.rotation.z, 0);
  animatePastime(camera, "take_photo", 2.1, true);
  assert.equal(camera.flash.visible, true);
  assert.ok(camera.shutter.position.y < camera.shutterY);
  for (const [step, motion] of [["take_photo", false], ["check_photo", true], [null, true]]) {
    animatePastime(camera, step, 2.1, motion);
    assert.equal(camera.flash.visible, false);
    assert.equal(camera.shutter.position.y, camera.shutterY);
  }
});

test("the photo booth and the home theater follow the people who arrived and reset when they leave", () => {
  const ctx = { _stdMat: () => new THREE.MeshStandardMaterial() };
  const groups = new Map(["photo_booth", "home_theater"].map((kind) => {
    const group = new THREE.Group();
    const built = buildPastime(ctx, group, kind, 0.9, 0.5);
    if (kind === "photo_booth") assert.ok(built.residentSeats[0].x - built.residentSeats[1].x > 0.3);
    return [kind, { group }];
  }));
  const residentGroups = new Map();
  const renderer = { furnitureGroups: groups, residentGroups };
  const booth = groups.get("photo_booth").group.userData.pastime, { film, ...theater } = groups.get("home_theater").group.userData.pastime;
  const shown = () => Object.keys(film).filter((name) => film[name].visible).join();
  const set = (steps, id, walk = null) => {
    residentGroups.clear();
    steps.forEach((sharedStep, i) => residentGroups.set(String(i), { sharedStep, walk, furnitureId: id === "home_theater" ? "sofa" : id, gameScreen: id === "home_theater" ? id : null }));
  };
  set(["booth_pose", "booth_pose"], "photo_booth", {});
  updateLeisureEffects(renderer, 2.1, true);
  assert.equal(booth.bulbs.visible, false);
  set(["booth_heart", "booth_heart"], "photo_booth");
  updateLeisureEffects(renderer, 2.1, true);
  assert.ok(booth.bulbs.visible && booth.flash.visible && booth.strip.visible);
  assert.equal(shown(), "");
  updateLeisureEffects(renderer, 2.1, false);
  assert.ok(!booth.flash.visible && booth.strip.visible);
  // The strip is in one place only, also while the friend still shows the step before.
  set(["booth_heart", "booth_print"], "photo_booth");
  assert.equal(sharedPastimeStep(booth, "photo_booth", residentGroups.values()), "booth_print");
  updateLeisureEffects(renderer, 2.1, true);
  assert.ok(booth.bulbs.visible && !booth.strip.visible && !booth.flash.visible);
  for (const [step, name] of [["popcorn_share", "title"], ["popcorn", "title"], ["movie", "movie"], ["movie_laugh", "laugh"], ["movie_scare", "scare"], ["movie_clap", "end"]]) {
    set([step], "home_theater");
    updateLeisureEffects(renderer, 3, true);
    assert.equal(shown(), name, step);
    assert.equal(booth.bulbs.visible, false);
  }
  updateLeisureEffects(renderer, 9, false);
  assert.equal(theater.boat.position.x, 0);
  residentGroups.clear();
  updateLeisureEffects(renderer, 3, true);
  assert.equal(shown(), "");
});

test("darts, a puzzle, karaoke and headphones follow their users and reset when free", () => {
  const mat = () => new THREE.MeshStandardMaterial();
  const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: mat, kit: { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), texBlob: new THREE.Texture() } });
  const furnitureGroups = new Map(["dartboard", "puzzle_table", "karaoke", "headphone_stand"].map((kind) => {
    const group = new THREE.Group();
    const built = buildFurnitureModel(ctx, group, kind, 0.95, 0.72);
    assert.ok(Object.values(built.residentAnchor).every(Number.isFinite), kind);
    return [kind, { group }];
  }));
  const residentGroups = new Map(), renderer = { furnitureGroups, residentGroups };
  const party = (kind) => furnitureGroups.get(kind).group.userData.party;
  const show = (kind, steps, time, motion = true, extra = {}) => {
    residentGroups.clear();
    steps.forEach((step, seatIndex) => residentGroups.set(String(seatIndex), { walk: null, idlePhase: 0, currentRoomId: "den", furnitureId: kind, seatIndex,
      ...(kind === "headphone_stand" ? { householdId: kind, householdStep: step } : { sharedStep: step }), ...extra }));
    updateLeisureEffects(renderer, time, motion);
  };
  const darts = party("dartboard"), stuck = () => darts.darts.filter((one) => one.visible).length;
  show("dartboard", [], 1);
  assert.equal(stuck(), 0);
  // Each round of the throw puts one more dart in the board, by way of the air.
  const total = POSES.shared_dart_throw.cycle.beats.reduce((sum, [, length]) => sum + length, 0);
  const seen = [];
  let flew = 0;
  for (let time = 0; time < total * 6; time += 0.05) {
    show("dartboard", ["dart_throw", "dart_watch"], time);
    if (seen.at(-1) !== stuck()) seen.push(stuck());
    if (darts.flying.visible) flew++;
  }
  assert.ok(seen.every((count, i) => !i || count === seen[i - 1] + 1 || count === 0) && Math.max(...seen) === 3 && flew > 6);
  show("dartboard", ["lose", "win"], 1);
  assert.deepEqual(darts.lamps.map((lamp) => lamp.visible), [false, true]);
  show("dartboard", ["dart_throw", "dart_watch"], 1, true, { walk: {} });
  assert.equal(stuck(), 0);
  // Reduced motion shows one still, whatever the time.
  for (const time of [1, 2.1, 9]) {
    show("dartboard", ["dart_throw", "dart_watch"], time, false);
    assert.ok(stuck() === 3 && !darts.flying.visible);
  }

  const puzzle = party("puzzle_table");
  show("puzzle_table", ["puzzle_place", "puzzle_find"], 100);
  assert.equal(puzzle.count, 5);
  show("puzzle_table", ["puzzle_place", "puzzle_find"], 150);
  assert.equal(puzzle.count, 8);
  show("puzzle_table", ["puzzle_place", "puzzle_find"], 155, false);
  assert.equal(puzzle.count, 5);
  show("puzzle_table", ["puzzle_find", "puzzle_place"], 160);
  assert.equal(puzzle.count, 8);
  show("puzzle_table", ["puzzle_done", "puzzle_done"], 200);
  assert.ok(puzzle.count === 12 && puzzle.pieces.every(({ piece, home }) => piece.position.equals(home)));
  show("puzzle_table", [], 201);
  assert.equal(puzzle.count, 5);

  const stage = party("karaoke");
  show("karaoke", ["karaoke_sing", "karaoke_clap"], 1);
  assert.ok(stage.song.visible && stage.notes.every((note) => note.visible) && renderer.musicRooms.has("den"));
  const still = () => JSON.stringify([stage.ball.rotation.y, stage.notes.map((note) => [note.position.y, note.rotation.z])]);
  show("karaoke", ["karaoke_sing", "karaoke_clap"], 1, false);
  const first = still();
  show("karaoke", ["karaoke_sing", "karaoke_clap"], 4.3, false);
  assert.ok(still() === first && !renderer.musicRooms);
  show("karaoke", ["karaoke_bow", "karaoke_bow"], 1);
  assert.ok(stage.song.visible && stage.notes.every((note) => !note.visible) && !renderer.musicRooms);
  show("karaoke", [], 1);
  assert.ok(!stage.song.visible && stage.ball.rotation.y === 0);

  const stand = party("headphone_stand");
  show("headphone_stand", ["headphones"], 1);
  assert.ok(!stand.headset.visible && stand.light.visible);
  show("headphone_stand", [], 1);
  assert.ok(stand.headset.visible && !stand.light.visible);
});

test("the freezer, blender and food waste bin open and run only while in use", () => {
  const mat = () => new THREE.MeshStandardMaterial();
  const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: mat, kit: { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), texBlob: new THREE.Texture() } });
  const furnitureGroups = new Map(["ice_cream_freezer", "blender", "food_waste_bin"].map((kind) => {
    const group = new THREE.Group();
    const built = buildFurnitureModel(ctx, group, kind, 0.5, 0.36);
    assert.ok(Object.values(built.residentAnchor).every(Number.isFinite), kind);
    return [kind, { group }];
  }));
  const residentGroups = new Map(), renderer = { furnitureGroups, residentGroups };
  const show = (kind, step, time, motion = true, walk = null) => {
    residentGroups.clear();
    if (step) residentGroups.set("a", { walk, householdId: kind, householdStep: step });
    updateLeisureEffects(renderer, time, motion);
    return furnitureGroups.get(kind).group.userData.treat;
  };
  const closed = show("ice_cream_freezer", null, 1).lid.position.x;
  assert.ok(show("ice_cream_freezer", "pick_ice_cream", 1).lid.position.x < 0);
  assert.equal(show("ice_cream_freezer", "ice_cream", 1).lid.position.x, closed);
  assert.equal(show("ice_cream_freezer", "pick_ice_cream", 1, true, {}).lid.position.x, closed);

  const mixer = show("blender", "blend", 1.3);
  assert.ok(mixer.juice.visible && mixer.fruit.rotation.y > 0);
  const low = mixer.juice.scale.y;
  show("blender", "blend", 9);
  assert.ok(low < 0.5 && mixer.juice.scale.y === 1);
  // The fruit reaches out of the juice, up to the glass.
  const radius = mixer.juice.geometry.parameters.radiusTop;
  for (const piece of mixer.fruit.children) {
    const out = Math.hypot(piece.position.x, piece.position.z) + piece.geometry.parameters.radius;
    assert.ok(out > radius + 0.003 && out < 0.036);
  }
  show("blender", "blend", 1.3, false);
  assert.ok(mixer.juice.visible && mixer.fruit.rotation.y === 0 && mixer.machine.position.y === mixer.top);
  show("blender", "juice", 1);
  assert.ok(!mixer.juice.visible && !mixer.fruit.visible);
  show("blender", null, 1);
  assert.ok(!mixer.juice.visible && mixer.fruit.visible);

  const bin = show("food_waste_bin", "scrape_plate", 1);
  assert.ok(bin.cover.rotation.x < -1.5 && bin.scraps.every((scrap) => scrap.visible));
  show("food_waste_bin", "scrape_plate", 1, false);
  assert.ok(bin.cover.rotation.x < -1.5 && bin.scraps.every((scrap) => !scrap.visible));
  show("food_waste_bin", null, 1);
  assert.ok(bin.cover.rotation.x === 0 && bin.scraps.every((scrap) => !scrap.visible));
});

test("the ironing board, cleaning cabinet, storage box and robot follow their user and reset", () => {
  const mat = () => new THREE.MeshStandardMaterial();
  const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: mat, kit: { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), texBlob: new THREE.Texture() } });
  const kinds = ["ironing_board", "cleaning_cabinet", "storage_box", "robot_vacuum", "trash_bin"];
  const furnitureGroups = new Map(kinds.map((kind) => {
    const group = new THREE.Group();
    const built = buildFurnitureModel(ctx, group, kind, 0.6, 0.36);
    assert.ok(Object.values(built.residentAnchor).every(Number.isFinite), kind);
    return [kind, { group }];
  }));
  const residentGroups = new Map();
  const renderer = { furnitureGroups, residentGroups, routingWorld: { furniture: kinds.map((id) => ({ id, room_id: "den" })) } };
  const show = (kind, step, time = 1, motion = true, extra = {}) => {
    residentGroups.clear();
    if (step) residentGroups.set("a", { walk: null, currentRoomId: "den", householdId: kind, householdStep: step, ...extra });
    updateLeisureEffects(renderer, time, motion);
  };
  const upkeep = (kind) => furnitureGroups.get(kind).group.userData.upkeep;

  const board = upkeep("ironing_board"), parked = () => board.iron.position.toArray().every((v, i) => v === board.park[i]);
  show();
  assert.ok(parked() && !board.shirt.visible);
  show("ironing_board", "lay_shirt");
  assert.ok(parked() && board.shirt.visible);
  show("ironing_board", "iron", 1);
  const at = board.iron.position.x;
  show("ironing_board", "iron", 2);
  assert.ok(at !== board.iron.position.x && board.steam.every((puff) => puff.visible));
  // Reduced motion shows one still.
  show("ironing_board", "iron", 1, false);
  const still = board.iron.position.x;
  show("ironing_board", "iron", 2.3, false);
  assert.ok(!parked() && board.iron.position.x === still && board.steam.every((puff) => !puff.visible));
  show("ironing_board", "show_shirt");
  assert.ok(parked() && !board.shirt.visible);

  const cabinet = upkeep("cleaning_cabinet"), open = () => cabinet.doors.every((door) => door.rotation.y !== 0);
  show("cleaning_cabinet", "take_cloth");
  assert.ok(open() && cabinet.cloth.visible);
  // The cloth is gone while somebody wipes the dresser with it, but not the one of another cabinet.
  show("dresser", "wipe", 1, true, { householdSource: "cleaning_cabinet" });
  assert.ok(!open() && !cabinet.cloth.visible);
  show("dresser", "wipe", 1, true, { householdSource: "other_cabinet" });
  assert.ok(cabinet.cloth.visible);
  // On the way back it is still in the hand.
  show("cleaning_cabinet", "return_cloth", 1, true, { walk: {} });
  assert.ok(!open() && !cabinet.cloth.visible);
  show("cleaning_cabinet", "return_cloth");
  assert.ok(open() && !cabinet.cloth.visible);

  const chest = upkeep("storage_box");
  show("storage_box", "search_box");
  assert.ok(chest.cover.rotation.x < -1.5 && chest.bear.visible);
  show("storage_box", "found_item");
  assert.ok(chest.cover.rotation.x < -1.5 && !chest.bear.visible);

  const { flap } = furnitureGroups.get("robot_vacuum").group.userData.robotVacuum;
  const { trashLid } = furnitureGroups.get("trash_bin").group.userData;
  show("robot_vacuum", "take_dustbin");
  assert.ok(flap.rotation.x < -1.5 && trashLid.rotation.z === 0);
  show("trash_bin", "empty_dustbin", 1, true, { householdSource: "robot_vacuum" });
  assert.ok(flap.rotation.x < -1.5 && trashLid.rotation.z < 0);

  show();
  assert.ok(parked() && !board.shirt.visible && !open() && cabinet.cloth.visible && chest.bear.visible);
  assert.ok(chest.cover.rotation.x === 0 && flap.rotation.x === 0 && trashLid.rotation.z === 0);
  assert.ok(chest.things.every((thing, i) => thing.position.y === chest.thingY[i]));
});

test("the juice shows through its cup", () => {
  const parts = [];
  const part = (geometry, color) => { const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color })); parts.push(mesh); return mesh; };
  assert.ok(addTreatProp(part, "household_juice"));
  const [juice, cup] = parts;
  assert.ok(!juice.material.transparent && cup.material.transparent && cup.material.opacity < 0.5);
  assert.ok(cup.geometry.parameters.radiusTop > juice.geometry.parameters.radiusTop);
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
  const tool = [{ name: "vacuum" }], towels = [{}];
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
