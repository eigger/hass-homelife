import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";

function scene(data, resident) {
  const renderer = {
    furnitureGroups: new Map([["target", { group: { userData: data } }]]),
    residentGroups: new Map([["worker", resident]]),
  };
  return (time, motion = true) => updateLeisureEffects(renderer, time, motion);
}

test("washing runs the tap on arrival, with the resident's phase, and stops for the towel", () => {
  let running;
  const resident = { activity: "wash", washStep: "hands", furnitureId: "target", idlePhase: 1, walk: {} };
  const render = scene({ setRunning: value => { running = value; } }, resident);
  render(0);
  assert.equal(running, false);
  resident.walk = null;
  render(0);
  assert.equal(running, true);
  render(0.7);
  assert.equal(running, false);
  render(0.7, false);
  assert.equal(running, true);
  resident.washStep = "dry";
  render(0, false);
  assert.equal(running, false);
});

test("a pour fills once, then restores the saved level on interruption", () => {
  let level;
  const resident = { activity: "refill_bowl", furnitureId: "target", walk: {} };
  const data = { bowlLevel: 1, setLevel: value => { level = value; } };
  const render = scene(data, resident);
  render(1.3);
  assert.equal(level, 0);
  resident.walk = null;
  render(0.4);
  assert.equal(level, 0);
  render(1.3);
  assert.ok(Math.abs(level - 0.5) < 1e-6);
  for (const time of [2.1, 3, 4, 5]) {
    render(time);
    assert.equal(level, 1);
  }
  data.bowlLevel = 0.65;
  resident.activity = "eat_bowl";
  render(6);
  assert.equal(level, 0.65);
  resident.activity = "refill_bowl";
  render(0);
  assert.equal(level, 0);
  render(0, false);
  assert.equal(level, 0.65);
});

test("towels appear in order during the hang beat and clear when folding starts", () => {
  const resident = { householdId: "target", householdStep: "hang" };
  const towels = [{}, {}, {}];
  const render = scene({ towels }, resident);
  for (const [time, count] of [[0.4, 0], [1, 1], [1.4, 2], [1.8, 3], [3, 3]]) {
    render(time);
    assert.deepEqual(towels.map(t => t.visible), towels.map((_, i) => i < count));
  }
  resident.householdStep = "fold";
  render(1.8);
  assert.ok(towels.every(t => !t.visible));
});

test("pan steam rises during stirring and disappears on hold or while walking", () => {
  // The counter's hob and the induction stand; nothing else cooks (MOT-11).
  for (const meal_kind of [undefined, "induction"]) {
    const group = new THREE.Group();
    const rig = group.userData.rig = { root: group };
    addChoreProp(group, { activity: "cook", meal_kind, furniture_kind: meal_kind ?? "kitchen_counter" });
    const steam = rig.prop.userData.steam;
    const render = options => applyCharacterMotion(rig, { activity: "cook", ...options });
    render({ time: 0.3 });
    assert.equal(steam.visible, true);
    const y = steam.position.y;
    render({ time: 1.6 });
    assert.ok(steam.position.y > y);
    render({ time: 2.7 });
    assert.equal(steam.visible, false);
    render({ motion: false });
    assert.equal(steam.visible, true);
    render({ walking: true });
    assert.equal(steam.visible, false);
  }
});
