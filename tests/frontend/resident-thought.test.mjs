import assert from "node:assert/strict";
import { residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";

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
