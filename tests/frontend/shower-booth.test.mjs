import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { SceneCharacterMethods } from "../../custom_components/homelife/frontend/scene/characters.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";
import { residentVisual } from "../../custom_components/homelife/frontend/resident-diff.js";

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool();
  ctx.kit = { matStainless: new THREE.MeshStandardMaterial() };
  ctx.pool = pool;
  ctx.quality = "balanced";
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = pool.sharedMaterials;
  ctx.breezeFX = [];
  return ctx;
}

test("shower booth has localized catalog entry and distinct stages", () => {
  assert.ok(OBJECT_CATEGORIES.appliances.includes("shower_booth"));
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("shower_booth"));
  for (const lang of ["en", "ko"]) assert.ok(messages[lang].furniture_shower_booth && messages[lang].act_shower);
  const resident = {kind: "person_casual", activity: "shower", shower_step: "shower"};
  assert.notEqual(residentVisual(resident).pose, residentVisual({...resident, shower_step: "dry"}).pose);
});

test("open shower has one glass panel, prebuilt spray and two anchors", () => {
  const ctx = context(), group = new THREE.Group();
  const model = buildFurnitureModel(ctx, group, "shower_booth", 0.72, 0.72, {});
  const steam = group.children.find(child => child.isGroup);
  assert.equal(group.children.filter(child => child.material?.transparent).length, 1);
  assert.equal(ctx.breezeFX.length, 3);
  assert.ok(steam.children.some(child => child.geometry?.parameters.height > 1));
  assert.ok(model.residentSeats[0].z < 0.1 && model.residentSeats[1].z > 0.36);
  assert.equal(steam.visible, false);
  model.setShowering(true);
  assert.equal(steam.visible, true);
  model.setShowering(false);
  assert.equal(steam.visible, false);
});

test("privacy and steam follow arrival and clear on departure or removal", () => {
  let closed = false;
  const info = { activity: "shower", showerStep: "shower", furnitureId: "booth", walk: {}, group: {visible: true} };
  const scene = { residentGroups: new Map([["a", info]]), furnitureGroups: new Map([["booth", {group: {userData: {setShowering: on => { closed = on; }}}}]]) };
  const update = () => SceneCharacterMethods.prototype.updateShowerEffects.call(scene);
  update();
  assert.equal(info.group.visible, true);
  assert.equal(closed, false);
  info.walk = null;
  update();
  assert.equal(info.group.visible, false);
  assert.equal(closed, true);
  info.showerStep = "dry";
  info.walk = {};
  update();
  assert.equal(info.group.visible, true);
  assert.equal(closed, false);
  scene.residentGroups.clear();
  update();
  assert.equal(closed, false);
});


test("strict booth portal rejects a blocked front even when the sides are clear", () => {
  const booth = {id: "booth", kind: "shower_booth", room_id: "r", x: 50, y: 50};
  const world = {spaces: [{id: "r", x: 0, y: 0, width: 4, height: 4}], doors: [], furniture: [booth], furniture_sizes: {shower_booth: [20, 20], block: [10, 10]}, rotations: {}};
  const outside = {roomId: "r", x: 0.6, y: 0.6};
  const inside = {roomId: "r", x: 2, y: 2};
  const front = {x: 1.8, y: 2.7};
  const options = {goalFurnitureId: "booth", approach: front, strictApproach: true};
  const route = residentRoute(world, outside, inside, options);
  assert.ok(route?.some(point => Math.abs(point.x - front.x) < 0.001 && Math.abs(point.y - front.y) < 0.001));
  const blocked = {...world, furniture: [booth, {id: "block", kind: "block", room_id: "r", x: 45, y: 69}]};
  assert.equal(residentRoute(blocked, outside, inside, options), null);
  assert.ok(residentRoute(blocked, outside, inside, {...options, strictApproach: false}));
  assert.equal(residentRoute(blocked, {...inside, furnitureId: "booth"}, outside, {departure: front, strictDeparture: true}), null);
});
