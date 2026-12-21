import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { recordStep, updateFootprints } from "../../custom_components/homelife/frontend/scene/footprints.js";

function fixture() {
  const scene = {
    houseRoot: new THREE.Group(), kit: { texFootprints: null }, quality: "balanced",
    weather: { sky: "rain" }, worldOrigin: { cx: 2, cz: 1 },
    entryFloor: { x: 0, y: 2, space: { x: 0, y: 0, width: 4, height: 4 }, rugs: [] },
  };
  const info = { walk: {}, group: new THREE.Group(), residentKind: "cat" };
  function step(x, dx = 0.1, now = 0, motion = true) {
    info.group.position.set(x, 0, 1);
    recordStep(scene, info, x - dx, 1, now, 0.1, motion);
    if (scene.footprints) updateFootprints(scene, now, motion);
  }
  return { scene, info, step };
}

test("rain prints require walking inside the entry and avoid rug edges", () => {
  const { scene, info, step } = fixture();
  step(-1.9); step(-1.9); step(-1, 0); step(-1, 1); step(-1, .1, 0, false);
  step(.5); step(.6);
  scene.weather.sky = "day";
  step(-1); step(-.9);
  scene.weather.sky = "rain";
  scene.weather.motion = "snow";
  step(-1); step(-.9);
  scene.weather.motion = "rain";
  assert.equal(scene.footprints, undefined);
  scene.entryFloor.rugs.push({ x: -1, z: 1, w: .8, d: .8 });
  step(-1.5); step(-1.4);
  assert.equal(scene.footprints, undefined);
  step(-1.3); step(-1.2);
  const { marks, mesh } = scene.footprints;
  assert.equal(marks[0].height, .018);
  assert.ok(mesh.geometry.attributes.uv.getX(0) >= .5);
  info.residentKind = "mori";
  for (const x of [-1.8, -1.75, -1.7]) step(x);
  assert.equal(marks.at(-1).height, .007);
  assert.equal(marks.at(-1).cat, false);
  const { position } = mesh.geometry.attributes;
  const version = position.version;
  assert.ok(mesh.geometry.boundingSphere.radius < .5);
  for (let i = 0; i < marks.length * 4; i++) {
    const point = new THREE.Vector3().fromBufferAttribute(position, i);
    assert.ok(mesh.geometry.boundingSphere.distanceToPoint(point) < 1e-6);
  }
  updateFootprints(scene, 5000, true);
  assert.equal(position.version, version);
  assert.ok(mesh.geometry.attributes.color.getW(0) < .5);
  updateFootprints(scene, 6000, true);
  assert.equal(mesh.visible, false);
});

test("wet prints reuse one bounded batch across quality changes", () => {
  const { scene, step } = fixture();
  scene.quality = "high";
  for (let i = 0; i < 500; i++) step(-1, .1, i);
  const { mesh, marks } = scene.footprints;
  assert.equal(marks.length, 24);
  assert.equal(scene.houseRoot.children.length, 1);
  scene.quality = "balanced";
  updateFootprints(scene, 500, true);
  assert.equal(mesh.geometry.drawRange.count, 72);
  scene.quality = "low";
  updateFootprints(scene, 501, true);
  assert.equal(marks.length, 0);
});

test("entry lighting clips shafts to the room and the sun-facing pane", async () => {
  const { windowProjection } = await import("../../custom_components/homelife/frontend/scene/entry-lighting.js");
  const glass = { position: { y: 1 } };
  const pane = { visible: true, position: { x: 1.5, z: 0 }, scale: { y: 1 },
    userData: { windowSide: "north", animTarget: { glass } } };
  const project = (x, z) => windowProjection([pane], { x: 0, y: 0, width: 3, height: 3 }, { cx: 0, cz: 0 }, { x, y: 1, z });
  assert.equal(project(0, 1), null);
  assert.equal(project(0, -.1), null);
  assert.equal(project(-1.6, -1), null);
  assert.ok(project(-.3, -1).x > project(.3, -1).x);
  pane.scale.y = .15;
  assert.equal(project(0, -1), null);
  pane.scale.y = 1;
  pane.userData.windowSide = "east";
  pane.position = { x: 3, z: 1.5 };
  assert.equal(project(1, 0).x, 2);
  assert.equal(project(-1, 0), null);
});
