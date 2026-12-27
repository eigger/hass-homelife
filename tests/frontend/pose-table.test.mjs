import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { buildClayHuman, humanBodyOps, humanHeadOps, humanPalette } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { faceZ, CUTE_HEAD_DROP, CUTE_HEAD_SCALE } from "../../custom_components/homelife/frontend/scene/cute-head.js";
import { fieldOf } from "../../custom_components/homelife/frontend/scene/sdf-mesh.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { attachProp } from "../../custom_components/homelife/frontend/scene/character-rig.js";
import { buildKitchen } from "../../custom_components/homelife/frontend/scene/kitchen.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { alignMeal } from "../../custom_components/homelife/frontend/scene/meal-motion.js";
import { blendPose } from "../../custom_components/homelife/frontend/scene/pose-blend.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { POSES, SAME_POSE, USE_BEATS, beatAt, poseKeyOf } from "../../custom_components/homelife/frontend/scene/pose-table.js";
import { crouchLegs, reachArm } from "../../custom_components/homelife/frontend/scene/arm-ik.js";

function person() {
  const scene = new THREE.Scene();
  const g = new THREE.Group();
  g.position.set(0.4, 0.02, -0.3);
  g.rotation.y = 0.7;
  g.scale.setScalar(1.55);
  g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: false, root: g };
  scene.add(g);
  buildClayHuman({ quality: "low", sharedMaterials: new Set() }, g, "person_casual", "#c86a4a", null);
  g.updateMatrixWorld(true);
  return { scene, g, rig: g.userData.rig };
}
// A piece standing where the body does, so its contacts are given ahead of the body in world units.
function standing(g, contacts) {
  const piece = new THREE.Group();
  piece.position.copy(g.position);
  piece.rotation.copy(g.rotation);
  piece.userData.contacts = contacts;
  piece.updateMatrixWorld(true);
  return piece;
}
const worldOf = (node) => { node.updateWorldMatrix(true, false); return node.getWorldPosition(new THREE.Vector3()); };
const selfPoint = (g, x, y, z) => { g.updateWorldMatrix(true, false); return g.localToWorld(new THREE.Vector3(x, y, z)); };
const joints = (rig) => [
  ...rig.spine.rotation.toArray().slice(0, 3), ...rig.head.rotation.toArray().slice(0, 3), rig.pelvis.position.y,
  ...rig.arms.flatMap((arm) => [arm.rotation.x, arm.rotation.z]), ...rig.elbows.map((e) => e.rotation.x),
  ...rig.legs.map((l) => l.rotation.x), ...rig.knees.map((k) => k.rotation.x),
];
// Entries with a clay pose (the rest only carry the simple motion).
const KEYS = Object.keys(POSES).filter((key) => POSES[key].pose);
const SEATED = new Set(["shared_console", "shared_move", "shared_think", "shared_clear", "shared_win", "shared_lose", "read", "bathe",
  "shared_popcorn", "shared_popcorn_share", "shared_popcorn_take", "shared_movie", "shared_movie_laugh", "shared_movie_scare", "shared_movie_clap",
  "shared_puzzle_sort", "shared_puzzle_place", "shared_puzzle_find", "shared_puzzle_done",
  "shared_kimjang_salt", "shared_kimjang_season", "shared_kimjang_rub", "shared_kimjang_feed", "shared_kimjang_taste", "shared_kimjang_pack", "shared_kimjang_tidy",
  "shared_pyeongsang_slice", "shared_pyeongsang_wait", "shared_pyeongsang_eat", "shared_pyeongsang_fan", "shared_pyeongsang_cool", "shared_pyeongsang_lull", "shared_pyeongsang_stretch", "shared_pyeongsang_tidy",
    "shared_seollal_bow", "shared_seollal_receive", "shared_seollal_give", "shared_seollal_thank", "shared_seollal_eat", "shared_chuseok_fill", "shared_chuseok_shape", "shared_chuseok_show", "shared_chuseok_laugh", "shared_chuseok_feed", "shared_chuseok_taste", "shared_holiday_clear", "shared_holiday_wipe",
    "shared_yut_throw", "shared_yut_watch", "shared_yut_move", "shared_yut_point", "shared_yut_cheer", "shared_yut_groan", "shared_yut_gather", "shared_yut_tidy",
    "shared_stew_cook", "shared_stew_wait", "shared_pork_grill", "shared_pork_wait", "shared_pork_eat", "shared_birthday_serve", "shared_dol_look", "shared_dol_pick", "shared_dol_raise", "shared_cake_blow", "shared_tree_hang", "shared_tree_pass", "shared_tree_star", "shared_tree_light", "shared_tree_admire", "shared_gift_give", "shared_gift_open", "shared_gift_hug", "shared_ondol_doze", "shared_fire_gaze", "shared_fire_warm", "shared_azalea_smell", "shared_azalea_water", "shared_camp_shadow", "shared_camp_cocoa"]);
const optionsOf = (key) => {
  const [activity, step] = key.split(":");
  if (activity === "computer") return { activity, computerMode: step, sitting: true };
  if (activity === "coffee") return { activity, coffeeStage: step };
  if (activity === "wash") return { activity, washStep: step };
  if (activity === "mirror") return { activity, mirrorStep: step };
  if (activity === "ball") return { activity: "play", ballStep: step };
  return SEATED.has(activity) ? { activity, sitting: true } : { activity };
};

