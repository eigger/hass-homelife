// The comforts of the seasons (O-12): words, the warm floor, the fire, the azaleas, the hammock, the tent and the photo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { animatePhotoFrame, subjectOf } from "../../custom_components/homelife/frontend/scene/camp-photo.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { ViewJournalMethods } from "../../custom_components/homelife/frontend/view/journal.js";
import { build } from "./fixtures/companion-poses.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const CATALOG = read("../../custom_components/homelife/frontend/view/furniture-catalog.js"), SERVER = read("../../custom_components/homelife/comforts.py");
const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", season: "spring", _stdMat: () => new THREE.MeshStandardMaterial(), kit: {} });
// As the server gives them out, for two and for one.
const ONDOL = [["ondol_tuck", "ondol_tuck"], ["ondol_peel", "ondol_peel"], ["ondol_feed", "ondol_taste"], ["ondol_doze", "ondol_warm"], ["ondol_fold", "ondol_gather"]];
const FIRE = [["fire_light", "fire_wait"], ["fire_gaze", "fire_gaze"], ["fire_gaze", "fire_warm"], ["fire_bank", "fire_drowse"]];
const AZALEA = [["azalea_look", "azalea_look"], ["azalea_smell", "azalea_point"], ["azalea_water", "azalea_admire"]];
const HAMMOCK = [["hammock_sway", "hammock_push"], ["hammock_nap", "hammock_push"], ["hammock_nap", "hammock_hum"], ["hammock_stretch", "hammock_greet"]];
const CAMP = [["camp_lamp", "camp_unroll"], ["camp_shadow", "camp_guess"], ["camp_cocoa", "camp_cocoa"], ["camp_dim", "camp_roll"]];
const FRAME = [["frame_look", "frame_look"], ["frame_hold", "frame_listen"], ["frame_return", "frame_smile"]];
const KINDS = {
  ondol_nook: { size: [40, 30], data: "ondol", day: ONDOL, event: "ondol", alone: false },
  fireplace: { size: [40, 32], data: "fire", day: FIRE, event: "fireplace", alone: true },
  azalea_pot: { size: [34, 28], data: "azalea", day: AZALEA, event: "azalea", alone: true },
  hammock: { size: [46, 28], data: "hammock", day: HAMMOCK, event: "hammock", alone: true },
  play_tent: { size: [40, 34], data: "tent", day: CAMP, event: "tent", alone: true },
  photo_frame: { size: [28, 26], data: "frame", day: FRAME, event: "frame", alone: true },
};
const SCALE = 1.55, lies = (step) => /^hammock_(sway|nap)$/.test(step);

function scene(kind) {
  const { size, data: name } = KINDS[kind], group = new THREE.Group(), low = !["hammock", "photo_frame"].includes(kind);
  const built = buildFurnitureModel(ctx, group, kind, size[0] * 0.03, size[1] * 0.03);
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  const residentGroups = new Map(), renderer = { furnitureGroups: new Map([["it", { group }]]), residentGroups };
  // Each of the two as step or [step, walking].
  const show = (steps, time, motion = true, recall = null) => {
    residentGroups.forEach((_, id) => { if (!steps[id]) residentGroups.delete(id); });
    steps.forEach((entry, seat) => {
      const [step, walk] = [entry].flat(), sleeping = lies(step);
      if (residentGroups.get(seat)?.sharedStep !== step) {
        const rig = build("person_casual"), place = sleeping ? built.residentAnchor : built.residentSeats[seat];
        let body = rig.root;
        while (body.parent) body = body.parent;
        body.position.set(place.x, low ? place.y + 0.02 - 0.128 * SCALE : place.y, place.z).applyEuler(group.rotation).add(group.position);
        body.rotation.y = group.rotation.y + place.yaw;
        body.scale.setScalar(SCALE);
        body.userData.rig ??= rig;
        addChoreProp(body, { activity: `shared_${step}`, id: String(seat), seat_index: seat, memory_recall: seat ? null : recall });
        residentGroups.set(seat, { group: body, sharedStep: step, seatIndex: seat, sharedPeer: steps.length > 1 ? String(1 - seat) : null, furnitureId: "it", idlePhase: 0.4 + seat, activity: `shared_${step}`,
          sleeping, baseY: body.position.y, centeredSleepZ: 0, finalRotation: body.rotation.y, sleepTilt: 0 });
      }
      residentGroups.get(seat).recall = seat ? null : recall;
      residentGroups.get(seat).walk = walk ? {} : null;
    });
    group.updateMatrixWorld(true);
    for (const info of residentGroups.values()) {
      applyCharacterMotion(info.group.userData.rig, { activity: info.activity, sitting: low, motion, time, phase: info.idlePhase, furniture: group });
      info.group.updateMatrixWorld(true);
    }
    updateLeisureEffects(renderer, time, motion);
    group.updateMatrixWorld(true);
    for (const info of residentGroups.values()) info.group.updateMatrixWorld(true);
  };
  return { group, data: group.userData[name], show, info: (seat) => residentGroups.get(seat), rig: (seat) => residentGroups.get(seat).group.userData.rig };
}
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const shown = (list) => list.filter((one) => one.visible).length;

