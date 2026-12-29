import { idleStep, residentVisual } from "./resident-diff.js";
function activeDiscomfort(member, axis) {
  return member.discomfort?.[axis]?.active === true;
}

// Reactions to a robot vacuum object: a cat or fox keeping away while it cleans, a dog following
// it, and a person helping when it reports an error. Each is its own thought (act_/emotion_/thought_).
export const VACUUM_ACTIVITIES = ["flee_vacuum", "chase_vacuum", "vacuum_help"];

// The game table and the tea table share the last step; only what is put away differs.
const sharedKey = ({ shared_step: step, furniture_kind: kind }) => `shared_${step === "clear" && kind === "board_game" ? "pack" : step}`;

// The label for what a resident is doing: the way they cope, else the activity.
export function residentActivityKey(member, renderer = null) {
  if (member?.in_yard && member.yard_step) return `act_${member.yard_step}`;
  if (member?.activity === "toilet") {
    const actor = renderer?.residentGroups?.get(member.id);
    if (actor?.activity === "toilet_wait") return "act_toilet_wait";
    if (member.toilet_step === "hands") return "act_wash_hands";
    if (member.toilet_step === "flush") return "act_toilet_flush";
  }
  if (member?.activity === "read" && member.borrowed_book) return "act_read_borrowed";
  if (member?.activity === "sweep" && member.in_yard) return "act_sweep_yard";
  // Shoes going on at the door is still getting ready to leave.
  if (["outing_prepare", "outing_away", "outing_return", "family_leave", "family_away", "family_return"].includes(member?.activity)) return `act_${member.activity}`;
  if (member?.activity === "drink" && member.furniture_kind === "water_purifier"
      && renderer?.residentGroups?.get(member.id)?.filling === false) return "act_drink";
  if (member?.coping?.kind) return `coping_${member.coping.kind}`;
  if (VACUUM_ACTIVITIES.includes(member?.activity)) return `act_${member.activity}`;
  if (member?.game_screen) return "act_game_watch";
  if (member?.activity === "computer" && member.computer_mode) return `act_computer_${member.computer_mode}`;
  if (member?.activity === "nap" && member.furniture_kind === "armchair") return "act_doze";
  if (member?.activity === "coffee" && member.coffee_stage) return `act_coffee_${member.coffee_stage}`;
  if (member?.activity === "mirror" && member.mirror_step) return `act_mirror_${member.mirror_step}`;
  if (member?.activity === "wash" && member.wash_step) return `act_wash_${member.wash_step}`;
  if (member?.activity === "fresh_air" && member.furniture_kind === "air_purifier") return "act_clean_air";
  if (member?.pet_step) return `act_pet_${member.pet_step}`;
  if (member?.pet_care_step) return `act_pet_care_${member.pet_care_step}`;
  if (member?.furniture_kind === "dog_cushion") return "act_dog_cushion";
  // At the counter's hob it is cooking; elsewhere one is only looking about the kitchen.
  if (member?.activity === "cook" && !member.meal_kind && member.furniture_kind === "kitchen_counter") return "act_cook_hob";
  if (member?.meal_kind && member.kimchi) return "act_meal_kimchi";
  if (member?.meal_kind) return member.activity === "snack" ? "act_meal_eat" : `act_meal_${member.meal_kind}`;
  if (member?.shared_step) return `act_${sharedKey(member)}`;
  // Practising or playing a finished song says more than "playing the piano".
  if (member?.music && member.household_step) return `act_music_${member.music.step}`;
  if (member?.listening_to) return "act_music_listening";
  if (member?.household_step) return `act_household_${member.household_step}`;
  if (member?.exercise_step) return `act_exercise_${member.exercise_step}`;
  if (member?.pet_bed_step) return `act_pet_bed_${member.pet_bed_step}`;
  if (["scratching_post", "cardboard_box"].includes(member?.furniture_kind) && member.cat_prop_step) return `act_cat_prop_${member.cat_prop_step}`;
  if (member?.cat_tree_step) return `act_cat_tree_${member.cat_tree_step}`;
  if (member?.ball_step) return `act_ball_${member.ball_step}`;
  // Play happens at many places; the rug is only named when that is where it is.
  if (member?.activity === "play" && ["rug", "runner_rug"].includes(member.furniture_kind) && !member.off_rug) return "place_play_rug";
  if (idleStep(member)) return `act_${member.idle_step}`;
  return `act_${member?.activity}`;
}

