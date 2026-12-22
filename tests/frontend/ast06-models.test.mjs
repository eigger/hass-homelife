import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { parseGLB } from "../../custom_components/homelife/frontend/vendor/glb-loader.js";
import { clearAssetCache, createAssetLoader } from "../../custom_components/homelife/frontend/asset-loader.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { applyFurnitureFinish } from "../../custom_components/homelife/frontend/interior-finishes.js";
import { buildCup } from "../../custom_components/homelife/frontend/scene/cup.js";
import { updateBallEffects } from "../../custom_components/homelife/frontend/scene/pet-ball.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import {
  AST06_GLB_SPECS,
  FURNITURE_GLB_MODELS,
  PROP_GLB_MODELS,
  inspectGlbModel,
  MAX_MODEL_MESHES,
  MODEL_BUDGETS,
} from "../../custom_components/homelife/frontend/scene/model-contract.js";

const ASSETS_DIR = resolve("custom_components/homelife/frontend/assets");
const AST06_SIZE_BUDGET_BYTES = 260 * 1024;
const TOTAL_ASSET_BUDGET_BYTES = 1536 * 1024;

const EXPECTED_ROLES = {
  pet_bowl: { primary: 1, movable: ["food"] },
  pet_bed: { primary: 1 },
  scratching_post: { primary: 1 },
  turntable: { primary: 1, movable: ["disc"] },
  board_game: { primary: 1 },
  washbasin: { primary: 1 },
  toaster: { primary: 1, movable: ["toast"] },
  floor_lamp: { primary: 1, emissive: ["shade"] },
  fan: { primary: 1, movable: ["blades"] },
  mailbox: { primary: 1, movable: ["flag"] },
  umbrella_stand: { primary: 1 },
  pet_ball: { movable: ["ball"] },
  mug_cup: { primary: 1, movable: ["lid"] },
};

const FOOTPRINTS = {
  pet_bowl: [0.30, 0.30],
  pet_bed: [0.48, 0.48],
  scratching_post: [0.34, 0.34],
  turntable: [0.34, 0.30],
  board_game: [0.90, 0.62],
  washbasin: [0.56, 0.44],
  toaster: [0.28, 0.22],
  floor_lamp: [0.34, 0.34],
  fan: [0.34, 0.34],
  mailbox: [0.28, 0.32],
  umbrella_stand: [0.28, 0.28],
  pet_ball: [0.16, 0.16],
};

afterEach(() => {
  clearAssetCache();
});

function countVisualMeshes(group, breezeGroup = null) {
  let count = 0;
  const visit = (node) => {
    if (node === breezeGroup || node.userData?.floorShadow || node.userData?.preserveOnGlbSwap) return;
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

async function folderBytes(dir) {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) total += await folderBytes(full);
    else if (!entry.name.endsWith(".md")) total += (await stat(full)).size;
  }
  return total;
}

function createAst06Context(assetLoader) {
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
  ctx.houseRoot = new THREE.Group();
  ctx.furnitureGroups = new Map();
  ctx.residentGroups = new Map();
  ctx._glbModelOverrides = new Map();
  ctx._mountedGlbRecords = new Set();
  ctx.assets = assetLoader;
  ctx.renderer = { shadowMap: { needsUpdate: false } };
  return { ctx, pool, kit };
}

function makeModelLoader() {
  return {
    async loadBuffer(url) {
      const name = url.split("/").pop();
      const raw = await readFile(join(ASSETS_DIR, "models", name));
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    },
  };
}

test("AST-06 has all 13 valid GLB files within contract, triangle, and 1.5 MB total budgets", async () => {
  assert.equal(AST06_GLB_SPECS.length, 13);
  let ast06Bytes = 0;

  for (const spec of AST06_GLB_SPECS) {
    const filePath = join(ASSETS_DIR, spec.path);
    const info = await stat(filePath);
    assert.ok(info.size > 0, `expected non-empty GLB for ${spec.kind}`);
    ast06Bytes += info.size;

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

    if (spec.registry === "prop") {
      assert.equal(PROP_GLB_MODELS.get(spec.kind)?.path, spec.path);
    } else {
      assert.equal(FURNITURE_GLB_MODELS.get(spec.kind)?.path, spec.path);
    }
  }

  assert.ok(
    ast06Bytes <= AST06_SIZE_BUDGET_BYTES,
    `AST-06 GLB total ${(ast06Bytes / 1024).toFixed(1)} KB exceeded 260 KB budget`,
  );

  const totalBytes = await folderBytes(ASSETS_DIR);
  assert.ok(
    totalBytes <= TOTAL_ASSET_BUDGET_BYTES,
    `Total binary assets ${(totalBytes / 1024).toFixed(1)} KB exceeded 1.5 MB budget`,
  );
});

