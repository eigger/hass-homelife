import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { cameraShots, chooseShot } from "../../custom_components/homelife/frontend/view/auto-camera.js";
import { SceneCameraRenderMethods } from "../../custom_components/homelife/frontend/scene/camera-render.js";

function fixture() {
  const floor = new THREE.Group();
  floor.userData.roomId = "A";
  const group = new THREE.Group();
  const bird = new THREE.Group();
  group.add(bird);
  const residents = ["a", "b", "c"].map(id => ({ id, current_room_id: "A", event_id: "v" }));
  const event = { id: "v", kind: "bird", room: "A", target: "win", started: 99, ends: 120 };
  const room = { apartment: { residents }, events: { active: [event] } };
  const scene = {
    interactiveFloors: [floor], expressionClock: 100,
    residentGroups: new Map(residents.map(r => [r.id, { group: new THREE.Group(), currentRoomId: "A" }])),
    openingGroups: new Map([["win", { group, axis: "horizontal", interiorSign: 1, sillH: .6 }]]),
    windowEvents: new Map([["birdv", { group: bird }]]), furnitureGroups: new Map(),
  };
  return { scene, room, residents, event, group, shots: (now = 0) => cameraShots(scene, room, now, 2000) };
}

test("one bird and three viewers share one shot, with the look target inside the window", () => {
  const { scene, group, shots, event } = fixture();
  assert.deepEqual(shots().map(s => [s.key, s.groups.length]), [["event/v", 4]]);
  assert.ok(shots()[0].anchor.z > 0);
  const win = scene.openingGroups.get("win");
  win.axis = "vertical";
  group.rotation.y = -Math.PI / 2;
  assert.equal(shots()[0].angle, -Math.PI / 2);
  assert.ok(shots()[0].anchor.x < 0);
  assert.equal(shots(18000).length, 0);
  group.scale.y = .15;
  assert.equal(shots().length, 0);
  group.scale.y = 1;
  group.visible = false;
  assert.equal(shots().length, 0);
  group.visible = true;
  event.room = "gone";
  assert.equal(shots().length, 0);
  event.room = "A";
  scene.windowEvents.clear();
  assert.equal(shots().length, 0);
});

test("work, event, conversation and sleep use live models and stable causes", () => {
  const { room, scene, residents, shots } = fixture();
  for (const member of residents) delete member.event_id;
  residents[0].social_peer_id = "b";
  residents[1].social_peer_id = "a";
  residents[2].activity = "sleep";
  scene.residentGroups.get("c").work = { id: "w", created_at: 100 };
  assert.deepEqual(shots().map(s => s.key), ["work/w", "event/v", "talk/a/b", "room/A"]);
  assert.equal(shots(450)[0].key, "event/v");
  room.events.active = [];
  scene.residentGroups.get("b").walk = {};
  assert.deepEqual(shots(2500).map(s => s.key), ["room/A"]);
  room.apartment.residents = [];
  assert.deepEqual(shots(), []);
});

test("arrival plus 12s dwell, rolling three per minute, 90s reuse and turn boundary", () => {
  const history = [];
  const shots = Array.from("abcd", key => ({ key, rank: 2 }));
  function visit(now) {
    const shot = chooseShot(history, shots, now);
    if (shot) history.push({ key: shot.key, at: now, until: now + 14000 });
    return shot?.key;
  }
  assert.equal(visit(0), "a");
  assert.equal(visit(13999), undefined);
  assert.equal(visit(14000), "b");
  assert.equal(visit(28000), "c");
  assert.equal(visit(59999), undefined);
  assert.equal(visit(60000), "d");
  assert.equal(visit(89999), undefined);
  assert.equal(visit(90000), "a");
  const conversation = [{ key: "talk/a/b", at: 0, until: 14000 }];
  assert.equal(chooseShot(conversation, shots, 14000), undefined);
  assert.equal(chooseShot(conversation, shots, 15000).key, "a");
  assert.equal(chooseShot([], shots, 0, shot => shot.key === "a").key, "b");
});

test("timed interpolation freezes at the actual pose and deleted rooms restore to home", () => {
  const s = Object.assign(new SceneCameraRenderMethods(), {
    cameraMove: { start: 500, duration: 2000, progress: 0, visible: () => true },
    lookTarget: new THREE.Vector3(1, 2, 3), targetLookTarget: new THREE.Vector3(),
    theta: .3, phi: .8, radius: 8, defaultRadius: 15, spacesById: new Map(),
  });
  assert.equal(s._cameraEase(1500, .01), .5);
  s.cameraMove.visible = () => false;
  assert.equal(s._cameraEase(1750, .1), 0);
  assert.equal(s.cameraMove, null);
  assert.deepEqual(s.targetLookTarget, s.lookTarget);
  assert.equal(s.targetRadius, 8);
  s.restorePose({ focusedRoomId: "gone" });
  assert.equal(s.focusedRoomId, null);
  assert.equal(s.targetRadius, 15);
});

test("a parcel and rainbow require corresponding visible models, including in an empty house", () => {
  const { room, scene, shots } = fixture();
  room.apartment.residents = [];
  const parcel = { id: "box", kind: "parcel", room: "A", started: 90, ends: 180 };
  const rainbow = { ...parcel, id: "arc", kind: "rainbow" };
  room.events.active = [parcel, rainbow];
  assert.deepEqual(shots(), []);
  scene.parcel = { data: parcel, group: new THREE.Group() };
  scene.rainbow = new THREE.Group();
  scene.rainbow.userData.event = rainbow;
  assert.deepEqual(shots().map(s => s.key), ["event/box", "event/arc"]);
  const paper = { ...parcel, id: "note", kind: "paper" };
  room.events.active.push(paper);
  scene.paper = { data: paper, group: new THREE.Group(), floorX: 1, floorZ: -2 };
  assert.deepEqual(shots().at(-1).anchor.toArray(), [1, .16, -2]);
  scene.paper.group.visible = false;
  scene.rainbow.visible = false;
  scene.parcel.group.visible = false;
  assert.deepEqual(shots(), []);
});

test("a visible priority scene does not send the camera to an unrelated quiet room", () => {
  const shots = [{ key: "event/v", rank: 2 }, { key: "room/B", rank: 4 }];
  assert.equal(chooseShot([], shots, 0, s => s.key === "event/v"), undefined);
  const history = [{ key: "event/v", at: 0, until: 14000 }];
  assert.equal(chooseShot(history, shots, 15000), undefined);
});