test("the pose table covers every activity pose and holds only data", () => {
  const expected = ["computer:type", "computer:game", "computer:video", "coffee:brew", "coffee:sip",
    "wash:hands", "wash:face", "wash:teeth", "wash:dry", "refill_bowl", "vacuum_help", "household_hang",
    "cook", "browse_kitchen", "peek_fridge", "water_plant",
    // MOT-04
    "mirror:brush", "mirror:turn", "mirror:straighten", "refill_water", "empty_tank", "watch_machine", "device_start", "cooking_done", "await_finish", "wait_cooking", "smell_coffee", "enjoy_mist", "dance_together", "watch_cover", "music_nod", "watch_game",
    "household_choose_outfit", "household_fold", "household_load", "household_store", "household_collect",
    "shared_console", "shared_move", "shared_think", "shared_clear", "shared_win", "shared_lose",
    // CHOICE-05
    "muse",
    "household_piano", "household_guitar", "household_paint", "household_clean_tank", "household_feed_fish",
    "household_sow", "household_water", "household_harvest", "household_music", "household_shoes",
    "household_bag", "exercise_lift", "exercise_stretch", "exercise_yoga", "ball:throw", "ball:wait",
    "hot_rest", "household_open_shade", "household_close_shade", "household_take_tool",
    "household_clean_floor", "household_return_tool", "sweep", "warm_hands", "warm_floor", "wake_alarm",
    "check_batteries", "welcome_home", "safety_look", "check_soil", "plant_cheer", "take_memo", "check_meter", "watch_stray", "stuffy", "answer_door", "check_mail", "take_umbrella", "look_calendar", "check_panel",
    "create", "read", "drink", "bathe",
    // O-10
    "household_comic", "household_comic_laugh", "household_focus_scope", "household_stargaze", "household_point_star",
    "household_cut_cloth", "household_sew", "household_show_sewing",
    "household_frame_shot", "household_take_photo", "household_check_photo",
    "shared_booth_pose", "shared_booth_heart", "shared_booth_print", "shared_booth_look",
    "shared_popcorn", "shared_popcorn_share", "shared_popcorn_take", "shared_movie", "shared_movie_laugh", "shared_movie_scare", "shared_movie_clap",
    "shared_dart_throw", "shared_dart_watch", "shared_dart_bull", "shared_puzzle_sort", "shared_puzzle_place", "shared_puzzle_find", "shared_puzzle_done",
    "shared_karaoke_sing", "shared_karaoke_clap", "shared_karaoke_duet", "shared_karaoke_bow", "household_headphones_pick", "household_headphones", "household_headphones_groove",
    "household_pick_ice_cream", "household_ice_cream", "household_blend", "household_juice", "household_scrape_plate",
    "household_lay_shirt", "household_iron", "household_show_shirt", "household_take_cloth", "household_wipe", "household_return_cloth", "household_search_box", "household_found_item", "household_take_dustbin", "household_empty_dustbin", "household_scoop_litter",
    // O-12
    "shared_kimjang_salt", "shared_kimjang_season", "shared_kimjang_rub", "shared_kimjang_feed", "shared_kimjang_taste", "shared_kimjang_pack", "shared_kimjang_tidy", "shared_kimjang_store",
    "shared_pyeongsang_slice", "shared_pyeongsang_wait", "shared_pyeongsang_eat", "shared_pyeongsang_fan", "shared_pyeongsang_cool", "shared_pyeongsang_lull", "shared_pyeongsang_stretch", "shared_pyeongsang_tidy",
    "shared_seollal_bow", "shared_seollal_receive", "shared_seollal_give", "shared_seollal_thank", "shared_seollal_eat", "shared_chuseok_fill", "shared_chuseok_shape", "shared_chuseok_show", "shared_chuseok_laugh", "shared_chuseok_feed", "shared_chuseok_taste", "shared_holiday_clear", "shared_holiday_wipe",
    "shared_yut_throw", "shared_yut_watch", "shared_yut_move", "shared_yut_point", "shared_yut_cheer", "shared_yut_groan", "shared_yut_gather", "shared_yut_tidy",
    "shared_stew_cook", "shared_stew_wait", "shared_pork_grill", "shared_pork_wait", "shared_pork_eat", "shared_birthday_serve", "shared_dol_look", "shared_dol_pick", "shared_dol_raise", "shared_cake_blow", "shared_tree_hang", "shared_tree_pass", "shared_tree_star", "shared_tree_light", "shared_tree_admire", "shared_gift_give", "shared_gift_open", "shared_gift_hug", "shared_ondol_doze", "shared_fire_gaze", "shared_fire_warm", "shared_azalea_smell", "shared_azalea_water", "shared_hammock_push", "shared_hammock_stretch", "shared_camp_shadow", "shared_camp_cocoa", "shared_frame_look", "shared_frame_hold", "shared_frame_return", "household_check_jars", "household_cover_jars",
    // PLAY-03
    "shared_snow_warm", "shared_snow_base_a", "shared_snow_base_b", "shared_snow_head_a", "shared_snow_head_b",
    "shared_snow_lift_a", "shared_snow_lift_b", "shared_snow_trim_a", "shared_snow_trim_b", "shared_snow_admire",
    // LIFE-10
    "outing_prepare", "outing_return"];
  assert.deepEqual([...KEYS].sort(), expected.sort());
  // Entries without a clay pose only describe the simple motion.
  for (const [key, entry] of Object.entries(POSES)) if (!entry.pose) assert.ok(entry.simple && !entry.reach && !entry.cycle, key);
  // Plain data: survives a JSON round trip unchanged (no functions or shared objects).
  assert.deepEqual(JSON.parse(JSON.stringify(POSES)), POSES);
  const triple = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  for (const [key, entry] of Object.entries(POSES)) {
    const p = entry.pose;
    const legacy = entry.simple;
    if (legacy) {
      assert.ok(legacy.head === undefined || Number.isFinite(legacy.head), key);
      assert.ok(!legacy.arms || (legacy.arms.length === 2 && legacy.arms.every((v) => v === null || Number.isFinite(v))), key);
      assert.ok(!legacy.swing || (legacy.swing.length === 2 && legacy.swing.every(Number.isFinite)), key);
      if (legacy.prop) assert.ok(triple(legacy.prop.at), key);
    }
    if (!p) continue;
    assert.ok(triple(p.spine) && triple(p.head), key);
    assert.ok(p.arms.length === 2 && p.arms.every((a) => a.length === 2 && a.every(Number.isFinite)), key);
    assert.ok(p.elbows.length === 2 && p.elbows.every(Number.isFinite), key);
    assert.ok(p.crouch === undefined || (p.crouch > 0 && p.crouch < 0.03), key);
    for (const reach of entry.reach ?? []) {
      assert.ok([0, 1].includes(reach.hand), key);
      assert.ok(["self", "work", "prop", "book", "furniture"].includes(reach.on), key);
      assert.ok(triple(reach.at), `${key}: every reach has a point to fall back on`);
      if (reach.on === "furniture") assert.equal(typeof reach.contact, "string", key);
      if (reach.on === "prop") assert.ok(entry.prop || key === "cook", `${key}: a prop target needs a prop`);
    }
    if (entry.prop) {
      assert.ok([0, 1, null, "head"].includes(entry.prop.hand) && triple(entry.prop.offset), key);
    }
    const names = entry.cycle.beats.map(([name]) => name);
    for (const [name, length] of entry.cycle.beats) {
      assert.ok(["reach", "settle", "hold"].includes(name) || USE_BEATS[name], `${key}: unknown beat ${name}`);
      assert.ok(length > 0, key);
    }
    // A reach in the cycle is always undone by a settle before the hold.
    assert.equal(names.includes("reach"), names.includes("settle"), key);
  }
  assert.equal(poseKeyOf("computer", { computerMode: "game" }), "computer:game");
  assert.equal(poseKeyOf("coffee", {}), "coffee:sip");
  assert.equal(poseKeyOf("shower", {}), "wash:dry");
  assert.equal(poseKeyOf("toilet", { washStep: "hands" }), "wash:hands");
  assert.equal(poseKeyOf("mirror", {}), "mirror:brush");
  assert.equal(poseKeyOf("play", { ballStep: "throw" }), "ball:throw");
  assert.equal(poseKeyOf("rest", {}), null);
  for (const [step, same] of Object.entries(SAME_POSE)) {
    assert.ok(!POSES[step] && POSES[same], step);
    assert.equal(poseKeyOf(step), same);
  }
});

