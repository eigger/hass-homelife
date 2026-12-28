// A memory card played again (MEM-02): the play is built from the kept record alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CARD_GROUPS } from "../../custom_components/homelife/frontend/memory-cards.js";
import { buildReplay, canReplay, CARD_STAGES, compressSteps, KNOWN_STEPS, replayable, SHARED_STAGES, stepLength }
  from "../../custom_components/homelife/frontend/memory-replay.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { releaseShared } from "../../custom_components/homelife/frontend/memory-player.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { build } from "./fixtures/companion-poses.mjs";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";

const python = (name) => readFileSync(new URL(`../../custom_components/homelife/${name}.py`, import.meta.url), "utf8");
const CARD_IDS = CARD_GROUPS.flatMap((group) => group.cards.map(([id]) => id));
const WHO = [{ id: "mori", name: "Mori" }, { id: "p1", name: "Ada" }];
const card = { count: 1, first: 1700000000, last: 1700000000, who: WHO };
const scene = (cardId, more = {}) => ({
  version: 1, event: `resident_${cardId}`, at: 1700000000, season: "autumn", step_seconds: 55,
  room: { id: "r", kind: "living", name: "Den", width: 4, height: 3, wallpaper: "blush", floor: "default", yard: false },
  actors: [{ id: "mori", name: "Mori", kind: "mori", color: "#98bd5e" }, { id: "p1", name: "Ada", kind: "person_casual", color: "#f00" }],
  furniture: [{ id: "it", kind: SHARED_STAGES[cardId].piece, x: 40, y: 40, rotation: 90, color: "default", material: "default" }],
  steps: SHARED_STAGES[cardId].steps.map(([a, b]) => ({ cast: [a, b].map((step, seat) =>
    ({ actor: seat ? "p1" : "mori", step, activity: "play", furniture_id: "it", seat_index: seat, x: 40, y: 40 })) })),
  extra: {}, ...more,
});

test("every card of the book can be staged", () => {
  assert.deepEqual(CARD_IDS.filter((id) => !replayable(id)), []);
  assert.deepEqual([...Object.keys(SHARED_STAGES), ...Object.keys(CARD_STAGES)].sort(), [...CARD_IDS].sort());
});

test("the usual steps of the shared events are those the server plans", () => {
  // Compared without the line breaks the formatter puts into a long tuple.
  const flat = (text) => text.replace(/\s+/g, "").replace(/,\)/g, ")");
  const source = flat(["kimjang", "birthday", "holidays", "christmas", "pyeongsang", "yutnori", "comforts", "snowman"]
    .map(python).join("\n"));
  for (const [id, stage] of Object.entries(SHARED_STAGES)) {
    for (const [a, b] of stage.steps) assert.ok(source.includes(`("${a}","${b}")`), `${id}: ${a}, ${b}`);
    if (stage.alone) assert.ok(source.includes(`(${stage.alone.map((step) => `"${step}"`).join(",")})`), `${id} alone`);
    assert.ok(source.includes(`"${stage.piece}"`), stage.piece);
  }
});

test("every step can be said aloud in both languages", () => {
  for (const step of KNOWN_STEPS) {
    for (const copy of [messages.en, messages.ko]) assert.ok(copy[`act_shared_${step}`], step);
  }
});

test("each card plays for ten to fifteen seconds from a kept moment or none", () => {
  for (const id of CARD_IDS) {
    for (const record of [null, scene("kimjang", { steps: undefined, furniture: [] })]) {
      const replay = buildReplay(id, record, card, {});
      assert.ok(!replay.problem, `${id}: ${replay.problem}`);
      assert.equal(replay.approximate, true);
      const total = replay.steps.length * replay.seconds;
      assert.ok(total >= 10 && total <= 15, `${id}: ${total}`);
      for (const step of replay.steps) {
        const room = step.snapshot(replay.at);
        const { furniture, openings, residents, spaces } = room.apartment;
        assert.equal(spaces.length, 1);
        assert.equal(residents.length, 2, id);
        for (const member of residents) {
          if (member.furniture_id) assert.ok(furniture.some((item) => item.id === member.furniture_id), id);
          if (member.opening_id) assert.ok(openings.some((item) => item.id === member.opening_id), id);
        }
      }
    }
  }
});

test("a kept scene is shown as it was, with nothing taken from the home of today", () => {
  const replay = buildReplay("kimjang", scene("kimjang"), card,
    { residents: [{ id: "p1", kind: "cat", color: "#000" }] });
  assert.equal(replay.approximate, false);
  assert.equal(replay.steps.length, 5);
  const room = replay.steps[1].snapshot(replay.at);
  assert.equal(room.apartment.spaces[0].wallpaper, "blush");
  assert.equal(room.apartment.rotations.it, 90);
  assert.deepEqual(room.apartment.residents.map((member) => [member.kind, member.shared_step]),
    [["mori", "kimjang_rub"], ["person_casual", "kimjang_rub"]]);
});

