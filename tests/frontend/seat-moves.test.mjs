// Off a seat or a bed and onto it (MOT-09): over an open side only, at the height of the seat
// until the body is past its edge.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { heightIn } from "../../custom_components/homelife/frontend/scene/character-rig.js";

const FRAME = 1 / 30;
const SIZES = { chair: [22, 22], armchair: [26, 24], sofa: [42, 24], bed: [28, 42] };
const SEATED = { chair: { activity: "sit" }, armchair: { activity: "sit" }, sofa: { activity: "tv", seat_index: 0 },
  "sofa nap": { activity: "sleep" }, bed: { activity: "sleep" } };
// Room "b" spans x 4..8 and y 0..4; the piece stands in its middle.
const PIECE = { x: 6, y: 2 };
const AWAY = [[12, 50], [88, 50], [50, 12], [50, 88]];

function scene(kind, rotation = 0, { more = [], at = { x: 50, y: 50 } } = {}) {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool(), material = () => new THREE.MeshStandardMaterial();
  const spaces = [{ id: "a", x: 0, y: 0, width: 4, height: 4 }, { id: "b", x: 4, y: 0, width: 4, height: 4 }];
  Object.assign(ctx, {
    quality: "low", pool, sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials, breezeFX: [], animatedTails: [],
    kit: { matWoodLight: material(), matWoodMid: material(), matMetalDark: material(), matStainless: material(), texBlob: new THREE.Texture(), syncDynamicMaterial() {} },
    houseRoot: new THREE.Group(), residentRoot: new THREE.Group(), worldOrigin: { cx: 4, cz: 2 }, spacesById: new Map(spaces.map((space) => [space.id, space])),
    residentGroups: new Map(), residentVisuals: new Map(), furnitureGroups: new Map(), renderer: { shadowMap: {} }, theta: 0.8, phi: 0.9, radius: 9, lookTarget: new THREE.Vector3(),
  });
  const [w, d] = SIZES[kind];
  const group = ctx._buildFurnitureItem(ctx.houseRoot, kind, at.x / 25, at.y / 25 - 2, w * 0.03, d * 0.03, true, false);
  group.position.set(at.x / 25, group.position.y, at.y / 25 - 2);
  group.rotation.y = -rotation * Math.PI / 180;
  ctx.furnitureGroups.set("it", { group });
  const world = { spaces, doors: [{ x: 4, y: 2, rooms: ["a", "b"] }], openings: [], rotations: { it: rotation }, furniture_sizes: SIZES,
    furniture: [{ id: "it", kind, room_id: "b", ...at }, ...more] };
  const turn = -rotation * Math.PI / 180;
  // A plan point in the piece's own frame: its front is +z.
  const local = (position) => {
    const dx = position.x + 4 - (4 + at.x / 25), dz = position.z + 2 - at.y / 25;
    return { x: dx * Math.cos(turn) - dz * Math.sin(turn), z: dx * Math.sin(turn) + dz * Math.cos(turn) };
  };
  const step = () => {
    for (const info of ctx.residentGroups.values()) {
      if (info.walk) ctx.advanceResidentWalk(info, FRAME, true);
      else if (info.arrivalPose && ctx.settleResident(info, FRAME) === 1) info.arrivalPose = null;
    }
  };
  return {
    ctx, world, local, step, half: { x: w * 0.015, z: d * 0.015 },
    plan(residents) { ctx.setResidents({ id: "a", apartment: { ...world, residents } }); },
    info: (id = "p") => ctx.residentGroups.get(id),
    // Where the body is, frame by frame, until it has settled.
    trace(id = "p") {
      const out = [];
      for (let i = 0; i < 600; i++) {
        step();
        const info = ctx.residentGroups.get(id), position = info.group.position;
        out.push({ ...local(position), y: position.y, world: position.clone(), walking: Boolean(info.walk) });
        if (!info.walk && !info.arrivalPose) return out;
      }
      throw new Error("never settled");
    },
  };
}

