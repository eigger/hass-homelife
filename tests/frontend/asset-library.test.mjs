import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { CHARACTER_ASSETS, createAssetLibrary } from "../../custom_components/homelife/frontend/scene/asset-library.js";

test("createAssetLibrary tracks progress and disposes safely while loads are in flight", async () => {
  const sharedMaterials = new Set();
  const sharedGeometries = new Set();
  const progressEvents = [];
  let readyCalls = 0;

  const lib = createAssetLibrary({
    sharedMaterials,
    sharedGeometries,
    onAssetReady: () => { readyCalls++; },
    onProgress: (p) => progressEvents.push({ ...p }),
  });

  // Trigger both furniture and character loads against nonexistent/Node URLs.
  assert.equal(lib.getTemplate("sofa"), null);
  assert.equal(lib.getCharacterTemplate("person_casual"), null);
  assert.equal(lib.instantiateCharacter("dog_shiba", "#d57a62"), null);
  assert.ok(CHARACTER_ASSETS.fox);
  assert.ok(CHARACTER_ASSETS.robot);
  assert.equal(CHARACTER_ASSETS.mori, undefined);
  await new Promise((resolve) => setTimeout(resolve, 25));

  const prog = lib.getProgress();
  assert.equal(prog.total, 3);
  assert.equal(prog.pending, 0);
  assert.equal(prog.loaded, 3);
  assert.ok(progressEvents.length >= 1);

  // Calling dispose marks library disposed and suppresses further loads.
  lib.dispose();
  assert.equal(lib.getTemplate("bed"), null);
  assert.equal(lib.getCharacterTemplate("cat"), null);
  assert.equal(lib.getProgress().total, 0);
  assert.equal(readyCalls, 0);
  assert.ok(THREE.Group);
});
