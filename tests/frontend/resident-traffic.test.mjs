import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { residentRadius, RESIDENT_GAP, residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";

function scene() {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  const home = { id: "home", x: 0, y: 0, width: 5, height: 5 };
  Object.assign(renderer, {
    worldOrigin: { cx: 2.5, cz: 2.5 }, spacesById: new Map([["home", home]]),
    residentRoot: new THREE.Group(), residentGroups: new Map(), residentVisuals: new Map(),
    renderer: { shadowMap: {} }, animatedTails: [], sharedMaterials: new Set(),
    _buildCharacterGroup(kind, color, x, z, sitting, sleeping, book, parent) {
      const group = new THREE.Group();
      parent.add(group);
      return { group, baseY: 0, baseScale: 1, sleeping, sleepTilt: 0 };
    },
  });
  const publish = (...spots) => renderer.setResidents({id: "home", apartment: {
    spaces: [home], furniture: [], residents: spots.map(([x, y, kind = "person_casual"], i) =>
      ({id: String(i), kind, activity: "rest", x, y, current_room_id: "home"})),
  }});
  return {renderer, publish};
}

function simulate(start, goals, dt = 1/30) {
  const {renderer, publish} = scene();
  publish(...start);
  publish(...goals);
  const [a,b] = renderer.residentGroups.values();
  const minimum = residentRadius(a.residentKind) + residentRadius(b.residentKind) + RESIDENT_GAP;
  for (let frame = 0; frame < 900 && (a.walk || b.walk); ++frame) {
    for (const who of [a,b]) {
      renderer.advanceResidentWalk(who, dt, true);
      const dx = a.group.position.x - b.group.position.x;
      const dz = a.group.position.z - b.group.position.z;
      assert.ok(Math.hypot(dx,dz) >= minimum - 1e-8, "overlap at " + frame);
    }
  }
  for (const [i, who] of [a,b].entries()) {
    assert.ok(!who.walk, "resident stranded " + i);
    assert.ok(Math.hypot(who.group.position.x + 2.5 - goals[i][0]/20,
      who.group.position.z + 2.5 - goals[i][1]/20) < 1e-6);
  }
}

test("intersecting walks and a head-on swap finish without overlap", () => {
  simulate([[10,50],[50,10]],[[90,50],[50,90]]);
  simulate([[10,50],[90,50]],[[90,50],[10,50]]);
});

test("a long frame cannot skip over a stationary fox", () => {
  simulate([[10,50],[50,50,"fox"]],[[90,50],[50,50,"fox"]], 5);
});

test("different requested targets cannot snap to the same reachable floor", () => {
  const {renderer,publish} = scene();
  publish([95,84],[92,84,"cat"]);
  const [a,b] = renderer.residentGroups.values();
  assert.ok(a.group.position.distanceTo(b.group.position) >= 0.52 - 1e-8);
  const space = {id:"home",x:0,y:0,width:1,height:1};
  const goal = {roomId:"home",x:0.5,y:0.5};
  assert.equal(residentRoute({spaces:[space]},null,goal,{reserved:[{...goal,radius:0.25}]}),null);
});

test("two residents approaching a single doorway pass one at a time", () => {
  const {renderer} = scene();
  const spaces = [{id:"a",x:0,y:0,width:3,height:3},{id:"b",x:3,y:0,width:3,height:3}];
  renderer.spacesById = new Map(spaces.map(s => [s.id,s]));
  const publish = (ids) => renderer.setResidents({id:"a",apartment:{
    spaces, doors:[{x:3,y:1.5,rooms:["a","b"]}], furniture:[],
    residents: ids.map((id,i) => ({id,kind:"person_casual",activity:"rest",x:50,y:50,current_room_id:spaces[i].id})),
  }});
  publish(["one","two"]);
  publish(["two","one"]);
  const [one,two] = renderer.residentGroups.values();
  for (let i=0; i<600 && (one.walk||two.walk); ++i) {
    for (const who of [one,two]) {
      renderer.advanceResidentWalk(who, 1/30, true);
      assert.ok(one.group.position.distanceTo(two.group.position) >= 0.5 - 1e-8);
    }
  }
  assert.ok(!one.walk && !two.walk);
  assert.deepEqual([one.currentRoomId,two.currentRoomId],["b","a"]);
});

test("paired pet poses can finish their last approach to a shared cushion", () => {
  const {renderer, publish} = scene();
  publish([50,15,"dog"], [50,85]);
  const group = new THREE.Group();
  const dog = {x:0, y:0, z:0, yaw:0};
  group.userData.residentAnchor = dog;
  group.userData.residentSeats = [dog, {x:0.11, y:0, z:0.28, yaw:Math.PI}];
  renderer.furnitureGroups = new Map([["pad", {group}]]);
  renderer.setResidents({id:"home", apartment:{
    spaces:[...renderer.spacesById.values()],
    furniture:[{id:"pad", room_id:"home", kind:"dog_cushion", x:50, y:50}],
    furniture_sizes:{dog_cushion:[22,20]},
    residents:["dog","person_casual"].map((kind,i) => ({
      id:String(i), kind, activity:"play", current_room_id:"home", x:50, y:50,
      furniture_kind:"dog_cushion", furniture_id:"pad", pet_step:"pet", pet_partner_id:String(1-i),
    })),
  }});
  const pair = [...renderer.residentGroups.values()];
  for (let i=0; i<900 && pair.some(who=>who.walk); i++) {
    for (const who of pair) renderer.advanceResidentWalk(who, 1/30, true);
  }
  assert.equal(pair.length,2);
  for (const who of pair) {
    assert.ok(!who.walk);
    assert.equal(who.furnitureId,"pad");
  }
});
