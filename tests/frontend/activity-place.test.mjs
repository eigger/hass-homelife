// What the screen says of a resident names the place its body is at, or where it is still going.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { choreProgress } from "../../custom_components/homelife/frontend/scene/chore-props.js";
import { onFurniture } from "../../custom_components/homelife/frontend/resident-traffic.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { headingResidents, residentActivityKey, residentActivityText, underwayKey } from "../../custom_components/homelife/frontend/resident-thought.js";
import { residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

const FRAME = 1 / 30;
// The fastest walk is 0.85 * 1.1 a second and settling onto a bed peaks at 1.5 times its mean.
const STRIDE = 1.5 * 0.94 * FRAME + 0.002;
const SIZES = { sofa: [42, 24], chair: [22, 22], armchair: [26, 24], bed: [28, 42], desk: [30, 18], computer: [30, 18], washbasin: [16, 12],
  toilet: [24, 24], bathtub: [42, 26], shower_booth: [24, 24], dishwasher: [20, 20], washer: [22, 22], dining_table: [34, 26], aquarium: [18, 10],
  treadmill: [14, 20], piano: [20, 10], bookcase: [30, 15], pyeongsang: [40, 30], hammock: [46, 28], pet_bed: [14, 14], cat_tree: [12, 12] };
const USE = { sofa: { activity: "tv", seat_index: 0 }, chair: { activity: "sit" }, armchair: { activity: "sit" }, bed: { activity: "sleep" },
  desk: { activity: "create" }, computer: { activity: "computer" }, washbasin: { activity: "wash" }, toilet: { activity: "toilet", toilet_step: "use" },
  bathtub: { activity: "bathe" }, shower_booth: { activity: "shower", shower_step: "shower" }, dishwasher: { activity: "load_dishwasher" },
  washer: { activity: "unload_laundry" }, dining_table: { activity: "snack", shared_step: "meal", shared_id: "it", seat_index: 0 },
  aquarium: { activity: "rest", household_step: "clean_tank" }, treadmill: { activity: "rest", exercise_step: "run" },
  piano: { activity: "rest", household_step: "piano" }, bookcase: { activity: "read" },
  pyeongsang: { activity: "rest", shared_step: "pyeongsang_fan", shared_id: "it", seat_index: 0 },
  hammock: { activity: "rest", shared_step: "hammock_nap", shared_id: "it", seat_index: 0 },
  pet_bed: { kind: "cat", activity: "nap", pet_bed_step: "sleep" }, cat_tree: { kind: "cat", activity: "play", cat_tree_step: "perch" } };
const spaces = [{ id: "a", x: 0, y: 0, width: 4, height: 4 }, { id: "b", x: 4, y: 0, width: 4, height: 4 }];

function scene(kind, rotation = 0) {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool(), material = () => new THREE.MeshStandardMaterial();
  Object.assign(ctx, {
    quality: "low", pool, sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials, breezeFX: [], animatedTails: [],
    kit: { matWoodLight: material(), matWoodMid: material(), matMetalDark: material(), matStainless: material(), texBlob: new THREE.Texture(), syncDynamicMaterial() {} },
    houseRoot: new THREE.Group(), residentRoot: new THREE.Group(), worldOrigin: { cx: 4, cz: 2 }, spacesById: new Map(spaces.map((space) => [space.id, space])),
    residentGroups: new Map(), residentVisuals: new Map(), furnitureGroups: new Map(), renderer: { shadowMap: {} }, theta: 0.8, phi: 0.9, radius: 9, lookTarget: new THREE.Vector3(),
  });
  const [w, d] = SIZES[kind];
  const group = ctx._buildFurnitureItem(ctx.houseRoot, kind, 2, -1, w * 0.03, d * 0.03, true, false);
  group.position.set(2, group.position.y, 0);
  group.rotation.y = -rotation * Math.PI / 180;
  ctx.furnitureGroups.set("it", { group });
  const world = { spaces, doors: [{ x: 4, y: 2, rooms: ["a", "b"] }], openings: [], rotations: { it: rotation }, furniture_sizes: SIZES,
    furniture: [{ id: "it", kind, room_id: "b", x: 50, y: 50 }] };
  const jumps = [];
  let last = new Map();
  const look = (when) => {
    const now = new Map([...ctx.residentGroups].map(([id, info]) => [id, info.group.position.clone()]));
    for (const [id, at] of now) {
      const from = last.get(id), step = from ? Math.hypot(at.x - from.x, at.z - from.z) : 0;
      if (step > STRIDE) jumps.push(`${kind} ${rotation} ${id} ${when}: ${step.toFixed(2)}`);
    }
    last = now;
  };
  return {
    ctx, jumps, world,
    plan(residents, when = "plan") { ctx.setResidents({ id: "a", apartment: { ...world, residents } }); look(when); },
    run(seconds, when = "run") {
      for (let t = 0; t < seconds; t += FRAME) {
        for (const info of ctx.residentGroups.values()) {
          if (info.walk) ctx.advanceResidentWalk(info, FRAME, true);
          else if (info.arrivalPose && ctx.settleResident(info, FRAME) === 1) info.arrivalPose = null;
        }
        look(when);
      }
    },
    // Everything is built anew, as after an edit of the home.
    rebuild(residents) {
      const before = new Map([...ctx.residentGroups].map(([id, info]) => [id, { x: info.group.position.x + 4, y: info.group.position.z + 2,
        roomId: info.currentRoomId, furnitureId: onFurniture(info), chore: choreProgress(info) }]));
      ctx.residentGroups.clear(); ctx.residentVisuals = new Map();
      ctx.setResidents({ id: "a", apartment: { ...world, residents } }, before);
      look("rebuild");
    },
  };
}
const person = (more) => ({ id: "p", kind: "person_casual", color: "#fff", personality: "playful", current_room_id: "a", x: 30, y: 70, activity: "rest", ...more });
const at = (kind) => person({ furniture_id: "it", furniture_kind: kind, current_room_id: "b", x: 50, y: 64, ...USE[kind] });

const cat = (extra) => ({ id: "c", kind: "cat", current_room_id: "b", seat_index: null, ...extra });
// Room "b" is 4 units wide from x = 4: the pet bed is in its middle, the play spot near a corner.
const PLAYING = cat({ activity: "play", furniture_id: null, furniture_kind: null, x: 15, y: 85 });
const CURLED = cat({ activity: "nap", furniture_id: "it", furniture_kind: "pet_bed", pet_bed_step: "curl", x: 50, y: 50 });

function says(s, member, lang = "en") {
  const world = { ...s.world, residents: [member] };
  return residentActivityText(messages[lang], member, { renderer: s.ctx, world, roomName: (space) => space.id });
}
const whereIs = (s) => { const { position } = s.ctx.residentGroups.get("c").group; return [position.x + 4, position.z + 2]; };
const inBed = (s) => Math.hypot(whereIs(s)[0] - 6, whereIs(s)[1] - 2) < 0.21;
const play = (s) => { s.plan([PLAYING]); s.run(3); };

test("on the way to the pet bed the cat is not said to be curled up in it", () => {
  const s = scene("pet_bed");
  play(s);
  s.plan([CURLED]);
  assert.ok(!inBed(s), "still across the room");
  assert.equal(says(s, CURLED), "Heading to: Pet bed");
  assert.equal(says(s, CURLED, "ko"), "반려동물 침대 쪽으로 가는 중");
  const before = underwayKey(s.ctx, { ...s.world, residents: [CURLED] });
  s.run(12);
  assert.ok(inBed(s), `in the bed, not at ${whereIs(s)}`);
  assert.equal(says(s, CURLED), messages.en.act_pet_bed_curl);
  assert.notEqual(underwayKey(s.ctx, { ...s.world, residents: [CURLED] }), before, "the views draw again");
});

test("a resident held while one looks at them is not said to be where only the plan is", () => {
  const s = scene("pet_bed");
  play(s);
  const stood = at(s);
  s.ctx.residentFocus = { id: "c" };
  s.plan([CURLED]);
  s.run(3);
  assert.deepEqual(at(s), stood, "held where it was");
  assert.equal(says(s, CURLED), "Heading to: Pet bed");
  s.ctx.residentFocus = null;
  s.plan([CURLED]);
  s.run(12);
  assert.ok(inBed(s));
  assert.equal(says(s, CURLED), messages.en.act_pet_bed_curl);
});

test("a body not walking and not held says what it does", () => {
  const s = scene("pet_bed");
  s.plan([CURLED]);
  s.run(3);
  assert.deepEqual([...headingResidents(s.ctx, { ...s.world, residents: [CURLED] })], []);
  assert.equal(residentActivityText(messages.en, CURLED, {}), messages.en.act_pet_bed_curl, "with no screen at all");
});

test("only play on a rug is said to be on a rug, whatever the target", () => {
  const kinds = [null, "rug", "runner_rug", "table", "cat_tree", "pet_bed", "sofa", "bed", "desk", "dog_cushion",
    "cat_wand", "pet_ball", "board_game", "pyeongsang", "cardboard_box", "scratching_post", "litter_box"];
  const activities = ["play", "rest", "groom", "nap", "sleep", "sit", "window"];
  for (const activity of activities) for (const furniture_kind of kinds) for (const kind of ["cat", "dog", "mori", "robot", "person_casual"]) {
    const member = { id: "a", kind, activity, furniture_kind };
    const onRug = activity === "play" && /rug/.test(furniture_kind ?? "");
    const key = residentActivityKey(member);
    assert.equal(/rug/i.test(messages.en[key]), onRug, `${kind} ${activity} ${furniture_kind}: ${messages.en[key]}`);
    assert.equal(messages.ko[key].includes("러그"), onRug, `${kind} ${activity} ${furniture_kind}: ${messages.ko[key]}`);
  }
});

// A pet bed against the big bed leaves no body's width on that side of its middle.
const BESIDE = cat({ activity: "sleep", furniture_id: "it", furniture_kind: "pet_bed", pet_bed_step: "curl", x: 80, y: 39 });
for (const [width, height] of [[4, 5], [3, 4], [5, 5]]) test(`a screen opened afresh has the cat in the pet bed beside the big bed (${width}x${height})`, () => {
  const kept = spaces.map((space) => ({ ...space }));
  spaces[0] = { id: "a", x: 0, y: 0, width: 4, height };
  spaces[1] = { id: "b", x: 4, y: 0, width, height };
  try {
    const s = scene("pet_bed");
    const bed = s.ctx._buildFurnitureItem(s.ctx.houseRoot, "bed", width * 0.64, height * 0.53 - 2, 0.84, 1.26, true, false);
    s.ctx.furnitureGroups.get("it").group.position.set(width * 0.8, 0, height * 0.39 - 2);
    s.ctx.furnitureGroups.set("bed", { group: bed });
    Object.assign(s.world.furniture[0], { x: 80, y: 39 });
    s.world.furniture.push({ id: "bed", kind: "bed", room_id: "b", x: 64, y: 53 });
    s.plan([BESIDE]);
    s.run(5);
    const info = s.ctx.residentGroups.get("c");
    const [x, z] = whereIs(s);
    assert.ok(Math.hypot(x - (4 + width * 0.8), z - height * 0.39) < 0.21, `in the bed, not at ${x}, ${z}`);
    assert.equal(info.furnitureId, "it");
    assert.ok(info.sleeping, "lying down, as the words say");
    assert.equal(says(s, BESIDE), messages.en.act_pet_bed_curl);
  } finally {
    spaces.splice(0, 2, ...kept);
  }
});

// Where the server puts the player on a rug with a table on it (test_activity_place.py).
test("the place the server gives on a rug with a table is where the screen puts the body", () => {
  const world = { spaces: [{ id: "home", x: 0, y: 0, width: 5, height: 5 }], doors: [], openings: [], rotations: {},
    furniture_sizes: { rug: [40, 33], table: [31, 26] },
    furniture: [{ id: "rug", kind: "rug", room_id: "home", x: 50, y: 50 }, { id: "t", kind: "table", room_id: "home", x: 60, y: 50 }] };
  const put = (x) => residentRoute(world, null, { x, y: 2.5, roomId: "home" }, { radius: 0.24 }).at(-1);
  assert.deepEqual(put(2.2), { x: 2.2, y: 2.5, roomId: "home" });
  assert.notEqual(put(2.5).x + put(2.5).y * 10, 27.5, "the middle of the rug is not open floor");
});

test("a place with no way to it is not said to be reached", () => {
  for (const opened of ["playing", "afresh"]) {
    const s = scene("pet_bed");
    // Shut in on all four sides.
    for (const [id, x, y] of [["n", 50, 39], ["s", 50, 61], ["w", 36, 50], ["e", 64, 50]]) {
      s.world.furniture.push({ id, kind: "bookcase", room_id: "b", x, y });
    }
    if (opened === "playing") play(s);
    s.plan([CURLED]);
    s.run(8);
    s.plan([CURLED]);
    s.run(8);
    assert.ok(!inBed(s), `${opened}: nothing leads there`);
    assert.equal(says(s, CURLED), "Heading to: Pet bed", opened);
  }
});

test("a screen opened afresh has the cat in a pet bed against the wall", () => {
  const s = scene("pet_bed");
  s.ctx.furnitureGroups.get("it").group.position.set(2, 0, -1.68);
  Object.assign(s.world.furniture[0], { x: 50, y: 8 });
  const member = { ...CURLED, y: 8 };
  s.plan([member]);
  s.run(5);
  const [x, z] = whereIs(s);
  assert.ok(Math.hypot(x - 6, z - 0.32) < 0.21, `in the bed, not at ${x}, ${z}`);
  assert.ok(s.ctx.residentGroups.get("c").sleeping);
  assert.equal(says(s, member), messages.en.act_pet_bed_curl);
});