const person = (more) => ({ id: "p", kind: "person_casual", color: "#fff", personality: "playful", current_room_id: "a", x: 30, y: 70, activity: "rest", ...more });
const seated = (name, more) => {
  const kind = name.split(" ")[0];
  return person({ furniture_id: "it", furniture_kind: kind, current_room_id: "b", x: 50, y: 50, ...SEATED[name], ...more });
};
const elsewhere = (kind, [x, y]) => person({ kind, current_room_id: "b", x, y, activity: "window" });
// The lowest a body's origin may be while its hips are over the seat: the model's own seat height,
// less the legs of one who sits.
const seatHeight = (ctx, info, kind) => {
  const { group } = ctx.furnitureGroups.get("it");
  const surface = group.userData.residentAnchor.y * group.scale.y + group.position.y;
  const hip = kind === "cat" || kind === "dog" ? null : info.group.userData.rig.legs[0];
  return surface + 0.02 - (hip ? heightIn(hip, info.group) * info.baseScale : 0);
};

// Every frame over the piece: straight out of the front of a seat, over a long side or the foot of
// a bed, and never below the seat.
function checkWay(name, frames, half, start, floorY, label) {
  const over = frames.filter((frame) => Math.abs(frame.x) <= half.x && Math.abs(frame.z) <= half.z);
  const where = (frame) => `${label}: ${frame.x.toFixed(2)}, ${frame.z.toFixed(2)}, y ${frame.y.toFixed(3)}`;
  for (const frame of over) {
    assert.ok(frame.z > start.z - 0.03, `${where(frame)} ${name === "bed" ? "toward the headboard" : "through the back"}`);
    if (name !== "bed") assert.ok(Math.abs(frame.x - start.x) < 0.03, `${where(frame)} through an arm`);
  }
  for (const frame of over) assert.ok(frame.y > floorY - 0.006, `${where(frame)} below the seat at ${floorY.toFixed(3)}`);
}

for (const name of Object.keys(SEATED)) {
  test(`off a ${name} and onto it over an open side, at its height`, () => {
    const kind = name.split(" ")[0];
    for (const who of ["person_casual", "mori", "cat", "dog"]) for (const rotation of [0, 90, 180, 270]) for (const to of AWAY) {
      const label = `${who} ${name} ${rotation} to ${to}`;
      const { ctx, plan, trace, info, local, half } = scene(kind, rotation);
      const pet = who === "cat" || who === "dog";
      const there = seated(name, { kind: who, ...(pet && { activity: name === "bed" || name === "sofa nap" ? "nap" : "pet_watch_tv" }) });
      plan([there]);
      const start = local(info().group.position), y = info().group.position.y;
      plan([elsewhere(who, to)]);
      const floor = Math.min(y, seatHeight(ctx, info(), who));
      const off = trace();
      checkWay(name, off, half, start, floor, `leaving ${label}`);
      assert.ok(off.at(-1).y < 0.06, `${label} ends on the floor`);
      plan([there]);
      const on = trace();
      const rest = local(info().group.position);
      checkWay(name, on.toReversed(), half, rest, Math.min(info().baseY, seatHeight(ctx, info(), who)), `entering ${label}`);
      assert.ok(Math.hypot(rest.x - start.x, rest.z - start.z) < 0.02, `${label} is back on its place`);
    }
  });
}

const steady = (frames, label) => {
  for (let i = 1; i < frames.length; i++) {
    const from = frames[i - 1], to = frames[i];
    assert.ok(Math.hypot(to.x - from.x, to.z - from.z) < 0.055, `${label}: jumped along at frame ${i}`);
    assert.ok(Math.abs(to.y - from.y) < 0.09, `${label}: jumped in height at frame ${i}`);
  }
};

