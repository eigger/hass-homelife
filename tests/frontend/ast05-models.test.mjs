import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { parseGLB } from "../../custom_components/homelife/frontend/vendor/glb-loader.js";
import { clearAssetCache, createAssetLoader } from "../../custom_components/homelife/frontend/asset-loader.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { applyFurnitureFinish } from "../../custom_components/homelife/frontend/interior-finishes.js";
import { animateHobby } from "../../custom_components/homelife/frontend/scene/hobby.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import {
  AST05_GLB_SPECS,
  FURNITURE_GLB_MODELS,
  PROP_GLB_MODELS,
  inspectGlbModel,
  MAX_MODEL_MESHES,
  MODEL_BUDGETS,
} from "../../custom_components/homelife/frontend/scene/model-contract.js";

const ASSETS_DIR = resolve("custom_components/homelife/frontend/assets");
const AST05_SIZE_BUDGET_BYTES = 450 * 1024;

const EXPECTED_ROLES = {
  garden_tree: { foliage: ["canopy"] },
  garden_bush: { foliage: ["bush"] },
  plant: { primary: 1, foliage: ["leaves"] },
  planter_box: { primary: 1, movable: ["plants"] },
  guitar: { primary: 1, movable: ["instrument"] },
  piano: { primary: 1 },
  cat_tree: { primary: 1, movable: ["toy"] },
  armchair: { primary: 1 },
  fruit_basket: { primary: 1 },
  bathtub: { primary: 1 },
  toilet: { primary: 1, movable: ["lid", "water"] },
  coffee_machine: { primary: 1, emissive: ["lamp"] },
};

const FOOTPRINTS = {
  plant: [0.36, 0.36],
  planter_box: [0.62, 0.40],
  guitar: [0.34, 0.30],
  piano: [0.78, 0.40],
  cat_tree: [0.48, 0.46],
  armchair: [0.72, 0.66],
  fruit_basket: [0.30, 0.30],
  bathtub: [0.98, 0.80],
  toilet: [0.50, 0.62],
  coffee_machine: [0.36, 0.30],
};

afterEach(() => {
  clearAssetCache();
});

