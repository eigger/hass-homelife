// The scenes of the motion audit (PLAY-00): for every activity that has a name on screen, who can
// do it, at which piece, and the fields the server sends. Plain data with no three.js, so the unit
// tests and scripts/capture-frames.mjs stage the very same scene.
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../../custom_components/homelife/apartment.py", import.meta.url), "utf8");
export const SIZES = Object.fromEntries([...source.split("FURNITURE_SIZES = {")[1].split("\n}")[0]
  .matchAll(/"(\w+)": \((\d+), (\d+)\)/g)].map(([, kind, w, d]) => [kind, [Number(w), Number(d)]]));

// Event props are not furniture one can place, so their sizes are listed apart.
export const PROPS = Object.fromEntries([...source.split("PROP_SIZES = {")[1].split("}")[0]
  .matchAll(/"(\w+)": \((\d+), (\d+)\)/g)].map(([, kind, w, d]) => [kind, [Number(w), Number(d)]]));

export const ROOM = 5;
// Where the piece stands, where the one who uses it is sent (south of it) and where one rests.
export const PIECE = { x: 50, y: 40 };
export const FRONT = { x: 50, y: 56 };
export const IDLE = [{ x: 22, y: 82 }, { x: 78, y: 82 }];

export const PERSON = ["person_casual"];
export const HELPERS = ["person_casual", "mori", "robot"];
// Who has a creative field (creativity.py): people and Mori.
export const MAKERS = ["person_casual", "mori"];
export const PETS = ["cat", "dog"];
export const ANYONE = [...HELPERS, ...PETS];
// What the server gives a person and a pet, but not Mori or the robot (device reactions).
export const NOTICERS = [...PERSON, ...PETS];

export const scenes = [];
const seen = new Set();

// One actor: the fields of the resident besides id and place.
const actor = (fields, kind) => ({ fields, kind });

// `key` is the activity name (act_<key> in strings.js) the scene covers, `also` further names the
// same staging shows (the partner's step of a shared activity).
function add(key, { kinds = PERSON, piece = null, room = "living", actors, also = [], id = key, extra = {} }) {
  if (seen.has(id)) throw new Error(`Scene ${id} twice`);
  seen.add(id);
  scenes.push({ id, keys: [key, ...also], kinds, piece, room, actors, extra });
}

// One resident alone at a piece (or nowhere in particular).
function solo(key, piece, fields = {}, kinds = PERSON, options = {}) {
  add(key, { kinds, piece, ...options, actors: [actor({ activity: key, ...fields })] });
}

// Two people sharing a piece, each with their own step of the moment.
function pair(piece, first, second, options = {}) {
  const id = `shared_${first}${second === first ? "" : `+${second}`}`;
  const step = (name, seat) => actor({ activity: "play", shared_step: name, seat_index: seat, shared_id: "it" });
  add(`shared_${first}`, { piece, ...options, id, also: second === first ? [] : [`shared_${second}`], actors: [step(first, 0), step(second, 1)] });
}

