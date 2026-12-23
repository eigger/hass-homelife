// Nobody jumps: from the floor onto a piece of furniture, off it, and when plans change on the way.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { choreProgress } from "../../custom_components/homelife/frontend/scene/chore-props.js";
import { onFurniture } from "../../custom_components/homelife/frontend/resident-traffic.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";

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

test("residents walk all the way onto every kind of furniture and off it again", () => {
  const used = [];
  for (const kind of Object.keys(SIZES)) for (const rotation of [0, 90, 180, 270]) {
    const { ctx, jumps, plan, run } = scene(kind, rotation);
    const away = { ...at(kind), ...person({ kind: at(kind).kind }), furniture_id: null, furniture_kind: null, seat_index: null };
    plan([person({ kind: away.kind })]);
    plan([at(kind)], "sent there");
    assert.ok(ctx.residentGroups.get("p").walk, `${kind} ${rotation} is walked to`);
    run(16, "going");
    const info = ctx.residentGroups.get("p");
    assert.ok(!info.walk && !info.arrivalPose && info.currentRoomId === "b", `${kind} ${rotation} is reached`);
    if (info.furnitureId) used.push(kind);
    plan([person({ kind: away.kind })], "sent away");
    run(16, "leaving");
    assert.ok(!ctx.residentGroups.get("p").walk && ctx.residentGroups.get("p").currentRoomId === "a", `${kind} ${rotation} is left`);
    assert.deepEqual(jumps, []);
  }
  const missing = Object.keys(SIZES).filter((kind) => !used.includes(kind));
  assert.deepEqual(missing, []);
});

test("a plan that changes at any moment on the way does not move the body", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const kind of Object.keys(SIZES)) {
    const { ctx, jumps, plan, run, rebuild } = scene(kind, 90 * Math.floor(random() * 4));
    const cat = at(kind).kind;
    const plans = [person({ kind: cat }), at(kind), person({ kind: cat, current_room_id: "b", x: 20, y: 85, activity: "window" }), { ...at(kind), color: "#abc" }];
    let now = plans[0];
    plan([now]);
    for (let i = 0; i < 40; i++) {
      now = plans[Math.floor(random() * plans.length)];
      if (random() < 0.2) rebuild([now]); else plan([now], `plan ${i}`);
      // Often within the last step onto the piece or the first one off it.
      run(random() < 0.5 ? random() * 1.2 : 3 + random() * 4, `run ${i}`);
    }
    plan([plans[0]]); run(20);
    assert.equal(ctx.residentGroups.get("p").currentRoomId, "a", kind);
    assert.deepEqual(jumps, []);
  }
});

test("two people sit down side by side, change seats and get up without a jump", () => {
  const { ctx, jumps, plan, run } = scene("sofa");
  const two = (a, b) => [{ ...at("sofa"), id: "p", seat_index: a }, { ...at("sofa"), id: "q", seat_index: b }];
  plan([person(), person({ id: "q", x: 60, y: 30 })]);
  plan(two(0, 1)); run(20);
  for (const info of ctx.residentGroups.values()) assert.ok(!info.walk && info.furnitureId === "it");
  plan([person(), person({ id: "q", x: 60, y: 30 })]); run(25);
  for (const info of ctx.residentGroups.values()) assert.ok(!info.walk && info.currentRoomId === "a");
  assert.deepEqual(jumps, []);
});

test("someone in front of the door does not send a resident out through the wall of a booth", () => {
  for (const kind of ["shower_booth", "toilet"]) for (const rotation of [0, 90, 180, 270]) {
    const { ctx, jumps, plan, run } = scene(kind, rotation);
    plan([at(kind)]); run(1);
    const leaver = person({ current_room_id: "b", x: 15, y: 15 });
    plan([leaver]);
    const { group, walk } = ctx.residentGroups.get("p");
    const door = { ...walk.points[0] };
    // The other one is right there.
    plan([leaver, person({ id: "q", current_room_id: "b", x: (door.x - 4) * 25, y: door.y * 25 })]);
    const out = new THREE.Vector2(door.x - 6, door.y - 2).normalize();
    for (let t = 0; t < 12 && ctx.residentGroups.get("p").walk?.index === 0; t += FRAME) {
      run(FRAME);
      const x = group.position.x + 4 - 6, y = group.position.z + 2 - 2;
      // Only the way to the door: no step sideways out of its line.
      if (x * out.x + y * out.y < 0.36) assert.ok(Math.abs(x * out.y - y * out.x) < 0.2, `${kind} ${rotation}: ${x.toFixed(2)}, ${y.toFixed(2)}`);
    }
    run(20);
    assert.ok(!ctx.residentGroups.get("p").walk);
    assert.deepEqual(jumps, []);
  }
});

