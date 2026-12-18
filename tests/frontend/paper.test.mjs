import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { animatePaper, syncPaper } from "../../custom_components/homelife/frontend/scene/paper.js";

test("a note joins mid-flight, lands and returns on the shared clock", () => {
  const scene = {
    spacesById: new Map([["home", { x: 3, y: 2, width: 3, height: 3 }]]),
    worldOrigin: { cx: 2, cz: 2 }, houseRoot: new THREE.Group(), eventClock: 100,
    _tagPick(group, pick) { group.userData.pick = pick; },
  };
  const data = { id: "n", kind: "paper", target: "d", room: "home", started: 100, ends: 700, offset: [1.5, 2.09], seed: 3 };
  const room = { apartment: { furniture: [{ id: "d", room_id: "home", x: 50, y: 50 }] }, events: { active: [data] } };
  syncPaper(scene, room);
  const { group } = scene.paper;
  assert.equal(group.userData.pick.type, "paper");
  animatePaper(scene, 2500, true);
  assert.ok(group.position.y > .3 && group.position.z < 2.09);
  animatePaper(scene, 2500, false);
  assert.deepEqual(group.position.toArray(), [2.5, .016, 2.09]);
  animatePaper(scene, 9000, true);
  assert.equal(group.position.z, 2.09);
  Object.assign(data, { phase: "returning", ends: 123 });
  syncPaper(scene, room);
  animatePaper(scene, 22500, true);
  assert.ok(group.position.y > .5 && group.position.z < 1.8);
  animatePaper(scene, 23000, true);
  assert.ok(!group.visible);
  let disposed = 0;
  group.children[0].geometry.addEventListener("dispose", () => disposed++);
  room.apartment.furniture = [];
  syncPaper(scene, room);
  assert.ok(!scene.paper && !group.parent && disposed === 1);
});