// ---------------------------------------------------------------- everyday
solo("rest", null, {}, ANYONE);
solo("window", null, {}, ANYONE);
solo("sleep", "bed", {}, ANYONE);
solo("nap", "sofa", {}, ANYONE);
solo("doze", "armchair", { activity: "nap" }, MAKERS);
solo("sit", "sofa", { seat_index: 0 }, ANYONE);
solo("tv", "sofa", { seat_index: 0 }, HELPERS);
solo("watch_game", "sofa", { seat_index: 0 });
solo("read", "desk", {}, HELPERS);
solo("read_borrowed", "desk", { activity: "read", borrowed_book: true }, MAKERS);
solo("play", "rug", {}, ANYONE);
solo("social", null, {}, ANYONE);
solo("welcome_home", null);
solo("computer", "computer", {}, HELPERS);
for (const mode of ["design", "coding", "debug", "launch"]) solo(`computer_${mode}`, "computer", { activity: "computer", computer_mode: mode }, MAKERS);
add("computer_trial", { piece: "computer", kinds: MAKERS, also: ["game_watch"], actors: [
  actor({ activity: "computer", computer_mode: "trial" }),
  actor({ activity: "rest", game_screen: "it", furniture_id: null, furniture_kind: null, x: 68, y: 47 }),
] });
for (const mode of ["type", "video", "game"]) solo(`computer_${mode}`, "computer", { activity: "computer", computer_mode: mode }, HELPERS);
solo("coffee", "coffee_machine", { activity: "coffee" }, HELPERS);
solo("coffee_brew", "coffee_machine", { activity: "coffee", coffee_stage: "brew" }, HELPERS);
solo("coffee_sip", "armchair", { activity: "coffee", coffee_stage: "sip" }, HELPERS);
solo("drink", "water_purifier", {}, ANYONE);
solo("snack", "dining_table", { seat_index: 0 }, HELPERS);
// A pet, or anyone with no table, eats where they are.
add("snack", { id: "snack_floor", kinds: ANYONE, actors: [actor({ activity: "snack" })] });
solo("cook", "fridge", {}, HELPERS);
solo("cook_hob", "kitchen_counter", { activity: "cook" }, HELPERS);
for (const kind of ["induction", "rice_cooker", "oven", "toaster", "microwave", "fruit_basket", "kimchi_fridge"]) {
  // Mori cooks on a stove as a creative project; the robot cooks none of these.
  solo(`meal_${kind}`, kind, { activity: "cook", meal_kind: kind }, ["fruit_basket", "kimchi_fridge"].includes(kind) ? PERSON : MAKERS);
}
solo("meal_eat", "dining_table", { activity: "snack", meal_kind: "rice_cooker", seat_index: 0 });
solo("meal_kimchi", "dining_table", { activity: "snack", meal_kind: "kimchi_fridge", kimchi: true, seat_index: 0 });
solo("cooking_done", "kitchen_counter");
solo("wait_cooking", "kitchen_counter");
solo("await_finish", "washer");
solo("watch_machine", "washer", {}, ANYONE);
solo("watch_cover", null, {}, NOTICERS);
solo("peek_fridge", "fridge", {}, HELPERS);
for (const step of ["brush", "turn", "straighten"]) solo(`mirror_${step}`, "full_length_mirror", { activity: "mirror", mirror_step: step });
solo("mirror", "full_length_mirror");
for (const step of ["face", "teeth", "dry", "hands"]) solo(`wash_${step}`, "washbasin", { activity: "wash", wash_step: step });
solo("wash", "washbasin");
solo("toilet", "toilet", { toilet_step: "use" });
solo("toilet_wait", "toilet", { activity: "toilet_wait" });
solo("toilet_flush", "toilet", { activity: "toilet", toilet_step: "flush" });
solo("shower", "shower_booth", { shower_step: "shower" });
solo("bathe", "bathtub", {}, HELPERS);
solo("dance_together", null);
solo("music", null, {}, HELPERS);
solo("music_nod", null);
solo("music_practice", "piano", { activity: "play", household_step: "piano", music: { step: "practice", level: 1 } }, MAKERS);
solo("music_recital", "piano", { activity: "play", household_step: "piano", music: { step: "recital", level: 2 } }, MAKERS);
solo("music_listening", "sofa", { activity: "sit", listening_to: "it", seat_index: 0 }, MAKERS);
solo("create", "desk", {}, MAKERS);
solo("admire", "desk", {}, HELPERS);
solo("airflow", "fan", {}, HELPERS);
solo("fresh_air", null, {}, ANYONE);
solo("clean_air", "air_purifier", { activity: "fresh_air" }, ANYONE);
solo("warm_hands", "heater", {}, ANYONE);
// Sitting on the bare floor (CHOICE-05) is the same staging under another name: resident-idle.test.mjs.
solo("warm_floor", null, {}, HELPERS, { also: ["floor_sit"] });
for (const key of ["cold_rest", "hot_rest"]) solo(key, null, {}, ANYONE);
solo("tired_rest", null);
solo("stuffy", null);
solo("safety_look", null);
solo("take_memo", "memo_board");
solo("smell_coffee", null);
solo("device_start", "washer", {}, NOTICERS);
solo("empty_tank", "humidifier", {}, HELPERS);
solo("enjoy_mist", "humidifier");
solo("refill_water", "humidifier", {}, HELPERS);
solo("refill_bowl", "pet_bowl", {}, HELPERS);
solo("eat_bowl", "pet_bowl", {}, PETS);
solo("water_plant", "plant", {}, HELPERS);
solo("check_soil", "plant", {}, MAKERS);
solo("plant_cheer", "plant", {}, MAKERS);
solo("check_meter", "energy_meter");
solo("check_panel", "smart_panel", {}, HELPERS);
solo("check_mail", "mailbox", {}, HELPERS);
solo("check_batteries", "battery_box", {}, HELPERS);
solo("look_calendar", "wall_calendar", {}, HELPERS);
solo("answer_door", "doorbell", {}, HELPERS);
solo("wake_alarm", "alarm_clock");
solo("take_umbrella", "umbrella_stand", {}, HELPERS);
solo("watch_stray", null, {}, MAKERS);
solo("vacuum", "vacuum_stand", {}, ANYONE);
solo("sweep", null, {}, HELPERS);
solo("rain_walk", null, { activity: "play", in_yard: true, yard_step: "rain_walk" }, PERSON, { room: "yard" });
add("snow_throw", { room: "yard", also: ["snow_dodge"], actors: [
  actor({ activity: "play", in_yard: true, yard_step: "snow_throw", yard_peer_id: "q", x: 34 }),
  actor({ activity: "play", in_yard: true, yard_step: "snow_dodge", yard_peer_id: "p", x: 66 }),
] });
solo("sweep_yard", null, { activity: "sweep", in_yard: true }, MAKERS, { room: "yard" });
solo("vacuum_help", "robot_vacuum");
solo("laundry", "washer", {}, HELPERS);
solo("fold_laundry", "dryer", {}, HELPERS);
solo("unload_laundry", "washer", {}, HELPERS);
solo("load_dishwasher", "dishwasher", {}, HELPERS);
solo("unload_dishes", "dishwasher", {}, HELPERS);
solo("wash_dishes", "kitchen_counter", {}, HELPERS);
// Pets and the robot stay in.
for (const kind of ["outing_prepare", "outing_return", "family_leave", "family_return"]) solo(kind, "shoe_cabinet", {}, MAKERS);
solo("charge", "charging_station", {}, ["robot"]);
for (const [step, kind] of [["lift", "dumbbells"], ["walk", "treadmill"], ["run", "treadmill"], ["stretch", "exercise_mat"], ["yoga", "exercise_mat"], ["rest", "dumbbells"]]) {
  solo(`exercise_${step}`, kind, { activity: step === "rest" ? "rest" : "play", exercise_step: step });
}

