import assert from "node:assert/strict";
import { test } from "node:test";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentThought, residentActivityKey, localizedHabit, adaptationLines, storyText, storyUsable, STORY_KEYS } from "../../custom_components/homelife/frontend/resident-thought.js";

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
  // The same step puts away the cups or the game.
  for (const [furniture_kind, key] of [["tea_table", "shared_clear"], ["board_game", "shared_pack"]]) {
    const member = { activity: "sit", shared_step: "clear", furniture_kind };
    assert.deepEqual([residentThought(member), residentActivityKey(member)], [key, `act_${key}`]);
    for (const copy of Object.values(messages)) assert.ok(copy[`act_${key}`] && copy[`thought_${key}`] && copy[`emotion_${key}`]);
  }
  assert.equal(residentThought({ activity: "snack" }), "snack");
  assert.equal(residentThought({ activity: "drink" }), "drink");
  assert.equal(residentThought({ activity: "drink", coping: { kind: "water_drink" } }), "coping_water_drink");
  assert.equal(residentThought({ player: { reaction: "pet_cat" } }), "interaction_pet_cat");
  assert.equal(residentThought({ id: "mori", kind: "mori", activity: "rest", player: { reaction: "reading" } }), "reading");
  assert.equal(residentThought({ activity: "rest", player: { reaction: null } }), "resting");
});

test("residents show how they cope and feel from backend state", () => {
  assert.equal(residentThought({ comfort: "cold", coping: { axis: "cold", kind: "blanket" }, activity: "sit" }), "coping_blanket");
  assert.equal(residentThought({ comfort: "cozy", coping: { axis: "dark", kind: "move_lit" }, activity: "read" }), "coping_move_lit");
  assert.equal(residentThought({ comfort: "hot", activity: "rest" }), "hot");
  assert.equal(residentThought({ comfort: "cozy", discomfort: { cold: { level: 40, active: true } }, activity: "rest" }), "cold");
  assert.equal(residentThought({ comfort: "cozy", discomfort: { cold: { level: 5, active: false } }, activity: "rest" }), "resting");
  assert.equal(residentThought({ comfort: "cozy", mood: { valence: -0.8 }, activity: "rest" }), "unsettled");
  assert.equal(residentThought({ comfort: "cozy", mood: { valence: 0.2 }, activity: "rest" }), "resting");
  assert.equal(residentActivityKey({ activity: "cook", coping: { kind: "warm_drink" } }), "coping_warm_drink");
  assert.equal(residentActivityKey({ activity: "cook", coping: null }), "act_cook");
});

test("humidity discomfort and its ways of coping are shown, in both languages", () => {
  assert.equal(residentThought({ comfort: "humid", activity: "rest" }), "humid");
  assert.equal(residentThought({ comfort: "cozy", discomfort: { dry: { level: 40, active: true } }, activity: "rest" }), "dry");
  assert.equal(residentThought({ comfort: "cozy", discomfort: { humid: { level: 5, active: false } }, activity: "rest" }), "resting");
  // Temperature is the louder complaint when both are active.
  assert.equal(residentThought({ comfort: "cold", discomfort: { dry: { level: 90, active: true } }, activity: "rest" }), "cold");
  assert.equal(residentThought({ comfort: "dry", coping: { axis: "dry", kind: "water_drink" }, activity: "cook" }), "coping_water_drink");
  const kinds = ["humid_rest", "window_air", "ac_dry", "move_drier", "dry_rest", "water_drink", "move_moister"];
  for (const copy of [messages.en, messages.ko]) {
    for (const thought of ["humid", "dry"]) assert.ok(copy[`emotion_${thought}`] && copy[`thought_${thought}`]);
    for (const kind of kinds) {
      assert.ok(copy[`emotion_coping_${kind}`] && copy[`thought_coping_${kind}`] && copy[`coping_${kind}`], kind);
    }
    for (const kind of kinds.filter((k) => !k.endsWith("_rest"))) assert.ok(copy[`adapt_${kind}`], kind);
  }
  assert.equal(adaptationLines({ prefers: [{ axis: "dry", kind: "water_drink" }], asks_less: [] }, messages.en)[0], "Learned: drinks water when the air is dry");
});

test("adaptation lines say what was learned, in the language of the card, without numbers", () => {
  for (const copy of [messages.en, messages.ko]) {
    assert.deepEqual(adaptationLines(null, copy), []);
    assert.deepEqual(adaptationLines({ prefers: [], asks_less: [] }, copy), []);
    const both = adaptationLines({ prefers: [{ axis: "cold", kind: "blanket" }], asks_less: ["heat"] }, copy);
    assert.equal(both.length, 2);
    assert.ok(both[0].includes(copy.adapt_blanket));
    assert.ok(both[1].includes(copy.request_kind_heat));
    assert.ok(both.every((line) => !/\d/.test(line) && !line.includes("{")));
    assert.equal(adaptationLines({ prefers: [], asks_less: ["heat", "cool"] }, copy).length, 1);
    // A way of coping with no wording is simply not shown.
    assert.deepEqual(adaptationLines({ prefers: [{ axis: "cold", kind: "unknown" }], asks_less: [] }, copy), []);
  }
  assert.equal(adaptationLines({ prefers: [{ axis: "cold", kind: "blanket" }], asks_less: [] }, messages.en)[0], "Learned: prefers a blanket when cold");
});

