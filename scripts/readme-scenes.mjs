// The scenes shown in the README. Each one is a state the backend can really publish:
// check the season, hours and furniture rules in docs/ before adding or changing one.
const piece = (id, kind, room_id, x, y, extra) => ({ id, kind, room_id, x, y, ...extra });
const pane = (id, room_id, side, offset) => ({ id, room_id, side, offset, kind: "window" });
const ceiling = (id, room_id, x, y) => ({ id, room_id, x, y, entity_id: null, on: true, state: "on", name: null, brightness: null, rgb_color: null });
const at = (item, extra) => ({ current_room_id: item.room_id, x: item.x, y: item.y, furniture_id: item.id, furniture_kind: item.kind, ...extra });
const room = (id, kind, x, y, width, height, lit = true) => ({ id, kind, x, y, width, height, name: "", lit });
// Two friends share one piece, each doing their own step of the same moment.
const pair = (item, steps, looks, extra) => steps.map((shared_step, seat_index) => ({
  id: `friend${seat_index}`, ...looks[seat_index],
  ...at(item, { activity: "play", seat_index, shared_step, shared_id: item.id, shared_peer_id: `friend${1 - seat_index}`, ...extra }),
}));

const ANN = { name: "Ann", kind: "person_cozy", color: "#d98b6a" };
const BEN = { name: "Ben", kind: "person_glasses", color: "#6c92b8" };
const DAE = { name: "Dae", kind: "person_casual", color: "#7fae8c" };
const CLIP = { size: [400, 300], scale: 1.5 };
const SEASON = { size: [640, 420], scale: 1.5 };
const day = (date) => ({ elevation: 38, azimuth: 210, date });

const sofa = piece("sofa", "sofa", "living", 38, 24);
const armchair = piece("armchair", "armchair", "living", 80, 52);
const counter = piece("counter", "kitchen_counter", "kitchen", 38, 13);
const home = {
  spaces: [room("living", "living", 0, 0, 4, 3), room("kitchen", "kitchen", 4, 0, 2, 3)],
  doors: [{ rooms: ["living", "kitchen"], x: 4, y: 2.3, axis: "vertical" }],
  lights: [ceiling("l1", "living", 60, 8), ceiling("l2", "kitchen", 62, 6)],
  openings: [pane("w1", "living", "north", 0), pane("w2", "living", "north", 2), pane("w3", "living", "west", 1), pane("w4", "kitchen", "north", 1)],
  furniture: [sofa, armchair, counter, piece("rug", "rug", "living", 42, 58), piece("tea", "table", "living", 40, 56), piece("plant", "plant", "living", 9, 14),
    piece("books", "bookcase", "living", 80, 11), piece("fridge", "fridge", "kitchen", 82, 14), piece("dining", "dining_table", "kitchen", 56, 68)],
};

const single = (kind, furniture, extra) => ({
  spaces: [room("room", kind, 0, 0, 3, 3)], doors: [], lights: [ceiling("l1", "room", 92, 8)],
  openings: [pane("w1", "room", "north", 1), pane("w2", "room", "west", 1)], furniture, ...extra,
});

const range = piece("range", "kitchen_counter", "room", 13, 45);
const guitar = piece("guitar", "guitar", "room", 45, 62);
const wand = piece("wand", "cat_wand", "room", 45, 55);
const washer = piece("washer", "washer", "room", 14, 45);
const chair = piece("chair", "chair", "room", 30, 48);
const bed = piece("bed", "bed", "room", 81, 42);

const yard = (...furniture) => ({
  spaces: [room("living", "living", 0, 0, 4, 3), room("yard", "yard", 0, 3, 4, 3, false)],
  doors: [{ rooms: ["living", "yard"], x: 3, y: 3, axis: "horizontal" }],
  lights: [], openings: [pane("w1", "living", "north", 1)],
  furniture: [...furniture, piece("rug", "rug", "living", 35, 60), piece("sofa", "sofa", "living", 35, 30), piece("plant", "plant", "living", 88, 70)],
});
const azalea = piece("azalea", "azalea_pot", "yard", 45, 50);
const bench = piece("bench", "pyeongsang", "yard", 42, 52);
const yut = piece("yut", "yut_mat", "room", 50, 58);
const kimjang = piece("kimjang", "kimjang_mat", "room", 50, 60);
const tree = piece("tree", "christmas_tree", "room", 45, 42, { trimmed: true });

