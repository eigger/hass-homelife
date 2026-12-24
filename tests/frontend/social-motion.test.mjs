// Meals, tea and talk for two, stroking, a pet at its bowl, and feelings (ACT-37..46), and reactions to devices (ACT-47..52): partners take
// turns on one clock, hands stay where they belong, and nothing is left over afterwards.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { plantFeet } from "../../custom_components/homelife/frontend/scene/foot-steps.js";
import { applyResidentGesture, gestureKind } from "../../custom_components/homelife/frontend/scene/resident-gestures.js";
import { addBreath, addTongue, enjoyStroke, linkPartners, mealTogether, strokePoint, teaTogether } from "../../custom_components/homelife/frontend/scene/social-motion.js";

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = () => new THREE.MeshStandardMaterial();
  Object.assign(ctx, {
    kit: { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), matStainless: mat(), matWallCap: mat(), matGlass: mat(), texBlob: new THREE.Texture() },
    pool, quality: "balanced", sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials,
    practicalRequests: [], animatedTails: [], houseRoot: new THREE.Group(), residentRoot: new THREE.Group(),
    furnitureGroups: new Map(), residentGroups: new Map(),
  });
  return ctx;
}

const steps = (from, to, by = 0.1) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));

function resident(ctx, id, kind = "person_casual", extra = {}) {
  const { group } = ctx._buildCharacterGroup(kind, "#6c92b8", 0, 0, Boolean(extra.sitting));
  ctx.residentRoot.add(group);
  const info = { group, activity: "rest", idlePhase: 0, walk: null, residentKind: kind, ...extra };
  ctx.residentGroups.set(id, info);
  return info;
}
function act(info, activity, time, options = {}) {
  applyCharacterMotion(info.group.userData.rig, { activity, sitting: info.sitting, motion: time !== null, time: time ?? 0, phase: info.idlePhase, ...options });
  info.group.updateMatrixWorld(true);
  return info.group.userData.rig;
}
// Every joint of a clay person, for comparing poses.
const joints = (rig) => [rig.head, rig.spine, rig.pelvis, ...rig.arms, ...rig.elbows, ...rig.legs, ...rig.knees]
  .flatMap((node) => [node.rotation.x, node.rotation.y, node.rotation.z, ...node.position.toArray()]);
const furthest = (a, b) => Math.max(...a.map((value, i) => Math.abs(value - b[i])));

function pair(step, phases = [1.3, 4.1]) {
  const ctx = context();
  const infos = ["a", "b"].map((id, i) => resident(ctx, id, "person_casual",
    { sharedPeer: i ? "a" : "b", sharedId: "t", sharedStep: step, idlePhase: phases[i] }));
  linkPartners(ctx.residentGroups);
  return { ctx, infos, rigs: infos.map((info) => info.group.userData.rig) };
}

test("two at a meal eat, then rest their spoons and talk in turn on one clock", () => {
  const { rigs } = pair("meal");
  assert.deepEqual(rigs.map((rig) => rig.pairRole), [0, 1]);
  assert.equal(rigs[0].pairPhase, rigs[1].pairPhase);
  const speakers = new Set();
  const bites = [0, 0];
  for (const time of steps(0, 48)) {
    const [a, b] = rigs.map((rig) => ({ ...mealTogether(rig, time) }));
    assert.equal(a.talk, b.talk);
    assert.notEqual(a.speaking, b.speaking);
    if (a.talk > 0.5) speakers.add(a.speaking ? "a" : "b");
    if (a.talk) assert.deepEqual([a.bite, b.bite], [null, null]);
    if (a.bite !== null) bites[0]++;
    if (b.bite !== null) bites[1]++;
  }
  assert.deepEqual([...speakers].sort(), ["a", "b"]);
  assert.ok(bites[0] > 100 && bites[1] > 100);
});

test("two at tea raise the cups together and never sip together", () => {
  const { rigs } = pair("tea");
  const sips = [0, 0];
  let toast = 0;
  for (const time of steps(0, 32)) {
    const [a, b] = rigs.map((rig) => ({ ...teaTogether(rig, time) }));
    assert.equal(a.toast, b.toast);
    toast = Math.max(toast, a.toast);
    if (a.toast) assert.equal(a.reach + b.reach, 0);
    assert.ok(!(a.name === "sip" && b.name === "sip"));
    if (a.name === "sip") sips[0]++;
    if (b.name === "sip") sips[1]++;
  }
  assert.equal(toast, 1);
  assert.ok(sips[0] > 20 && sips[1] > 20);
});

