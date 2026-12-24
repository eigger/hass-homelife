// ACT-70..73: feelings and reactions of pets, the robot and Mori.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { addYawn, wagTail } from "../../custom_components/homelife/frontend/scene/companion-motion.js";
import { blendPose } from "../../custom_components/homelife/frontend/scene/pose-blend.js";
import { addTongue } from "../../custom_components/homelife/frontend/scene/social-motion.js";
import { FILE, build, poses, same } from "./fixtures/companion-poses.mjs";

const PETS = ["cat", "dog", "dog_shiba", "dog_husky", "fox"];
const PET_ACTS = { hot_rest: ["hot", 8], cold_rest: ["cold", 8], tired_rest: ["tired", 16], chase_vacuum: ["eager", 7], flee_vacuum: ["wary", 8],
  pet_care_gnaw: ["gnaw", 6], pet_care_toss: ["toss", 3.4], pet_care_dig: ["dig", 4], pet_care_cover: ["cover", 5], pet_care_wait_meal: ["wait", 6], pet_care_feed: ["feed", 6],
  pet_care_brushed: ["brushed", 4.2], pet_care_leash_wag: ["walkies", 4], pet_care_leash_sit: ["still", 5],
  pet_gather: ["gather", 4], cat_inspect: ["inspect", 6] };
const ACTS = { hot_rest: ["hot", 7.6], cold_rest: ["cold", 9], tired_rest: ["tired", 10], rest: ["idle", 48], sit: ["sit", 30], shared_win: ["win", 4],
  shared_lose: ["lose", 5], airflow: ["breeze", 10], music: ["groove", 8], vacuum: ["follow", 8], fresh_air: ["inhale", 9], window: ["gaze", 14], warm_hands: ["warm", 8] };
const actsOf = (kind) => (PETS.includes(kind) ? PET_ACTS : ACTS);

function resident(kind) {
  const rig = build(kind);
  addTongue(rig);
  addYawn(rig);
  rig.carePair = true;
  return rig;
}
function act(rig, activity, time, options = {}) {
  applyCharacterMotion(rig, { activity, sitting: activity === "sit", motion: time !== null, time: time ?? 0, ...options });
  return rig;
}
// Everything that moves, eyes apart.
function joints(rig) {
  const pet = rig.petPose, xyz = (v) => [v.x, v.y, v.z];
  return [rig.root.rotation.z, ...(rig.head ? xyz(rig.head.rotation) : []), ...rig.arms.flatMap(({ rotation: r }) => [r.x, r.z]),
    ...rig.legs.flatMap((leg) => [leg.rotation.x, leg.rotation.z, leg.position.y]), ...rig.leaves.map(({ mesh }) => mesh.rotation.z),
    ...(rig.trunk ? [rig.trunk.position.y, ...xyz(rig.trunk.rotation), ...xyz(rig.trunk.scale)] : []),
    ...(pet ? [pet.body.position.y, ...xyz(pet.body.rotation), ...xyz(pet.head.position), ...xyz(pet.head.rotation), pet.tailPivot.rotation.x, ...pet.ears.map((ear) => ear.rotation.x)] : [])];
}
const looks = (rig) => [...joints(rig), ...rig.eyes.flatMap(({ mesh }) => [mesh.scale.y, mesh.position.x]), Number(rig.smile?.visible), Number(rig.tongue?.visible),
  Number(rig.maw?.visible), Number(rig.petPose?.tuckedTail.visible), ...(rig.lamps ?? []).flatMap(({ material, scale }) => [...material.color.toArray(), scale.x])].map((v) => v || 0);
const furthest = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

test("pets, the robot and Mori keep every recorded pose", () => {
  const recorded = JSON.parse(readFileSync(FILE)), now = poses();
  assert.deepEqual(Object.keys(now), Object.keys(recorded));
  assert.deepEqual(Object.keys(now).filter((key) => !same(recorded[key], now[key])), []);
});

test("each feeling moves smoothly through two cycles and leaves nothing behind", () => {
  for (const kind of ["cat", "dog", "fox", "robot", "mori"]) {
    const plain = { rest: looks(act(resident(kind), "groom", 0.2)), walk: looks(act(resident(kind), "groom", 0.2, { walking: true })) };
    for (const [activity, [name, cycle]] of Object.entries(actsOf(kind))) {
      const rig = resident(kind);
      let before = null, first = null, moved = 0;
      for (let time = 0; time < cycle * 2; time += 1 / 60) {
        const now = joints(act(rig, activity, time));
        assert.equal(rig.social, name);
        assert.ok(now.every(Number.isFinite));
        if (before) assert.ok(furthest(now, before) < 0.12, `${kind} ${activity} jumps ${furthest(now, before).toFixed(3)} at ${time.toFixed(2)}`);
        first ??= now;
        moved = Math.max(moved, furthest(now, first));
        before = now;
      }
      assert.ok(moved > 0.09, `${kind} ${activity} moves ${moved.toFixed(3)}`);
      assert.ok(furthest(looks(act(rig, "groom", 0.2)), plain.rest) < 1e-9, `${kind} ${activity} stays behind`);
      act(rig, activity, 2);
      assert.ok(furthest(looks(act(rig, "groom", 0.2, { walking: true })), plain.walk) < 1e-9, `${kind} ${activity} walks off`);
    }
  }
});