test("AST-06 mounts furniture GLBs with reduced meshes, preserved FX/anchors, and runtime hooks", async () => {
  const assetLoader = createAssetLoader({
    baseUrl: "http://localhost/homelife_frontend/latest/asset-loader.js",
    modelLoader: makeModelLoader(),
  });
  const { ctx, pool, kit } = createAst06Context(assetLoader);

  const built = new Map();
  const procMeshCounts = new Map();

  for (const spec of AST06_GLB_SPECS.filter((s) => s.registry === "furniture")) {
    const [w, d] = FOOTPRINTS[spec.kind];
    const g = ctx._buildFurnitureItem(ctx.houseRoot, spec.kind, 0, 0, w, d, true, false);
    const target = g.getObjectByName("tabletop") ?? g;
    procMeshCounts.set(spec.kind, countVisualMeshes(target, g.userData?.liveTarget?.breezeGroup ?? null));
    built.set(spec.kind, g);
    ctx.furnitureGroups.set(spec.kind, { group: g });
  }
  await waitUntil(() => [...built.values()].every((g) => g.userData.glbVisual));

  for (const spec of AST06_GLB_SPECS.filter((s) => s.registry === "furniture")) {
    const g = built.get(spec.kind);
    assert.ok(g.userData.glbVisual, `${spec.kind} should have glbVisual mounted`);
    assert.equal(g.userData.glbFallback, false);
    const target = g.getObjectByName("tabletop") ?? g;
    const glbMeshes = countVisualMeshes(target, g.userData?.liveTarget?.breezeGroup ?? null);
    assert.ok(glbMeshes <= MAX_MODEL_MESHES, `${spec.kind} GLB meshes=${glbMeshes}`);
    assert.ok(glbMeshes <= procMeshCounts.get(spec.kind), `${spec.kind} expected ${glbMeshes} <= ${procMeshCounts.get(spec.kind)}`);
  }

  // pet_bowl: setLevel scales and hides food mesh
  const bowl = built.get("pet_bowl");
  const food = bowl.userData.glbRoles.movable.food;
  assert.ok(bowl.userData.contacts?.bowl_rim);
  bowl.userData.setLevel(0.5);
  assert.equal(food.visible, true);
  assert.ok(food.scale.y < 0.6 && food.scale.y > 0.4);
  bowl.userData.setLevel(0);
  assert.equal(food.visible, false);
  bowl.userData.setLevel(1);
  assert.equal(food.visible, true);
  assert.equal(food.scale.y, 1);

  // turntable: tabletop mount + disc reference
  const tt = built.get("turntable");
  assert.ok(tt.getObjectByName("tabletop"));
  assert.equal(tt.userData.turntableDisc, tt.userData.glbRoles.movable.disc);

  // board_game: the GLB brings the table and the chairs, the code the board, the pawns and the box
  const bg = built.get("board_game");
  const { board } = bg.userData.contacts;
  for (const part of [...board.halves, ...board.pawns, board.box]) assert.equal(part.parent, bg);
  assert.ok(board.halves.every((half) => half.visible) && !board.box.visible);
  assert.equal(bg.userData.pawns?.length, 2);
  assert.ok(bg.userData.pawns.every((p) => p.parent === bg));
  assert.equal(bg.userData.residentSeats?.length, 2);

  // washbasin: setRunning toggles preserved water group
  const basin = built.get("washbasin");
  assert.equal(typeof basin.userData.setRunning, "function");
  basin.userData.setRunning(true);
  basin.userData.setRunning(false);
  const waterGroup = basin.children.find((c) => c.userData?.preserveOnGlbSwap && c.isGroup);
  assert.ok(waterGroup, "washbasin must preserve water FX group");

  // toaster: tabletop mount + toast visibility & restY
  const toaster = built.get("toaster");
  assert.ok(toaster.getObjectByName("tabletop"));
  assert.equal(toaster.userData.toast, toaster.userData.glbRoles.movable.toast);
  assert.equal(toaster.userData.toast.visible, false);
  assert.ok(toaster.userData.toast.userData.restY > 0.05);

  // floor_lamp: outerShadeMat rewired + practical bulb preserved + finish isolation
  const lamp = built.get("floor_lamp");
  const shade = lamp.userData.glbRoles.emissive.shade;
  assert.equal(lamp.userData.liveTarget.outerShadeMat, shade.material);
  assert.equal(shade.material.side, THREE.DoubleSide);
  assert.ok(lamp.children.some((c) => c.userData?.preserveOnGlbSwap && c.isMesh), "practical bulb must be preserved");
  const pole = lamp.userData.glbRoles.primary[0];
  const origPoleMat = pole.material;
  const replaced = applyFurnitureFinish(lamp, { color: "sage", material: "matte" }, ctx.sharedMaterials);
  assert.ok(replaced && replaced !== origPoleMat);
  assert.equal(pole.material.color.getHexString(), "8ca481");

  // fan: breezeGroup preserved
  const fan = built.get("fan");
  assert.ok(fan.userData.liveTarget?.breezeGroup);
  assert.equal(fan.userData.liveTarget.breezeGroup.parent, fan);

  // mailbox: setFlag rotates move_flag
  const mailbox = built.get("mailbox");
  const flag = mailbox.userData.glbRoles.movable.flag;
  mailbox.userData.liveTarget.setFlag(true);
  assert.equal(flag.rotation.x, 0);
  mailbox.userData.liveTarget.setFlag(false);
  assert.ok(Math.abs(flag.rotation.x - Math.PI / 2) < 1e-4);

  // pet_ball: ballMesh points directly to movable.ball & updateBallEffects works
  const petBall = built.get("pet_ball");
  assert.equal(petBall.userData.ballMesh, petBall.userData.glbRoles.movable.ball);
  assert.equal(petBall.userData.residentSeats?.length, 2);
  updateBallEffects(ctx, 0.5, true);
  assert.ok(Math.abs(petBall.userData.ballMesh.position.y - 0.055) < 1e-4);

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

test("AST-06 mug_cup.glb mounts in buildCup with lid/liquid isolation and clean disposal", async () => {
  const assetLoader = createAssetLoader({
    baseUrl: "http://localhost/homelife_frontend/latest/asset-loader.js",
    modelLoader: makeModelLoader(),
  });
  const { ctx, pool, kit } = createAst06Context(assetLoader);

  const liddedCup = buildCup({ lid: true, ctx });
  const openCup = buildCup({ lid: false, liquid: "#7ac7f2", ctx });
  ctx.houseRoot.add(liddedCup, openCup);
  await waitUntil(() => liddedCup.userData.glbVisual && openCup.userData.glbVisual);

  assert.ok(liddedCup.userData.glbVisual, "lidded cup should mount mug_cup.glb");
  assert.ok(openCup.userData.glbVisual, "open cup should mount mug_cup.glb");

  const lidA = liddedCup.userData.glbRoles.movable.lid;
  const lidB = openCup.userData.glbRoles.movable.lid;
  assert.notEqual(lidA.material, lidB.material, "open cup liquid material must be cloned per instance");
  assert.equal(lidB.material.color.getHexString(), "7ac7f2");
  assert.ok(lidB.position.y < lidA.position.y, "open cup liquid sits slightly lower than travel lid");

  // Cached synchronous mount (second cup built after cache is warm)
  const cachedCup = buildCup({ lid: false, liquid: "#4a2c17", ctx });
  assert.ok(cachedCup.userData.glbVisual, "warm-cache cup should mount synchronously");
  assert.equal(cachedCup.userData.glbRoles.movable.lid.material.color.getHexString(), "4a2c17");

  disposeObjectTree(liddedCup, ctx.sharedMaterials, ctx.sharedGeometries);
  disposeObjectTree(openCup, ctx.sharedMaterials, ctx.sharedGeometries);
  disposeObjectTree(cachedCup, ctx.sharedMaterials, ctx.sharedGeometries);
  assetLoader.dispose();
  pool.dispose();
  for (const mat of [kit.matWoodLight, kit.matWoodMid, kit.matMetalDark, kit.matStainless, kit.matSnow]) {
    mat.dispose();
  }
  kit.texBlob.dispose();
  kit.texContact.dispose();
});

test("washbasin.glb is grounded, well-proportioned, and has zero degenerate triangles", async () => {
  const raw = await readFile(join(ASSETS_DIR, "models/washbasin.glb"));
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
  assert.equal(degenerate, 0, "washbasin.glb must have 0 degenerate triangles");

  parsed.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(parsed.scene);
  assert.ok(Math.abs(box.min.y) < 1e-4, `washbasin.glb must be grounded at y=0, got ${box.min.y}`);
  assert.ok(box.max.y > 0.72 && box.max.y < 0.85, `washbasin.glb height (${box.max.y}) out of expected range`);
});
