import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { animateWindowEvents, syncWindowEvents } from "../../custom_components/homelife/frontend/scene/window-events.js";

function windowScene(sign = 1) {
  const scene = Object.create(Diorama3DRenderer.prototype);
  const group = new THREE.Group();
  scene.openingGroups = new Map([["w", { group, interiorSign: sign, sillH: .43 }]]);
  scene.sharedMaterials = new Set();
  return scene;
}

test("server time locates a bird in flight, at rest and leaving on either side", () => {
  for (const sign of [-1, 1]) {
    const scene = windowScene(sign);
    const bird = { kind: "bird", id: "v", target: "w", seed: 33, started: 10, transition: 15, ends: 220 };
    const room = { events: { active: [bird] }, event_time: 12 };
    syncWindowEvents(scene, room);
    const { group, head, wings } = scene.windowEvents.get("birdv");
    const frame = (time, motion = true) => animateWindowEvents(scene, (time - scene.eventClock) * 1000, motion);
    frame(12);
    assert.ok(group.position.z * sign < -.5 && wings[0].rotation.z !== 0);
    frame(12, false);
    assert.ok(Math.abs(group.position.z * sign + .096) < 1e-6);
    syncWindowEvents(scene, { ...room, event_time: 110 });
    assert.equal(scene.windowEvents.get("birdv").group, group);
    frame(110);
    const yaw = head.rotation.y;
    frame(111);
    assert.notEqual(head.rotation.y, yaw);
    assert.ok(Math.abs(group.position.y - .449) < 1e-6);
    frame(219);
    assert.ok(group.position.y > .8);
    frame(221);
    assert.equal(group.visible, false);
    let disposed = 0;
    head.children[0].geometry.addEventListener("dispose", () => disposed++);
    syncWindowEvents(scene, {});
    assert.equal(disposed, 1);
    assert.equal(group.parent, null);
  }
});

test("a late feather beats its own window pad but never a nearer resident or another window", () => {
  const scene = windowScene();
  syncWindowEvents(scene, { event_time: 300, events: { traces: [
    { id: "v", kind: "feather", target: "w", expires: 900, witnesses: {} },
  ] } });
  const { group } = scene.windowEvents.get("featherv");
  scene._setRay = () => true;
  scene.pickWallSlotTargets = scene.pickDraftTargets = scene.pickFixtureTargets = [];
  scene.pickResidentTargets = scene.pickPropTargets = scene.pickFurnitureTargets = [];
  scene.pickOpeningTargets = [group.parent];
  const pad = { object: { userData: { pick: { type: "opening", id: "w" } }, visible: true } };
  const resident = { object: { userData: { pick: { type: "resident", id: "mori" } }, visible: true } };
  function pick(...hits) {
    scene.raycaster = { intersectObjects: () => hits };
    return scene.pickAt(1, 1).type;
  }
  const feather = { object: group.children[0] };
  assert.equal(pick(pad, feather), "feather");
  assert.equal(pick(resident, pad, feather), "resident");
  pad.object.userData.pick.id = "other";
  assert.equal(pick(pad, feather), "opening");
  animateWindowEvents(scene, (901 - scene.eventClock) * 1000, false);
  assert.equal(pick(feather, pad), "opening");
});
