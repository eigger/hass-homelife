// PLAN-10. Start at both ends: a named action needs a scene and a scene needs a label.
import assert from "node:assert/strict";
import { test } from "node:test";
import { activityIconName } from "../../custom_components/homelife/frontend/activity-icons.js";
import { hudIcon } from "../../custom_components/homelife/frontend/hud-icons.js";
import { todayHighlights } from "../../custom_components/homelife/frontend/journal-filter.js";
import { KNOWN_STEPS, SHARED_STAGES } from "../../custom_components/homelife/frontend/memory-replay.js";
import { residentVisual } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { POSES, poseKeyOf } from "../../custom_components/homelife/frontend/scene/pose-table.js";
import { liveStateSignature, structureSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { NO_BODY, PROPS, sceneResidents, scenes } from "./motion-audit/scenes.mjs";

const keys = [...new Set(Object.values(messages).flatMap((copy) =>
  Object.keys(copy).filter((key) => key.startsWith("act_")).map((key) => key.slice(4))))];

function translated(key) {
  for (const [lang, copy] of Object.entries(messages)) assert.ok(copy[key]?.trim(), `strings.js: ${lang}.${key}`);
}

const activityKey = (member) => residentActivityKey(member).replace(/^place_(.+)_rug$/, "$1").replace(/^act_/, "");

// Most thoughts use the displayed activity key. Only these scenes share another
// thought, so a missing branch returning the generic resting thought fails.
const thoughtKeys = {
  rest: "resting", sit: "resting", toilet_wait: "resting", create: "resting", admire: "resting",
  cold_rest: "resting", hot_rest: "resting", tired_rest: "resting",
  sleep: "sleepy", nap: "sleepy", doze: "sleepy", read: "reading", play: "playing",
  computer: "computer_type", coffee: "coffee_brew", mirror: "mirror_brush", wash: "wash_hands",
  toilet_flush: "toilet", meal_eat: "snack", cook: "cooking", cook_hob: "cooking",
  meal_induction: "cooking", meal_rice_cooker: "cooking", meal_oven: "cooking", meal_toaster: "cooking",
  meal_microwave: "cooking", meal_fruit_basket: "cooking", meal_kimchi_fridge: "cooking",
};

test("every named activity has a scene, and a scene shows what it names", () => {
  for (const key of keys) translated(`act_${key}`);
  const covered = new Set(scenes.flatMap((one) => one.keys));
  assert.deepEqual(keys.filter((key) => !covered.has(key) && !NO_BODY.includes(key)), [], "add a scene to motion-audit/scenes.mjs");
  for (const key of [...covered, ...NO_BODY]) assert.ok(keys.includes(key), `${key} is still an activity`);
  for (const one of scenes) {
    const shown = sceneResidents(one, one.kinds[0], true).map(activityKey);
    assert.ok(shown.includes(one.keys[0]) && shown.every((key) => one.keys.includes(key)), `${one.id} shows ${shown}`);
  }
});

test("each scene has a thought and changing a step refreshes the resident", () => {
  for (const scene of scenes) {
    for (const member of sceneResidents(scene, scene.kinds[0], true)) {
      const key = activityKey(member);
      const thought = residentThought(member);
      assert.equal(thought, thoughtKeys[key] ?? key, `resident-thought.js: ${scene.id} ${key}`);
      translated(`thought_${thought}`);
      translated(`emotion_${thought}`);
      const pose = residentVisual(member).pose;
      for (const field of Object.keys(member).filter((k) => ["activity", "computer_mode", "coffee_stage", "meal_kind"].includes(k) || k.endsWith("_step"))) {
        assert.notEqual(residentVisual({ ...member, [field]: null }).pose, pose, `resident-diff.js: ${scene.id} ${field}`);
      }
    }
  }
});

// Existing labels using the default icon, including variants rendered with their base activity.
// New actions should explicitly choose an icon in activity-icons.js, including spark.
const defaultIcons = new Set(`
admire airflow answer_door ball_chase ball_fetch ball_roll ball_throw ball_wait cat_prop_hide
cat_prop_peek cat_prop_scratch cat_prop_stretch cat_tree_climb cat_tree_descend cat_tree_perch charge
chase_vacuum check_batteries check_mail check_panel clean_air coffee_brew coffee_sip cold_rest
computer_game computer_type computer_video cook_hob dog_cushion exercise_lift exercise_rest exercise_run
exercise_stretch exercise_walk exercise_yoga family_away flee_vacuum floor_sit fresh_air groom hot_rest
household_admire household_bag household_clean_floor household_clean_tank household_close_shade
household_empty_dustbin household_feed_fish household_fish household_focus_scope household_found_item
household_harvest household_open_shade household_point_star household_return_cloth household_return_tool
household_scoop_litter household_search_box household_shoes household_sow household_stargaze
household_take_cloth household_take_dustbin household_take_tool household_wipe load_dishwasher look_around
meal_eat meal_fruit_basket meal_induction meal_kimchi meal_kimchi_fridge meal_microwave meal_oven
meal_rice_cooker meal_toaster mirror mirror_brush mirror_straighten mirror_turn muse outing_away pet_alert
pet_bed_circle pet_bed_curl pet_bed_stretch pet_brush pet_brushed pet_care_cover pet_care_dig
pet_care_gnaw pet_care_toss pet_clip_leash pet_leash_sit pet_leash_wag pet_nuzzle pet_pounce
pet_show_leash pet_stroke pet_wave play read_borrowed rest shared_azalea_admire shared_azalea_look
shared_azalea_point shared_azalea_smell shared_camp_dim shared_camp_guess shared_camp_lamp
shared_camp_roll shared_camp_shadow shared_camp_unroll shared_clear shared_dart_bull shared_dart_throw
shared_dart_watch shared_fire_bank shared_fire_gaze shared_fire_light shared_fire_wait shared_fire_warm
shared_gift_clap shared_gift_give shared_gift_hug shared_gift_open shared_gift_show shared_gift_tidy
shared_hammock_greet shared_hammock_stretch shared_lose shared_move shared_ondol_fold shared_ondol_gather
shared_ondol_tuck shared_ondol_warm shared_pack shared_puzzle_done shared_puzzle_find shared_puzzle_place
shared_puzzle_sort shared_pyeongsang_cool shared_pyeongsang_fan shared_pyeongsang_stretch
shared_snow_admire shared_snow_base_a shared_snow_base_b shared_snow_head_a shared_snow_head_b
shared_snow_lift_a shared_snow_lift_b shared_snow_trim_a shared_snow_trim_b shared_snow_warm shared_think
shared_tree_admire shared_tree_cheer shared_tree_hang shared_tree_light shared_tree_pass shared_tree_star
shared_win shared_yut_cheer shared_yut_gather shared_yut_groan shared_yut_move shared_yut_point
shared_yut_throw shared_yut_tidy shared_yut_watch sit social stretch stroll sweep sweep_yard take_umbrella
tired_rest toilet toilet_flush toilet_wait unload_dishes vacuum vacuum_help wake_alarm warm_floor
warm_hands wash_dry wash_face wash_hands wash_teeth watch_machine watch_stray window
`.trim().split(/\s+/));

test("activity icons are intentional and exist in the HUD", () => {
  for (const key of keys) {
    const icon = activityIconName(key);
    if (!icon) assert.ok(defaultIcons.has(key), `activity-icons.js: ${key}`);
    else assert.notEqual(hudIcon(icon), hudIcon("person"), `hud-icons.js: ${key} → ${icon}`);
  }
  for (const key of defaultIcons) assert.ok(keys.includes(key) && !activityIconName(key), `remove stale default icon: ${key}`);
});

test("each replay step has a pose and each event reaches the journal", () => {
  for (const step of KNOWN_STEPS) {
    const key = `shared_${step}`;
    assert.ok(POSES[poseKeyOf(key)], `pose-table.js: ${key}`);
    assert.ok(scenes.some((one) => one.keys.includes(key)), `motion-audit/scenes.mjs: ${key}`);
  }
  for (const [name, stage] of Object.entries(SHARED_STAGES)) {
    for (const event of [`resident_${name}`, ...(stage.alone ? [`resident_${name}_alone`] : [])]) {
      translated(`journal_${event}`);
      const room = { local_date: "1970-01-01", event_time: 1, journal: [{ event, at: 1 }] };
      assert.equal(todayHighlights(room, "UTC")[0]?.event, event, `journal-filter.js: ${event}`);
    }
  }
});

test("event prop progress refreshes the scene without rebuilding the room", () => {
  for (const piece of Object.keys(PROPS)) {
    const cases = scenes.filter((scene) => scene.piece === piece);
    assert.ok(cases.length, `motion-audit/scenes.mjs: ${piece}`);
    for (const scene of cases) {
      const fields = Object.entries(scene.extra).filter(([key]) => key !== "screen");
      assert.ok(fields.length, `event prop data: ${scene.id}`);
      for (const [field, value] of fields) {
        const room = (extra) => ({ apartment: { event_props: [{ id: "it", kind: scene.piece, ...extra }] } });
        const before = room({}), after = room({ [field]: value });
        const label = `state-signature.js: ${scene.id} ${field}`;
        assert.equal(structureSignature(before), structureSignature(after), label);
        assert.notEqual(liveStateSignature(before), liveStateSignature(after), label);
        const changed = cases.find((one) => JSON.stringify(one.extra[field]) !== JSON.stringify(value));
        if (changed) {
          const next = room({ [field]: changed.extra[field] });
          assert.equal(structureSignature(after), structureSignature(next), label);
          assert.notEqual(liveStateSignature(after), liveStateSignature(next), label);
        }
      }
    }
  }
});
