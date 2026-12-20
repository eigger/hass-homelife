import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { SceneCharacterMethods, toiletVisualAllowed } from "../../custom_components/homelife/frontend/scene/characters.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";
import { residentVisual } from "../../custom_components/homelife/frontend/resident-diff.js";

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool();
  ctx.kit = { matStainless: new THREE.MeshStandardMaterial() };
  ctx.pool = pool; ctx.quality = "balanced"; ctx.sharedGeometries = pool.sharedGeometries; ctx.sharedMaterials = pool.sharedMaterials; ctx.breezeFX = [];
  return ctx;
}

test("toilet catalog, model, and stage changes", () => {
  assert.ok(OBJECT_CATEGORIES.appliances.includes("toilet"));
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("toilet"));
  for (const lang of ["en", "ko"]) assert.ok(messages[lang].furniture_toilet && messages[lang].act_toilet);
  const ctx = context(), group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "toilet", 0.72, 0.72, {});
  const water = group.children.find(child => child.isGroup);
  const surface = group.children.find(child => child.geometry?.type === "CircleGeometry");
  const level = surface.position.y;
  assert.ok(new THREE.Box3().setFromObject(group).max.y < 0.8);
  built.setToiletState("use");
  assert.equal(water.visible, false);
  built.setToiletState("flush");
  assert.equal(water.visible, true);
  assert.ok(surface.position.y > level);
  built.setToiletState(null);
  assert.equal(surface.position.y, level);
  assert.equal(water.visible, false);
  assert.notEqual(residentVisual({activity: "toilet", toilet_step: "use"}).pose, residentVisual({activity: "toilet", toilet_step: "flush"}).pose);
});

test("privacy, flush and basin water follow visual arrival", () => {
  let state = null, running = false;
  const info = { activity: "toilet", toiletStep: "use", furnitureId: "toilet", walk: {}, group: {visible: true} };
  const scene = { residentGroups: new Map([["a", info]]), furnitureGroups: new Map([
    ["toilet", {group: {userData: {setToiletState: value => { state = value; }}}}],
    ["basin", {group: {userData: {setRunning: value => { running = value; }}}}],
  ]) };
  const update = () => SceneCharacterMethods.prototype.updateShowerEffects.call(scene);
  update(); assert.equal(state, null); assert.equal(info.group.visible, true);
  info.walk = null; update(); assert.equal(state, "use"); assert.equal(info.group.visible, false);
  info.toiletStep = "flush"; update(); assert.equal(state, "flush");
  info.toiletStep = "hands"; info.furnitureId = "basin"; info.walk = {};
  update(); assert.equal(state, null); assert.equal(running, false); assert.equal(info.group.visible, true);
  info.walk = null; update(); assert.equal(running, true); assert.equal(info.group.visible, true);
  scene.residentGroups.clear(); update(); assert.equal(state, null); assert.equal(running, false);
});

test("a flush cannot appear when visual use was never reached", () => {
  let state = null;
  const info = {activity: "toilet", toiletStep: "flush", furnitureId: "toilet", walk: null, group: {visible: true}};
  const scene = {residentGroups: new Map([["a", info]]), furnitureGroups: new Map([["toilet", {group: {userData: {setToiletState: value => {state = value;}}}}]])};
  SceneCharacterMethods.prototype.updateShowerEffects.call(scene);
  assert.equal(state, null);
  assert.equal(info.group.visible, true);
  assert.equal(toiletVisualAllowed("flush", null), false);
  assert.equal(toiletVisualAllowed("flush", {toiletStep: "use", toiletUsed: true, walk: {}}), false);
  assert.equal(toiletVisualAllowed("hands", {toiletStep: "flush", toiletFlushed: false}), false);
  assert.equal(toiletVisualAllowed("hands", {toiletStep: "flush", toiletFlushed: true, walk: null}), true);
});


test("toilet portal rejects a blocked front with accessible sides", () => {
  const fixture = {id: "toilet", kind: "toilet", room_id: "r", x: 50, y: 50};
  const world = {spaces: [{id: "r", x: 0, y: 0, width: 4, height: 4}], doors: [], furniture: [fixture], furniture_sizes: {toilet: [20, 20], block: [10, 10]}, rotations: {}};
  const outside = {roomId: "r", x: 0.6, y: 0.6}, inside = {roomId: "r", x: 2, y: 2}, front = {x: 1.8, y: 2.7};
  const options = {goalFurnitureId: "toilet", approach: front, strictApproach: true};
  assert.ok(residentRoute(world, outside, inside, options));
  const blocked = {...world, furniture: [fixture, {id: "block", kind: "block", room_id: "r", x: 45, y: 69}]};
  assert.equal(residentRoute(blocked, outside, inside, options), null);
  assert.ok(residentRoute(blocked, outside, inside, {...options, strictApproach: false}));
  assert.equal(residentRoute(blocked, {...inside, furnitureId: "toilet"}, outside, {departure: front, strictDeparture: true}), null);
});