// ---------------------------------------------------------------- household steps and hobbies
const HOUSEHOLD = {
  load: "washer", collect: "laundry_basket", fold: "laundry_basket", hang: "drying_rack", store: "wardrobe",
  choose_outfit: "wardrobe", shoes: "shoe_cabinet", bag: "trash_bin", piano: "piano", guitar: "guitar", paint: "easel",
  admire: "easel", fish: "aquarium", feed_fish: "aquarium", clean_tank: "aquarium", sow: "planter_box", water: "planter_box",
  harvest: "planter_box", music: "turntable", comic: "comic_shelf", comic_laugh: "comic_shelf", cut_cloth: "sewing_machine",
  sew: "sewing_machine", show_sewing: "sewing_machine", focus_scope: "telescope", stargaze: "telescope", point_star: "telescope",
  frame_shot: "camera", take_photo: "camera", check_photo: "camera", headphones_pick: "headphone_stand",
  headphones: "headphone_stand", headphones_groove: "headphone_stand", pick_ice_cream: "ice_cream_freezer",
  ice_cream: "ice_cream_freezer", blend: "blender", juice: "blender", scrape_plate: "food_waste_bin", lay_shirt: "ironing_board",
  iron: "ironing_board", show_shirt: "ironing_board", take_cloth: "cleaning_cabinet", wipe: "table",
  return_cloth: "cleaning_cabinet", search_box: "storage_box", found_item: "storage_box", take_dustbin: "robot_vacuum",
  empty_dustbin: "trash_bin", scoop_litter: "litter_box", check_jars: "jangdokdae", cover_jars: "jangdokdae",
  open_shade: null, close_shade: null, clean_floor: "vacuum_stand", take_tool: "vacuum_stand", return_tool: "vacuum_stand",
};
for (const [step, piece] of Object.entries(HOUSEHOLD)) {
  // Chores and hobbies are people's; instruments and the garden are creative work too.
  const window = step.endsWith("_shade") ? { opening_id: "it" } : {};
  solo(`household_${step}`, piece, { activity: "play", household_step: step, ...window },
    ["piano", "guitar", "sow", "water", "harvest"].includes(step) ? MAKERS : PERSON,
    { room: ["check_jars", "cover_jars"].includes(step) ? "yard" : "living" });
}

