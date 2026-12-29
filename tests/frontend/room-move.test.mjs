import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { moveCutOff, roomMoveStart } from "../../custom_components/homelife/frontend/scene/shared.js";

const cases = JSON.parse(readFileSync(new URL("../room_move_cases.json", import.meta.url), "utf8"));

test("the screen and the server agree on what a move would cut off", () => {
  for (const [name, { expected, ...world }] of Object.entries(cases)) {
    for (const [roomId, anchorId, cut] of expected) {
      assert.deepEqual(moveCutOff(world, roomId, anchorId), cut, `${name}: ${roomId}`);
      // The button asks without an anchor and must come to the same answer.
      assert.equal(roomMoveStart(world, roomId).cutOff.length > 0, cut.length > 0, `${name}: ${roomId} button`);
    }
  }
});

test("a room is picked up at the wall it hangs on, the first room too", () => {
  const { spaces, doors, openings } = cases.row;
  const world = { spaces, doors, openings };
  assert.deepEqual(roomMoveStart(world, "b"), { anchorId: "a", side: "east", offset: 0, cutOff: [] });
  assert.deepEqual(roomMoveStart(world, "home"), { anchorId: "a", side: "west", offset: 0, cutOff: [] });
  assert.equal(roomMoveStart({ spaces: [spaces[0]], doors: [], openings: [] }, "home"), null);
});