// Residents whose body is still in another room than their plan, which changes at once.
export function travellingResidents(renderer, world) {
  return new Set((world?.residents ?? []).filter((member) => {
    const room = renderer?.residentGroups?.get(member.id)?.currentRoomId;
    return room != null && room !== member.current_room_id
      && world.spaces?.some(({ id }) => id === member.current_room_id);
  }).map(({ id }) => id));
}

// Walking is what these are about, so their own words hold on the way too.
const JOURNEYS = new Set([...VACUUM_ACTIVITIES, "welcome_home", "pet_welcome", "answer_door",
  "outing_prepare", "outing_away", "outing_return", "family_leave", "family_away", "family_return"]);
// A step or two, in plan units, is as good as there.
const NEARLY = 0.3;

// Residents whose body has not got to where their plan already has them: still walking there, or
// left where the screen last put them (held while one looks at them, or with no way there).
export function headingResidents(renderer, world) {
  return new Set((world?.residents ?? []).filter((member) => {
    const info = renderer?.residentGroups?.get(member.id);
    if (!info || member.away || JOURNEYS.has(member.activity)) return false;
    // Waiting at a taken bathroom or sipping beside a blocked dispenser has words of its own.
    if (info.activity === "toilet_wait" || (member.activity === "drink" && info.filling === false)) return false;
    // Without a location the screen stood them on free floor instead of the planned place.
    const shown = renderer.residentVisuals?.get(member.id);
    if (shown && shown.location !== residentVisual(member).location) return true;
    const { walk, group } = info;
    if (!walk?.goal || walk.cleaning || !group || !renderer.worldOrigin) return false;
    const { cx, cz } = renderer.worldOrigin;
    return Math.hypot(walk.goal.x - group.position.x - cx, walk.goal.y - group.position.z - cz) > NEARLY;
  }).map(({ id }) => id));
}

// Who is not there yet; a view draws its labels again when this changes.
export function underwayKey(renderer, world) {
  return `${[...travellingResidents(renderer, world)].join()}|${[...headingResidents(renderer, world)].join()}`;
}

// What the screen says a resident is doing: where they are going until the body is there.
export function residentActivityText(copy, member, { renderer = null, world = null, roomName } = {}) {
  if (travellingResidents(renderer, world).has(member.id)) {
    return copy.residentTravelling.replace("{room}", roomName(world.spaces.find(({ id }) => id === member.current_room_id)));
  }
  if (headingResidents(renderer, world).has(member.id)) {
    const place = !member.off_rug && member.furniture_kind && copy[`furniture_${member.furniture_kind}`];
    return place ? copy.residentHeading.replace("{place}", place) : copy.residentMoving;
  }
  return copy[residentActivityKey(member, renderer)] ?? copy[`act_${member.activity}`];
}

// The stories a resident can tell about today (the backend sends only {kind, key, params}).
export const STORY_KEYS = [
  "memory_first_snow", "memory_rain_window", "memory_tropical_night", "memory_first_music",
  "memory_first_request", "memory_first_interaction", "milestone_habit", "milestone_friend",
  "request_verified", "request_naturally", "request_declined",
  ...["coped", "moved"].flatMap((verb) => ["cold", "hot", "dark", "humid", "dry"].map((axis) => `${verb}_${axis}`)),
];

