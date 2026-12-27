// What residents do without furniture (CHOICE-05): which name, thought and existing pose they get.
import assert from "node:assert/strict";
import { test } from "node:test";
import { idleStep, residentVisual } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { createStage } from "./motion-audit/stage.mjs";
import { scenes } from "./motion-audit/scenes.mjs";

const STEPS = ["stretch", "stroll", "muse", "floor_sit", "look_around"];
const resting = (idle_step, more = {}) => ({ id: "p", kind: "person_casual", activity: "rest", idle_step, ...more });

test("each has a name, a feeling and a thought in every language", () => {
  for (const step of STEPS) {
    assert.equal(residentActivityKey(resting(step)), `act_${step}`);
    assert.equal(residentThought(resting(step)), step);
    for (const copy of Object.values(messages)) for (const part of ["act", "emotion", "thought"]) assert.ok(copy[`${part}_${step}`], `${part}_${step}`);
  }
});

test("whatever else a resident is at is shown instead", () => {
  for (const more of [{ activity: "tired_rest" }, { furniture_id: "it" }, { opening_id: "w" }, { event_id: "e" }, { shared_step: "deal" },
    { pet_step: "wave" }, { listening_to: "q" }, { sun_spot: { yaw: 0 } }, { coping: { kind: "blanket" } }]) {
    assert.equal(idleStep(resting("muse", more)), null, JSON.stringify(more));
  }
  // Walking about and sitting go on through a talk.
  for (const step of STEPS) assert.equal(idleStep(resting(step, { social_peer_id: "q" })), ["stroll", "floor_sit"].includes(step) ? step : null);
  assert.equal(idleStep(resting(undefined)), null);
  assert.equal(idleStep(null), null);
});

test("a new step is a new picture", () => {
  assert.notEqual(residentVisual(resting("muse")).pose, residentVisual(resting("stretch")).pose);
  assert.equal(residentVisual(resting(null)).pose, residentVisual(resting(undefined)).pose);
});

// The body as drawn once everybody has arrived.
function drawn(step, kind, fields = {}) {
  const stage = createStage(scenes.find(({ id }) => id === (step === "floor_sit" ? "warm_floor" : step)), kind);
  stage.plan(false);
  for (let i = 0; i < 30; i++) stage.step();
  stage.plan(true, { activity: "rest", idle_step: step, ...fields });
  let frames = 0;
  do stage.step(); while ((stage.moving() || frames < 30) && ++frames < 900);
  assert.ok(!stage.moving(), `${step} arrives`);
  return { stage, info: stage.infos()[0] };
}
const shape = ({ activity, sitting, sleeping, petBedStep, catTreeStep }) => ({ activity, sitting: Boolean(sitting), sleeping: Boolean(sleeping), pet: petBedStep ?? catTreeStep ?? null });

test("each kind of resident is shown with a pose that exists", () => {
  const still = { sitting: false, sleeping: false, pet: null };
  for (const [step, kind, wanted] of [
    ["stretch", "person_casual", { ...still, activity: "exercise_stretch" }],
    ["muse", "person_casual", { ...still, activity: "muse" }],
    ["stroll", "person_casual", { ...still, activity: "rest" }],
    ["stroll", "cat", { ...still, activity: "rest" }],
    ["look_around", "robot", { ...still, activity: "window" }],
    ["look_around", "mori", { ...still, activity: "window" }],
    ["stretch", "cat", { ...still, activity: "rest", pet: "stretch" }],
    ["look_around", "dog", { ...still, activity: "rest", pet: "perch" }],
  ]) assert.deepEqual(shape(drawn(step, kind).info), wanted, `${step} of ${kind}`);
});

test("sitting on the bare floor is staged as resting on a warm one", () => {
  // motion-audit/scenes.mjs covers floor_sit with the scene of warm_floor for this reason.
  for (const kind of ["person_casual", "mori", "robot"]) {
    const bare = drawn("floor_sit", kind).info, warm = drawn("floor_sit", kind, { activity: "warm_floor", idle_step: null }).info;
    assert.deepEqual(shape(bare), shape(warm));
    assert.equal(bare.activity, "warm_floor");
    assert.deepEqual(bare.group.position.toArray(), warm.group.position.toArray());
    assert.equal(bare.finalRotation, warm.finalRotation);
  }
});

test("standing on the bare floor, one stays turned the way one came, but not to a wall", () => {
  const { stage, info } = drawn("muse", "person_casual");
  const before = info.group.rotation.y;
  assert.ok(Math.abs(before) > 0.1, "not simply turned to the viewer");
  stage.redraw();
  assert.ok(Math.abs(stage.infos()[0].group.rotation.y - before) < 0.01, "the house drawn again");
  stage.plan(true, { activity: "rest", idle_step: "stretch" });
  assert.ok(Math.abs(stage.infos()[0].finalRotation - before) < 0.01, "another thing on the spot");
  // To a place right at the wall: the way there ends facing it.
  assert.equal(drawn("muse", "person_casual", { x: 50, y: 5 }).info.finalRotation, 0);
});