test("learned-hour conversation appears after urgent needs and reactions", () => {
  assert.equal(residentThought({ daily_talk: "new", activity: "rest" }), "daily_talk_new");
  assert.equal(residentThought({ daily_talk: "familiar", player: { reaction: "play" } }), "interaction_play");
  assert.equal(residentThought({ daily_talk: "new", comfort: "cold" }), "cold");
  for (const copy of [messages.en, messages.ko]) {
    assert.ok(copy.thought_daily_talk_new && copy.emotion_daily_talk_new);
    assert.ok(copy.thought_daily_talk_familiar && copy.emotion_daily_talk_familiar);
  }
});

test("shared memories are recalled only during a learned-hour conversation", () => {
  assert.equal(residentThought({ memory_recall: "first_snow", daily_talk: "new" }), "recall_first_snow");
  assert.equal(residentThought({ memory_recall: "first_snow" }), "resting");
  assert.equal(residentThought({ memory_recall: "first_snow", daily_talk: "new", comfort: "cold" }), "cold");
});

test("a story this language cannot word falls back to the recall, then the greeting", () => {
  // Usable by the backend's account, but the language has no word for it: the diorama
  // then asks again without the story, as the dialog does.
  const story = { kind: "request", key: "request_verified", params: { request_kind: "heat" } };
  const member = { daily_talk: "new", memory_recall: "first_snow", daily_story: story };
  assert.equal(residentThought(member), "story_request_verified");
  assert.equal(residentThought({ ...member, daily_story: null }), "recall_first_snow");
  assert.equal(residentThought({ ...member, memory_recall: null, daily_story: null }), "daily_talk_new");
});

test("a story told today replaces the plain greeting and recall, in both languages", () => {
  const story = { kind: "request", key: "request_verified", params: { request_kind: "heat" } };
  assert.equal(residentThought({ daily_talk: "new", daily_story: story }), "story_request_verified");
  assert.equal(residentThought({ daily_talk: "new", memory_recall: "first_snow", daily_story: { kind: "memory", key: "memory_first_snow", params: {} } }), "story_memory_first_snow");
  // No greeting window, a needy resident, or an unknown key: the story is not shown.
  assert.equal(residentThought({ daily_story: story, activity: "rest" }), "resting");
  assert.equal(residentThought({ daily_talk: "new", daily_story: story, comfort: "cold" }), "cold");
  assert.equal(residentThought({ daily_talk: "new", daily_story: { kind: "x", key: "nope", params: {} } }), "daily_talk_new");
  for (const copy of [messages.en, messages.ko]) {
    for (const key of STORY_KEYS) {
      assert.ok(copy[`emotion_story_${key}`] && copy[`thought_story_${key}`], key);
    }
    assert.equal(storyText(copy, story).includes("{"), false);
    assert.ok(storyText(copy, story).includes(copy.request_kind_heat));
    assert.ok(storyText(copy, { kind: "memory", key: "milestone_habit", params: { activity: "cook" } }).includes(copy.habit_cook));
    assert.equal(storyText(copy, { key: "unknown", params: {} }), null);
    assert.equal(storyText(copy, null), null);
  }
});

test("a story that needs a {what} it does not have is not told with a hole in it", () => {
  const holes = [
    { kind: "request", key: "request_verified", params: {} },
    { kind: "request", key: "request_naturally", params: { request_kind: "" } },
    { kind: "memory", key: "milestone_habit", params: { activity: "  " } },
    { kind: "memory", key: "milestone_friend", params: {} },
  ];
  for (const story of holes) {
    assert.equal(storyUsable(story), false, story.key);
    assert.equal(residentThought({ daily_talk: "new", daily_story: story }), "daily_talk_new");
    for (const copy of [messages.en, messages.ko]) assert.equal(storyText(copy, story), null, story.key);
  }
  // A kind of request this build has no word for falls back too, never "Thanks for  today."
  const unknown = { kind: "request", key: "request_verified", params: { request_kind: "teleport" } };
  for (const copy of [messages.en, messages.ko]) assert.equal(storyText(copy, unknown), null);
  // Stories that need nothing are still told.
  assert.equal(storyUsable({ kind: "coping", key: "coped_cold", params: {} }), true);
  assert.ok(storyText(messages.en, { kind: "coping", key: "coped_cold", params: {} }));
  // The tropical-night story is time-neutral in both languages (it can be told that evening).
  assert.equal(messages.ko.thought_story_memory_tropical_night.includes("어젯밤"), false);
  assert.equal(messages.en.thought_story_memory_tropical_night.toLowerCase().includes("last night"), false);
});

test("the drink activity has a label, a thought and an emotion in both languages", async () => {
  const { messages } = await import("../../custom_components/homelife/frontend/strings.js");
  for (const lang of ["en", "ko"]) {
    for (const key of ["act_drink", "thought_drink", "emotion_drink"]) assert.ok(messages[lang][key]?.trim(), `${lang}.${key}`);
  }
});

test("a resident is travelling only while the body is in another room than the plan", async () => {
  const { travellingResidents } = await import("../../custom_components/homelife/frontend/resident-thought.js");
  const world = { spaces: [{ id: "a" }, { id: "b" }], residents: [
    { id: "far", current_room_id: "b" }, { id: "there", current_room_id: "b" }, { id: "gone", current_room_id: "x" }, { id: "unbuilt", current_room_id: "b" }] };
  const renderer = { residentGroups: new Map([["far", { currentRoomId: "a" }], ["there", { currentRoomId: "b" }], ["gone", { currentRoomId: "a" }]]) };
  assert.deepEqual([...travellingResidents(renderer, world)], ["far"]);
  assert.equal(travellingResidents(null, world).size, 0);
  assert.equal(travellingResidents(renderer, undefined).size, 0);
});