test("beats follow named segments with drifting holds and smooth reach", () => {
  const cycle = POSES.refill_bowl.cycle;
  const total = cycle.beats.reduce((sum, [, length]) => sum + length, 0);
  // Pure function of time and phase.
  assert.deepEqual({ ...beatAt(cycle, 12.3, 2) }, { ...beatAt(cycle, 12.3, 2) });
  // Walk a long stretch: the reach weight never jumps, holds stay within ±20%, and phases differ.
  let previous = beatAt(cycle, 0, 0).reach;
  const holds = [];
  let holdStart = null, last = "";
  for (let t = 0; t < 120; t += 0.01) {
    const b = beatAt(cycle, t, 0);
    assert.ok(Math.abs(b.reach - previous) < 0.05, `reach jumps at ${t}`);
    previous = b.reach;
    if (b.name === "hold" && last !== "hold") holdStart = t;
    if (b.name !== "hold" && last === "hold" && holdStart !== null) holds.push(t - holdStart);
    last = b.name;
  }
  const hold = 1.2;
  assert.ok(holds.length > 10);
  for (const length of holds.slice(1)) assert.ok(length > hold * 0.79 - 0.02 && length < hold * 1.21 + 0.02, `hold ${length}`);
  assert.ok(Math.max(...holds) - Math.min(...holds) > 0.05, "holds vary");
  assert.ok(Math.abs(holds.reduce((a, b) => a + b, 0) / holds.length - hold) < 0.1);
  const a = beatAt(cycle, 3, 0), aName = a.name, aU = a.u;
  const b = beatAt(cycle, 3, 1.7);
  assert.ok(aName !== b.name || Math.abs(aU - b.u) > 0.01, "residents are out of step");
  assert.ok(total > 3);
  // A cycle without settle keeps the hands out through its hold.
  assert.equal(beatAt(POSES["computer:type"].cycle, 3.5, 0).reach, 1);
});

test("two-joint IK puts the hand on reachable points and points it at far ones", () => {
  const { g, rig } = person();
  for (const [hand, point] of [[1, [0.06, 0.2, 0.07]], [0, [-0.05, 0.17, 0.06]], [1, [0.1, 0.25, 0.05]], [1, [0.03, 0.22, 0.08]]]) {
    rig.spine.rotation.set(0.1, 0, 0);
    const target = selfPoint(g, ...point);
    assert.ok(reachArm(rig, hand, target));
    const distance = worldOf(rig.hands[hand]).distanceTo(target) / 1.55;
    assert.ok(distance < 1e-3, `hand ${hand} at ${point}: ${distance}`);
  }
  // Out of reach: the arm straightens and points at the target.
  rig.spine.rotation.set(0, 0, 0);
  const far = selfPoint(g, 0.09, 0.05, 0.3);
  reachArm(rig, 1, far);
  const shoulder = worldOf(rig.arms[1]), handAt = worldOf(rig.hands[1]);
  const along = handAt.clone().sub(shoulder).normalize().dot(far.clone().sub(shoulder).normalize());
  assert.ok(along > 0.99, `points at it: ${along}`);
  assert.ok(Math.abs(rig.elbows[1].rotation.x) < 0.2, "nearly straight");
});

test("a crouch lowers the pelvis and keeps the feet on the floor", () => {
  const { g, rig } = person();
  const footOf = (i) => {
    const knee = rig.knees[i];
    knee.updateWorldMatrix(true, false);
    // The foot point below the knee, in the knee's frame at rest.
    return g.worldToLocal(knee.localToWorld(new THREE.Vector3(0, rig.footY - knee.position.y, 0)));
  };
  const before = [footOf(0), footOf(1)];
  crouchLegs(rig, 0.02, rig.footY);
  // The pelvis drops; the shoe turns with the shin, so the body comes back up just enough for the
  // toe to stay on the floor (the heel lifts), and the foot stays under the hip.
  const lift = rig.pelvis.position.y - (rig.pelvisY - 0.02);
  assert.ok(lift >= 0 && lift < 0.02 && rig.pelvis.position.y < rig.pelvisY - 0.002, `pelvis ${rig.pelvis.position.y}`);
  for (const i of [0, 1]) {
    const after = footOf(i);
    assert.ok(Math.abs(after.x - before[i].x) < 2e-3 && Math.abs(after.z - before[i].z) < 2e-3, `foot ${i} ${after.toArray()} vs ${before[i].toArray()}`);
    assert.ok(Math.abs(after.y - before[i].y - lift) < 2e-3);
    assert.ok(rig.legs[i].rotation.x < -0.3 && rig.knees[i].rotation.x > 0.5);
  }
});

test("table poses reach furniture contacts and fall back to their own points", () => {
  const { scene, g, rig } = person();
  // A low object right in front of the resident, near enough to touch.
  const furniture = new THREE.Group();
  furniture.userData.contacts = { top: [0, 0, 0] };
  scene.add(furniture);
  furniture.position.copy(selfPoint(g, 0.02, 0.17, 0.09));
  furniture.rotation.y = 0.7 + Math.PI;
  scene.updateMatrixWorld(true);
  applyCharacterMotion(rig, { activity: "vacuum_help", motion: false, furniture });
  // spread moves each hand's point along the resident's own x (right hand +x).
  const side = new THREE.Vector3().setFromMatrixColumn(g.matrixWorld, 0).multiplyScalar(0.022);
  const contact = furniture.localToWorld(new THREE.Vector3()).add(side);
  assert.ok(worldOf(rig.hands[1]).distanceTo(contact) / 1.55 < 2e-3, "right hand on the contact");
  // A contact on a part that moves away from the furniture's origin (a robot vacuum's body) follows it.
  const body = new THREE.Group();
  furniture.add(body);
  furniture.position.copy(selfPoint(g, 0.6, 0, 0.6));
  body.position.copy(furniture.worldToLocal(selfPoint(g, 0.02, 0.17, 0.09)));
  furniture.userData.contacts = { top: { node: body, at: [0, 0, 0] } };
  scene.updateMatrixWorld(true);
  applyCharacterMotion(rig, { activity: "vacuum_help", motion: false, furniture });
  const moved = body.localToWorld(new THREE.Vector3()).add(side);
  assert.ok(worldOf(rig.hands[1]).distanceTo(moved) / 1.55 < 2e-3, "right hand on the moved body");
  // Without the furniture the hands still go out to the table's fallback points.
  applyCharacterMotion(rig, { activity: "vacuum_help", motion: false });
  const fallback = worldOf(rig.hands[1]);
  const at = selfPoint(g, ...POSES.vacuum_help.reach[0].at);
  const shoulder = worldOf(rig.arms[1]);
  assert.ok(fallback.clone().sub(shoulder).normalize().dot(at.clone().sub(shoulder).normalize()) > 0.98);
  assert.ok(rig.spine.rotation.x <= 0.5 + 1e-9 && rig.spine.rotation.x >= POSES.vacuum_help.pose.spine[0]);
});