// ---------------------------------------------------------------- without furniture (CHOICE-05)
for (const [step, kinds] of [["stretch", [...PERSON, ...PETS]], ["stroll", ANYONE], ["muse", PERSON],
  ["look_around", ["mori", "robot", ...PETS]]]) solo(step, null, { activity: "rest", idle_step: step }, kinds);

// ---------------------------------------------------------------- pets
solo("groom", null, {}, PETS);
for (const key of ["pet_welcome", "pet_breeze", "pet_bask", "pet_groove", "pet_alert", "pet_gather"]) {
  solo(key, { pet_breeze: "fan", pet_bask: "heater", pet_gather: "pet_feeder" }[key] ?? null, {}, PETS);
}
solo("pet_watch_tv", "sofa", { seat_index: 0, tv_id: "screen" }, PETS, { extra: { screen: true } });
solo("pet_bed_circle", "pet_bed", { activity: "rest", pet_bed_step: "circle" }, PETS);
solo("pet_bed_curl", "pet_bed", { activity: "sleep", pet_bed_step: "curl" }, PETS);
solo("pet_bed_stretch", "pet_bed", { activity: "rest", pet_bed_step: "stretch" }, PETS);
solo("dog_cushion", "dog_cushion", { activity: "rest" }, ["dog"]);
for (const [step, piece, kinds] of [["gnaw", "dog_chew", ["dog"]], ["toss", "dog_chew", ["dog"]], ["dig", "litter_box", ["cat"]],
  ["cover", "litter_box", ["cat"]], ["feed", "pet_feeder", PETS], ["wait_meal", "pet_feeder", PETS]]) {
  solo(`pet_care_${step}`, piece, { activity: "play", pet_care_step: step }, kinds);
}
for (const step of ["climb", "perch", "descend"]) solo(`cat_tree_${step}`, "cat_tree", { activity: "play", cat_tree_step: step }, ["cat"]);
for (const [step, piece] of [["scratch", "scratching_post"], ["stretch", "scratching_post"], ["hide", "cardboard_box"], ["peek", "cardboard_box"]]) {
  solo(`cat_prop_${step}`, piece, { activity: "play", cat_prop_step: step }, ["cat"]);
}
solo("cat_inspect", "litter_box", {}, ["cat"]);
solo("flee_vacuum", "robot_vacuum", {}, ["cat"]);
solo("chase_vacuum", "robot_vacuum", {}, ["dog"]);
solo("ball_roll", "pet_ball", { activity: "play", ball_step: "roll" }, PETS);
solo("ball_throw", "pet_ball", { activity: "play", ball_step: "throw" });
solo("ball_wait", "pet_ball", { activity: "play", ball_step: "wait" });
solo("ball_chase", "pet_ball", { activity: "play", ball_step: "chase" }, ["dog"]);
solo("ball_fetch", "pet_ball", { activity: "play", ball_step: "fetch" }, ["dog"]);

// A person with a pet: who does what at which piece. The pet is the second actor.
for (const [step, petStep, piece, pet] of [["wave", "pounce", "cat_wand", "cat"], ["stroke", "nuzzle", "dog_cushion", "dog"],
  ["brush", "brushed", "pet_brush", "dog"], ["show_leash", "leash_wag", "leash_stand", "dog"], ["clip_leash", "leash_sit", "leash_stand", "dog"]]) {
  const with_ = (name, seat, partner) => actor({ activity: "play", pet_step: name, pet_partner_id: partner, seat_index: seat });
  add(`pet_${step}`, { piece, also: [`pet_${petStep}`], actors: [with_(step, null, "q"), { ...with_(petStep, 0, "p"), kind: pet }] });
}

add("pet_brush", { id: "pet_brush_cat", piece: "pet_brush", also: ["pet_brushed"], actors: [
  actor({ activity: "play", pet_step: "brush", pet_partner_id: "q", seat_index: null }),
  actor({ activity: "play", pet_step: "brushed", pet_partner_id: "p", seat_index: 0 }, "cat")] });