// The sentence of a story: the wording for its key, with {what} filled from its params.
// A story that needs {what} but has nothing to put there is not told (null): the caller
// falls back to the greeting instead of a sentence with a hole in it.
export function storyText(copy, story, field = "thought") {
  if (!story || !STORY_KEYS.includes(story.key)) return null;
  const text = copy?.[`${field}_story_${story.key}`];
  if (typeof text !== "string") return null;
  if (!text.includes("{what}")) return text;
  const params = story.params ?? {};
  const what = params.request_kind ? copy[`request_kind_${params.request_kind}`]
    : params.activity ? (copy[`habit_${params.activity}`] ?? copy[`act_${params.activity}`])
    : params.peer;
  if (typeof what !== "string" || !what.trim()) return null;
  return text.replace("{what}", () => what);
}

// Whether the backend sent a story this build can tell (key known, {what} given).
export function storyUsable(story) {
  if (!story || !STORY_KEYS.includes(story.key)) return false;
  if (!/^(milestone_|request_)/.test(story.key)) return true;
  const params = story.params ?? {};
  return [params.request_kind, params.activity, params.peer].some((v) => typeof v === "string" && v.trim() !== "");
}

// Derive a small, non-persistent impression from the current simulation snapshot.
// Reactions to a bound appliance (a cycle running or finished, a fridge door open) and the chores
// of a dryer and a dishwasher. Each is its own thought; the label is act_<activity>.
export const APPLIANCE_ACTIVITIES = ["watch_machine", "unload_laundry", "fold_laundry", "unload_dishes", "load_dishwasher", "peek_fridge"];

// Reactions to a notice object (a doorbell, mailbox, calendar, alarm clock, umbrella stand, battery
// box or smart panel). Each is its own thought; the label is act_<activity>. Answering the door,
// a pet's alert and waking to the alarm are events of the moment and come before needs and mood.
export const NOTICE_ACTIVITIES = ["answer_door", "pet_alert", "check_mail", "look_calendar", "wake_alarm", "take_umbrella", "check_batteries", "check_panel"];
const NOTICE_EVENTS = ["answer_door", "pet_alert", "wake_alarm"];

// Dialogue uses complete sentences so an unavailable name never leaves a blank.
export function conversationText(line, copy, now) {
  if (!line?.id || !line.speaker || !line.listener || line.speaker === line.listener ||
      !(line.started <= now && now < line.ends) || !/^talk_(bird|shared_bird|shared|picture|text)(_reply)?$/.test(line.key)) return null;
  const text = copy?.[line.key]?.trim();
  // Two 138px lines at 13px, allowing for wide glyphs and word wrapping.
  const cells = text?.replace(/[^\x00-\x7F]/g, "xx").length;
  return text && cells <= 36 && !/[{}\r\n]/.test(text) ? text : null;
}

// Only confirmed witnesses can describe a scene. A role or proximity is insufficient.
export function witnessedEvent(member, room) {
  if (!member || member.player?.reaction || ["sleep", "nap"].includes(member.activity)) return null;
  const { events, event_time: now } = room;
  let current = null;
  for (const scene of events?.active ?? []) {
    const at = scene.witnesses?.[member.id];
    if (Number.isFinite(at) && scene.started <= at && at <= now && now < scene.ends &&
        (!current || at > current.at)) current = { id: scene.id, kind: scene.kind, room: scene.room, at, live: true };
  }
  if (current) return current;
  const recent = events?.recent?.[member.id];
  if (recent?.at <= now && !events.active?.some(scene => scene.id === recent.id)) return recent;
  if (events?.recent) return null;
  // Older snapshots may only carry the feather.
  let last = null;
  for (const trace of events?.traces ?? []) {
    const at = trace.witnesses?.[member.id];
    if (trace.kind === "feather" && Number.isFinite(at) && trace.started <= at && at <= now &&
        now < trace.expires && (!last || at > last.at)) last = { kind: "bird", at };
  }
  return last;
}