test("all of them are in the catalog and every step and record has its words", () => {
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  for (const [kind, { day, event, alone }] of Object.entries(KINDS)) {
    assert.ok(OBJECT_CATEGORIES.props.includes(kind) && CATALOG.includes(`  ${kind}: '<`) && SERVER.includes(`"${kind}"`), kind);
    has(`furniture_${kind}`);
    for (const pair of day) assert.ok(SERVER.includes(`("${pair.join('", "')}")`), `${pair}`);
    for (const step of new Set(day.flat())) {
      const member = { id: "a", kind: "person_casual", activity: "play", shared_step: step };
      assert.equal(residentActivityKey(member), `act_shared_${step}`);
      assert.equal(residentThought(member), `shared_${step}`);
      for (const part of ["act", "emotion", "thought"]) has(`${part}_shared_${step}`);
    }
    for (const name of [`resident_${event}`, ...(alone ? [`resident_${event}_alone`] : [])]) {
      const journal = { local_date: "2026-12-25", event_time: 1798200000, journal: [{ id: "h", event: name, at: 1798190000, resident_id: "a" }] };
      assert.deepEqual(todayHighlights(journal, "UTC").map(({ id }) => id), ["h"]);
      for (const copy of [messages.en, messages.ko]) {
        const own = name.endsWith("alone"), text = ViewJournalMethods.prototype.formatJournalEvent.call({ copy }, { event: name, resident_id: "a", ...(own ? {} : { peer_id: "b", peer_name: "Bora" }) });
        assert.ok(!text.includes("{") && !text.includes(name) && text.includes("Bora") === !own, text);
      }
    }
  }
});

test("the blanket is spread, tangerines turn into peels, and all is put away", () => {
  const { data, show, rig } = scene("ondol_nook");
  const state = () => [data.work.visible, data.folded.visible, shown(data.fruit), shown(data.peels)];
  show([], 0);
  assert.deepEqual(state().slice(0, 2), [false, true]);
  show([["ondol_tuck", true]], 1);
  assert.deepEqual(state().slice(0, 2), [false, true], "nobody is there yet");
  show(ONDOL[0], 2);
  const narrow = data.blanket.scale.x;
  show(ONDOL[0], 10);
  assert.ok(narrow < 0.6 && data.blanket.scale.x === 1);
  assert.deepEqual(state(), [true, false, 6, 0]);
  show(ONDOL[1], 20);
  assert.deepEqual(state(), [true, false, 4, 0]);
  assert.ok(rig(0).prop.userData.warmSeat.whole.visible);
  show(ONDOL[1], 32);
  assert.ok(rig(0).prop.userData.warmSeat.bare.visible && !rig(0).prop.userData.warmSeat.whole.visible);
  show(ONDOL[1], 45);
  assert.deepEqual(state(), [true, false, 2, 2]);
  for (const steps of [ONDOL[2], ONDOL[3]]) {
    show(steps, 60);
    assert.deepEqual(state(), [true, false, 2, 4]);
  }
  show(["ondol_feed", "ondol_warm"], 61);
  assert.deepEqual(state(), [true, false, 2, 4], "whoever is held at the step before holds nobody back");
  show(ONDOL[4], 70);
  assert.deepEqual(state().slice(0, 2), [false, false], "it is in the hands");
  show([], 80);
  assert.deepEqual(state().slice(0, 2), [false, true]);
});

