import assert from "node:assert/strict";
import { test } from "node:test";
import { journalParticipants, matchesParticipant } from "../../custom_components/homelife/frontend/journal-filter.js";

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
