// Kimjang (O-12): words, the props of each step, what the two do for each other and what is put away.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";
import { planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { KIMJANG_KINDS, addGloves } from "../../custom_components/homelife/frontend/scene/kimjang.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { build } from "./fixtures/companion-poses.mjs";

const CATALOG = readFileSync(new URL("../../custom_components/homelife/frontend/view/furniture-catalog.js", import.meta.url), "utf8");
const material = () => new THREE.MeshStandardMaterial();
const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: material, kit: {} });
const STEPS = ["salt", "season", "rub", "feed", "taste", "pack", "store", "tidy"];

function item(kind, size) {
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, kind, ...size.map((v) => v * 0.03));
  if (built.contacts) group.userData.contacts = built.contacts;
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  return { group, built, data: group.userData.kimjang };
}
function scene() {
  const mat = item("kimjang_mat", [34, 26]), fridge = item("kimchi_fridge", [20, 18]);
  fridge.group.position.set(-1, 0, 1);
  const residentGroups = new Map();
  const renderer = { furnitureGroups: new Map([["mat", mat], ["fridge", fridge]]), residentGroups };
  // Each step as [step, walking].
  const show = (steps, time, motion = true) => {
    steps.forEach(([step, walk], seat) => {
      const id = String(seat), old = residentGroups.get(id);
      if (old?.sharedStep !== step) {
        const rig = build("person_casual"), at = step === "kimjang_store" ? fridge : mat, sitting = at === mat;
        const place = at.built.residentSeats?.[seat] ?? at.built.residentAnchor;
        let body = rig.root;
        while (body.parent) body = body.parent;
        body.position.set(place.x, place.y + 0.02 - (sitting ? 0.128 * 1.55 : 0), place.z).applyEuler(at.group.rotation).add(at.group.position);
        body.rotation.y = at.group.rotation.y + place.yaw;
        body.scale.setScalar(1.55);
        body.userData.rig ??= rig;
        addChoreProp(body, { activity: `shared_${step}`, id });
        addGloves(rig, `shared_${step}`);
        residentGroups.set(id, { group: body, sharedStep: step, sharedId: "mat", furnitureId: sitting ? "mat" : "fridge", seatIndex: seat, idlePhase: 0.4 + seat, sitting, activity: `shared_${step}` });
      }
      residentGroups.get(id).walk = walk ? {} : null;
    });
    for (const id of [...residentGroups.keys()].slice(steps.length)) residentGroups.delete(id);
    for (const info of residentGroups.values()) {
      applyCharacterMotion(info.group.userData.rig, { activity: info.activity, sitting: info.sitting && !info.walk, walking: Boolean(info.walk), motion, time, phase: info.idlePhase, furniture: info.walk ? null : info.furnitureId === "mat" ? mat.group : fridge.group });
      info.group.updateMatrixWorld(true);
    }
    mat.group.updateMatrixWorld(true);
    updateLeisureEffects(renderer, time, motion);
  };
  return { mat, fridge, show, rig: (seat) => residentGroups.get(String(seat)).group.userData.rig };
}
const pair = (a, b = a) => [[`kimjang_${a}`], [`kimjang_${b}`]];
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));

test("both objects are in the catalog and every step and record has its words", () => {
  for (const kind of KIMJANG_KINDS) {
    assert.equal(Object.values(OBJECT_CATEGORIES).some((kinds) => kinds.includes(kind)), kind === "kimchi_fridge", kind);
    assert.ok(CATALOG.includes(`  ${kind}: '<`), `${kind} has an icon`);
  }
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  for (const step of STEPS) {
    const member = { id: "a", kind: "person_casual", activity: "play", shared_step: `kimjang_${step}` };
    assert.equal(residentActivityKey(member), `act_shared_kimjang_${step}`);
    assert.equal(residentThought(member), `shared_kimjang_${step}`);
    for (const part of ["act", "emotion", "thought"]) has(`${part}_shared_kimjang_${step}`);
    const { next } = planResidentUpdates(new Map(), [member]);
    assert.equal(planResidentUpdates(next, [{ ...member, shared_step: null }]).changes[0].kind, "rebuild");
  }
  const meal = { id: "a", kind: "person_casual", activity: "snack", meal_kind: "kimchi_fridge" };
  assert.equal(residentActivityKey(meal), "act_meal_eat");
  assert.equal(residentActivityKey({ ...meal, activity: "cook" }), "act_meal_kimchi_fridge");
  assert.equal(residentActivityKey({ ...meal, kimchi: true }), "act_meal_kimchi");
  assert.equal(residentThought({ ...meal, kimchi: true }), "meal_kimchi");
  for (const key of ["furniture_kimjang_mat", "furniture_kimchi_fridge", "act_meal_kimchi_fridge", "act_meal_kimchi", "emotion_meal_kimchi", "thought_meal_kimchi",
    "journal_resident_kimjang", "journal_resident_kimjang_homegrown", "journal_resident_ate_kimchi"]) has(key);
  for (const lang of ["en", "ko"]) {
    assert.ok(messages[lang].journal_resident_kimjang.includes("{friend}"));
    for (const name of ["{friend}", "{crop}", "{grower}"]) assert.ok(messages[lang].journal_resident_kimjang_homegrown.includes(name));
  }
  const day = { local_date: "2026-11-20", event_time: 1795150000, journal: [{ id: "k", event: "resident_kimjang", at: 1795140000, resident_id: "a" }] };
  assert.deepEqual(todayHighlights(day, "UTC").map(({ id }) => id), ["k"]);
});

