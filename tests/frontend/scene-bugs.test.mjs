import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";

globalThis.HTMLElement ??= class {};
globalThis.window ??= {};
globalThis.customElements ??= { get() {}, define() {} };
globalThis.document ??= { hidden: false };

const { Diorama3DRenderer } = await import("../../custom_components/homelife/frontend/diorama-scene.js");
const { HomeLifeCard } = await import("../../custom_components/homelife/frontend/lovelace-card.js");
const { applyCharacterMotion } = await import("../../custom_components/homelife/frontend/character-motion.js");
const { edgesFor } = await import("../../custom_components/homelife/frontend/scene/room.js");
const { buildFurnitureModel } = await import("../../custom_components/homelife/frontend/scene/furniture-models.js");
const { createResourcePool } = await import("../../custom_components/homelife/frontend/scene/resource-pool.js");
const { disposeObjectTree, rgbToHex } = await import("../../custom_components/homelife/frontend/scene/shared.js");
const { SceneInteractionMethods } = await import("../../custom_components/homelife/frontend/scene/interaction.js");
const { ScenePropMethods } = await import("../../custom_components/homelife/frontend/scene/props.js");

test("door slot clicks select the visible cell at each projected center", () => {
  const ctx = Object.create(SceneInteractionMethods.prototype);
  Object.assign(ctx, {
    _tagPick: ScenePropMethods.prototype._tagPick,
    spacesById: new Map([["a", { id: "a", x: 0, y: 0, width: 4, height: 3 }], ["b", { id: "b", x: 0, y: 3, width: 4, height: 3 }]]),
    allDoorsList: [], allOpeningsList: [], openingSlotsGroup: new THREE.Group(),
    worldOrigin: { cx: 0, cz: 0 }, raycaster: new THREE.Raycaster(), pointer: new THREE.Vector2(),
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) },
    pickPropTargets: [], pickResidentTargets: [], pickDraftTargets: [], pickFixtureTargets: [],
    pickOpeningTargets: [], pickFurnitureTargets: [], interactiveFloors: [],
  });
  ctx.setOpeningDraft("door");
  ctx.openingSlotsGroup.updateMatrixWorld(true);
  ctx.camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 100);
  ctx.camera.position.set(3, 5, 8);
  ctx.camera.lookAt(2, 0.66, 3);
  ctx.camera.updateMatrixWorld(true);
  for (const slot of ctx.pickWallSlotTargets) {
    const point = slot.position.clone().project(ctx.camera);
    const picked = ctx.pickAt((point.x + 1) * 400, (1 - point.y) * 300);
    assert.equal(picked.offset, slot.userData.pick.offset);
  }
});

function makeRoomRenderer() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = new THREE.MeshStandardMaterial();
  const matPlaster = new THREE.MeshStandardMaterial();
  const matWallCap = new THREE.MeshStandardMaterial();
  const matWoodMid = new THREE.MeshStandardMaterial();
  const tex = new THREE.Texture();
  ctx.pool = pool;
  ctx.quality = "balanced";
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = new Set([pool.matInvisibleHit, mat, matPlaster, matWallCap, matWoodMid]);
  ctx.kit = {
    matBalconyFloor: mat,
    matBathFloor: mat,
    matCurb: mat,
    matGlass: mat,
    matHallFloor: mat,
    matKitchenFloor: mat,
    matLivingFloor: mat,
    matMetalDark: mat,
    matOakFloor: mat,
    matPlaster,
    matSlab: mat,
    matSnow: mat,
    matStainless: mat,
    matWallCap,
    matWoodLight: mat,
    matWoodMid,
    texBlob: tex,
    texCornerAO: null,
    texRoomGlow: null,
    texSunbeam: null,
  };
  ctx.houseRoot = new THREE.Group();
  ctx.residentRoot = new THREE.Group();
  ctx.residentVisuals = new Map();
  ctx.pickWallSlotTargets = [];
  ctx.pickDraftTargets = [];
  ctx.pickResidentTargets = [];
  ctx.interactiveFloors = [];
  ctx.pickFixtureTargets = [];
  ctx.pickPropTargets = [];
  ctx.pickOpeningTargets = [];
  ctx.pickFurnitureTargets = [];
  ctx.fixtureGroups = new Map();
  ctx.fixtureStates = new Map();
  ctx.furnitureGroups = new Map();
  ctx.furnitureLiveTargets = new Map();
  ctx.openingGroups = new Map();
  ctx.openingAnimTargets = new Map();
  ctx.doorGroups = new Map();
  ctx.bindingIndicators = new Map();
  ctx.residentGroups = new Map();
  ctx.cutawayWalls = [];
  ctx.spacesById = new Map();
  ctx.practicalRequests = [];
  ctx.exteriorSconces = [];
  ctx.flowerMeshes = [];
  ctx.gardenBushes = [];
  ctx.splashInstances = [];
  ctx.sunbeams = [];
  ctx.breezeFX = [];
  ctx.animatedTails = [];
  ctx.bookWorldPos = new Map();
  ctx.finishMaterials = [];
  ctx.worldOrigin = { cx: 0, cz: 0 };
  ctx.bounds = { width: 9.2, depth: 5.8, baseZ: -0.1 };
  ctx.renderer = { shadowMap: { enabled: false, needsUpdate: false } };
  ctx.canvas = { clientWidth: 800, clientHeight: 600 };
  ctx.camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 80);
  ctx.raycaster = new THREE.Raycaster();
  ctx.pointer = new THREE.Vector2();
  ctx._buildDioramaBase = () => ({ baseW: 9.2, baseD: 5.8, baseZ: -0.1 });
  ctx._fitShadowFrustum = () => {};
  ctx._positionClouds = () => {};
  ctx._positionFireflies = () => {};
  ctx.setResidents = () => {};
  ctx.setWeather = () => {};
  ctx._assignPracticalLightPool = () => {};
  ctx._updateDefaultFraming = () => {};
  ctx.setSelection = () => {};
  return ctx;
}

