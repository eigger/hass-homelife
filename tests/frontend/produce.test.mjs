import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { syncProjects } from "../../custom_components/homelife/frontend/scene/projects.js";
import { dishText, projectText } from "../../custom_components/homelife/frontend/resident-thought.js";
import { ViewJournalMethods } from "../../custom_components/homelife/frontend/view/journal.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { workArt } from "../../custom_components/homelife/frontend/work-art.js";

const kinds = ["sprouts", "herbs", "tomatoes", "simple_meal", "new_menu", "baking"];
const events = ["resident_harvested", "resident_dish_finished", "resident_dish_homegrown",
  "resident_dish_own_crop", "resident_ate_dish", "resident_ate_homegrown"];
const dish = { kind: "baking", cook: "p1", cook_name: "Ada", crop: "tomatoes", grower: "mori", grower_name: "Mori" };

test("every garden and kitchen label and journal line reads in both languages", () => {
  const stages = ["sowing", "watering", "harvesting", "prep", "simmer", "plate"];
  const reasons = ["busy_place", "missing_planter", "missing_stove", "missing_oven"];
  const topics = ["spring", "summer", "autumn", "winter", "rain", "snow", "sunny", "harvest"];
  for (const copy of [messages.en, messages.ko]) {
    for (const key of [...kinds, ...stages, ...reasons, ...topics]) assert.ok(copy["project_" + key], key);
    for (const event of events) {
      const detail = event === "resident_harvested" ? "herbs" : "new_menu";
      const text = ViewJournalMethods.prototype.formatJournalEvent.call({ copy },
        { event, detail, crop: "herbs", grower: "mori", grower_name: "Mori", cook: "p1", cook_name: "Ada" });
      assert.ok(text && text !== event && !/[{}]|undefined/.test(text), text);
    }
  }
});

const journal = (copy, entry) => ViewJournalMethods.prototype.formatJournalEvent.call({ copy }, entry);

test("the card names who grew and who cooked a meal", () => {
  assert.equal(dishText(messages.en, dish), "Eating Ada's fresh bread, made with Mori's tomatoes");
  assert.equal(dishText(messages.ko, dish), "모리님이 키운 토마토로 Ada님이 만든 갓 구운 빵 먹는 중");
  assert.equal(dishText(messages.en, { ...dish, crop: null, grower_name: null }), "Eating Ada's fresh bread");
  assert.equal(dishText(messages.en), "");
  const project = { interest: { cooking: 50 }, goal: { kind: "simple_meal", topic: "daily", stage: "prep",
    ingredient: { crop: "sprouts", grower: "mori", grower_name: "Mori" } } };
  assert.equal(projectText(messages.ko, project),
    "관심사 요리 50\n간단한 식사 · 재료 손질\n모리님이 키운 새싹 채소 사용");
  assert.match(projectText(messages.en, { goal: { kind: "herbs", stage: "ready", reason: "missing_planter" } }, dish),
    /Herbs.*No vegetable garden.*Eating Ada/s);
});

test("nobody is named as the owner of what they eat themselves", () => {
  // [eater, cook, grower] in every combination that changes the wording.
  const meals = [["p1", "p1", "p1"], ["p1", "p1", "p2"], ["p1", "p2", "p1"], ["p1", "p2", "p2"], ["p1", "p2", "p3"]];
  const names = { p1: "Amy", p2: "Ben", p3: "Cal" };
  for (const copy of [messages.en, messages.ko]) {
    for (const kind of ["simple_meal", "new_menu", "baking"]) {
      for (const [eater, cook, grower] of meals) {
        const meal = { kind, cook, cook_name: names[cook], crop: "herbs", grower, grower_name: names[grower] };
        const entry = { event: "resident_ate_homegrown", detail: kind, resident_id: eater, ...meal };
        for (const text of [dishText(copy, meal, eater), journal(copy, entry),
          journal(copy, { event: "resident_ate_dish", detail: kind, resident_id: eater, cook, cook_name: names[cook] })]) {
          assert.ok(text && !/[{}]|undefined/.test(text), text);
          assert.ok(!text.includes("Amy"), text);
          assert.equal(text.includes("Ben"), text.split("Ben").length === 2, text);
        }
        for (const event of ["resident_dish_finished", "resident_dish_homegrown", "resident_dish_own_crop"]) {
          const text = journal(copy, { event, detail: kind, ...meal });
          assert.ok(!/\ba (fresh|simple|new)\b|[{}]/.test(text), text);
        }
      }
    }
  }
  assert.equal(journal(messages.en, { event: "resident_ate_dish", detail: "baking", resident_id: "p1", cook: "p1" }),
    "ate their own fresh bread.");
  assert.equal(projectText(messages.ko, { goal: { kind: "herbs", stage: "prep",
    ingredient: { crop: "herbs", grower: "p1", grower_name: "Amy" } } }, undefined, "p1").split("\n").at(-1),
  "직접 키운 허브 사용");
});

test("an unattended crop grows with its stage, yields to users and restores the planter", () => {
  const group = new THREE.Group();
  const plants = new THREE.Group();
  group.userData.hobby = { kind: "planter_box", plants };
  const scene = { furnitureGroups: new Map([["p", { group }]]) };
  const goal = { desk: "p", kind: "tomatoes", stage: "sowing" };
  const gardener = { activity: "rest", project: { goal } };
  const heights = [];
  let disposed = 0;
  let parts = 0;
  for (const stage of ["sowing", "watering", "harvesting"]) {
    goal.stage = stage;
    syncProjects(scene, [gardener]);
    const crop = group.userData.crop;
    assert.equal(plants.visible, false);
    assert.equal(group.children.length, 1);
    heights.push(new THREE.Box3().setFromObject(crop).max.y);
    for (const mesh of crop.children) {
      parts++;
      mesh.geometry.addEventListener("dispose", () => disposed++);
    }
    syncProjects(scene, [gardener]);
    assert.equal(group.userData.crop, crop);
    syncProjects(scene, [{ ...gardener, furniture_id: "p", activity: "create" }]);
    assert.equal(group.userData.crop, crop);
  }
  assert.ok(heights[0] < heights[1] && heights[1] < heights[2], heights);
  syncProjects(scene, [gardener, { furniture_id: "p", activity: "play" }]);
  assert.equal(group.children.length, 0);
  assert.equal(plants.visible, true);
  assert.equal(disposed, parts);
  syncProjects(scene, [gardener]);
  syncProjects(scene, []);
  assert.equal(group.children.length, 0);
  assert.equal(plants.visible, true);
});

test("new subjects add to the print while the older subjects draw as before", () => {
  const record = topic => {
    const log = [];
    const ctx = new Proxy({}, {
      get: (_, name) => (...args) => log.push([name, ...args]),
      set: (_, name, value) => log.push([name, value]),
    });
    globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
    workArt({ version: 1, seed: 1234, topic, kind: "watercolor", result: "picture" });
    delete globalThis.document;
    return JSON.stringify(log);
  };
  const morning = record("morning");
  const marks = ["spring", "summer", "autumn", "winter", "rain", "snow", "sunny", "harvest"].map(record);
  assert.equal(new Set(marks).size, 8);
  for (const mark of marks) assert.ok(mark.length > morning.length);
});