// The memories a photo is of (comforts.py, PICTURED).
const RECALLED = /^(first_(snow|music|request|interaction)|rain_window|tropical_night|gift|ambition_(exhibition|author|garden|chef))$/;

export function residentThought(member) {
  const reaction = member?.player?.reaction;
  if (reaction === "sleepy" || reaction === "reading") return reaction;
  if (["greet", "play", "pet_cat", "pet_dog", "pet_fox", "pet_play"].includes(reaction)) return `interaction_${reaction}`;
  if (!member) return null;
  if (member.in_yard && member.yard_step) return member.yard_step;
  // The backend decides how a resident feels and copes; nothing is derived from temperature here.
  if (member.coping?.kind) return `coping_${member.coping.kind}`;
  // On the bench they have cooled off as well as they could; the breeze is what they think of. So it is
  // at the fire, on the warm floor, in the hammock, at the azaleas and in the tent. With a photo in the
  // hands it is the day in the picture.
  if (member.shared_step === "frame_hold" && RECALLED.test(member.memory_recall)) return `recall_${member.memory_recall}`;
  if (/^(pyeongsang|ondol|fire|azalea|hammock|camp|frame)_/.test(member.shared_step ?? "")) return sharedKey(member);
  if (member.comfort === "cold" || activeDiscomfort(member, "cold")) return "cold";
  if (member.comfort === "hot" || activeDiscomfort(member, "hot")) return "hot";
  if (member.comfort === "humid" || activeDiscomfort(member, "humid")) return "humid";
  if (member.comfort === "dry" || activeDiscomfort(member, "dry")) return "dry";
  if (member.activity === "stuffy" || member.comfort === "stuffy") return "stuffy";
  // Going out and coming back say what they are, whatever the mood.
  if (["outing_prepare", "outing_away", "outing_return", "family_leave", "family_away", "family_return"].includes(member.activity)) return member.activity;
  if (member.activity === "read" && member.borrowed_book) return "read_borrowed";
  // Pet supplies, a meal of the feeder included.
  if (member.pet_care_step) return `pet_care_${member.pet_care_step}`;
  // A meal at the bowl and a refill are what they are doing; hunger is being dealt with.
  if (member.activity === "eat_bowl" || member.activity === "refill_bowl") return member.activity;
  // Keeping away from the vacuum on a cat tree is still keeping away, not looking out from the top.
  if (VACUUM_ACTIVITIES.includes(member.activity)) return member.activity;
  // Circling, curling up and stretching at a pet bed are what the pet is doing right now.
  if (member.pet_step) return `pet_${member.pet_step}`;
  if (member.furniture_kind === "dog_cushion") return "dog_cushion";
  if (member.shared_step) return sharedKey(member);
  if (member.music && member.household_step) return `music_${member.music.step}`;
  if (member.listening_to) return "music_listening";
  if (member.household_step) return `household_${member.household_step}`;
  if (member.exercise_step) return `exercise_${member.exercise_step}`;
  if (member.pet_bed_step) return `pet_bed_${member.pet_bed_step}`;
  // Climbing, looking out from the top and coming down are what the cat is doing right now.
  if (["scratching_post", "cardboard_box"].includes(member.furniture_kind) && member.cat_prop_step) return `cat_prop_${member.cat_prop_step}`;
  if (member.cat_tree_step) return `cat_tree_${member.cat_tree_step}`;
  // Throwing, chasing and fetching the ball are what they are doing right now.
  if (member.ball_step) return `ball_${member.ball_step}`;
  // A robot on its charging station is charging, however low its energy still is.
  if (member.activity === "charge") return "charge";
  if (NOTICE_EVENTS.includes(member.activity)) return member.activity;
  if (member.mood && Number.isFinite(member.mood.valence) && member.mood.valence < -0.5) return "unsettled";
  const needs = member.needs;
  if (needs && Number.isFinite(needs.energy) && needs.energy < 30) return "sleepy";
  if (needs && Number.isFinite(needs.hunger) && needs.hunger < 40) return "hungry";
  if (needs && Number.isFinite(needs.fun) && needs.fun < 45) return "bored";
  if (member.activity === "sleep" || member.activity === "nap") return "sleepy";
  if (member.daily_talk && storyUsable(member.daily_story)) return `story_${member.daily_story.key}`;
  if (member.daily_talk && ["first_snow", "rain_window", "tropical_night", "first_music", "first_request", "first_interaction"].includes(member.memory_recall)) return `recall_${member.memory_recall}`;
  if (["new", "familiar"].includes(member.daily_talk)) return `daily_talk_${member.daily_talk}`;
  if (member.social_peer_id) return "social";
  if (member.activity === "sweep" && member.in_yard) return "sweep_yard";
  if (["sweep", "wash_dishes", "water_plant", "laundry", "bathe", "shower", "toilet", "groom"].includes(member.activity)) return member.activity;
  if (APPLIANCE_ACTIVITIES.includes(member.activity)) return member.activity;
  // A calendar glance on a day that lasts all day is a small special-day thought (no event text exists here).
  if (member.activity === "look_calendar" && member.calendar_step === "special") return "special_day";
  if (NOTICE_ACTIVITIES.includes(member.activity)) return member.activity;
  if (member.activity === "snack") return member.kimchi ? "meal_kimchi" : "snack";
  if (member.activity === "read") return "reading";
  if (member.activity === "cook") return "cooking";
  if (member.activity === "drink") return "drink";
  if (member.activity === "play") return "playing";
  if (member.activity === "window") return "window";
  if (member.activity === "tv") return "tv";
  if (member.game_screen) return "game_watch";
  if (member.activity === "computer") return member.computer_mode ? `computer_${member.computer_mode}` : "computer_type";
  if (member.activity === "coffee") return member.coffee_stage === "sip" ? "coffee_sip" : "coffee_brew";
  if (member.activity === "mirror") return member.mirror_step ? `mirror_${member.mirror_step}` : "mirror_brush";
  if (member.activity === "wash") return member.wash_step ? `wash_${member.wash_step}` : "wash_hands";
  if (["safety_look", "check_soil", "plant_cheer", "take_memo", "check_meter", "watch_stray", "pet_gather", "cat_inspect", "welcome_home", "pet_welcome", "device_start", "cooking_done", "await_finish", "wait_cooking", "smell_coffee", "enjoy_mist", "dance_together", "music_nod", "watch_game", "watch_cover", "pet_breeze", "pet_bask", "pet_watch_tv", "pet_groove"].includes(member.activity)) return member.activity;
  if (member.activity === "music") return "music";
  if (member.activity === "vacuum") return "vacuum";
  if (member.activity === "airflow") return "airflow";
  if (member.activity === "fresh_air") return member.furniture_kind === "air_purifier" ? "clean_air" : "fresh_air";
  if (["warm_floor", "warm_hands", "refill_water", "empty_tank"].includes(member.activity)) return member.activity;
  if (member.activity === "social") return "social";
  return idleStep(member) ?? "resting";
}