// ---------------------------------------------------------------- shared
pair("dining_table", "meal", "meal");
pair("tea_table", "tea", "tea");
pair("tea_table", "clear", "clear");
pair("board_game", "think", "move");
pair("board_game", "win", "lose");
pair("board_game", "pack", "pack");
pair("sofa", "console", "console", { extra: { screen: true } });
pair("sofa", "movie", "popcorn", { extra: { screen: true } });
pair("sofa", "movie_laugh", "movie_scare", { extra: { screen: true } });
pair("sofa", "movie_clap", "movie_clap", { extra: { screen: true } });
pair("sofa", "popcorn_take", "popcorn_share", { extra: { screen: true } });
pair("photo_booth", "booth_pose", "booth_pose");
pair("photo_booth", "booth_heart", "booth_heart");
pair("photo_booth", "booth_print", "booth_look");
pair("dartboard", "dart_throw", "dart_watch");
pair("dartboard", "dart_bull", "dart_watch", { id: "dart_bull" });
pair("karaoke", "karaoke_sing", "karaoke_clap");
pair("karaoke", "karaoke_duet", "karaoke_duet");
pair("karaoke", "karaoke_bow", "karaoke_bow");
pair("puzzle_table", "puzzle_sort", "puzzle_sort");
pair("puzzle_table", "puzzle_place", "puzzle_find");
pair("puzzle_table", "puzzle_done", "puzzle_done");
for (const [a, b] of [["stew_cook", "stew_wait"], ["stew_eat", "stew_eat"], ["pork_grill", "pork_wait"], ["pork_feed", "pork_taste"],
  ["pork_eat", "pork_eat"], ["floor_clear", "floor_wipe"]]) pair("floor_table", a, b);
for (const [a, b] of [["chuseok_shape", "chuseok_shape"], ["chuseok_fill", "chuseok_show"], ["chuseok_feed", "chuseok_taste"], ["chuseok_laugh", "chuseok_laugh"],
  ["seollal_bow", "seollal_receive"], ["seollal_give", "seollal_receive"], ["seollal_eat", "seollal_eat"], ["seollal_thank", "seollal_thank"],
  ["holiday_wipe", "holiday_clear"]]) pair("holiday_table", a, b);
for (const [a, b] of [["yut_throw", "yut_watch"], ["yut_move", "yut_point"], ["yut_cheer", "yut_groan"], ["yut_tidy", "yut_gather"]]) pair("yut_mat", a, b);
for (const [a, b] of [["dol_raise", "dol_look"], ["dol_offer", "dol_pick"], ["dol_cheer", "dol_clap"], ["dol_feed", "dol_taste"], ["dol_eat", "dol_eat"],
  ["dol_wipe", "dol_clear"]]) pair("dol_table", a, b);
for (const [a, b] of [["cake_light", "cake_wait"], ["cake_sing", "cake_sing"], ["cake_blow", "cake_sing"], ["cake_eat", "cake_eat"], ["cake_wipe", "cake_clear"],
  ["birthday_soup", "birthday_wait"], ["birthday_serve", "birthday_wait"], ["birthday_wipe", "birthday_clear"]]) pair("dining_table", a, b);
for (const [a, b] of [["tree_hang", "tree_pass"], ["tree_star", "tree_light"], ["tree_admire", "tree_cheer"]]) pair("christmas_tree", a, b);
for (const [a, b] of [["gift_give", "gift_open"], ["gift_show", "gift_clap"], ["gift_hug", "gift_hug"], ["gift_tidy", "gift_tidy"]]) pair("gift_boxes", a, b);
for (const [a, b] of [["kimjang_salt", "kimjang_season"], ["kimjang_rub", "kimjang_rub"], ["kimjang_feed", "kimjang_taste"], ["kimjang_pack", "kimjang_pack"],
  ["kimjang_store", "kimjang_tidy"]]) pair("kimjang_mat", a, b, { room: "yard" });
for (const [a, b] of [["pyeongsang_slice", "pyeongsang_wait"], ["pyeongsang_eat", "pyeongsang_eat"], ["pyeongsang_fan", "pyeongsang_cool"],
  ["pyeongsang_nap", "pyeongsang_lull"], ["pyeongsang_stretch", "pyeongsang_tidy"]]) pair("pyeongsang", a, b, { room: "yard", kinds: MAKERS });
