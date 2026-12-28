// Turns a memory card into a short play (MEM-02). Pure data: the snapshots made here are drawn
// by an ordinary renderer of their own, so every pose, prop and furniture change comes from the
// same code as in the live home. Nothing here reads or writes the current world, except for the
// looks of a resident who is still here when the card kept none.

export const SCENE_VERSION = 1;
const MAX_STEPS = 6;
const DEFAULT_LOOK = { kind: "person_casual", color: "#6c92b8" };

// How far into a step its picture is worth seeing: seconds of the step's own clock that are
// skipped, because not much happens before (a fire that has not caught, a tree with no ornament).
export const STEP_SKIP = {
  fire_light: 5, fire_bank: 6, camp_lamp: 2, camp_pack: 6, tree_hang: 3.5, tree_pass: 3.5,
  tree_light: 1.5, gift_open: 6, snow_lift_a: 2, snow_lift_b: 2, snow_trim_a: 2.5, snow_trim_b: 2.5, snow_head_a: 3, snow_head_b: 3, kimjang_rub: 2, kimjang_pack: 2, cake_light: 1.5,
  birthday_soup: 6, cake_eat: 6, pyeongsang_eat: 4, pyeongsang_slice: 1.5,
};

// The shared events: the same steps in the same order as the server plans them
// (checked against the Python definitions by the tests).
const shared = (piece, room, steps, alone, extra) => ({ shared: true, piece, room, steps, alone, ...extra });
export const SHARED_STAGES = {
  kimjang: shared("kimjang_mat", "kitchen", [["kimjang_salt", "kimjang_season"], ["kimjang_rub", "kimjang_rub"],
    ["kimjang_feed", "kimjang_taste"], ["kimjang_pack", "kimjang_pack"], ["kimjang_store", "kimjang_tidy"]], null,
  { season: "autumn", hour: 11, store: "kimchi_fridge" }),
  birthday_soup: shared("dol_table", "kitchen", [["birthday_wait", "birthday_serve"], ["birthday_soup", "birthday_soup"],
    ["birthday_wipe", "birthday_clear"]], ["birthday_serve", "birthday_soup", "birthday_clear"], { hour: 8 }),
  birthday_cake: shared("dol_table", "living", [["cake_wait", "cake_light"], ["cake_blow", "cake_sing"], ["cake_eat", "cake_eat"],
    ["cake_wipe", "cake_clear"]], ["cake_light", "cake_blow", "cake_eat", "cake_clear"], { hour: 19 }),
  dol: shared("dol_table", "living", [["dol_look", "dol_offer"], ["dol_pick", "dol_cheer"], ["dol_raise", "dol_clap"],
    ["dol_taste", "dol_feed"], ["dol_wipe", "dol_clear"]], ["dol_look", "dol_pick", "dol_raise", "dol_eat", "dol_clear"], { hour: 12 }),
  seollal: shared("holiday_table", "living", [["seollal_bow", "seollal_receive"], ["seollal_thank", "seollal_give"],
    ["seollal_eat", "seollal_eat"], ["holiday_clear", "holiday_wipe"]], null, { season: "winter", hour: 11 }),
  chuseok: shared("holiday_table", "living", [["chuseok_fill", "chuseok_shape"], ["chuseok_laugh", "chuseok_show"],
    ["chuseok_feed", "chuseok_taste"], ["holiday_clear", "holiday_wipe"]], null, { season: "autumn", hour: 14 }),
  yutnori: shared("yut_mat", "living", [["yut_throw", "yut_watch"], ["yut_watch", "yut_throw"], ["yut_move", "yut_point"],
    ["yut_cheer", "yut_groan"], ["yut_gather", "yut_tidy"]], null, { season: "winter", hour: 14 }),
  tree_trim: shared("christmas_tree", "living", [["tree_hang", "tree_pass"], ["tree_pass", "tree_hang"], ["tree_star", "tree_cheer"],
    ["tree_light", "tree_admire"]], ["tree_hang", "tree_hang", "tree_star", "tree_light"], { season: "winter", hour: 16 }),
  gifts: shared("gift_boxes", "living", [["gift_give", "gift_give"], ["gift_open", "gift_open"], ["gift_show", "gift_clap"],
    ["gift_hug", "gift_tidy"]], null, { season: "winter", hour: 11 }),
  snowman: shared("snowman", "yard", [["snow_warm", "snow_warm"], ["snow_base_a", "snow_base_b"],
    ["snow_head_a", "snow_head_b"], ["snow_lift_a", "snow_lift_b"], ["snow_trim_a", "snow_trim_b"],
    ["snow_admire", "snow_admire"]],
  ["snow_warm", "snow_base_a", "snow_base_a", "snow_base_a", "snow_head_a", "snow_head_a", "snow_trim_a",
    "snow_admire"], { season: "winter", hour: 11 }),
  pyeongsang: shared("pyeongsang", "living", [["pyeongsang_slice", "pyeongsang_wait"], ["pyeongsang_eat", "pyeongsang_eat"],
    ["pyeongsang_fan", "pyeongsang_cool"], ["pyeongsang_nap", "pyeongsang_lull"], ["pyeongsang_stretch", "pyeongsang_tidy"]], null,
  { season: "summer", hour: 15 }),
  ondol: shared("ondol_nook", "living", [["ondol_tuck", "ondol_tuck"], ["ondol_peel", "ondol_peel"], ["ondol_feed", "ondol_taste"],
    ["ondol_doze", "ondol_warm"], ["ondol_fold", "ondol_gather"]], null, { season: "winter", hour: 14 }),
  fireplace: shared("fireplace", "living", [["fire_light", "fire_wait"], ["fire_gaze", "fire_gaze"], ["fire_gaze", "fire_warm"],
    ["fire_bank", "fire_drowse"]], ["fire_light", "fire_gaze", "fire_warm", "fire_bank"], { season: "winter", hour: 20 }),
  azalea: shared("azalea_pot", "living", [["azalea_look", "azalea_look"], ["azalea_smell", "azalea_point"],
    ["azalea_water", "azalea_admire"]], ["azalea_look", "azalea_smell", "azalea_water"], { season: "spring", hour: 11 }),
  hammock: shared("hammock", "living", [["hammock_sway", "hammock_push"], ["hammock_nap", "hammock_push"],
    ["hammock_nap", "hammock_hum"], ["hammock_stretch", "hammock_greet"]],
  ["hammock_sway", "hammock_nap", "hammock_nap", "hammock_stretch"], { season: "summer", hour: 14 }),
  tent: shared("play_tent", "living", [["camp_lamp", "camp_unroll"], ["camp_shadow", "camp_guess"], ["camp_cocoa", "camp_cocoa"],
    ["camp_dim", "camp_roll"]], ["camp_lamp", "camp_shadow", "camp_cocoa", "camp_dim"], { hour: 20 }),
  frame: shared("photo_frame", "living", [["frame_look", "frame_look"], ["frame_hold", "frame_listen"],
    ["frame_return", "frame_smile"]], ["frame_look", "frame_hold", "frame_return"], { hour: 15 }),
};

