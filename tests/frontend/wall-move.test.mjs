import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { movedRooms, wallSegment } from "../../custom_components/homelife/frontend/scene/shared.js";
import { wallMoveData } from "../../custom_components/homelife/frontend/view/wall-drag.js";

const cases = JSON.parse(readFileSync(new URL("../wall_move_cases.json", import.meta.url), "utf8"));

test("the screen and the server agree on which rooms a pushed wall changes", () => {
  for (const [name, { spaces, expected }] of Object.entries(cases)) {
    for (const [roomId, side, delta, answer] of expected) {
      const { rooms, error } = movedRooms(spaces, roomId, side, delta);
      const rects = Object.fromEntries(rooms.map(({ id, x, y, width, height }) => [id, [x, y, width, height]]));
      assert.deepEqual({ rooms: rects, error }, answer, `${name}: ${roomId} ${side} ${delta}`);
    }
  }
});

test("the command names every room that moves as the screen sees it", () => {
  const { spaces } = cases.three_rooms_t;
  assert.deepEqual(Object.keys(wallSegment(spaces, "a", "west")).sort(), ["a", "b", "home"]);
  assert.deepEqual(wallMoveData(spaces, "a", "south", 1), {
    room_id: "a", side: "south", delta: 1, expected: { a: [3, 0, 3, 2], b: [3, 2, 3, 2] },
  });
});