function countVisualMeshes(group) {
  let count = 0;
  const visit = (node) => {
    if (node.userData?.floorShadow || node.userData?.preserveOnGlbSwap) return;
    if (node.isMesh) {
      if (node.material && !Array.isArray(node.material) && node.material.visible === false) return;
      count++;
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(group);
  return count;
}

async function waitUntil(pred, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!pred() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function createAst05Context(assetLoader) {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const kit = {
    matWoodLight: new THREE.MeshStandardMaterial({ color: "#c99a69", roughness: 0.8 }),
    matWoodMid: new THREE.MeshStandardMaterial({ color: "#a5774b", roughness: 0.82 }),
    matMetalDark: new THREE.MeshStandardMaterial({ color: "#3d4550", roughness: 0.52, metalness: 0.35 }),
    matStainless: new THREE.MeshStandardMaterial({ color: "#c3c9ce", roughness: 0.32, metalness: 0.62 }),
    matSnow: new THREE.MeshStandardMaterial({ color: "#f5f7fa", roughness: 0.9 }),
    texBlob: new THREE.Texture(),
    texContact: new THREE.Texture(),
  };
  ctx.kit = kit;
  ctx.pool = pool;
  ctx.quality = "high";
  ctx.season = "spring";
  ctx.weather = { sky: "clear" };
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = pool.sharedMaterials;
  for (const mat of [kit.matWoodLight, kit.matWoodMid, kit.matMetalDark, kit.matStainless, kit.matSnow]) {
    ctx.sharedMaterials.add(mat);
  }
  ctx.practicalRequests = [];
  ctx.breezeFX = [];
  ctx.gardenBushes = [];
  ctx.flowerMeshes = [];
  ctx.houseRoot = new THREE.Group();
  ctx.snowGroup = new THREE.Group();
  ctx._glbModelOverrides = new Map();
  ctx._mountedGlbRecords = new Set();
  ctx.assets = assetLoader;
  ctx.renderer = { shadowMap: { needsUpdate: false } };
  return { ctx, pool, kit };
}

test("AST-05 has all 12 valid GLB files within size, grounding, mesh, triangle, and role contracts", async () => {
  assert.equal(AST05_GLB_SPECS.length, 12);
  let totalBytes = 0;

  for (const spec of AST05_GLB_SPECS) {
    const filePath = join(ASSETS_DIR, spec.path);
    const info = await stat(filePath);
    assert.ok(info.size > 0, `expected non-empty GLB for ${spec.kind}`);
    totalBytes += info.size;

    const raw = await readFile(filePath);
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const parsed = await parseGLB(ab);
    const report = inspectGlbModel(parsed.scene, {
      category: spec.category,
      groundTolerance: 0.002,
    });

    assert.equal(report.valid, true, `${spec.kind} failed contract: ${report.issues.join(", ")}`);
    assert.equal(report.grounded, true, `${spec.kind} must be grounded at y=0`);
    assert.ok(report.meshCount >= 1 && report.meshCount <= MAX_MODEL_MESHES, `${spec.kind} meshes=${report.meshCount}`);
    assert.ok(report.triangleCount <= MODEL_BUDGETS[spec.category], `${spec.kind} tris=${report.triangleCount}`);

    // Verify COLOR_0 attributes are valid normalized linear RGB values in [0, 1]
    parsed.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      const col = obj.geometry?.attributes?.color;
      if (!col) return;
      for (let i = 0; i < Math.min(col.count, 50); i++) {
        for (const ch of [col.getX(i), col.getY(i), col.getZ(i)]) {
          assert.ok(Number.isFinite(ch) && ch >= -1e-4 && ch <= 1.0001, `${spec.kind} bad COLOR_0 ${ch}`);
        }
      }
    });

    const expectRoles = EXPECTED_ROLES[spec.kind];
    if (expectRoles.primary) {
      assert.ok(report.roles.primary.length >= expectRoles.primary, `${spec.kind} missing primary role`);
    }
    for (const key of expectRoles.movable ?? []) {
      assert.ok(report.roles.movable[key], `${spec.kind} missing movable.${key}`);
    }
    for (const key of expectRoles.emissive ?? []) {
      assert.ok(report.roles.emissive[key], `${spec.kind} missing emissive.${key}`);
    }
    for (const key of expectRoles.foliage ?? []) {
      assert.ok(report.roles.foliage[key], `${spec.kind} missing foliage.${key}`);
    }

    if (spec.registry === "prop") {
      assert.equal(PROP_GLB_MODELS.get(spec.kind)?.path, spec.path);
    } else {
      assert.equal(FURNITURE_GLB_MODELS.get(spec.kind)?.path, spec.path);
    }
  }

  assert.ok(
    totalBytes <= AST05_SIZE_BUDGET_BYTES,
    `AST-05 GLB total ${(totalBytes / 1024).toFixed(1)} KB exceeded 450 KB budget`,
  );
});

test("AST-05 mounts furniture GLBs with reduced meshes, preserved hooks, and finish isolation", async () => {
  const modelLoader = {
    async loadBuffer(url) {
      const name = url.split("/").pop();
      const raw = await readFile(join(ASSETS_DIR, "models", name));
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    },
  };
  const assetLoader = createAssetLoader({
    baseUrl: "http://localhost/homelife_frontend/latest/asset-loader.js",
    modelLoader,
  });
  const { ctx, pool, kit } = createAst05Context(assetLoader);

  const built = new Map();
  const procMeshCounts = new Map();

  for (const spec of AST05_GLB_SPECS.filter((s) => s.registry === "furniture")) {
    const [w, d] = FOOTPRINTS[spec.kind];
    const g = ctx._buildFurnitureItem(ctx.houseRoot, spec.kind, 0, 0, w, d, true, false);
    const target = g.getObjectByName("tabletop") ?? g;
    procMeshCounts.set(spec.kind, countVisualMeshes(target));
    built.set(spec.kind, g);
  }
  await waitUntil(() => [...built.values()].every((g) => g.userData.glbVisual));

  for (const spec of AST05_GLB_SPECS.filter((s) => s.registry === "furniture")) {
    const g = built.get(spec.kind);
    assert.ok(g.userData.glbVisual, `${spec.kind} should have glbVisual mounted`);
    assert.equal(g.userData.glbFallback, false);
    const target = g.getObjectByName("tabletop") ?? g;
    const glbMeshes = countVisualMeshes(target);
    assert.ok(glbMeshes <= MAX_MODEL_MESHES, `${spec.kind} GLB meshes=${glbMeshes}`);
    assert.ok(glbMeshes <= procMeshCounts.get(spec.kind), `${spec.kind} expected ${glbMeshes} <= ${procMeshCounts.get(spec.kind)}`);
  }

  // Finish isolation on armchair primary_shell
  const chair = built.get("armchair");
  const primaryShell = chair.userData.glbRoles.primary[0];
  const origMat = primaryShell.material;
  const replaced = applyFurnitureFinish(chair, { color: "sage", material: "matte" }, ctx.sharedMaterials);
  assert.ok(replaced);
  assert.notEqual(replaced, origMat);
  assert.equal(primaryShell.material.color.getHexString(), "8ca481");
  assert.equal(primaryShell.material.roughness, 0.95);

  // Toilet lid & water state hooks
  const toilet = built.get("toilet");
  assert.ok(toilet.userData.residentAnchor);
  assert.ok(toilet.userData.residentSeats?.length === 2);
  const lid = toilet.userData.glbRoles.movable.lid;
  const water = toilet.userData.glbRoles.movable.water;
  const closedLidRx = lid.rotation.x;
  const restWaterY = water.position.y;
  toilet.userData.setToiletState("use");
  assert.ok(lid.rotation.x < closedLidRx - 1.0, "toilet lid should open when in use");
  toilet.userData.setToiletState("flush");
  assert.ok(water.position.y > restWaterY + 0.03, "toilet water should rise on flush");
  toilet.userData.setToiletState(null);
  assert.ok(Math.abs(lid.rotation.x - closedLidRx) < 1e-4);

  // Coffee machine emissive pilot lamp & tabletop stand preservation
  const coffee = built.get("coffee_machine");
  const coffeeTabletop = coffee.getObjectByName("tabletop");
  assert.ok(coffeeTabletop && coffeeTabletop.position.y > 0, "coffee_machine must mount inside tabletop wrapper");
  assert.ok(coffee.userData.glbVisual.parent === coffeeTabletop, "coffee_machine GLB must attach to tabletop");
  const lamp = coffee.userData.glbRoles.emissive.lamp;
  coffee.userData.setBrewing(true);
  assert.ok(lamp.material.emissiveIntensity > 1.0);
  coffee.userData.setBrewing(false);
  assert.equal(lamp.material.emissiveIntensity, 0);

  // Fruit basket tabletop stand preservation
  const fruitBasket = built.get("fruit_basket");
  const basketTabletop = fruitBasket.getObjectByName("tabletop");
  assert.ok(basketTabletop && basketTabletop.position.y > 0, "fruit_basket must mount inside tabletop wrapper");
  assert.ok(fruitBasket.userData.glbVisual.parent === basketTabletop, "fruit_basket GLB must attach to tabletop");

  // Guitar instrument toggle + preserved music note
  const guitar = built.get("guitar");
  assert.equal(guitar.userData.hobby.instrument, guitar.userData.glbRoles.movable.instrument);
  animateHobby(guitar.userData.hobby, "guitar", 1.0, true);
  assert.equal(guitar.userData.hobby.instrument.visible, false);
  assert.equal(guitar.userData.hobby.note.visible, true);

  // Planter box plant scaling
  const planter = built.get("planter_box");
  assert.equal(planter.userData.hobby.plants, planter.userData.glbRoles.movable.plants);
  animateHobby(planter.userData.hobby, "sow", 0.0, true);
  assert.equal(planter.userData.hobby.plants.scale.y, 0.15);
  animateHobby(planter.userData.hobby, "water", 0.0, true);
  assert.equal(planter.userData.hobby.plants.scale.y, 0.55);

  // Cat tree preserves exact perch seats
  const catTree = built.get("cat_tree");
  assert.equal(catTree.userData.residentSeats.length, 2);
  assert.ok(Math.abs(catTree.userData.residentSeats[0].y - 0.444) < 1e-4);
  assert.ok(Math.abs(catTree.userData.residentSeats[1].y - 0.864) < 1e-4);

  // Cleanup
  for (const g of built.values()) {
    disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  }
  assetLoader.dispose();
  pool.dispose();
  for (const mat of [kit.matWoodLight, kit.matWoodMid, kit.matMetalDark, kit.matStainless, kit.matSnow]) {
    mat.dispose();
  }
  kit.texBlob.dispose();
  kit.texContact.dispose();
});

test("AST-05 garden tree and bush GLBs tint seasonally and preserve flowers without mutating templates", async () => {
  const modelLoader = {
    async loadBuffer(url) {
      const name = url.split("/").pop();
      const raw = await readFile(join(ASSETS_DIR, "models", name));
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    },
  };
  const assetLoader = createAssetLoader({
    baseUrl: "http://localhost/homelife_frontend/latest/asset-loader.js",
    modelLoader,
  });
  const { ctx, pool, kit } = createAst05Context(assetLoader);

  const treeA = ctx._addGardenTree(ctx.houseRoot, -2, 1, 1.2);
  const bushA = ctx._addGardenBush(ctx.houseRoot, -1, 2, 1.1, true);
  const procFlowerCount = ctx.flowerMeshes.length;
  assert.ok(procFlowerCount > 0);
  await waitUntil(() => treeA.userData.glbVisual && bushA.userData.glbVisual);

  assert.ok(treeA.userData.glbVisual && bushA.userData.glbVisual);
  assert.equal(ctx.gardenBushes.length, 2, "gardenBushes should hold 1 foliage entry per GLB tree/bush");
  assert.equal(ctx.flowerMeshes.length, procFlowerCount, "bush flowers must be preserved");
  assert.ok(ctx.flowerMeshes.every((fl) => fl.parent === bushA));

  const treeFoliage = treeA.userData.glbRoles.foliage.canopy;
  const bushFoliage = bushA.userData.glbRoles.foliage.bush;
  assert.ok(!ctx.sharedMaterials.has(treeFoliage.material), "foliage material must be cloned per instance");
  assert.ok(!ctx.sharedMaterials.has(bushFoliage.material), "foliage material must be cloned per instance");

  ctx.setSeason("spring");
  const springTreeHex = treeFoliage.material.color.getHexString();
  ctx.setSeason("autumn");
  assert.notEqual(treeFoliage.material.color.getHexString(), springTreeHex);
  assert.ok(ctx.flowerMeshes.every((fl) => !fl.visible));
  ctx.setSeason("winter");
  assert.ok(ctx.flowerMeshes.every((fl) => !fl.visible));
  ctx.setSeason("spring");
  assert.equal(treeFoliage.material.color.getHexString(), springTreeHex);
  assert.ok(ctx.flowerMeshes.every((fl) => fl.visible));

  disposeObjectTree(treeA, ctx.sharedMaterials, ctx.sharedGeometries);
  disposeObjectTree(bushA, ctx.sharedMaterials, ctx.sharedGeometries);
  assetLoader.dispose();
  pool.dispose();
  for (const mat of [kit.matWoodLight, kit.matWoodMid, kit.matMetalDark, kit.matStainless, kit.matSnow]) {
    mat.dispose();
  }
  kit.texBlob.dispose();
  kit.texContact.dispose();
});

test("AST-05 warm-cache GLB mounts once and coffee_machine ghost preserves green preview material", async () => {
  const modelLoader = {
    async loadBuffer(url) {
      const name = url.split("/").pop();
      const raw = await readFile(join(ASSETS_DIR, "models", name));
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    },
  };
  const assetLoader = createAssetLoader({
    baseUrl: "http://localhost/homelife_frontend/latest/asset-loader.js",
    modelLoader,
  });
  const { ctx, pool, kit } = createAst05Context(assetLoader);

  // Warm the cache with one armchair
  const firstChair = ctx._buildFurnitureItem(ctx.houseRoot, "armchair", 0, 0, 0.72, 0.66, true, false);
  await waitUntil(() => firstChair.userData.glbVisual);
  assert.ok(firstChair.userData.glbVisual);

  // Warm-cache attach must invoke onMount strictly once
  const secondChair = new THREE.Group();
  ctx.houseRoot.add(secondChair);
  let mountCount = 0;
  ctx._attachGlbModel(
    secondChair,
    { path: "models/armchair.glb", fitMode: "stretch", onMount: () => { mountCount++; } },
    { targetW: 0.72, targetD: 0.66, ghost: false },
  );
  assert.equal(mountCount, 1, "warm-cache GLB must mount only once");

  // Coffee machine ghost preview must keep translucent green ghost material on emissive_lamp
  const ghostCoffee = ctx._buildFurnitureItem(ctx.houseRoot, "coffee_machine", 0, 0, 0.36, 0.30, true, true);
  await waitUntil(() => ghostCoffee.userData.glbVisual);
  const lamp = ghostCoffee.userData.glbRoles?.emissive?.lamp;
  assert.ok(lamp, "ghost coffee_machine should expose emissive.lamp");
  assert.equal(lamp.material.color.getHexString(), "b6eb7a");
  assert.equal(lamp.material.transparent, true);
  assert.equal(lamp.material.emissiveIntensity, 0.35);

  disposeObjectTree(firstChair, ctx.sharedMaterials, ctx.sharedGeometries);
  disposeObjectTree(secondChair, ctx.sharedMaterials, ctx.sharedGeometries);
  disposeObjectTree(ghostCoffee, ctx.sharedMaterials, ctx.sharedGeometries);
  assetLoader.dispose();
  pool.dispose();
  for (const mat of [kit.matWoodLight, kit.matWoodMid, kit.matMetalDark, kit.matStainless, kit.matSnow]) {
    mat.dispose();
  }
  kit.texBlob.dispose();
  kit.texContact.dispose();
});

test("toilet.glb keeps non-stretched proportions on square stall footprints and has zero degenerate triangles", async () => {
  const raw = await readFile(join(ASSETS_DIR, "models/toilet.glb"));
  const parsed = await parseGLB(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  let degenerate = 0;
  parsed.scene.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    const idx = obj.geometry.index;
    const count = idx ? idx.count : pos.count;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    for (let i = 0; i < count; i += 3) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;
      a.fromBufferAttribute(pos, i0);
      b.fromBufferAttribute(pos, i1);
      c.fromBufferAttribute(pos, i2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      if (ab.cross(ac).length() * 0.5 <= 1e-9) degenerate++;
    }
  });
  assert.equal(degenerate, 0, "toilet.glb must have 0 degenerate triangles");

  const modelLoader = {
    async loadBuffer(url) {
      const name = url.split("/").pop();
      const buf = await readFile(join(ASSETS_DIR, "models", name));
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
  };
  const assetLoader = createAssetLoader({
    baseUrl: "http://localhost/homelife_frontend/latest/asset-loader.js",
    modelLoader,
  });
  const { ctx, pool, kit } = createAst05Context(assetLoader);
  const toilet = ctx._buildFurnitureItem(ctx.houseRoot, "toilet", 0, 0, 0.72, 0.72, true, false);
  await waitUntil(() => toilet.userData.glbVisual);
  const visual = toilet.userData.glbVisual;
  assert.ok(visual, "toilet should mount GLB visual");
  visual.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(visual).getSize(new THREE.Vector3());
  assert.ok(size.x < 0.48, `toilet should not stretch across 0.72 stall width, got ${size.x}`);
  assert.ok(size.z > size.x, `toilet depth (${size.z}) should exceed width (${size.x})`);
  assert.ok(size.y < 0.70, `toilet height (${size.y}) should stay below 0.70m`);

  disposeObjectTree(toilet, ctx.sharedMaterials, ctx.sharedGeometries);
  assetLoader.dispose();
  pool.dispose();
  for (const mat of [kit.matWoodLight, kit.matWoodMid, kit.matMetalDark, kit.matStainless, kit.matSnow]) {
    mat.dispose();
  }
  kit.texBlob.dispose();
  kit.texContact.dispose();
});
