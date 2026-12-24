// The yut mat (O-12): words, the hanbok, the sticks on their way, the pieces and what is left at the end.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";
import { residentOutfit } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { build } from "./fixtures/companion-poses.mjs";

const CATALOG = readFileSync(new URL("../../custom_components/homelife/frontend/view/furniture-catalog.js", import.meta.url), "utf8");
const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: () => new THREE.MeshStandardMaterial(), kit: {} });
// As the server gives them out: seat 0 and seat 1 of every tick. The result takes turns.
const PAIRS = [["yut_throw", "yut_watch"], ["yut_watch", "yut_throw"], ["yut_move", "yut_point"],
  ["yut_cheer", "yut_groan"], ["yut_groan", "yut_cheer"], ["yut_gather", "yut_tidy"]];
const STEPS = [...new Set(PAIRS.flat())];

function scene() {
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "yut_mat", 40 * 0.03, 30 * 0.03);
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  const data = group.userData.yut, residentGroups = new Map();
  const renderer = { furnitureGroups: new Map([["mat", { group }]]), residentGroups };
  // Each of the two as step or [step, walking].
  const show = (steps, time, motion = true) => {
    residentGroups.forEach((_, id) => { if (!steps[id]) residentGroups.delete(id); });
    steps.forEach((entry, seat) => {
      const [step, walk] = [entry].flat(), old = residentGroups.get(seat);
      if (old?.sharedStep !== step) {
        const rig = build("person_casual"), place = built.residentSeats[seat];
        let body = rig.root;
        while (body.parent) body = body.parent;
        body.position.set(place.x, place.y + 0.02 - 0.128 * 1.55, place.z).applyEuler(group.rotation).add(group.position);
        body.rotation.y = group.rotation.y + place.yaw;
        body.scale.setScalar(1.55);
        body.userData.rig ??= rig;
        addChoreProp(body, { activity: `shared_${step}`, id: String(seat) });
        residentGroups.set(seat, { group: body, sharedStep: step, furnitureId: "mat", idlePhase: 0.4 + seat, activity: `shared_${step}` });
      }
      residentGroups.get(seat).walk = walk ? {} : null;
    });
    group.updateMatrixWorld(true);
    for (const info of residentGroups.values()) {
      applyCharacterMotion(info.group.userData.rig, { activity: info.activity, sitting: true, motion, time, phase: info.idlePhase, furniture: group });
      info.group.updateMatrixWorld(true);
    }
    updateLeisureEffects(renderer, time, motion);
    group.updateMatrixWorld(true);
  };
  return { group, built, data, show, rig: (seat) => residentGroups.get(seat).group.userData.rig };
}
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const layout = (data) => [...data.sticks, ...data.pieces.flat()].map((one) => [one.visible, ...one.position.toArray(), ...one.rotation.toArray().slice(0, 3)]);

test("the mat is in the catalog and every step and record has its words", () => {
  assert.ok(!Object.values(OBJECT_CATEGORIES).flat().includes("yut_mat"), "it comes out by itself");
  assert.ok(CATALOG.includes("  yut_mat: '<"));
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  for (const step of STEPS) {
    const member = { id: "a", kind: "person_casual", activity: "play", shared_step: step };
    assert.equal(residentActivityKey(member), `act_shared_${step}`);
    assert.equal(residentThought(member), `shared_${step}`);
    for (const part of ["act", "emotion", "thought"]) has(`${part}_shared_${step}`);
    assert.equal(residentOutfit({ ...member, comfort: "cold" }), "hanbok");
    assert.equal(residentOutfit({ ...member, kind: "cat" }), null);
  }
  has("furniture_yut_mat");
  for (const lang of ["en", "ko"]) assert.ok(messages[lang].journal_resident_yutnori.includes("{friend}"));
  const day = { local_date: "2026-09-25", event_time: 1790340000, journal: [{ id: "y", event: "resident_yutnori", at: 1790330000, resident_id: "a" }] };
  assert.deepEqual(todayHighlights(day, "UTC").map(({ id }) => id), ["y"]);
});