test("reduced motion holds one still pose per activity, and each is told apart", () => {
  const { rig } = person();
  const still = new Map();
  for (const key of KEYS) {
    applyCharacterMotion(rig, { ...optionsOf(key), motion: false, time: 1 });
    const a = joints(rig);
    applyCharacterMotion(rig, { ...optionsOf(key), motion: false, time: 7.3, phase: 3 });
    assert.deepEqual(joints(rig), a, `${key} stays still`);
    still.set(key, a);
  }
  for (const [i, a] of KEYS.entries()) {
    for (const b of KEYS.slice(i + 1)) {
      const diff = Math.max(...still.get(a).map((v, n) => Math.abs(v - still.get(b)[n])));
      assert.ok(diff > 0.15, `${a} and ${b} look alike (${diff})`);
    }
  }
  // With motion the same activity moves over time, and returns the same pose for the same time.
  applyCharacterMotion(rig, { activity: "wash", washStep: "hands", time: 1.1 });
  const one = joints(rig);
  applyCharacterMotion(rig, { activity: "wash", washStep: "hands", time: 1.15 });
  assert.notDeepEqual(joints(rig), one);
  applyCharacterMotion(rig, { activity: "wash", washStep: "hands", time: 1.1 });
  assert.deepEqual(joints(rig), one);
});

test("the shared mouth contact lies on the drawn lips", () => {
  const { rig } = person();
  const lips = new THREE.Box3().setFromObject(rig.smile, true);
  const mouth = rig.head.localToWorld(new THREE.Vector3(...rig.head.userData.contacts.mouth));
  assert.ok(lips.distanceToPoint(mouth) < 0.003);
});

test("toothbrush tracks the lips, lowers for rinsing and stays in the hand", () => {
  const { g, rig } = person();
  addChoreProp(g, { activity: "wash", wash_step: "teeth" });
  const furniture = new THREE.Group();
  furniture.userData.contacts = { basin: [0, 0.58, 0] };
  const { handle, tip } = rig.prop.userData.contacts;
  const point = (node, at) => g.worldToLocal(node.localToWorld(new THREE.Vector3(...at)));
  const frame = (time, extra) => {
    applyCharacterMotion(rig, { activity: "wash", washStep: "teeth", furniture, time, ...extra });
    assert.ok(point(rig.prop, handle).distanceTo(g.worldToLocal(worldOf(rig.hands[1]))) < 0.001);
    return point(rig.prop, tip).sub(point(rig.head, rig.head.userData.contacts.mouth));
  };
  for (const base of [0, 6]) {
    g.scale.setScalar(base ? 1.24 : 1.55);
    g.rotation.y = base ? -1.7 : 0.45;
    rig.lookYaw = base ? -0.32 : 0.32;
    const left = frame(base + 0.92), right = frame(base + 1.18);
    assert.ok(left.x < -0.012 && right.x > 0.012);
    for (const d of [left, right]) assert.ok(Math.hypot(d.y, d.z) < 0.005);
    assert.ok(frame(base + 5).y < -0.035);
    assert.ok(frame(base + 5.999).distanceTo(frame(base + 6.001)) < 0.001);
  }
  assert.ok(frame(1, { motion: false }).distanceTo(frame(5, { motion: false })) < 0.001);
});

test("washing up separates the supporting hand, sponge and rinse drops", () => {
  const { g, rig } = person();
  addChoreProp(g, { activity: "wash_dishes" });
  // A sink and a drainer within reach, where the step would put them.
  const furniture = standing(g, { sink: [0, 0.34, 0.2], drainer: [0, 0.37, 0.23] });
  const { sponge, contacts } = rig.prop.userData;
  const frame = (time, extra) => applyCharacterMotion(rig, { activity: "wash_dishes", time, furniture, ...extra });
  for (const t of [1, 1.9, 7, 7.9]) {
    frame(t);
    assert.ok(worldOf(rig.hands[0]).distanceTo(selfPoint(rig.prop, ...contacts.support)) < 0.005);
    assert.ok(worldOf(rig.hands[1]).distanceTo(selfPoint(sponge, ...contacts.scrub)) < 0.005);
    assert.equal(rig.drops.visible, false);
  }
  frame(3.6);
  assert.ok(rig.drops.visible);
  frame(5.3);
  assert.ok(worldOf(rig.prop).distanceTo(selfPoint(furniture, ...furniture.userData.contacts.drainer)) < 0.001);
  for (const extra of [{ walking: true }, { reaction: "greet" }, { furniture: null }]) {
    frame(3.6, extra);
    assert.equal(rig.drops.visible, false);
    frame(3.6);
    assert.ok(rig.drops.visible);
  }
});

test("pan handle, steam, toss and tasting spoon share one clock", () => {
  const { g, rig } = person();
  addChoreProp(g, { activity: "cook", meal_kind: "induction" });
  const furniture = standing(g, { induction: [0, 0.3, 0.3] });
  const { food, steam, utensil, contacts } = rig.prop.userData;
  const frame = (time, extra) => applyCharacterMotion(rig, { activity: "cook", furniture, time, ...extra });
  for (const base of [0, 6]) {
    frame(base + 1);
    assert.ok(steam.visible && !food.position.y);
    assert.ok(worldOf(rig.hands[0]).distanceTo(selfPoint(rig.prop, ...contacts.handle)) < 0.005);
    frame(base + 3);
    assert.ok(!steam.visible && food.position.y > 0.03);
    frame(base + 4.6);
    assert.ok(worldOf(utensil).distanceTo(selfPoint(rig.head, ...rig.head.userData.contacts.mouth)) < 0.002);
    assert.ok(worldOf(rig.hands[1]).distanceTo(selfPoint(utensil, ...utensil.userData.contacts.grip)) < 0.005);
    frame(base + 4.6, { walking: true });
    assert.ok(!rig.prop.visible && !utensil.visible);
  }
});

