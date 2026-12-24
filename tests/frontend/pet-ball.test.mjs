import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { buildClayHuman, buildClayPet } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { handSocket } from "../../custom_components/homelife/frontend/scene/character-rig.js";
import { BODY_SHAPE, HEAD_SHAPE, PLAY_SECONDS, wandSpots } from "../../custom_components/homelife/frontend/scene/cat-play.js";
import { ballWorldPosition, updateBallEffects, BALL_REST } from "../../custom_components/homelife/frontend/scene/pet-ball.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentSeatAnchor } from "../../custom_components/homelife/frontend/resident-seats.js";

// A clay person and a clay cat facing each other across a wand, as the furniture seats them.
function wandPair(group, { apart = .72 } = {}) {
  const built = (kind, x, z, yaw, scale) => {
    const g = new THREE.Group();
    g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: kind === "cat", root: g };
    const ctx = { quality: "low", sharedMaterials: new Set(), animatedTails: [] };
    (kind === "cat" ? buildClayPet : buildClayHuman)(ctx, g, kind, "#c86a4a", kind === "cat" ? 0 : null, 0);
    g.position.set(x, .02, z);
    g.rotation.y = yaw;
    g.scale.setScalar(scale);
    return { group: g, baseY: .02, baseScale: scale, furnitureId: "toy", home: new THREE.Vector3(x, .02, z) };
  };
  const owner = Object.assign(built("person_casual", -.11, .36 - apart, 0, 1.55), { petStep: "wave", petPartner: "cat" });
  const cat = Object.assign(built("cat", 0, .36, Math.PI, 1.25), { petStep: "pounce", petPartner: "owner" });
  const renderer = { furnitureGroups: new Map([["toy", { group }]]), residentGroups: new Map([["owner", owner], ["cat", cat]]) };
  return { renderer, owner, cat };
}

// How deep the feather is in one part of the cat: under 1 is inside the shape grown by the feather.
function depthIn(point, node, shape) {
  const local = node.worldToLocal(point.clone()).sub(new THREE.Vector3(...shape.center));
  return Math.hypot(...shape.radius.map((r, i) => local.getComponent(i) / r));
}

test("the cat looks at the feather, swats it, and the feather never goes into it", () => {
  // .41 is how close the stand seats them at its usual size.
  for (const apart of [.41, .72, .92]) {
    const group = new THREE.Group();
    buildFurnitureModel(context(), group, "cat_wand", .4, .4, {});
    const { lure } = group.userData;
    const { renderer, owner, cat } = wandPair(group, { apart });
    const rig = cat.group.userData.rig, { head, body } = rig.petPose;
    let worstGaze = 0, nearest = 9, sum = 0, count = 0;
    const paws = [9, 9];
    for (let time = 0; time < 2 * PLAY_SECONDS + 1; time += .05) {
      cat.group.position.y = cat.baseY;
      applyCharacterMotion(rig, { activity: "play", residentKind: "cat", time });
      applyCharacterMotion(owner.group.userData.rig, { activity: "play", time });
      updateBallEffects(renderer, time, true);
      cat.group.updateMatrixWorld(true);
      group.updateMatrixWorld(true);
      const feather = lure.getWorldPosition(new THREE.Vector3());
      const toward = feather.clone().sub(head.getWorldPosition(new THREE.Vector3())).normalize();
      const gaze = new THREE.Vector3(0, 0, 1).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion()));
      for (const [node, shape] of [[head, HEAD_SHAPE], [body, BODY_SHAPE]]) {
        nearest = Math.min(nearest, depthIn(feather, node, { center: shape.center, radius: shape.radius.map((r) => r + .01) }));
      }
      assert.ok(Math.hypot(feather.x - owner.group.position.x, feather.z - owner.group.position.z) > .12, `feather in the person at ${apart}`);
      if (time < 1) continue;
      const angle = gaze.angleTo(toward) * 180 / Math.PI;
      worstGaze = Math.max(worstGaze, angle);
      sum += angle;
      count++;
      for (const index of [0, 1]) {
        const leg = rig.legs[index];
        const paw = leg.localToWorld(new THREE.Vector3(0, -.051, .012));
        paws[index] = Math.min(paws[index], paw.distanceTo(feather) / cat.baseScale);
      }
    }
    assert.ok(nearest >= 1, `feather inside the cat at ${apart}: ${nearest.toFixed(2)}`);
    assert.ok(worstGaze < 30 && sum / count < 3, `gaze at ${apart}: worst ${worstGaze.toFixed(0)}, mean ${(sum / count).toFixed(0)}`);
    for (const reach of paws) assert.ok(reach < .05, `paw at ${apart}: ${reach.toFixed(3)}`);
    assert.ok(cat.group.position.distanceTo(owner.group.position) > .24);
  }
});