test("rgbToHex rejects NaN, undefined, and non-numeric channels and converts valid arrays", () => {
  assert.equal(rgbToHex([NaN, 120, 200]), "#ffbe6f");
  assert.equal(rgbToHex([10, undefined, 20], "#112233"), "#112233");
  assert.equal(rgbToHex(["10", 20, 30]), "#ffbe6f");
  assert.equal(rgbToHex([Infinity, 0, 0]), "#ffbe6f");
  assert.equal(rgbToHex([0, 128.4, 300]), "#0080ff");
});

test("disposeObjectTree skips Three.js Sprite singleton geometry while disposing sprite material and unique mesh resources", () => {
  const spriteMat = new THREE.SpriteMaterial({ color: "#ffffff" });
  const sprite = new THREE.Sprite(spriteMat);
  let spriteGeoDisposed = 0;
  let spriteMatDisposed = 0;
  sprite.geometry.addEventListener("dispose", () => { spriteGeoDisposed++; });
  spriteMat.addEventListener("dispose", () => { spriteMatDisposed++; });

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const boxMat = new THREE.MeshBasicMaterial({ color: "#00ff00" });
  let boxGeoDisposed = 0;
  let boxMatDisposed = 0;
  boxGeo.addEventListener("dispose", () => { boxGeoDisposed++; });
  boxMat.addEventListener("dispose", () => { boxMatDisposed++; });

  const root = new THREE.Group();
  root.add(sprite, new THREE.Mesh(boxGeo, boxMat));
  disposeObjectTree(root, new Set());

  assert.equal(spriteGeoDisposed, 0);
  assert.equal(spriteMatDisposed, 1);
  assert.equal(boxGeoDisposed, 1);
  assert.equal(boxMatDisposed, 1);
});

test("edgesFor occlusion check does not mark walls occluded by a non-overlapping distant room", () => {
  const roomA = { id: "a", x: 0, y: 0, width: 3, height: 3 };
  const roomB = { id: "b", x: 4, y: -2, width: 3, height: 3 };
  const edges = edgesFor([roomA, roomB]);
  const northA = edges.filter((e) => e.room.id === "a" && e.axis === "horizontal" && e.rear);
  const eastA = edges.filter((e) => e.room.id === "a" && e.axis === "vertical" && !e.rear);
  assert.equal(northA.length, 3);
  assert.ok(northA.every((e) => e.occluded === false));
  // roomB overlaps Y range [-2, 1) which overlaps cell y=0..1 of roomA's east wall, but not y=1..2 or y=2..3
  assert.equal(eastA.find((e) => e.along === 0).occluded, true);
  assert.equal(eastA.find((e) => e.along === 1).occluded, true); // within 0.5 margin of roomB bottom (y=1)
  assert.equal(eastA.find((e) => e.along === 2).occluded, false);
});

test("applyCharacterMotion preserves oval baseScaleY when awake and scales relative to baseScaleY when blinking or sleeping", () => {
  const ctx = makeRoomRenderer();
  const built = ctx._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, false, false, false, ctx.residentRoot);
  const rig = built.group.userData.rig;
  assert.ok(rig.eyes.length > 0);
  const base0 = rig.eyes[0].baseScaleY;
  assert.ok(base0 > 1.05);

  applyCharacterMotion(rig, { motion: false, sleeping: false });
  assert.equal(rig.eyes[0].mesh.scale.y, base0);

  applyCharacterMotion(rig, { motion: true, time: 0 });
  assert.ok(Math.abs(rig.eyes[0].mesh.scale.y - 0.12 * base0) < 1e-6);

  applyCharacterMotion(rig, { motion: false, sleeping: true });
  assert.ok(Math.abs(rig.eyes[0].mesh.scale.y - 0.12 * base0) < 1e-6);
});

test("pickAt skips invisible meshes and hidden ancestor subtrees to pick the visible target underneath", () => {
  const ctx = makeRoomRenderer();
  ctx.canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) };
  ctx.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
  ctx.camera.position.set(0, 5, 0);
  ctx.camera.lookAt(0, 0, 0);
  ctx.camera.updateMatrixWorld();

  // Hidden ceiling fixture floor guide at y = 0.016 (checked before residents)
  const fixtureGroup = new THREE.Group();
  const hiddenGuide = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
  hiddenGuide.rotation.x = -Math.PI / 2;
  hiddenGuide.position.y = 0.016;
  hiddenGuide.visible = false;
  fixtureGroup.add(hiddenGuide);
  ctx._tagPick(fixtureGroup, { type: "fixture", id: "light_1" });
  ctx.pickFixtureTargets = [fixtureGroup];

  // Hidden parent group above furniture
  const hiddenParent = new THREE.Group();
  hiddenParent.visible = false;
  const hiddenChild = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
  hiddenChild.rotation.x = -Math.PI / 2;
  hiddenChild.position.y = 0.5;
  hiddenParent.add(hiddenChild);
  ctx._tagPick(hiddenParent, { type: "opening", id: "op_hidden" });
  ctx.pickOpeningTargets = [hiddenParent];

  // Visible furniture underneath
  const chair = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), new THREE.MeshBasicMaterial());
  chair.position.set(0, 0, 0);
  ctx._tagPick(chair, { type: "furniture", id: "chair_1" });
  ctx.pickFurnitureTargets = [chair];

  fixtureGroup.updateMatrixWorld(true);
  hiddenParent.updateMatrixWorld(true);
  chair.updateMatrixWorld(true);

  const picked = ctx.pickAt(100, 100);
  assert.deepEqual(picked, { type: "furniture", id: "chair_1" });

  // Newly added binding orb tagged via _tagPick is pickable
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial());
  orb.position.set(0, 1.0, 0);
  chair.add(orb);
  ctx._tagPick(orb, chair.userData.pick);
  orb.updateMatrixWorld(true);
  assert.deepEqual(ctx.pickAt(100, 100), { type: "furniture", id: "chair_1" });
});

