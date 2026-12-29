// What the audit found, held against the list of faults that were there when it came in.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { audit } from "./audit.mjs";
import { scenes } from "./scenes.mjs";

export const SHARDS = 4;
export const BASELINE = new URL("baseline.json", import.meta.url);

// {"<scene>/<kind> <check>": value} of all groups.
export function baselineCases(file = BASELINE) {
  const { groups } = JSON.parse(readFileSync(file, "utf8"));
  const cases = new Map();
  for (const group of groups) for (const [key, value] of Object.entries(group.cases)) {
    assert.ok(!cases.has(key), `${key} is listed twice`);
    assert.ok(group.reason?.trim(), `${key} has no reason`);
    cases.set(key, value);
  }
  return cases;
}

// Every way the findings of one scene and kind differ from the list.
export function compare(name, found, where, cases) {
  const wrong = [];
  for (const [check, value] of found) {
    const known = cases.get(`${name} ${check}`);
    if (known === undefined) wrong.push(`new: "${name} ${check}" ${value} (${where.get(check)})`);
    // A listed fault that grows is a new one.
    else if (value > known + Math.max(0.01, known * 0.25)) wrong.push(`worse: "${name} ${check}" ${known} -> ${value} (${where.get(check)})`);
  }
  for (const [key, value] of cases) {
    if (key.startsWith(`${name} `) && !found.has(key.slice(name.length + 1))) wrong.push(`fixed: take "${key}" (${value}) out of the list`);
  }
  return wrong;
}

export function testShard(shard) {
  const cases = baselineCases();
  const computerSeat = new Map();
  scenes.forEach((scene, i) => {
    if (i % SHARDS !== shard) return;
    test(`motion audit: ${scene.id}`, () => {
      const wrong = [];
      for (const kind of scene.kinds) {
        const { found, where } = audit(scene, kind);
        // PLAY-19 uses the same stool. Require an exact match to an existing
        // computer-game fault, including its phase and frame, before sharing it.
        // The original scene remains independently checked against baseline.json.
        if (["computer_design", "computer_coding", "computer_debug", "computer_launch", "computer_trial"].includes(scene.id)) {
          if (!computerSeat.has(kind)) computerSeat.set(kind, audit(scenes.find(s => s.id === "computer_game"), kind));
          const seat = computerSeat.get(kind);
          for (const [check, value] of found) {
            if (cases.get(`computer_game/${kind} ${check}`) === value && seat.found.get(check) === value
                && seat.where.get(check) === where.get(check)) found.delete(check);
          }
        }
        wrong.push(...compare(`${scene.id}/${kind}`, found, where, cases));
      }
      assert.equal(wrong.length, 0, `\n${wrong.join("\n")}\nSee docs/RESIDENT-PLAY-AGENT.md "동작 검사".`);
    });
  });
}
