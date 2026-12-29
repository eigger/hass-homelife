// Every activity that has a name on screen (strings.js act_*) must move a clay person in its own way.
// A new activity without a motion fails here; so does an entry of GAPS that has been given one.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { POSES } from "../../custom_components/homelife/frontend/scene/pose-table.js";
import { SEAT_ROUND } from "../../custom_components/homelife/frontend/scene/seat-motion.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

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
const STEPS = { computer: "computerMode", coffee: "coffeeStage", wash: "washStep", mirror: "mirrorStep", ball: "ballStep" };

// How far each joint of a person travels over sixteen seconds of an activity.
function travel(key) {
  const split = key === "wash_dishes" ? null : key.match(/^(computer|coffee|wash|mirror|ball)_(.+)$/);
  const activity = split ? split[1] : key;
  const { group } = context()._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, false);
  const rig = group.userData.rig;
  addChoreProp(group, { id: "a", activity, coffee_stage: split?.[2], mirror_step: split?.[2], wash_step: split?.[2] });
  const lo = [], hi = [];
  for (let time = 100; time < 116; time += 0.1) {
    applyCharacterMotion(rig, { activity, motion: true, time, phase: 0, ...(split ? { [STEPS[activity]]: split[2] } : {}) });
    const now = [rig.head, rig.spine, ...rig.arms, ...rig.elbows, ...rig.legs, ...rig.knees].flatMap(({ rotation: r }) => [r.x, r.y, r.z]);
    now.forEach((value, i) => { lo[i] = Math.min(lo[i] ?? value, value); hi[i] = Math.max(hi[i] ?? value, value); });
  }
  const range = hi.map((value, i) => value - lo[i]);
  // The same up and down of both arms that anything held gets.
  const waving = Boolean(rig.prop) && range.filter((v) => v > 0.05).length === 2 && Math.abs(Math.max(...range) - 0.36) < 0.01;
  return { moved: Math.max(...range), waving };
}
const MOVES = 0.25;

// Known gaps and the item of docs/RESIDENT-ACTION-DESIGN.md that closes each one.
const GAPS = {};
// Poses of their own that move only a little.
const CALM = ["wash:dry", "wash:hands", "mirror:straighten", "ball:wait", "exercise_stretch", "exercise_yoga", "look_calendar", "warm_floor", "muse"];
// Motions this bare person cannot show: they need a partner, a seat, a station, a book or the scene.
const ELSEWHERE = {
  "a partner (social-motion.js)": ["shared_meal", "shared_tea", "social", "pet_stroke", "pet_brush", "pet_clip_leash"],
  "weather gear, throws and dodges (yard-weather.test.mjs)": ["rain_walk", "snow_throw", "snow_dodge"],
  "a leash in the hand (pet-care.test.mjs)": ["pet_show_leash"],
  "a board and its box (play-motion.test.mjs)": ["shared_pack"],
  "the computer and its observer (computer.test.mjs)": ["game_watch", "computer_design", "computer_coding", "computer_debug", "computer_launch"],
  "a seat (seat-motion.js, below)": ["sit"],
  "a seat, a screen, a book or a bed (rest-motion.js)": ["tv", "read", "computer", "computer_type", "sleep", "nap", "doze", "shared_pyeongsang_nap", "shared_hammock_sway", "shared_hammock_nap"],
  "a dish or a station (work-motion.js, meal-motion.js)": ["meal_induction", "meal_rice_cooker", "meal_oven", "meal_toaster", "meal_microwave", "meal_fruit_basket", "meal_eat", "meal_kimchi", "meal_kimchi_fridge", "wash_dishes", "cook_hob"],
  "an easel (characters.js)": ["create"],
  "the tool stand (leisure-effects.js)": ["household_take_tool"],
  "the same activity as fresh_air": ["clean_air"],
  // Only the name differs out of doors; the brush itself is checked in floor-care.test.mjs.
  "the same activity as sweep": ["sweep_yard"],
  "a privacy screen or water (shower effects)": ["toilet", "toilet_flush", "shower"],
  "without furniture, the pose of exercise_stretch, rest and warm_floor (resident-idle.test.mjs)": ["stretch", "stroll", "floor_sit"],
  "the step it is sent with": ["wash"],
  "no body: out of the house": ["outing_away", "family_away"],
  "the same activity as read": ["read_borrowed"],
  "an instrument or a song to hear (music.test.mjs)": ["music_practice", "music_recital", "music_listening"],
};
// Only pets, the robot or Mori do these.
const OTHERS = /^(cat_|dog_|pet_(welcome|breeze|bask|groove|watch_tv|wave|pounce|nuzzle|bed|alert|care_|gather$|brushed$|leash_)|ball_(chase|fetch|roll)$|eat_bowl$|groom$|(flee|chase)_vacuum$|charge$|look_around$)/;

test("every named activity has a motion of its own, or is a known gap", () => {
  const calm = CALM.map((key) => key.replace(":", "_"));
  for (const key of CALM) assert.ok(POSES[key], `${key} has a pose`);
  const elsewhere = Object.values(ELSEWHERE).flat();
  const keys = Object.keys(messages.en).filter((key) => key.startsWith("act_")).map((key) => key.slice(4));
  for (const key of [...Object.keys(GAPS), ...calm, ...elsewhere]) assert.ok(keys.includes(key), `${key} is still an activity`);
  for (const key of keys) {
    if (OTHERS.test(key) || calm.includes(key) || elsewhere.includes(key)) continue;
    const { moved, waving } = travel(key);
    const own = moved >= MOVES && !waving;
    if (GAPS[key]) assert.ok(!own, `${key} moves now: take it out of GAPS (${GAPS[key]})`);
    else assert.ok(own, `${key} has no motion of its own (${moved.toFixed(2)} rad)`);
  }
});

