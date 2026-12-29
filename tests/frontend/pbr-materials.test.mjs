import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import {
  clearAssetCache,
  createAssetLoader,
  resolveAssetUrl,
} from "../../custom_components/homelife/frontend/asset-loader.js";
import {
  PBR_SURFACE_SETS,
  PLASTER_NORMAL_SCALE,
  createMaterialKit,
} from "../../custom_components/homelife/frontend/diorama-materials.js";
import { applyFurnitureFinish } from "../../custom_components/homelife/frontend/interior-finishes.js";

function withMockDocument(fn) {
  const prevDoc = globalThis.document;
  const fakeCtx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    filter: "none",
    globalCompositeOperation: "source-over",
    fillRect() {},
    clearRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    clip() {},
    save() {},
    restore() {},
    fill() {},
    stroke() {},
    drawImage() {},
    putImageData() {},
    createImageData(w, h) {
      return { data: new Uint8ClampedArray(w * h * 4) };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };
  globalThis.document = {
    createElement(tag) {
      if (tag === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext() { return fakeCtx; },
        };
      }
      return {};
    },
  };
  try {
    return fn();
  } finally {
    globalThis.document = prevDoc;
  }
}

function createImmediateMockLoader(failPaths = new Set()) {
  const requests = [];
  const textureLoader = {
    load(url, onLoad, _onProgress, onError) {
      requests.push(url);
      const shouldFail = [...failPaths].some((p) => url.endsWith(p));
      queueMicrotask(() => {
        if (shouldFail) {
          onError(new Error(`404 ${url}`));
        } else {
          onLoad({ image: { width: 256, height: 256, url }, dispose() {} });
        }
      });
    },
  };
  return { textureLoader, requests };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

afterEach(() => {
  clearAssetCache();
});

test("PBR_SURFACE_SETS defines all 18 sets and all 42 WebP files exist under assets budget", () => {
  const setNames = Object.keys(PBR_SURFACE_SETS);
  assert.equal(setNames.length, 18);
  assert.deepEqual(setNames.sort(), [
    "balconyTile", "bathTile", "fabric", "kitchenTile", "oakFloor",
    "ondolHanji", "plaster", "plinth", "pyeongsangWood", "rugs",
    "snow", "soil", "stone", "turf", "wood", "wpBlush", "wpGold", "wpLavender",
  ]);
  assert.ok(PLASTER_NORMAL_SCALE >= 0.2 && PLASTER_NORMAL_SCALE <= 0.25);

  const frontendDir = resolve("custom_components/homelife/frontend/assets");
  let count = 0;
  let totalBytes = 0;
  for (const [name, set] of Object.entries(PBR_SURFACE_SETS)) {
    for (const [slot, spec] of Object.entries(set.maps)) {
      const fullPath = resolve(frontendDir, spec.path);
      assert.ok(existsSync(fullPath), `Missing texture for ${name}.${slot}: ${fullPath}`);
      const size = statSync(fullPath).size;
      assert.ok(size > 0, `Empty texture: ${fullPath}`);
      totalBytes += size;
      count++;
      if (slot.toLowerCase().includes("albedo")) {
        assert.equal(spec.colorSpace, THREE.SRGBColorSpace, `${name}.${slot} must be SRGBColorSpace`);
      } else {
        assert.equal(spec.colorSpace, THREE.NoColorSpace, `${name}.${slot} must be NoColorSpace`);
      }
    }
  }
  assert.equal(count, 42);
  assert.ok(totalBytes < 350 * 1024, `PBR textures (${totalBytes} bytes) exceed 350 KB target`);
});

test("loadSurfaceAssets applies PBR maps with correct colorSpace, plaster normalScale, and quality toggling", async () => {
  await withMockDocument(async () => {
    const kit = createMaterialKit(4);
    const mock = createImmediateMockLoader();
    const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
    const loader = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader, anisotropy: 4 });

    let updates = 0;
    kit.loadSurfaceAssets(loader, () => { updates++; });
    assert.equal(mock.requests.length, 42);
    await flush();

    assert.deepEqual(loader.getProgress(), { loaded: 42, total: 42, pending: 0, failed: 0 });
    assert.equal(updates, 42);

    // Check color spaces and plaster normal scale
    assert.equal(kit.matOakFloor.map.colorSpace, THREE.SRGBColorSpace);
    assert.equal(kit.matOakFloor.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matOakFloor.roughnessMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matHallFloor.map, kit.matOakFloor.map, "hall floor shares oak floor albedo");
    assert.equal(kit.matHallFloor.color.getHexString(), "e5cfb8");

    assert.equal(kit.matPlaster.normalScale.x, PLASTER_NORMAL_SCALE);
    assert.equal(kit.matPlaster.normalScale.y, PLASTER_NORMAL_SCALE);
    assert.equal(kit.matPlaster.bumpMap, null, "normalMap replaces bumpMap when loaded");
    assert.equal(kit.matPlaster.vertexColors, true);

    assert.equal(kit.matKitchenFloor.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matBathFloor.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matBalconyFloor.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matCurtain.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matWoodLight.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matWoodMid.roughnessMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matTurf.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matSteppingStone.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matSlab.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matCurb.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matPlinth.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matPlinthTrim.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matSnow.normalMap.colorSpace, THREE.NoColorSpace);
    assert.equal(kit.matSnow.roughnessMap.colorSpace, THREE.NoColorSpace);

    // Simulate rain-wet stepping stone & snow-cleared turf map preservation
    kit.matSteppingStone.roughness = 0.28;
    kit.setDetailMapsEnabled(false);
    assert.equal(kit.detailMapsEnabled, false);
    assert.equal(kit.matPlaster.vertexColors, false);
    assert.equal(kit.matSteppingStone.roughness, 0.28, "weather roughness must not be overwritten");
    for (const mat of [
      kit.matOakFloor, kit.matLivingFloor, kit.matHallFloor, kit.matKitchenFloor,
      kit.matBathFloor, kit.matBalconyFloor, kit.matPlaster, kit.matCurtain,
      kit.matWoodLight, kit.matWoodMid, kit.matTurf, kit.matSteppingStone,
      kit.matSlab, kit.matCurb, kit.matPlinth, kit.matPlinthTrim, kit.matSnow,
    ]) {
      assert.equal(mat.normalMap, null, "normalMap must be disabled in low quality");
      assert.equal(mat.bumpMap, null, "bumpMap must be disabled in low quality");
      assert.equal(mat.roughnessMap, null, "roughnessMap must be disabled in low quality");
    }

    kit.setDetailMapsEnabled(true);
    assert.equal(kit.matPlaster.vertexColors, true);
    assert.ok(kit.matOakFloor.normalMap && kit.matOakFloor.roughnessMap);
    assert.ok(kit.matPlaster.normalMap);
    assert.ok(kit.matSnow.normalMap && kit.matSnow.roughnessMap);
    assert.equal(kit.matSteppingStone.roughness, 0.28, "weather roughness preserved on restore");

    // Verify dynamic fabric & rug material syncing with applyFurnitureFinish
    const fabricBase = new THREE.MeshStandardMaterial({ color: "#7b8e60", roughness: 0.88, map: kit.texFabric });
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), fabricBase);
    group.add(mesh);
    const finished = applyFurnitureFinish(group, { color: "navy", material: "satin" }, new Set([fabricBase]));
    assert.ok(finished);
    assert.equal(finished.color.getHexString(), "5c7792");
    assert.equal(finished.roughness, 0.4);
    kit.syncDynamicMaterial(finished);
    assert.equal(finished.normalMap, kit.texFabricNormal);
    assert.equal(finished.color.getHexString(), "5c7792", "syncDynamicMaterial must keep finish color");
    assert.equal(finished.roughness, 0.4, "syncDynamicMaterial must keep finish roughness");

    kit.setDetailMapsEnabled(false);
    kit.syncDynamicMaterial(finished);
    assert.equal(finished.normalMap, null);

    // Cream & runner rug materials
    const creamRugMat = new THREE.MeshStandardMaterial({ map: kit.texCreamRug, roughness: 0.95 });
    const runnerRugMat = new THREE.MeshStandardMaterial({ map: kit.texRunnerRug, roughness: 0.95 });
    kit.setDetailMapsEnabled(true);
    kit.syncDynamicMaterial(creamRugMat);
    kit.syncDynamicMaterial(runnerRugMat);
    assert.equal(creamRugMat.normalMap, kit.texRugNormal);
    assert.equal(runnerRugMat.normalMap, kit.texRugNormal);
    assert.equal(creamRugMat.bumpMap, null);
    kit.setDetailMapsEnabled(false);
    kit.syncDynamicMaterial(creamRugMat);
    assert.equal(creamRugMat.normalMap, null);
    assert.equal(creamRugMat.bumpMap, null);

    // Unlocked wallpaper pattern & aux PBR materials toggle cleanly with quality
    const wpMat = kit.matPlaster.clone();
    wpMat.color.set("#ecc5c7");
    wpMat.userData = { pbrKind: "wp_blush", fallbackColor: "#ecc5c7" };
    kit.setDetailMapsEnabled(true);
    kit.syncDynamicMaterial(wpMat);
    assert.equal(wpMat.color.getHexString(), "ffffff");
    assert.equal(wpMat.vertexColors, false);
    assert.ok(wpMat.map && wpMat.normalMap);
    kit.setDetailMapsEnabled(false);
    kit.syncDynamicMaterial(wpMat);
    assert.equal(wpMat.color.getHexString(), "ecc5c7");
    assert.equal(wpMat.normalMap, null);

    const soilMat = new THREE.MeshStandardMaterial({ color: "#8d7058" });
    soilMat.userData = { pbrKind: "soil", fallbackColor: "#8d7058", soilTint: "#8d7058" };
    kit.setDetailMapsEnabled(true);
    kit.syncDynamicMaterial(soilMat);
    assert.equal(soilMat.color.getHexString(), "8d7058", "soil keeps dry/parched moisture tint");
    assert.ok(soilMat.map && soilMat.normalMap);
    kit.setDetailMapsEnabled(false);
    kit.syncDynamicMaterial(soilMat);
    assert.equal(soilMat.map, null);
    assert.equal(soilMat.normalMap, null);

    const benchMat = new THREE.MeshStandardMaterial({ color: "#c99a63" });
    benchMat.userData = { pbrKind: "pyeongsang_wood", fallbackColor: "#c99a63" };
    kit.setDetailMapsEnabled(true);
    kit.syncDynamicMaterial(benchMat);
    assert.equal(benchMat.color.getHexString(), "ffffff");
    assert.ok(benchMat.map && benchMat.normalMap);

    loader.dispose();
    kit.dispose();
    fabricBase.dispose();
    finished.dispose();
    creamRugMat.dispose();
    runnerRugMat.dispose();
    wpMat.dispose();
    soilMat.dispose();
    benchMat.dispose();
  });
});