test("each step has its own props, and nothing is left when the two get up", () => {
  const { mat, show } = scene();
  const { data } = mat;
  show([], 1);
  assert.ok(!data.work.visible);
  show(pair("salt", "season"), 1);
  assert.ok(data.work.visible && data.strainer.visible && data.bowl.visible && !data.tub.visible && !data.crate.visible);
  assert.equal(data.pile.filter((one) => one.visible).length, 4);
  let falling = 0;
  for (let time = 1; time < 7; time += 0.2) { show(pair("salt", "season"), time); falling += data.salt[0].visible; }
  assert.ok(falling > 5 && falling < 28, `salt falls only while it is sprinkled ${falling}`);
  // The cabbages turn red while the seasoning goes in.
  show(pair("rub"), 20);
  const green = data.heads[0].userData.mats[1].color.g;
  show(pair("rub"), 60);
  assert.ok(data.tub.visible && !data.bowl.visible && data.heads[0].userData.mats[1].color.g < green - 0.1);
  show(pair("feed", "taste"), 61);
  assert.ok(data.heads.every((one) => one.visible) && data.pile.every((one) => !one.visible));
  // The box fills up.
  show(pair("pack"), 100);
  const packed = () => data.packed.filter((one) => one.visible).length;
  assert.ok(data.crate.visible && !data.crateLid.visible && !data.tub.visible);
  assert.equal(packed(), 1);
  show(pair("pack"), 130);
  assert.equal(packed(), 3);
  show(pair("tidy"), 131);
  assert.ok(data.crate.visible && data.crateLid.visible && !data.spice.visible && !data.salted.visible);
  // One of them breaks off: the other one's tools stay until that one goes as well.
  show([["kimjang_rub"], ["kimjang_rub", true]], 140);
  assert.ok(data.work.visible);
  show([["kimjang_rub", true], ["kimjang_rub", true]], 141);
  assert.ok(!data.work.visible);
  show(pair("rub"), 142);
  show([], 143);
  assert.ok(!data.work.visible);
  // The still that a sync draws first does not start the clock.
  show(pair("rub"), 0, false);
  show(pair("pack"), 0, false);
  show(pair("pack"), 900);
  assert.equal(packed(), 1);
  // Still pictures are complete: red cabbages and a full box.
  show(pair("pack"), 0, false);
  assert.equal(packed(), 3);
});

test("the taster's mouth meets the piece held out, which is then gone", () => {
  const { show, rig } = scene();
  let nearest = Infinity, eaten = 0;
  for (let time = 0; time < 10.4; time += 0.1) {
    show(pair("feed", "taste"), time);
    const { bite } = rig(0).prop.userData;
    if (bite.visible) nearest = Math.min(nearest, at(bite).distanceTo(at(rig(1).head, rig(1).head.userData.contacts.mouth)));
    else eaten++;
  }
  // To the middle of a strip about 5 cm long.
  assert.ok(nearest < 0.055, `${nearest}`);
  assert.ok(eaten > 20);
  show(pair("feed", "taste"), 3, false);
  assert.ok(rig(0).prop.userData.bite.visible);
});

test("they kneel on the mat with their heads apart, gloves on and hands at the work", () => {
  const { mat, show, rig } = scene();
  for (const steps of [["salt", "season"], ["rub"], ["feed", "taste"], ["pack"], ["tidy"]]) {
    for (let time = 0; time < 6; time += 0.25) {
      show(pair(...steps), time);
      const heads = [0, 1].map((seat) => mat.group.worldToLocal(at(rig(seat).head)));
      assert.ok(heads[0].distanceTo(heads[1]) > 0.3, `${steps} ${time} ${heads[0].distanceTo(heads[1])}`);
      for (const seat of [0, 1]) {
        for (const knee of rig(seat).knees) assert.ok(mat.group.worldToLocal(at(knee)).y > 0.03, "knees over the mat");
        for (const hand of rig(seat).hands) assert.ok(mat.group.worldToLocal(at(hand)).y > 0.04, `${steps} ${time} hands over the mat`);
      }
    }
    const bare = steps[0] === "tidy" || steps[0] === "salt";
    assert.equal(rig(0).hands[1].children.filter((one) => one.material?.color.getHexString() === "f0788c").length, bare ? 0 : 2, steps[0]);
  }
});

