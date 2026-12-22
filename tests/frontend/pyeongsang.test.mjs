// The pyeongsang (O-12): words, the props of each step, the nap and what is put away.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { residentSeatAnchor } from "../../custom_components/homelife/frontend/resident-seats.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { build } from "./fixtures/companion-poses.mjs";

const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: () => new THREE.MeshStandardMaterial(), kit: {} });
const STEPS = ["slice", "wait", "eat", "fan", "cool", "nap", "lull", "stretch", "tidy"];

function scene() {
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "pyeongsang", 1.2, 0.9);
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  const data = group.userData.pyeongsang, residentGroups = new Map();
  const renderer = { furnitureGroups: new Map([["bench", { group }]]), residentGroups };
  // Each of the two as step or [step, walking].
  const show = (steps, time, motion = true) => {
    residentGroups.forEach((_, id) => { if (!steps[id]) residentGroups.delete(id); });
    steps.forEach((entry, seat) => {
      const [step, walk] = [entry].flat(), old = residentGroups.get(seat);
      if (old?.sharedStep !== `pyeongsang_${step}`) {
        const rig = build("person_casual"), place = built.residentSeats[seat];
        let body = rig.root;
        while (body.parent) body = body.parent;
        body.position.set(place.x, place.y + 0.02 - 0.128 * 1.55, place.z).applyEuler(group.rotation).add(group.position);
        body.rotation.y = group.rotation.y + place.yaw;
        body.scale.setScalar(1.55);
        body.userData.rig ??= rig;
        addChoreProp(body, { activity: `shared_pyeongsang_${step}`, id: String(seat) });
        residentGroups.set(seat, { group: body, sharedStep: `pyeongsang_${step}`, furnitureId: "bench", idlePhase: 0.4 + seat, activity: `shared_pyeongsang_${step}` });
      }
      residentGroups.get(seat).walk = walk ? {} : null;
    });
    group.updateMatrixWorld(true);
    for (const info of residentGroups.values()) {
      const nap = info.sharedStep === "pyeongsang_nap";
      applyCharacterMotion(info.group.userData.rig, { activity: info.activity, sitting: !nap, sleeping: nap, motion, time, phase: info.idlePhase, furniture: group });
      info.group.updateMatrixWorld(true);
    }
    updateLeisureEffects(renderer, time, motion);
  };
  return { group, built, data, show, rig: (seat) => residentGroups.get(seat).group.userData.rig };
}
const shown = (list) => list.filter((one) => one.visible).length;
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));

test("the bench is in the catalog and every step and record has its words", () => {
  assert.ok(OBJECT_CATEGORIES.props.includes("pyeongsang"));
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  for (const step of STEPS) {
    const member = { id: "a", kind: "person_casual", activity: "play", shared_step: `pyeongsang_${step}` };
    assert.equal(residentActivityKey(member), `act_shared_pyeongsang_${step}`);
    assert.equal(residentThought(member), `shared_pyeongsang_${step}`);
    assert.equal(residentThought({ ...member, comfort: "hot" }), `shared_pyeongsang_${step}`);
    for (const part of ["act", "emotion", "thought"]) has(`${part}_shared_pyeongsang_${step}`);
  }
  has("furniture_pyeongsang");
  for (const lang of ["en", "ko"]) assert.ok(messages[lang].journal_resident_pyeongsang.includes("{friend}"));
  const day = { local_date: "2026-07-20", event_time: 1784550000, journal: [{ id: "p", event: "resident_pyeongsang", at: 1784540000, resident_id: "a" }] };
  assert.deepEqual(todayHighlights(day, "UTC").map(({ id }) => id), ["p"]);
});