test("raindrop wrap resets vertex 0 before assigning vertex 1 so no full-height streaks occur", () => {
  const ctx = makeRoomRenderer();
  ctx.theta = 0;
  ctx.targetTheta = 0;
  ctx.phi = 0.86;
  ctx.targetPhi = 0.86;
  ctx.radius = 12;
  ctx.targetRadius = 12;
  ctx.lookTarget = new THREE.Vector3();
  ctx.targetLookTarget = new THREE.Vector3();
  ctx._lastCutawayKey = "";
  ctx._cutawayAnimating = false;
  ctx.updateWallCutaways = () => {};
  ctx.animatedTails = [];
  ctx.breezeFX = [];
  ctx.cloudGroup = { visible: false };
  ctx.snowGroupFX = { visible: false };
  ctx.fireflyGroup = { visible: false };
  ctx.scene = new THREE.Scene();
  ctx.renderer = { shadowMap: { enabled: false, needsUpdate: false }, render: () => {} };
  ctx.weather = { heavy: false };
  ctx.splashInstances = [];

  const rainPos = new Float32Array([0, -0.1, 0, -0.03, -0.28, 0]);
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
  ctx.rainSystem = { visible: true, geometry: rainGeo };

  ctx.render(1000, 0.1, true);
  const arr = rainGeo.attributes.position.array;
  assert.ok(Math.abs(arr[1] - 5.6) < 1e-5);
  assert.ok(Math.abs(arr[4] - (arr[1] - 0.18)) < 1e-5);
  assert.ok(Math.abs(arr[3] - (arr[0] - 0.03)) < 1e-5);
});

test("resetCamera resets targetTheta to 0 when focused and falls back to whole home when focused room is gone", () => {
  const ctx = makeRoomRenderer();
  ctx.defaultRadius = 12;
  ctx.targetLookTarget = new THREE.Vector3();
  ctx.interactiveFloors = [{ position: new THREE.Vector3(1, 0, 2), userData: { roomId: "home", space: { width: 3, height: 3 } } }];
  ctx.focusedRoomId = "home";
  ctx.targetTheta = 1.4;

  ctx.resetCamera();
  assert.equal(ctx.focusedRoomId, "home");
  assert.equal(ctx.targetTheta, 0);

  ctx.focusedRoomId = "deleted_room";
  ctx.targetTheta = 1.1;
  ctx.resetCamera();
  assert.equal(ctx.focusedRoomId, null);
  assert.equal(ctx.targetTheta, 0);
  assert.equal(ctx.targetRadius, 12);
});

test("setRoom invalidates cutaway cache, deduplicates integer-boundary doors, handles null lamp, builds south patio_door tall, and clears stale focusedRoomId", () => {
  const ctx = makeRoomRenderer();
  ctx._lastCutawayKey = "stale-key";
  ctx._cutawayAnimating = true;
  ctx.focusedRoomId = "removed_room";

  const room = {
    id: "home",
    lamp: null,
    onboarding: { state: "done" },
    apartment: {
      spaces: [
        { id: "home", kind: "bedroom", x: 0, y: 0, width: 2, height: 2 },
        { id: "hall", kind: "hallway", x: 2, y: 0, width: 2, height: 2 },
      ],
      doors: [
        { axis: "vertical", x: 2, y: 1, rooms: ["home", "hall"] },
      ],
      openings: [
        { id: "op_patio", room_id: "home", kind: "patio_door", side: "south", offset: 0 },
        { id: "op_window", room_id: "home", kind: "window", side: "north", offset: 0 },
      ],
      furniture: [],
      furniture_sizes: {},
      lights: [],
      bindings: {},
    },
  };

  ctx.setRoom(room);

  assert.equal(ctx._lastCutawayKey, "");
  assert.equal(ctx._cutawayAnimating, false);
  assert.equal(ctx.focusedRoomId, null);
  assert.equal(ctx.doorGroups.size, 1);
  const doorEntry = [...ctx.doorGroups.values()][0];
  assert.ok(Math.abs(doorEntry.length - 0.68) < 1e-6);
  assert.equal(ctx.pickOpeningTargets.length, 3);

  // South patio_door header/cap should be built at >= 0.54 height, not sliced at CURB_H=0.14
  const patioGroup = ctx.openingGroups.get("op_patio").group;
  const patioBox = new THREE.Box3().setFromObject(patioGroup);
  assert.ok(patioBox.max.y >= 0.54);

  const windowGroup = ctx.openingGroups.get("op_window").group;
  ctx.focusedRoomId = "home";
  ctx.autoCutaway = true;
  ctx.camera = { position: new THREE.Vector3(0.5, 2, -3) };
  ctx.updateWallCutaways();
  assert.equal(windowGroup.scale.y, 0.15);
  assert.equal(patioGroup.scale.y, 1);
  ctx.camera.position.set(3, 2, 0);
  ctx.updateWallCutaways();
  assert.equal(windowGroup.scale.y, 1);
  assert.equal(doorEntry.group.scale.y, 0.15);
  ctx.camera.position.set(-1, 2, 3);
  ctx.updateWallCutaways();
  assert.equal(doorEntry.group.scale.y, 1);
  assert.equal(patioGroup.scale.y, 0.15);

  // Empty apartment early return clears selectionMesh, snowGroup, puddleGroup
  ctx.setRoom({ apartment: { spaces: [] } });
  assert.equal(ctx.selectionMesh, null);
  assert.equal(ctx.snowGroup, null);
  assert.equal(ctx.puddleGroup, null);
});