test("the four sticks fly from the hands onto the blanket and come back, never twice", () => {
  const { group, data, show, rig } = scene();
  show([], 0);
  for (const pair of PAIRS.slice(0, 2)) {
    const thrower = pair.indexOf("yut_throw");
    let high = 0, held = 0, before = null, faces = new Set();
    for (let time = 0; time < 24; time += 0.05) {
      show(pair, time);
      const { bundle } = rig(thrower).prop.userData.yut;
      const flying = data.sticks.filter((one) => one.visible).length;
      assert.equal(flying, bundle.visible ? 0 : 4, `${pair} ${time}`);
      held += bundle.visible;
      const places = bundle.visible ? data.sticks.map(() => group.worldToLocal(at(bundle))) : data.sticks.map((one) => one.position.clone());
      if (before) places.forEach((place, i) => assert.ok(place.distanceTo(before[i]) < 0.12, `stick jumps at ${time}: ${place.distanceTo(before[i])}`));
      before = places;
      high = Math.max(high, ...places.map(({ y }) => y));
      assert.ok(places.every(({ y }) => y > 0.02));
      if (!bundle.visible && data.sticks.every((one) => one.position.y < 0.05)) faces.add(data.sticks.filter((one) => Math.abs(one.rotation.z) > 3).length);
    }
    assert.ok(high > 0.4 && held > 20, `${high} ${held}`);
    assert.ok(faces.size >= 3, "the throws differ");
  }
  // Four frames a second may skip the flight, not the throw.
  const slow = scene();
  for (let time = 0; time < 24; time += 0.7) slow.show(PAIRS[0], time);
  assert.ok(slow.data.thrown >= 2);
});

test("a piece goes onto the board under the hand and stays there for the result", () => {
  const { group, data, show, rig } = scene();
  const on = () => data.pieces[0].filter((piece) => piece.position.x < 0.11).length;
  let near = 1, before = null;
  for (let time = 0; time < 11; time += 0.05) {
    show(PAIRS[2], time);
    const now = data.pieces[0].map((piece) => piece.position.clone());
    if (before) now.forEach((place, i) => {
      if (place.distanceTo(before[i]) > 0.001) near = Math.min(near, group.worldToLocal(at(rig(0).hands[1])).distanceTo(place));
      assert.ok(place.distanceTo(before[i]) < 0.03, `piece jumps at ${time}`);
    });
    before = now;
  }
  const count = on();
  assert.ok(count >= 2 && near < 0.12, `${count} ${near}`);
  // The one still under the hand arrives with the next step.
  const under = Number(data.tapping);
  show(PAIRS[3], 12);
  assert.equal(on(), count + under);
  assert.ok(data.pieces[1].every((piece) => piece.position.x < -0.15));
});

test("everything is packed up in turn and set out again once both have left", () => {
  const { data, show } = scene();
  show([], 0);
  const start = layout(data);
  show(PAIRS[0], 1);
  show(PAIRS[0], 3.5);
  show(PAIRS[5], 100);
  const left = () => data.pieces.flat().filter((piece) => piece.visible).length;
  assert.equal(left(), 8);
  assert.ok(!data.pouch.visible && data.sticks.every((one) => !one.visible), "in their hands");
  show(PAIRS[5], 113);
  assert.equal(left(), 5);
  show(PAIRS[5], 150);
  assert.equal(left(), 0);
  // One walks off: the other goes on, then the mat is as it was.
  show([["yut_gather", true], "yut_tidy"], 151);
  assert.ok(!data.pouch.visible && data.sticks.every((one) => one.visible));
  show(PAIRS[5].map((step) => [step, true]), 152);
  assert.deepEqual(layout(data), start);
  assert.ok(data.pouch.visible);
});