// ------------------------------------------------------------------ ACT-53..55
const SEATS = { chair: [22, 22], dining_table: [34, 26], tea_table: [34, 26], board_game: [34, 26], armchair: [26, 24], sofa: [42, 24] };
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
function sitter(kind, second = false) {
  const ctx = context();
  const model = new THREE.Group();
  const [w, d] = SEATS[kind].map((v) => v * 0.03);
  const built = buildFurnitureModel(ctx, model, kind, w, d);
  model.userData.contacts = built.contacts ?? null;
  const { group } = ctx._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, true);
  const rig = group.userData.rig;
  const seat = built.residentSeats?.[second ? 1 : 0] ?? built.residentAnchor;
  group.position.set(seat.x, seat.y - 0.114 * 1.55, seat.z);
  group.rotation.y = seat.yaw;
  group.scale.setScalar(1.55);
  rig.seat = kind;
  const pose = (time, options = {}) => {
    applyCharacterMotion(rig, { activity: "sit", sitting: true, motion: true, time, phase: 0, furniture: model, ...options });
    group.updateMatrixWorld(true);
    model.updateMatrixWorld(true);
    return joints(rig);
  };
  return { ctx, model, group, rig, pose };
}
const joints = (rig) => [rig.head, rig.spine, ...rig.arms, ...rig.elbows, ...rig.legs, ...rig.knees].flatMap(({ rotation: r }) => [r.x, r.y, r.z]);
const furthest = (a, b) => Math.max(...a.map((value, i) => Math.abs(value - b[i])));

test("sitting shows a different act every round, smoothly, without leaving the seat", () => {
  for (const kind of Object.keys(SEATS)) {
    const { group, rig, pose } = sitter(kind);
    const root = group.position.clone(), hips = rig.pelvis.position.clone();
    const base = pose(0, { motion: false });
    const middles = [];
    let previous = pose(0);
    for (let time = 1 / 30; time < SEAT_ROUND * 10; time += 1 / 30) {
      const now = pose(time);
      assert.ok(furthest(now, previous) < 0.2, `${kind} jumps ${furthest(now, previous).toFixed(3)} at ${time.toFixed(2)}`);
      previous = now;
      assert.ok(group.position.equals(root) && rig.pelvis.position.equals(hips), `${kind} keeps its seat`);
      for (const leg of rig.legs) assert.ok(leg.rotation.x <= -Math.PI / 2 + 1e-9, `${kind} legs stay above the seat`);
    }
    for (let round = 0; round < 10; round++) {
      assert.ok(furthest(pose(round * SEAT_ROUND), base) < 0.03, `${kind} starts round ${round} from the base pose`);
      middles.push(pose(round * SEAT_ROUND + 3.3));
    }
    for (let i = 1; i < 10; i++) assert.ok(furthest(middles[i], middles[i - 1]) > 0.15, `${kind} round ${i} repeats`);
    assert.ok(furthest(middles[0], base) > 0.15, kind);
  }
});

test("a sitter's hands lie on the armrests or the near edge of the table", () => {
  for (const kind of ["chair", "armchair"]) {
    const { model, rig, pose } = sitter(kind);
    pose(0, { motion: false });
    for (const hand of [0, 1]) {
      const gap = Math.min(...model.userData.contacts.armrests.map((point) => at(rig.hands[hand]).distanceTo(at(model, point))));
      assert.ok(gap < 0.05, `${kind} hand ${hand} ${gap.toFixed(3)}`);
    }
  }
  for (const kind of ["dining_table", "tea_table", "board_game"]) for (const second of [false, true]) {
    const { model, rig, pose } = sitter(kind, second);
    pose(0, { motion: false });
    const edge = at(model, model.userData.contacts.edges[second ? 1 : 0]);
    for (const hand of rig.hands) {
      assert.ok(Math.abs(at(hand).x - edge.x) < 0.04 && Math.abs(at(hand).y - edge.y) < 0.02, `${kind} ${second}`);
    }
  }
});

test("a yawn is rare on the sofa, and talk, held things and missing seats leave the motion out", () => {
  const { rig, pose } = sitter("sofa");
  const yawns = Array.from({ length: 10 }, (_, round) => { pose(round * SEAT_ROUND + 4.4); return at(rig.hands[1]).distanceTo(at(rig.head, rig.head.userData.contacts.mouth)) < 0.09 && rig.eyes[0].mesh.scale.y < 0.3; });
  assert.equal(yawns.filter(Boolean).length, 2);
  const still = pose(4.4, { motion: false });
  pose(33);
  assert.deepEqual(pose(20, { motion: false }), still);
  rig.seat = null;
  const plain = pose(4.4);
  rig.seat = "sofa";
  assert.ok(furthest(pose(4.4), plain) > 0.15);
  assert.ok(furthest(pose(4.4, { arriving: true }), plain) < 0.05);
  rig.prop = new THREE.Group();
  rig.prop.userData = {};
  const held = pose(4.4);
  rig.seat = null;
  assert.deepEqual(pose(4.4), held);
});