test("a change of mind at any moment of getting up or down turns the body without a jump", () => {
  for (const name of ["chair", "sofa nap", "bed"]) for (const wait of [3, 9, 15, 24]) {
    const kind = name.split(" ")[0], { ctx, world, plan, trace, step, info, local } = scene(kind, 90);
    const there = seated(name), away = elsewhere("person_casual", [15, 80]), label = `${name} after ${wait}`;
    const frames = [];
    const some = (count) => {
      for (let i = 0; i < count; i++) {
        step();
        frames.push({ ...local(info().group.position), y: info().group.position.y });
      }
    };
    plan([there]);
    some(1);
    plan([away]);
    some(wait);
    plan([there]);
    some(wait);
    // A rebuilt model carries the move on.
    rebuild(ctx, world, there);
    some(wait);
    plan([away]);
    frames.push(...trace());
    steady(frames, label);
    assert.ok(!info().seatMove && !info().arrivalPose && info().group.position.y < 0.06, label);
    plan([there]);
    frames.push(...trace());
    steady(frames, label);
    assert.ok(info().furnitureId === "it", `${label} gets there again`);
  }
});

test("another pose on the same seat half way off it stays on the piece", () => {
  for (const wait of [3, 9, 15]) {
    const { plan, step, trace, info } = scene("sofa");
    plan([seated("sofa nap")]);
    plan([elsewhere("person_casual", [15, 80])]);
    for (let i = 0; i < wait; i++) step();
    plan([seated("sofa")]);
    assert.equal(info().appearing, null, "nobody fades out and in again");
    trace();
    assert.ok(info().furnitureId === "it" && info().sitting, `after ${wait}`);
  }
});

test("a seat with its front closed off is left by a free side, over the arm and not through it", () => {
  // A low table right in front of the chair.
  const desk = { id: "desk", kind: "desk", room_id: "b", x: 50, y: 66 };
  SIZES.desk = [30, 18];
  const { plan, trace, info, half } = scene("chair", 0, { more: [desk] });
  plan([seated("chair")]);
  const rest = info().group.position.y;
  plan([elsewhere("person_casual", [15, 50])]);
  const frames = trace();
  const out = frames.find((frame) => Math.abs(frame.x) > half.x || Math.abs(frame.z) > half.z);
  assert.ok(out.x < -half.x, `left to the side, not ${out.x.toFixed(2)}, ${out.z.toFixed(2)}`);
  for (const frame of frames) {
    if (Math.abs(frame.x) > 0.2 && Math.abs(frame.x) < half.x) assert.ok(frame.y > rest + 0.1, `over the arm, y ${frame.y.toFixed(3)}`);
  }
  assert.ok(!info().walk && info().currentRoomId === "b");
});

test("two people on one sofa get up side by side, each straight forward", () => {
  const { plan, step, info, local, half } = scene("sofa", 180);
  const two = [seated("sofa"), seated("sofa", { id: "q", seat_index: 1 })];
  plan(two);
  const starts = ["p", "q"].map((id) => local(info(id).group.position));
  plan([elsewhere("person_casual", [20, 85]), { ...elsewhere("person_casual", [80, 85]), id: "q" }]);
  for (let i = 0; i < 600; i++) {
    step();
    ["p", "q"].forEach((id, index) => {
      const at = local(info(id).group.position);
      if (Math.abs(at.x) < half.x && Math.abs(at.z) < half.z) assert.ok(Math.abs(at.x - starts[index].x) < 0.03, `${id} ${at.x}`);
    });
  }
  assert.ok(["p", "q"].every((id) => !info(id).walk));
});

const turnBetween = (a, b) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));

// Frame by frame while climbing on: how far the body looks from the way it is going.
function climbHeadings(name, who, rotation, from) {
  const { plan, step, info } = scene(name.split(" ")[0], rotation);
  const pet = who === "cat" || who === "dog";
  plan([elsewhere(who, from)]);
  plan([seated(name, { kind: who, ...(pet && { activity: name === "bed" || name === "sofa nap" ? "nap" : "pet_watch_tv" }) })]);
  const headings = [];
  let turns = 0;
  for (let i = 0; i < 600 && (info().walk || info().arrivalPose); i++) {
    const { x, z } = info().group.position, yaw = info().group.rotation.y, climbing = Boolean(info().arrivalPose?.mount);
    step();
    const dx = info().group.position.x - x, dz = info().group.position.z - z, gone = Math.hypot(dx, dz);
    if (!climbing) continue;
    turns = Math.max(turns, turnBetween(yaw, info().group.rotation.y));
    if (gone > 0.008) headings.push((Math.sin(info().group.rotation.y) * dx + Math.cos(info().group.rotation.y) * dz) / gone);
  }
  assert.ok(turnBetween(info().group.rotation.y, info().finalRotation) < 0.03, `${who} ${name} ${rotation}: ends turned as it rests`);
  assert.ok(turns < 0.6, `${who} ${name} ${rotation}: snapped round by ${turns.toFixed(2)}`);
  return headings;
}