test("an old card takes the looks of whoever is still here, and a plain one otherwise", () => {
  const replay = buildReplay("greeting", null, card, { residents: [{ id: "p1", kind: "cat", color: "#123456" }] });
  assert.deepEqual(replay.actors.map(({ kind, color }) => [kind, color]),
    [["person_casual", "#6c92b8"], ["cat", "#123456"]]);
  assert.equal(replay.keptRoom, false);
});

test("one alone does what one does alone, and two are needed for the rest", () => {
  const solo = { ...card, who: [WHO[0]] };
  const replay = buildReplay("fireplace", null, solo, {});
  assert.deepEqual(replay.steps.map((step) => step.names), [["fire_light"], ["fire_gaze"], ["fire_warm"], ["fire_bank"]]);
  assert.equal(buildReplay("seollal", null, solo, {}).problem, "who");
});

test("what cannot be shown faithfully says so", () => {
  assert.equal(buildReplay("nothing", null, card, {}).problem, "card");
  assert.equal(buildReplay("kimjang", scene("kimjang", { version: 2 }), card, {}).problem, "version");
  const odd = scene("kimjang");
  odd.steps[0].cast[0].step = "dance_on_the_roof";
  assert.equal(buildReplay("kimjang", odd, card, {}).problem, "steps");
  const gone = scene("kimjang", { furniture: [] });
  assert.equal(buildReplay("kimjang", gone, card, {}).problem, "steps");
  assert.equal(buildReplay("greeting", null, { ...card, who: [] }, {}).problem, "who");
});

test("repeated steps are shown once and a long run is sampled", () => {
  assert.equal(compressSteps([[1], [1], [2]]).length, 2);
  const long = compressSteps(Array.from({ length: 16 }, (_, i) => [i]));
  assert.equal(long.length, 6);
  assert.deepEqual([long[0], long.at(-1)], [[0], [15]]);
  for (let count = 3; count <= 6; count++) assert.ok(count * stepLength(count) >= 10 && count * stepLength(count) <= 15);
});

test("the tree is bare until the lights are on", () => {
  const replay = buildReplay("tree_trim", null, card, {});
  const trimmed = replay.steps.map((step) => step.snapshot(replay.at).apartment.furniture[0].trimmed);
  assert.deepEqual(trimmed, [false, false, false, false]);
});

test("the words of the replay are in both languages", () => {
  const keys = Object.keys(messages.en).filter((key) => key.startsWith("replay"));
  assert.ok(keys.length >= 10);
  for (const key of keys) assert.ok(messages.ko[key], key);
});

test("the button is offered only where the play can be shown", () => {
  const one = [{ id: "mori", name: "Mori" }];
  const two = [...one, { id: "cat1", name: "Nabi" }];
  const card = (who, scene = false) => ({ count: 1, first: 1, last: 1700000000, who, scene });
  for (const id of CARD_IDS) {
    for (const value of [card(one), card(two), card([]), card(one, true)]) {
      const problem = buildReplay(id, null, value, {}).problem;
      // A kept scene brings its own actors, which a card without the record cannot tell.
      if (!value.scene) assert.equal(canReplay(id, value), !problem, `${id} ${value.who.length}`);
    }
    assert.equal(canReplay(id, card(two)), true, id);
    assert.equal(canReplay(id, card([])), false, id);
  }
  assert.equal(canReplay("seollal", card(one)), false);
  assert.equal(canReplay("seollal", card(one, true)), true);
  assert.equal(canReplay("nothing", card(two)), false);
});

test("what two do together is drawn with people, whatever they have since become", () => {
  const who = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
  const residents = [{ id: "a", kind: "robot", color: "#111111" }, { id: "b", kind: "person_dress", color: "#222222" }];
  const card = { count: 1, first: 1, last: 1700000000, who };
  const shared = buildReplay("seollal", null, card, { residents });
  assert.deepEqual(shared.actors.map((actor) => actor.kind), ["person_casual", "person_dress"]);
  // A moment of one's own keeps the creature as it is.
  assert.equal(buildReplay("music", null, card, { residents }).actors[0].kind, "robot");
});

