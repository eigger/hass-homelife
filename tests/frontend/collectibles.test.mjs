import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { WALL_COLORS } from "../../custom_components/homelife/frontend/interior-finishes.js";
import { CARD_BADGE_GRID, CARD_BADGE_INDEX, CARD_COUNT, CARD_GROUPS } from "../../custom_components/homelife/frontend/memory-cards.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { dioramaLayout } from "../../custom_components/homelife/frontend/diorama.js";

const cards = CARD_GROUPS.flatMap((group) => group.cards.map(([id]) => id));

test("collection rewards have distinct visible finishes and localized names", () => {
  const finishes = ["blush", "lavender", "gold"];
  assert.equal(new Set(finishes.map((finish) => WALL_COLORS[finish])).size, 3);
  for (const language of ["en", "ko"]) {
    for (const finish of finishes) assert.ok(messages[language][`finish_${finish}`]);
  }
});

test("every card of the memory book has a name, hint, and unique badge index", () => {
  assert.equal(new Set(cards).size, CARD_COUNT);
  const badgeIndices = cards.map((card) => CARD_BADGE_INDEX[card]);
  assert.equal(new Set(badgeIndices).size, CARD_COUNT);
  assert.ok(badgeIndices.every((idx) => Number.isInteger(idx) && idx >= 0 && idx < CARD_BADGE_GRID.cols * CARD_BADGE_GRID.rows));
  for (const language of ["en", "ko"]) {
    for (const card of cards) {
      assert.ok(messages[language][`card_${card}`], `${language} ${card}`);
      assert.ok(messages[language][`cardHint_${card}`], `${language} ${card}`);
    }
    for (const group of CARD_GROUPS) assert.ok(messages[language][`bookGroup_${group.id}`]);
    assert.equal(messages[language].collectionTitle, undefined);
  }
});

test("the journal has a tab for the memory book in place of the challenges", () => {
  assert.match(dioramaLayout, /role="tablist"/);
  assert.match(dioramaLayout, /id="journal-panel-book"/);
  assert.doesNotMatch(dioramaLayout, /collection-goals/);
});

test("the screen lists the same cards as the server", () => {
  const source = readFileSync(new URL("../../custom_components/homelife/memory_book.py", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const shared = source.match(/_SHARED = \(([\s\S]*?)\)\n/)[1];
  const others = source.match(/\} \| \{\n([\s\S]*?)\n\}\n/)[1];
  const server = [
    ...[...shared.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]),
    ...[...others.matchAll(/^ {4}"([a-z_]+)":/gm)].map((match) => match[1]),
  ];
  assert.deepEqual([...cards].sort(), server.sort());
});