test("nobody jumps, sinks into the mat or bumps heads, and what they hold is in their hands", () => {
  for (const pair of PAIRS) {
    const { group, show, rig } = scene();
    let before = null;
    for (let time = 0; time < 12; time += 0.05) {
      show(pair, time);
      const heads = [0, 1].map((seat) => at(rig(seat).head));
      assert.ok(heads[0].distanceTo(heads[1]) > 0.32, `${pair} ${time}`);
      const parts = [0, 1].flatMap((seat) => [...rig(seat).hands, ...rig(seat).knees, rig(seat).head]).map((node) => group.worldToLocal(at(node)));
      for (const part of parts) assert.ok(part.y > 0.05, `${pair} ${time} above the mat`);
      if (before) parts.forEach((part, i) => assert.ok(part.distanceTo(before[i]) < 0.04, `${pair} jumps at ${time}`));
      before = parts;
      for (const seat of [0, 1]) {
        const { prop, hands } = rig(seat);
        if (prop && time > 0.9 && time < 1.6) assert.ok(Math.min(...hands.map((one) => at(one).distanceTo(at(prop)))) < 0.09, `${pair[seat]} ${time}`);
      }
    }
  }
});

test("a still picture shows the sticks in the hands and half of the pieces packed", () => {
  const { data, show, rig } = scene();
  show(PAIRS[0], 0, false);
  assert.ok(rig(0).prop.userData.yut.bundle.visible && data.sticks.every((one) => !one.visible));
  show(PAIRS[5], 0, false);
  assert.equal(data.pieces.flat().filter((piece) => piece.visible).length, 4);
});

test("the sticks leave the hands that throw them, whenever the step begins", () => {
  // The middle of a flight: at first, after the other one's throw, and after a sync drew a still.
  for (const [first, from] of [[null, 0], [PAIRS[0], 1.6], [PAIRS[0], 2.4]]) {
    for (const start of [2.3, 2.5]) {
      const { group, data, show, rig } = scene();
      if (first) show(first, from);
      const pair = first ? PAIRS[1] : PAIRS[0], thrower = pair.indexOf("yut_throw"), thrown = data.thrown ?? 0;
      show(pair, start);
      const hands = group.worldToLocal(at(rig(thrower).prop));
      assert.equal(Math.sign(data.sticks[0].userData.from.x), Math.sign(hands.x));
      assert.ok(data.sticks[0].userData.from.distanceTo(hands) < 0.02);
      assert.ok(data.thrown > thrown);
    }
  }
  const { data, show } = scene();
  show(PAIRS[0], 2.2);
  show(PAIRS[0], 0, false);
  show(PAIRS[0], 2.3);
  show(PAIRS[0], 2.35);
  assert.equal(data.thrown, 1);
});

test("somebody who stays behind at an earlier step leaves only one set of sticks", () => {
  const { data, show, rig } = scene();
  for (let time = 0; time < 6; time += 0.1) {
    show(["yut_throw", "yut_throw"], time);
    const sets = [0, 1].filter((seat) => rig(seat).prop.userData.yut.bundle.visible).length + data.sticks[0].visible;
    assert.equal(sets, 1, `${time}`);
  }
  show(["yut_throw", "yut_point"], 7);
  assert.ok(data.sticks[0].visible && !rig(0).prop.userData.yut.bundle.visible);
  // The other one packs up all the same.
  show(["yut_cheer", "yut_tidy"], 20);
  show(["yut_cheer", "yut_tidy"], 60);
  assert.ok(data.pieces.flat().every((piece) => !piece.visible));
});

test("a piece on its way arrives when the next step comes", () => {
  const { data, show } = scene();
  show(PAIRS[2], 0.5);
  show(PAIRS[2], 1.6);
  const { x } = data.pieces[0][0].position;
  assert.ok(x < 0.15);
  show(PAIRS[3], 1.65);
  assert.ok(data.pieces[0][0].position.x <= x);
  assert.equal(data.moved, 1);
});

test("the result shows a game under way without motion, too", () => {
  const { data, show } = scene();
  show(PAIRS[3], 0, false);
  assert.ok(data.pieces[0].some((piece) => piece.position.x < 0.11));
  assert.ok(data.sticks.some((one) => Math.abs(one.rotation.z) > 3));
});