test("every act differs from the others, also in the one pose reduced motion holds", () => {
  for (const kind of ["cat", "dog", "robot", "mori"]) {
    const stills = {};
    for (const activity of Object.keys(actsOf(kind))) {
      const still = looks(act(resident(kind), activity, null));
      assert.deepEqual(looks(act(resident(kind), activity, null, { time: 6.3, phase: 1 })), still, `${kind} ${activity}`);
      stills[activity] = still;
    }
    const names = Object.keys(stills);
    for (const a of names) for (const b of names) if (a < b) assert.ok(furthest(stills[a], stills[b]) > 0.05, `${kind}: ${a} looks like ${b}`);
  }
});

test("attention, a greeting, petting and held things keep the ordinary pose", () => {
  const ordinary = (kind, activity, options, change) => {
    const rig = resident(kind);
    change?.(rig);
    assert.equal(act(rig, activity, 2, options).social, null, `${kind} ${activity} ${JSON.stringify(options)}`);
  };
  for (const kind of ["robot", "mori"]) {
    for (const options of [{ quiet: true }, { focused: true }, { arriving: true }, { reaction: "greet" }, { walking: true }, { sleeping: true }]) ordinary(kind, "hot_rest", options);
    ordinary(kind, "rest", {}, (rig) => { rig.prop = new THREE.Group(); });
    ordinary(kind, "rest", { sitting: true });
    ordinary(kind, "sit", { sitting: true }, (rig) => { rig.talking = true; });
  }
  for (const options of [{ focused: true }, { reaction: "pet_cat" }, { walking: true }, { sleeping: true }, { petBedStep: "circle" }, { catTreeStep: "perch" }]) ordinary("cat", "hot_rest", options);
  ordinary("cat", "flee_vacuum", { catTreeStep: "perch" });
});

test("a hot pet pants, a cold one tucks its tail in, a tired one yawns before it lies down", () => {
  for (const kind of PETS) {
    const rig = resident(kind), { head, tuckedTail, tailPivot, body } = rig.petPose;
    act(rig, "hot_rest", 2);
    assert.ok(rig.tongue.visible && head.position.y > 0.17 && body.position.y < -0.03, kind);
    act(rig, "hot_rest", 6);
    assert.ok(!rig.tongue.visible && rig.eyes[0].mesh.scale.y < 0.4 * (rig.eyes[0].baseScaleY ?? 1), kind);
    act(rig, "cold_rest", 1);
    assert.ok(tuckedTail.visible && !tailPivot.visible && head.position.y < 0.16, kind);
    const shiver = new Set(Array.from({ length: 6 }, (_, i) => Math.sign(act(rig, "cold_rest", 1 + i / 24).petPose.body.rotation.z)));
    assert.equal(shiver.size, 2, kind);
    act(rig, "tired_rest", 2);
    assert.ok(rig.maw.visible && head.rotation.x < -0.35, kind);
    act(rig, "tired_rest", 10);
    assert.ok(!rig.maw.visible && !tuckedTail.visible && head.position.y < 0.13, kind);
  }
});

test("a pet's paws and belly stay on the floor in every pose", () => {
  // A resident stands 0.02 above the floor, which is 0.016 in its own units.
  const point = new THREE.Vector3();
  for (const kind of PETS) {
    const rig = resident(kind);
    const skin = [];
    rig.root.traverse((node) => { if (node.isSkinnedMesh) skin.push(node); });
    const lowest = () => {
      rig.root.updateMatrixWorld(true);
      let y = Infinity;
      for (const mesh of skin) {
        mesh.skeleton.update();
        const { count } = mesh.geometry.attributes.position;
        for (let i = 0; i < count; i += 3) y = Math.min(y, mesh.localToWorld(mesh.getVertexPosition(i, point)).y);
      }
      return y;
    };
    for (const [activity, [, cycle]] of Object.entries(PET_ACTS)) for (let time = 0.1; time < cycle; time += cycle / 10) {
      const y = (act(rig, activity, time), lowest());
      assert.ok(y > -0.0145 && y < 0.022, `${kind} ${activity} ${time.toFixed(1)}: ${y.toFixed(3)}`);
    }
    for (const activity of ["chase_vacuum", "flee_vacuum"]) for (let gait = 0; gait < Math.PI * 2; gait += 0.5) {
      const y = (act(rig, activity, 1, { walking: true, gaitPhase: gait }), lowest());
      assert.ok(y > -0.0145 && y < 0.03, `${kind} ${activity} gait ${gait}: ${y.toFixed(3)}`);
    }
  }
});