test("procedural cooker, microwave and toast reset on departure and reduced motion", () => {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  ctx.sharedMaterials = new Set();
  ctx.sharedGeometries = new Set();
  for (const kind of ["rice_cooker", "microwave", "toaster"]) {
    const { g, rig, scene } = person();
    const station = new THREE.Group();
    station.position.copy(selfPoint(g, 0, 0.32, 0.25));
    station.rotation.y = g.rotation.y + Math.PI;
    scene.add(station);
    buildKitchen(ctx, station, kind, 0.36, 0.3);
    addChoreProp(g, { activity: "cook", meal_kind: kind });
    const renderer = { furnitureGroups: new Map([["station", { group: station }]]), residentGroups: new Map() };
    const { contacts, toast } = station.userData;
    const { paddle, tongs, handFood } = rig.prop.userData;
    const frame = (time, motion = true) => {
      applyCharacterMotion(rig, { activity: "cook", furniture: station, time, motion });
      updateLeisureEffects(renderer, time, motion);
      return [...joints(rig), ...rig.prop.position.toArray(), toast?.position.y, paddle?.position.y];
    };
    // The clock runs from when the resident got to work.
    frame(0);
    frame(kind === "microwave" ? 0.6 : kind === "toaster" ? 2.72 : 2.1);
    if (paddle) {
      const { lid, pot, source } = contacts.rice_cooker;
      assert.ok(lid.rotation.x < -1);
      assert.ok(selfPoint(paddle, ...paddle.userData.contacts.tip).distanceTo(selfPoint(pot, ...source)) < 0.001);
      assert.ok(selfPoint(paddle.userData.shaft, 0, -0.045, 0).distanceTo(worldOf(rig.hands[1])) < 0.001);
    } else if (toast) {
      assert.ok(toast.visible && tongs.visible && !handFood.visible);
      assert.ok(worldOf(tongs).distanceTo(worldOf(rig.hands[1])) < 0.001);
      frame(3.3);
      assert.ok(!toast.visible && handFood.visible);
    } else {
      assert.ok(contacts.microwave.door.rotation.y < -1);
      const rest = contacts.microwave.key.position.z;
      frame(2.15);
      assert.ok(!rig.prop.visible && contacts.microwave.light.visible && contacts.microwave.key.position.z < rest);
    }
    updateLeisureEffects(renderer, 4);
    assert.equal(contacts.rice_cooker?.lid.rotation.x ?? contacts.microwave?.door.rotation.y ?? Number(toast.visible), 0);
    assert.deepEqual(frame(1, false), frame(5, false));
  }
});

test("a supported bowl stays level while one spoon scoops, feeds and returns", () => {
  for (const meal_kind of [undefined, "rice_cooker", "induction", "microwave"]) {
    const { g, rig } = person();
    const sitting = Boolean(meal_kind);
    if (sitting) { g.rotation.y = -1.2; g.scale.setScalar(1.2); }
    rig.lookYaw = sitting ? -0.42 : 0.38;
    addChoreProp(g, { activity: "snack", meal_kind });
    const bowl = rig.prop, { spoon, contacts } = bowl.userData;
    const point = (node, xyz = [0, 0, 0]) => g.worldToLocal(node.localToWorld(new THREE.Vector3(...xyz)));
    const frame = (time, extra) => {
      applyCharacterMotion(rig, { activity: "snack", sitting, time, ...extra });
      assert.equal(bowl.children.filter(child => child.userData.contacts?.tip).length, 1);
      assert.ok(point(bowl, contacts.support).distanceTo(point(rig.hands[0])) < 0.004);
      assert.ok(point(spoon, spoon.userData.contacts.grip).distanceTo(point(rig.hands[1])) < 0.004);
      return point(spoon, spoon.userData.contacts.tip);
    };
    const rest = frame(0), origin = bowl.position.clone();
    for (const start of [0, 6]) {
      let previous = rest;
      for (let i = 0; i <= 120; i++) {
        const t = i / 20, tip = frame(start + t);
        assert.ok(tip.distanceTo(previous) < 0.016, String(t));
        previous = tip;
        // Still in the hand, tipped a little toward the eater (MOT-11).
        assert.ok(bowl.position.equals(origin) && Math.abs(bowl.rotation.x) < 0.2);
        if (t === 1.2) assert.ok(tip.distanceTo(point(bowl, contacts.surface)) < 0.004);
        if (t >= 2.2 && t <= 2.6) assert.ok(tip.distanceTo(point(rig.head, rig.head.userData.contacts.mouth)) < 0.005);
        if (t >= 3.3) assert.ok(tip.distanceTo(rest) < 0.001);
        if ([1, 1.8, 2.5, 3].includes(t)) assert.equal(spoon.userData.bite.visible, t === 1.8);
      }
    }
    for (const extra of [{ focused: true }, { reaction: "greet" }, { motion: false }, { motion: false, time: 8.2 }]) {
      frame(2.3);
      assert.ok(frame(2.3, extra).distanceTo(rest) < 0.001);
      assert.equal(spoon.userData.bite.visible, false);
    }
  }
});

test("meals travel in two hands, then reach the mouth from the assigned seat or the hands", () => {
  for (const meal_kind of ["oven", "toaster", "fruit_basket", "rice_cooker", undefined]) {
    const { g, rig } = person();
    rig.lookYaw = -0.4;
    rig.mealSeat = 1;
    addChoreProp(g, { activity: "snack", meal_kind });
    const bowl = rig.prop, { contacts, handFood, spoon } = bowl.userData;
    const item = handFood ?? spoon, fruit = meal_kind === "fruit_basket";
    const table = new THREE.Group();
    g.add(table);
    const place = [0, 0.254, 0.121];
    table.userData.contacts = { meals: [[0, 0.254, 0.6], place] };
    const point = (node, xyz = [0, 0, 0]) => g.worldToLocal(node.localToWorld(new THREE.Vector3(...xyz)));
    const gap = (i, node, xyz) => point(rig.hands[i]).distanceTo(point(node, xyz));
    if (handFood) {
      assert.equal(handFood.children.length, 2);
      assert.equal(bowl.children.length, fruit ? 1 : 2);
    }
    for (const extra of [{ walking: true }, { arriving: true, sitting: true, furniture: table }]) {
      applyCharacterMotion(rig, { activity: "snack", time: 2.4, ...extra });
      assert.ok(bowl.visible && bowl.quaternion.w === 1 && !spoon?.visible);
      assert.ok(gap(0, fruit ? item : bowl, fruit ? item.userData.contacts.support : contacts.support) < 0.005);
      assert.ok(gap(1, fruit ? item : bowl, fruit ? item.userData.contacts.grip : contacts.carry) < 0.005);
    }
    for (const sitting of [false, true]) {
      for (let i = 0; i <= 240; i++) {
        const time = i / 20;
        applyCharacterMotion(rig, { activity: "snack", time, sitting, furniture: table });
        assert.equal(rig.mealTable, Number(sitting));
        assert.ok(gap(1, item, item.userData.contacts.grip) < 0.005, meal_kind + " at " + time);
        if (sitting && !fruit) assert.ok(point(bowl, [0, -contacts.base, 0]).distanceTo(point(table, place)) < 1e-6);
        if (i % 120 === 48) {
          const tip = point(item, item.userData.contacts.tip);
          assert.ok(tip.distanceTo(point(rig.head, rig.head.userData.contacts.mouth)) < 0.005);
        }
        if (i % 120 === 80 && handFood) {
          if (fruit) assert.ok(point(item).y < 0.22);
          // The food rests on the dish, measured in the dish's own tilted frame.
          else assert.ok(Math.abs(bowl.worldToLocal(item.localToWorld(new THREE.Vector3(0, 0.008, 0))).y - 0.011) < 1e-6);
        }
      }
    }
    for (const furniture of [null, table]) {
      place[1] = 0.4;
      applyCharacterMotion(rig, { activity: "snack", sitting: true, furniture, motion: false });
      assert.equal(rig.mealTable, 0);
      assert.ok(bowl.parent === g && item.parent === bowl && bowl.scale.x === (fruit ? 1 : 0.72));
    }
  }
});

