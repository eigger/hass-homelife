import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { GLBLoader, GLTFLoader, parseGLB } from "../../custom_components/homelife/frontend/vendor/glb-loader.js";
import {
  clearAssetCache,
  createAssetLoader,
  resolveAssetUrl,
} from "../../custom_components/homelife/frontend/asset-loader.js";
import {
  extractModelRoles,
  inspectGlbModel,
  MAX_MODEL_MESHES,
  MODEL_BUDGETS,
  mountGlbToFurnitureGroup,
  registerFurnitureGlbModel,
  unregisterFurnitureGlbModel,
  getFurnitureGlbModel,
} from "../../custom_components/homelife/frontend/scene/model-contract.js";
import { applyFurnitureFinish } from "../../custom_components/homelife/frontend/interior-finishes.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { computeLoadingState } from "../../custom_components/homelife/frontend/loading-progress.js";

afterEach(() => {
  clearAssetCache();
  unregisterFurnitureGlbModel("_unit_test_chair");
});

function buildBoxGeometryData(w, h, d, yMin, linearColor = [0.2, 0.4, 0.6]) {
  const hw = w / 2;
  const hd = d / 2;
  const y0 = yMin;
  const y1 = yMin + h;

  const positions = new Float32Array([
    // +Z
    -hw, y0, hd, hw, y0, hd, hw, y1, hd, -hw, y1, hd,
    // -Z
    hw, y0, -hd, -hw, y0, -hd, -hw, y1, -hd, hw, y1, -hd,
    // +X
    hw, y0, hd, hw, y0, -hd, hw, y1, -hd, hw, y1, hd,
    // -X
    -hw, y0, -hd, -hw, y0, hd, -hw, y1, hd, -hw, y1, -hd,
    // +Y
    -hw, y1, hd, hw, y1, hd, hw, y1, -hd, -hw, y1, -hd,
    // -Y
    -hw, y0, -hd, hw, y0, -hd, hw, y0, hd, -hw, y0, hd,
  ]);

  const normals = new Float32Array([
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1,
    1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
    -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0,
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0,
  ]);

  const uvs = new Float32Array(24 * 2);
  for (let f = 0; f < 6; f++) {
    const o = f * 8;
    uvs.set([0, 0, 1, 0, 1, 1, 0, 1], o);
  }

  const colors = new Float32Array(24 * 3);
  for (let i = 0; i < 24; i++) {
    colors.set(linearColor, i * 3);
  }

  const indices = new Uint16Array(36);
  for (let f = 0; f < 6; f++) {
    const v = f * 4;
    const o = f * 6;
    indices.set([v, v + 1, v + 2, v, v + 2, v + 3], o);
  }

  return { positions, normals, uvs, colors, indices };
}

function packGlb(gltf, binChunks) {
  let totalBin = 0;
  for (const chunk of binChunks) totalBin += chunk.byteLength;
  const binPad = (4 - (totalBin % 4)) % 4;
  const binLength = totalBin + binPad;

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jsonLength = jsonBytes.byteLength + jsonPad;

  const totalLength = 12 + 8 + jsonLength + 8 + binLength;
  const buffer = new ArrayBuffer(totalLength);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);

  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);

  let offset = 12;
  view.setUint32(offset, jsonLength, true);
  view.setUint32(offset + 4, 0x4e4f534a, true); // "JSON"
  offset += 8;
  out.set(jsonBytes, offset);
  for (let i = 0; i < jsonPad; i++) out[offset + jsonBytes.byteLength + i] = 0x20;
  offset += jsonLength;

  view.setUint32(offset, binLength, true);
  view.setUint32(offset + 4, 0x004e4942, true); // "BIN\0"
  offset += 8;
  for (const chunk of binChunks) {
    out.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), offset);
    offset += chunk.byteLength;
  }

  return buffer;
}

