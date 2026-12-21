import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { structureSignature, liveStateSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
import { lightTint, updateGlows } from "../../custom_components/homelife/frontend/scene/glow.js";
import { outlineTarget } from "../../custom_components/homelife/frontend/scene/outline.js";
import { addInstances, disposeObjectTree, makeEdgesGeometry } from "../../custom_components/homelife/frontend/scene/shared.js";
import { ScenePropMethods } from "../../custom_components/homelife/frontend/scene/props.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";

function sampleRoom() {
  return {
    id: "home",
    onboarding: { state: "done", light_id: "light.desk" },
    traces: [{ resident_id: "mori", prop: "book", location: "desk", furniture_id: "f1", reason: "tired", at: 1 }],
    lamp: { id: "lamp", entity_id: "light.desk", state: "on", room_id: "home", position: [30, 30] },
    apartment: {
      spaces: [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3, wallpaper: "cream", floor: "oak", lit: false, name: "Bedroom", area_id: "area_1" }],
      doors: [],
      openings: [{ id: "op1", room_id: "home", kind: "window", side: "north", offset: 1 }],
      furniture: [{ id: "f1", kind: "sofa", room_id: "home", x: 50, y: 60 }],
      furniture_sizes: { sofa: [40, 25] },
      rotations: { f1: 0 },
      lights: [{ id: "l1", room_id: "home", x: 50, y: 50, state: "on", brightness: 200, rgb_color: [255, 220, 180] }],
      bindings: { "furniture:f1": { domain: "sensor", state: "22.5", name: "Temp" } },
      labels: { "furniture:f1": "Living Temp" },
    },
  };
}

test("structureSignature ignores live light/binding/resident state changes while liveStateSignature captures them", () => {
  const base = sampleRoom();
  const baseStruct = structureSignature(base);
  const baseLive = liveStateSignature(base);

  const liveChanged = sampleRoom();
  liveChanged.apartment.spaces[0].lit = true;
  liveChanged.apartment.spaces[0].name = "Renamed";
  liveChanged.apartment.spaces[0].area_id = "area_2";
  liveChanged.apartment.lights[0].state = "off";
  liveChanged.apartment.bindings["furniture:f1"].state = "23.1";
  liveChanged.apartment.labels["furniture:f1"] = "Renamed Label";
  liveChanged.lamp.state = "off";
  liveChanged.traces[0].at = 2;

  assert.equal(structureSignature(liveChanged), baseStruct);
  assert.notEqual(liveStateSignature(liveChanged), baseLive);

  const structChanged = sampleRoom();
  structChanged.apartment.furniture[0].x = 55;
  assert.notEqual(structureSignature(structChanged), baseStruct);

  const bookMoved = sampleRoom();
  bookMoved.traces[0].location = "chair";
  assert.notEqual(structureSignature(bookMoved), baseStruct);
  const noBook = sampleRoom();
  noBook.traces = [];
  assert.notEqual(structureSignature(noBook), baseStruct);
});

test("disposeObjectTree skips sharedGeometries and sharedMaterials and disposes unique resources", () => {
  const pool = createResourcePool();
  const uniqueGeo = new THREE.BoxGeometry(1, 1, 1);
  const uniqueMat = new THREE.MeshBasicMaterial({ color: "#ff0000" });
  let disposedCount = 0;
  pool.unitBox.addEventListener("dispose", () => { disposedCount += 100; });
  pool.matInvisibleHit.addEventListener("dispose", () => { disposedCount += 100; });
  uniqueGeo.addEventListener("dispose", () => { disposedCount += 1; });
  uniqueMat.addEventListener("dispose", () => { disposedCount += 1; });

  const root = new THREE.Group();
  root.add(new THREE.Mesh(pool.unitBox, pool.matInvisibleHit));
  root.add(new THREE.Mesh(uniqueGeo, uniqueMat));
  disposeObjectTree(root, pool.sharedMaterials, pool.sharedGeometries);
  assert.equal(disposedCount, 2);
  pool.dispose();
});