test("pets, and Mori or the robot about to lie down, climb on head first", () => {
  const cases = [];
  for (const who of ["cat", "dog"]) for (const name of Object.keys(SEATED)) cases.push([who, name]);
  for (const who of ["mori", "robot"]) for (const name of ["sofa nap", "bed"]) cases.push([who, name]);
  for (const [who, name] of cases) for (const rotation of [0, 90, 180, 270]) for (const from of AWAY) {
    const headings = climbHeadings(name, who, rotation, from);
    assert.ok(headings.length && headings.every((facing) => facing > 0.9),
      `${who} ${name} ${rotation} from ${from}: ${headings.map((facing) => facing.toFixed(1))}`);
  }
});

test("people and a sitting Mori still back onto a seat", () => {
  for (const [who, name] of [["person_casual", "chair"], ["person_casual", "bed"], ["mori", "armchair"]]) {
    const headings = climbHeadings(name, who, 90, [15, 80]);
    // The turn is on the way up; across the seat the back leads.
    assert.ok(headings.length && headings.slice(headings.length >> 1).every((facing) => facing < -0.9), `${who} ${name}: ${headings}`);
  }
});

test("sent back half way on or off, a pet turns round and does not snap", () => {
  for (const who of ["cat", "mori"]) for (const wait of [3, 9, 18, 27]) {
    const { plan, step, trace, info } = scene("sofa", 0);
    const there = seated("sofa nap", { kind: who, activity: who === "cat" ? "nap" : "sleep" });
    let yaw = null;
    const some = (count) => {
      for (let i = 0; i < count; i++) {
        const moving = () => Boolean(info().seatMove || info().arrivalPose?.mount);
        const was = moving();
        step();
        const next = info().group.rotation.y;
        // Walking on the floor turns as quickly as it ever did.
        if (yaw !== null && was && moving()) assert.ok(turnBetween(yaw, next) < 0.6, `${who} ${wait}: snapped ${turnBetween(yaw, next).toFixed(2)}`);
        yaw = next;
      }
    };
    plan([elsewhere(who, [15, 80])]);
    plan([there]);
    for (let i = 0; i < 400 && !info().arrivalPose?.mount; i++) some(1);
    some(wait);
    plan([elsewhere(who, [15, 80])]);
    some(wait);
    plan([there]);
    some(200);
    trace();
    assert.ok(info().furnitureId === "it" && !info().arrivalPose, `${who} ${wait}`);
  }
});

test("someone picked half way off a seat or a step still gets down, and then holds still", () => {
  for (const [name, wait] of [["armchair", 6], ["armchair", 14], ["bed", 3], ["bed", 20]]) {
    const kind = name.split(" ")[0], { ctx, plan, step, info } = scene(kind, 0);
    plan([seated(name)]);
    plan([elsewhere("person_casual", [15, 80])]);
    for (let i = 0; i < wait; i++) step();
    assert.ok(info().seatMove, `${name} is half way`);
    // Picked: the picture's loop only finishes what is under way (camera-render.js).
    for (let i = 0; i < 200 && info().seatMove; i++) ctx.advanceGettingOff(info(), FRAME, true);
    const at = info().group.position.clone();
    assert.ok(!info().seatMove && Math.abs(at.y - 0.02) < 1e-6 && info().walk, `${name} ${wait}: stands at y ${at.y}`);
    assert.equal(ctx.advanceGettingOff(info(), FRAME, true), false);
    assert.ok(info().group.position.distanceTo(at) < 1e-9, "no walking on while picked");
  }
});

