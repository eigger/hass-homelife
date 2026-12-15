import assert from "node:assert/strict";
import { test } from "node:test";
import { residentThought, localizedHabit } from "../../custom_components/homelife/frontend/resident-thought.js";

test("residentThought and localizedHabit prioritize comfort, needs, reactions and activities", () => {
  assert.equal(residentThought({ comfort: "cold", needs: { energy: 5 } }), "cold");
  assert.equal(residentThought({ needs: { energy: 20 } }), "sleepy");
  assert.equal(residentThought({ needs: { energy: 80, hunger: 20 } }), "hungry");
  assert.equal(residentThought({ activity: "read" }), "reading");
  assert.equal(residentThought(null), null);
  assert.equal(residentThought({ activity: "music" }), "music");
  assert.equal(residentThought({ activity: "vacuum" }), "vacuum");
  assert.equal(residentThought({ activity: "airflow" }), "airflow");
  assert.equal(residentThought({ activity: "fresh_air" }), "fresh_air");
  assert.equal(residentThought({ activity: "social" }), "social");
  assert.equal(localizedHabit({ act_music: "음악 듣기", liveResidentUnknown: "알 수 없음" }, "music"), "음악 듣기");
  assert.equal(localizedHabit({ liveResidentUnknown: "알 수 없음" }, "unexpected"), "알 수 없음");
  assert.equal(residentThought({ activity: "nap" }), "sleepy");
  assert.equal(residentThought({ activity: "snack" }), "snack");
  assert.equal(residentThought({ player: { reaction: "pet_cat" } }), "interaction_pet_cat");
  assert.equal(residentThought({ id: "mori", kind: "mori", activity: "rest", player: { reaction: "reading" } }), "reading");
  assert.equal(residentThought({ activity: "rest", player: { reaction: null } }), "resting");
});