test("ResourcePool deduplicates cached geometries and materials and makeEdgesGeometry disposes source", () => {
  const pool = createResourcePool();
  const rb1 = pool.getRoundedBox(0.5, 0.4, 0.3, 0.03, 2);
  const rb2 = pool.getRoundedBox(0.5, 0.4, 0.3, 0.03, 2);
  assert.equal(rb1, rb2);
  assert.ok(pool.sharedGeometries.has(rb1));

  const m1 = pool.getStandardMat("#d57a62", 0.85, 0);
  const m2 = pool.getStandardMat("#d57a62", 0.85, 0);
  assert.equal(m1, m2);
  assert.ok(pool.sharedMaterials.has(m1));

  // Dynamically created pooled materials must survive disposeObjectTree.
  let pooledDisposed = false;
  m1.addEventListener("dispose", () => { pooledDisposed = true; });
  const pooledGroup = new THREE.Group();
  pooledGroup.add(new THREE.Mesh(rb1, m1));
  disposeObjectTree(pooledGroup, pool.sharedMaterials, pool.sharedGeometries);
  assert.equal(pooledDisposed, false);

  const src = new THREE.BoxGeometry(1, 1, 1);
  let srcDisposed = false;
  src.addEventListener("dispose", () => { srcDisposed = true; });
  const edges = makeEdgesGeometry(src);
  assert.equal(srcDisposed, true);
  edges.dispose();
  pool.dispose();
});

test("furniture shadows clear rugs and pooled materials distinguish texture maps", () => {
  const scene = new ScenePropMethods();
  scene.pool = createResourcePool();
  scene.kit = { texContact: new THREE.Texture(), texBlob: new THREE.Texture() };
  const parent = new THREE.Group();
  const shadow = scene._addShadowBlob(parent, 1, 1, 0, 0);
  const radial = scene._addShadowBlob(parent, 1, 1, 0, 0, 0.65, 0);
  assert.ok(shadow.position.y > 0.016 && shadow.position.y < 0.02);
  assert.equal(shadow.material.map, scene.kit.texContact);
  assert.equal(radial.material.map, scene.kit.texBlob);
  assert.equal(radial.position.y, 0);
  const fabric = new THREE.Texture();
  const textile = scene._stdMat("#fff", 0.9, 0, fabric);
  assert.equal(textile.map, fabric);
  assert.equal(textile, scene._stdMat("#fff", 0.9, 0, fabric));
  assert.equal(scene._stdMat("#fff", 0.9).map, null);
  scene.pool.dispose();
});

test("instances preserve translated bounds and release buffers without disposing pooled boxes", () => {
  const pool = createResourcePool();
  const root = new THREE.Group();
  const batch = addInstances(root, pool.unitBox, pool.matInvisibleHit, [[-3, 0, 0], [4, 0, 0, 2, 1, 1]]);
  assert.equal(batch.boundingBox.min.x, -3.5);
  assert.equal(batch.boundingBox.max.x, 5);
  assert.ok(batch.boundingSphere.containsPoint(new THREE.Vector3(5, 0, 0)));
  let released = 0;
  batch.addEventListener("dispose", () => released++);
  pool.unitBox.addEventListener("dispose", () => released += 10);
  disposeObjectTree(root, pool.sharedMaterials, pool.sharedGeometries);
  assert.equal(released, 1);
  pool.dispose();
  assert.equal(released, 11);
});

test("outline uses placement, selection then hover, and drops removed targets", () => {
  const sofa = new THREE.Group();
  const scene = { editMode: true, furnitureGroups: new Map([["s", { group: sofa }]]),
    fixtureGroups: new Map(), openingGroups: new Map(), residentGroups: new Map(),
    hoverHit: { type: "furniture", id: "s" } };
  assert.equal(outlineTarget(scene).color, "#fffefa");
  scene.selectedItemId = "s";
  assert.equal(outlineTarget(scene).color, "#ffcf65");
  scene.activeDraft = {};
  scene.draftGroup = new THREE.Group();
  scene.draftOutline = { material: { color: new THREE.Color("#b6eb7a") } };
  assert.equal(outlineTarget(scene).group, scene.draftGroup);
  assert.equal(outlineTarget(scene).color, scene.draftOutline.material.color);
  scene.activeDraft = null;
  scene.furnitureGroups.clear();
  assert.equal(outlineTarget(scene), null);
  scene.editMode = false;
  scene.highlightResidentId = "cat";
  const cat = new THREE.Group();
  scene.residentGroups.set("cat", { group: cat });
  assert.equal(outlineTarget(scene).group, cat);
});

test("temperature updates stay live, RGB wins and low quality suppresses extra light", () => {
  const room = sampleRoom();
  const before = liveStateSignature(room);
  const light = room.apartment.lights[0];
  light.color_temp_kelvin = 2200;
  assert.notEqual(liveStateSignature(room), before);
  assert.equal(lightTint(light), "#ffdcb4");
  delete light.rgb_color;
  assert.equal(lightTint(light), "#ffb366");
  const sprite = new THREE.Sprite();
  const scene = { quality: "low", glows: [{ sprite, active: () => 0.15, tint: () => lightTint(light) }] };
  updateGlows(scene);
  assert.equal(sprite.visible, false);
  scene.quality = "balanced";
  updateGlows(scene);
  assert.equal(sprite.visible, true);
  assert.equal(sprite.material.color.getHexString(), "ffb366");
});