// As `setRoom` does it: only what `_holdResidents` kept is carried on.
function rebuild(ctx, world, resident) {
  const previous = ctx._holdResidents();
  disposeObjectTree(ctx.residentRoot, ctx.sharedMaterials, ctx.sharedGeometries);
  ctx.residentRoot.clear();
  ctx.residentVisuals.clear();
  ctx.residentGroups.clear();
  ctx._returnResidents({ id: "a", apartment: { ...world, residents: [resident] } }, previous);
}

// The body frame by frame, from the change of plan until it rests.
function way({ name, who, to, redraw }) {
  const kind = name.split(" ")[0], home = scene(kind, 90, { at: { x: 30, y: 30 } });
  const { ctx, world, plan, step, info } = home;
  // A second piece to go to: the README's chair and bed.
  const other = kind === "bed" ? "armchair" : "bed", [w, d] = SIZES[other];
  const group = ctx._buildFurnitureItem(ctx.houseRoot, other, 0, 0, w * 0.03, d * 0.03, true, false);
  group.position.set(81 / 25, group.position.y, 70 / 25 - 2);
  ctx.furnitureGroups.set("there", { group });
  world.furniture.push({ id: "there", kind: other, room_id: "b", x: 81, y: 70 });
  const pet = who === "cat";
  const first = seated(name, { kind: who, x: 30, y: 30, ...(pet && { activity: kind === "chair" ? "pet_watch_tv" : "nap" }) });
  const then = to === "floor" ? elsewhere(who, [15, 80])
    : { ...first, furniture_id: "there", furniture_kind: other, x: 81, y: 70, activity: pet ? "nap" : other === "bed" ? "sleep" : "sit" };
  plan([first]);
  const frames = [];
  const note = () => {
    const body = info().group;
    frames.push([...body.position.toArray(), body.rotation.x, body.rotation.y]);
  };
  note();
  if (redraw) rebuild(ctx, world, then);
  else plan([then]);
  note();
  for (let i = 0; i < 900 && (info().walk || info().arrivalPose); i++) { step(); note(); }
  assert.ok(!info().walk && !info().arrivalPose, "settles");
  return frames;
}

test("leaving a seat or a bed as the room is drawn again is the same as without it", () => {
  for (const who of ["person_casual", "mori", "cat"]) for (const name of ["chair", "sofa", "sofa nap", "bed"]) for (const to of ["floor", "seat"]) {
    const plain = way({ name, who, to }), drawn = way({ name, who, to, redraw: true }), label = `${who} ${name} to ${to}`;
    assert.equal(drawn.length, plain.length, label);
    drawn.forEach((frame, i) => frame.forEach((value, at) =>
      assert.ok(Math.abs(value - plain[i][at]) < 1e-6, `${label}, frame ${i}: ${frame} instead of ${plain[i]}`)));
  }
});

test("whoever stays is not moved by a redraw, and a moved piece is not climbed off", () => {
  for (const who of ["person_casual", "mori", "cat"]) for (const name of ["chair", "bed"]) {
    const { ctx, world, plan, info } = scene(name), there = seated(name, { kind: who, ...(who === "cat" && { activity: "nap" }) });
    plan([there]);
    const at = info().group.position.clone(), turn = info().group.rotation.clone();
    rebuild(ctx, world, there);
    assert.ok(!info().walk && !info().seatMove && !info().arrivalPose, `${who} ${name} replays nothing`);
    assert.ok(info().group.position.distanceTo(at) < 1e-6 && Math.abs(info().group.rotation.y - turn.y) < 1e-6, `${who} ${name} stays`);
    // The piece is carried off in the same update: nothing to get down from.
    const previous = ctx._holdResidents();
    ctx.furnitureGroups.get("it").group.position.x += 0.5;
    ctx.residentRoot.clear();
    ctx.residentVisuals.clear();
    ctx.residentGroups.clear();
    ctx._returnResidents({ id: "a", apartment: { ...world, residents: [elsewhere(who, [15, 80])] } }, previous);
    assert.ok(!info().seatMove && !info().departPose, `${who} ${name} moved`);
    assert.equal(ctx.residentRoot.children.length, 1);
  }
});

