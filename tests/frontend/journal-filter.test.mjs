import assert from "node:assert/strict";
import { test } from "node:test";
import { journalParticipants, matchesParticipant, todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";

test("journalParticipants collects all participant IDs and matchesParticipant filters entries", () => {
  const friend = { resident_id: "a", resident_name: "Sam", peer_id: "b", peer_name: "Sam", event: "friend_memory" };
  const departed = { resident_id: "c", resident_name: "Departed", event: "resident_left" };
  const participants = journalParticipants([departed], [friend], "Mori");
  assert.deepEqual(new Set(participants.map(([id]) => id)), new Set(["a", "b", "c"]));
  assert.equal(matchesParticipant(friend, "a"), true);
  assert.equal(matchesParticipant(friend, "b"), true);
  assert.equal(matchesParticipant(friend, "c"), false);
  assert.equal(matchesParticipant(friend, ""), true);
  assert.equal(matchesParticipant(departed, "c"), true);
});

test("today uses the home date across midnight, ignoring future and expired journal entries", () => {
  const midnight = Date.parse("2026-12-18T00:00:00+09:00") / 1000;
  const entry = { event: "resident_saw_rainbow", detail: "sky", at: midnight };
  const room = { local_date: "2026-12-18", event_time: midnight + 10,
    journal: [{ ...entry, at: midnight - 1 }, entry, { ...entry, at: midnight + 11 }],
    memories: [{ event: "habit_memory", at: midnight }] };
  assert.deepEqual(todayHighlights(room, "Asia/Seoul"), [entry]);
  room.journal = [];
  assert.deepEqual(todayHighlights(room, "Asia/Seoul"), []);
});

test("highlights rank first works, cooperation and rare events once per cause", () => {
  const journal = [
    { at: 1, event: "resident_work_finished", work_id: "a" },
    { at: 2, event: "resident_work_learned", work_id: "a" },
    { at: 3, event: "resident_saw_paper", detail: "note" },
    { at: 4, event: "resident_picked_paper", detail: "note" },
    { at: 5, event: "resident_saw_bird", detail: "old" },
    { at: 6, event: "resident_saw_bird", detail: "new" },
    { at: 7, event: "resident_saw_bird", detail: "new" },
    { at: 8, event: "resident_work_finished", work_id: "b" },
  ];
  const room = { journal, local_date: "1970-01-01", event_time: 10,
    apartment: { works: [{ id: "a", first: true }] } };
  assert.deepEqual(todayHighlights(room, "UTC"), [journal[0], journal[3], journal[6]]);
  room.apartment.works = [];
  assert.deepEqual(todayHighlights(room, "UTC"), [journal[1], journal[3], journal[6]]);
});

test("the latest rescue replaces its sighting without rewriting the memory", () => {
  const help = { kind: "ball_help", event: "memory_ball_help", at: 10, last_at: 86420, detail: "ball" };
  const room = { local_date: "1970-01-02", event_time: 86500, memories: [help],
    journal: [{ at: 86410, event: "resident_saw_ball", detail: "ball" }] };
  assert.deepEqual(todayHighlights(room, "UTC"), [{ ...help, at: 86420 }]);
  assert.equal(help.at, 10);
});