test("the stick keeps its length in a stand pressed to its footprint", () => {
  for (const apart of [.41, .92]) {
    const group = new THREE.Group();
    buildFurnitureModel(context(), group, "cat_wand", .4, .4, {});
    group.scale.set(.9, 1, .55);
    group.rotation.y = Math.PI / 2;
    const { wand } = group.userData;
    const { renderer, owner, cat } = wandPair(group, { apart });
    const arm = owner.group.userData.rig.arms[1];
    const swung = [];
    for (let time = 0; time < PLAY_SECONDS; time += .05) {
      applyCharacterMotion(cat.group.userData.rig, { activity: "play", residentKind: "cat", time });
      applyCharacterMotion(owner.group.userData.rig, { activity: "play", time });
      updateBallEffects(renderer, time, true);
      group.updateMatrixWorld(true);
      const length = wand.localToWorld(new THREE.Vector3(0, 0, .46)).distanceTo(wand.getWorldPosition(new THREE.Vector3()));
      assert.ok(Math.abs(length - .46) < 1e-6, `stick ${length.toFixed(3)} long at ${apart}, ${time.toFixed(2)}s`);
      swung.push(arm.rotation.x);
    }
    assert.ok(Math.max(...swung) - Math.min(...swung) > .5, "the arm drives the stick");
  }
});

test("a partner without arms is played with all the same", () => {
  const group = new THREE.Group();
  buildFurnitureModel(context(), group, "cat_wand", .4, .4, {});
  const { renderer, owner } = wandPair(group);
  owner.group.userData.rig = { legs: [], arms: [], eyes: [] };
  updateBallEffects(renderer, 0, true);
  updateBallEffects(renderer, 3, true);
  assert.ok(group.userData.wand.position.y > .2);
});

test("the two stand apart on free floor and keep today's places where there is none", () => {
  const space = { id: "room", kind: "living", x: 0, y: 0, width: 4, height: 4 };
  const home = (furniture, more = []) => ({ spaces: [space], doors: [], rotations: {}, openings: [], furniture: [furniture, ...more] });
  const wand = (x, y) => ({ id: "toy", kind: "cat_wand", room_id: "room", x, y });
  for (const turn of [0, 90, 180, 270]) {
    const toy = wand(50, 50), world = home(toy);
    world.rotations.toy = turn;
    const [cat, person] = wandSpots(world, space, toy);
    assert.ok(Math.abs(Math.hypot(cat.x - person.x, cat.y - person.y) - .92) < 1e-9, `${turn}`);
    // Facing each other.
    assert.ok(Math.sin(cat.yaw) * (person.x - cat.x) + Math.cos(cat.yaw) * (person.y - cat.y) > .9);
    assert.ok(Math.sin(person.yaw) * (cat.x - person.x) + Math.cos(person.yaw) * (cat.y - person.y) > .9);
  }
  // Against the far wall: the pair moves along, inside the room.
  const near = wand(50, 93);
  for (const spot of wandSpots(home(near), space, near)) assert.ok(spot.y < 4 - .14 && spot.x > 0);
  // A passage no wider than the stand.
  const toy = wand(50, 50);
  const narrow = { ...space, y: 1.7, height: .6 };
  assert.equal(wandSpots({ ...home(toy), spaces: [narrow] }, narrow, toy), null);
});

test("reduced motion holds both still with the cat looking at the feather", () => {
  const group = new THREE.Group();
  buildFurnitureModel(context(), group, "cat_wand", .4, .4, {});
  const { renderer, cat } = wandPair(group);
  const rig = cat.group.userData.rig;
  const seen = [];
  for (const time of [0, 7]) {
    applyCharacterMotion(rig, { activity: "play", residentKind: "cat", motion: false });
    updateBallEffects(renderer, time, false);
    cat.group.updateMatrixWorld(true);
    group.updateMatrixWorld(true);
    const feather = group.userData.lure.getWorldPosition(new THREE.Vector3());
    const toward = feather.clone().sub(rig.petPose.head.getWorldPosition(new THREE.Vector3()));
    const gaze = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.petPose.head.getWorldQuaternion(new THREE.Quaternion()));
    assert.ok(gaze.angleTo(toward) < .2);
    seen.push([...feather.toArray(), ...cat.group.position.toArray()]);
  }
  for (const [i, value] of seen[0].entries()) assert.ok(Math.abs(value - seen[1][i]) < 1e-9);
});

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = () => new THREE.MeshStandardMaterial();
  ctx.kit = { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), matStainless: mat(), texBlob: new THREE.Texture() };
  ctx.pool = pool;
  ctx.quality = "balanced";
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = pool.sharedMaterials;
  for (const m of Object.values(ctx.kit)) if (m.isMaterial) ctx.sharedMaterials.add(m);
  return ctx;
}

