// PLAY-05: the snack is taken, eaten and put away without a fault of the motion audit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { audit } from "./motion-audit/audit.mjs";
import { snackScenes } from "./motion-audit/scenes.mjs";

const faults = (scene, kind) => audit(scene, kind).found;

for (const scene of snackScenes) {
  for (const kind of scene.kinds) {
    test(`${scene.id} with ${kind} adds no motion fault`, () => {
      // Only what goes beyond the same resident and seat with no snack counts.
      const plain = { ...scene, actors: scene.actors.map((one) => ({ ...one, fields: { ...one.fields, snack: null } })) };
      const sound = faults(plain, kind);
      assert.deepEqual([...faults(scene, kind)].filter(([check, value]) => !(value <= (sound.get(check) ?? 0) + 0.005)), []);
    });
  }
}