test("whole-home cutaway follows the camera across exterior walls without slicing shared walls", () => {
  const ctx = makeRoomRenderer();
  ctx.setRoom({
    id: "home", lamp: null, onboarding: { state: "done" },
    apartment: {
      spaces: [
        { id: "home", kind: "bedroom", x: 0, y: 0, width: 2, height: 2 },
        { id: "hall", kind: "hallway", x: 0, y: 2, width: 2, height: 2 },
      ],
      doors: [{ axis: "horizontal", x: 1, y: 2, rooms: ["home", "hall"] }], furniture: [], furniture_sizes: {}, lights: [], bindings: {},
      openings: [{ id: "op_window", room_id: "home", kind: "window", side: "north", offset: 0 }],
    },
  });
  ctx.focusedRoomId = null;
  ctx.autoCutaway = true;
  ctx.editMode = false;
  const window = ctx.openingGroups.get("op_window").group;
  const home = ctx.interactiveFloors.find((f) => f.userData.roomId === "home");
  const hall = ctx.interactiveFloors.find((f) => f.userData.roomId === "hall");
  ctx.lookTarget = new THREE.Vector3(home.position.x, 0.28, home.position.z);

  // Camera behind the north wall: the wall between camera and room is lowered.
  ctx.camera = { position: new THREE.Vector3(home.position.x + 0.5, 6, home.position.z - 8) };
  ctx.updateWallCutaways();
  assert.equal(window.scale.y, 0.15);
  // Rotating to the other side raises it again.
  ctx.camera.position.set(home.position.x + 0.5, 6, home.position.z + 8);
  ctx.updateWallCutaways();
  assert.equal(window.scale.y, 1);
  const partition = ctx.cutawayWalls.filter(({ edge }) =>
    edge.axis === "horizontal" && edge.fixed === 2 - ctx.worldOrigin.cz);
  assert.ok(partition.length >= 3);
  const door = [...ctx.doorGroups.values()][0].group;
  assert.ok(partition.every(({ group }) => group.scale.y === 1));
  ctx.focusedRoomId = "home";
  ctx.updateWallCutaways();
  assert.equal(door.scale.y, 0.15);
  ctx.focusedRoomId = null;
  ctx.lookTarget.x += 0.75;
  ctx.updateWallCutaways();
  assert.ok(partition.every(({ group }) => group.scale.y === 1));
  ctx.lookTarget.copy(hall.position);
  ctx.camera.position.set(hall.position.x, 6, home.position.z - 8);
  ctx.updateWallCutaways();
  assert.equal(window.scale.y, 0.15);
  assert.ok(partition.every(({ group }) => group.scale.y === 1));
});

test("floor_lamp uses #ffbe6f as defaultColor and ghost plant omits shadow blob", () => {
  const ctx = makeRoomRenderer();
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "floor_lamp", 0.4, 0.4, {
    lit: true,
    ghost: false,
    lightColor: "#2244ff",
  });
  assert.equal(built.liveTarget.defaultColor, "#ffbe6f");

  const normalPlant = ctx._buildFurnitureItem(ctx.houseRoot, "plant", 0, 0, 0.4, 0.4, true, false);
  const ghostPlant = ctx._buildFurnitureItem(ctx.houseRoot, "plant", 1, 0, 0.4, 0.4, true, true);
  let normalMeshes = 0;
  let ghostMeshes = 0;
  normalPlant.traverse((o) => { if (o.isMesh) normalMeshes++; });
  ghostPlant.traverse((o) => { if (o.isMesh) ghostMeshes++; });
  assert.equal(ghostMeshes, normalMeshes - 1);
});

test("HomeLifeCard drawRoom calls setSeason only when room.season changes", () => {
  const card = Object.create(HomeLifeCard.prototype);
  let seasonCalls = 0;
  card.active = () => true;
  card.contextLost = false;
  card.renderer = {
    setRoom: () => {},
    updateLiveState: () => {},
    setResidents: () => {},
    setSeason: () => { seasonCalls++; },
    resize: () => {},
  };
  card.applyFocus = () => {};
  card.drawWeather = () => {};
  card.renderInfo = () => {};
  card.wake = () => {};

  const makeRoom = (season) => ({
    id: "home",
    season,
    apartment: { spaces: [{ id: "home", x: 0, y: 0, width: 3, height: 3 }] },
  });

  card.room = makeRoom("spring");
  card.drawRoom();
  assert.equal(seasonCalls, 1);

  card.drawRoom();
  assert.equal(seasonCalls, 1);

  card.room = makeRoom("autumn");
  card.drawRoom();
  assert.equal(seasonCalls, 2);
});