test("the melon is cut, eaten down to the rinds and cleared away", () => {
  const { data, show, rig } = scene();
  show([], 1);
  assert.ok(!data.work.visible);
  show(["slice", "wait"], 1);
  assert.ok(data.work.visible && data.melon.visible && !data.pillow.visible);
  assert.equal(shown(data.slices), 0);
  let melon = data.work;
  data.melon.traverseAncestors((node) => { if (node === data.work) melon = null; });
  assert.equal(melon, null, "the melon stands on the bench");
  const whole = data.rest.scale.z;
  show(["slice", "wait"], 24);
  assert.equal(shown(data.slices), 3);
  assert.ok(data.rest.scale.z < whole);
  show(["slice", "wait"], 50);
  assert.ok(shown(data.slices) === 6 && !data.melon.visible);
  // Two are in the hands from the start; bites go from the tip down, then the next two are taken.
  show(["eat", "eat"], 51);
  assert.equal(shown(data.slices), 4);
  assert.equal(shown(rig(0).prop.userData.bites), 3);
  show(["eat", "eat"], 61);
  assert.deepEqual(rig(0).prop.userData.bites.map((bite) => bite.visible), [false, false, true]);
  show(["eat", "eat"], 70);
  assert.deepEqual([shown(data.slices), shown(data.rinds), shown(rig(1).prop.userData.bites)], [2, 2, 3]);
  show(["fan", "cool"], 110);
  assert.deepEqual([shown(data.slices), shown(data.rinds)], [0, 6]);
  show(["nap", "lull"], 160);
  assert.ok(data.pillow.visible && data.tray.visible);
  show(["stretch", "tidy"], 220);
  assert.ok(!data.tray.visible && rig(1).prop.visible, "the tray is in the hands");
  // One walks off: the rest stays for the other, and nothing is left without anybody.
  show([["stretch", true], "tidy"], 221);
  assert.ok(data.work.visible);
  show([["stretch", true], ["tidy", true]], 222);
  assert.ok(!data.work.visible);
  show([], 223);
  assert.ok(!data.work.visible);
});

test("a step starts from its beginning although a sync draws a still first", () => {
  const { data, show, rig } = scene();
  show(["slice", "wait"], 900);
  // As setResidents does when the step changes.
  show(["eat", "eat"], 0, false);
  show(["eat", "eat"], 955);
  assert.deepEqual([shown(data.slices), shown(data.rinds), shown(rig(0).prop.userData.bites)], [4, 0, 3]);
  show(["eat", "eat"], 0, false);
  show(["eat", "eat"], 975);
  assert.deepEqual([shown(data.slices), shown(data.rinds)], [2, 2], "a sync within the step keeps its time");
});

test("hands stay over the bench, slices reach the mouth and fans stay in the hand", () => {
  const { group, show, rig } = scene();
  let mouth = Infinity;
  for (const steps of [["slice", "wait"], ["eat", "eat"], ["fan", "cool"], ["stretch", "tidy"]]) {
    for (let time = 0; time < 8; time += 0.2) {
      show(steps, time);
      const heads = [0, 1].map((seat) => group.worldToLocal(at(rig(seat).head)));
      assert.ok(heads[0].distanceTo(heads[1]) > 0.35, `${steps} ${time}`);
      for (const seat of [0, 1]) {
        for (const part of [...rig(seat).knees, ...rig(seat).hands]) assert.ok(group.worldToLocal(at(part)).y > 0.18, `${steps[seat]} ${time}`);
        if (["wait", "fan"].includes(steps[seat])) assert.ok(at(rig(seat).prop).distanceTo(at(rig(seat).hands[1])) < 0.04);
      }
      if (steps[0] === "eat") mouth = Math.min(mouth, at(rig(0).prop, [0, 0.066, 0]).distanceTo(at(rig(0).head, rig(0).head.userData.contacts.mouth)));
    }
  }
  assert.ok(mouth < 0.06, `${mouth}`);
});

test("whoever naps lies beside the friend, within the bench", () => {
  const { built } = scene();
  const spot = residentSeatAnchor(built, 0, true);
  assert.equal(spot, built.residentAnchor);
  assert.ok(spot.x - built.residentSeats[1].x > 0.6 && spot.x + 0.17 < 0.6);
  assert.equal(spot.y, built.height);
});