const pet = () => {
  const head = new THREE.Group();
  head.position.set(0, 0.218, 0.072);
  return {
    pet: true, arms: [], eyes: [], head: null,
    legs: [0, 1, 2, 3].map(() => { const leg = new THREE.Group(); leg.position.y = 0.068; return leg; }),
    petPose: { body: new THREE.Group(), head, tailPivot: new THREE.Group(), tuckedTail: new THREE.Group(), fox: false },
  };
};
const person = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] });
const petKey = (rig) => [
  ...rig.legs.map((leg) => leg.rotation.x), rig.petPose.body.rotation.x,
  rig.petPose.head.rotation.x, rig.petPose.head.position.y,
].map((v) => Math.round(v * 100)).join();
const armKey = (rig) => rig.arms.map((arm) => Math.round(arm.rotation.x * 100)).join();
const pose = (rig, options) => { applyCharacterMotion(rig, { motion: false, activity: "play", ...options }); return rig; };
const STEPS = ["throw", "wait", "chase", "fetch", "roll"];

test("toy ball is in the editor catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.props.includes("pet_ball"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    for (const other of ["pet_bed", "cat_tree", "pet_bowl", "plant", "rug"]) {
      assert.notEqual(furnitureIcon("pet_ball").innerHTML, furnitureIcon(other).innerHTML);
    }
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("pet_ball"));
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    assert.ok(copy.furniture_pet_ball?.trim(), `${lang} name`);
    for (const step of STEPS) {
      for (const field of ["act", "emotion", "thought"]) assert.ok(copy[`${field}_ball_${step}`]?.trim(), `${lang}.${field}_ball_${step}`);
    }
  }
});

test("ball model is a small sphere at rest, with a spot for the pet and one for the person", () => {
  const g = new THREE.Group();
  const built = buildFurnitureModel(context(), g, "pet_ball", 0.18, 0.18, {});
  const bounds = new THREE.Box3().setFromObject(g);
  assert.ok(bounds.max.y < 0.15 && bounds.max.y > 0.08, `size ${bounds.max.y}`);
  assert.ok(g.userData.ballMesh, "the mesh that moves is kept");
  const userData = { residentAnchor: built.residentAnchor, residentSeats: built.residentSeats };
  const petSpot = residentSeatAnchor(userData, 0, false);
  const personSpot = residentSeatAnchor(userData, 1, false);
  assert.ok(personSpot.z > petSpot.z + 0.4 && personSpot.z < 0.8, "the person stands a short step off");
  assert.ok(Math.hypot(personSpot.x - petSpot.x, personSpot.z - petSpot.z) > 0.5, "and not on top of the pet");
  assert.equal(petSpot.y, 0);
});

test("the ball is disposed with its tree", () => {
  const ctx = context();
  const g = new THREE.Group();
  buildFurnitureModel(ctx, g, "pet_ball", 0.18, 0.18, {});
  let geometries = 0;
  g.traverse((node) => node.geometry && !ctx.sharedGeometries.has(node.geometry) && node.geometry.addEventListener("dispose", () => geometries++));
  disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  assert.ok(geometries >= 2, `geometries ${geometries}`);
});

const resident = (x, z, yaw = 0) => {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  return { group, baseScale: 1 };
};