test("doorSpans clamps doorway width at wall end without protruding past wall boundary", () => {
  const ctx = makeRoomRenderer();
  ctx.setRoom({
    id: "a",
    lamp: null,
    onboarding: { state: "done" },
    apartment: {
      spaces: [
        { id: "a", kind: "bedroom", x: 0, y: 0, width: 2, height: 2 },
        { id: "b", kind: "hallway", x: 0, y: 2, width: 2, height: 2 },
      ],
      doors: [
        { axis: "horizontal", x: 0.2, y: 2, rooms: ["a", "b"] },
      ],
      openings: [],
      furniture: [],
      furniture_sizes: {},
      lights: [],
      bindings: {},
    },
  });

  assert.equal(ctx.doorGroups.size, 1);
  const doorEntry = [...ctx.doorGroups.values()][0];
  assert.ok(Math.abs(doorEntry.length - 0.54) < 1e-6);
  // Wall starts at world x = 0 -> local x = -cx = -1.0; visible frame jambs stay >= -1.0 (only <= 0.015 trim)
  const wallStartX = -ctx.worldOrigin.cx;
  let minVisibleX = Infinity;
  doorEntry.group.updateMatrixWorld(true);
  doorEntry.group.traverse((obj) => {
    if (!obj.isMesh || obj.material?.visible === false) return;
    const box = new THREE.Box3().setFromObject(obj);
    if (box.min.x < minVisibleX) minVisibleX = box.min.x;
  });
  assert.ok(minVisibleX >= wallStartX - 0.02);
});

test("boundary doors preserve per-slice wall material and minHeight across unequal wall cells", () => {
  const ctx = makeRoomRenderer();
  ctx.setRoom({
    id: "a",
    lamp: null,
    onboarding: { state: "done" },
    apartment: {
      spaces: [
        { id: "a", kind: "bedroom", x: 0, y: 0, width: 2, height: 2, wallpaper: "sage" },
        { id: "b", kind: "hallway", x: 2, y: 0, width: 2, height: 1, wallpaper: "blush" },
        { id: "c", kind: "kitchen", x: 2, y: 1, width: 2, height: 1, wallpaper: "blue" },
      ],
      doors: [
        { axis: "vertical", x: 2, y: 1, rooms: ["a", "b", "c"] },
      ],
      openings: [],
      furniture: [],
      furniture_sizes: {},
      lights: [],
      bindings: {},
    },
  });

  assert.equal(ctx.doorGroups.size, 1);
  const tJunctionDoor = [...ctx.doorGroups.values()][0];
  assert.ok(Math.abs(tJunctionDoor.length - 0.68) < 1e-6);
  const lintelColorSigs = new Set(
    tJunctionDoor.group.children
      .filter((child) => child.isMesh && child.position.y >= tJunctionDoor.height + 0.05 && child.material !== ctx.kit.matWallCap)
      .map((child) => {
        const list = Array.isArray(child.material) ? child.material : [child.material];
        return list.map((m) => m.color.getHexString()).join(",");
      })
  );
  assert.equal(lintelColorSigs.size, 2);

  // Mixed-height boundary door: cell [0,1] shared (WALL_H=1.54), cell [1,2] occluded (MID_H=0.54)
  ctx.setRoom({
    id: "a",
    lamp: null,
    onboarding: { state: "done" },
    apartment: {
      spaces: [
        { id: "a", kind: "bedroom", x: 0, y: 0, width: 2, height: 2 },
        { id: "b", kind: "hallway", x: 2, y: 0, width: 1, height: 1 },
        { id: "c", kind: "kitchen", x: 3, y: 1, width: 1, height: 1 },
      ],
      doors: [
        { axis: "vertical", x: 2, y: 1, rooms: ["a", "b"] },
      ],
      openings: [],
      furniture: [],
      furniture_sizes: {},
      lights: [],
      bindings: {},
    },
  });

  assert.equal(ctx.doorGroups.size, 1);
  const mixedDoor = [...ctx.doorGroups.values()][0];
  assert.ok(Math.abs(mixedDoor.height - 0.44) < 1e-6);
  const lintelHeights = mixedDoor.group.children
    .filter((child) => child.isMesh && child.position.y >= mixedDoor.height + 0.02 && child.material !== ctx.kit.matWallCap && child.material !== ctx.kit.matWoodMid)
    .map((child) => child.scale.y)
    .sort((x, y) => x - y);
  assert.equal(lintelHeights.length, 2);
  assert.ok(Math.abs(lintelHeights[0] - (0.54 - 0.44)) < 1e-6);
  assert.ok(Math.abs(lintelHeights[1] - (1.54 - 0.44)) < 1e-6);
});

test("ceiling light overlap is softened consistently on build and live updates", () => {
  const ctx = makeRoomRenderer();
  const lights = [25, 75].map(x => ({ id: String(x), x, y: 50, room_id: "home", state: "on" }));
  const room = {
    id: "home", onboarding: { state: "done" },
    apartment: {
      spaces: [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 }],
      doors: [], openings: [], furniture: [], furniture_sizes: {}, bindings: {}, lights,
    },
  };
  ctx.setRoom(room);
  const { lightRequest, washMat } = ctx.fixtureStates.get("25");
  const paired = [lightRequest.baseIntensity, washMat.opacity];
  lights[1].state = "off";
  ctx.updateLiveState(room);
  assert.ok(lightRequest.baseIntensity > paired[0] && lightRequest.baseIntensity < 2 * paired[0]);
  assert.ok(washMat.opacity > paired[1]);
  assert.equal(ctx.fixtureStates.get("75").wash.visible, false);
  lights[1].state = "on";
  ctx.updateLiveState(room);
  assert.deepEqual([lightRequest.baseIntensity, washMat.opacity], paired);
});

