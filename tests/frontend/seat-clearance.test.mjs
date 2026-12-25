// Getting on and off every piece with a seat of its own, no body goes through its table, desk or back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";

const source = readFileSync(new URL("../../custom_components/homelife/apartment.py", import.meta.url), "utf8");
const SIZES = Object.fromEntries([...source.split("FURNITURE_SIZES = {")[1].split("\n}")[0]
  .matchAll(/"(\w+)": \((\d+), (\d+)\)/g)].map(([, kind, w, d]) => [kind, [Number(w), Number(d)]]));
const ROOM = 5, FRAME = 1 / 30;
const AWAY = [[12, 50], [88, 50], [50, 10], [50, 90], [12, 12], [88, 88]];
const two = (kinds) => kinds.map((kind) => [kind, { activity: "sit" }, 2]);
const CASES = [
  ["computer", { activity: "computer", computer_mode: "type" }, 1],
  ["desk", { activity: "read" }, 1], ["chair", { activity: "sit" }, 1], ["armchair", { activity: "sit" }, 1], ["sofa", { activity: "tv" }, 2],
  ...two(["dining_table", "tea_table", "board_game", "puzzle_table"]),
  ...two(["kimjang_mat", "pyeongsang", "holiday_table", "yut_mat", "floor_table", "dol_table", "gift_boxes", "ondol_nook", "fireplace", "azalea_pot", "play_tent"]),
  ["sewing_machine", { activity: "rest", household_step: "sew" }, 1], ["piano", { activity: "rest", household_step: "piano" }, 1],
  ["easel", { activity: "rest", household_step: "paint" }, 1],
];

function scene(kind, rotation, at = { x: 50, y: 50 }, more = []) {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool(), material = () => new THREE.MeshStandardMaterial();
  const space = { id: "b", x: 0, y: 0, width: ROOM, height: ROOM };
  Object.assign(ctx, {
    quality: "low", pool, sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials, breezeFX: [], animatedTails: [],
    kit: { matWoodLight: material(), matWoodMid: material(), matMetalDark: material(), matStainless: material(), texBlob: new THREE.Texture(), syncDynamicMaterial() {} },
    houseRoot: new THREE.Group(), residentRoot: new THREE.Group(), worldOrigin: { cx: 0, cz: 0 }, spacesById: new Map([["b", space]]),
    residentGroups: new Map(), residentVisuals: new Map(), furnitureGroups: new Map(), renderer: { shadowMap: {} }, theta: 0.8, phi: 0.9, radius: 9, lookTarget: new THREE.Vector3(),
  });
  const [w, d] = SIZES[kind];
  const group = ctx._buildFurnitureItem(ctx.houseRoot, kind, at.x * ROOM / 100, at.y * ROOM / 100, w * 0.03, d * 0.03, true, false);
  group.rotation.y = -rotation * Math.PI / 180;
  ctx.furnitureGroups.set("it", { group });
  group.updateMatrixWorld(true);
  const inverse = group.matrixWorld.clone().invert(), solids = [];
  group.traverse((mesh) => {
    if (!mesh.isMesh) return;
    for (let node = mesh; node; node = node.parent) if (!node.visible) return;
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
    // What one sits on, or below, is stepped down from.
    if (box.max.y > Math.max(0.1, group.userData.residentAnchor.y + 0.01)) solids.push(box);
  });
  const world = { spaces: [space], doors: [], openings: [], rotations: { it: rotation }, furniture_sizes: SIZES,
    furniture: [{ id: "it", kind, room_id: "b", ...at }, ...more] };
  const info = (id = "p") => ctx.residentGroups.get(id);
  const local = (id) => info(id).group.position.clone().applyMatrix4(inverse);
  const step = () => {
    for (const it of ctx.residentGroups.values()) {
      if (it.walk) ctx.advanceResidentWalk(it, FRAME, true);
      else if (it.arrivalPose) {
        const pose = it.arrivalPose, blend = ctx.settleResident(it, FRAME);
        if (!pose.mount) it.group.position.y = pose.y + (it.baseY - pose.y) * blend;
        if (blend === 1) it.arrivalPose = null;
      }
    }
  };
  return {
    ctx, info, local, step,
    plan(...residents) { ctx.setResidents({ id: "a", apartment: { ...world, residents } }); },
    trace(id = "p") {
      const frames = [];
      for (let i = 0; i < 900; i++) {
        step();
        frames.push(local(id));
        if (!info(id).walk && !info(id).arrivalPose) return frames;
      }
      throw new Error(`${kind}: never settled`);
    },
    // How far a slim trunk reaches into each thing that stands higher than its shins.
    depths(point) {
      const slim = 0.06;
      return solids.map((box) => (box.max.y < point.y + 0.09 || box.min.y > point.y + 0.6 ? 0 : Math.max(0, Math.min(
        point.x + slim - box.min.x, box.max.x - point.x + slim, point.z + slim - box.min.z, box.max.z - point.z + slim))));
    },
  };
}

