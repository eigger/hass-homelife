// The trip to the library (LIFE-10): what a screen says about each stage.
import assert from "node:assert/strict";
import { test } from "node:test";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

const stages = [
  [{ activity: "outing_prepare" }, "outing_prepare"],
  // Shoes going on at the cabinet is still getting ready to leave.
  [{ activity: "outing_prepare", household_step: "shoes" }, "outing_prepare"],
  [{ activity: "outing_away", away: true, needs: { energy: 10 } }, "outing_away"],
  [{ activity: "outing_return", mood: { valence: -1 } }, "outing_return"],
  [{ activity: "read", borrowed_book: true, daily_talk: "new" }, "read_borrowed"],
  // LIFE-11: a real absence, in words that claim no library.
  [{ activity: "family_leave", household_step: "shoes" }, "family_leave"],
  [{ activity: "family_away", away: true }, "family_away"],
  [{ activity: "family_return" }, "family_return"],
];

test("each stage of a trip has its own words in both languages", () => {
  for (const [member, key] of stages) {
    assert.equal(residentActivityKey(member), `act_${key}`);
    assert.equal(residentThought(member), key);
    for (const language of ["en", "ko"]) {
      for (const prefix of ["act", "emotion", "thought"]) assert.ok(messages[language][`${prefix}_${key}`], `${language} ${prefix}_${key}`);
    }
  }
  for (const language of ["en", "ko"]) {
    for (const key of ["outingPlace", "outingDialog", "journal_resident_borrowed_book", "journal_resident_returned_book"]) {
      assert.ok(messages[language][key], `${language} ${key}`);
    }
  }
  assert.equal(residentActivityKey({ activity: "read" }), "act_read");
});

test("a real absence never mentions the library or a book", () => {
  for (const language of ["en", "ko"]) {
    const keys = ["familyPlace", "familyDialog", ...["act", "thought"].flatMap((prefix) => ["leave", "away", "return"].map((stage) => `${prefix}_family_${stage}`))];
    for (const key of keys) assert.doesNotMatch(messages[language][key], /library|book|도서관|책/i);
  }
});