test("soft furniture shares rounded geometry and preserves seat and sleep anchors on low quality", () => {
  const ctx = makeRoomRenderer();
  const pad = ctx.pool.getCushion();
  const quilt = ctx.pool.getCushion(true);
  assert.notEqual(pad, quilt);
  for (const geo of [pad, quilt]) {
    geo.computeBoundingBox();
    assert.ok(geo.boundingBox.max.equals(new THREE.Vector3(0.5, 0.5, 0.5)));
    assert.ok(geo.boundingBox.min.equals(new THREE.Vector3(-0.5, -0.5, -0.5)));
    assert.ok(geo.attributes.normal.array.every(Number.isFinite));
    assert.ok(ctx.sharedGeometries.has(geo));
  }
  for (const [kind, w, d] of [["bed", 0.84, 1.26], ["sofa", 1.26, 0.72], ["armchair", 0.64, 0.68], ["chair", 0.66, 0.66], ["dining_table", 1.02, 0.78]]) {
    ctx.quality = "balanced";
    const model = ctx._buildFurnitureItem(ctx.houseRoot, kind, 0, 0, w, d);
    ctx.quality = "low";
    const low = ctx._buildFurnitureItem(ctx.houseRoot, kind, 0, 0, w, d);
    assert.ok(model.children.some(m => m.geometry === pad), kind);
    assert.equal(model.children.some(m => m.geometry === quilt), kind === "bed");
    assert.ok(low.children.every(m => m.geometry !== pad && m.geometry !== quilt));
    assert.deepEqual(model.userData.residentAnchor, low.userData.residentAnchor, kind);
    assert.deepEqual(model.userData.residentSeats, low.userData.residentSeats, kind);
    const anchor = model.userData.residentAnchor;
    assert.ok(Math.abs(anchor.x * (model.scale.x - low.scale.x)) < 0.002, kind);
    assert.ok(Math.abs(anchor.z * (model.scale.z - low.scale.z)) < 0.002, kind);
    if (kind === "bed" || kind === "sofa") {
      const surface = model.children.find(m => m.geometry === (kind === "bed" ? quilt : pad));
      assert.ok(Math.abs(surface.position.y + surface.scale.y / 2 - anchor.y) < 1e-6);
    }
  }
  ctx.pool.dispose();
});

test("kitchen details keep the cabinet finish and a single working hood light", () => {
  const ctx = makeRoomRenderer();
  const counter = ctx._buildFurnitureItem(ctx.houseRoot, "kitchen_counter", 0, 0, 1.1, 0.54, false);
  const body = counter.children.find(m => m.material?.isMeshStandardMaterial);
  assert.equal(counter.children.filter(m => m.material === body.material).length, 5);
  assert.equal(ctx.practicalRequests.length, 1);
  assert.equal(counter.userData.liveTarget.request.active, false);
  const preview = ctx._buildFurnitureItem(ctx.houseRoot, "kitchen_counter", 0, 0, 1.1, 0.54, true, true);
  assert.equal(ctx.practicalRequests.length, 1);
  assert.equal(preview.userData.liveTarget, undefined);
});

test("whole-home framing keeps the starter plinth inside portrait and desktop canvases", () => {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  ctx.bounds = { width: 8.25, depth: 6.2, baseZ: -0.095 };
  ctx.targetLookTarget = new THREE.Vector3();
  ctx.renderer = { setSize() {} };
  ctx.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 80);
  for (const [clientWidth, clientHeight] of [[1122, 682], [349, 661], [320, 480], [800, 600]]) {
    ctx.canvas = { clientWidth, clientHeight };
    ctx.resize();
    assert.equal(ctx.phi, ctx.defaultPhi);
    assert.equal(ctx.radius, ctx.defaultRadius);
    if (clientHeight > clientWidth) assert.ok(ctx.phi < 0.86);
    ctx.showWholeHome();
    ctx.setTopView(true);
    ctx.setTopView(false);
    assert.equal(ctx.targetPhi, ctx.phi);
    const camera = ctx.camera;
    camera.position.setFromSphericalCoords(ctx.radius, ctx.phi, 0).add(ctx.targetLookTarget);
    camera.lookAt(ctx.targetLookTarget);
    camera.updateMatrixWorld();
    for (const x of [-4.18, 4.18]) {
      for (const z of [-3.22, 3.03]) {
        for (const y of [-0.6, -0.13]) {
          const point = new THREE.Vector3(x, y, z).project(camera);
          assert.ok(Math.abs(point.x) < 0.96 && Math.abs(point.y) < 0.9);
        }
      }
    }
  }
  ctx.orbit(0, 20);
  ctx.zoom(-100);
  const pose = ctx.cameraPose();
  ctx.canvas = { clientWidth: 349, clientHeight: 661 };
  ctx.resize();
  assert.deepEqual(ctx.cameraPose(), pose);
  ctx.showWholeHome();
  assert.equal(ctx.targetPhi, ctx.defaultPhi);
  assert.equal(ctx.targetRadius, ctx.defaultRadius);
});

test("a pinch zooms by how far the fingers spread, alike on a phone and a wide screen", () => {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  for (const defaultRadius of [12, 36]) {
    const pinch = (...gaps) => {
      ctx.defaultRadius = ctx.targetRadius = defaultRadius;
      gaps.slice(1).forEach((gap, i) => ctx.pinch(gaps[i], gap));
      return ctx.targetRadius / defaultRadius;
    };
    // Fingers half as far apart again: at least that much nearer.
    assert.ok(pinch(120, 180) < 1 / 1.5 && pinch(120, 180) > 0.5);
    assert.ok(pinch(180, 120) > 1.5);
    // The same in many small moves, and there and back again.
    assert.ok(Math.abs(pinch(120, 135, 150, 165, 180) - pinch(120, 180)) < 1e-9);
    assert.ok(Math.abs(pinch(120, 180, 120) - 1) < 1e-9);
    // Fingers all but touching do not make it leap, and the limits hold.
    assert.equal(pinch(5, 30), 1);
    assert.equal(pinch(0, 100), 1);
    assert.ok(Math.abs(pinch(50, 5000) * defaultRadius - Math.min(3.6, defaultRadius * 0.34)) < 1e-9);
    assert.ok(Math.abs(pinch(5000, 50) - 1.65) < 1e-9);
  }
});

