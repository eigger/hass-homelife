import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), "../../custom_components/homelife/frontend");

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "vendor") return [];
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith(".js") ? [path] : [];
  });
}

function exportsOf(text) {
  const names = new Set();
  for (const m of text.matchAll(/^export (?:async )?(?:const|let|var|function\*?|class) ([\w$]+)/gm)) names.add(m[1]);
  for (const m of text.matchAll(/^export \{([^}]*)\}/gm)) {
    for (const part of m[1].split(",")) if (part.trim()) names.add(part.trim().split(/\s+as\s+/).pop());
  }
  return names;
}

test("every relative import resolves to a file that exports the imported names", () => {
  const files = sources(frontend);
  const exportsCache = new Map(files.map((file) => [file, exportsOf(readFileSync(file, "utf8"))]));
  const problems = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/^(?:import|export)\s+(?:(\*\s+as\s+[\w$]+)|\{([^}]*)\})\s+from\s+"(\.[^"]+)";/gm)) {
      const [, namespace, named, spec] = m;
      const label = `${relative(frontend, file)} -> ${spec}`;
      if (!spec.endsWith(".js")) problems.push(`${label}: specifier must end in .js`);
      const target = resolve(dirname(file), spec);
      if (!existsSync(target)) { problems.push(`${label}: missing file`); continue; }
      if (namespace || !exportsCache.has(target)) continue;
      for (const part of named.split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0];
        if (name && !exportsCache.get(target).has(name)) problems.push(`${label}: no export named ${name}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test("every non-vendor frontend module is reachable from panel.js or lovelace-card.js", () => {
  const files = new Set(sources(frontend));
  const visited = new Set();
  const queue = [resolve(frontend, "panel.js"), resolve(frontend, "lovelace-card.js")];
  while (queue.length) {
    const file = queue.pop();
    if (visited.has(file) || !files.has(file)) continue;
    visited.add(file);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/^(?:import|export)\s+(?:(?:\*\s+as\s+[\w$]+)|\{[^}]*\})\s+from\s+"(\.[^"]+)";/gm)) {
      queue.push(resolve(dirname(file), m[1]));
    }
  }
  const orphans = [...files].filter((file) => !visited.has(file)).map((file) => relative(frontend, file));
  assert.deepEqual(orphans, []);
});