test("the fire takes, burns and goes down without a jump, and is out when nobody is there", () => {
  const { data, show } = scene("fireplace");
  show([], 0);
  assert.ok(data.level === 0 && shown(data.flames) === 0 && !data.light.visible);
  let time = 1, before = 0;
  for (const [steps, low, high] of [[FIRE[0], 0, 1], [FIRE[1], 1, 1], [FIRE[2], 1, 1], [FIRE[3], 0.1, 1]]) {
    for (const end = time + 55; time < end; time += 0.1) {
      show(steps, time);
      assert.ok(data.level >= low && data.level <= high && Math.abs(data.level - before) < 0.02, `${steps} ${time} ${data.level}`);
      before = data.level;
    }
  }
  assert.ok(before < 0.2 && shown(data.flames) > 0, "embers at the end");
  show([], time);
  assert.equal(shown(data.flames), 0);
});

test("the azalea follows the season and is watered from the spout", () => {
  const { group, data, show } = scene("azalea_pot");
  const looks = () => [shown(data.flowers), data.young.visible, data.leaves.visible];
  assert.deepEqual(looks(), [4, true, false]);
  const renderer = Object.assign(Object.create(Diorama3DRenderer.prototype), { furnitureGroups: new Map([["it", { group }]]), updateGarden() {} });
  const colors = {};
  for (const season of ["summer", "autumn", "winter"]) {
    renderer.setSeason(season);
    assert.deepEqual(looks(), [0, false, season !== "winter"], season);
    colors[season] = data.leaves.material.color.getHex();
  }
  assert.notEqual(colors.summer, colors.autumn);
  show(["azalea_look"], 3);
  assert.equal(shown(data.petals), 0, "nothing to fall");
  renderer.setSeason("spring");
  let fell = 0, wet = 0;
  for (let time = 4; time < 20; time += 0.1) {
    show(AZALEA[2], time);
    fell = Math.max(fell, shown(data.petals));
    wet = Math.max(wet, shown(data.drops));
    for (const drop of data.drops) if (drop.visible) assert.ok(drop.position.y > 0.2 && drop.position.y < 0.5, `${drop.position.y}`);
  }
  assert.ok(fell > 0 && wet === 5);
  show(AZALEA[1], 21);
  assert.equal(shown(data.drops), 0);
});

test("the hammock starts gently, carries the sleeper along and dies down", () => {
  const { group, data, show, info } = scene("hammock");
  show([], 0);
  assert.equal(data.sling.rotation.x, 0);
  let wide = 0, last = null, spot = null, time = 0;
  const cloth = (step) => { for (const end = time + 20; time < end; time += 0.05) {
    show([step, "hammock_push"], time);
    const swing = data.sling.rotation.x;
    if (last !== null) assert.ok(Math.abs(swing - last) < 0.02, `${time} ${swing - last}`);
    // Seen from the cloth the sleeper stays where they are.
    const here = data.sling.worldToLocal(info(0).group.position.clone());
    spot ??= here;
    assert.ok(here.distanceTo(spot) < 1e-3, `${time} ${here.distanceTo(spot)}`);
    last = swing;
    wide = Math.max(wide, Math.abs(swing));
  } };
  cloth("hammock_sway");
  cloth("hammock_nap");
  assert.ok(wide > 0.1 && wide < 0.12, `${wide}`);
  for (const end = time + 10; time < end; time += 0.05) {
    show(HAMMOCK[3], time);
    assert.ok(Math.abs(data.sling.rotation.x - last) < 0.02);
    last = data.sling.rotation.x;
  }
  assert.equal(Math.abs(last), 0);
  assert.equal(group.rotation.y, 0.7);
});