test("partners count only while both are settled and name each other", () => {
  const { ctx, infos, rigs } = pair("tea");
  const away = [
    [() => { infos[1].walk = {}; }, () => { infos[1].walk = null; }],
    [() => { infos[1].arrivalPose = {}; }, () => { infos[1].arrivalPose = null; }],
    [() => { infos[1].sharedPeer = "c"; }, () => { infos[1].sharedPeer = "a"; }],
    [() => { infos[1].sharedStep = null; }, () => { infos[1].sharedStep = "tea"; }],
    [() => { infos[1].sharedId = "u"; }, () => { infos[1].sharedId = "t"; }],
    [() => ctx.residentGroups.delete("b"), () => ctx.residentGroups.set("b", infos[1])],
  ];
  for (const [leave, back] of away) {
    leave(); linkPartners(ctx.residentGroups);
    assert.equal(rigs[0].pairRole, null);
    back(); linkPartners(ctx.residentGroups);
    assert.equal(rigs[0].pairRole, 0);
  }
});

test("the speaker moves the hands while the listener nods, and they change over", () => {
  const ctx = context();
  const infos = ["a", "b"].map((id, i) => resident(ctx, id, "person_casual", { socialPeer: i ? "a" : "b" }));
  linkPartners(ctx.residentGroups);
  const range = (values) => Math.max(...values) - Math.min(...values);
  for (const line of [true, false]) {
    const [a, b] = infos.map((info, i) => {
      const rig = info.group.userData.rig;
      rig.talking = true;
      rig.lineSpeaker = i === 0 ? line : !line;
      const hands = [], nods = [];
      for (const time of steps(0, 8)) {
        act(info, "rest", time);
        assert.equal(rig.social, "talk");
        hands.push(at(rig.hands[0]).y); nods.push(rig.head.rotation.x);
      }
      return { hands: range(hands), nods: range(nods) };
    });
    const [speaker, listener] = line ? [a, b] : [b, a];
    assert.ok(speaker.hands > 0.06, `speaker ${speaker.hands}`);
    assert.ok(listener.hands < 0.01, `listener ${listener.hands}`);
    assert.ok(listener.nods > 0.12, `nod ${listener.nods}`);
  }
  // Nobody talks to a friend who is still walking, and full hands do not gesture.
  infos[1].walk = {}; linkPartners(ctx.residentGroups);
  const rig = act(infos[0], "rest", 1);
  assert.equal(rig.speaking, null);
  assert.notEqual(rig.social, "talk");
});

test("the stroking hand follows the coat from the head along the back", () => {
  for (const kind of ["dog_shiba", "dog_husky"]) {
    const ctx = context();
    const cushion = ctx._buildFurnitureItem(ctx.houseRoot, "dog_cushion", 0, 0, 0.46, 0.46, true, false);
    const common = { activity: "play", furnitureId: "c" };
    const person = resident(ctx, "p", "person_casual", { ...common, petStep: "stroke", petPartner: "d" });
    const dog = resident(ctx, "d", kind, { ...common, petStep: "nuzzle", petPartner: "p" });
    for (const [info, seat] of [[person, 1], [dog, 0]]) {
      const spot = cushion.userData.residentSeats[seat];
      info.group.position.set(spot.x, spot.y, spot.z);
      info.group.rotation.y = spot.yaw;
    }
    linkPartners(ctx.residentGroups);
    const show = (time) => {
      act(dog, "play", time);
      enjoyStroke(dog.group.userData.rig, time !== null, time ?? 0);
      return act(person, "play", time);
    };
    const travel = [];
    for (const time of [...steps(0.2, 2.6), ...steps(4.4, 6.8)]) {
      const rig = show(time), hand = at(rig.hands[1]);
      const nearest = Math.min(...steps(0, 1, 0.02).map((u) => hand.distanceTo(strokePoint(dog.group, u, 0, new THREE.Vector3()))));
      assert.ok(nearest / rig.root.scale.y < 0.014, `${kind} ${time}: ${nearest / rig.root.scale.y}`);
      assert.ok(rig.spine.rotation.x >= 0.3);
      travel.push(dog.group.worldToLocal(hand).z);
    }
    assert.ok(Math.max(...travel) - Math.min(...travel) > 0.07);
    // Reduced motion rests the hand on the head.
    const still = joints(show(null));
    assert.deepEqual(joints(act(person, "play", null, { time: 9 })), still);
    // The dog walks off: the hand goes back to the ordinary pose.
    dog.walk = {}; linkPartners(ctx.residentGroups);
    assert.equal(act(person, "play", 1).social, null);
    assert.equal(person.group.userData.rig.spine.rotation.x, 0);
  }
});