function buildContractTestGlb({ yMin = 0, includeEmissive = true } = {}) {
  const binChunks = [];
  const bufferViews = [];
  const accessors = [];
  let binOffset = 0;

  const pushAccessor = (typed, type, componentType, target) => {
    const pad = (4 - (binOffset % 4)) % 4;
    if (pad) {
      binChunks.push(new Uint8Array(pad));
      binOffset += pad;
    }
    const byteLength = typed.byteLength;
    const bvIndex = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: binOffset, byteLength, target });
    binChunks.push(new Uint8Array(typed.buffer, typed.byteOffset, byteLength));
    binOffset += byteLength;

    const count = type === "SCALAR" ? typed.length : type === "VEC2" ? typed.length / 2 : typed.length / 3;
    const accIndex = accessors.length;
    const acc = { bufferView: bvIndex, componentType, count, type };
    if (type === "VEC3" && componentType === 5126) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < typed.length; i += 3) {
        minX = Math.min(minX, typed[i]);
        minY = Math.min(minY, typed[i + 1]);
        minZ = Math.min(minZ, typed[i + 2]);
        maxX = Math.max(maxX, typed[i]);
        maxY = Math.max(maxY, typed[i + 1]);
        maxZ = Math.max(maxZ, typed[i + 2]);
      }
      acc.min = [minX, minY, minZ];
      acc.max = [maxX, maxY, maxZ];
    }
    accessors.push(acc);
    return accIndex;
  };

  const addMeshPart = (geo, materialIndex, name) => {
    const posIdx = pushAccessor(geo.positions, "VEC3", 5126, 34962);
    const normIdx = pushAccessor(geo.normals, "VEC3", 5126, 34962);
    const uvIdx = pushAccessor(geo.uvs, "VEC2", 5126, 34962);
    const colIdx = pushAccessor(geo.colors, "VEC3", 5126, 34962);
    const idxIdx = pushAccessor(geo.indices, "SCALAR", 5123, 34963);
    return {
      name,
      primitives: [{
        attributes: {
          POSITION: posIdx,
          NORMAL: normIdx,
          TEXCOORD_0: uvIdx,
          COLOR_0: colIdx,
        },
        indices: idxIdx,
        material: materialIndex,
      }],
    };
  };

  const bodyGeo = buildBoxGeometryData(0.6, 0.45, 0.55, yMin, [0.25, 0.5, 0.75]);
  const lidGeo = buildBoxGeometryData(0.56, 0.08, 0.5, 0, [0.6, 0.4, 0.2]);
  const meshes = [
    addMeshPart(bodyGeo, 0, "primary_body"),
    addMeshPart(lidGeo, 1, "move_lid"),
  ];
  const materials = [
    {
      name: "primary_mat",
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        metallicFactor: 0.05,
        roughnessFactor: 0.75,
      },
    },
    {
      name: "lid_mat",
      pbrMetallicRoughness: {
        baseColorFactor: [0.8, 0.6, 0.4, 1],
        metallicFactor: 0.1,
        roughnessFactor: 0.6,
      },
      doubleSided: true,
    },
  ];
  const nodes = [
    { name: "primary_body", mesh: 0, extras: { slot: "body" } },
    { name: "move_lid", mesh: 1, translation: [0, yMin + 0.45, 0] },
  ];

  if (includeEmissive) {
    const glowGeo = buildBoxGeometryData(0.14, 0.14, 0.14, 0, [1, 0.9, 0.7]);
    meshes.push(addMeshPart(glowGeo, 2, "emissive_shade"));
    materials.push({
      name: "glow_mat",
      pbrMetallicRoughness: {
        baseColorFactor: [1, 0.92, 0.72, 1],
        metallicFactor: 0,
        roughnessFactor: 0.4,
      },
      emissiveFactor: [1, 0.75, 0.35],
      extensions: {
        KHR_materials_emissive_strength: { emissiveStrength: 1.5 },
      },
    });
    nodes.push({ name: "emissive_shade", mesh: 2, translation: [0, yMin + 0.55, 0.1] });
  }

  const gltf = {
    asset: { version: "2.0", generator: "homelife-test" },
    scene: 0,
    scenes: [{ name: "root", nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }],
  };

  return packGlb(gltf, binChunks);
}

async function listJsFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await listJsFiles(full));
    else if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs")) files.push(full);
  }
  return files;
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

