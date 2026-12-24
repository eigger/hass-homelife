// The birthday table (O-12): words, the soup, what is laid out, chosen and held up, the cake, and the end.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";
import { residentOutfit } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { PICKS, SPOT } from "../../custom_components/homelife/frontend/scene/birthday.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { ViewJournalMethods } from "../../custom_components/homelife/frontend/view/journal.js";
import { build } from "./fixtures/companion-poses.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const CATALOG = read("../../custom_components/homelife/frontend/view/furniture-catalog.js"), ICONS = read("../../custom_components/homelife/frontend/activity-icons.js");
const SERVER = read("../../custom_components/homelife/birthday.py");
const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: () => new THREE.MeshStandardMaterial(), kit: {} });
// As the server gives them out, for two and for one.
const SOUP = [["birthday_wait", "birthday_serve"], ["birthday_soup", "birthday_soup"], ["birthday_wipe", "birthday_clear"]];
const DOL = [["dol_look", "dol_offer"], ["dol_pick", "dol_cheer"], ["dol_raise", "dol_clap"], ["dol_taste", "dol_feed"], ["dol_wipe", "dol_clear"]];
const CAKE = [["cake_wait", "cake_light"], ["cake_blow", "cake_sing"], ["cake_eat", "cake_eat"], ["cake_wipe", "cake_clear"]];
const ALONE = [["cake_light"], ["cake_blow"], ["cake_eat"], ["cake_clear"], ["birthday_serve"], ["birthday_soup"], ["birthday_clear"], ["dol_look"], ["dol_pick"], ["dol_raise"], ["dol_eat"], ["dol_clear"]];
const ALL = [...SOUP, ...DOL, ...CAKE, ...ALONE], STEPS = [...new Set(ALL.flat())];

function scene(pick = "mic") {
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "dol_table", 40 * 0.03, 34 * 0.03);
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  const data = group.userData.birthday, residentGroups = new Map();
  const renderer = { furnitureGroups: new Map([["table", { group }]]), residentGroups };
  // Each of the two as step or [step, walking].
  const show = (steps, time, motion = true) => {
    residentGroups.forEach((_, id) => { if (!steps[id]) residentGroups.delete(id); });
    steps.forEach((entry, seat) => {
      const [step, walk] = [entry].flat();
      if (residentGroups.get(seat)?.sharedStep !== step) {
        const rig = build("person_casual"), place = built.residentSeats[seat];
        let body = rig.root;
        while (body.parent) body = body.parent;
        body.position.set(place.x, place.y + 0.02 - 0.128 * 1.55, place.z).applyEuler(group.rotation).add(group.position);
        body.rotation.y = group.rotation.y + place.yaw;
        body.scale.setScalar(1.55);
        body.userData.rig ??= rig;
        const dolPick = step.startsWith("dol") ? pick : undefined;
        addChoreProp(body, { activity: `shared_${step}`, id: String(seat), dol_pick: dolPick });
        residentGroups.set(seat, { group: body, sharedStep: step, dolPick, seatIndex: seat, furnitureId: "table", idlePhase: 0.4 + seat, activity: `shared_${step}` });
      }
      residentGroups.get(seat).walk = walk ? {} : null;
    });
    group.updateMatrixWorld(true);
    for (const info of residentGroups.values()) {
      applyCharacterMotion(info.group.userData.rig, { activity: info.activity, sitting: true, motion, time, phase: info.idlePhase, furniture: group });
      info.group.updateMatrixWorld(true);
    }
    updateLeisureEffects(renderer, time, motion);
    group.updateMatrixWorld(true);
  };
  return { group, data, show, rig: (seat) => residentGroups.get(seat).group.userData.rig };
}
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const mouth = (rig) => at(rig.head, rig.head.userData.contacts.mouth);
const shown = (list) => list.filter((one) => one.visible).length;

