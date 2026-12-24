// Music growth on screen: game-made song names, what a player and a listener are called, and words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { residentActivityKey, projectText } from "../../custom_components/homelife/frontend/resident-thought.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { songTitle } from "../../custom_components/homelife/frontend/work-art.js";

test("a song is named by its own sheet, the same way every time", () => {
  for (const copy of [messages.en, messages.ko]) {
    assert.equal(songTitle(copy, 0), songTitle(copy, 0));
    assert.equal(new Set(Array.from({ length: 64 }, (_, i) => songTitle(copy, i))).size, 64);
    assert.ok(songTitle(copy, 2 ** 48 - 1).trim().includes(" "));
  }
});

test("practice, a recital, listening and the music words read in both languages", () => {
  const player = { activity: "play", household_step: "piano", furniture_kind: "piano" };
  for (const [member, key] of [
    [{ ...player, music: { step: "practice" } }, "act_music_practice"],
    [{ ...player, music: { step: "recital" } }, "act_music_recital"],
    [{ activity: "rest", listening_to: "mori" }, "act_music_listening"],
    [player, "act_household_piano"],
  ]) assert.equal(residentActivityKey(member), key);
  for (const copy of [messages.en, messages.ko]) {
    const text = projectText(copy, { interest: { music: 50 }, unlocked: ["waltz"], last: "little_tune",
      goal: { kind: "waltz", topic: "record", stage: "practice", reason: "missing_instrument" } }, null, "mori");
    for (const key of ["projectMusic", "project_waltz", "project_record", "project_practice", "project_missing_instrument", "project_little_tune"]) {
      assert.ok(text.includes(copy[key]), key);
    }
  }
});
