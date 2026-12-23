import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { syncWindowEvents } from "../../custom_components/homelife/frontend/scene/window-events.js";
import { syncPlushes } from "../../custom_components/homelife/frontend/scene/plush.js";

test("the visit seed selects a long-tailed magpie consistently across screens", () => {
  function visit(seed) {
    const window = { group: new THREE.Group(), interiorSign: 1, sillH: .5 };
    const scene = { openingGroups: new Map([["w", window]]), _tagPick() {} };
    syncWindowEvents(scene, { events: { active: [{ kind: "bird", id: "v", target: "w", seed }] } });
    const bird = scene.windowEvents.get("birdv");
    return { magpie: bird.magpie, tail: new THREE.Box3().setFromObject(bird.group).min.z };
  }
  const magpie = visit(12);
  assert.deepEqual(visit(12), magpie);
  assert.ok(magpie.magpie && [13, 14, 15].every(seed => {
    const other = visit(seed);
    return !other.magpie && other.tail > magpie.tail + .08;
  }));
});

test("a plush stays in its room and passes to one sleeper at a time", () => {
  const residents = ["b", "a", "c"].map(id => ({
    id, kind: "person_casual", current_room_id: id === "c" ? "other" : "home",
    activity: id === "b" ? "nap" : "sleep", furniture_id: id,
  }));
  const toy = { id: "t", room_id: "home", kind: "tiger_plush" };
  const home = new THREE.Group();
  const scene = {
    _stdMat: color => new THREE.MeshStandardMaterial({ color }),
    furnitureGroups: new Map([["t", { group: { userData: { plush: home } } }]]),
    residentGroups: new Map(residents.map(({ id }) => [id, {
      furnitureId: id, group: { userData: { rig: { quilt: new THREE.Group() } } },
    }])),
  };
  function holders() {
    syncPlushes(scene, { residents, furniture: [toy] });
    return residents.filter(({ id }) => scene.residentGroups.get(id).group.userData.rig.plush?.visible)
      .map(({ id }) => id);
  }
  assert.deepEqual(holders(), ["a"]);
  assert.equal(home.visible, false);
  residents.reverse();
  assert.deepEqual(holders(), ["a"]);
  residents[1].activity = "rest";
  assert.deepEqual(holders(), ["b"]);
  toy.room_id = "other";
  assert.deepEqual(holders(), ["c"]);
  residents[0].activity = "rest";
  assert.deepEqual(holders(), []);
  assert.equal(home.visible, true);
});

test("a bear and a tiger share the sleepers of a room and the toy in the arms follows the kind", () => {
  const sleeper = { id: "a", kind: "person_casual", current_room_id: "home", activity: "sleep", furniture_id: "bed" };
  const homes = { bear: new THREE.Group(), tiger: new THREE.Group() }, rig = { quilt: new THREE.Group() };
  const scene = {
    _stdMat: color => new THREE.MeshStandardMaterial({ color }),
    furnitureGroups: new Map(Object.entries(homes).map(([id, plush]) => [id, { group: { userData: { plush } } }])),
    residentGroups: new Map([["a", { furnitureId: "bed", group: { userData: { rig } } }]]),
  };
  const furniture = [{ id: "tiger", room_id: "home", kind: "tiger_plush" }, { id: "bear", room_id: "home", kind: "teddy_bear" }];
  const night = (items) => {
    syncPlushes(scene, { residents: [sleeper], furniture: items });
    assert.equal(rig.quilt.children.filter(toy => toy.visible).length, 1);
    return rig.plush;
  };
  const bear = night(furniture);
  assert.deepEqual([homes.bear.visible, homes.tiger.visible], [false, true]);
  const tiger = night(furniture.slice(0, 1));
  assert.ok(tiger !== bear && !bear.visible && !homes.tiger.visible);
  assert.equal(night(furniture), bear);
  assert.equal(rig.quilt.children.length, 2);
});