test("pets run after the robot vacuum or sneak away, then watch it", () => {
  const rig = resident("dog"), { body, head, tailPivot } = rig.petPose;
  const stride = (activity) => {
    const legs = [];
    for (let gait = 0; gait < Math.PI * 2; gait += 0.1) legs.push(act(rig, activity, 1, { walking: true, gaitPhase: gait }).legs.map((leg) => leg.rotation.x));
    return legs;
  };
  const reach = (legs) => Math.max(...legs.map(([x]) => Math.abs(x)));
  const walk = stride("rest"), run = stride("chase_vacuum"), sneak = stride("flee_vacuum");
  assert.ok(reach(run) > reach(walk) * 1.7 && reach(sneak) > reach(walk));
  // A walk moves diagonal legs together, a gallop both front paws.
  assert.ok(walk.every(([a, b]) => Math.abs(a + b) < 1e-9) && run.filter(([a, b]) => a * b > 0).length > run.length * 0.8);
  assert.equal(rig.social, "sneak");
  assert.ok(body.position.y < -0.02 && head.position.y < 0.18 && tailPivot.rotation.x < -1);
  act(rig, "chase_vacuum", 1);
  assert.ok(rig.tailSway[1] > 0.5 && Math.abs(rig.legs[0].rotation.x) < 0.01, "stands and wags");
  act(rig, "chase_vacuum", 5.5);
  assert.ok(rig.legs[0].rotation.x < -1 && body.rotation.x > 0.3, "bows");
  act(rig, "flee_vacuum", 1);
  assert.ok(rig.tailSway[1] < 0.1 && body.position.y < -0.02 && head.rotation.x < 0.2, "crouches and looks ahead");
  // Player petting does not make it forget the vacuum.
  assert.equal(act(rig, "flee_vacuum", 1, { reaction: "pet_dog" }).social, "wary");
  act(rig, "rest", 1);
  assert.equal(rig.tailSway, null);
});

test("a tail changes its wagging without a jump, however late the clock is", () => {
  const tail = { pivot: new THREE.Group(), phase: 0.4 }, dt = 1 / 60;
  const moods = [[4.5, 0.36], [9, 0.5], [10, 0.6], [3, 0.05], [4.5, 0.36], [7, 0.55]];
  let before = null, time = 5000;
  for (const [rate, amount] of moods) for (let i = 0; i < 90; i++, time += dt) {
    wagTail(tail, time, dt, rate, amount);
    const now = tail.pivot.rotation.z;
    if (before !== null) assert.ok(Math.abs(now - before) < 0.12, `${rate} jumps ${now - before}`);
    before = now;
  }
});

test("the robot and Mori follow the robot vacuum's body", () => {
  for (const kind of ["robot", "mori"]) {
    const yaw = [-1, 1].map((x) => {
      const rig = resident(kind), furniture = new THREE.Group(), node = new THREE.Group();
      furniture.add(node);
      node.position.set(x, 0, 0.6);
      furniture.userData.contacts = { top: { node } };
      act(rig, "vacuum", 2, { furniture });
      return (rig.head ?? rig.trunk).rotation.y;
    });
    assert.ok(yaw[0] < -0.5 && yaw[1] > 0.5, `${kind} ${yaw}`);
  }
});

test("the robot's lights belong to one robot and return to green", () => {
  const rig = resident("robot"), other = resident("robot");
  const color = () => rig.lamps.map(({ material }) => material.color.getHexString());
  const seen = new Set(Object.keys(ACTS).map((activity) => { act(rig, activity, null); return color()[0]; }));
  assert.ok(seen.size >= 7, [...seen].join());
  assert.equal(other.lamps[0].material.color.getHexString(), "8ff2be");
  act(rig, "walk", 1, { walking: true });
  assert.deepEqual(color(), ["8ff2be", "8ff2be"]);
});

test("a change between two feelings is blended", () => {
  for (const kind of ["cat", "robot", "mori"]) {
    const rig = resident(kind), names = Object.keys(actsOf(kind));
    let time = 0, before = null;
    for (const activity of [...names, names[0]]) for (let i = 0; i < 40; i++, time += 1 / 60) {
      act(rig, activity, time);
      blendPose(rig, { activity, sitting: activity === "sit" }, time, false);
      const now = joints(rig);
      if (before) assert.ok(furthest(now, before) < 0.32, `${kind} to ${activity} jumps ${furthest(now, before).toFixed(3)}`);
      before = now;
    }
  }
});

test("HA-05 and HA-15 pet gestures move, hold a still pose and release every joint", () => {
  for (const kind of PETS) {
    const rig = resident(kind);
    const rest = looks(act(rig, "rest", null));
    for (const activity of ["pet_welcome", "pet_breeze", "pet_bask", "pet_watch_tv", "pet_groove", "watch_cover", "device_start"]) {
      const still = looks(act(rig, activity, null));
      assert.ok(furthest(still, rest) > 0.1, activity);
      assert.deepEqual(looks(act(rig, activity, 13, {motion: false})), still);
      const start = joints(act(rig, activity, 0));
      assert.ok([0.25, 1, 2.5, 3].some(t => furthest(start, joints(act(rig, activity, t))) > 0.1), activity);
      assert.deepEqual(looks(act(rig, "rest", null)), rest, activity);
    }
  }
});
