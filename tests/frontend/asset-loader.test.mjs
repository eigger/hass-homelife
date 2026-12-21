import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import {
  clearAssetCache,
  createAssetLoader,
  resolveAssetUrl,
} from "../../custom_components/homelife/frontend/asset-loader.js";
import { computeLoadingState } from "../../custom_components/homelife/frontend/loading-progress.js";

afterEach(() => {
  clearAssetCache();
});

function createDeferredLoader() {
  const requests = [];
  const pending = new Map();
  const textureLoader = {
    load(url, onLoad, _onProgress, onError) {
      requests.push(url);
      pending.set(url, { onLoad, onError });
    },
  };
  return {
    textureLoader,
    requests,
    resolve(url, image = { width: 8, height: 8 }) {
      const entry = pending.get(url);
      assert.ok(entry, `No pending request for ${url}`);
      pending.delete(url);
      let disposed = false;
      const tempTexture = {
        image,
        dispose() {
          disposed = true;
        },
      };
      entry.onLoad(tempTexture);
      return { tempDisposed: disposed };
    },
    reject(url, error = new Error("404 Not Found")) {
      const entry = pending.get(url);
      assert.ok(entry, `No pending request for ${url}`);
      pending.delete(url);
      entry.onError(error);
    },
  };
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("resolveAssetUrl resolves consistently for versioned and latest module URLs", () => {
  const versioned = "http://localhost/homelife_frontend/0.1.6-beta.6/asset-loader.js";
  const latest = "http://localhost/homelife_frontend/latest/asset-loader.js";

  assert.equal(
    resolveAssetUrl("textures/oak.webp", versioned),
    "http://localhost/homelife_frontend/0.1.6-beta.6/assets/textures/oak.webp",
  );
  assert.equal(
    resolveAssetUrl("./assets/textures/oak.webp", latest),
    "http://localhost/homelife_frontend/latest/assets/textures/oak.webp",
  );
  assert.equal(
    resolveAssetUrl("/textures/oak.webp", latest),
    "http://localhost/homelife_frontend/latest/assets/textures/oak.webp",
  );
  assert.equal(
    resolveAssetUrl("assets/env/studio_ibl.png", versioned),
    "http://localhost/homelife_frontend/0.1.6-beta.6/assets/env/studio_ibl.png",
  );
});

test("loadTexture returns fallback synchronously, tracks progress to ready, and sets colorSpace/repeat/anisotropy", async () => {
  const mock = createDeferredLoader();
  const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
  const progressEvents = [];
  const loader = createAssetLoader({
    baseUrl,
    textureLoader: mock.textureLoader,
    anisotropy: 4,
    onProgress: (p) => progressEvents.push(p),
  });

  const fallbackColor = new THREE.Texture();
  const fallbackNormal = new THREE.Texture();
  let loadedColor = null;
  let loadedNormal = null;

  assert.equal(
    loader.loadTexture("textures/oak_albedo.webp", {
      fallback: fallbackColor,
      colorSpace: THREE.SRGBColorSpace,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeat: [2.4, 2.4],
      isSurface: true,
      onLoad: (tex) => { loadedColor = tex; },
    }),
    fallbackColor,
  );
  assert.equal(
    loader.loadTexture("textures/oak_normal.webp", {
      fallback: fallbackNormal,
      colorSpace: THREE.NoColorSpace,
      isSurface: true,
      onLoad: (tex) => { loadedNormal = tex; },
    }),
    fallbackNormal,
  );

  assert.deepEqual(loader.getProgress(), { loaded: 0, total: 2, pending: 2, failed: 0 });
  const whileLoading = computeLoadingState({
    hasRoom: true,
    firstFrameRendered: true,
    assetProgress: loader.getProgress(),
  });
  assert.equal(whileLoading.stage, "assets");
  assert.equal(whileLoading.showAssetPill, true);

  const colorUrl = resolveAssetUrl("textures/oak_albedo.webp", baseUrl);
  const normalUrl = resolveAssetUrl("textures/oak_normal.webp", baseUrl);
  const r1 = mock.resolve(colorUrl, { width: 16, height: 16, tag: "albedo" });
  const r2 = mock.resolve(normalUrl, { width: 16, height: 16, tag: "normal" });
  assert.equal(r1.tempDisposed, true);
  assert.equal(r2.tempDisposed, true);

  await flushMicrotasks();

  assert.deepEqual(loader.getProgress(), { loaded: 2, total: 2, pending: 0, failed: 0 });
  assert.equal(progressEvents.length, 4);
  const whenReady = computeLoadingState({
    hasRoom: true,
    firstFrameRendered: true,
    assetProgress: loader.getProgress(),
  });
  assert.equal(whenReady.stage, "ready");
  assert.equal(whenReady.showAssetPill, false);

  assert.ok(loadedColor instanceof THREE.Texture);
  assert.ok(loadedNormal instanceof THREE.Texture);
  assert.equal(loadedColor.colorSpace, THREE.SRGBColorSpace);
  assert.equal(loadedNormal.colorSpace, THREE.NoColorSpace);
  assert.equal(loadedColor.wrapS, THREE.RepeatWrapping);
  assert.equal(loadedColor.wrapT, THREE.RepeatWrapping);
  assert.equal(loadedColor.repeat.x, 2.4);
  assert.equal(loadedColor.repeat.y, 2.4);
  assert.equal(loadedColor.anisotropy, 4);
  assert.equal(loadedNormal.anisotropy, 4);

  loader.applyAnisotropy(8);
  assert.equal(loadedColor.anisotropy, 8);
  assert.equal(loadedNormal.anisotropy, 8);

  // Calling loadTexture again on same loader returns the cached GPU texture synchronously.
  assert.equal(
    loader.loadTexture("textures/oak_albedo.webp", {
      fallback: fallbackColor,
      colorSpace: THREE.SRGBColorSpace,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeat: [2.4, 2.4],
      isSurface: true,
    }),
    loadedColor,
  );
  assert.equal(mock.requests.length, 2);

  loader.dispose();
  fallbackColor.dispose();
  fallbackNormal.dispose();
});

test("shared cache deduplicates across concurrent requests and separate renderer instances", async () => {
  const mock = createDeferredLoader();
  const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
  const loaderA = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });
  const loaderB = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });

  let texA = null;
  let texB = null;
  let texA2 = null;

  loaderA.loadTexture("textures/plaster.webp", { onLoad: (t) => { texA = t; } });
  // Duplicate call while still in flight on the same loader.
  loaderA.loadTexture("textures/plaster.webp", { onLoad: (t) => { texA2 = t; } });
  // Second renderer instance requesting the same URL while pending.
  loaderB.loadTexture("textures/plaster.webp", { onLoad: (t) => { texB = t; } });

  assert.equal(mock.requests.length, 1);
  assert.deepEqual(loaderA.getProgress(), { loaded: 0, total: 1, pending: 1, failed: 0 });
  assert.deepEqual(loaderB.getProgress(), { loaded: 0, total: 1, pending: 1, failed: 0 });

  const url = resolveAssetUrl("textures/plaster.webp", baseUrl);
  mock.resolve(url, { width: 32, height: 32 });
  await flushMicrotasks();

  assert.ok(texA && texB);
  assert.equal(texA, texA2);
  // Distinct renderer instances get isolated THREE.Texture/Source objects sharing the same image.
  assert.notEqual(texA, texB);
  assert.notEqual(texA.source, texB.source);
  assert.equal(texA.image, texB.image);

  // Reconnect with a third loader after cache is warm: 0 extra requests, synchronous return.
  const loaderC = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });
  const texC = loaderC.loadTexture("textures/plaster.webp");
  assert.equal(mock.requests.length, 1);
  assert.ok(texC instanceof THREE.Texture);
  assert.equal(texC.image, texA.image);
  assert.notEqual(texC.source, texA.source);
  assert.deepEqual(loaderC.getProgress(), { loaded: 1, total: 1, pending: 0, failed: 0 });

  loaderA.dispose();
  loaderB.dispose();
  loaderC.dispose();
});