test("the table is in the catalog and every step and record has its words", () => {
  assert.ok(!Object.values(OBJECT_CATEGORIES).flat().includes("dol_table"), "it comes out by itself");
  assert.ok(CATALOG.includes("  dol_table: '<"));
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  has("furniture_dol_table");
  for (const step of STEPS) {
    assert.ok(SERVER.includes(`"${step}"`), step);
    const member = { id: "a", kind: "person_casual", activity: "play", shared_step: step };
    assert.equal(residentActivityKey(member), `act_shared_${step}`);
    assert.equal(residentThought(member), `shared_${step}`);
    for (const part of ["act", "emotion", "thought"]) has(`${part}_shared_${step}`);
    assert.match(ICONS, new RegExp(`shared_${step}[ "]`));
    // Hanbok for the first birthday, everyday clothes for breakfast.
    assert.equal(residentOutfit(member), step.startsWith("dol") ? "hanbok" : null);
  }
  assert.ok(SERVER.includes(`PICKS = (${PICKS.map((pick) => `"${pick}"`).join(", ")})`));
  for (const event of ["resident_birthday_cake", "resident_birthday_cake_alone", "resident_birthday_soup", "resident_birthday_soup_alone", "resident_dol", "resident_dol_alone"]) {
    has("journal_" + event);
    const day = { local_date: "2026-09-25", event_time: 1790340000, journal: [{ id: "h", event, at: 1790330000, resident_id: "a" }] };
    assert.deepEqual(todayHighlights(day, "UTC").map(({ id }) => id), ["h"]);
    for (const copy of [messages.en, messages.ko]) for (const detail of PICKS) {
      const text = ViewJournalMethods.prototype.formatJournalEvent.call({ copy }, { event, resident_id: "a", detail, ...(event.endsWith("alone") ? {} : { peer_id: "b", peer_name: "Bora" }) });
      assert.ok(!text.includes("{") && text.includes("Bora") === !event.endsWith("alone"), text);
      if (event.startsWith("resident_dol")) assert.ok(text.includes(copy["dolPick_" + detail]), text);
    }
  }
});

test("the soup is served, eaten from a bowl each and cleared away", () => {
  const { data, show } = scene();
  const bowls = () => data.places.map(({ group, bowl }) => group.visible && bowl.visible);
  show([], 0);
  assert.ok(!data.work.visible, "only the table and the cushions");
  show(SOUP[0], 1);
  assert.ok(data.work.visible && data.breakfast.visible && !data.feast.visible);
  assert.deepEqual(bowls(), [false, true], "the other bowl is on its way");
  show(SOUP[1], 60);
  assert.deepEqual(bowls(), [true, true]);
  const full = data.places[0].soup.position.y;
  assert.ok(full > 0.02 && full < 0.039, "inside the bowl");
  show(SOUP[1], 100);
  assert.ok(data.places[0].soup.position.y < full && !data.places[0].steam[0].visible);
  show(SOUP[2], 120);
  assert.ok(data.work.visible && !data.breakfast.visible && !data.feast.visible);
  show(["birthday_soup"], 200);
  assert.deepEqual(bowls(), [true, false], "alone there is one place");
  show([["birthday_soup", true]], 201);
  assert.ok(!data.work.visible);
});

test("whoever stays behind at the step before does not hold the table back", () => {
  const { data, show } = scene();
  show(["birthday_wait", "birthday_soup"], 10);
  assert.ok(data.places.every(({ bowl }) => bowl.visible));
  show(["birthday_soup", "birthday_clear"], 20);
  assert.ok(!data.breakfast.visible);
  show(["dol_look", "dol_cheer"], 30);
  assert.equal(shown(data.things), PICKS.length);
  show(["dol_wipe", "dol_feed"], 40);
  assert.ok(!data.feast.visible);
});