test("one carries the box to the refrigerator while the other cleans", () => {
  const { mat, fridge, show, rig } = scene();
  const { drawer } = fridge.data, { handle, slot } = fridge.group.userData.contacts.kimchi_fridge;
  const steps = (walk) => [["kimjang_store", walk], ["kimjang_tidy"]];
  show(steps(true), 1);
  assert.ok(rig(0).prop.visible && !mat.data.crate.visible, "the box is in the arms, not on the mat");
  assert.equal(drawer.position.z, 0);
  let out = 0, held = Infinity, stored = Infinity, slip = 0;
  for (let time = 2; time < 8; time += 0.05) {
    show(steps(), time);
    const { position: { z } } = drawer, hand = at(rig(0).hands[1]).distanceTo(at(drawer, handle));
    out = Math.max(out, z);
    held = Math.min(held, hand);
    if (z > 0.02 && z < 0.1) slip = Math.max(slip, hand);
    if (rig(0).prop.visible) stored = Math.min(stored, at(rig(0).prop).distanceTo(at(drawer, slot)));
  }
  assert.ok(out > 0.19 && held < 0.03 && slip < 0.05 && stored < 0.01, [out, held, slip, stored].join());
  show([], 9);
  show([], 9.1);
  assert.ok(drawer.position.z === 0 && !fridge.data.light.visible);
});

// A resident at the refrigerator with the bowl for a meal. `size` is the furniture's, in catalog units.
function meal(size = [20, 18]) {
  const { group, built } = item("kimchi_fridge", size);
  const rig = build("person_casual"), { x, y, z, yaw } = built.residentAnchor;
  let body = rig.root;
  while (body.parent) body = body.parent;
  body.position.set(x, y, z).applyEuler(group.rotation).add(group.position);
  body.rotation.y = group.rotation.y + yaw;
  body.scale.setScalar(1.55);
  body.userData.rig ??= rig;
  const serve = () => addChoreProp(body, { activity: "cook", id: "a", meal_kind: "kimchi_fridge" });
  serve();
  const renderer = { furnitureGroups: new Map([["f", { group }]]), residentGroups: new Map() };
  const frame = (time, extra) => {
    applyCharacterMotion(rig, { activity: "cook", motion: true, time, phase: 0, furniture: group, ...extra });
    group.updateMatrixWorld(true);
    body.updateMatrixWorld(true);
    updateLeisureEffects(renderer, time, extra?.motion ?? true);
  };
  return { group, body, rig, frame, serve, ...group.userData.contacts.kimchi_fridge };
}
const grip = (tongs) => at(tongs, tongs.userData.contacts.grip);

test("kimchi is taken out once a meal, with the hand on the tongs and a straight back", () => {
  // Refrigerators in rooms of two and of three cells.
  for (const size of [[13.4, 12], [20, 18]]) {
    const { rig, frame, drawer, source, handle } = meal(size);
    const { tongs, topping } = rig.prop.userData;
    const name = String(size);
    let apart = 0, dipped = Infinity, bowl = Infinity, held = Infinity, lean = 0, opened = 0, openings = 0, open = false, shown = false;
    // One preparation: 55 seconds.
    for (let time = 100; time < 155; time += 0.05) {
      frame(time);
      opened = Math.max(opened, drawer.position.z);
      if (drawer.position.z > 0.1 && !open) openings++;
      open = drawer.position.z > 0.1;
      if (tongs.visible) {
        assert.ok(time < 105, `${name}: the tongs come out once, ${time}`);
        apart = Math.max(apart, at(rig.hands[1]).distanceTo(grip(tongs)));
        lean = Math.max(lean, rig.spine.rotation.x);
        dipped = Math.min(dipped, at(tongs).distanceTo(at(drawer, source)));
        bowl = Math.min(bowl, at(tongs).distanceTo(at(rig.prop, [0, 0.05, 0])));
      } else if (drawer.position.z > 0.01) held = Math.min(held, at(rig.hands[1]).distanceTo(at(drawer, handle)));
      if (time > 106.5) {
        assert.ok(drawer.position.z === 0 && rig.spine.rotation.x < 0.1, `${name} ${time}: shut and upright`);
        for (const hand of rig.hands) assert.ok(at(hand).distanceTo(at(rig.prop)) < 0.16, `${name} ${time}: both hands on the bowl`);
      }
      assert.ok(!shown || topping.visible, `${name} ${time}: the kimchi stays`);
      shown ||= topping.visible;
    }
    assert.ok(shown && openings === 1 && opened > 0.19, [name, shown, openings, opened].join());
    assert.ok(apart < 0.005 && dipped < 0.005 && bowl < 0.04 && held < 0.03 && lean < 0.1, [name, apart, dipped, bowl, held, lean].join());
    assert.equal(drawer.position.z, 0);
  }
});

