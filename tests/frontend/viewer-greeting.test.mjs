import test from "node:test";
import assert from "node:assert/strict";
import { witnessedEvent } from "../../custom_components/homelife/frontend/resident-thought.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { ViewerVisit } from "../../custom_components/homelife/frontend/viewer-visit.js";
import { chooseViewerResident, viewerGreeting, applyViewerGreeting } from "../../custom_components/homelife/frontend/scene/viewer-greeting.js";
import { resetGestureAxes } from "../../custom_components/homelife/frontend/scene/resident-gestures.js";
import { SceneCameraRenderMethods } from "../../custom_components/homelife/frontend/scene/camera-render.js";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";

test("continuous half exposure, interrupted gestures, selection and separate screens", () => {
  let calls = 0;
  const renderer = { isSettling: () => false, noticeViewer: () => ++calls };
  const visit = new ViewerVisit("panel", () => {});
  const frame = (time, ready = true) => visit.frame(renderer, ready, false, time);
  visit.ratio = 0.49;
  frame(0);
  visit.ratio = 0.5;
  frame(2000);
  frame(3999, false);
  frame(4000);
  frame(5999);
  assert.equal(calls, 0);
  frame(6000);
  frame(900000);
  visit.hide(910000);
  frame(969999);
  frame(975000);
  assert.equal(calls, 1);
  visit.hide(980000);
  frame(1040000);
  frame(1042000);
  assert.equal(calls, 2);
  visit.hide(1050000);
  frame(1110000);
  frame(1112000);
  const other = new ViewerVisit("panel", () => {});
  other.frame(renderer, true, false, 1);
  other.consume(20);
  other.frame(renderer, true, false, 3000);
  assert.equal(calls, 2);
});

test("reload retains timestamps and a missed chance is never polled again", (t) => {
  const data = new Map();
  globalThis.sessionStorage = { setItem: (k, v) => data.set(k, v), getItem: k => data.get(k) };
  t.after(() => { delete globalThis.sessionStorage; });
  let calls = 0;
  const renderer = { isSettling: () => false, noticeViewer: () => { calls++; return false; } };
  for (const start of [0, 4000]) {
    const visit = new ViewerVisit("card", () => {});
    visit.frame(renderer, true, true, start);
    visit.frame(renderer, true, true, start + 2000);
  }
  assert.equal(calls, 1);
});

function resident(x = 0) {
  const group = new THREE.Group();
  group.position.x = x;
  const eyes = [-0.04, 0.04].map(offset => {
    const mesh = new THREE.Group();
    mesh.position.x = offset;
    group.add(mesh);
    return { mesh, baseScaleY: 1 };
  });
  group.userData.rig = { eyes, head: new THREE.Group(), arms: [new THREE.Group(), new THREE.Group()] };
  group.add(group.userData.rig.head);
  return { group, activity: "sit", sitting: true };
}

test("projection rejects backs, busy residents, opaque blockers and offscreen faces", () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.z = 4;
  camera.updateMatrixWorld();
  const center = resident(), side = resident(1);
  const residentGroups = new Map([["center", center], ["side", side]]);
  scene.add(center.group, side.group);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1, 0.1), new THREE.MeshBasicMaterial());
  wall.position.z = 2;
  scene.add(wall);
  const pick = (lastViewerId) => {
    scene.updateMatrixWorld();
    return chooseViewerResident({ scene, camera, residentGroups, lastViewerId })?.id;
  };
  assert.equal(pick(), "side");
  side.group.rotation.y = Math.PI;
  assert.equal(pick(), undefined);
  side.group.rotation.y = 0;
  side.group.position.x = 8;
  assert.equal(pick(), undefined);
  wall.visible = false;
  assert.equal(pick(), "center");
  side.group.position.x = 1;
  assert.equal(pick("center"), "side");
  for (const state of [{ sleeping: true }, { activity: "nap" }, { walk: {} }, { reaction: "play" }, { activity: "cook" }]) {
    residentGroups.set("center", { ...center, ...state });
    assert.equal(pick(), "side");
  }
});