// The steps the server keeps in a scene that are not in the lists above.
const MORE_STEPS = ["kimjang_tidy"];
export const KNOWN_STEPS = new Set([...MORE_STEPS, ...Object.values(SHARED_STAGES)
  .flatMap((stage) => [...stage.steps.flat(), ...(stage.alone ?? [])])]);

// Every other card: what is usually seen at such a moment. A step is what each of the (up to two)
// residents does; `at` names the piece they use, `peer` turns them to each other.
const act = (activity, more = {}) => ({ activity, ...more });
const stage = (room, steps, more = {}) => ({ room, steps, ...more });
const TALK = act("social", { peer: true });
const window_ = act("window", { at: "window" });
// The same look, with the picture drawn close to the window or back far enough for the sky.
const peek = { ...window_, focus: "window" };
const outside = { ...window_, focus: "wide" };
// One notices it at the window, the picture goes to what they see, and they are glad of it.
const sighting = (more, look = peek) => stage("living", [[window_, act("rest")], [look, look], [act("plant_cheer"), window_]], more);
const stray = (focus) => act("watch_stray", { at: "stray", ...(focus && { focus }) });
export const CARD_STAGES = {
  greeting: stage("living", [[TALK, TALK], [act("welcome_home"), act("welcome_home")], [TALK, TALK]]),
  best_friends: stage("living", [[TALK, TALK], [act("dance_together", { dance: true }), act("dance_together", { dance: true })]]),
  habit: stage("living", [[act("read", { at: "bookcase" }), act("rest")], [act("rest"), act("read", { at: "bookcase" })],
    [TALK, TALK]], { pieces: ["bookcase"] }),
  present: stage("living", [[act("create", { at: "desk" }), act("rest")], [TALK, TALK], [act("plant_cheer"), TALK]], { pieces: ["desk"] }),
  lesson: stage("living", [[TALK, act("create", { at: "desk" })], [TALK, TALK], [act("rest"), act("create", { at: "desk" })]],
    { pieces: ["desk"] }),
  dream: stage("bedroom", [[act("create", { at: "desk" }), act("rest")], [act("plant_cheer"), act("plant_cheer")]], { pieces: ["desk"] }),
  wish: stage("living", [[window_, act("rest")], [TALK, TALK]], { window: true }),
  newcomer: stage("living", [[act("welcome_home"), act("welcome_home")], [TALK, TALK]]),
  artwork: stage("living", [[act("create", { at: "desk" }), act("rest")], [act("create", { at: "desk" }), act("rest")],
    [act("admire", { at: "desk" }), act("plant_cheer")]], { pieces: ["desk"] }),
  picture_book: stage("living", [[act("create", { at: "desk" }), TALK], [act("read", { at: "desk" }), TALK],
    [act("admire", { at: "desk" }), act("plant_cheer")]], { pieces: ["desk"] }),
  recital: stage("living", [[act("music_recital"), act("music_nod")], [act("music_recital"), act("plant_cheer")],
    [act("plant_cheer"), act("plant_cheer")]]),
  new_skill: stage("living", [[act("create", { at: "desk" }), act("rest")], [act("plant_cheer"), act("plant_cheer")]], { pieces: ["desk"] }),
  harvest: stage("living", [[act("household_sow", { at: "planter_box" }), act("rest")],
    [act("household_water", { at: "planter_box" }), act("rest")], [act("household_harvest", { at: "planter_box" }), act("plant_cheer")]],
  { pieces: ["planter_box"], season: "autumn" }),
  cooking: stage("kitchen", [[act("cook", { at: "kitchen_counter" }), act("smell_coffee")],
    [act("cook", { at: "kitchen_counter" }), act("await_finish")], [act("cooking_done"), act("plant_cheer")]], { pieces: ["kitchen_counter"] }),
  meal: stage("kitchen", [[act("snack", { at: "dining_table", meal: true, seat: 0 }), act("snack", { at: "dining_table", meal: true, seat: 1 })],
    [TALK, TALK]], { pieces: ["dining_table"], hour: 12 }),
  new_kimchi: stage("kitchen", [[act("snack", { at: "dining_table", meal: true, seat: 0, kimchi: true }),
    act("snack", { at: "dining_table", meal: true, seat: 1, kimchi: true })], [act("plant_cheer"), act("plant_cheer")]],
  { pieces: ["dining_table"], hour: 12 }),
  first_snow: stage("living", [[window_, window_], [outside, outside], [TALK, TALK]], { window: true, weather: "snowy", season: "winter" }),
  rain_window: stage("living", [[window_, act("rest")], [outside, outside], [TALK, TALK]], { window: true, weather: "rainy", season: "summer" }),
  tropical_night: stage("bedroom", [[act("hot_rest"), act("hot_rest")], [window_, act("hot_rest")]],
    { window: true, weather: "clear-night", season: "summer", hour: 23 }),
  music: stage("living", [[act("music_listening"), act("music_nod")], [act("dance_together", { dance: true }), act("dance_together", { dance: true })]]),
  bird: sighting({ window: true, sight: "bird", season: "spring" }),
  fledge: sighting({ window: true, sight: "fledge", season: "spring" }),
  rainbow: sighting({ window: true, sight: "rainbow" }, outside),
  stray: stage("yard", [[stray(), act("rest")], [stray("stray"), stray("stray")], [act("plant_cheer"), stray()]], { sight: "stray" }),
  // One opens the box and takes the plant out of it, and still holds it while the other is glad.
  parcel: stage("living", [[act("rest", { at: "parcel", sight: "lead" }), act("rest", { at: "parcel" })],
    [act("rest", { at: "parcel", sight: "lead" }), act("plant_cheer", { at: "parcel" })]], { sight: "parcel" }),
  note: stage("living", [[act("take_memo", { at: "desk" }), act("rest")], [act("read", { at: "desk" }), TALK]],
    { pieces: ["desk"], window: true, sight: "paper" }),
  ball: stage("living", [[act("play", { at: "pet_ball", ball: true }), act("rest")],
    [act("plant_cheer"), act("play", { at: "pet_ball", ball: true })]], { pieces: ["pet_ball"] }),
  library: stage("living", [[act("read", { at: "bookcase" }), act("rest")], [act("read", { at: "bookcase" }), TALK],
    [act("plant_cheer"), TALK]],
    { pieces: ["bookcase"] }),
};