test("the entrance stays full height while nearby walls lower, and remains editable and live", () => {
  const ctx = makeRoomRenderer();
  ctx.kit.prints = [new THREE.Texture(), new THREE.Texture(), new THREE.Texture()];
  const room = {
    id: "home", onboarding: { state: "done" },
    apartment: {
      spaces: [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 }],
      openings: [{ id: "front", kind: "entry_door", side: "north", offset: 1, room_id: "home" }],
      doors: [], furniture: [], furniture_sizes: {}, lights: [], bindings: {},
    },
  };
  ctx.setRoom(room);
  const entry = ctx.openingGroups.get("front").group;
  assert.ok(ctx.pickOpeningTargets.includes(entry));
  assert.ok(new THREE.Box3().setFromObject(entry).max.y >= 1.54);
  ctx.autoCutaway = true;
  ctx.lookTarget = new THREE.Vector3();
  ctx.camera = { position: new THREE.Vector3(0, 6, -8) };
  for (const focus of [null, "home"]) {
    ctx.focusedRoomId = focus;
    ctx.updateWallCutaways();
    assert.equal(entry.scale.y, 1);
    assert.ok(ctx.cutawayWalls.some(w => w.group.scale.y === 0.15));
  }
  room.apartment.bindings["opening:front"] = { state: "open" };
  ctx.updateLiveState(room);
  assert.ok(ctx.openingAnimTargets.get("front").leafPivot.rotation.y > 0);
  ctx.setEditMode(true);
  ctx.updateWallCutaways();
  const prints = ctx.houseRoot.getObjectsByProperty("name", "framed-prints");
  assert.ok(prints.length && prints.every(p => !p.visible));
  ctx.openingSlotsGroup = new THREE.Group();
  ctx.setOpeningDraft("entry_door", { openingId: "front" });
  assert.equal(entry.visible, false);
  assert.equal(ctx.openingGroups.get("front").snow.visible, false);
  ctx.setOpeningDraft(null);
  assert.equal(ctx.openingGroups.get("front").snow.visible, true);
  assert.equal(entry.visible, true);
  assert.equal(entry.scale.y, 1);
});

test("joined windows share sash geometry while glass and frame finishes update independently", () => {
  const ctx = makeRoomRenderer();
  const room = {
    id: "home", onboarding: { state: "done" },
    apartment: {
      spaces: [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 }],
      openings: ["left", "right"].map((id, offset) => ({
        id, offset, kind: "window", room_id: "home", side: "north",
      })),
      doors: [], furniture: [], furniture_sizes: {}, lights: [], bindings: {},
    },
  };
  ctx.setRoom(room);
  const sash = id => ctx.openingGroups.get(id).group.children.find(
    child => child.material === ctx.openingAnimTargets.get(id).frameMat
  );
  assert.equal(sash("left").geometry, sash("right").geometry);
  const left = ctx.openingAnimTargets.get("left");
  const right = ctx.openingAnimTargets.get("right");
  room.apartment.bindings["opening:left"] = { state: "open" };
  ctx.updateLiveState(room);
  assert.equal(left.glass.scale.x, right.glass.scale.x / 2);
  assert.equal(sash("left").material.color.getHexString(), "4e8ca3");
  assert.equal(sash("right").material.color.getHexString(), "2d333b");
  room.apartment.bindings["opening:left"].state = "closed";
  ctx.updateLiveState(room);
  assert.equal(left.glass.scale.x, right.glass.scale.x);
  assert.equal(left.glass.position.x, 0);
});

test("idle breathing keeps the feet planted and swells the body in one rhythm", async () => {
  const { idleBreath } = await import("../../custom_components/homelife/frontend/character-motion.js");
  for (let t = 0; t < 12; t += 0.07) {
    const breath = idleBreath(t, 0.6);
    assert.equal(breath.lift, 0);
    assert.ok(breath.height >= 1 && breath.height <= 1.012 + 1e-9);
    assert.ok(breath.width >= 1 && breath.width <= 1.004 + 1e-9);
    // Width follows height: both come from the same breath.
    assert.ok(Math.abs((breath.height - 1) / 3 - (breath.width - 1)) < 1e-9);
    const hop = idleBreath(t, 0.6, true);
    assert.ok(hop.lift >= 0 && hop.lift <= 0.03);
  }
});