// Which wording fits a meal, so nobody reads as eating "their own name's" dish: the
// eater may have cooked it, grown its crop, both; or the cook grew it themselves.
export function mealVariant(eater, cook, grower) {
  if (cook === eater) return grower === eater ? "_ownBoth" : "_ownDish";
  if (grower === eater) return "_ownCrop";
  return grower === cook ? "_cookGrew" : "";
}

// Who cooked what is being eaten, and whose crop went into it.
export function dishText(copy, dish, eater) {
  const name = copy?.["dish_" + dish?.kind];
  if (!name) return "";
  const person = (id, who) => id === "mori" && (!who || who === "Mori") ? copy.residentName : who;
  const crop = copy["crop_" + dish.crop];
  const line = crop && dish.grower_name ? copy["projectEatingHomegrown" + mealVariant(eater, dish.cook, dish.grower)]
    : copy[dish.cook === eater ? "projectEating_ownDish" : "projectEating"];
  return line.replace("{dish}", () => name).replace("{crop}", () => crop)
    .replace("{cook}", () => person(dish.cook, dish.cook_name))
    .replace("{grower}", () => person(dish.grower, dish.grower_name));
}

export function projectText(copy, project, dish, member, lesson) {
  if (!project) return "";
  const friend = (id, name) => id === "mori" && (!name || name === "Mori") ? copy.residentName : name;
  const label = key => copy[`project_${key}`];
  const { interest, goal, unlocked, last } = project;
  const lines = [];
  if (interest) {
    const fields = [["writing", copy.projectWriting], ["art", copy.projectArt],
      ["gardening", copy.projectGardening], ["cooking", copy.projectCooking], ["music", copy.projectMusic], ["coding", copy.projectCoding]]
      .filter(([key]) => Number.isFinite(interest[key]))
      .sort(([a], [b]) => interest[b] - interest[a])
      .map(([key, name]) => `${name} ${interest[key]}`);
    if (fields.length) lines.push(`${copy.projectInterest} ${fields.join(", ")}`);
  }
  if (lesson && copy["lesson_" + lesson.role]) {
    const field = copy["project" + lesson.field[0].toUpperCase() + lesson.field.slice(1)];
    lines.push(copy["lesson_" + lesson.role].replace("{friend}", () => friend(lesson.peer, lesson.peer_name))
      .replace("{field}", () => field));
  }
  if (goal && label(goal.kind)) {
    lines.push([label(goal.topic), label(goal.kind), label(goal.stage)].filter(Boolean).join(" · "));
    if (goal.coauthor) {
      lines.push(copy.projectCoauthor.replace("{friend}", () => friend(goal.coauthor.id, goal.coauthor.name)));
    }
    const source = goal.ingredient;
    const crop = source && copy["crop_" + source.crop];
    if (crop) {
      const grower = source.grower === "mori" && source.grower_name === "Mori" ? copy.residentName : source.grower_name;
      const line = source.grower === member ? copy.projectIngredient_own : copy.projectIngredient;
      lines.push(line.replace("{grower}", () => grower).replace("{crop}", () => crop));
    }
    if (goal.reason) lines.push(`${copy.projectPaused} (${label(goal.reason) ?? copy[`act_${goal.reason}`] ?? copy.project_break})`);
  }
  const learned = Array.isArray(unlocked) && unlocked.map(label).filter(Boolean);
  if (learned?.length) lines.push(`${copy.projectLearned} ${learned.join(", ")}`);
  if (label(last)) lines.push(`${copy.projectLast} ${label(last)}`);
  const ambition = project.ambition;
  if (ambition && copy["ambition_" + ambition.kind]) {
    lines.push(`${copy.ambitionLabel} · ${copy["ambition_" + ambition.kind]} ${ambition.progress}/${ambition.target}`);
  }
  const eating = dishText(copy, dish, member);
  if (eating) lines.push(eating);
  return lines.join("\n");
}

export function localizedHabit(copy, activity) {
  return copy[`habit_${activity}`] ?? copy[`act_${activity}`] ?? copy.liveResidentUnknown;
}

// What a resident has learned in this home, as at most two short lines for the card.
// The backend decides what counts as learned; no numbers are shown.
export function adaptationLines(adaptation, copy) {
  const lines = [];
  const prefers = (adaptation?.prefers ?? []).find(({ kind }) => copy[`adapt_${kind}`]);
  if (prefers) lines.push(copy.adaptLearned.replace("{what}", copy[`adapt_${prefers.kind}`]));
  const asks = (adaptation?.asks_less ?? []).map((kind) => copy[`request_kind_${kind}`]).filter(Boolean);
  if (asks.length) lines.push(copy.adaptAsksLess.replace("{what}", asks.join(", ")));
  return lines.slice(0, 2);
}