test("a greeting or a still picture keeps the meal's place, and the next meal starts over", () => {
  const { body, rig, frame, serve, drawer, handle } = meal();
  const { tongs, topping } = rig.prop.userData;
  // On the way there is nothing in the bowl yet.
  frame(1, { arriving: true });
  assert.ok(!topping.visible && !tongs.visible);
  // Reduced motion: the tongs are in the box, held, however long it has been.
  frame(2, { motion: false });
  const still = drawer.position.z;
  assert.ok(still > 0.19 && tongs.visible && at(rig.hands[1]).distanceTo(grip(tongs)) < 0.005);
  frame(9, { motion: false });
  assert.equal(drawer.position.z, still);
  for (let time = 10; time < 30; time += 0.1) frame(time);
  assert.ok(topping.visible && drawer.position.z === 0);
  // Looking up at the player, then back: the drawer is not pulled out again and the tongs stay away.
  frame(30, { focused: true });
  assert.ok(!tongs.visible && topping.visible);
  frame(31);
  assert.ok(!tongs.visible && topping.visible && drawer.position.z === 0);
  // The next meal has a new bowl.
  rig.prop.removeFromParent();
  rig.prop = null;
  serve();
  frame(200);
  assert.equal(rig.prop.userData.topping.visible, false);
  frame(201.3);
  assert.ok(drawer.position.z > 0.19 && at(rig.hands[1]).distanceTo(at(drawer, handle)) < 0.03);
  assert.ok(body.userData.rig === rig);
});

test("at a table the kimchi lies on the rice, with no plate in the air", () => {
  const eater = build("person_casual");
  addChoreProp(eater.root, { activity: "snack", id: "a", meal_kind: "kimchi_fridge" });
  applyCharacterMotion(eater, { activity: "snack", motion: true, time: 1 });
  assert.ok(eater.prop.userData.spoon && eater.prop.userData.topping.visible && !eater.prop.userData.side.visible);
});

test("the bowl clears the drawer's front", () => {
  for (const size of [[10, 9], [13.4, 12], [20, 18]]) {
    const { rig, frame, drawer } = meal(size);
    // The front of the drawer is its first piece.
    const front = drawer.children[0];
    front.geometry.computeBoundingBox();
    for (let time = 100; time < 110; time += 0.05) {
      frame(time);
      const bowl = rig.prop.children[0], { position } = bowl.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        const point = front.worldToLocal(bowl.localToWorld(new THREE.Vector3().fromBufferAttribute(position, i)));
        assert.ok(!front.geometry.boundingBox.containsPoint(point), `${size} ${time}`);
      }
    }
  }
});

test("a greeting halfway stops the work, and a walk back does not empty the bowl", () => {
  const { rig, frame, drawer } = meal();
  const { tongs, topping } = rig.prop.userData;
  for (let time = 100; time < 102; time += 0.05) frame(time);
  assert.ok(drawer.position.z > 0.19 && !topping.visible);
  for (let time = 102; time < 110; time += 0.05) frame(time, { reaction: "greet" });
  assert.ok(!tongs.visible && !topping.visible);
  // It goes on from where it was left: the tongs still go into the box.
  frame(110);
  assert.ok(drawer.position.z > 0.19 && tongs.visible && !topping.visible);
  for (let time = 110; time < 118; time += 0.05) frame(time);
  assert.ok(topping.visible && drawer.position.z === 0);
  frame(118, { arriving: true });
  assert.ok(topping.visible);
  // Mori and the robot do not take anything out: their bowl stays as it is made.
  const small = build("mori");
  addChoreProp(small.root, { activity: "cook", id: "b", meal_kind: "kimchi_fridge" });
  assert.ok(small.prop, "it has a bowl");
  applyCharacterMotion(small, { activity: "cook", motion: true, time: 1, arriving: true });
  assert.ok(small.prop.userData.topping.visible);
});