// Where the pieces and the people of a made-up room go, in percent of the room.
const PIECE_SPOT = { x: 50, y: 34 };
const WINDOW_SPOTS = [{ x: 38, y: 22 }, { x: 62, y: 22 }];
// Where a stray cat keeps in a yard, and where it is looked at from.
const STRAY_SPOT = { x: 70, y: 38 };
// In metres from the middle of a parcel: whoever opens it stands where the server has them stand
// (parcel.py), behind the box as the picture is taken, and the other beside it.
const PARCEL_STAND = 0.52;
const PARCEL_SPOTS = [[0, -PARCEL_STAND], [0.75, -0.2]];
const OPEN_SPOTS = [{ x: 40, y: 64 }, { x: 60, y: 64 }];
// How much of the snowman stands during each step, when two build it and when one does.
// What had been built before a tick of each kind, for two and for one alone. A kept scene has its
// repeated ticks sampled together, so this goes by what was done and not by counting frames.
const SNOW_BEFORE = { pair: { base: 0, head: 2, lift: 3, trim: 4, admire: 6 }, solo: { base: 0, head: 3, trim: 5, admire: 6 } };

// The snowman as it was during this frame, dressed as the record says ("hat|scarf|nose|solo").
export function snowAt(frames, index, alone, chosen) {
  const [hat, scarf, nose, solo] = String(chosen ?? "beanie|red|carrot|").split("|");
  const one = solo === "solo" || alone;
  const before = SNOW_BEFORE[one ? "solo" : "pair"];
  // Warming their hands, they have what the tick after it starts from.
  const step = frames.slice(index).flatMap((cast) => cast.map((part) => part.shared_step?.split("_")[1]))
    .find((name) => name in before);
  const built = before[step] ?? 0;
  return { built, done: built === 6, solo: one, melt: 0, gone: false, hat, scarf, nose };
}