test("404 failures keep fallback without throwing, converge pending to 0, and memoize failure", async () => {
  const mock = createDeferredLoader();
  const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
  const loaderA = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });
  const fallback = new THREE.Texture();
  let errorSeen = null;
  let loadCalled = false;

  const res = loaderA.loadTexture("textures/missing.webp", {
    fallback,
    onLoad: () => { loadCalled = true; },
    onError: (err) => { errorSeen = err; },
  });
  assert.equal(res, fallback);

  const url = resolveAssetUrl("textures/missing.webp", baseUrl);
  mock.reject(url, new Error("HTTP 404"));
  await flushMicrotasks();

  assert.equal(loadCalled, false);
  assert.ok(errorSeen);
  assert.deepEqual(loaderA.getProgress(), { loaded: 1, total: 1, pending: 0, failed: 1 });

  // Second renderer requesting the same missing asset reuses failure without re-fetching.
  const loaderB = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });
  let errorB = null;
  assert.equal(
    loaderB.loadTexture("textures/missing.webp", {
      fallback,
      onError: (err) => { errorB = err; },
    }),
    fallback,
  );
  assert.equal(mock.requests.length, 1);
  assert.ok(errorB);
  assert.deepEqual(loaderB.getProgress(), { loaded: 1, total: 1, pending: 0, failed: 1 });

  loaderA.dispose();
  loaderB.dispose();
  fallback.dispose();
});

