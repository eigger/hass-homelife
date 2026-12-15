import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLoadingState } from "../../custom_components/homelife/frontend/loading-progress.js";

test("computeLoadingState transitions cleanly from connecting -> scene -> assets -> ready", () => {
  const connecting = computeLoadingState({ hasRoom: false, firstFrameRendered: false });
  assert.deepEqual(connecting, {
    showOverlay: true,
    showAssetPill: false,
    stage: "connecting",
    percent: 20,
    loaded: 0,
    total: 0,
  });

  const scene = computeLoadingState({ hasRoom: true, firstFrameRendered: false });
  assert.deepEqual(scene, {
    showOverlay: true,
    showAssetPill: false,
    stage: "scene",
    percent: 60,
    loaded: 0,
    total: 0,
  });

  const assets = computeLoadingState({
    hasRoom: true,
    firstFrameRendered: true,
    assetProgress: { loaded: 2, total: 4, pending: 2 },
  });
  assert.deepEqual(assets, {
    showOverlay: false,
    showAssetPill: true,
    stage: "assets",
    percent: 80,
    loaded: 2,
    total: 4,
  });

  const ready = computeLoadingState({
    hasRoom: true,
    firstFrameRendered: true,
    assetProgress: { loaded: 4, total: 4, pending: 0 },
  });
  assert.deepEqual(ready, {
    showOverlay: false,
    showAssetPill: false,
    stage: "ready",
    percent: 100,
    loaded: 4,
    total: 4,
  });
});

test("computeLoadingState hides overlays on error, WebGL failure, or context loss", () => {
  for (const flags of [
    { hasError: true },
    { rendererFailed: true },
    { contextLost: true },
  ]) {
    const state = computeLoadingState({ hasRoom: false, firstFrameRendered: false, ...flags });
    assert.equal(state.showOverlay, false);
    assert.equal(state.showAssetPill, false);
    assert.equal(state.stage, "error");
  }
});