test("404 failures on PBR textures preserve procedural fallbacks and converge pending to 0", async () => {
  await withMockDocument(async () => {
    const kit = createMaterialKit(4);
    const fallbackOak = kit.matOakFloor.map;
    const fallbackPlasterBump = kit.matPlaster.bumpMap;
    const mock = createImmediateMockLoader(new Set([
      "textures/oak_floor_albedo.webp",
      "textures/plaster_normal.webp",
    ]));
    const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
    const loader = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });

    kit.loadSurfaceAssets(loader);
    await flush();

    assert.deepEqual(loader.getProgress(), { loaded: 42, total: 42, pending: 0, failed: 2 });
    assert.equal(kit.matOakFloor.map, fallbackOak, "failed oak albedo keeps procedural fallback");
    assert.equal(kit.matPlaster.normalMap, null, "failed plaster normal keeps null normalMap");
    assert.equal(kit.matPlaster.bumpMap, fallbackPlasterBump, "failed plaster normal keeps procedural bumpMap");
    assert.ok(kit.matKitchenFloor.normalMap, "other textures still apply cleanly");

    loader.dispose();
    kit.dispose();
  });
});

test("turf albedo swap respects snow weather where matTurf.map is null", async () => {
  await withMockDocument(async () => {
    const kit = createMaterialKit(4);
    kit.matTurf.map = null; // snow weather active before assets finish loading
    const mock = createImmediateMockLoader();
    const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
    const loader = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });

    kit.loadSurfaceAssets(loader);
    await flush();

    assert.equal(kit.matTurf.map, null, "snow weather cleared matTurf.map must remain null");
    assert.ok(kit.texGrass, "kit.texGrass still returns loaded turf albedo for when snow clears");

    loader.dispose();
    kit.dispose();
  });
});