test("everything is laid out, and the chosen thing is on the table or in a hand, never both", () => {
  for (const pick of PICKS) {
    const { group, data, show, rig } = scene(pick);
    const mine = data.things[PICKS.indexOf(pick)];
    show(DOL[0], 1);
    assert.equal(shown(data.things), 1);
    show(DOL[0], 60);
    assert.equal(shown(data.things), PICKS.length);
    // Nothing lies on top of something else or over the edge.
    for (const [i, one] of data.things.entries()) {
      assert.ok(Math.abs(one.position.x) < 0.18 && Math.abs(one.position.z) < 0.17, pick);
      for (const other of data.things.slice(i + 1)) assert.ok(one.position.distanceTo(other.position) > 0.055, pick);
      const box = new THREE.Box3().setFromObject(one, true).applyMatrix4(group.matrixWorld.clone().invert());
      assert.ok(box.max.y > 0.13);
    }
    show(["dol_look"], 70);
    assert.equal(shown(data.things), PICKS.length, "alone nobody lays it out");
    let held = 0, put = 0, jump = 0;
    for (let time = 0; time < 24; time += 0.05) {
      show(DOL[1], time);
      const { thing } = rig(0).prop.userData.birthday;
      assert.notEqual(thing.visible, mine.visible, `${pick} ${time}`);
      if (thing.visible) held++; else put++;
      // At the moment it changes places the hand is where it lies.
      if (thing.visible !== (jump > 0)) {
        if (time > 0.1) assert.ok(at(thing).distanceTo(at(data.work, SPOT)) < 0.035, `${pick} ${time} ${at(thing).distanceTo(at(data.work, SPOT))}`);
        jump = thing.visible ? 1 : 0;
      }
    }
    assert.ok(held > 60 && put > 40);
    show(DOL[2], 30);
    assert.ok(!mine.visible && rig(0).prop.userData.birthday.thing.visible);
    show(DOL[3], 40);
    assert.ok(mine.visible);
  }
});

test("the choice is held up beside the head, not in the face", () => {
  const { show, rig } = scene();
  for (let time = 0; time < 9; time += 0.1) {
    show(DOL[2], time);
    const { head, prop } = rig(0), hair = new THREE.Box3().setFromObject(head, true);
    const thing = at(prop), face = mouth(rig(0));
    assert.ok(thing.y > face.y, `${time} up`);
    assert.ok(thing.distanceTo(hair.getCenter(new THREE.Vector3())) > 0.2, `${time} ${thing.distanceTo(hair.getCenter(new THREE.Vector3()))}`);
  }
});

test("soup and rice cake get to the mouth", () => {
  // Of whoever sits last: the friend who feeds, or one alone.
  const near = (steps, eater, item) => {
    const { show, rig } = scene();
    let best = 1;
    for (let time = 0; time < 14; time += 0.05) {
      show(steps, time);
      const one = item(rig(steps.length - 1).prop?.userData.birthday);
      if (one.visible) best = Math.min(best, at(one).distanceTo(mouth(rig(eater))));
    }
    return best;
  };
  assert.ok(near(SOUP[1], 1, ({ slice }) => slice) < 0.03);
  assert.ok(near(CAKE[2], 1, ({ slice }) => slice) < 0.03);
  assert.ok(near(DOL[3], 0, ({ bite }) => bite) < 0.1);
  assert.ok(near(["dol_eat"], 0, ({ bite }) => bite) < 0.115);
});

const lit = (data) => data.candles.filter(({ group, flame }) => group.visible && flame.visible).length;

