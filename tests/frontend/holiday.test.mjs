// The holiday table (O-12): words, the hanbok, what each step shows and how the two answer each other.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";
import { planResidentUpdates, residentOutfit } from "../../custom_components/homelife/frontend/resident-diff.js";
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
// As the server gives them out: seat 0 and seat 1 of every tick.
const PAIRS = [["seollal_bow", "seollal_receive"], ["seollal_thank", "seollal_give"], ["seollal_eat", "seollal_eat"],
  ["chuseok_fill", "chuseok_shape"], ["chuseok_laugh", "chuseok_show"], ["chuseok_feed", "chuseok_taste"], ["holiday_clear", "holiday_wipe"]];
const STEPS = [...new Set(PAIRS.flat())];

function scene() {
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "holiday_table", 42 * 0.03, 34 * 0.03);
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  const data = group.userData.holiday, residentGroups = new Map();
  const renderer = { furnitureGroups: new Map([["table", { group }]]), residentGroups };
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
        residentGroups.set(seat, { group: body, sharedStep: step, furnitureId: "table", idlePhase: 0.4 + seat, activity: `shared_${step}` });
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
const shown = (list) => list.filter((one) => one.visible).length;
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const mouth = (rig) => at(rig.head, rig.head.userData.contacts.mouth);

test("the table is in the catalog and every step and record has its words", () => {
  assert.ok(!Object.values(OBJECT_CATEGORIES).flat().includes("holiday_table"), "it comes out by itself");
  assert.ok(CATALOG.includes("  holiday_table: '<"));
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  for (const step of STEPS) {
    const member = { id: "a", kind: "person_casual", activity: "play", shared_step: step };
    assert.equal(residentActivityKey(member), `act_shared_${step}`);
    assert.equal(residentThought(member), `shared_${step}`);
    for (const part of ["act", "emotion", "thought"]) has(`${part}_shared_${step}`);
  }
  has("furniture_holiday_table");
  for (const event of ["resident_seollal", "resident_chuseok"]) {
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`journal_${event}`].includes("{friend}"));
    const day = { local_date: "2026-09-25", event_time: 1790340000, journal: [{ id: "h", event, at: 1790330000, resident_id: "a" }] };
    assert.deepEqual(todayHighlights(day, "UTC").map(({ id }) => id), ["h"]);
  }
});

test("hanbok is worn for the whole holiday, over a coat, and by people only", () => {
  const member = { id: "a", kind: "person_casual", activity: "play" };
  for (const step of STEPS) {
    assert.equal(residentOutfit({ ...member, shared_step: step }), "hanbok");
    assert.equal(residentOutfit({ ...member, shared_step: step, comfort: "cold" }), "hanbok");
    assert.equal(residentOutfit({ ...member, kind: "cat", shared_step: step }), null);
  }
  assert.equal(residentOutfit({ ...member, shared_step: "kimjang_rub" }), null);
  // They change back as soon as it is over.
  const { next } = planResidentUpdates(new Map(), [{ ...member, shared_step: "holiday_wipe" }]);
  assert.equal(planResidentUpdates(next, [member]).changes[0].kind, "rebuild");
});

