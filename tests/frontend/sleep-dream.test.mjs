import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { hudIcon } from "../../custom_components/homelife/frontend/hud-icons.js";
import { sleepDream, sleepDreamText, updateSleepDreams } from "../../custom_components/homelife/frontend/sleep-dream.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

const backend = readFileSync(new URL("../../custom_components/homelife/sleep_dreams.py", import.meta.url), "utf8");
const SYMBOLS = [...backend.match(/SYMBOLS = \(([^)]+)\)/)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
const dreaming = { activity: "sleep", sleep_dream: { symbol: "snow", phase: "dream", from: 100, until: 340 } };
const recalling = { activity: "read", sleep_dream: { symbol: "snow", phase: "recall", from: 400, until: 580 } };

test("a dream shows only while asleep and its recall only once up", () => {
  assert.equal(sleepDream(dreaming, 99), null);
  assert.ok(sleepDream(dreaming, 100));
  assert.equal(sleepDream(dreaming, 340), null);
  assert.equal(sleepDream({ ...dreaming, activity: "read" }, 200), null);
  assert.ok(sleepDream({ ...dreaming, activity: "charge" }, 200));
  assert.ok(sleepDream(recalling, 401));
  assert.equal(sleepDream({ ...recalling, activity: "nap" }, 401), null);
  assert.equal(sleepDream({ activity: "sleep" }, 200), null);
  assert.equal(sleepDream({ ...dreaming, sleep_dream: { ...dreaming.sleep_dream, symbol: "toString" } }, 200), null);
});

test("every symbol the server can send has an icon and both languages", () => {
  assert.ok(SYMBOLS.length > 5);
  const fallback = hudIcon("no-such-icon");
  for (const symbol of SYMBOLS) {
    const dream = { ...dreaming.sleep_dream, symbol };
    assert.ok(sleepDream({ activity: "sleep", sleep_dream: dream }, 200), symbol);
    for (const lang of ["ko", "en"]) {
      for (const phase of ["dream", "recall"]) {
        const text = sleepDreamText(messages[lang], { ...dream, phase });
        assert.ok(text && !/[{}]/.test(text), `${lang} ${symbol}`);
        const label = sleepDreamText(messages[lang], { ...dream, phase }, `sleep_dream_label_${phase}`);
        assert.ok(label?.includes("{name}"), `${lang} ${symbol}`);
      }
    }
    const icon = { star: "spark", rain: "drop", heat: "sun", music: "note", food: "bowl" }[symbol] ?? symbol;
    assert.notEqual(hudIcon(icon), fallback, symbol);
  }
  // A sleep dream never reads like a growth ambition.
  for (const lang of ["ko", "en"]) {
    assert.ok(!messages[lang].thought_sleep_dream.startsWith(messages[lang].ambitionLabel));
  }
});

test("hiding or walking removes the bubble", () => {
  const removed = [];
  const element = () => ({ dataset: {}, style: {}, children: [], setAttribute() {}, getAttribute() {},
    append(...items) { this.children.push(...items); }, remove() { removed.push(this); },
    get firstElementChild() { return this.children[0] ?? { style: {} }; },
    get lastElementChild() { return this.children.at(-1); } });
  const previous = globalThis.document;
  globalThis.document = { createElement: element };
  try {
    const actor = { walk: null, group: { visible: true } };
    const renderer = { expressionClock: 100, residentGroups: new Map([["mori", actor]]),
      projectTargetLabel: () => ({ visible: true, x: 200, y: 200 }) };
    const stage = { clientWidth: 400, clientHeight: 400, append() {} };
    const bubbles = new Map();
    const options = { residents: [{ id: "mori", name: "Mori", ...dreaming }], copy: messages.en };
    assert.deepEqual([...updateSleepDreams(bubbles, renderer, 1000, stage, true, options)], ["mori"]);
    assert.equal(bubbles.size, 1);
    updateSleepDreams(bubbles, renderer, 2000, stage, true, { ...options, hidden: true });
    assert.equal(bubbles.size, 0);
    assert.equal(removed.length, 1);
    actor.walk = {};
    assert.equal(updateSleepDreams(bubbles, renderer, 3000, stage, true, options).size, 0);
  } finally {
    globalThis.document = previous;
  }
});
