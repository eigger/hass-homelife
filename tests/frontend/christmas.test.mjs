// Christmas (O-12): words, the ornaments and the star on their way, the lights, and the presents.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { PRESENTS } from "../../custom_components/homelife/frontend/scene/christmas.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { liveStateSignature, structureSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { ViewJournalMethods } from "../../custom_components/homelife/frontend/view/journal.js";
import { build } from "./fixtures/companion-poses.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const CATALOG = read("../../custom_components/homelife/frontend/view/furniture-catalog.js"), SERVER = read("../../custom_components/homelife/christmas.py");
const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: () => new THREE.MeshStandardMaterial(), kit: {} });
// As the server gives them out, for two and for one.
const TREE = [["tree_hang", "tree_pass"], ["tree_pass", "tree_hang"], ["tree_star", "tree_cheer"], ["tree_light", "tree_admire"]];
const GIFTS = [["gift_give", "gift_give"], ["gift_open", "gift_open"], ["gift_show", "gift_clap"], ["gift_hug", "gift_tidy"]];
const STEPS = [...new Set([...TREE, ...GIFTS].flat())];

function scene(kind, presents = ["bear", "globe"]) {
  const tree = kind === "christmas_tree", group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, kind, (tree ? 34 : 40) * 0.03, 30 * 0.03);
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  const data = tree ? group.userData.christmasTree : group.userData.gifts, residentGroups = new Map();
  const renderer = { furnitureGroups: new Map([["it", { group }]]), residentGroups };
  // Each of the two as step or [step, walking].
  const show = (steps, time, motion = true) => {
    residentGroups.forEach((_, id) => { if (!steps[id]) residentGroups.delete(id); });
    steps.forEach((entry, seat) => {
      const [step, walk] = [entry].flat();
      if (residentGroups.get(seat)?.sharedStep !== step) {
        const rig = build("person_casual"), place = built.residentSeats[seat];
        let body = rig.root;
        while (body.parent) body = body.parent;
        body.position.set(place.x, tree ? place.y : place.y + 0.02 - 0.128 * 1.55, place.z).applyEuler(group.rotation).add(group.position);
        body.rotation.y = group.rotation.y + place.yaw;
        body.scale.setScalar(1.55);
        body.userData.rig ??= rig;
        addChoreProp(body, { activity: `shared_${step}`, id: String(seat), present: presents[seat], seat_index: seat });
        residentGroups.set(seat, { group: body, sharedStep: step, present: presents[seat], seatIndex: seat, sharedPeer: steps.length > 1 ? String(1 - seat) : null, furnitureId: "it", idlePhase: 0.4 + seat, activity: `shared_${step}` });
      }
      residentGroups.get(seat).walk = walk ? {} : null;
    });
    group.updateMatrixWorld(true);
    for (const info of residentGroups.values()) {
      applyCharacterMotion(info.group.userData.rig, { activity: info.activity, sitting: !tree, motion, time, phase: info.idlePhase, furniture: group });
      info.group.updateMatrixWorld(true);
    }
    updateLeisureEffects(renderer, time, motion);
    group.updateMatrixWorld(true);
  };
  return { group, data, show, rig: (seat) => residentGroups.get(seat).group.userData.rig };
}
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const shown = (list) => list.filter((one) => one.visible).length;
const held = (rig) => rig.prop.userData.christmas.thing;

test("both are in the catalog and every step and record has its words", () => {
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  for (const kind of ["christmas_tree", "gift_boxes"]) {
    assert.equal(OBJECT_CATEGORIES.props.includes(kind), kind === "christmas_tree");
    assert.ok(CATALOG.includes(`  ${kind}: '<`));
    has(`furniture_${kind}`);
  }
  for (const step of STEPS) {
    assert.ok(SERVER.includes(`"${step}"`), step);
    const member = { id: "a", kind: "person_casual", activity: "play", shared_step: step };
    assert.equal(residentActivityKey(member), `act_shared_${step}`);
    assert.equal(residentThought(member), `shared_${step}`);
    for (const part of ["act", "emotion", "thought"]) has(`${part}_shared_${step}`);
  }
  assert.ok(SERVER.includes(`PRESENTS = (${PRESENTS.map((one) => `"${one}"`).join(", ")})`));
  for (const event of ["resident_tree_trim", "resident_tree_trim_alone", "resident_gifts"]) {
    const day = { local_date: "2026-12-25", event_time: 1798200000, journal: [{ id: "h", event, at: 1798190000, resident_id: "a" }] };
    assert.deepEqual(todayHighlights(day, "UTC").map(({ id }) => id), ["h"]);
    for (const copy of [messages.en, messages.ko]) for (const detail of PRESENTS) {
      const text = ViewJournalMethods.prototype.formatJournalEvent.call({ copy }, { event, resident_id: "a", detail, ...(event.endsWith("alone") ? {} : { peer_id: "b", peer_name: "Bora" }) });
      assert.ok(!text.includes("{") && text.includes("Bora") === !event.endsWith("alone"), text);
      if (event === "resident_gifts") assert.ok(text.includes(copy["present_" + detail]), text);
    }
  }
});