test("changing sides at a table goes round it, also when the plan is renewed while getting up", () => {
  for (const rotation of [0, 90]) for (const [first, second] of [[0, 1], [1, 0]]) for (const wait of [0.2, 0.4, 0.6]) {
    const { ctx, jumps, plan, run } = scene("dining_table", rotation);
    const seat = (n, more) => [{ ...at("dining_table"), seat_index: n, ...more }];
    plan(seat(first)); run(1);
    plan(seat(second)); run(wait);
    plan(seat(second, { color: "#abc" }));
    for (let t = 0; t < 20 && ctx.residentGroups.get("p").walk; t += FRAME) {
      run(FRAME);
      const { x, z } = ctx.residentGroups.get("p").group.position;
      assert.ok(Math.hypot(x - 2, z) > 0.25, `${rotation} ${first} ${wait}: over the table`);
    }
    run(2);
    assert.ok(!ctx.residentGroups.get("p").walk && ctx.residentGroups.get("p").furnitureId === "it");
    assert.deepEqual(jumps, []);
  }
});

test("a coat or a rebuilt home does not start a finished chore again, another machine does", () => {
  const { ctx, plan, run, rebuild } = scene("dishwasher");
  const data = () => ctx.residentGroups.get("p").group.userData.rig.prop.userData;
  plan([at("dishwasher")]); run(2);
  Object.assign(data(), { began: 100, start: 0 });
  plan([{ ...at("dishwasher"), comfort: "cold" }]);
  assert.equal(data().began, 100);
  rebuild([at("dishwasher")]);
  assert.equal(data().began, 100);
  plan([{ ...at("dishwasher"), activity: "unload_dishes" }]);
  assert.equal(data().began, undefined);
  data().began = 200;
  plan([{ ...at("dishwasher"), activity: "unload_dishes", furniture_id: null }]);
  assert.equal(data().began, undefined);
});

test("without a way there the old body fades and a new one appears", () => {
  const { ctx, plan, run, world } = scene("sofa");
  world.doors = [];
  plan([person()]);
  const old = ctx.residentGroups.get("p");
  plan([person({ current_room_id: "b", x: 20, y: 80 })]);
  const info = ctx.residentGroups.get("p");
  assert.ok(info !== old && info.appearing === 0 && !info.walk && info.currentRoomId === "b");
  assert.equal(ctx.fadingResidents.length, 1);
  assert.ok(!ctx.pickResidentTargets.includes(old.group));
  run(0.1);
  ctx.updateFadingResidents(0.5, true);
  assert.ok(ctx.fadingResidents.length === 0 && !old.group.parent && info.group.parent);
});

test("a swinging hammock lets go of the sleeper without turning them, also in a small room", () => {
  for (const rotation of [0, 90, 180, 270]) for (const narrow of [1, 0.8]) {
    const { ctx, plan, run } = scene("hammock", rotation), { group } = ctx.furnitureGroups.get("it"), data = group.userData.hammock;
    group.scale.x *= narrow;
    const nap = { ...at("hammock"), current_room_id: "b" };
    plan([person({ current_room_id: "b", x: 20, y: 80 })]);
    plan([nap]);
    run(12);
    const info = ctx.residentGroups.get("p");
    assert.ok(info.sleeping && !info.walk && !info.arrivalPose, `${rotation}`);
    info.group.position.y = info.baseY;
    info.group.rotation.set(info.sleepTilt, info.finalRotation, 0, "YXZ");
    info.arrivalTurning = false;
    const still = info.group.position.clone();
    let time = 5;
    updateLeisureEffects(ctx, time, true);
    assert.ok(info.group.position.distanceTo(still) < 0.002, `${rotation} ${narrow} shifts ${info.group.position.distanceTo(still)}`);
    while (time < 12 || data.swing < 0.1) updateLeisureEffects(ctx, time += 0.03, true);
    const lying = info.group.quaternion.clone(), swing = data.swing;
    // The same nap planned again leaves it where it is, and getting up starts from there.
    plan([nap]);
    assert.ok(data.swing === swing && lying.angleTo(ctx.residentGroups.get("p").group.quaternion) < 1e-3);
    plan([{ ...nap, shared_step: "hammock_stretch" }]);
    const up = ctx.residentGroups.get("p");
    assert.ok(!up.sleeping && lying.angleTo(up.group.quaternion) < Math.abs(swing) + 0.01, `${rotation} turns ${lying.angleTo(up.group.quaternion)}`);
    // Nothing hangs askew once motion is turned off.
    updateLeisureEffects(ctx, 0, false, true);
    assert.equal(data.sling.rotation.x, 0);
  }
});