test("sleeping characters rest flush on bed, sofa, pet_bed, and floor without levitating", async () => {
  const { PROCEDURAL_CHARACTER_KINDS } = await import("../../custom_components/homelife/frontend/scene/character-models.js");
  const ctx = makeRoomRenderer();
  ctx.renderer.shadowMap = { enabled: false, needsUpdate: false };
  const room = {
    id: "home",
    lamp: null,
    onboarding: { state: "done" },
    event_time: 0,
    apartment: {
      spaces: [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 5, height: 5 }],
      doors: [],
      openings: [],
      furniture: [
        { id: "bed1", kind: "bed", room_id: "home", x: 25, y: 25 },
        { id: "sofa1", kind: "sofa", room_id: "home", x: 75, y: 25 },
        { id: "petbed1", kind: "pet_bed", room_id: "home", x: 25, y: 75 },
      ],
      furniture_sizes: { bed: [17, 25], sofa: [25, 14], pet_bed: [9, 9] },
      rotations: {},
      lights: [],
      bindings: {},
      residents: [],
    },
  };
  ctx.setRoom(room);
  delete ctx.setResidents;

  const skinnedMinY = (group, { ignoreHair = true } = {}) => {
    group.updateMatrixWorld(true);
    let minY = Infinity;
    const v = new THREE.Vector3();
    group.traverseVisible((node) => {
      if (!node.isMesh || node.material?.visible === false || node.userData.floorShadow) return;
      if (ignoreHair && node.userData.ignoreSleepBounds) return;
      const pos = node.geometry.getAttribute("position");
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        if (node.isSkinnedMesh) node.getVertexPosition(i, v);
        else v.fromBufferAttribute(pos, i);
        v.applyMatrix4(node.matrixWorld);
        if (v.y < minY) minY = v.y;
      }
    });
    return minY;
  };

  const bedAnchorY = ctx.furnitureGroups.get("bed1").group.userData.residentAnchor.y;
  const sofaAnchorY = ctx.furnitureGroups.get("sofa1").group.userData.residentAnchor.y;
  const petBedAnchorY = ctx.furnitureGroups.get("petbed1").group.userData.residentAnchor.y;

  // All 15 procedural characters rest flush on bed and floor when built in sleeping pose.
  for (const kind of PROCEDURAL_CHARACTER_KINDS) {
    const built = ctx._buildCharacterGroup(kind, "#6c92b8", 0, 0, false, true, false, ctx.residentRoot);
    const floorMin = skinnedMinY(built.group);
    assert.ok(Math.abs(floorMin - 0.02) < 0.005, `${kind} floor minY=${floorMin}`);
    built.group.position.y = bedAnchorY + built.sleepBaseY;
    const bedMin = skinnedMinY(built.group);
    const tolerance = kind.startsWith("person_") ? 0.015 : 0.005;
    assert.ok(Math.abs(bedMin - bedAnchorY) < tolerance, `${kind} bed minY=${bedMin} vs ${bedAnchorY}`);
    if (kind.startsWith("person_")) {
      const body = built.group.children.find((node) => node.isSkinnedMesh);
      body.updateMatrixWorld(true);
      const bodyBox = new THREE.Box3().setFromObject(body, true);
      assert.ok(bodyBox.min.y - bedAnchorY < 0.015, `${kind} body floating: ${bodyBox.min.y - bedAnchorY}`);
    }
    ctx._disposeResident(built);
  }

  // setResidents places person_active (ponytail) and cat (curled SkinnedMesh head) flush on furniture and warm_floor.
  room.apartment.residents = [
    { id: "p_bed", kind: "person_active", current_room_id: "home", activity: "sleep", furniture_id: "bed1", furniture_kind: "bed", x: 25, y: 25 },
    { id: "p_sofa", kind: "person_active", current_room_id: "home", activity: "nap", furniture_id: "sofa1", furniture_kind: "sofa", x: 75, y: 25 },
    { id: "p_floor", kind: "person_active", current_room_id: "home", activity: "nap", x: 60, y: 75 },
    { id: "p_warm", kind: "person_active", current_room_id: "home", activity: "warm_floor", x: 45, y: 60 },
    { id: "c_bed", kind: "cat", current_room_id: "home", activity: "sleep", furniture_id: "petbed1", furniture_kind: "pet_bed", pet_bed_step: "curl", x: 25, y: 75 },
    { id: "c_floor", kind: "cat", current_room_id: "home", activity: "warm_floor", x: 80, y: 75 },
  ];
  ctx.setResidents(room);

  const expectations = [
    ["p_bed", bedAnchorY],
    ["p_sofa", sofaAnchorY],
    ["p_floor", 0.02],
    ["c_bed", petBedAnchorY],
    ["c_floor", 0.02],
  ];
  for (const [id, surfaceY] of expectations) {
    const info = ctx.residentGroups.get(id);
    assert.ok(info, `expected resident ${id}`);
    const minY = skinnedMinY(info.group);
    assert.ok(Math.abs(minY - surfaceY) < 0.005, `${id} minY=${minY} vs surfaceY=${surfaceY}`);
  }
  const warm = ctx.residentGroups.get("p_warm");
  assert.ok(warm.sitting && !warm.sleeping && warm.floorSit);
  assert.ok(Math.abs(skinnedMinY(warm.group, { ignoreHair: false }) - 0.02) < 0.005, `p_warm minY=${skinnedMinY(warm.group)}`);
  for (const id of ["p_bed", "p_sofa"]) {
    const rig = ctx.residentGroups.get(id).group.userData.rig;
    assert.ok(rig.quilt.visible);
    const hem = new THREE.Vector3();
    for (const time of [1.6, 5.6]) {
      applyCharacterMotion(rig, { sleeping: true, activity: "nap", time });
      for (const vertex of [0, 20]) {
        rig.quilt.getVertexPosition(vertex, hem);
        rig.quilt.localToWorld(hem);
        assert.ok(Math.abs(hem.y - (id === "p_bed" ? bedAnchorY : sofaAnchorY)) < 0.005);
      }
    }
  }
  const sleeper = room.apartment.residents.find(member => member.id === "p_floor");
  sleeper.activity = "rest";
  ctx.setResidents(room);
  const awake = ctx.residentGroups.get(sleeper.id).group.userData.rig;
  for (const time of [10, 11.1, 12.3, 14.1]) {
    applyCharacterMotion(awake, { activity: "rest", time });
    assert.equal(awake.arms.every(arm => arm.rotation.x < -2.5), time === 11.1);
  }
});