test("turning into a dining seat blends from carrying to the assigned place", () => {
  const { g, rig } = person();
  rig.mealSeat = 0;
  const furniture = new THREE.Group();
  g.add(furniture);
  furniture.userData.contacts = { meals: [[0, 0.254, 0.121]] };
  const info = { activity: "snack", sitting: true, furniture, deferMeal: true };
  addChoreProp(g, { activity: info.activity, meal_kind: "rice_cooker" });
  const bowl = rig.prop;
  let previous;
  for (let i = 0; i < 90; i++) {
    const time = 1 + i / 60;
    info.walk = i < 10;
    applyCharacterMotion(rig, { ...info, time, walking: info.walk, arriving: !info.walk && i < 46 });
    blendPose(rig, info, time);
    alignMeal(rig);
    if (previous) assert.ok(previous.distanceTo(bowl.position) < 0.006);
    previous = bowl.position.clone();
    if (i < 46) assert.ok(!bowl.userData.spoon.visible && rig.mealLift === 0);
  }
  assert.ok(bowl.userData.spoon.visible && rig.mealLift === 1 && rig.mealTable === 1);
});

test("only spoon meals on articulated residents get an eating utensil", () => {
  for (const meal_kind of ["induction", "rice_cooker", "microwave", "toaster", "oven", "fruit_basket"]) {
    for (const activity of ["cook", "snack"]) {
      const { g, rig } = person();
      addChoreProp(g, { activity, meal_kind });
      applyCharacterMotion(rig, { activity, walking: true });
      assert.equal(Boolean(rig.prop.userData.spoon?.visible), false);
      if (activity === "cook" || ["toaster", "oven", "fruit_basket"].includes(meal_kind)) {
        assert.equal(rig.prop.userData.spoon, undefined);
      }
    }
  }
  const g = new THREE.Group();
  const rig = g.userData.rig = { root: g, arms: [], legs: [], eyes: [] };
  addChoreProp(g, { activity: "snack" });
  applyCharacterMotion(rig, { activity: "snack", time: 2.4 });
  assert.ok(rig.prop.visible && !rig.prop.userData.spoon);
});

test("cups pivot at the lips for two cycles and stay in hand through interruptions", () => {
  for (const activity of ["drink", "coffee"]) {
    const { g, rig } = person();
    const coffee = activity === "coffee";
    if (coffee) { g.rotation.y = -1.2; g.scale.setScalar(1.3); }
    rig.lookYaw = coffee ? -0.42 : 0.38;
    addChoreProp(g, { activity });
    const cup = rig.prop, { grip, rim, up } = cup.userData.contacts;
    const point = (node, xyz) => g.worldToLocal(node.localToWorld(new THREE.Vector3(...xyz)));
    const cycle = POSES[coffee ? "coffee:sip" : "drink"].cycle;
    const options = { activity, sitting: coffee, phase: 0 };
    const tolerance = 0.079 * 0.15;
    const frame = (time, extra) => {
      applyCharacterMotion(rig, { ...options, time, ...extra });
      assert.equal(cup.parent, rig.hands[1]);
      assert.ok(cup.visible);
      assert.ok(point(cup, grip).distanceTo(point(rig.hands[1], [])) < tolerance);
      const center = point(cup, []);
      const axis = point(cup, up).sub(center);
      const gap = point(cup, rim).distanceTo(point(rig.head, rig.head.userData.contacts.mouth));
      return { center, gap, angle: Math.atan2(-axis.z, axis.y) * 180 / Math.PI };
    };
    const rest = frame(0, { motion: false });
    let peaks = 0, previous;
    for (let i = 0; i <= 960; i++) {
      const time = i / 100;
      const { name, u } = beatAt(cycle, time);
      const { center, gap, angle } = frame(time);
      if (previous) assert.ok(center.distanceTo(previous) < 0.004, `${activity} jumped at ${time}`);
      previous = center;
      if (name !== "sip") assert.ok(Math.abs(angle) <= 5);
      if (name === "blow") assert.ok(gap > tolerance);
      if (name !== "sip" || (coffee && u < 0.2)) continue;
      assert.ok(gap <= tolerance, `${activity} at ${time}: gap ${gap}`);
      if (Math.abs(u - (coffee ? 0.6 : 0.5)) <= 0.00501 / (coffee ? 0.85 : 1.3)) {
        assert.ok(angle >= 25 && angle <= 40);
        assert.ok(center.y > rest.center.y + 0.035);
        peaks++;
      }
    }
    assert.equal(peaks, 2, activity);
    for (const extra of [{ walking: true }, { focused: true }, { reaction: "greet" }, { motion: false }]) {
      frame(2);
      const held = frame(2, extra);
      assert.ok(Math.abs(held.angle) <= 5);
      assert.ok(held.center.distanceTo(rest.center) < 0.005);
    }
  }
});

test("a missing or unreachable purifier cannot start a sip or retain the stream", () => {
  const { g, rig } = person();
  addChoreProp(g, { activity: "drink" });
  const spout = new THREE.Group();
  g.add(spout);
  const furniture = { userData: { contacts: { spout: { node: spout, at: [0, 0, 0] } } } };
  const fill = { activity: "drink", filling: true, time: 1.85 };
  spout.position.set(0.015, 0.34, 0.12);
  applyCharacterMotion(rig, { ...fill, furniture });
  assert.ok(rig.prop.userData.receiving);
  spout.position.z = 1;
  for (const extra of [{ furniture }, {}, { furniture, walking: true }, { furniture, focused: true }]) {
    applyCharacterMotion(rig, { ...fill, ...extra });
    assert.equal(rig.prop.userData.receiving, false);
    assert.equal(rig.cupTip, 0);
    assert.equal(rig.prop.parent, rig.hands[1]);
  }
});