test("the candles are lit one by one, blown out for good and the cake is cut", () => {
  const { data, show, rig } = scene();
  show(CAKE[0], 100);
  assert.ok(data.evening.visible && !data.breakfast.visible && !data.feast.visible && lit(data) === 0);
  let before = 0;
  for (let time = 100; time < 115; time += 0.1) {
    show(CAKE[0], time);
    assert.ok(lit(data) - before === 0 || lit(data) - before === 1);
    before = lit(data);
  }
  assert.equal(before, 5);
  let nearest = 1;
  for (let time = 115; time < 145; time += 0.05) {
    show(CAKE[1], time);
    const now = lit(data), face = mouth(rig(0));
    // Two with a breath, close to them and not in the cake; none comes back.
    assert.ok(now === before || now === Math.max(0, before - 2), `${time} ${before} ${now}`);
    for (const { group } of data.candles) nearest = Math.min(nearest, face.distanceTo(at(group, [0, 0.045, 0])));
    before = now;
  }
  assert.equal(before, 0);
  assert.ok(nearest > 0.06 && nearest < 0.26, `${nearest}`);
  show(CAKE[2], 150);
  assert.ok(data.candles.every(({ group }) => !group.visible));
  assert.equal(shown(data.slices), 6);
  const whole = data.servings[0].piece.scale.x;
  show(CAKE[2], 180);
  assert.ok(data.servings[0].piece.scale.x < whole);
  show(["cake_eat"], 190);
  assert.equal(shown(data.slices), 7, "alone one slice is cut");
  assert.ok(!data.servings[1].group.visible);
  // The next cake has all its candles again.
  show([], 200);
  show(["cake_light"], 210);
  show(["cake_light"], 230);
  show(["cake_blow"], 230.1);
  assert.equal(lit(data), 5);
});

test("nobody jumps, sinks into the mat, bumps heads or leans into the food", () => {
  for (const pair of ALL) {
    const { group, data, show, rig } = scene();
    const seats = pair.map((_, seat) => seat);
    let before = null;
    for (let time = 0; time < 12; time += 0.05) {
      show(pair, time);
      const heads = seats.map((seat) => at(rig(seat).head));
      if (heads[1]) assert.ok(heads[0].distanceTo(heads[1]) > 0.3, `${pair} ${time} ${heads[0].distanceTo(heads[1])}`);
      const parts = seats.flatMap((seat) => [...rig(seat).hands, ...rig(seat).knees, rig(seat).head]).map((node) => group.worldToLocal(at(node)));
      for (const part of parts) assert.ok(part.y > 0.05, `${pair} ${time} above the mat`);
      if (before) parts.forEach((part, i) => assert.ok(part.distanceTo(before[i]) < 0.045, `${pair} jumps at ${time}`));
      before = parts;
      if (data.feast.visible && data.work.visible) for (const seat of seats) assert.ok(mouth(rig(seat)).distanceTo(at(data.cakes[9])) > 0.08, `${pair} ${time} face in the cakes`);
    }
  }
});

test("a still picture shows every step half done and does not move", () => {
  const { data, show } = scene();
  const state = () => JSON.stringify([data.places.map(({ soup, steam }) => [soup, ...steam]), data.things, data.cakes].flat(2).map((one) => [one.visible, ...one.position.toArray(), ...one.scale.toArray()]));
  for (const [pair, check] of [
    [SOUP[0], () => data.breakfast.visible && !data.places[0].bowl.visible],
    [SOUP[1], () => data.places.every(({ bowl }) => bowl.visible)],
    [SOUP[2], () => data.work.visible && !data.breakfast.visible],
    [DOL[0], () => shown(data.things) === 4],
    [DOL[1], () => shown(data.things) === 4],
    [DOL[2], () => shown(data.things) === 4],
    [DOL[3], () => shown(data.things) === 5 && shown(data.cakes) === 7],
    [DOL[4], () => data.work.visible && !data.feast.visible],
    [CAKE[0], () => data.evening.visible && lit(data) === 5],
    [CAKE[1], () => lit(data) === 3],
    [CAKE[2], () => shown(data.slices) === 6 && data.servings.every(({ group }) => group.visible)],
    [CAKE[3], () => data.work.visible && !data.evening.visible],
  ]) {
    show(pair, 0, false);
    assert.ok(check(), `${pair}`);
    const first = state();
    show(pair, 33, false);
    assert.equal(state(), first);
  }
});
