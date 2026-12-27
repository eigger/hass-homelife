import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DEFAULT, sharder } from "../browser/shard.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("every browser test runs in exactly one job and the jobs take about as long", () => {
  const weights = { a: 100, b: 60, c: 50, d: 40, e: 30, f: 20 };
  const names = [...Object.keys(weights), "new one", "another new one"];
  const jobOf = sharder(weights, 3);
  const loads = [0, 0, 0];
  for (const name of names) loads[jobOf(name) - 1] += weights[name] ?? DEFAULT;
  assert.deepEqual(names.map(jobOf), names.map(sharder(weights, 3)));
  assert.equal(loads.reduce((a, b) => a + b), 300 + 2 * DEFAULT);
  assert.ok(Math.max(...loads) - Math.min(...loads) <= DEFAULT, String(loads));
});

test("every browser weight names a test that exists", async () => {
  const source = await read("../browser/diorama.test.mjs");
  // A renamed test would otherwise leave its job short without anyone noticing.
  for (const name of Object.keys(JSON.parse(await read("../browser/shard_weights.json")))) {
    assert.ok(source.includes(name), name);
  }
});