for (const [a, b] of [["ondol_tuck", "ondol_tuck"], ["ondol_peel", "ondol_peel"], ["ondol_feed", "ondol_taste"], ["ondol_doze", "ondol_warm"],
  ["ondol_fold", "ondol_gather"]]) pair("ondol_nook", a, b);
for (const [a, b] of [["fire_light", "fire_wait"], ["fire_gaze", "fire_gaze"], ["fire_gaze", "fire_warm"], ["fire_bank", "fire_drowse"]]) pair("fireplace", a, b);
for (const [a, b] of [["azalea_look", "azalea_look"], ["azalea_smell", "azalea_point"], ["azalea_water", "azalea_admire"]]) pair("azalea_pot", a, b, { room: "yard", kinds: MAKERS });
for (const [a, b] of [["hammock_sway", "hammock_push"], ["hammock_nap", "hammock_hum"], ["hammock_stretch", "hammock_greet"]]) pair("hammock", a, b, { room: "yard", kinds: MAKERS });
for (const [a, b] of [["camp_lamp", "camp_unroll"], ["camp_shadow", "camp_guess"], ["camp_cocoa", "camp_cocoa"], ["camp_dim", "camp_roll"]]) pair("play_tent", a, b);
for (const [a, b] of [["frame_look", "frame_look"], ["frame_hold", "frame_listen"], ["frame_return", "frame_smile"]]) pair("photo_frame", a, b);

// The snowman (PLAY-03) as the server says it stands during each step, for two and for one.
const snow = (built, solo = false) => ({ room: "yard", extra: { snow: { built, solo, done: built === 6, melt: 0, gone: false, hat: "straw", scarf: "blue", nose: "carrot" } } });
for (const [a, b, built] of [["snow_warm", "snow_warm", 0], ["snow_base_a", "snow_base_b", 1], ["snow_head_a", "snow_head_b", 2],
  ["snow_lift_a", "snow_lift_b", 3], ["snow_trim_a", "snow_trim_b", 4], ["snow_admire", "snow_admire", 6]]) pair("snowman", a, b, snow(built));
for (const [step, built, name] of [["snow_base_a", 1, "base"], ["snow_head_a", 3, "head"], ["snow_trim_a", 5, "trim"]]) {
  solo(`shared_${step}`, "snowman", { activity: "play", shared_step: step, seat_index: 0, shared_id: "it" }, PERSON,
    { ...snow(built, true), id: `shared_snow_${name}_alone` });
}

// The shutter sits over the existing activity. Give it a separate scene so its
// movement is measured without adding a new activity name or a walk to the pose.
const outfits = ["casual", "cozy", "glasses", "formal", "active", "classic", "relaxed", "maker"]
  .map((style) => `person_${style}`);
const photoScene = (id, kinds, actors, piece = null, { room = "living", ...extra } = {}) => ({
  id: `photo_${id}`, keys: ["rest"], kinds, piece, room, actors, extra: { photo: true, ...extra },
});
const photo = (kind, x = 50, y = 50, fields = {}) => actor({
  activity: "rest", x, y,
  ...(kind && { photo_pose: { kind, angle: 0.24 } }),
  ...fields,
});
export const photoScenes = [
  photoScene("peace", PERSON, [photo("peace")]),
  photoScene("wave", PERSON, [photo("wave")]),
  photoScene("together", PERSON, [photo("together")]),
  photoScene("group", outfits, [photo("peace", 37, 54),
    photo("wave", 51, 51, { kind: "person_active" }), photo("together", 65, 48, { kind: "person_classic" })]),
  photoScene("seat", PERSON, [photo("tilt", 50, 40, { activity: "sit", seat_index: 0 })], "sofa"),
  photoScene("floor", PERSON, [photo("tilt", 50, 43, { idle_step: "floor_sit" })]),
  photoScene("look", ["mori", "robot", "cat", "dog", "dog_shiba", "dog_husky", "fox"], [photo("look")]),
  photoScene("bed", PERSON, [photo("peace", 30, 67, { use_piece: false }),
    photo(null, 50, 40, { activity: "sleep" })], "bed", { room: "bedroom" }),
  photoScene("rug", PERSON, [photo("wave", 50, 40)], "rug"),
  photoScene("yard", PERSON, [photo("peace", 32, 50, { activity: "fresh_air" }),
    photo("look", 60, 48, { kind: "dog", activity: "play" })], null, { room: "yard" }),
  photoScene("rear", PERSON, [photo("peace", 50, 50, { photo_pose: { kind: "peace", angle: Math.PI } })]),
  photoScene("greeting", PERSON, [photo("peace", 50, 60, { use_piece: false })], "sofa",
    { greeting: true, next: "sit", nextPiece: "sofa" }),
];

