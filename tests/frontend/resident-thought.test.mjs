import assert from "node:assert/strict";
import { test } from "node:test";
import { residentThought, localizedHabit } from "../../custom_components/homelife/frontend/resident-thought.js";

test("residentThought and localizedHabit prioritize comfort, needs, reactions and activities", () => {
  assert.equal(residentThought({ comfort: "cold", needs: { energy: 5 } }, null), "cold");
  assert.equal(residentThought({ needs: { energy: 20 } }, null), "sleepy");
  assert.equal(residentThought({ needs: { energy: 80, hunger: 20 } }, null), "hungry");
  assert.equal(residentThought({ activity: "read" }, null), "reading");
  assert.equal(residentThought(null, { activity: "desk" }), "reading");
  assert.equal(residentThought(null, { activity: "rest", sleepy: true }), "sleepy");
  assert.equal(residentThought(null, { activity: "rest", temperature: 30 }), "hot");
  assert.equal(residentThought(null, null), null);
  assert.equal(residentThought({ activity: "music" }, null), "music");
  assert.equal(residentThought({ activity: "vacuum" }, null), "vacuum");
  assert.equal(residentThought({ activity: "airflow" }, null), "airflow");
  assert.equal(residentThought({ activity: "fresh_air" }, null), "fresh_air");
  assert.equal(residentThought({ activity: "social" }, null), "social");
  assert.equal(localizedHabit({ act_music: "음악 듣기", liveResidentUnknown: "알 수 없음" }, "music"), "음악 듣기");
  assert.equal(localizedHabit({ liveResidentUnknown: "알 수 없음" }, "unexpected"), "알 수 없음");
  assert.equal(residentThought({ activity: "nap" }, null), "sleepy");
  assert.equal(residentThought({ activity: "snack" }, null), "snack");
  assert.equal(residentThought({ player: { reaction: "pet_cat" } }, null), "interaction_pet_cat");
  assert.equal(residentThought(null, { player: { reaction: "reading" } }), "reading");
  assert.equal(residentThought({ activity: "rest", player: { reaction: null } }, { player: { reaction: "greet" } }), "resting");
});