const base = { id: "p", kind: "person_casual", color: "#fff", personality: "playful", current_room_id: "b" };
const seated = (kind, act, seat, at = { x: 50, y: 50 }) => ({ ...base, ...act, ...at, furniture_id: "it", furniture_kind: kind, seat_index: seat });
const standing = ([x, y]) => ({ ...base, activity: "window", x, y });

for (const [kind, act, seats] of CASES) {
  test(`${kind}: nobody goes through it on the way on or off`, () => {
    const bad = [];
    for (const rotation of [0, 90]) for (let seat = 0; seat < seats; seat++) for (const away of AWAY) {
      const { plan, trace, local, depths } = scene(kind, rotation);
      const there = seated(kind, act, seats > 1 ? seat : undefined);
      plan(there);
      const still = depths(local());
      for (const [way, next] of [["off", standing(away)], ["on", there]]) {
        plan(next);
        const worst = trace().map((point) => ({ point, deep: Math.max(0, ...depths(point).map((deep, i) => deep - still[i])) })).reduce((a, b) => (b.deep > a.deep ? b : a));
        if (worst.deep > 0.03) bad.push(`${way} r${rotation} s${seat} ${away}: ${worst.deep.toFixed(2)} at ${worst.point.toArray().map((v) => v.toFixed(2))}`);
      }
    }
    assert.equal(bad.length, 0, `${bad.length} ways: ${bad.slice(0, 4).join(" | ")}`);
  });
}

// The frames of `resident` going to `next`, deepest into the piece compared with sitting there.
function deepest(frames, depths, still) {
  return Math.max(...frames.map((point) => Math.max(0, ...depths(point).map((deep, i) => deep - still[i]))));
}

test("a table along a wall is left past its corner, and one closed in at the sides over the chair's back", () => {
  for (const kind of ["dining_table", "tea_table"]) {
    // The chair's back is right at the west wall.
    const { plan, trace, local, depths } = scene(kind, 0, { x: 11.5, y: 50 }), there = seated(kind, { activity: "sit" }, 1, { x: 11.5, y: 50 });
    plan(there);
    const still = depths(local());
    for (const next of [standing([80, 80]), there]) {
      plan(next);
      assert.ok(deepest(trace(), depths, still) < 0.03, `${kind} by the wall`);
    }
  }
  const shelves = [22, 78].map((y, i) => ({ id: `shelf${i}`, kind: "sofa", room_id: "b", x: 58, y: 50 + (y - 50) * 0.7 }));
  const { plan, trace, local, info } = scene("dining_table", 0, undefined, shelves);
  plan(seated("dining_table", { activity: "sit" }, 0));
  const seat = local(), rest = seat.y;
  plan(standing([88, 50]));
  const back = trace().filter((point) => point.x > seat.x + 0.05 && point.x < seat.x + 0.1);
  assert.ok(back.length && back.every((point) => point.y > rest + 0.1), "lifted over the back");
  assert.ok(!info().walk);
});

test("from one chair to the other the way is round the table", () => {
  for (const kind of ["dining_table", "floor_table"]) {
    const { plan, trace, local, depths, info } = scene(kind, 0), at = [0, 1].map((seat) => seated(kind, { activity: "sit" }, seat));
    plan(at[1]);
    const other = depths(local()), end = local();
    plan(at[0]);
    trace();
    const still = depths(local()).map((deep, i) => Math.max(deep, other[i]));
    plan(at[1]);
    const frames = trace();
    assert.ok(deepest(frames, depths, still) < 0.03, `${kind}: ${deepest(frames, depths, still)}`);
    assert.ok(local().distanceTo(end) < 0.02 && info().furnitureId === "it", kind);
  }
});

test("two at one table get up and sit down at the same time", () => {
  const { plan, step, info } = scene("dining_table", 0);
  const pair = [0, 1].map((seat) => ({ ...seated("dining_table", { activity: "sit" }, seat), id: `p${seat}` }));
  const away = [[12, 12], [88, 88]].map((at, i) => ({ ...standing(at), id: `p${i}` }));
  plan(...pair);
  for (const next of [away, pair]) {
    plan(...next);
    for (let i = 0; i < 1500; i++) step();
    assert.ok(["p0", "p1"].every((id) => !info(id).walk && !info(id).arrivalPose));
  }
  assert.ok(["p0", "p1"].every((id) => info(id).furnitureId === "it"));
});