test("vendor/glb-loader reuses bundled Three.js with zero duplicate imports", async () => {
  assert.equal(GLTFLoader, GLBLoader);
  const glbLoaderSource = await readFile("custom_components/homelife/frontend/vendor/glb-loader.js", "utf8");
  assert.match(glbLoaderSource, /from "\.\/three\.module\.min\.js"/);
  assert.doesNotMatch(glbLoaderSource, /from ["']three["']/);

  const frontendDir = resolve("custom_components/homelife/frontend");
  const files = await listJsFiles(frontendDir);
  for (const file of files) {
    if (file.endsWith("three.module.min.js")) continue;
    const text = await readFile(file, "utf8");
    assert.doesNotMatch(text, /from\s+["']three["']/, `bare 'three' import found in ${file}`);
    assert.doesNotMatch(text, /three\.module\.js["']/, `duplicate three module import in ${file}`);
  }
});

test("parseGLB decodes hierarchy, transforms, linear COLOR_0, emissive strength, and roles", async () => {
  const glb = buildContractTestGlb({ yMin: 0, includeEmissive: true });
  const parsed = await parseGLB(glb);
  assert.equal(parsed.asset.version, "2.0");
  assert.ok(parsed.scene instanceof THREE.Group);

  const roles = extractModelRoles(parsed.scene);
  assert.equal(roles.primary.length, 1);
  assert.ok(roles.primary[0] instanceof THREE.Mesh);
  assert.ok(roles.primary[0].geometry instanceof THREE.BufferGeometry);
  assert.ok(roles.primary[0].material instanceof THREE.MeshStandardMaterial);
  assert.equal(roles.primary[0].material.vertexColors, true);
  assert.equal(roles.primary[0].userData.gltfExtras.slot, "body");

  // Linear COLOR_0 preserved verbatim without sRGB conversion
  const col = roles.primary[0].geometry.attributes.color;
  assert.ok(Math.abs(col.getX(0) - 0.25) < 1e-5);
  assert.ok(Math.abs(col.getY(0) - 0.5) < 1e-5);
  assert.ok(Math.abs(col.getZ(0) - 0.75) < 1e-5);

  assert.ok(roles.movable.lid);
  assert.equal(roles.movable.lid.position.y, 0.45);
  assert.equal(roles.movable.lid.material.side, THREE.DoubleSide);

  assert.ok(roles.emissive.shade);
  assert.equal(roles.emissive.shade.material.emissiveIntensity, 1.5);
  assert.ok(Math.abs(roles.emissive.shade.material.emissive.r - 1) < 1e-5);
});

test("parseGLB rejects invalid, wrong-version, truncated, and bad-JSON buffers", async () => {
  await assert.rejects(() => parseGLB(new ArrayBuffer(4)), /too small/);

  const badMagic = new ArrayBuffer(12);
  new DataView(badMagic).setUint32(0, 0x12345678, true);
  await assert.rejects(() => parseGLB(badMagic), /invalid GLB magic/);

  const badVersion = new ArrayBuffer(12);
  const vView = new DataView(badVersion);
  vView.setUint32(0, 0x46546c67, true);
  vView.setUint32(4, 1, true);
  vView.setUint32(8, 12, true);
  await assert.rejects(() => parseGLB(badVersion), /unsupported glTF version/);

  const truncated = new ArrayBuffer(16);
  const tView = new DataView(truncated);
  tView.setUint32(0, 0x46546c67, true);
  tView.setUint32(4, 2, true);
  tView.setUint32(8, 100, true);
  await assert.rejects(() => parseGLB(truncated), /exceeds buffer size/);

  const badJsonBuf = new ArrayBuffer(12 + 8 + 4);
  const jView = new DataView(badJsonBuf);
  jView.setUint32(0, 0x46546c67, true);
  jView.setUint32(4, 2, true);
  jView.setUint32(8, badJsonBuf.byteLength, true);
  jView.setUint32(12, 4, true);
  jView.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(badJsonBuf, 20).set(new TextEncoder().encode("{bad"));
  await assert.rejects(() => parseGLB(badJsonBuf), /invalid JSON/);
});

test("inspectGlbModel enforces grounding, mesh count, and polygon budgets", async () => {
  const validGlb = buildContractTestGlb({ yMin: 0, includeEmissive: true });
  const valid = inspectGlbModel((await parseGLB(validGlb)).scene, { category: "small" });
  assert.equal(valid.valid, true);
  assert.equal(valid.grounded, true);
  assert.equal(valid.meshCount, 3);
  assert.equal(valid.meshCount <= MAX_MODEL_MESHES, true);
  assert.equal(valid.triangleCount, 36);
  assert.equal(valid.triangleCount <= MODEL_BUDGETS.small, true);
  assert.deepEqual(valid.issues, []);

  const floatingGlb = buildContractTestGlb({ yMin: 0.25, includeEmissive: true });
  const floating = inspectGlbModel((await parseGLB(floatingGlb)).scene, { category: "small" });
  assert.equal(floating.valid, false);
  assert.equal(floating.grounded, false);
  assert.ok(floating.issues.some((i) => i.startsWith("not_grounded")));

  const overMeshRoot = (await parseGLB(validGlb)).scene;
  overMeshRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial()));
  const overMesh = inspectGlbModel(overMeshRoot, { category: "small" });
  assert.equal(overMesh.valid, false);
  assert.ok(overMesh.issues.some((i) => i.startsWith("mesh_budget_exceeded")));
});

test("loadModel deduplicates fetches, converges progress on success/failure, isolates renderers, and disposes", async () => {
  const glbBytes = buildContractTestGlb({ yMin: 0, includeEmissive: true });
  const requests = [];
  const pending = new Map();
  const mockModelLoader = {
    loadBuffer(url) {
      requests.push(url);
      return new Promise((resolve, reject) => {
        pending.set(url, { resolve, reject });
      });
    },
  };
  const baseUrl = "http://localhost/homelife_frontend/latest/asset-loader.js";
  const loaderA = createAssetLoader({ baseUrl, modelLoader: mockModelLoader });
  const loaderB = createAssetLoader({ baseUrl, modelLoader: mockModelLoader });

  let recA = null;
  let recB = null;
  let failedErr = null;
  assert.equal(loaderA.loadModel("models/chair.glb", { onLoad: (r) => { recA = r; } }), null);
  assert.equal(loaderB.loadModel("models/chair.glb", { onLoad: (r) => { recB = r; } }), null);
  assert.equal(loaderA.loadModel("models/missing.glb", { onError: (e) => { failedErr = e; } }), null);

  assert.equal(requests.length, 2, "chair.glb must be fetched only once across loaders");
  assert.deepEqual(loaderA.getProgress(), { loaded: 0, total: 2, pending: 2, failed: 0 });
  assert.equal(
    computeLoadingState({ hasRoom: true, firstFrameRendered: true, assetProgress: loaderA.getProgress() }).stage,
    "assets",
  );

  const chairUrl = resolveAssetUrl("models/chair.glb", baseUrl);
  const missingUrl = resolveAssetUrl("models/missing.glb", baseUrl);
  pending.get(chairUrl).resolve(glbBytes);
  pending.get(missingUrl).reject(new Error("404 Not Found"));
  await flushMicrotasks();

  assert.deepEqual(loaderA.getProgress(), { loaded: 2, total: 2, pending: 0, failed: 1 });
  assert.deepEqual(loaderB.getProgress(), { loaded: 1, total: 1, pending: 0, failed: 0 });
  assert.ok(recA && recB);
  assert.ok(failedErr);
  assert.notEqual(recA.scene, recB.scene, "each renderer owns its own parsed template scene");
  // Synchronous cache hit on same loader
  assert.equal(loaderA.loadModel("models/chair.glb"), recA);

  let disposedGeos = 0;
  const expectedGeos = recA.geometries.size;
  for (const geo of recA.geometries) {
    const orig = geo.dispose.bind(geo);
    geo.dispose = () => { disposedGeos++; orig(); };
  }
  loaderA.dispose();
  assert.equal(disposedGeos, expectedGeos);
  assert.equal(recA.geometries.size, 0);
  assert.equal(loaderB.getProgress().pending, 0);
  // Disposing loaderA must not break loaderB
  assert.equal(loaderB.loadModel("models/chair.glb"), recB);
  loaderB.dispose();
});

test("loadModel disposes parsed template if renderer disposes while in-flight", async () => {
  const glbBytes = buildContractTestGlb({ yMin: 0, includeEmissive: true });
  let resolveFetch;
  const mockModelLoader = {
    loadBuffer() {
      return new Promise((resolve) => { resolveFetch = resolve; });
    },
  };
  const loader = createAssetLoader({
    baseUrl: "http://localhost/homelife_frontend/latest/asset-loader.js",
    modelLoader: mockModelLoader,
  });
  let called = false;
  loader.loadModel("models/inflight.glb", { onLoad: () => { called = true; } });
  loader.dispose();
  resolveFetch(glbBytes);
  await flushMicrotasks();
  assert.equal(called, false);
});

test("mountGlbToFurnitureGroup preserves anchors/shadows/pick and applyFurnitureFinish prefers primary role", async () => {
  const glbBytes = buildContractTestGlb({ yMin: 0, includeEmissive: true });
  const loader = createAssetLoader({
    baseUrl: "http://localhost/homelife_frontend/latest/asset-loader.js",
    modelLoader: { loadBuffer: async () => glbBytes },
  });
  let record = null;
  loader.loadModel("models/chair.glb", { onLoad: (r) => { record = r; } });
  await flushMicrotasks();
  assert.ok(record);

  const rendererStub = {
    sharedGeometries: new Set(),
    sharedMaterials: new Set(),
    _mountedGlbRecords: new Set(),
    renderer: { shadowMap: { needsUpdate: false } },
    _tagPick(root, pick) {
      root.userData.pick = pick;
      root.traverse((o) => { if (o.isMesh) o.userData.pick = pick; });
      return root;
    },
  };

  const makeGroup = (finish) => {
    const g = new THREE.Group();
    const procedural = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: "#888888" }));
    g.add(procedural);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshBasicMaterial());
    shadow.userData.floorShadow = true;
    g.add(shadow);
    const indicator = new THREE.Mesh(new THREE.SphereGeometry(0.03), new THREE.MeshBasicMaterial());
    indicator.userData.preserveOnGlbSwap = true;
    g.add(indicator);
    const hitPad = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
    g.add(hitPad);
    g.userData.residentAnchor = { x: 0, y: 0.25, z: 0, yaw: 0 };
    g.userData.residentSeats = [{ x: 0, y: 0.25, z: 0 }];
    g.userData.contacts = { hand: { x: 0.1, y: 0.4, z: 0.1 } };
    g.userData.pick = { type: "furniture", id: "c1" };
    g.userData.furnitureFinish = finish;
    mountGlbToFurnitureGroup(rendererStub, g, record, { targetW: 0.6, targetD: 0.55 });
    return { g, shadow, indicator, hitPad };
  };

  const first = makeGroup({ color: "sage", material: "matte" });
  const second = makeGroup({ color: "default", material: "default" });

  assert.equal(first.g.userData.glbFallback, false);
  assert.ok(first.g.children.includes(first.shadow));
  assert.ok(first.g.children.includes(first.indicator));
  assert.ok(first.g.children.includes(first.hitPad));
  assert.deepEqual(first.g.userData.residentAnchor, { x: 0, y: 0.25, z: 0, yaw: 0 });
  assert.equal(first.g.userData.residentSeats.length, 1);
  assert.ok(first.g.userData.contacts.hand);

  const primaryFirst = first.g.userData.glbRoles.primary[0];
  const primarySecond = second.g.userData.glbRoles.primary[0];
  assert.notEqual(primaryFirst.material, primarySecond.material, "finish must clone primary material");
  assert.equal(primaryFirst.material.roughness, 0.95);
  assert.equal(primarySecond.material.roughness, 0.75);
  assert.equal(primaryFirst.userData.pick.id, "c1");

  // Emissive materials must be isolated per instance
  assert.notEqual(
    first.g.userData.glbRoles.emissive.shade.material,
    second.g.userData.glbRoles.emissive.shade.material,
  );

  // Registry helpers
  registerFurnitureGlbModel("_unit_test_chair", { path: "models/chair.glb", category: "small" });
  assert.equal(getFurnitureGlbModel("_unit_test_chair").path, "models/chair.glb");
  assert.equal(unregisterFurnitureGlbModel("_unit_test_chair"), true);
  assert.equal(getFurnitureGlbModel("_unit_test_chair"), null);

  // Direct applyFurnitureFinish prefers primary role even if another mesh appears first
  const directRoot = new THREE.Group();
  const other = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshStandardMaterial({ color: "#111111" }));
  const primary = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial({ color: "#ffffff" }));
  primary.userData.modelRole = "primary";
  directRoot.add(other, primary);
  applyFurnitureFinish(directRoot, { color: "clay", material: "satin" }, new Set());
  assert.equal(other.material.color.getHexString(), "111111");
  assert.equal(primary.material.color.getHexString(), "c47e67");
  assert.equal(primary.material.roughness, 0.4);

  disposeObjectTree(first.g, rendererStub.sharedMaterials, rendererStub.sharedGeometries);
  disposeObjectTree(second.g, rendererStub.sharedMaterials, rendererStub.sharedGeometries);
  disposeObjectTree(directRoot, new Set(), new Set());
  loader.dispose();
});
