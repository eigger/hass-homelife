import assert from "node:assert/strict";
import { test } from "node:test";
import { WALL_COLORS } from "../../custom_components/homelife/frontend/interior-finishes.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { dioramaLayout } from "../../custom_components/homelife/frontend/diorama.js";

test("collection rewards have distinct visible finishes and localized goals", () => {
  const finishes = ["blush", "lavender", "gold"];
  assert.equal(new Set(finishes.map((finish) => WALL_COLORS[finish])).size, 3);
  for (const language of ["en", "ko"]) {
    for (const finish of finishes) {
      assert.ok(messages[language][`goal_${finish}`]);
      assert.ok(messages[language][`finish_${finish}`]);
    }
  }
  assert.match(dioramaLayout, /collection-goals/);
});
