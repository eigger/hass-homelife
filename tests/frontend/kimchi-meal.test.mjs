// A bite of kimchi at the table: chopsticks and spoon take turns, off the plate and out of the bowl.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { kimchiPhase } from "../../custom_components/homelife/frontend/scene/meal-motion.js";
import { build } from "./fixtures/companion-poses.mjs";

const TOP = 0.254;
function eater(kind = "person_casual", meal_kind = "kimchi_fridge") {
  const rig = build(kind);
  rig.mealSeat = 0;
  addChoreProp(rig.root, { activity: "snack", id: "a", meal_kind });
  const table = new THREE.Group();
  rig.root.add(table);
  table.userData.contacts = { meals: [[0, TOP, 0.121]] };
  const point = (node, xyz = [0, 0, 0]) => rig.root.worldToLocal(node.localToWorld(new THREE.Vector3(...xyz)));
  const show = (time, extra = {}) => {
    applyCharacterMotion(rig, { activity: "snack", motion: true, time, phase: 0, sitting: true, furniture: table, ...extra });
    rig.root.updateMatrixWorld(true);
  };
  return { rig, show, point, ...rig.prop.userData, mouth: () => point(rig.head, rig.head.userData.contacts.mouth) };
}

test("at the table every other bite is kimchi, taken off the plate with chopsticks", () => {
  for (const kind of ["person_casual", "person_dress", "person_cozy"]) {
    const { rig, show, point, spoon, chopsticks, side, mouth } = eater(kind);
    const bites = [];
    let before = null, taken = false;
    for (let i = 0; i <= 24 * 30; i++) {
      const time = i / 30;
      show(time);
      const tool = rig.mealSticks ? chopsticks : spoon, other = rig.mealSticks ? spoon : chopsticks;
      const hand = point(rig.hands[1]);
      assert.ok(spoon.visible && chopsticks.visible && side.visible);
      // The hand holds one, or moves over to the other while both lie there.
      if (!rig.mealSlide) assert.ok(hand.distanceTo(point(tool, tool.userData.contacts.grip)) < 0.006, `${kind}: held at ${time}`);
      if (before) assert.ok(hand.distanceTo(before) < 0.03, `${kind}: the hand jumps ${hand.distanceTo(before)} at ${time}`);
      before = hand;
      // The one that is not held lies on the table beside the bowl.
      for (const end of [[0, 0, 0], other.userData.contacts.grip]) {
        const y = point(other, end).y - TOP;
        assert.ok(y > 0 && y < 0.03, `${kind}: ${y} over the table at ${time}`);
      }
      if (chopsticks.userData.bite.visible && !taken) {
        const from = point(chopsticks), plate = point(side);
        assert.ok(Math.hypot(from.x - plate.x, from.z - plate.z) < 0.02 && from.y - plate.y < 0.03, `${kind}: taken off the plate`);
        taken = true;
      }
      if (rig.mealLift === 1) {
        assert.ok(point(tool).distanceTo(mouth()) < 0.006);
        const name = rig.mealSticks ? "kimchi" : "rice";
        if (bites.at(-1)?.[1] !== Math.floor(time / 6)) bites.push([name, Math.floor(time / 6)]);
      }
      assert.ok(!(spoon.userData.bite.visible && chopsticks.userData.bite.visible));
      assert.equal(spoon.userData.kimchi.visible, false);
    }
    assert.deepEqual(bites.map(([name]) => name), ["rice", "kimchi", "rice", "kimchi"]);
  }
});

test("an interruption leaves the chopsticks in the hand, and leaving the table puts them away", () => {
  const { rig, show, chopsticks } = eater();
  for (let time = 5; time < 7.4; time += 0.05) show(time);
  assert.equal(rig.mealSticks, true);
  show(7.5, { reaction: "greet" });
  assert.ok(rig.mealSticks && chopsticks.visible && !chopsticks.userData.bite.visible);
  // Looking up long enough for the turn of the rice: the bite goes on with what is held.
  show(14);
  assert.equal(rig.mealSticks, true);
  show(18.9);
  show(15, { walking: true, sitting: false });
  assert.ok(!chopsticks.visible && !rig.mealSticks);
});

test("out of the hand the kimchi comes along on the spoon", () => {
  const { show, spoon, chopsticks, side } = eater();
  const seen = new Set();
  for (let time = 0; time < 12; time += 0.05) {
    show(time, { sitting: false, furniture: null });
    assert.ok(!chopsticks.visible && !side.visible);
    if (spoon.userData.bite.visible) seen.add(`${Math.floor(time / 6)}${spoon.userData.kimchi.visible}`);
  }
  assert.deepEqual([...seen], ["0false", "1true"]);
});

test("two at a table take kimchi in turn", () => {
  const pair = [0, 1].map((pairRole) => Object.assign(eater(), { pairRole }));
  const eaten = [[], []];
  for (let time = 0; time < 48; time += 0.05) {
    pair.forEach(({ rig, show, pairRole }) => {
      Object.assign(rig, { pairRole, pairPhase: 0 });
      show(time);
      const round = Math.floor(time / 12);
      if (rig.mealLift === 1) eaten[pairRole][round] = rig.mealSticks;
    });
  }
  assert.deepEqual(eaten, [[false, true, false, true], [true, false, true, false]]);
});

test("other meals have a spoon only", () => {
  const { spoon, chopsticks } = eater("person_casual", "rice_cooker");
  assert.ok(spoon && !chopsticks);
});

test("a bite of kimchi can be made to begin at a given moment", () => {
  for (const start of [0, 3.7, 1234.5, 98765.4]) {
    const { rig, show, chopsticks } = eater();
    const phase = kimchiPhase(start);
    let seen = false;
    for (let time = start - 1; time < start + 4; time += 0.05) {
      show(time, { phase });
      seen ||= rig.mealLift === 1 && chopsticks.userData.bite.visible;
    }
    assert.ok(seen, `from ${start}`);
  }
});