test("a play lasts 10 to 15 seconds, with one resident as with two", () => {
  const who = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
  for (const id of CARD_IDS) {
    for (const value of [who, who.slice(0, 1)]) {
      const replay = buildReplay(id, null, { count: 1, first: 1, last: 1700000000, who: value }, {});
      if (replay.problem) continue;
      const total = replay.seconds * replay.steps.length;
      assert.ok(total >= 10 && total <= 15, `${id} ${value.length} ${total}`);
    }
  }
});

test("what the replay drew of the shared resources is let go of", () => {
  const texture = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ map: texture });
  const cached = new THREE.MeshBasicMaterial();
  const geometry = new THREE.BoxGeometry();
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  const released = [];
  for (const resource of [texture, material, cached, geometry]) resource.addEventListener("dispose", () => released.push(resource));
  releaseShared({ scene, sharedMaterials: new Set([cached]), sharedGeometries: new Set() });
  assert.equal(new Set(released).size, 4);
});

test("a kept room with a piece added is not called the room of then", () => {
  const moment = { version: 1, event: "resident_work_saved", at: 1700000000, season: "autumn",
    room: { id: "home", kind: "living", name: "", width: 4, height: 3, wallpaper: "default", floor: "default", yard: false },
    actors: [{ id: "a", name: "A", kind: "person_casual", color: "#111111" }], furniture: [] };
  assert.equal(buildReplay("artwork", moment, { who: moment.actors, last: moment.at }, {}).keptRoom, false);
  moment.furniture = [{ id: "d", kind: "desk", x: 40, y: 40, rotation: 0, color: "default", material: "default" }];
  assert.equal(buildReplay("artwork", moment, { who: moment.actors, last: moment.at }, {}).keptRoom, true);
});

test("a meal is played with a dish and a spoon, not with the table it is eaten at", () => {
  const cooks = python("planner/rules/meals") + python("kimjang");
  for (const [id, kimchi] of [["meal", false], ["new_kimchi", true]]) {
    const [first] = buildReplay(id, null, card, {}).steps;
    for (const member of first.snapshot(1700000000).apartment.residents) {
      assert.equal(member.furniture_kind, "dining_table");
      assert.ok(Number.isInteger(member.seat_index));
      assert.ok(cooks.includes(`"${member.meal_kind}"`), member.meal_kind);
      const rig = build("person_casual");
      addChoreProp(rig.root, member);
      // Both are what the hands and the place at the table hold on to: without them the bowl hangs in the air.
      assert.ok(rig.prop.userData.meal && rig.prop.userData.spoon, `${id}: ${member.meal_kind}`);
      assert.equal(Boolean(rig.prop.userData.topping && rig.prop.userData.side), kimchi);
    }
  }
});

test("the plant of a parcel comes up into the hands of a person who stands at the box", () => {
  const person = { id: "p", name: "P", kind: "person_casual", color: "#111111" };
  const cat = { id: "c", name: "C", kind: "cat", color: "#222222" };
  const moment = (actors, width, height, furniture = []) => ({ version: 1, at: 1700000000, season: "autumn", actors, furniture,
    room: { id: "r", kind: "living", name: "", width, height, wallpaper: "default", floor: "default", yard: false } });
  const desk = { id: "d", kind: "desk", x: 30, y: 15, rotation: 0, color: "default", material: "default" };
  for (const record of [null, moment([cat, person], 2, 2), moment([person], 3, 2, [desk]), moment([person, cat], 6, 5)]) {
    const replay = buildReplay("parcel", record, card, {});
    assert.equal(replay.steps.length, 2);
    replay.steps.forEach((step, index) => {
      const now = 1700000000, room = step.snapshot(now), [space] = room.apartment.spaces, [box] = room.events.active;
      const lead = room.apartment.residents.filter((member) => member.event_role === "lead");
      assert.equal(lead.length, 1);
      assert.ok(lead[0].kind.startsWith("person_") && lead[0].event_id === box.id);
      const at = (member) => [member.x * space.width / 100, member.y * space.height / 100];
      const [x, y] = at(lead[0]);
      assert.ok(Math.abs(x - box.offset[0]) < 1e-9 && Math.abs(box.offset[1] - y - 0.52) < 1e-9);
      for (const member of room.apartment.residents) {
        const [mx, my] = at(member);
        assert.ok(mx > 0.2 && mx < space.width - 0.2 && my > 0.2 && my < space.height - 0.2, `${mx}, ${my} in ${space.width} x ${space.height}`);
      }
      // Opened while one looks on, and already in the hands in the next picture.
      assert.equal(box.phase, "opened");
      assert.ok(index ? now - box.opened > 5 : box.opened > now);
    });
  }
  const pets = buildReplay("parcel", moment([cat], 3, 3), card, {});
  assert.notEqual(pets.steps[0].snapshot(1).events.active[0].phase, "opened");
});
