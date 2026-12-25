// Run the whole audit and rewrite baseline.json: values are brought up to date, fixed cases are
// dropped, new ones go under "unsorted", which the tests refuse until each has been given a reason.
//
//   node tests/frontend/motion-audit/update-baseline.mjs [scene id...]
import { fork } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { audit } from "./audit.mjs";
import { scenes } from "./scenes.mjs";

const file = new URL("baseline.json", import.meta.url);
const only = process.argv.slice(2).filter((arg) => !arg.startsWith("--part="));
const part = process.argv.find((arg) => arg.startsWith("--part="))?.slice(7).split("/").map(Number);
const chosen = scenes.filter((scene) => !only.length || only.includes(scene.id));

if (part) {
  const found = {};
  chosen.forEach((scene, i) => {
    if (i % part[1] !== part[0]) return;
    for (const kind of scene.kinds) for (const [check, value] of audit(scene, kind).found) found[`${scene.id}/${kind} ${check}`] = value;
  });
  process.send(found);
} else {
  const count = Math.max(1, availableParallelism() - 1);
  const results = await Promise.all(Array.from({ length: count }, (_, i) => new Promise((done, fail) => {
    const child = fork(fileURLToPath(import.meta.url), [...only, `--part=${i}/${count}`], { stdio: ["ignore", "ignore", "ignore", "ipc"] });
    let result = null;
    child.on("message", (message) => { result = message; });
    child.on("exit", (code) => (code ? fail(new Error(`part ${i} failed`)) : done(result)));
  })));
  const found = new Map(results.flatMap((result) => Object.entries(result)));
  const { groups } = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { groups: [] };
  const checked = (key) => !only.length || only.includes(key.slice(0, key.indexOf("/")));
  for (const group of groups) {
    for (const key of Object.keys(group.cases)) {
      if (!checked(key)) continue;
      if (found.has(key)) { group.cases[key] = found.get(key); found.delete(key); } else delete group.cases[key];
    }
  }
  if (found.size) {
    let open = groups.find((group) => group.id === "unsorted");
    if (!open) groups.push(open = { id: "unsorted", reason: "", cases: {} });
    for (const [key, value] of found) open.cases[key] = value;
    console.log(`${found.size} new cases under "unsorted": give each a reason`);
  }
  const kept = groups.filter((group) => Object.keys(group.cases).length);
  for (const group of kept) group.cases = Object.fromEntries(Object.entries(group.cases).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(file, `${JSON.stringify({ groups: kept }, null, 2)}\n`);
}