test("the ball follows the step: in the hand, where it lands, in the mouth, nudged ahead", () => {
  const out = new THREE.Vector3();
  const person1 = resident(0, 1);
  const dog = resident(0, -1, Math.PI);
  const hand = ballWorldPosition(out, { thrower: person1, chaser: dog }, 0, false).clone();
  assert.ok(hand.y > 0.7, "in the hand, held up");
  assert.ok(Math.hypot(hand.x - person1.group.position.x, hand.z - person1.group.position.z) < 0.4);
  const mouth = ballWorldPosition(out, { fetcher: dog }, 0, false).clone();
  assert.ok(mouth.y > 0.1 && mouth.y < 0.3 && Math.hypot(mouth.x - dog.group.position.x, mouth.z - dog.group.position.z) < 0.3, "in the dog's mouth");
  const landed = ballWorldPosition(out, { chaser: dog }, 0, false).clone();
  assert.equal(landed.y, BALL_REST);
  const nudged = ballWorldPosition(out, { roller: dog }, 0, false).clone();
  assert.equal(nudged.y, BALL_REST);
  assert.notEqual(nudged.z, dog.group.position.z, "ahead of the pet");
  assert.equal(ballWorldPosition(out, {}, 0, false), null, "nothing: it lies at home");
  // With motion the throw is a flight: held, then an arc, then landed.
  const arc = [0.2, 1.0, 1.6, 2.3].map((time) => ballWorldPosition(out, { thrower: person1, chaser: dog }, time, true).clone());
  assert.ok(arc[0].y > 0.7 && arc[1].y > BALL_REST && arc[3].y < 0.1, arc.map((p) => p.y).join());
});

test("updateBallEffects moves only the mesh inside the furniture group and puts it back", () => {
  const g = new THREE.Group();
  g.position.set(2, 0, 3);
  buildFurnitureModel(context(), g, "pet_ball", 0.18, 0.18, {});
  const renderer = { furnitureGroups: new Map([["b", { group: g }]]), residentGroups: new Map() };
  const dog = { ...resident(2.5, 3), ballId: "b", ballStep: "fetch" };
  renderer.residentGroups.set("d", dog);
  updateBallEffects(renderer, 0, false);
  assert.ok(g.userData.ballMesh.position.y > 0.1 && Math.abs(g.userData.ballMesh.position.x) < 1);
  assert.deepEqual([g.position.x, g.position.z], [2, 3], "the furniture stays put");
  dog.ballStep = null;
  updateBallEffects(renderer, 0, false);
  assert.deepEqual(g.userData.ballMesh.position.toArray(), [0, BALL_REST, 0]);
});

test("the pet poses chase, fetch and roll are distinct, even with reduced motion", () => {
  const keys = {
    chase: petKey(pose(pet(), { ballStep: "chase" })),
    fetch: petKey(pose(pet(), { ballStep: "fetch" })),
    roll: petKey(pose(pet(), { ballStep: "roll" })),
    idle: petKey(pose(pet(), {})),
  };
  assert.equal(new Set(Object.values(keys)).size, 4, JSON.stringify(keys));
  const chase = pose(pet(), { ballStep: "chase" });
  assert.ok(chase.legs[0].rotation.x < -0.5 && chase.legs[2].rotation.x > 0.5, "legs stretched fore and aft");
  const fetch = pose(pet(), { ballStep: "fetch" });
  assert.ok(fetch.petPose.head.rotation.x < 0 && fetch.petPose.head.position.y > 0.218, "head high, ball in the mouth");
  const roll = pose(pet(), { ballStep: "roll" });
  assert.ok(roll.petPose.head.rotation.x > 0.5 && roll.petPose.head.position.y < 0.218, "nose down at the ball");
});

test("the person's throwing arm and waiting hand are distinct from each other and from play", () => {
  const keys = {
    throw: armKey(pose(person(), { ballStep: "throw" })),
    wait: armKey(pose(person(), { ballStep: "wait" })),
    play: armKey(pose(person(), {})),
  };
  assert.equal(new Set(Object.values(keys)).size, 3, JSON.stringify(keys));
  assert.ok(pose(person(), { ballStep: "throw" }).arms[1].rotation.x < -1.8, "arm raised over the shoulder");
  const swings = [0, 0.2, 0.4, 0.6].map((time) => {
    const rig = person();
    applyCharacterMotion(rig, { motion: true, time, activity: "play", ballStep: "throw" });
    return rig.arms[1].rotation.x;
  });
  assert.ok(Math.max(...swings) - Math.min(...swings) > 0.3, swings.join());
});