test("a trimmed tree is told without building the room again", () => {
  const room = (trimmed, x = 50) => ({ apartment: { spaces: [], furniture: [{ id: "tree", kind: "christmas_tree", room_id: "home", x, y: 50, trimmed }] } });
  assert.equal(structureSignature(room(true)), structureSignature(room(false)));
  assert.notEqual(structureSignature(room(true)), structureSignature(room(true, 40)));
  assert.notEqual(liveStateSignature(room(true)), liveStateSignature(room(false)));
});

test("by itself the tree is as the server says", () => {
  const { data, show } = scene("christmas_tree");
  const state = () => [shown(data.ornaments), data.star.visible, shown(data.lights) > 0];
  show([], 0);
  assert.deepEqual(state(), [12, true, true], "trimmed unless told otherwise");
  data.trimmed = false;
  show([], 1);
  assert.deepEqual(state(), [0, false, false]);
  show([["tree_light", true]], 2);
  assert.deepEqual(state(), [0, false, false], "nobody is there yet");
});

test("the ornaments go up one by one from the hand, then the star and the lights", () => {
  const { group, data, show, rig } = scene("christmas_tree");
  data.trimmed = false;
  let before = 0, time = 0;
  const inside = (node) => group.worldToLocal(at(node));
  const watch = (steps, seconds, hand) => {
    const last = data.ornaments.map((one) => (one.visible ? one.position.clone() : null));
    for (const end = time + seconds; time < end; time += 0.05) {
      show(steps, time);
      const now = shown(data.ornaments);
      assert.ok(now === before || now === before + 1, `${steps} ${time} ${before} ${now}`);
      data.ornaments.forEach((one, i) => {
        // It leaves from the hand and does not jump on the way.
        if (one.visible && !last[i]) assert.ok(one.position.distanceTo(inside(rig(hand).prop)) < 0.06, `${time}`);
        else if (one.visible) assert.ok(one.position.distanceTo(last[i]) < 0.09, `${time} ${one.position.distanceTo(last[i])}`);
        last[i] = one.visible ? one.position.clone() : null;
      });
      before = now;
    }
  };
  watch(TREE[0], 50, 0);
  assert.equal(before, 6);
  assert.ok(!held(rig(0)).visible, "nothing left to hang");
  watch(TREE[1], 50, 1);
  assert.equal(before, 12);
  assert.ok(!data.star.visible && shown(data.lights) === 0);
  show(TREE[2], time);
  assert.ok(held(rig(0)).visible && !data.star.visible);
  let star = null;
  for (const end = time + 20; time < end; time += 0.05) {
    show(TREE[2], time);
    assert.notEqual(held(rig(0)).visible, data.star.visible, `${time}`);
    if (data.star.visible && !star) assert.ok(data.star.position.distanceTo(inside(rig(0).prop)) < 0.08);
    if (star) assert.ok(data.star.visible, "it stays up");
    star = data.star.visible;
  }
  assert.ok(star && data.star.position.distanceTo(data.starAt) < 1e-6);
  show(TREE[3], time);
  assert.ok(data.star.visible && shown(data.ornaments) === 12 && shown(data.lights) === 0);
  show(TREE[3], time + 5);
  assert.ok(shown(data.lights) > 0);
  data.trimmed = true;
  show([], time + 60);
  assert.ok(data.star.visible && shown(data.ornaments) === 12);
});

test("alone one hangs them all", () => {
  const { data, show } = scene("christmas_tree");
  data.trimmed = false;
  show(["tree_hang"], 0);
  assert.equal(shown(data.ornaments), 0);
  show(["tree_hang"], 100);
  assert.equal(shown(data.ornaments), 12);
});

test("ornaments stay up while a friend is on the way or held at the step before", () => {
  const { data, show } = scene("christmas_tree");
  data.trimmed = false;
  show(["tree_hang", ["tree_pass", true]], 0);
  show(["tree_hang", ["tree_pass", true]], 60);
  assert.equal(shown(data.ornaments), 6, "half is left to the friend");
  show(["tree_pass", "tree_pass"], 61);
  assert.equal(shown(data.ornaments), 6);
});

