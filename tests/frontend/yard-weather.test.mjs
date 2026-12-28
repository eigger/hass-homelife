import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { residentOutfit, planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";
import { humanPalette } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { equipYardWeather, poseYardWeather, updateYardWeather } from "../../custom_components/homelife/frontend/scene/yard-weather.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";

const member = { id: "a", kind: "person_casual", activity: "play", in_yard: true, yard_step: "rain_walk", x: 20, y: 20 };
function character(step, x = 0) {
  const group = new THREE.Group();
  group.position.x = x;
  group.userData.rig = { arms: [new THREE.Group(), new THREE.Group()], spine: new THREE.Group() };
  equipYardWeather(group, step);
  return { group };
}

test("yard weather selects clothing and refreshes on step or partner changes", () => {
  assert.equal(residentOutfit(member), "raincoat");
  assert.equal(humanPalette(member.kind, "#334455", "raincoat").shirt, "#f4cc3f");
  const thrower = { ...member, yard_step: "snow_throw", yard_peer_id: "b" };
  assert.equal(residentOutfit(thrower), "coat");
  assert.equal(residentOutfit({ ...thrower, in_yard: false }), null);
  let old = planResidentUpdates(new Map(), [member]).next;
  assert.equal(planResidentUpdates(old, [{ ...member, x: 30 }]).changes[0].kind, "move");
  assert.equal(planResidentUpdates(old, [thrower]).changes[0].kind, "rebuild");
  old = planResidentUpdates(new Map(), [thrower]).next;
  assert.equal(planResidentUpdates(old, [{ ...thrower, yard_step: "snow_dodge" }]).changes[0].kind, "rebuild");
  assert.equal(planResidentUpdates(old, [{ ...thrower, yard_peer_id: "c" }]).changes[0].kind, "rebuild");
});

test("umbrella, snow throw and dodge have distinct still poses and moving snow crosses toward the peer", () => {
  const rain = character("rain_walk"), thrower = character("snow_throw"), dodger = character("snow_dodge", 2);
  assert.ok(rain.group.getObjectByName("yard-umbrella"));
  for (const info of [rain, thrower, dodger]) poseYardWeather(info.group.userData.rig, false, 0);
  const poses = [rain, thrower, dodger].map(info => info.group.userData.rig.arms.map(arm => arm.rotation.x));
  assert.equal(new Set(poses.map(JSON.stringify)).size, 3);
  updateYardWeather(thrower, dodger, 0, true);
  const ball = thrower.group.getObjectByName("yard-snowball");
  const from = ball.getWorldPosition(new THREE.Vector3());
  updateYardWeather(thrower, dodger, 1.0, true);
  assert.ok(ball.position.y > 0.48);
  updateYardWeather(thrower, dodger, 1.6, true);
  assert.ok(ball.getWorldPosition(new THREE.Vector3()).distanceTo(dodger.group.position) < from.distanceTo(dodger.group.position));
  updateYardWeather(thrower, dodger, 1.8, true);
  assert.equal(ball.visible, false);
  updateYardWeather(thrower, dodger, 0, false);
  assert.ok(ball.visible);
  const still = ball.position.clone();
  updateYardWeather(thrower, dodger, 10, false);
  assert.deepEqual(ball.position.toArray(), still.toArray());
  updateYardWeather(thrower, null, 0, true);
  assert.equal(ball.visible, false);
});

test("renderer builds and replaces weather props as a pair changes steps", () => {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const space = { id: "yard", kind: "yard", x: 0, y: 0, width: 6, height: 6 };
  Object.assign(ctx, {
    worldOrigin: { cx: 0, cz: 0 }, spacesById: new Map([[space.id, space]]),
    residentRoot: new THREE.Group(), residentGroups: new Map(), residentVisuals: new Map(),
    animatedTails: [], sharedMaterials: new Set(), sharedGeometries: new Set(), renderer: { shadowMap: {} },
    _addShadowBlob() {}, _hitMat: () => new THREE.MeshBasicMaterial({ visible: false }),
  });
  const a = { ...member, current_room_id: "yard", x: 30, y: 50, color: "#8899aa" };
  const b = { ...a, id: "b", x: 70 };
  const show = (residents) => ctx.setResidents({ id: "yard", apartment: { residents, spaces: [space], furniture: [], furniture_sizes: {}, rotations: {}, doors: [], openings: [] } });
  show([a]);
  let info = ctx.residentGroups.get("a"), rig = info.group.userData.rig;
  assert.ok(rig.yardUmbrella);
  applyCharacterMotion(rig, { activity: "play", motion: false });
  const hand = rig.hands[1].getWorldPosition(new THREE.Vector3());
  const shaft = rig.yardUmbrella.children[0].getWorldPosition(new THREE.Vector3());
  assert.ok(Math.hypot(hand.x - shaft.x, hand.z - shaft.z) < 0.01);
  show([{ ...a, yard_step: "snow_throw", yard_peer_id: "b" }, { ...b, yard_step: "snow_dodge", yard_peer_id: "a" }]);
  info = ctx.residentGroups.get("a");
  const peer = ctx.residentGroups.get("b");
  assert.equal(info.yardPeer, "b");
  assert.ok(info.group.userData.rig.yardSnowball);
  assert.equal(peer.group.userData.rig.yardStep, "snow_dodge");
  updateYardWeather(info, peer, 1, true);
  updateYardWeather(peer, info, 1, true);
  const delta = peer.group.position.clone().sub(info.group.position);
  assert.ok(Math.cos(info.group.rotation.y - Math.atan2(delta.x, delta.z)) > 0.99);
  assert.ok(Math.cos(peer.group.rotation.y - Math.atan2(-delta.x, -delta.z)) > 0.99);
});