test("ball steps never pose a walking, focused or sleeping resident, a person is not posed as a pet", () => {
  for (const options of [{ walking: true }, { focused: true }, { sleeping: true }]) {
    for (const step of ["chase", "fetch", "roll"]) {
      const rig = pet();
      applyCharacterMotion(rig, { activity: "play", ballStep: step, motion: false, ...options });
      assert.equal(rig.petPose.body.rotation.x, 0, JSON.stringify([options, step]));
    }
  }
  assert.doesNotThrow(() => applyCharacterMotion(person(), { activity: "play", ballStep: "chase", motion: false }));
  assert.equal(pose(person(), { ballStep: "chase" }).legs[0].rotation.x, 0);
  const rig = pose(pet(), { ballStep: "roll" });
  pose(rig, {});
  assert.equal(petKey(rig), petKey(pose(pet(), {})), "back to the standing pose");
});

test("labels and thoughts name each step and steps rebuild the resident", () => {
  for (const step of STEPS) {
    assert.equal(residentActivityKey({ activity: "play", ball_step: step }), `act_ball_${step}`);
    assert.equal(residentThought({ activity: "play", ball_step: step, needs: { energy: 10, hunger: 90, fun: 90 } }), `ball_${step}`);
  }
  assert.equal(residentActivityKey({ activity: "play" }), "act_play");
  const dog = { id: "d", kind: "dog", color: "#fff", activity: "play", furniture_id: "b", furniture_kind: "pet_ball", ball_step: "chase", current_room_id: "home", x: 1, y: 1 };
  const first = planResidentUpdates(new Map(), [dog]);
  assert.equal(planResidentUpdates(first.next, [dog]).changes.length, 0);
  assert.equal(planResidentUpdates(first.next, [{ ...dog, ball_step: "fetch" }]).changes[0].kind, "rebuild");
});

test("the sofa visit follows server time through arrival and timeout on a rotated ball", (t) => {
  const g = new THREE.Group();
  g.position.set(2, 0, 3);
  g.rotation.y = Math.PI / 2;
  buildFurnitureModel(context(), g, "pet_ball", .18, .18, {});
  const renderer = {
    eventClock: 100, furnitureGroups: new Map([["b", { group: g }]]), residentGroups: new Map(),
    worldOrigin: { cx: 2, cz: 1 }, spacesById: new Map([["den", { x: 3, y: 1 }]]),
    sofaBall: { room: "den", target: "b", offset: [1, 1], started: 100, ends: 400 },
  };
  let seconds = 0;
  t.mock.method(performance, "now", () => seconds * 1000);
  for (const [elapsed, z] of [[0, 3], [2.5, 2], [5, 1], [200, 1], [298.5, 2], [300, 3]]) {
    seconds = elapsed;
    updateBallEffects(renderer, seconds, true);
    const location = g.userData.ballMesh.getWorldPosition(new THREE.Vector3());
    assert.ok(location.distanceTo(new THREE.Vector3(2, BALL_REST, z)) < .0001);
  }
});

test("wand waits for both partners, follows the hand, then returns on interruption", () => {
  const group = new THREE.Group();
  buildFurnitureModel(context(), group, "cat_wand", .4, .4, {});
  const { wand, lure } = group.userData;
  const rest = lure.position.clone();
  const { renderer, owner, cat } = wandPair(group);
  cat.walk = true;
  updateBallEffects(renderer, 0, true);
  assert.equal(wand.position.y, .035);
  cat.walk = false;
  updateBallEffects(renderer, 0, true);
  updateBallEffects(renderer, 3, true);
  const socket = handSocket(owner.group.userData.rig, 1);
  socket.updateWorldMatrix(true, false);
  const held = group.worldToLocal(socket.localToWorld(new THREE.Vector3(0, 0, .003)));
  assert.ok(wand.position.distanceTo(held) < 1e-6, "the hand stays on the handle");
  assert.ok(lure.position.distanceTo(rest) > .05);
  assert.ok(wand.position.y > .2, `held in the hand: ${wand.position.y}`);
  assert.ok(cat.group.position.distanceTo(cat.home) > .05, "the cat goes after the feather");
  cat.petPartner = "other";
  updateBallEffects(renderer, 3.05, true);
  assert.equal(wand.position.y, .035);
  assert.ok(lure.position.distanceTo(rest) < 1e-6);
  for (let time = 3.1; time < 4.5; time += .05) updateBallEffects(renderer, time, true);
  assert.equal(cat.playShift, null, "the cat is back on its place");
  assert.ok(Math.hypot(cat.group.position.x - cat.home.x, cat.group.position.z - cat.home.z) < 1e-9);
  assert.ok(Math.abs(cat.group.rotation.y - Math.PI) < 1e-9);
});
