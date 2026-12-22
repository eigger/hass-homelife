// The floor table (O-12): words, the two dishes on the burner, who eats what and what is left at the end.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { build } from "./fixtures/companion-poses.mjs";

const CATALOG = readFileSync(new URL("../../custom_components/homelife/frontend/view/furniture-catalog.js", import.meta.url), "utf8");
const ICONS = readFileSync(new URL("../../custom_components/homelife/frontend/activity-icons.js", import.meta.url), "utf8");
const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: () => new THREE.MeshStandardMaterial(), kit: {} });
// As the server gives them out, for two and for one.
const COOK = [["stew_cook", "stew_wait"], ["pork_grill", "pork_wait"]], EAT = [["stew_eat", "stew_eat"], ["pork_feed", "pork_taste"]], CLEAR = ["floor_clear", "floor_wipe"];
const ALL = [...COOK, ...EAT, CLEAR, ["pork_eat"]];
const STEPS = [...new Set(ALL.flat())];

function scene() {
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "floor_table", 40 * 0.03, 30 * 0.03);
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  const data = group.userData.floorTable, residentGroups = new Map();
  const renderer = { furnitureGroups: new Map([["table", { group }]]), residentGroups };
  // Each of the two as step or [step, walking].
  const show = (steps, time, motion = true) => {
    residentGroups.forEach((_, id) => { if (!steps[id]) residentGroups.delete(id); });
    steps.forEach((entry, seat) => {
      const [step, walk] = [entry].flat();
      if (residentGroups.get(seat)?.sharedStep !== step) {
        const rig = build("person_casual"), place = built.residentSeats[seat];
        let body = rig.root;
        while (body.parent) body = body.parent;
        body.position.set(place.x, place.y + 0.02 - 0.128 * 1.55, place.z).applyEuler(group.rotation).add(group.position);
        body.rotation.y = group.rotation.y + place.yaw;
        body.scale.setScalar(1.55);
        body.userData.rig ??= rig;
        addChoreProp(body, { activity: `shared_${step}`, id: String(seat) });
        residentGroups.set(seat, { group: body, sharedStep: step, seatIndex: seat, furnitureId: "table", idlePhase: 0.4 + seat, activity: `shared_${step}` });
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
  return { group, data, show, rig: (seat) => residentGroups.get(seat).group.userData.rig };
}
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const shown = (list) => list.filter((one) => one.visible).length;

test("the table is in the catalog and every step has its words and icon", () => {
  assert.ok(OBJECT_CATEGORIES.props.includes("floor_table"));
  assert.ok(CATALOG.includes("  floor_table: '<"));
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  has("furniture_floor_table");
  for (const step of STEPS) {
    const member = { id: "a", kind: "person_casual", activity: "snack", shared_step: step };
    assert.equal(residentActivityKey(member), `act_shared_${step}`);
    assert.equal(residentThought(member), `shared_${step}`);
    for (const part of ["act", "emotion", "thought"]) has(`${part}_shared_${step}`);
    assert.match(ICONS, new RegExp(`shared_${step}[ "]`));
  }
});

test("the stew fills up, is eaten from a bowl each and is cleared away", () => {
  const { data, show } = scene();
  show([], 0);
  assert.ok(!data.work.visible, "only the table and the cushions");
  show(COOK[0], 1);
  assert.ok(data.work.visible && data.stew.visible && !data.grill.visible && shown(data.flames) === 10);
  assert.equal(shown(data.pieces), 0);
  show(COOK[0], 11);
  assert.equal(shown(data.pieces), 4);
  show(COOK[0], 50);
  assert.equal(shown(data.pieces), 10);
  assert.ok(data.bowls.every(({ group, fill }) => group.visible && !fill.visible));
  show(EAT[0], 60);
  const full = data.soup.position.y;
  // Seen from above: over the bottom, below the rim.
  assert.ok(full > 0.03 && full < 0.042);
  assert.ok(data.bowls.every(({ fill }) => fill.visible && fill.position.y < 0.034));
  show(EAT[0], 90);
  assert.ok(data.soup.position.y < full && shown(data.pieces) < 10);
  show(EAT[0], 120);
  assert.ok(shown(data.pieces) === 0 && data.bowls.every(({ fill }) => !fill.visible));
  show(CLEAR, 130);
  assert.ok(data.work.visible && !data.stew.visible && !data.grill.visible && shown(data.flames) === 0 && shown(data.steam) === 0);
  show(CLEAR.map((step) => [step, true]), 131);
  assert.ok(!data.work.visible);
});

test("what is in a bowl or the pot is not under a lid", () => {
  const { group, data, show } = scene();
  show(COOK[0], 0);
  show(EAT[0], 1);
  show(EAT[0], 2);
  for (const [node, color] of [[data.soup, "soup"], [data.bowls[0].fill, "bowl"]]) {
    const from = at(node, [0.02, 0, 0.02]).add(new THREE.Vector3(0, 0.05, 0));
    const [hit] = new THREE.Raycaster(from, new THREE.Vector3(0, -1, 0)).intersectObject(group, true).filter(({ object }) => object.visible);
    let inside = hit.object;
    while (inside && inside !== node) inside = inside.parent;
    assert.ok(inside, `${color} is covered`);
  }
});

test("the pork is turned slice by slice and eaten up", () => {
  const { data, show } = scene();
  const done = () => data.slices.filter(({ done: one }) => one.visible).length;
  show(COOK[1], 1);
  assert.ok(data.grill.visible && !data.stew.visible && done() === 0);
  show(COOK[1], 17);
  assert.equal(done(), 3);
  for (const { raw, done: one } of data.slices) assert.notEqual(raw.visible, one.visible);
  show(EAT[1], 60);
  assert.equal(done(), 6);
  show(EAT[1], 90);
  assert.ok(shown(data.slices.map(({ group }) => group)) < 6);
  show(EAT[1], 120);
  assert.equal(shown(data.slices.map(({ group }) => group)), 0);
});

test("a wrap goes to the friend's mouth, alone to one's own", () => {
  const mouth = (rig) => at(rig.head, rig.head.userData.contacts.mouth);
  for (const steps of [EAT[1], ["pork_eat"]]) {
    const { show, rig } = scene();
    let near = 1, gone = 0;
    for (let time = 0; time < 14; time += 0.05) {
      show(steps, time);
      const { bite } = rig(0).prop.userData.floorMeal;
      if (bite.visible) near = Math.min(near, at(rig(0).prop, [0, 0.01, 0]).distanceTo(mouth(rig(steps.length - 1))));
      else gone++;
    }
    assert.ok(near < 0.12, `${steps} ${near}`);
    assert.ok(gone > 20, "it is eaten");
  }
});

test("alone there is one bowl, and somebody who joins gets the other", () => {
  const { data, show } = scene();
  const bowls = () => data.bowls.map(({ group }) => group.visible);
  show(["stew_cook"], 0);
  assert.deepEqual(bowls(), [true, false]);
  show(["stew_eat", ["stew_eat", true]], 55);
  assert.deepEqual(bowls(), [true, false]);
  const { y } = data.soup.position;
  show(["stew_eat", ["stew_eat", true]], 70);
  assert.ok(data.soup.position.y < y);
  const { y: later } = data.soup.position;
  show(["stew_eat", "stew_eat"], 70.1);
  assert.deepEqual(bowls(), [true, true]);
  assert.ok(Math.abs(data.soup.position.y - later) < 0.001, "the meal goes on where it was");
});

test("whoever stays behind at the step before does not hold the table back", () => {
  const { data, show } = scene();
  for (const steps of [["stew_cook", "stew_eat"], ["stew_eat", "stew_wait"]]) {
    show(steps, 10);
    show(steps, 40);
    assert.ok(data.bowls.every(({ fill }) => fill.visible));
  }
  show(["stew_eat", "floor_wipe"], 60);
  assert.ok(!data.stew.visible);
});

test("nobody jumps, sinks into the mat or bumps heads, and what they hold is in their hands", () => {
  for (const pair of ALL) {
    const { group, show, rig } = scene();
    const seats = pair.map((_, seat) => seat);
    let before = null, low = 1;
    for (let time = 0; time < 12; time += 0.05) {
      show(pair, time);
      const heads = seats.map((seat) => at(rig(seat).head));
      if (heads[1]) assert.ok(heads[0].distanceTo(heads[1]) > 0.3, `${pair} ${time}`);
      const parts = seats.flatMap((seat) => [...rig(seat).hands, ...rig(seat).knees, rig(seat).head]).map((node) => group.worldToLocal(at(node)));
      for (const part of parts) assert.ok(part.y > 0.05, `${pair} ${time} above the mat`);
      if (before) parts.forEach((part, i) => assert.ok(part.distanceTo(before[i]) < 0.045, `${pair} jumps at ${time}`));
      before = parts;
      for (const seat of seats) {
        const { prop, hands } = rig(seat);
        if (prop && time > 1 && time < 1.6) assert.ok(Math.min(...hands.map((one) => at(one).distanceTo(at(prop)))) < 0.14, `${pair[seat]} ${time}`);
      }
      // The ladle and the tongs get down to the food.
      if (pair[0] === "stew_cook" || pair[0] === "pork_grill") {
        const tip = group.worldToLocal(at(rig(0).prop, [0, -0.08, 0]));
        assert.ok(tip.y > 0.125, `${pair} ${time} goes through the table`);
        if (Math.hypot(tip.x, tip.z) < 0.058) low = Math.min(low, tip.y - 0.163);
      }
    }
    if (low < 1) assert.ok(low > 0.004 && low < 0.05, `${pair} ${low}`);
    else assert.ok(!["stew_cook", "pork_grill"].includes(pair[0]), `${pair} never reaches the food`);
  }
});

test("a still picture shows every step half done and does not move", () => {
  const { data, show } = scene();
  const state = () => JSON.stringify([data.steam, data.flames, data.pieces, data.bubbles].flat().map((one) => [one.visible, ...one.position.toArray(), ...one.scale.toArray()]));
  for (const [pair, check] of [
    [COOK[0], () => shown(data.pieces) === 6],
    [EAT[0], () => data.bowls.every(({ fill }) => fill.visible) && shown(data.pieces) > 0 && shown(data.pieces) < 10],
    [COOK[1], () => data.slices.filter(({ done }) => done.visible).length === 3],
    [EAT[1], () => shown(data.slices.map(({ group }) => group)) === 4],
    [CLEAR, () => data.work.visible && !data.stew.visible && !data.grill.visible],
  ]) {
    show(pair, 0, false);
    assert.ok(check(), `${pair}`);
    const first = state();
    show(pair, 33, false);
    assert.equal(state(), first);
  }
});
