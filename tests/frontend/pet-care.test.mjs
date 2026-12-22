// Pet supplies (O-10): models, words, what moves with its users and what is put back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { updateBallEffects } from "../../custom_components/homelife/frontend/scene/pet-ball.js";
import { PET_CARE_KINDS } from "../../custom_components/homelife/frontend/scene/pet-care.js";
import { linkPartners } from "../../custom_components/homelife/frontend/scene/social-motion.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { build } from "./fixtures/companion-poses.mjs";

const CATALOG = readFileSync(new URL("../../custom_components/homelife/frontend/view/furniture-catalog.js", import.meta.url), "utf8");
const mat = () => new THREE.MeshStandardMaterial();
const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: mat, kit: { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), texBlob: new THREE.Texture() } });
const SIZES = { dog_chew: [10, 8], pet_feeder: [14, 14], pet_brush: [8, 8], litter_box: [18, 14], leash_stand: [10, 10] };

function supply(kind) {
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, kind, ...SIZES[kind].map((v) => v * 0.03));
  // Turned and away from the origin, so that frames cannot be mixed up.
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  return { group, built, data: group.userData.petCare };
}
function user(kind, { group, built }, seat, extra) {
  const rig = build(kind), at = (built.residentSeats ?? [built.residentAnchor])[seat];
  let body = rig.root;
  while (body.parent) body = body.parent;
  body.position.set(at.x, at.y, at.z).applyEuler(group.rotation).add(group.position);
  body.rotation.y = group.rotation.y + at.yaw;
  body.scale.setScalar(1.55);
  body.userData.rig ??= rig;
  return { group: body, walk: null, furnitureId: "it", residentKind: kind, idlePhase: 0.3, baseY: 0, baseScale: 1.55, ...extra };
}
function play(item, users, time, motion = true) {
  const residentGroups = new Map(Object.entries(users));
  linkPartners(residentGroups);
  for (const info of residentGroups.values()) {
    applyCharacterMotion(info.group.userData.rig, { activity: info.activity ?? "play", motion, time, phase: info.idlePhase, walking: Boolean(info.walk) });
  }
  item.group.updateMatrixWorld(true);
  updateBallEffects({ furnitureGroups: new Map([["it", { group: item.group }]]), residentGroups }, time, motion);
}
const mouth = (item, info) => {
  const { head } = info.group.userData.rig.petPose;
  info.group.updateMatrixWorld(true);
  return item.group.worldToLocal(head.localToWorld(new THREE.Vector3(...head.userData.contacts.mouth)));
};

test("pet supplies are in the catalog with words for every step", () => {
  for (const kind of PET_CARE_KINDS) {
    assert.ok(OBJECT_CATEGORIES.props.includes(kind), kind);
    assert.ok(CATALOG.includes(`  ${kind}: '<path`), `${kind} has an icon`);
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`furniture_${kind}`]);
  }
  const said = (key) => { for (const lang of ["en", "ko"]) for (const part of ["act", "emotion", "thought"]) assert.ok(messages[lang][`${part}_${key}`], `${lang} ${part}_${key}`); };
  for (const step of ["gnaw", "toss", "dig", "cover", "wait_meal", "feed"]) {
    const member = { id: "a", kind: "cat", activity: step === "feed" ? "eat_bowl" : "play", pet_care_step: step };
    assert.equal(residentActivityKey(member), `act_pet_care_${step}`);
    assert.equal(residentThought(member), `pet_care_${step}`);
    said(`pet_care_${step}`);
    const { next } = planResidentUpdates(new Map(), [member]);
    assert.equal(planResidentUpdates(next, [{ ...member, pet_care_step: null }]).changes[0].kind, "rebuild");
  }
  for (const step of ["brush", "brushed", "show_leash", "leash_wag", "clip_leash", "leash_sit"]) said(`pet_${step}`);
  said("household_scoop_litter");
});

test("the chew stays in the dog's mouth, flies and goes back", () => {
  const item = supply("dog_chew"), { chew, rest } = item.data;
  const dog = user("dog", item, 0, { careStep: "gnaw", activity: "pet_care_gnaw" });
  for (const time of [0.4, 2.2, 5]) {
    play(item, { dog }, time);
    assert.ok(chew.position.distanceTo(mouth(item, dog)) < 0.04, `held at ${time}`);
  }
  Object.assign(dog, { careStep: "toss", activity: "pet_care_toss" });
  let highest = 0;
  for (let time = 0; time < 3.4; time += 0.05) {
    play(item, { dog }, time);
    highest = Math.max(highest, chew.position.y - mouth(item, dog).y);
  }
  assert.ok(highest > 0.2);
  play(item, { dog }, 1, false);
  const still = chew.position.clone();
  play(item, { dog }, 2.4, false);
  assert.ok(still.equals(chew.position) && chew.position.y > 0.3);
  dog.walk = {};
  play(item, { dog }, 1);
  assert.deepEqual(chew.position.toArray(), rest);
  play(item, {}, 1);
  assert.deepEqual(chew.position.toArray(), rest);
});