test("a simple rig carries a level cup without hand sockets", () => {
  const g = new THREE.Group();
  const rig = g.userData.rig = { root: g, arms: [], legs: [], eyes: [] };
  addChoreProp(g, { activity: "drink" });
  for (const options of [{ walking: true }, { filling: true }, { motion: false }]) {
    applyCharacterMotion(rig, { activity: "drink", time: 1.85, ...options });
    assert.ok(rig.prop.visible && rig.prop.parent === g);
    assert.equal(rig.prop.rotation.x, 0);
  }
});

test("held props ride the hand upright and go back to the body outside the table", () => {
  const { g, rig } = person();
  const cup = new THREE.Group();
  attachProp(rig, cup);
  rig.prop = cup;
  applyCharacterMotion(rig, { activity: "coffee", coffeeStage: "sip", motion: false });
  assert.equal(cup.parent, rig.hands[1]);
  g.updateMatrixWorld(true);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cup.getWorldQuaternion(new THREE.Quaternion()));
  const bodyUp = new THREE.Vector3(0, 1, 0).applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion()));
  assert.ok(up.dot(bodyUp) > 0.999, "the cup stays upright");
  // Player attention (or a greeting) uses the older pose, with the cup back on the body and level.
  applyCharacterMotion(rig, { activity: "coffee", coffeeStage: "sip", reaction: "greet", motion: false });
  assert.equal(cup.parent, g);
  assert.ok(Math.abs(cup.rotation.y) < 1e-9 && Math.abs(cup.rotation.z) < 1e-9, cup.rotation.toArray().join());
  applyCharacterMotion(rig, { activity: "coffee", coffeeStage: "sip", motion: false });
  applyCharacterMotion(rig, { activity: "coffee", coffeeStage: "sip", focused: true, motion: false });
  assert.equal(cup.parent, g);
  // A sitter keeps the seat's legs while the table poses the upper body.
  applyCharacterMotion(rig, { activity: "computer", computerMode: "type", sitting: true, motion: false });
  assert.equal(rig.legs[0].rotation.x, -Math.PI / 2);
  assert.notEqual(rig.spine.rotation.x, 0);
});

test("models without a spine keep their older motion for table activities", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  for (const kind of ["robot", "mori"]) {
    const rig = renderer._buildCharacterGroup(kind, "#6c92b8", 0, 0, true).group.userData.rig;
    for (const key of Object.keys(POSES)) assert.doesNotThrow(() => applyCharacterMotion(rig, { ...optionsOf(key), motion: false }), `${kind} ${key}`);
    applyCharacterMotion(rig, { activity: "computer", computerMode: "type", sitting: true, motion: false });
    assert.ok(rig.arms.every((arm) => Math.abs(arm.rotation.x + 0.8) < 1e-9), kind);
    if (rig.head) assert.ok(Math.abs(rig.head.rotation.x - 0.26) < 1e-9, kind);
  }
});

// The snapshot fields that give each table pose its real prop.
const MEMBERS = {
  "coffee:sip": { activity: "coffee", coffee_stage: "sip" }, "wash:teeth": { activity: "wash", wash_step: "teeth" },
  "wash:dry": { activity: "wash", wash_step: "dry" }, refill_bowl: { activity: "refill_bowl" },
  household_hang: { activity: "household_hang" }, cook: { activity: "cook", meal_kind: "induction" },
  water_plant: { activity: "water_plant" },
  // MOT-04
  "mirror:brush": { activity: "mirror", mirror_step: "brush" }, refill_water: { activity: "refill_water" },
  drink: { activity: "drink" }, shared_console: { activity: "shared_console" }, shared_clear: { activity: "shared_clear" },
  household_guitar: { activity: "household_guitar" }, household_paint: { activity: "household_paint" },
  household_clean_tank: { activity: "household_clean_tank" }, household_feed_fish: { activity: "household_feed_fish" },
  household_sow: { activity: "household_sow" }, household_water: { activity: "household_water" },
  household_harvest: { activity: "household_harvest" }, household_bag: { activity: "household_bag" },
  household_shoes: { activity: "household_shoes" }, household_choose_outfit: { activity: "household_choose_outfit" },
  household_fold: { activity: "household_fold" }, household_load: { activity: "household_load" },
  household_store: { activity: "household_store" }, household_collect: { activity: "household_collect" },
  household_comic: { activity: "household_comic" }, household_comic_laugh: { activity: "household_comic_laugh" },
  household_cut_cloth: { activity: "household_cut_cloth" }, household_show_sewing: { activity: "household_show_sewing" },
  shared_dart_throw: { activity: "shared_dart_throw" },
  shared_puzzle_place: { activity: "shared_puzzle_place" },
  shared_puzzle_find: { activity: "shared_puzzle_find" },
  shared_karaoke_sing: { activity: "shared_karaoke_sing" },
  shared_karaoke_duet: { activity: "shared_karaoke_duet" },
  household_headphones_pick: { activity: "household_headphones_pick" },
  household_headphones: { activity: "household_headphones" },
  household_headphones_groove: { activity: "household_headphones_groove" },
  household_ice_cream: { activity: "household_ice_cream" }, household_juice: { activity: "household_juice" },
  household_scrape_plate: { activity: "household_scrape_plate" },
  household_show_shirt: { activity: "household_show_shirt" }, household_wipe: { activity: "household_wipe" },
  household_return_cloth: { activity: "household_return_cloth" }, household_found_item: { activity: "household_found_item" },
  household_empty_dustbin: { activity: "household_empty_dustbin" },
  household_check_photo: { activity: "household_check_photo" }, shared_booth_pose: { activity: "shared_booth_pose" },
  shared_booth_heart: { activity: "shared_booth_heart" }, shared_booth_print: { activity: "shared_booth_print" }, shared_popcorn: { activity: "shared_popcorn" },
  shared_popcorn_share: { activity: "shared_popcorn_share" }, shared_popcorn_take: { activity: "shared_popcorn_take" },
};