// The dashboard card seen from above: four rooms, one of them dark, each with its own climate.
const flat = {
  spaces: [room("living", "living", 0, 0, 4, 3), room("kitchen", "kitchen", 4, 0, 3, 3),
    room("bedroom", "bedroom", 0, 3, 4, 3, false), room("bathroom", "bathroom", 4, 3, 3, 3)],
  doors: [{ rooms: ["living", "kitchen"], x: 4, y: 2.3, axis: "vertical" }, { rooms: ["living", "bedroom"], x: 3, y: 3, axis: "horizontal" },
    { rooms: ["kitchen", "bathroom"], x: 5, y: 3, axis: "horizontal" }],
  lights: [ceiling("l1", "living", 60, 8), ceiling("l2", "kitchen", 92, 8),
    { ...ceiling("l3", "bedroom", 92, 92), on: false, state: "off" }, ceiling("l4", "bathroom", 92, 8)],
  openings: [pane("w1", "living", "north", 0), pane("w2", "living", "north", 2), pane("w3", "kitchen", "north", 1),
    pane("w4", "bedroom", "west", 1), pane("w5", "living", "west", 1)],
  furniture: [sofa, armchair, counter, piece("rug", "rug", "living", 42, 58), piece("tea", "table", "living", 40, 56), piece("plant", "plant", "living", 9, 14),
    piece("fridge", "fridge", "kitchen", 82, 14), piece("dining", "dining_table", "kitchen", 56, 68),
    piece("bed", "bed", "bedroom", 72, 40), piece("desk", "desk", "bedroom", 22, 14), piece("books", "bookcase", "bedroom", 50, 11),
    piece("washer", "washer", "bathroom", 20, 16), piece("basin", "washbasin", "bathroom", 70, 16)],
};
const CARD_NAMES = { ko: ["지우", "모리", "나비", "도윤"], en: ["Ann", "Mori", "Nabi", "Dae"] };
const dashboard = (language, [ann, mori, nabi, dae] = CARD_NAMES[language]) => ({
  size: [720, 760], scale: 1.5, season: "autumn", world: flat,
  sky: { elevation: -8, azimuth: 265, date: "2026-10-10T10:00:00Z" },
  card: {
    language, height: 470, config: { type: "custom:homelife-card", view: "top", climate: "auto" },
    sensors: { living: { temperature: 23.4, humidity: 45 }, kitchen: { temperature: 28.1, humidity: 52 },
      bedroom: { temperature: 18.6, humidity: 41 }, bathroom: { temperature: 24.2, humidity: 74 } },
  },
  residents: [
    { id: "ann", ...ANN, name: ann, ...at(sofa, { activity: "sit", seat_index: 0 }) },
    { id: "mori", name: mori, kind: "mori", color: "#98bd5e", ...at(armchair, { activity: "read" }) },
    { id: "nabi", name: nabi, kind: "cat", color: "#ffbb77", current_room_id: "living", activity: "play", x: 62, y: 84 },
    { id: "dae", ...DAE, name: dae, ...at(counter, { activity: "cook", y: 33 }) },
  ],
});