test("dispose frees owned textures and tracked render targets and ignores late resolves", async () => {
  const mock = createDeferredLoader();
  const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
  const loader = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });

  let readyTex = null;
  let lateLoadCalled = false;
  loader.loadTexture("textures/ready.webp", { onLoad: (t) => { readyTex = t; } });
  loader.loadTexture("textures/late.webp", { onLoad: () => { lateLoadCalled = true; } });

  mock.resolve(resolveAssetUrl("textures/ready.webp", baseUrl));
  await flushMicrotasks();

  let texDisposed = 0;
  readyTex.addEventListener("dispose", () => { texDisposed++; });
  let rtDisposed = 0;
  const fakeRT = { dispose() { rtDisposed++; } };
  loader.trackRenderTarget(fakeRT);

  loader.dispose();
  assert.equal(texDisposed, 1);
  assert.equal(rtDisposed, 1);

  // Late resolve after dispose must not throw or call onLoad.
  mock.resolve(resolveAssetUrl("textures/late.webp", baseUrl));
  await flushMicrotasks();
  assert.equal(lateLoadCalled, false);
  assert.equal(loader.loadTexture("textures/after.webp", { fallback: null }), null);
});

test("onLoad runs before onProgress reports pending 0 on async and warm-cache loads", async () => {
  const mock = createDeferredLoader();
  const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
  const eventsA = [];
  const loaderA = createAssetLoader({
    baseUrl,
    textureLoader: mock.textureLoader,
    onProgress: (p) => {
      if (p.pending === 0) eventsA.push("progress:done");
    },
  });

  loaderA.loadTexture("textures/order.webp", {
    onLoad: () => { eventsA.push("onLoad"); },
  });
  mock.resolve(resolveAssetUrl("textures/order.webp", baseUrl), { width: 8, height: 8 });
  await flushMicrotasks();
  assert.deepEqual(eventsA, ["onLoad", "progress:done"]);

  const eventsB = [];
  const loaderB = createAssetLoader({
    baseUrl,
    textureLoader: mock.textureLoader,
    onProgress: (p) => {
      if (p.pending === 0) eventsB.push("progress:done");
    },
  });
  loaderB.loadTexture("textures/order.webp", {
    onLoad: () => { eventsB.push("onLoad"); },
  });
  assert.deepEqual(eventsB, ["onLoad", "progress:done"]);

  loaderA.dispose();
  loaderB.dispose();
});