test("three pets gather round the feeder, which fills the bowl", () => {
  const item = supply("pet_feeder"), { food, drops, light } = item.data;
  const seats = item.built.residentSeats;
  assert.equal(seats.length, 3);
  for (const [i, a] of seats.entries()) for (const b of seats.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 0.35);
  const pets = Object.fromEntries(["cat", "dog", "fox"].map((kind, seat) => [kind, user(kind, item, seat, { careStep: "wait_meal", activity: "pet_care_wait_meal" })]));
  play(item, pets, 0, false);
  const waiting = light.material.color.getHex();
  assert.ok(!food.visible);
  for (const pet of Object.values(pets)) Object.assign(pet, { careStep: "feed", activity: "pet_care_feed" });
  play(item, pets, 1);
  assert.ok(food.visible && drops.every((drop) => drop.visible) && light.material.color.getHex() !== waiting);
  // Every muzzle is over the bowl.
  for (const pet of Object.values(pets)) {
    const at = mouth(item, pet);
    assert.ok(Math.hypot(at.x - food.position.x, at.z - food.position.z) < 0.11, pet.residentKind + JSON.stringify(at));
  }
  play(item, pets, 1, false);
  assert.ok(food.visible && drops.every((drop) => !drop.visible));
  play(item, {}, 1);
  assert.ok(!food.visible && drops.every((drop) => !drop.visible));
});

test("sand flies while the cat digs, and the scoop is with the person who cleans", () => {
  const item = supply("litter_box"), { grains, mound, scoop } = item.data;
  const cat = user("cat", item, 0, { careStep: "dig", activity: "pet_care_dig" });
  play(item, { cat }, 1);
  assert.ok(grains.every((grain) => grain.visible) && !mound.visible && scoop.visible);
  play(item, { cat }, 1, false);
  assert.ok(grains.every((grain) => !grain.visible));
  Object.assign(cat, { careStep: "cover", activity: "pet_care_cover" });
  play(item, { cat }, 1);
  assert.ok(mound.visible && grains.every((grain) => !grain.visible));
  const person = user("person_casual", item, 1, { householdStep: "scoop_litter", activity: "household_scoop_litter" });
  play(item, { person }, 1);
  assert.ok(!scoop.visible && !mound.visible);
  play(item, {}, 1);
  assert.ok(scoop.visible);
});

function pair(kind, item, steps) {
  return {
    person: user("person_casual", item, 1, { petStep: steps[0], petPartner: "pet" }),
    pet: user(kind, item, 0, { petStep: steps[1], petPartner: "person", activity: `pet_care_${steps[1]}` }),
  };
}
const handAt = (item, info, index) => {
  info.group.updateMatrixWorld(true);
  return item.group.worldToLocal(info.group.userData.rig.hands[index].localToWorld(new THREE.Vector3(0, 0, 0.003)));
};

test("the brush goes along the pet's back in the person's hand", () => {
  for (const kind of ["cat", "dog", "dog_shiba", "dog_husky", "fox"]) {
    const item = supply("pet_brush"), { brush, rest } = item.data;
    const users = pair(kind, item, ["brush", "brushed"]);
    const along = [];
    for (let time = 0; time < 4.2; time += 0.2) {
      play(item, users, time);
      assert.ok(brush.position.distanceTo(handAt(item, users.person, 1)) < 0.02);
      const local = users.pet.group.worldToLocal(item.group.localToWorld(brush.position.clone()));
      assert.ok(Math.abs(local.x) < 0.09 && local.y > 0.16 && local.y < 0.36, `${kind} ${local.toArray()}`);
      along.push(local.z);
    }
    assert.ok(Math.max(...along) - Math.min(...along) > 0.05, kind);
    assert.equal(users.pet.group.userData.rig.social, "brushed");
    // Alone or with somebody on the way it stays in its caddy.
    users.pet.walk = {};
    play(item, users, 1);
    assert.deepEqual(brush.position.toArray(), rest);
    users.pet.walk = null;
    play(item, { person: users.person }, 1);
    assert.deepEqual(brush.position.toArray(), rest);
  }
});

test("the leash is held up, clipped on and hung back", () => {
  const item = supply("leash_stand"), { grip, clip, links, pegs } = item.data;
  const users = pair("dog", item, ["show_leash", "leash_wag"]);
  play(item, users, 1);
  assert.ok(grip.position.distanceTo(handAt(item, users.person, 1)) < 0.02);
  assert.ok(users.person.group.userData.rig.arms[1].rotation.x < -1.9);
  assert.equal(users.pet.group.userData.rig.social, "walkies");
  Object.assign(users.person, { petStep: "clip_leash" });
  Object.assign(users.pet, { petStep: "leash_sit", activity: "pet_care_leash_sit" });
  play(item, users, 1);
  assert.ok(grip.position.distanceTo(handAt(item, users.person, 0)) < 0.02);
  const collar = users.pet.group.worldToLocal(item.group.localToWorld(clip.position.clone()));
  assert.ok(Math.abs(collar.x) < 0.09 && collar.y > 0.14 && collar.y < 0.34 && Math.abs(collar.z) < 0.09, collar.toArray().join());
  assert.ok(links.every((link) => [...link.position.toArray(), link.scale.y].every(Number.isFinite)));
  play(item, {}, 1);
  assert.ok(grip.position.equals(pegs[0]) && clip.position.equals(pegs[1]));
});