test("a pet eats, then looks up and licks its muzzle", () => {
  for (const kind of ["cat", "dog_shiba"]) {
    const pet = resident(context(), "c", kind);
    const rig = pet.group.userData.rig;
    addTongue(rig);
    assert.ok(rig.tongue);
    let licks = 0, low = 1, high = 0;
    for (const time of steps(0, 12)) {
      act(pet, "eat_bowl", time);
      const { y } = rig.petPose.head.position;
      low = Math.min(low, y); high = Math.max(high, y);
      if (rig.tongue.visible) { licks++; assert.ok(y > 0.2); }
    }
    assert.ok(high - low > 0.07 && licks > 15);
    act(pet, "eat_bowl", null);
    assert.equal(rig.tongue.visible, false);
    act(pet, "eat_bowl", 4.5); act(pet, "rest", 4.6);
    assert.equal(rig.tongue.visible, false);
  }
});

const DEVICES = { airflow: 10, music: 8, vacuum: 8, fresh_air: 9, window: 14, warm_hands: 8 };
const FEELINGS = { hot_rest: 7.6, cold_rest: 9, tired_rest: 10, rest: 48, shared_win: 4, shared_lose: 5, ...DEVICES };

test("feelings move without jumps for two cycles and leave nothing behind", () => {
  for (const [activity, cycle] of Object.entries(FEELINGS)) {
    const info = resident(context(), "p", "person_casual", { sitting: activity.startsWith("shared_") });
    addBreath(info.group.userData.rig);
    let before = null, moved = 0, breath = 0;
    const first = joints(act(info, activity, 0));
    for (const time of steps(0, cycle * 2, 1 / 60)) {
      const rig = act(info, activity, time), now = joints(rig);
      assert.ok(now.every(Number.isFinite));
      if (before) assert.ok(furthest(now, before) < 0.24, `${activity} jumps ${furthest(now, before)} at ${time}`);
      moved = Math.max(moved, furthest(now, first));
      before = now;
      if (rig.breath.visible) breath++;
    }
    assert.ok(moved > 0.15, `${activity} ${moved}`);
    assert.equal(breath > 0, activity === "cold_rest");
    // Walking away looks the same as for someone who never felt anything.
    const other = resident(context(), "p");
    assert.ok(furthest(joints(act(info, "walk", 1, { walking: true, sitting: false })), joints(act(other, "walk", 1, { walking: true }))) < 1e-9);
    assert.equal(info.group.userData.rig.breath.visible, false);
  }
});

test("standing feelings keep the shoes in place", () => {
  for (const activity of ["hot_rest", "cold_rest", "tired_rest", "rest", ...Object.keys(DEVICES)]) {
    const info = resident(context(), "p");
    const feet = () => info.group.userData.rig.legs.map((leg) => at(leg, [0, -0.108, 0]));
    act(info, activity, null);
    const planted = feet();
    plantFeet(info.group.userData.rig, { standing: true, time: -0.1 });
    for (const time of steps(0, FEELINGS[activity])) {
      act(info, activity, time);
      // The hips shift over the feet; the planted feet are the renderer's last step (MOT-07).
      plantFeet(info.group.userData.rig, { standing: true, time });
      info.group.updateMatrixWorld(true);
      feet().forEach((foot, i) => assert.ok(foot.distanceTo(planted[i]) < 0.004, `${activity} ${time} ${foot.distanceTo(planted[i])}`));
    }
  }
});