const ROOM_SIZE = { width: 4, height: 3 };
const WINDOW_ID = "replay_window";
const HOURS_DEFAULT = 13;

export const replayable = (cardId) => Object.hasOwn(SHARED_STAGES, cardId) || Object.hasOwn(CARD_STAGES, cardId);

// Whether the play can be shown at all, told from what the live book says of a card: it needs
// somebody, and without a kept scene what two do together needs both of them.
export function canReplay(cardId, card) {
  if (!card || !replayable(cardId)) return false;
  const who = card.who?.length ?? 0;
  const shared = SHARED_STAGES[cardId] ?? CARD_STAGES[cardId];
  return who > 0 && (!!card.scene || !shared.shared || !!shared.alone || who > 1);
}

const seasonOf = (date) => ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"][date.getMonth()];

// Consecutive repeats say nothing new, and a long run of steps is sampled evenly.
export function compressSteps(steps) {
  const distinct = steps.filter((step, i) => i === 0 || JSON.stringify(step) !== JSON.stringify(steps[i - 1]));
  if (distinct.length <= MAX_STEPS) return distinct;
  return Array.from({ length: MAX_STEPS }, (_, i) => distinct[Math.round(i * (distinct.length - 1) / (MAX_STEPS - 1))]);
}

// Each step is held 2 to 5 seconds, so that the whole play is 10 to 15 seconds long.
export const stepLength = (count) => Math.min(5, Math.max(2, 12 / Math.max(1, count)));

function looks(who, residents) {
  const here = (residents ?? []).find((member) => member.id === who.id);
  return { id: who.id, name: who.name, kind: here?.kind ?? DEFAULT_LOOK.kind, color: here?.color ?? DEFAULT_LOOK.color };
}

const piece = (id, kind, spot) => ({ id, kind, x: spot.x, y: spot.y, rotation: 0, color: "default", material: "default" });

// A free spot for one more piece in a real room: the grid point farthest from all the others.
function freeSpot(pieces) {
  let best = PIECE_SPOT, far = -1;
  for (const y of [34, 50, 66]) for (const x of [50, 30, 70]) {
    const near = Math.min(200, ...pieces.map((item) => Math.hypot(item.x - x, item.y - y)));
    if (near > far) { far = near; best = { x, y }; }
  }
  return best;
}