// A snack handed over (PLAY-05) lies over the activity too, standing, seated and for the kinds
// that take it from the floor.
const snackScene = (id, kinds, kind, fields = {}, piece = null, { full = false, liked = true, use_piece = true, screen = false } = {}) => ({
  id: `treat_${id}`, keys: ["rest"], kinds, piece, room: "living", extra: { snack: true, screen },
  actors: [actor({ activity: "rest", x: 50, y: 50, use_piece, snack: { kind, full, liked }, ...fields })],
});
const SEATED = [{ activity: "sit", seat_index: 0, y: 40 }, "armchair"];
export const snackScenes = [
  snackScene("cookie", outfits, "cookie"),
  snackScene("fruit_seat", PERSON, "fruit", ...SEATED, { liked: false }),
  snackScene("tea_seat", PERSON, "tea", ...SEATED),
  snackScene("tea", PERSON, "tea", {}, null, { liked: false }),
  snackScene("tv", PERSON, "fruit", { activity: "tv", seat_index: 0, tv_id: "screen" }, "sofa", { screen: true }),
  snackScene("full", PERSON, "cookie", {}, null, { full: true }),
  snackScene("full_battery", ["robot"], "battery", {}, null, { full: true }),
  snackScene("full_mori", ["mori"], "cookie", {}, null, { full: true }),
  snackScene("full_pet", ["cat", "dog", "dog_shiba", "dog_husky", "fox"], "pet_treat", {}, null, { full: true }),
  snackScene("floor", PERSON, "fruit", { idle_step: "floor_sit" }),
  snackScene("battery", ["robot"], "battery"),
  snackScene("mori", ["mori"], "cookie"),
  snackScene("pet", ["cat", "dog", "dog_shiba", "dog_husky", "fox"], "pet_treat"),
];

// Activities with a name that has no body to look at.
export const NO_BODY = ["outing_away", "family_away"];

// The home a scene stands in, with everyone at rest or at the activity.
export function sceneWorld(scene) {
  const space = { id: "r", kind: scene.room, x: 0, y: 0, width: ROOM, height: ROOM, name: "", lit: true };
  const furniture = [];
  if (scene.piece) furniture.push({ id: "it", kind: scene.piece, room_id: "r", ...PIECE });
  if (scene.extra.screen) furniture.push({ id: "screen", kind: "tv", room_id: "r", x: 50, y: 92 });
  const rotations = scene.extra.screen ? { screen: 180 } : {};
  if (scene.extra.snow) furniture[0].snow = scene.extra.snow;
  return { spaces: [space], doors: [], openings: [], rotations, furniture_sizes: { ...SIZES, ...PROPS }, furniture };
}

// The residents of a scene as the server would send them: `busy` at the activity, else at rest.
// `kind` is what the first actor is; a second actor keeps its own (a pet of a pair).
export function sceneResidents(scene, kind, busy) {
  return scene.actors.map((one, i) => {
    const id = String.fromCharCode(112 + i);
    const base = { id, kind: one.kind ?? kind, color: i ? "#6c92b8" : "#d98b6a", personality: "playful", current_room_id: "r", player: {} };
    if (scene.extra.photo || scene.extra.snack) {
      const { photo_pose, snack, kind: fixedKind, use_piece = true, ...fields } = one.fields;
      const anchor = scene.piece && use_piece ? { furniture_id: "it", furniture_kind: scene.piece } : {};
      return { ...base, ...anchor, ...fields, kind: fixedKind ?? base.kind, ...(busy && { photo_pose, snack }) };
    }
    if (!busy) return { ...base, activity: "rest", ...IDLE[i] };
    const at = scene.piece ? (one.fields.shared_step || one.fields.pet_step ? PIECE : FRONT) : { x: 50 + i * 16, y: 50 };
    const piece = scene.piece ? { furniture_id: "it", furniture_kind: scene.piece } : {};
    const peer = scene.actors.length > 1 && one.fields.shared_step ? { shared_peer_id: i ? "p" : "q" } : {};
    return { ...base, ...at, ...piece, ...peer, ...one.fields };
  });
}
