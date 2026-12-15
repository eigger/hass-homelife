import assert from "node:assert/strict";
import { test } from "node:test";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

function placeholders(str) {
  return [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

test("en and ko translations have identical keys, non-empty strings, and matching placeholders", () => {
  const en = messages.en;
  const ko = messages.ko;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());

  for (const key of Object.keys(en)) {
    const ev = en[key];
    const kv = ko[key];
    assert.equal(typeof ev, typeof kv, `Type mismatch for ${key}`);
    if (typeof ev === "string") {
      assert.ok(ev.trim().length > 0, `Empty en value for ${key}`);
      assert.ok(kv.trim().length > 0, `Empty ko value for ${key}`);
      assert.deepEqual(placeholders(ev), placeholders(kv), `Placeholder mismatch for ${key}`);
    } else if (ev && typeof ev === "object") {
      assert.deepEqual(Object.keys(ev).sort(), Object.keys(kv).sort(), `Nested keys mismatch for ${key}`);
      for (const sub of Object.keys(ev)) {
        assert.ok(ev[sub].trim().length > 0, `Empty en.${key}.${sub}`);
        assert.ok(kv[sub].trim().length > 0, `Empty ko.${key}.${sub}`);
      }
    }
  }
});