test("everything hangs on the tree, not in the air or inside", () => {
  const { group, data, show } = scene("christmas_tree");
  show([], 0);
  const cones = group.children.filter(({ geometry }) => geometry?.type === "ConeGeometry");
  for (const spot of data.spots) {
    const away = new THREE.Vector3(spot.x, 0, spot.z + 0.12), out = away.length();
    const ray = new THREE.Raycaster(group.localToWorld(spot.clone().add(away.normalize().multiplyScalar(0.5))), away.clone().negate().transformDirection(group.matrixWorld));
    const hit = ray.intersectObjects(cones)[0];
    assert.ok(hit && Math.abs(hit.distance - 0.5) < 0.03, `${spot.toArray()} ${out} ${hit?.distance}`);
  }
});

test("presents are swapped, opened, held up and hugged, each in one place only", () => {
  const { data, show, rig } = scene("gift_boxes");
  show([], 0);
  assert.equal(data.places.filter(({ group }) => group.visible).length, 0);
  let apart = 1;
  for (let time = 0; time < 12; time += 0.05) {
    show(GIFTS[0], time);
    apart = Math.min(apart, at(rig(0).prop).distanceTo(at(rig(1).prop)));
  }
  assert.ok(apart > 0.09, `the boxes pass each other ${apart}`);
  show(GIFTS[1], 20);
  assert.ok(data.places.every(({ group, things }) => group.visible && !things.visible));
  const lid = data.places[0].lid.position.y;
  assert.ok(lid > 0.05);
  show(GIFTS[1], 40);
  assert.deepEqual(data.places.map(({ inside, things }) => things.visible && inside.findIndex((one) => one.visible)), [PRESENTS.indexOf("bear"), PRESENTS.indexOf("globe")]);
  assert.ok(data.places.every(({ lid: one, shut }) => one.position.y < shut));
  show(GIFTS[2], 50);
  assert.ok(!data.places[0].things.visible && held(rig(0)).visible && data.places[1].things.visible);
  show(GIFTS[3], 60);
  assert.ok(data.places.every(({ group }) => !group.visible) && held(rig(0)).visible);
  // Whoever stays behind at the step before does not hold the rest back.
  show(["gift_give", "gift_open"], 70);
  assert.ok(data.places[1].group.visible);
});

test("nobody jumps, sinks into the floor, stands in the tree or bumps heads", () => {
  for (const [kind, day] of [["christmas_tree", [...TREE, ["tree_hang"], ["tree_star"], ["tree_light"]]], ["gift_boxes", GIFTS]]) {
    for (const steps of day) {
      const { group, show, rig } = scene(kind);
      let before = null;
      for (let time = 0; time < 12; time += 0.05) {
        show(steps, time);
        const seats = steps.map((_, seat) => rig(seat));
        if (seats[1]) assert.ok(at(seats[0].head).distanceTo(at(seats[1].head)) > 0.3, `${steps} ${time}`);
        const parts = seats.flatMap(({ hands, knees, head }) => [...hands, ...knees, head]).map((node) => group.worldToLocal(at(node)));
        for (const part of parts) assert.ok(part.y > (kind === "gift_boxes" ? 0.04 : 0.02), `${steps} ${time} ${part.y}`);
        if (kind === "christmas_tree") for (const { head } of seats) {
          const { x, z } = group.worldToLocal(at(head));
          assert.ok(Math.hypot(x, z + 0.12) > 0.33, `${steps} ${time} head ${Math.hypot(x, z + 0.12)}`);
        }
        if (before) parts.forEach((part, i) => assert.ok(part.distanceTo(before[i]) < 0.05, `${steps} jumps at ${time} ${part.distanceTo(before[i])}`));
        before = parts;
      }
    }
  }
});

test("a still picture shows every step half done and does not move", () => {
  for (const [kind, day] of [["christmas_tree", TREE], ["gift_boxes", GIFTS]]) {
    const { group, data, show } = scene(kind);
    if (kind === "christmas_tree") data.trimmed = false;
    const state = () => {
      const out = [];
      group.traverse((node) => out.push(node.visible, ...node.position.toArray()));
      return JSON.stringify(out);
    };
    day.forEach((steps, i) => {
      show(steps, 0, false);
      if (kind === "christmas_tree") assert.deepEqual([shown(data.ornaments), data.star.visible, shown(data.lights)], [[3, false, 0], [9, false, 0], [12, true, 0], [12, true, 2]][i]);
      else assert.equal(data.places.every(({ group: place }) => place.visible), i === 1 || i === 2);
      const first = state();
      show(steps, 33, false);
      assert.equal(state(), first);
    });
  }
});