test("table poses keep the feet on the floor and props out of the body and head", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  const palette = humanPalette("person_casual", "#6c92b8", null);
  const head = fieldOf(humanHeadOps(palette.skin));
  const ops = humanBodyOps("person_casual", palette);
  const torso = fieldOf(ops.filter((op) => op.group === ops[0].group));
  const lowest = (body) => {
    let y = Infinity;
    const v = new THREE.Vector3();
    for (let i = 0; i < body.geometry.attributes.position.count; i++) y = Math.min(y, body.getVertexPosition(i, v).y);
    return y;
  };
  const restRig = renderer._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, false).group;
  applyCharacterMotion(restRig.userData.rig, { activity: "rest", motion: false });
  restRig.updateMatrixWorld(true);
  const floor = lowest(restRig.children.find((child) => child.isSkinnedMesh));
  const v = new THREE.Vector3();
  const turned = ["cook"].flatMap(key => [[key, -Math.PI / 6], [key, Math.PI / 6]]);
  for (const [key, turn] of [...KEYS.map(key => [key, 0]), ...turned]) {
    const options = optionsOf(key);
    const g = renderer._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, Boolean(options.sitting)).group;
    const rig = g.userData.rig;
    rig.workTurn = turn;
    if (MEMBERS[key]) addChoreProp(g, { id: "p1", ...MEMBERS[key] });
    // Their pieces move on their own (chore-motion.test.mjs).
    if (rig.prop?.userData.chore) continue;
    const body = g.children.find((child) => child.isSkinnedMesh);
    const meshes = [];
    rig.prop?.traverse((node) => { if (node.isMesh) meshes.push(node); });
    for (const time of [null, 0.3, 0.9, 1.6, 2.2, 2.9, 3.7, 4.4]) {
      applyCharacterMotion(rig, { ...options, motion: time !== null, time: time ?? 0, phase: 0.3 });
      g.updateMatrixWorld(true);
      const label = `${key} at ${time}`;
      // Standing poses neither float nor sink: the lowest point of the body stays on the floor.
      if (!options.sitting) assert.ok(Math.abs(lowest(body) - floor) < 1e-3, `${label}: floor ${lowest(body)} vs ${floor}`);
      for (const mesh of meshes) {
        const positions = mesh.geometry.attributes.position;
        for (let i = 0; i < positions.count; i++) {
          const world = mesh.localToWorld(v.fromBufferAttribute(positions, i));
          const p = rig.head.worldToLocal(world.clone());
          // The body occluder extends beyond the drawn lips. Use the actual lathe
          // surface for a mug approaching the front of the face.
          if (rig.prop.userData.contacts?.rim && p.z > 0) {
            const z = CUTE_HEAD_SCALE * faceZ(p.x / CUTE_HEAD_SCALE, (p.y - CUTE_HEAD_DROP) / CUTE_HEAD_SCALE);
            assert.ok(p.z > z - 0.004, `${label}: cup inside face by ${z - p.z}`);
          // Headphones are fitted to the drawn head and hair, not to this body occluder
          // (contacts.test.mjs).
          } else if (rig.prop.userData.headphones) { /* the head is checked there */ }
          else assert.ok(head(p.x, p.y, p.z) > -0.004, `${label}: prop inside the head`);
          // The torso in its rest frame, through whichever of spine and pelvis carries that part.
          const s = rig.spine.worldToLocal(world.clone()).add(rig.spine.position).add(new THREE.Vector3(0, rig.pelvisY, 0));
          const q = s.y >= 0.19 ? s : rig.pelvis.worldToLocal(world.clone()).add(new THREE.Vector3(0, rig.pelvisY, 0));
          assert.ok(torso(q.x, q.y, q.z) > -0.004, `${label}: prop inside the torso at ${q.toArray()}`);
        }
      }
    }
  }
});

test("side-on work reaches the near side of the station with either camera direction", () => {
  // The brew button is the machine's own point, met square on (MOT-11): work-stations.test.mjs.
  for (const key of ["wash:hands", "peek_fridge", "cook"]) {
    for (const sign of [-1, 1]) {
      const { g, rig } = person();
      if (MEMBERS[key]) addChoreProp(g, { id: "p1", ...MEMBERS[key] });
      const targets = POSES[key].reach.map(({ at }) => key === "wash:hands"
        ? selfPoint(g, at[0] + sign * 0.075, 0.235, at[2])
        : selfPoint(g, sign * 0.145, at[1], 0.035));
      rig.workTurn = sign * Math.PI / 6;
      g.rotation.y += rig.workTurn;
      applyCharacterMotion(rig, { ...optionsOf(key), motion: false });
      for (const [index, spec] of POSES[key].reach.entries()) {
        const hand = POSES[key].reach.length === 1 && sign < 0 ? 0 : spec.hand;
        const target = spec.on === "prop" ? selfPoint(rig.prop, ...spec.at) : targets[index];
        const gap = worldOf(rig.hands[hand]).distanceTo(target) / 1.55;
        assert.ok(gap < 0.007, `${key} side ${sign} hand ${hand} gap ${gap}`);
      }
    }
  }
});

test("rest props reset on interruption, loss of screen and reduced motion", () => {
  const { scene, g, rig } = person();
  rig.remote = new THREE.Group();
  rig.hands[1].add(rig.remote);
  rig.tvScreen = new THREE.Group();
  rig.tvScreen.position.set(1, 0.4, 2);
  rig.tvScreen.userData.tvCenter = [0, 0.64, -0.018];
  scene.add(rig.tvScreen);
  rig.quilt = new THREE.Group();
  rig.quilt.morphTargetInfluences = [0];
  g.add(rig.quilt);
  rig.seat = "sofa";
  const pose = (activity, time, options) => {
    applyCharacterMotion(rig, { activity, time, sitting: activity !== "sleep", sleeping: activity === "sleep", ...options });
    return [...joints(rig), ...rig.remote.quaternion.toArray(), rig.quilt.morphTargetInfluences[0]];
  };
  for (const t of [0, 8]) {
    pose("tv", t + 1);
    const target = rig.tvScreen.localToWorld(new THREE.Vector3(...rig.tvScreen.userData.tvCenter));
    assert.ok(rig.remote.getWorldDirection(new THREE.Vector3()).dot(target.sub(worldOf(rig.remote)).normalize()) > 0.999);
    pose("tv", t + 1, { reaction: "greet" });
    assert.equal(rig.remote.visible, false);
    pose("sleep", t + 1.6);
    assert.ok(rig.quilt.visible && rig.quilt.morphTargetInfluences[0] > 0);
    pose("sleep", t + 5.6);
    assert.ok(rig.quilt.morphTargetInfluences[0] < 0);
    pose("sleep", t + 5.6, { walking: true });
    assert.equal(rig.quilt.visible, false);
    for (const activity of ["tv", "sleep", "sit", "computer", "wake_alarm"]) {
      const still = pose(activity, t + 1, { motion: false });
      pose(activity, t + 3.6);
      assert.deepEqual(pose(activity, t + 4, { motion: false }), still);
    }
  }
  rig.tvScreen = null;
  pose("tv", 1);
  assert.equal(rig.remote.visible, false);
  assert.equal(rig.quilt.visible, false);
});
