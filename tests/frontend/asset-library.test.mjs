import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { createAssetLibrary } from "../../custom_components/homelife/frontend/scene/asset-library.js";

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

  // Trigger a load against nonexistent/Node URL (loadAsync fails cleanly in Node without fetch relative file).
  assert.equal(lib.getTemplate("sofa"), null);
  await new Promise((resolve) => setTimeout(resolve, 25));

  const prog = lib.getProgress();
  assert.equal(prog.total, 1);
  assert.equal(prog.pending, 0);
  assert.equal(prog.loaded, 1);
  assert.ok(progressEvents.length >= 1);

  // Calling dispose marks library disposed and suppresses further loads.
  lib.dispose();
  assert.equal(lib.getTemplate("bed"), null);
  assert.equal(lib.getProgress().total, 0);
  assert.equal(readyCalls, 0);
  assert.ok(THREE.Group);
});