test("the table waits by the screen for the bow, comes between them and is empty at the end", () => {
  const { data, show } = scene();
  show([], 1);
  const stowed = data.table.position.z;
  assert.ok(!data.work.visible && stowed < -0.2);
  for (const pair of PAIRS.slice(0, 2)) {
    show(pair, 2);
    assert.ok(data.work.visible && data.feast.visible && !data.kitchen.visible);
    assert.equal(data.table.position.z, stowed);
  }
  show(PAIRS[2], 100);
  assert.equal(data.table.position.z, 0);
  const full = data.soups[0].soup.position.y;
  show(PAIRS[2], 140);
  assert.ok(data.soups[0].soup.position.y < full && !data.soups[0].steam[0].visible, "the soup is eaten");
  show(PAIRS[3], 200);
  assert.ok(!data.feast.visible && data.kitchen.visible && data.filling.visible);
  assert.equal(shown(data.cakes), 0);
  show(PAIRS[3], 220);
  assert.equal(shown(data.cakes), 3);
  show(PAIRS[4], 260);
  assert.ok(shown(data.cakes) === 9 && !data.filling.visible);
  show(PAIRS[6], 300);
  assert.ok(data.work.visible && !data.feast.visible && !data.kitchen.visible);
  // One walks off: the table stays for the other, then everything is put back.
  show(["seollal_eat", ["seollal_eat", true]], 310);
  assert.ok(data.work.visible);
  show([["seollal_eat", true], ["seollal_eat", true]], 311);
  assert.ok(!data.work.visible && data.table.position.z === stowed);
  // A sync draws a still first; the step starts from its beginning all the same.
  show(PAIRS[3], 900);
  show(PAIRS[2], 0, false);
  show(PAIRS[2], 955);
  assert.equal(data.soups[0].soup.position.y, full);
});

test("one bows down to the floor and the other nods at the same time", () => {
  const { group, show, rig } = scene();
  const height = (node) => group.worldToLocal(at(node)).y;
  const heads = [];
  for (let time = 0; time < 12; time += 0.1) {
    show(PAIRS[0], time);
    heads.push([height(rig(0).head), height(rig(1).head), Math.min(...rig(0).hands.map(height))]);
  }
  const low = heads.reduce((a, b) => (b[0] < a[0] ? b : a)), high = heads.reduce((a, b) => (b[0] > a[0] ? b : a));
  assert.ok(high[0] - low[0] > 0.15 && low[2] < 0.09, `${high} ${low}`);
  assert.ok(high[1] - low[1] > 0.008, "answered in the same moment");
  // Without motion it is still a bow.
  show(PAIRS[0], 0, false);
  assert.ok(height(rig(0).head) < low[0] + 0.02);
});

test("the pouch, the soup and the songpyeon get where they belong, and nobody bumps heads", () => {
  const { group, data, show, rig } = scene();
  for (const pair of PAIRS) {
    let sip = 1, dip = 1, bite = 1, held = 0, flying = 0, before = null;
    for (let time = 0; time < 10; time += 0.05) {
      show(pair, time);
      const heads = [0, 1].map((seat) => at(rig(seat).head));
      assert.ok(heads[0].distanceTo(heads[1]) > 0.32, `${pair} ${time}`);
      const parts = [0, 1].flatMap((seat) => [...rig(seat).hands, ...rig(seat).knees, rig(seat).head]).map((node) => group.worldToLocal(at(node)));
      for (const part of parts) assert.ok(part.y > 0.05, `${pair} ${time} above the mat`);
      if (before) parts.forEach((part, i) => assert.ok(part.distanceTo(before[i]) < 0.03, `${pair} jumps at ${time}`));
      before = parts;
      if (pair[0] === "seollal_thank") {
        const count = [rig(0).prop.userData.holiday.gift, rig(1).prop.userData.holiday.gift, data.gift].map((one) => one.visible);
        assert.ok(count.filter(Boolean).length <= 1, "one pouch at a time");
        held += count[0]; flying += count[2];
      } else assert.ok(!data.gift.visible);
      if (pair[0] === "seollal_eat") {
        const { slice } = rig(0).prop.userData.holiday;
        if (slice.visible) sip = Math.min(sip, at(slice).distanceTo(mouth(rig(0))));
        dip = Math.min(dip, at(slice).distanceTo(at(data.soups[0].soup)));
      }
      if (pair[0] === "chuseok_feed" && rig(0).prop.userData.holiday.bite.visible) bite = Math.min(bite, at(rig(0).prop).distanceTo(mouth(rig(1))));
    }
    if (pair[0] === "seollal_thank") assert.ok(held > 20 && flying > 20, `${held} ${flying}`);
    if (pair[0] === "seollal_eat") assert.ok(sip < 0.03 && dip < 0.06, `${sip} ${dip}`);
    if (pair[0] === "chuseok_feed") assert.ok(bite < 0.1, `${bite}`);
  }
});