// Where the parcel lies: as near to `spot` as leaves room for the two around it.
function parcelBox(room, spot) {
  const within = (value, low, high) => Math.max(low, Math.min(Math.max(low, high), value));
  return [within(room.width * spot.x / 100, 0.4, room.width - 1.05), within(room.height * spot.y / 100, 0.85, room.height - 0.45)];
}

function sightEvents(sight, room, actors, now, index, box) {
  if (!sight) return { active: [], traces: [] };
  const base = { id: "replay_sight", kind: sight, room: room.id, target: WINDOW_ID, seed: 7, started: now - 8, ends: now + 120 };
  const event = {
    bird: { offset: [0], transition: now - 6, witnesses: {} },
    fledge: {},
    rainbow: { started: now - 30 },
    stray: { level: 1, yard: { room_id: room.id, ...STRAY_SPOT } },
    // Opened as the picture starts, and long open in the next one. The plant comes up into the
    // hands of whoever opens it, so without a person to take it only the open box is shown.
    parcel: { offset: box, opened: index ? now - 10 : now + 1, transition: now + 100,
      phase: actors[0].kind.startsWith("person_") ? "opened" : "playing" },
    paper: { target: "replay_desk", offset: [room.width * 0.5, room.height * 0.62], phase: "resting", started: now - 8 },
  }[sight];
  return { active: [{ ...base, ...event }], traces: [] };
}

/** The shutter's kept tableau, including every resident in the photographed room. */
export function buildPhotoReplay(record, sizes = {}) {
  if (!record?.room || !Number.isFinite(record.at) || !Number.isFinite(record.angle)) return { problem: "photo" };
  const room = { ...record.room, x: 0, y: 0, lit: record.lit };
  const actors = record.actors;
  const residents = actors.map(({ photo_pose: pose, ...actor }) => ({
    ...actor, current_room_id: room.id,
    ...(pose && { photo_pose: { kind: pose, angle: record.angle } }),
  }));
  const props = record.furniture.filter((item) => item.snow != null);
  const furniture = record.furniture.filter((item) => item.snow == null);
  const snapshot = (now) => ({
    id: room.id, season: record.season, event_time: now, traces: [], environment: {},
    lamp: { id: "replay_lamp", room_id: room.id, hidden: true, state: "off" },
    events: { active: record.events ?? [], traces: [] },
    apartment: {
      theme: "korean-apartment", spaces: [room], doors: [], bindings: {}, labels: {}, works: [],
      openings: record.openings.map((opening) => ({ ...opening, room_id: room.id })),
      furniture: furniture.map((item) => ({ ...item, room_id: room.id })),
      event_props: props.map((item) => ({ ...item, room_id: room.id })),
      rotations: Object.fromEntries(record.furniture.map((item) => [item.id, item.rotation])),
      furniture_sizes: sizes, residents,
      lights: room.lit ? [{ id: "photo_light", room_id: room.id, state: "on", x: 50, y: 50 }] : [],
    },
  });
  return {
    actors, room, at: record.at, angle: record.angle, photo: true,
    light: new Date(record.at * 1000), steps: [{ snapshot, skip: 0 }],
  };
}

/**
 * The play of one card, or { problem } when it cannot be shown faithfully.
 *
 * `record` is what `homelife/memory_scene` answered: a scene (with steps), the latest moment of
 * a card (without), or null for a card filled from old records. `card` is the card of the book,
 * `residents` those living here now (for the looks of an old card only).
 */