test("a room drawn again while someone is getting onto a seat carries the move on", () => {
  for (const who of ["person_casual", "cat"]) for (const name of ["chair", "bed"]) {
    const activity = who === "cat" ? { activity: name === "bed" ? "nap" : "pet_watch_tv" } : {};
    const { ctx, world, plan, step, trace, info, local } = scene(name), there = seated(name, { kind: who, ...activity });
    plan([elsewhere(who, [15, 80])]);
    plan([there]);
    for (let i = 0; i < 600 && !info().arrivalPose; i++) step();
    assert.ok(info().arrivalPose, `${who} ${name} is on the way on`);
    for (let i = 0; i < 6; i++) step();
    const at = local(info().group.position);
    rebuild(ctx, world, there);
    const moved = local(info().group.position);
    assert.ok(Math.hypot(moved.x - at.x, moved.z - at.z) < 0.02, `${who} ${name} does not jump`);
    trace();
    assert.equal(info().furnitureId, "it");
  }
});

test("with motion reduced the body is simply there", () => {
  const { ctx, plan, info } = scene("bed");
  plan([seated("bed")]);
  plan([elsewhere("person_casual", [15, 80])]);
  ctx.advanceResidentWalk(info(), FRAME, false);
  assert.ok(!info().walk && !info().seatMove && !info().seatPose);
  assert.ok(Math.abs(info().group.position.x + 4 - 4.6) < 0.01 && Math.abs(info().group.position.z + 2 - 3.2) < 0.01);
});

// The cover belongs to one who lies there: not to whoever is still getting on, or getting up.
test("Mori is under its quilt only while lying on the bed or the sofa", () => {
  for (const name of ["bed", "sofa nap"]) for (const redraw of [false, true]) for (const motion of [true, false]) {
    const { ctx, world, plan, info } = scene(name.split(" ")[0]), label = `${name} redraw ${redraw} motion ${motion}`;
    const asleep = seated(name, { kind: "mori" });
    // As the render loop poses and moves a resident, one frame.
    const frame = () => {
      const it = info();
      if (it.walk) ctx.advanceResidentWalk(it, FRAME, motion);
      const posed = it.seatPose ? { ...it, ...it.seatPose } : { walk: it.walk, sleeping: it.sleeping };
      applyCharacterMotion(it.group.userData.rig, { walking: Boolean(posed.walk), sleeping: posed.sleeping,
        arriving: Boolean(it.arrivalPose || it.arrivalTurning), activity: it.activity, motion });
      if (it.arrivalPose && !it.walk && ctx.settleResident(it, FRAME) === 1) it.arrivalPose = it.seatPose = null;
      const lies = it.sleeping && !it.walk && !it.arrivalPose && !it.arrivalTurning && !it.seatMove;
      return { shown: Boolean(it.group.userData.rig.quilt?.visible), lies, moving: Boolean(it.walk || it.arrivalPose) };
    };
    const run = (next) => {
      if (redraw) rebuild(ctx, world, next);
      else plan([next]);
      for (let i = 0; i < 900; i++) {
        const { shown, lies, moving } = frame();
        // The frame in which the arrival ends poses before it settles.
        if (shown !== lies) assert.ok(lies && !shown && !moving, `${label}: ${next.activity}, frame ${i}: shown ${shown}, lying ${lies}`);
        if (!moving && i > 1) return frame().shown;
      }
      throw new Error("never settled");
    };
    plan([elsewhere("mori", [15, 80])]);
    assert.equal(run(asleep), true, `${label}: asleep`);
    assert.equal(run(elsewhere("mori", [15, 80])), false, `${label}: up again`);
  }
});