test("reduced motion holds one pose whatever the time", () => {
  for (const activity of [...Object.keys(FEELINGS), "eat_bowl"]) {
    const info = resident(context(), "p", activity === "eat_bowl" ? "cat" : "person_casual");
    const look = () => activity === "eat_bowl" ? info.group.userData.rig.petPose.head.rotation.toArray().slice(0, 3) : joints(info.group.userData.rig);
    act(info, activity, null); const still = look();
    act(info, activity, null, { time: 6.3 });
    assert.deepEqual(look(), still, activity);
  }
});

test("a greeting and attention keep the ordinary motion, rigs without a spine have their own", () => {
  const info = resident(context(), "p");
  assert.equal(act(info, "hot_rest", 1).social, "hot");
  for (const options of [{ quiet: true }, { focused: true }, { arriving: true }, { reaction: "greet" }, { walking: true }]) {
    assert.equal(act(info, "hot_rest", 1, options).social, null);
  }
  for (const kind of ["robot", "cat"]) {
    const rig = act(resident(context(), "r", kind), "hot_rest", 1);
    assert.equal(rig.social, "hot", kind); // companion-motion.js
    addBreath(rig);
    assert.equal(rig.breath, undefined);
  }
});

test("each device reaction has a pose of its own, also with reduced motion", () => {
  const names = ["rest", ...Object.keys(DEVICES)];
  const people = Object.fromEntries(names.map((name) => [name, resident(context(), name)]));
  const range = (activity, time) => joints(act(people[activity], activity, time));
  for (const [i, a] of names.entries()) for (const b of names.slice(i + 1)) {
    assert.ok(furthest(range(a, null), range(b, null)) > 0.1, `${a} and ${b} look alike when still`);
    const most = Math.max(...steps(0, 14, 0.5).map((time) => furthest(range(a, time), range(b, time))));
    assert.ok(most > 0.3, `${a} and ${b} look alike: ${most}`);
  }
});

test("someone watching the robot vacuum keeps the eyes on its body, wherever it drives", () => {
  const info = resident(context(), "p");
  const furniture = new THREE.Group(), body = new THREE.Group();
  furniture.add(body);
  furniture.userData.contacts = { top: { node: body, at: [0, 0.07, 0] } };
  const look = (angle) => {
    body.position.set(Math.sin(angle) * 1.5, 0, Math.cos(angle) * 1.5);
    const rig = act(info, "vacuum", 1, { furniture });
    return rig.head.rotation.y + rig.spine.rotation.y;
  };
  for (const angle of [-1, -0.4, 0, 0.4, 1]) assert.ok(Math.abs(look(angle) - angle) < 0.01, `${angle} ${look(angle)}`);
  // All the way round, also behind the back, the look never snaps.
  let before = look(-Math.PI);
  for (const angle of steps(-Math.PI, Math.PI, 0.02)) {
    const now = look(angle);
    assert.ok(Math.abs(now - before) < 0.06, `snaps at ${angle}`);
    before = now;
  }
  // Without motion too, and without a robot in the scene the resident still looks at the floor.
  body.position.set(1.5, 0, 1.5);
  assert.ok(act(info, "vacuum", null, { furniture }).head.rotation.y > 0.3);
  assert.ok(act(info, "vacuum", 1).head.rotation.x > 0.1);
});

test("short gestures ease in and out of the pose that is there", () => {
  const info = resident(context(), "p", "person_casual", { needs: { energy: 10 } });
  const rig = info.group.userData.rig;
  assert.equal(gestureKind(info, 1), "yawn");
  info.needs = {}; info.mood = { valence: -0.8, arousal: 0.2 };
  assert.equal(gestureKind(info, 1), "sigh");
  for (const change of [{ needs: { energy: 10 }, mood: null }, { needs: {}, mood: { valence: -0.8 } }, { needs: {}, mood: null, comfort: "hot" }]) {
    Object.assign(info, { comfort: null }, change);
    let before = null, most = 0;
    for (const time of steps(0, 2.6, 1 / 60)) {
      act(info, "rest", time);
      const plain = joints(rig);
      applyResidentGesture(info, time);
      const now = joints(rig);
      most = Math.max(most, furthest(now, plain));
      if (before) assert.ok(furthest(now, before) < 0.24, `jumps ${furthest(now, before)} at ${time}`);
      if (time < 0.01 || time > 2.42) assert.ok(furthest(now, plain) < 0.02);
      before = now;
    }
    assert.ok(most > 0.2);
  }
});