export function buildReplay(cardId, record, card, { residents = [], sizes = {} } = {}) {
  if (!replayable(cardId)) return { problem: "card" };
  if (record && record.version !== SCENE_VERSION) return { problem: "version" };
  const scripted = SHARED_STAGES[cardId] ?? CARD_STAGES[cardId];
  const at = record?.at ?? card?.last;
  if (!Number.isFinite(at)) return { problem: "version" };
  const played = Array.isArray(record?.steps);
  if (played && !scripted.shared) return { problem: "card" };

  let actors = record?.actors?.length ? record.actors.slice(0, 2)
    : (card?.who ?? []).slice(0, 2).map((who) => looks(who, residents));
  if (!actors.length) return { problem: "who" };
  // What two do together is only ever people's. One whose looks have since become another
  // creature's is drawn as a person again, and so is one who has moved out.
  if (!record && scripted.shared) {
    actors = actors.map((actor) => (actor.kind.startsWith("person_") ? actor : { ...actor, ...DEFAULT_LOOK }));
  }

  if (scripted.sight === "parcel") {
    actors = [...actors].sort((a, b) => b.kind.startsWith("person_") - a.kind.startsWith("person_"));
  }

  const kept = record?.room;
  // A window needs walls: a moment out in the yard is staged indoors.
  const indoors = kept && !(kept.yard && scripted.window) && !(scripted.room === "yard" && !kept.yard);
  const room = {
    id: "replay_room", name: indoors ? kept.name : "",
    kind: indoors ? (kept.yard ? "yard" : kept.kind ?? scripted.room) : scripted.room,
    x: 0, y: 0,
    width: indoors && kept.width > 0 ? kept.width : ROOM_SIZE.width,
    height: indoors && kept.height > 0 ? kept.height : ROOM_SIZE.height,
    wallpaper: indoors ? kept.wallpaper : "default", floor: indoors ? kept.floor : "default", lit: true,
  };
  const pieces = indoors ? (record.furniture ?? []).map((item) => ({ ...item })) : [];
  // A piece the record did not hold means the room shown is not quite the room of then.
  let added = false;
  const own = (kind) => {
    let found = pieces.find((item) => item.kind === kind);
    if (!found) {
      added = true;
      found = piece(`replay_${kind === "desk" ? "desk" : kind}`, kind, pieces.length ? freeSpot(pieces) : PIECE_SPOT);
      pieces.push(found);
    }
    return found;
  };

  let frames, box = null;
  if (played) {
    if (!record.steps.every((step) => step.cast?.length && step.cast.every((part) =>
      KNOWN_STEPS.has(part.step) && pieces.some((item) => item.id === part.furniture_id)
      && actors.some((actor) => actor.id === part.actor)))) return { problem: "steps" };
    frames = compressSteps(record.steps.map((step) => step.cast.map((part) => ({
      id: part.actor, activity: part.activity, shared_step: part.step, furniture_id: part.furniture_id,
      seat_index: part.seat_index, x: part.x, y: part.y, ...(part.present && { present: part.present }),
    }))));
  } else if (scripted.shared) {
    const main = own(scripted.piece);
    // Without a second one, what one does alone; the server never plans the others with one.
    const alone = actors.length < 2;
    if (alone && !scripted.alone) return { problem: "who" };
    const steps = alone ? scripted.alone.map((step) => [step]) : scripted.steps;
    frames = compressSteps(steps.map((step) => step.map((name, seat) => {
      const target = name === "kimjang_store" && scripted.store ? own(scripted.store) : main;
      return {
        id: actors[seat].id, activity: "play", shared_step: name, furniture_id: target.id,
        seat_index: target === main ? seat : null, x: target.x, y: target.y,
        ...(cardId === "gifts" && { present: ["bear", "scarf"][seat] }),
      };
    })));
  } else {
    for (const kind of scripted.pieces ?? []) own(kind);
    // Among the furniture of a real room the two stand where there is the most room.
    const clear = indoors && record.furniture?.length ? freeSpot(pieces) : null;
    const open = clear ? [{ x: clear.x - 10, y: clear.y }, { x: clear.x + 10, y: clear.y }] : OPEN_SPOTS;
    if (scripted.sight === "parcel") box = parcelBox(room, clear ?? { x: 50, y: 55 });
    const around = ([x, y]) => ({ x: (box[0] + x) / room.width * 100, y: (box[1] + y) / room.height * 100 });
    const staged = scripted.steps.map((step) => step.slice(0, actors.length).map((move, seat) => {
      const target = move.at && !["window", "stray", "parcel"].includes(move.at) ? own(move.at) : null;
      const spot = move.at === "window" ? WINDOW_SPOTS[seat] : move.at === "parcel" ? around(PARCEL_SPOTS[seat]) : target ?? open[seat];
      const other = actors.length > 1 ? actors[1 - seat].id : null;
      return {
        id: actors[seat].id, activity: move.activity, furniture_id: target?.id ?? null, x: spot.x, y: spot.y,
        seat_index: move.seat ?? (move.ball ? seat : null), opening_id: move.at === "window" ? WINDOW_ID : null,
        ...(move.peer && other && { social_peer_id: other }),
        ...(move.dance && other && { dance_peer_id: other }),
        // The dish, not the table it is eaten at: it decides the bowl, the spoon and the side plate.
        ...(move.meal && { meal_kind: move.kimchi ? "kimchi_fridge" : "rice_cooker", ...(move.kimchi && { kimchi: true }) }),
        ...(move.ball && { ball_step: seat ? "throw" : "chase" }),
        ...(move.sight && { event_id: "replay_sight", event_role: move.sight }),
        ...(move.at === "stray" && { stray_at: [STRAY_SPOT.x, STRAY_SPOT.y] }),
        ...(move.focus && { focus: move.focus }),
        ...(move.activity === "create" && { project: { goal: { kind: "watercolor", stage: "draft" } } }),
      };
    }));
    // Alone with a parcel both steps read the same, but the box is opened in one and is open in the other.
    frames = box ? staged : compressSteps(staged);
  }

  const when = new Date(at * 1000);
  const season = record?.season ?? scripted.season ?? seasonOf(when);
  // A card without a kept scene is lit as at the usual hour of such a moment, on its day.
  const light = new Date(at * 1000);
  if (!played) light.setHours(scripted.hour ?? HOURS_DEFAULT, 0, 0, 0);
  const openings = scripted.window || (!played && cardId === "rainbow")
    ? [{ id: WINDOW_ID, kind: "window", room_id: room.id, side: "north", offset: Math.floor(room.width / 2) }] : [];
  const rotations = Object.fromEntries(pieces.map((item) => [item.id, item.rotation ?? 0]));
  const trimmedFrom = cardId === "tree_trim" ? frames.findIndex((frame) => frame.some((p) => p.shared_step === "tree_light")) : -1;
  const main = pieces.find((item) => item.kind === scripted.piece);
  const extra = record?.extra ?? {};

  const snapshot = (index, now) => {
    const cast = frames[index];
    const members = cast.map((part) => {
      const actor = actors.find((item) => item.id === part.id);
      const used = pieces.find((item) => item.id === part.furniture_id);
      const peer = cast.find((other) => other.id !== part.id);
      const { focus: _, ...seen } = part;
      return {
        ...seen, kind: actor.kind, color: actor.color, name: actor.name, current_room_id: room.id,
        furniture_kind: used?.kind ?? null,
        ...(part.shared_step && { shared_id: main?.id ?? part.furniture_id, shared_peer_id: peer?.id ?? null }),
        ...(cardId === "dol" && { dol_pick: extra.dol_pick ?? "thread" }),
        ...(cardId === "frame" && { memory_recall: extra.recall ?? "first_snow" }),
      };
    });
    return {
      id: room.id, season, event_time: now, traces: [], environment: {},
      lamp: { id: "replay_lamp", room_id: room.id, hidden: true, state: "off" },
      events: sightEvents(!played && scripted.sight, room, actors, now, index, box),
      apartment: {
        theme: "korean-apartment", spaces: [room], doors: [], openings, lights: [{ id: "replay_light", room_id: room.id, state: "on", x: 10, y: 14 }], bindings: {}, labels: {}, works: [],
        rotations, furniture_sizes: sizes, residents: members,
        furniture: pieces.map((item) => ({
          ...item, room_id: room.id,
          ...(item.kind === "christmas_tree" && { trimmed: trimmedFrom >= 0 && index > trimmedFrom }),
          ...(item.kind === "snowman" && { snow: snowAt(frames, index, actors.length < 2, extra.snow) }),
        })),
      },
    };
  };

  const seconds = stepLength(frames.length);
  return {
    cardId, actors, room, seconds, at,
    // Whether the arrangement is made up: only a kept scene shows the room as it was.
    approximate: !played,
    keptRoom: Boolean(indoors) && !added,
    weather: !played ? scripted.weather : undefined,
    light,
    steps: frames.map((cast, index) => ({
      names: cast.map((part) => part.shared_step ?? part.activity),
      // What the picture is about: the two of them, unless something outside is.
      focus: cast[0].focus ?? null,
      // A few seconds of a meal: long enough for one bite, so it had better be the kimchi.
      kimchi: cast.some((part) => part.kimchi),
      skip: STEP_SKIP[cast[0].shared_step] ?? STEP_SKIP[cast[1]?.shared_step] ?? 1,
      snapshot: (now) => snapshot(index, now),
    })),
  };
}