test("the lantern is lit, shadows change on the wall and the bags are rolled up", () => {
  const { data, show } = scene("play_tent");
  const state = () => [shown(data.bags), shown(data.rolls), data.screen.visible];
  show([], 0);
  assert.deepEqual([data.level, ...state()], [0, 0, 2, false]);
  show([["camp_lamp", true]], 1);
  assert.equal(data.level, 0, "nobody is there yet");
  let time = 2, before = 0;
  const animals = new Set();
  for (const steps of CAMP) for (const end = time + 40; time < end; time += 0.1) {
    show(steps, time);
    assert.ok(Math.abs(data.level - before) < 0.08, `${steps} ${time} ${data.level}`);
    before = data.level;
    const packing = steps[0] === "camp_dim";
    assert.deepEqual(state(), [packing ? 0 : 2, packing ? 1 : 0, steps[0] === "camp_shadow"]);
    if (data.screen.visible) {
      assert.equal(shown(data.animals), 1);
      animals.add(data.animals.findIndex((one) => one.visible));
    }
  }
  assert.ok(animals.size === 3 && before === 0);
  show(["camp_dim"], time);
  assert.deepEqual(state(), [0, 2, false], "alone nobody holds one");
  show([], time + 1);
  assert.deepEqual([data.level, ...state()], [0, 0, 2, false]);
});

test("the photo is of the memory that is told, on the table and in the hands", () => {
  const { data, show, rig } = scene("photo_frame");
  const subject = () => Object.keys(data.pictures).filter((name) => data.pictures[name].visible);
  show([], 0);
  assert.deepEqual([data.main.visible, subject()], [true, ["hills"]]);
  const pictured = SERVER.match(/PICTURED = frozenset\(([^)]*)\)/)[1].match(/\w+(?=")/g);
  assert.equal(pictured.length, 11);
  for (const kind of pictured) {
    assert.notEqual(subjectOf(kind), "hills", kind);
    const teller = { kind: "person_casual", activity: "rest", shared_step: "frame_hold", memory_recall: kind };
    assert.equal(residentThought(teller), `recall_${kind}`);
    for (const lang of ["en", "ko"]) assert.ok(messages[lang][`thought_recall_${kind}`] && messages[lang][`emotion_recall_${kind}`], kind);
    assert.equal(residentThought({ ...teller, shared_step: "frame_look" }), "shared_frame_look");
  }
  show(FRAME[0], 1, true, "gift");
  assert.deepEqual([data.main.visible, subject()], [true, ["gift"]]);
  show(FRAME[1], 2, true, "gift");
  assert.ok(!data.main.visible && rig(0).prop.visible && !rig(1).prop);
  show(FRAME[2], 3, true, "gift");
  assert.deepEqual([data.main.visible, subject()], [true, ["gift"]]);
  // The friend, who came first, may have a memory of their own in mind.
  const friend = { sharedStep: "frame_look", seatIndex: 1, recall: "first_snow" }, host = { sharedStep: "frame_look", seatIndex: 0, recall: "gift" };
  animatePhotoFrame(data, [friend, host]);
  assert.deepEqual(subject(), ["gift"]);
  show([], 4);
  assert.deepEqual([data.main.visible, subject()], [true, ["hills"]]);
});

test("nobody jumps, sinks into the floor or bumps heads", () => {
  for (const [kind, { day, alone }] of Object.entries(KINDS)) {
    for (const steps of [...day, ...(alone ? [...new Set(day.map(([step]) => step))].map((step) => [step]) : [])]) {
      const { group, show, rig } = scene(kind);
      let before = null;
      for (let time = 0; time < 12; time += 0.05) {
        show(steps, time);
        const seats = steps.map((_, seat) => rig(seat));
        if (seats[1]) assert.ok(at(seats[0].head).distanceTo(at(seats[1].head)) > 0.3, `${steps} ${time}`);
        const parts = seats.flatMap(({ hands, knees, head }) => [...hands, ...knees, head]).map((node) => group.worldToLocal(at(node)));
        for (const part of parts) assert.ok(part.y > 0.02, `${steps} ${time} ${part.y}`);
        if (before) parts.forEach((part, i) => assert.ok(part.distanceTo(before[i]) < 0.05, `${steps} jumps at ${time} ${part.distanceTo(before[i])}`));
        before = parts;
      }
    }
  }
});

test("a still picture shows every step and does not move", () => {
  for (const [kind, { day }] of Object.entries(KINDS)) {
    const { group, show, info } = scene(kind);
    const state = () => {
      const out = [];
      for (const root of [group, info(0).group, info(1).group]) root.traverse((node) => out.push(node.visible, ...node.position.toArray(), ...node.quaternion.toArray(), ...node.scale.toArray()));
      return JSON.stringify(out);
    };
    for (const steps of day) {
      show(steps, 0, false);
      const first = state();
      show(steps, 33, false);
      assert.equal(state(), first, `${steps}`);
    }
  }
});
