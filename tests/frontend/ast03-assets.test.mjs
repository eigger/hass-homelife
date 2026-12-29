import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import {
  clearAssetCache,
  createAssetLoader,
} from "../../custom_components/homelife/frontend/asset-loader.js";
import {
  DECAL_ATLAS_ASSET,
  EXTRA_PARTICLE_ATLAS_ASSET,
  MEMORY_BADGES_ATLAS_ASSET,
  PARTICLE_ATLAS_ASSET,
  PBR_SURFACE_SETS,
  STUDIO_IBL_ASSET,
  STUDIO_IBL_NIGHT_ASSET,
  WALL_ART_ASSETS,
  createMaterialKit,
} from "../../custom_components/homelife/frontend/diorama-materials.js";
import { CARD_COUNT } from "../../custom_components/homelife/frontend/memory-cards.js";
import { addFrost, syncFrostPane, updateSeasonEffects } from "../../custom_components/homelife/frontend/scene/season-effects.js";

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

function createMockAtlasLoader(failPaths = new Set()) {
  const requests = [];
  const textureLoader = {
    load(url, onLoad, _onProgress, onError) {
      requests.push(url);
      const shouldFail = [...failPaths].some((p) => url.endsWith(p));
      queueMicrotask(() => {
        if (shouldFail) {
          onError(new Error(`404 ${url}`));
        } else {
          const isAtlas = url.includes("_atlas.png");
          const isIbl = url.includes("studio_ibl.png");
          onLoad({
            image: {
              width: isAtlas ? 512 : 256,
              height: isAtlas ? 256 : (isIbl ? 128 : 256),
              url,
            },
            dispose() {},
          });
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

test("AST-03 & AST-07 sprite/IBL/badge files exist, are non-empty, and all assets stay under 1.5 MB budget", () => {
  const assetsRoot = resolve("custom_components/homelife/frontend/assets");

  const ast03Paths = [
    STUDIO_IBL_ASSET.path,
    STUDIO_IBL_NIGHT_ASSET.path,
    ...WALL_ART_ASSETS.map((a) => a.path),
    PARTICLE_ATLAS_ASSET.path,
    EXTRA_PARTICLE_ATLAS_ASSET.path,
    DECAL_ATLAS_ASSET.path,
    MEMORY_BADGES_ATLAS_ASSET.path,
  ];
  assert.equal(WALL_ART_ASSETS.length, 12);
  assert.equal(ast03Paths.length, 18);
  assert.ok(MEMORY_BADGES_ATLAS_ASSET.cols * MEMORY_BADGES_ATLAS_ASSET.rows >= CARD_COUNT);

  let spriteBytes = 0;
  for (const rel of ast03Paths) {
    const full = resolve(assetsRoot, rel);
    assert.ok(existsSync(full), `Missing asset: ${full}`);
    const size = statSync(full).size;
    assert.ok(size > 500, `Unexpectedly tiny asset: ${rel} (${size} bytes)`);
    spriteBytes += size;
  }

  let pbrBytes = 0;
  for (const set of Object.values(PBR_SURFACE_SETS)) {
    for (const spec of Object.values(set.maps)) {
      pbrBytes += statSync(resolve(assetsRoot, spec.path)).size;
    }
  }

  assert.equal(STUDIO_IBL_ASSET.colorSpace, THREE.SRGBColorSpace);
  assert.equal(STUDIO_IBL_NIGHT_ASSET.colorSpace, THREE.SRGBColorSpace);
  assert.equal(PARTICLE_ATLAS_ASSET.colorSpace, THREE.SRGBColorSpace);
  assert.equal(EXTRA_PARTICLE_ATLAS_ASSET.colorSpace, THREE.SRGBColorSpace);
  assert.equal(DECAL_ATLAS_ASSET.colorSpace, THREE.SRGBColorSpace);
  assert.ok(WALL_ART_ASSETS.every((a) => a.colorSpace === THREE.SRGBColorSpace));
  assert.ok(pbrBytes + spriteBytes <= 500 * 1024, `2D assets total ${pbrBytes + spriteBytes} exceeds 500 KB budget`);
});

test("loadSpriteAndDecalAssets extracts atlas sub-textures, syncs dynamic materials, and disposes cleanly", async () => {
  await withMockDocument(async () => {
    const kit = createMaterialKit(4);
    assert.equal(kit.prints.length, 12);
    assert.equal(kit.texFrost, null, "texFrost is null before particle atlas loads");
    assert.equal(kit.texEmber, null, "texEmber is null before extra particle atlas loads");

    const fallbackPrint0 = kit.prints[0];
    const fallbackSnow = kit.texSnowflake;
    const fallbackPetal = kit.texPetal;
    const fallbackLeaf = kit.texLeaf;
    const fallbackParticle = kit.texParticle;
    const fallbackFootprints = kit.texFootprints;
    const fallbackContact = kit.texContact;
    const fallbackBlob = kit.texBlob;
    const fallbackSunbeam = kit.texSunbeam;

    const printMat = new THREE.MeshStandardMaterial({ map: fallbackPrint0 });
    const snowMat = new THREE.PointsMaterial({ map: fallbackSnow });
    const dustMat = new THREE.PointsMaterial({ map: fallbackParticle });
    const fpMat = new THREE.MeshBasicMaterial({ map: fallbackFootprints });
    const contactMat = new THREE.MeshBasicMaterial({ map: fallbackContact });
    const blobMat = new THREE.MeshBasicMaterial({ map: fallbackBlob });
    const beamMat = new THREE.MeshBasicMaterial({ map: fallbackSunbeam });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
    const frost = addFrost(glass, kit.texFrost);
    assert.equal(frost.material.isShaderMaterial, true, "uses procedural shader fallback before atlas loads");

    const mock = createMockAtlasLoader();
    const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
    const loader = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });

    let updates = 0;
    kit.loadSpriteAndDecalAssets(loader, () => { updates++; });
    assert.equal(mock.requests.length, 15);
    await flush();

    assert.deepEqual(loader.getProgress(), { loaded: 15, total: 15, pending: 0, failed: 0 });
    assert.equal(updates, 15);

    // Wall art prints replaced in-place
    assert.notEqual(kit.prints[0], fallbackPrint0);
    assert.equal(kit.prints[0].colorSpace, THREE.SRGBColorSpace);

    // Verify atlas sub-texture filtering, colorSpace, and UV sub-rects
    for (const tex of [
      kit.texSnowflake, kit.texPetal, kit.texLeaf, kit.texLeafAlt, kit.texParticle, kit.texFrost,
      kit.texSteam, kit.texEmber, kit.texComet, kit.texMusicNote, kit.texHeart, kit.texSparkle, kit.texDrop, kit.texBlossomPetal,
      kit.texFootprints, kit.texContact, kit.texBlob, kit.texSunbeam, kit.texEntryShade, kit.texShaft, kit.texRoomGlow,
    ]) {
      assert.ok(tex, "loaded sub-texture must exist");
      assert.equal(tex.colorSpace, THREE.SRGBColorSpace);
      assert.equal(tex.generateMipmaps, false);
      assert.equal(tex.minFilter, THREE.LinearFilter);
      assert.equal(tex.magFilter, THREE.LinearFilter);
      assert.equal(tex.wrapS, THREE.ClampToEdgeWrapping);
      assert.equal(tex.wrapT, THREE.ClampToEdgeWrapping);
    }

    // 2-column footprints span half width on top row (v >= 0.5)
    assert.ok(kit.texFootprints.repeat.x > 0.49 && kit.texFootprints.repeat.x < 0.5);
    assert.ok(kit.texFootprints.repeat.y > 0.49 && kit.texFootprints.repeat.y < 0.5);
    assert.ok(kit.texFootprints.offset.y > 0.5);
    assert.notEqual(kit.texLeafAlt, kit.texLeaf, "autumn leaf #2 uses its own ginkgo sub-texture");

    // Track dispose calls on derived sub-textures
    let disposedCount = 0;
    const origDispose = kit.texSnowflake.dispose.bind(kit.texSnowflake);
    kit.texSnowflake.dispose = () => { disposedCount++; origDispose(); };

    // syncDynamicMaterial upgrades existing materials
    assert.equal(kit.syncDynamicMaterial(printMat), true);
    assert.equal(printMat.map, kit.prints[0]);
    assert.equal(kit.syncDynamicMaterial(snowMat), true);
    assert.equal(snowMat.map, kit.texSnowflake);
    assert.equal(kit.syncDynamicMaterial(dustMat), true);
    assert.equal(dustMat.map, kit.texParticle);
    assert.equal(kit.syncDynamicMaterial(fpMat), true);
    assert.equal(fpMat.map, kit.texFootprints);
    assert.equal(kit.syncDynamicMaterial(contactMat), true);
    assert.equal(contactMat.map, kit.texContact);
    assert.equal(kit.syncDynamicMaterial(blobMat), true);
    assert.equal(blobMat.map, kit.texBlob);
    assert.equal(kit.syncDynamicMaterial(beamMat), true);
    assert.equal(beamMat.map, kit.texSunbeam);

    // Repeating sync is a no-op
    assert.equal(kit.syncDynamicMaterial(snowMat), false);

    // syncFrostPane upgrades procedural ShaderMaterial to MeshBasicMaterial with atlas frost map
    assert.equal(syncFrostPane(frost, kit.texFrost), true);
    assert.equal(frost.material.isMeshBasicMaterial, true);
    assert.equal(frost.material.map, kit.texFrost);
    assert.equal(syncFrostPane(frost, kit.texFrost), false);

    // Ensure fallbackPetal/fallbackLeaf are untouched & getters return loaded textures
    assert.notEqual(kit.texPetal, fallbackPetal);
    assert.notEqual(kit.texLeaf, fallbackLeaf);

    kit.dispose();
    assert.equal(disposedCount, 1, "kit.dispose() must dispose derived atlas sub-textures");
    loader.dispose();
    for (const m of [printMat, snowMat, dustMat, fpMat, contactMat, blobMat, beamMat, frost.material, glass.material]) {
      m.dispose();
    }
    glass.geometry.dispose();
  });
});

test("404 failures on sprite/decal atlases and prints preserve procedural fallbacks", async () => {
  await withMockDocument(async () => {
    const kit = createMaterialKit(4);
    const fb = {
      print0: kit.prints[0],
      snow: kit.texSnowflake,
      petal: kit.texPetal,
      leaf: kit.texLeaf,
      footprints: kit.texFootprints,
      contact: kit.texContact,
      blob: kit.texBlob,
      sunbeam: kit.texSunbeam,
    };

    const mock = createMockAtlasLoader(new Set([
      "sprites/wall_art_1.webp",
      "sprites/particles_atlas.png",
      "sprites/decals_atlas.png",
    ]));
    const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
    const loader = createAssetLoader({ baseUrl, textureLoader: mock.textureLoader });

    kit.loadSpriteAndDecalAssets(loader);
    await flush();

    assert.deepEqual(loader.getProgress(), { loaded: 15, total: 15, pending: 0, failed: 3 });
    assert.equal(kit.prints[0], fb.print0);
    assert.notEqual(kit.prints[1], fb.print0);
    assert.equal(kit.texSnowflake, fb.snow);
    assert.equal(kit.texPetal, fb.petal);
    assert.equal(kit.texLeaf, fb.leaf);
    assert.equal(kit.texLeafAlt, fb.leaf);
    assert.equal(kit.texFrost, null);
    assert.equal(kit.texFootprints, fb.footprints);
    assert.equal(kit.texContact, fb.contact);
    assert.equal(kit.texBlob, fb.blob);
    assert.equal(kit.texSunbeam, fb.sunbeam);

    kit.dispose();
    loader.dispose();
  });
});

test("updateSeasonEffects splits autumn leaves across petals and petalsAlt", () => {
  const makePoints = (n) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    return new THREE.Points(geo, new THREE.PointsMaterial());
  };
  const texPetal = new THREE.Texture();
  const texLeaf = new THREE.Texture();
  const texLeafAlt = new THREE.Texture();
  const scene = {
    petals: makePoints(32),
    petalsAlt: makePoints(16),
    dust: makePoints(40),
    fireflyGroup: { visible: false },
    fireflies: [],
    frostPanes: [{ visible: false }],
    windowBeams: [],
    bounds: { width: 8, depth: 6, baseZ: 0 },
    weather: { sky: "day", motion: "day" },
    season: "autumn",
    quality: "high",
    daylight: true,
    morning: false,
    _lastRoom: {},
    kit: { texPetal, texLeaf, texLeafAlt },
  };

  updateSeasonEffects(scene, 0.016, true);
  assert.equal(scene.petals.visible, true);
  assert.equal(scene.petals.geometry.drawRange.count, 16);
  assert.equal(scene.petals.material.map, texLeaf);
  assert.equal(scene.petalsAlt.visible, true);
  assert.equal(scene.petalsAlt.geometry.drawRange.count, 16);
  assert.equal(scene.petalsAlt.material.map, texLeafAlt);

  scene.season = "spring";
  updateSeasonEffects(scene, 0.016, true);
  assert.equal(scene.petals.visible, true);
  assert.equal(scene.petals.geometry.drawRange.count, 32);
  assert.equal(scene.petals.material.map, texPetal);
  assert.equal(scene.petalsAlt.visible, false);

  scene.season = "winter";
  updateSeasonEffects(scene, 0.016, true);
  assert.equal(scene.petals.visible, false);
  assert.equal(scene.petalsAlt.visible, false);
  assert.equal(scene.frostPanes[0].visible, true);

  texPetal.dispose();
  texLeaf.dispose();
  texLeafAlt.dispose();
  scene.petals.geometry.dispose();
  scene.petals.material.dispose();
  scene.petalsAlt.geometry.dispose();
  scene.petalsAlt.material.dispose();
  scene.dust.geometry.dispose();
  scene.dust.material.dispose();
});