export const scenes = {
  "card-ko": dashboard("ko"),
  "card-en": dashboard("en"),
  hero: {
    size: [1280, 720], scale: 1.5, season: "autumn", world: home,
    sky: { elevation: 1, azimuth: 250, date: "2026-10-10T09:00:00Z" },
    camera: { look: [0, 0.3, -0.1], theta: 0.16, phi: 0.84, radius: 6.8 },
    residents: [
      { id: "ann", ...ANN, ...at(sofa, { activity: "sit", seat_index: 0 }) },
      { id: "ben", ...BEN, ...at(sofa, { activity: "sit", seat_index: 1 }) },
      { id: "mori", name: "Mori", kind: "mori", color: "#98bd5e", ...at(armchair, { activity: "read" }) },
      { id: "nabi", name: "Nabi", kind: "cat", color: "#ffbb77", current_room_id: "living", activity: "play", x: 62, y: 84 },
      { id: "dae", ...DAE, ...at(counter, { activity: "cook", y: 33 }) },
    ],
  },

  // A reader whose linked light goes off: too tired to go on, the book stays where it was read.
  "lights-out": {
    size: [720, 440], scale: 1.25, season: "autumn",
    world: single("bedroom", [chair, bed, piece("books", "bookcase", "room", 20, 11), piece("rug", "rug", "room", 42, 66)]),
    sky: { elevation: -14, azimuth: 270, date: "2026-10-26T10:15:00Z" },
    camera: { look: [0.05, 0.3, -0.15], theta: 0.15, phi: 0.88, radius: 4.1 },
    residents: [{ id: "mori", name: "Mori", kind: "mori", color: "#98bd5e", ...at(chair, { activity: "read" }) }],
    clip: { seconds: 7, fps: 12, changes: [{ at: 1.5, lights: { on: false, state: "off" }, spaces: { room: { lit: false } },
      residents: { mori: { ...at(bed), activity: "sleep" } },
      state: { traces: [{ resident_id: "mori", prop: "book", location: "desk", furniture_id: "chair", reason: "tired", at: 1 }] } }] },
  },

  cooking: {
    ...CLIP, season: "autumn", sky: day("2026-10-10T03:00:00Z"),
    world: single("kitchen", [range, piece("dining", "dining_table", "room", 68, 62), piece("fridge", "fridge", "room", 50, 12)], { rotations: { range: 270 } }),
    // From beside the worktop, low enough to see under the hood: pan, food, cook and step stool.
    camera: { look: [-0.7, 0.45, -0.15], theta: -0.15, phi: 1.3, radius: 2.5 },
    residents: [{ id: "dae", ...DAE, ...at(range, { activity: "cook", x: 34 }) }],
    // One whole round (stir, toss, taste), so the loop has no jump.
    clip: { seconds: 6, fps: 10 },
  },
  music: {
    ...CLIP, season: "autumn", sky: day("2026-10-10T03:00:00Z"),
    world: single("living", [guitar, piece("rug", "rug", "room", 45, 55), piece("books", "bookcase", "room", 20, 11), piece("plant", "plant", "room", 85, 14)], { rotations: { guitar: 180 } }),
    camera: { look: [-0.1, 0.42, 0.05], theta: -0.5, phi: 1.05, radius: 2.7 },
    residents: [{ id: "ben", ...BEN, ...at(guitar, { activity: "play", household_step: "guitar" }) }],
    clip: { seconds: 3.6, fps: 12 },
  },
  cat: {
    ...CLIP, season: "autumn", sky: day("2026-10-10T03:00:00Z"),
    world: single("living", [wand, piece("rug", "rug", "room", 45, 55), piece("sofa", "sofa", "room", 50, 14)], { rotations: { wand: 90 } }),
    camera: { look: [-0.1, 0.35, 0.1], theta: -0.2, phi: 0.98, radius: 2.7 },
    residents: [
      { id: "ann", ...ANN, ...at(wand, { activity: "play", pet_step: "wave", pet_partner_id: "nabi" }) },
      { id: "nabi", name: "Nabi", kind: "cat", color: "#ffbb77", ...at(wand, { activity: "play", pet_step: "pounce", pet_partner_id: "ann" }) },
    ],
    // Out of the ten seconds of play: the pounce, the jerk up, both paws and the circle overhead.
    // The feather is on the floor at both ends, so the loop has no visible jump.
    clip: { from: 2.6, seconds: 6.6, fps: 10, quality: 55 },
  },
  // The linked washer has just finished.
  laundry: {
    ...CLIP, season: "autumn", sky: day("2026-10-10T03:00:00Z"),
    world: single("bathroom", [washer, piece("rack", "drying_rack", "room", 55, 12)], { rotations: { washer: 270 },
      bindings: { "furniture:washer": { entity_id: "sensor.washer", domain: "sensor", name: "Washer", state: "end", appliance_phase: "done" } } }),
    camera: { look: [-0.7, 0.35, -0.1], theta: 0.45, phi: 0.98, radius: 2.7 },
    residents: [{ id: "dae", ...DAE, ...at(washer, { activity: "unload_laundry", x: 38 }) }],
    // The whole round, from shut door to shut door.
    clip: { from: 0, seconds: 6, fps: 12 },
  },

  spring: {
    ...SEASON, season: "spring", sky: day("2026-04-12T04:00:00Z"), world: { ...yard(azalea, piece("jar", "jangdokdae", "yard", 82, 25, { lid_open: true })), rotations: { azalea: 180 } },
    camera: { look: [-0.15, 0.35, 1.4], theta: 0.85, phi: 1.08, radius: 2.7 },
    residents: pair(azalea, ["azalea_water", "azalea_admire"], [ANN, BEN], { in_yard: true }),
  },
  summer: {
    ...SEASON, season: "summer", sky: day("2026-07-25T05:00:00Z"), world: yard(bench, piece("jar", "jangdokdae", "yard", 84, 24, { lid_open: true })),
    camera: { look: [-0.2, 0.4, 1.45], theta: 0.05, phi: 1.08, radius: 3 },
    residents: pair(bench, ["pyeongsang_eat", "pyeongsang_eat"], [ANN, DAE], { in_yard: true }),
  },
  autumn: {
    ...SEASON, season: "autumn", sky: day("2026-09-25T04:00:00Z"), world: single("living", [yut, piece("sofa", "sofa", "room", 50, 12), piece("plant", "plant", "room", 12, 12)]),
    camera: { look: [0, 0.4, 0.1], theta: 0.05, phi: 1.08, radius: 3 },
    residents: pair(yut, ["yut_throw", "yut_watch"], [ANN, BEN]),
  },
  "winter-kimjang": {
    ...SEASON, season: "winter", sky: day("2026-12-05T03:00:00Z"), world: single("kitchen", [kimjang, piece("fridge", "kimchi_fridge", "room", 82, 13), piece("counter", "kitchen_counter", "room", 35, 12)]),
    camera: { look: [0, 0.4, 0.1], theta: 0.05, phi: 1.08, radius: 3 },
    residents: pair(kimjang, ["kimjang_season", "kimjang_season"], [ANN, DAE]),
  },
  "winter-christmas": {
    ...SEASON, season: "winter", sky: { elevation: -10, azimuth: 250, date: "2026-12-25T09:20:00Z", weather: "snow" },
    world: single("living", [tree, piece("sofa", "sofa", "room", 24, 12), piece("rug", "rug", "room", 48, 60)], { rotations: { tree: 90 }, lights: [ceiling("l1", "room", 30, 92)] }),
    camera: { look: [-0.25, 0.5, -0.1], theta: 0.5, phi: 1.02, radius: 3.1 },
    residents: pair(tree, ["tree_light", "tree_admire"], [ANN, BEN]),
  },
};