test("wave draw, occupied hands, reduced motion and reaction priority", t => {
  const random = t.mock.method(Math, "random", () => 0);
  const camera = { position: new THREE.Vector3(1, 2, -4) };
  function pose(options, properties = {}) {
    const info = Object.assign(resident(), properties);
    const greeting = viewerGreeting("a", info, 0, options);
    applyViewerGreeting(info, greeting, camera, greeting.duration / 2, !options.reduced);
    return info.group.userData.rig;
  }
  const auto = { automatic: true };
  const rig = pose(auto);
  assert.equal(rig.arms[1].rotation.x, -1.35);
  assert.ok(Math.abs(rig.head.rotation.y) <= 0.72);
  resetGestureAxes(rig);
  assert.equal(rig.arms[1].rotation.z, 0);
  assert.equal(pose({ ...auto, card: true }).arms[1].rotation.x, 0);
  assert.equal(pose({}, { activity: "read" }).arms[1].rotation.x, 0);
  assert.equal(pose({}, { reaction: "play" }).head.rotation.x, 0);
  assert.equal(pose({}, { sleeping: true }).head.rotation.x, 0);
  const reduced = pose({ reduced: true });
  assert.equal(reduced.head.rotation.y, 0);
  assert.ok(reduced.eyes[0].mesh.scale.y < 1);
  random.mock.mockImplementation(() => 0.9);
  assert.equal(pose(auto).arms[1].rotation.x, 0);
  assert.equal(pose({}).arms[1].rotation.x, -2.35);
});

test("selection interrupts automatic greeting, repeated selection only blinks", () => {
  const renderer = new SceneCameraRenderMethods();
  renderer.residentGroups = new Map([["a", resident()]]);
  renderer.viewerGreeting = { automatic: true };
  renderer.focusResident("a", () => {});
  assert.equal(renderer.viewerGreeting, null);
  renderer.greetResident("a");
  assert.equal(renderer.viewerGreeting.repeat, false);
  renderer.greetResident("a");
  assert.equal(renderer.viewerGreeting.repeat, true);
  renderer.focusResident(null);
  assert.equal(renderer.viewerGreeting, null);
});

test("both the hidden interval and automatic cooldown must pass on return", () => {
  const renderer = { isSettling: () => false, noticeViewer: () => true };
  const visit = new ViewerVisit("panel", () => {});
  visit.frame(renderer, true, false, 0);
  visit.frame(renderer, true, false, 2000);
  assert.equal(visit.last, 2000);
  visit.hide(500000);
  visit.frame(renderer, true, false, 601999);
  visit.frame(renderer, true, false, 604000);
  assert.equal(visit.last, 2000);
  visit.hide(605000);
  visit.frame(renderer, true, false, 665000);
  visit.frame(renderer, true, false, 667000);
  assert.equal(visit.last, 667000);
});

test("Mori uses leaves and eyes without a head pivot or arms", () => {
  const info = resident();
  const rig = info.group.userData.rig;
  rig.head = null;
  rig.arms = [];
  rig.leaves = [{ mesh: new THREE.Group() }];
  const greeting = viewerGreeting("mori", info, 0);
  applyViewerGreeting(info, greeting, { position: new THREE.Vector3(1, 2, 3) }, 625, true);
  assert.ok(rig.eyes[0].mesh.scale.y < 1);
  assert.ok(Math.abs(rig.leaves[0].mesh.rotation.z) > 0.4);
});

test("only confirmed witnesses describe the current scene or remember it after departure", () => {
  for (const kind of ["bird", "parcel", "paper", "rainbow", "ball"]) {
    const member = { id: "a", activity: "rest" };
    const scene = { id: "s", kind, started: 5, ends: 20, witnesses: { a: 10, b: 18 } };
    const room = { event_time: 15, events: { active: [scene], recent: { a: { id: "s", kind, at: 10 } } } };
    for (const copy of [messages.ko, messages.en]) {
      assert.ok(copy["seeing_" + kind] && copy["saw_" + kind]);
      assert.notEqual(copy["seeing_" + kind], copy["saw_" + kind]);
    }
    assert.equal(witnessedEvent(member, room).live, true);
    assert.equal(witnessedEvent({ id: "b" }, room), null);
    assert.equal(witnessedEvent({ id: "c", event_id: "s" }, room), null);
    assert.equal(witnessedEvent({ ...member, activity: "sleep" }, room), null);
    assert.equal(witnessedEvent({ ...member, player: { reaction: "greet" } }, room), null);
    room.events.active = [];
    assert.deepEqual(witnessedEvent(member, room), room.events.recent.a);
    room.events.recent = {};
    assert.equal(witnessedEvent(member, room), null);
  }
});

test("a direct greeting shifts from camera to visible bird only with free hands", () => {
  const bird = new THREE.Group();
  new THREE.Group().add(bird);
  bird.position.set(-2, 0, 1);
  function look(progress, options = {}, busy = false) {
    const info = resident();
    info.greetingBird = bird;
    const rig = info.group.userData.rig;
    rig.book = busy;
    const greeting = viewerGreeting("a", info, 0, options);
    applyViewerGreeting(info, greeting, { position: new THREE.Vector3(2, 1, 1) }, greeting.duration * progress, true);
    return rig.head.rotation.y;
  }
  assert.ok(look(.25) > 0 && look(.72) < 0);
  assert.ok(look(.72, { automatic: true }) > 0 && look(.72, {}, true) > 0);
  bird.visible = false;
  assert.ok(look(.72) > 0);
});
