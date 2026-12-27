import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree, furnitureRect } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import {
  ROBOT_RADIUS, ROBOT_SPEED, cleaningRooms, roomAt, ROW_SPACING, UNDOCK_SECONDS, dockedPose, planCleaning, planReturn, poseAt, restingPose, robotLayoutKey,
} from "../../custom_components/homelife/frontend/scene/robot-vacuum-path.js";
import { robotBodyPose, sideSpots, syncRobotVacuums, trailStyle, updateRobotVacuumEffects } from "../../custom_components/homelife/frontend/scene/robot-vacuum.js";
import { cleaningRobot, routeAway, routeBeside, updateVacuumPet } from "../../custom_components/homelife/frontend/scene/vacuum-pets.js";
import { vacuumPhase } from "../../custom_components/homelife/frontend/appliance-state.js";
import { shadowRefreshDue } from "../../custom_components/homelife/frontend/render-policy.js";
import { liveStateSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { vacuumControls } from "../../custom_components/homelife/frontend/view/object-info.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { VACUUM_ACTIVITIES, residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";

const SIZES = { robot_vacuum: [14, 14], sofa: [42, 24], table: [31, 26], rug: [40, 33], plant: [16, 16] };

function world(extra = [], { rotation = 0, dock = { x: 20, y: 18 }, width = 4, height = 3 } = {}) {
  const furniture = [{ id: "dock", room_id: "home", kind: "robot_vacuum", x: dock.x, y: dock.y }, ...extra];
  return {
    spaces: [{ id: "home", kind: "living", x: 0, y: 0, width, height }],
    doors: [], openings: [], furniture, furniture_sizes: SIZES, rotations: { dock: rotation }, bindings: {},
  };
}
const SOFA = { id: "sofa", room_id: "home", kind: "sofa", x: 62, y: 50 };
const RUG = { id: "rug", room_id: "home", kind: "rug", x: 50, y: 50 };

function blockedBy(w, pose) {
  const room = w.spaces[0];
  return w.furniture.some((item) => {
    if (item.kind === "rug" || item.id === "dock") return false;
    const rect = furnitureRect(room, SIZES[item.kind], item.x, item.y, w.rotations[item.id]);
    return Math.abs(pose.x - rect.x) < rect.halfWidth + ROBOT_RADIUS - 0.01 && Math.abs(pose.y - rect.y) < rect.halfDepth + ROBOT_RADIUS - 0.01;
  });
}

test("vacuum states are classified like the backend and anything else is null", () => {
  for (const [state, phase] of [["cleaning", "cleaning"], ["returning", "returning"], ["docked", "docked"], ["idle", "idle"], ["paused", "idle"], ["error", "error"]]) {
    assert.equal(vacuumPhase("vacuum", state), phase);
  }
  for (const state of ["unavailable", "unknown", "on", "charging", ""]) assert.equal(vacuumPhase("vacuum", state), null);
  assert.equal(vacuumPhase("switch", "cleaning"), null);
});

test("the robot vacuum is in the catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.appliances.includes("robot_vacuum"));
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("robot_vacuum"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    for (const other of ["charging_station", "fan", "pet_ball"]) assert.notEqual(furnitureIcon("robot_vacuum").innerHTML, furnitureIcon(other).innerHTML);
  } finally { delete globalThis.document; }
  for (const lang of ["en", "ko"]) assert.ok(messages[lang].furniture_robot_vacuum?.trim());
});

test("age of the vacuum state does not make the live state signature change", () => {
  const room = (age) => ({ apartment: { bindings: { "furniture:dock": { state: "cleaning", last_changed: 5, changed_age: age } } } });
  assert.equal(liveStateSignature(room(1)), liveStateSignature(room(90)));
});

test("the plan is deterministic and starts by pulling out of the dock", () => {
  const w = world([SOFA]);
  const a = planCleaning(w, "dock");
  const b = planCleaning(w, "dock");
  assert.deepEqual(a.segments, b.segments);
  assert.equal(a.duration, b.duration);
  const dock = dockedPose(w, "dock");
  const out = {};
  poseAt(a, 0, out);
  assert.ok(Math.hypot(out.x - dock.x, out.y - dock.y) < 0.01);
  poseAt(a, UNDOCK_SECONDS, out);
  assert.ok(Math.hypot(out.x - dock.x, out.y - dock.y) > 0.3, "backed out of the dock");
});

test("while cleaning the robot never enters furniture, stays in the room and drives at a constant speed", () => {
  const w = world([SOFA]);
  const plan = planCleaning(w, "dock");
  const room = w.spaces[0];
  const pose = {};
  let driven = 0;
  let last = null;
  for (let t = 0; t < plan.duration + plan.loopLength; t += 0.1) {
    poseAt(plan, t, pose);
    assert.ok(pose.x > room.x && pose.x < room.x + room.width && pose.y > room.y && pose.y < room.y + room.height);
    assert.ok(!blockedBy(w, pose), `inside furniture at ${t.toFixed(1)}s (${pose.x.toFixed(2)}, ${pose.y.toFixed(2)})`);
    if (last && pose.moving && !pose.turning && last.moving && !last.turning) {
      const speed = Math.hypot(pose.x - last.x, pose.y - last.y) / 0.1;
      assert.ok(speed < ROBOT_SPEED + 0.02, `speed ${speed}`);
      driven += 1;
    }
    last = { ...pose };
  }
  assert.ok(driven > 50);
});

test("rows are about a body diameter apart and cover the free floor, rugs do not block", () => {
  const w = world([RUG]);
  const plan = planCleaning(w, "dock");
  const pose = {};
  const long = plan.segments.filter((seg) => seg.kind === 0 && seg.clean && Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0) > 0.8);
  const rows = (axis, other) => [...new Set(long.filter((seg) => Math.abs(seg[`${axis}1`] - seg[`${axis}0`]) < 1e-9).map((seg) => Math.round(seg[`${axis}0`] * 100) / 100))].sort((p, q) => p - q);
  const lines = [rows("y"), rows("x")].sort((p, q) => q.length - p.length)[0];
  assert.ok(lines.length > 5);
  for (const [i, line] of lines.slice(1).entries()) assert.ok(line - lines[i] <= ROW_SPACING + 0.02, `gap ${line - lines[i]}`);
  let onRug = false;
  for (let t = 0; t < plan.duration; t += 0.1) {
    poseAt(plan, t, pose);
    if (Math.abs(pose.x - 2) < 0.4 && Math.abs(pose.y - 1.5) < 0.3) onRug = true;
  }
  assert.ok(onRug, "drives over the rug");
});

test("the second pattern runs perpendicular and the loop repeats without a jump", () => {
  const w = world([SOFA]);
  const plan = planCleaning(w, "dock");
  assert.ok(plan.loopLength > 20);
  const a = {}, b = {};
  poseAt(plan, plan.preamble + 0.001, a);
  poseAt(plan, plan.preamble + plan.loopLength + 0.001, b);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.05, "the loop closes on itself");
  const heading = (t0, t1) => {
    const seen = { x: 0, y: 0 };
    for (let t = t0; t < t1; t += 0.2) {
      poseAt(plan, t, a);
      poseAt(plan, t + 0.1, b);
      if (a.cleaning && b.cleaning) { seen.x += Math.abs(b.x - a.x); seen.y += Math.abs(b.y - a.y); }
    }
    return seen;
  };
  const first = heading(plan.preamble * 0.6, plan.preamble);
  const second = heading(plan.preamble + 1, plan.preamble + plan.loopLength * 0.4);
  assert.ok(first.x > first.y !== second.x > second.y, "rows change direction");
  // Poses after a long time are the same as one loop later.
  poseAt(plan, plan.preamble + 10, a);
  poseAt(plan, plan.preamble + 10 + plan.loopLength * 3, b);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6);
});

test("returning routes around furniture, turns and backs into the dock", () => {
  const w = world([SOFA]);
  const plan = planReturn(w, "dock", { from: { x: 3.4, y: 2.3, yaw: 0 } });
  const dock = dockedPose(w, "dock");
  const pose = {};
  poseAt(plan, plan.duration + 5, pose);
  assert.ok(pose.finished);
  assert.ok(Math.hypot(pose.x - dock.x, pose.y - dock.y) < 0.01);
  assert.ok(Math.abs(Math.atan2(Math.sin(pose.yaw - dock.yaw), Math.cos(pose.yaw - dock.yaw))) < 0.01);
  for (let t = 0; t < plan.duration; t += 0.1) { poseAt(plan, t, pose); assert.ok(!blockedBy(w, pose)); }
  const fresh = planReturn(w, "dock");
  assert.ok(fresh.duration > 1);
});

test("a dock facing a wall still finds a free front and a rotated layout changes the key", () => {
  const w = world([], { rotation: 180, dock: { x: 20, y: 90 } });
  const plan = planCleaning(w, "dock");
  assert.ok(plan && plan.duration > 10);
  assert.notEqual(robotLayoutKey(w, "dock"), robotLayoutKey(world([SOFA]), "dock"));
  assert.equal(planCleaning(w, "missing"), null);
});

test("a dock tucked into a corner does not stop the robot cleaning the rest of the room", () => {
  const w = world([SOFA], { dock: { x: 15, y: 15 }, width: 3 });
  const plan = planCleaning(w, "dock");
  assert.ok(plan.duration > 60 && plan.loopLength > 30, `${plan.duration} ${plan.loopLength}`);
  const pose = {};
  for (let t = 0; t < plan.duration; t += 0.1) { poseAt(plan, t, pose); assert.ok(!blockedBy(w, pose)); }
});

test("reduced motion shows a fixed spot away from the dock", () => {
  const w = world([SOFA]);
  const plan = planCleaning(w, "dock");
  const a = restingPose(plan, {}), b = restingPose(plan, {});
  assert.deepEqual(a, b);
  assert.equal(a.moving, false);
  const dock = dockedPose(w, "dock");
  assert.ok(Math.hypot(a.x - dock.x, a.y - dock.y) > 0.3);
});

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = () => new THREE.MeshStandardMaterial();
  ctx.kit = { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), matStainless: mat(), texBlob: new THREE.Texture() };
  ctx.pool = pool;
  ctx.quality = "balanced";
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = pool.sharedMaterials;
  ctx.pulseFX = [];
  for (const m of Object.values(ctx.kit)) if (m.isMaterial) ctx.sharedMaterials.add(m);
  return ctx;
}

function scene(w, binding) {
  const ctx = context();
  const group = new THREE.Group();
  const room = w.spaces[0];
  const dock = dockedPose(w, "dock");
  ctx.worldOrigin = { cx: 0, cz: 0 };
  group.position.set(dock.x, 0, dock.y);
  group.rotation.y = -(w.rotations.dock * Math.PI) / 180;
  const built = buildFurnitureModel(ctx, group, "robot_vacuum", 0.42, 0.42, { lit: true, ghost: false });
  group.userData.liveTarget = built.liveTarget;
  ctx.furnitureGroups = new Map([["dock", { group }]]);
  w.bindings = binding ? { "furniture:dock": binding } : {};
  return { ctx, group, room, ctl: group.userData.robotVacuum };
}
const world2 = () => world([SOFA]);
const bodyYaw = (group, ctl) => { group.updateWorldMatrix(true, true); const f = new THREE.Vector3(0, 0, 1).transformDirection(ctl.body.matrixWorld); return Math.atan2(f.x, f.z); };
const bodyWorld = (group, ctl) => { group.updateWorldMatrix(true, false); return ctl.body.getWorldPosition(new THREE.Vector3()); };

test("docked shows the body on the dock with a pulsing dock light, and the dock never moves", () => {
  const w = world2();
  const { ctx, group, ctl } = scene(w, { domain: "vacuum", state: "docked", last_changed: 1, changed_age: 5 });
  const before = group.position.clone();
  syncRobotVacuums(ctx, w, {}, 10_000);
  updateRobotVacuumEffects(ctx, 1, true, 10_000);
  const at = bodyWorld(group, ctl);
  assert.ok(Math.hypot(at.x - group.position.x, at.z - group.position.z) < 0.01);
  assert.ok(ctx.pulseFX.some((fx) => fx.active));
  assert.equal(ctx.robotVacuumMoving, false);
  assert.ok(group.position.equals(before));
});

test("cleaning moves the body, spins the brushes, reports moving and leaves a fading sheen", () => {
  const w = world2();
  const { ctx, group, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  syncRobotVacuums(ctx, w, {}, 0);
  const spots = new Set();
  let moving = false;
  for (let t = 3; t < 40; t += 0.05) {
    updateRobotVacuumEffects(ctx, t, true, t * 1000);
    const at = bodyWorld(group, ctl);
    spots.add(`${at.x.toFixed(1)},${at.z.toFixed(1)}`);
    moving ||= ctx.robotVacuumMoving;
  }
  assert.ok(spots.size > 10);
  assert.ok(moving);
  assert.notEqual(ctl.brushes[0].rotation.y, 0.35);
  assert.ok(ctl.trail.some((slot) => slot.mesh.visible && slot.mat.opacity > 0));
  assert.equal(ctl.trail.length, 24, "a fixed pool");
  const old = ctl.trail.map((slot) => slot.mesh);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "paused", last_changed: 2, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 40_000);
  updateRobotVacuumEffects(ctx, 80, true, 80_000);
  assert.ok(ctl.trail.every((slot) => !slot.mesh.visible), "the sheen fades away");
  assert.deepEqual(ctl.trail.map((slot) => slot.mesh), old);
  assert.equal(ctx.pulseFX.some((fx) => fx.active), false);
});

test("a fresh load joins the path where the elapsed time puts it, the same for every client", () => {
  const w = world2();
  const a = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 45 });
  syncRobotVacuums(a.ctx, w, {}, 100_000);
  updateRobotVacuumEffects(a.ctx, 1, true, 100_000);
  const b = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 45 });
  syncRobotVacuums(b.ctx, w, {}, 500_000);
  updateRobotVacuumEffects(b.ctx, 1, true, 500_000);
  const pa = bodyWorld(a.group, a.ctl), pb = bodyWorld(b.group, b.ctl);
  assert.ok(pa.distanceTo(pb) < 0.001);
  assert.ok(Math.hypot(pa.x - a.group.position.x, pa.z - a.group.position.z) > 0.3);
});

test("pausing stops where it is; error jiggles and blinks; the way home ends on the dock", () => {
  const w = world2();
  const { ctx, group, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  syncRobotVacuums(ctx, w, {}, 0);
  updateRobotVacuumEffects(ctx, 20, true, 20_000);
  const spot = bodyWorld(group, ctl);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "paused", last_changed: 2, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 20_000);
  updateRobotVacuumEffects(ctx, 30, true, 30_000);
  assert.ok(bodyWorld(group, ctl).distanceTo(spot) < 0.01);
  assert.equal(ctx.robotVacuumMoving, false);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "error", last_changed: 3, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 30_000);
  const yaws = new Set();
  for (let t = 31; t < 32; t += 0.05) { updateRobotVacuumEffects(ctx, t, true, t * 1000); yaws.add(bodyYaw(group, ctl).toFixed(3)); }
  assert.ok(yaws.size > 5, "jiggles");
  assert.equal(ctx.robotVacuumMoving, true);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "returning", last_changed: 4, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 40_000);
  updateRobotVacuumEffects(ctx, 41, true, 41_000);
  assert.equal(ctx.robotVacuumMoving, true);
  updateRobotVacuumEffects(ctx, 400, true, 400_000);
  const home = bodyWorld(group, ctl);
  assert.ok(Math.hypot(home.x - group.position.x, home.z - group.position.z) < 0.02);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "docked", last_changed: 5, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 401_000);
  updateRobotVacuumEffects(ctx, 402, true, 402_000);
  assert.ok(ctx.pulseFX.some((fx) => fx.active));
});

test("reduced motion shows static poses: cleaning at a free spot, docked on the dock", () => {
  const w = world2();
  const { ctx, group, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 3 });
  syncRobotVacuums(ctx, w, {}, 3000);
  updateRobotVacuumEffects(ctx, 0, false, 3000);
  const first = bodyWorld(group, ctl);
  updateRobotVacuumEffects(ctx, 0, false, 90_000);
  assert.ok(bodyWorld(group, ctl).distanceTo(first) < 1e-9);
  assert.ok(Math.hypot(first.x - group.position.x, first.z - group.position.z) > 0.3);
  assert.equal(ctx.robotVacuumMoving, false);
  assert.equal(ctl.brushes[0].rotation.y, 0.35);
  assert.ok(ctl.trail.every((slot) => !slot.mesh.visible));
});

test("an unbound or unavailable robot waits on the dock without a light", () => {
  const w = world2();
  const { ctx, group, ctl } = scene(w, null);
  syncRobotVacuums(ctx, w, {}, 0);
  updateRobotVacuumEffects(ctx, 1, true, 1000);
  const at = bodyWorld(group, ctl);
  assert.ok(Math.hypot(at.x - group.position.x, at.z - group.position.z) < 0.01);
  assert.equal(ctl.led.emissiveIntensity, 0);
  assert.equal(ctx.pulseFX.some((fx) => fx.active), false);
});

test("the moving robot keeps the shadow refreshing and a stop gets one last refresh", () => {
  const base = { enabled: true, now: 100, lastRefresh: 0 };
  assert.equal(shadowRefreshDue({ ...base, moving: true, wasMoving: false }), true);
  assert.equal(shadowRefreshDue({ ...base, moving: false, wasMoving: true }), true);
  assert.equal(shadowRefreshDue({ ...base, moving: false, wasMoving: false }), false);
});

test("removing the object disposes every mesh and material it built", () => {
  const w = world2();
  const { ctx, group } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  const disposed = new Set();
  group.traverse((obj) => {
    obj.geometry?.addEventListener("dispose", () => disposed.add(obj.geometry));
    for (const m of [].concat(obj.material ?? [])) m.addEventListener("dispose", () => disposed.add(m));
  });
  disposeObjectTree(group, ctx.sharedMaterials, ctx.sharedGeometries);
  const trailMats = group.userData.robotVacuum.trail.map((slot) => slot.mat);
  for (const mat of trailMats) assert.ok(disposed.has(mat));
  assert.ok(disposed.has(group.userData.robotVacuum.led));
});

test("a mopping robot leaves a darker wet trail that fades more slowly", () => {
  const dry = trailStyle(false), wet = trailStyle(true);
  assert.ok(wet.fade > dry.fade);
  assert.notEqual(wet.color, dry.color);
  assert.ok(new THREE.Color(wet.color).getHSL({}).l < new THREE.Color(dry.color).getHSL({}).l);
  const run = (mopping) => {
    const w = world2();
    const { ctx, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0, mopping });
    syncRobotVacuums(ctx, w, {}, 0);
    assert.equal(ctl.mopping, mopping);
    for (let t = 3; t < 30; t += 0.05) updateRobotVacuumEffects(ctx, t, true, t * 1000);
    // It stops; 5 seconds after the last drop the trail still shows only when it is wet.
    w.bindings["furniture:dock"] = { domain: "vacuum", state: "paused", last_changed: 2, changed_age: 0, mopping };
    syncRobotVacuums(ctx, w, {}, 30_000);
    updateRobotVacuumEffects(ctx, 35, true, 35_000);
    return ctl.trail.filter((slot) => slot.mesh.visible).length;
  };
  assert.equal(run(false), 0);
  assert.ok(run(true) > 0);
  // A change of mopping alone re-syncs the robot, and it shows in the live signature.
  const room = (mopping) => ({ apartment: { bindings: { "furniture:dock": { state: "cleaning", last_changed: 5, mopping } } } });
  assert.notEqual(liveStateSignature(room(true)), liveStateSignature(room(false)));
});

test("a dog and a helper go to where the body is now, beside it and facing it", () => {
  const w = world2();
  const { ctx, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  assert.equal(robotBodyPose(ctl, 0, {}), false, "not synced yet");
  syncRobotVacuums(ctx, w, {}, 0);
  const a = {}, b = {};
  assert.ok(robotBodyPose(ctl, 20_000, a));
  assert.ok(robotBodyPose(ctl, 20_000, b));
  assert.deepEqual(a, b);
  const plan = planCleaning(w, "dock");
  const expected = poseAt(plan, 20, {});
  assert.ok(Math.hypot(a.x - expected.x, a.y - expected.y) < 1e-6);
  const later = {};
  robotBodyPose(ctl, 35_000, later);
  assert.ok(Math.hypot(later.x - a.x, later.y - a.y) > 0.1, "it moves along its path");
  const spots = sideSpots(a, { x: a.x + 3, y: a.y }, 0.45);
  assert.equal(spots.length, 8);
  for (const spot of spots) {
    assert.ok(Math.abs(Math.hypot(spot.x - a.x, spot.y - a.y) - 0.45) < 1e-9);
    assert.ok(Math.abs(Math.sin(spot.yaw) * 0.45 - (a.x - spot.x)) < 1e-9, "looking at the body");
  }
  assert.ok(spots[0].x > a.x, "the nearest side to where they come from first");
  // A robot that stopped in an error is where it stopped; a docked one is on the dock.
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "error", last_changed: 2, changed_age: 10 };
  syncRobotVacuums(ctx, w, {}, 40_000);
  const held = {};
  robotBodyPose(ctl, 50_000, held);
  const again = {};
  robotBodyPose(ctl, 90_000, again);
  assert.deepEqual(held, again);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "docked", last_changed: 3, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 100_000);
  const home = {};
  robotBodyPose(ctl, 100_000, home);
  assert.ok(Math.hypot(home.x - dockedPose(w, "dock").x, home.y - dockedPose(w, "dock").y) < 1e-9);
});

// A renderer with a cleaning robot and one resident, on a clock the test drives.
function petScene(w, member, binding = { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 }) {
  const made = scene(w, binding);
  const { ctx } = made;
  Object.assign(ctx, {
    residentRoot: new THREE.Group(), houseRoot: new THREE.Group(), residentGroups: new Map(), residentVisuals: new Map(),
    spacesById: new Map(w.spaces.map((space) => [space.id, space])), animatedTails: [], renderer: { shadowMap: {} },
  });
  ctx._buildCharacterGroup = (_kind, _color, x, z, _sitting, sleeping, _book, parent) => {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    parent.add(group);
    return { group, baseY: 0, baseScale: 1, sleeping, sleepTilt: 0, labelHeight: 0.48 };
  };
  w.residents = [{ id: "pet", color: "#fff", current_room_id: "home", x: 50, y: 50, ...member }];
  const show = () => ctx.setResidents({ id: "home", apartment: w });
  const step = (ms, dt, motion = true) => {
    const info = ctx.residentGroups.get("pet");
    updateVacuumPet(ctx, "pet", info, ms, motion, ms);
    if (info.walk) ctx.advanceResidentWalk(info, dt, motion);
    return info;
  };
  return { ...made, show, step };
}
const at = (info) => ({ x: info.group.position.x, y: info.group.position.z });
const between = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const CHASE = { kind: "dog", activity: "chase_vacuum", furniture_id: "dock", furniture_kind: "robot_vacuum" };
const FLEE = { kind: "cat", activity: "flee_vacuum", furniture_id: null, furniture_kind: null, x: 85, y: 85 };

function atClock(ms, run) {
  const real = Date.now;
  Date.now = () => ms;
  try { return run(); } finally { Date.now = real; }
}

test("a dog keeps up with the robot as it drives, without a new server plan", () => {
  const w = world2();
  const { ctx, ctl, show, step } = petScene(w, CHASE);
  syncRobotVacuums(ctx, w, {}, 0);
  atClock(5000, show);
  const body = {};
  const visited = [];
  let near = 0, total = 0;
  for (let ms = 5000; ms < 125_000; ms += 50) {
    const info = step(ms, 0.05);
    assert.ok(robotBodyPose(ctl, ms, body));
    if (ms < 12_000) continue;
    total += 1;
    if (between(at(info), body) < 1.2) near += 1;
    if (!visited.some((spot) => between(spot, at(info)) < 1)) visited.push(at(info));
    assert.ok(!blockedBy({ ...w, furniture: [SOFA] }, at(info)), "never inside furniture");
  }
  assert.ok(near / total > 0.9, `${near}/${total}`);
  assert.ok(visited.length >= 3, "it goes round the room with the robot");
});

test("a dog beside the robot looks at the body, not at the dock", () => {
  const w = world2();
  const { ctx, ctl, show, step } = petScene(w, CHASE);
  syncRobotVacuums(ctx, w, {}, 0);
  const still = (ms) => atClock(ms, () => { ctx.residentVisuals.clear(); show(); return ctx.residentGroups.get("pet"); });
  const info = still(30_000);
  const body = {};
  robotBodyPose(ctl, 30_000, body);
  const goal = info.walk?.goal ?? at(info);
  assert.ok(Math.abs(Math.sin(info.finalRotation - Math.atan2(body.x - goal.x, body.y - goal.y))) < 1e-6);
  // It turns after the robot while it stands.
  const after = step(30_000, 0);
  assert.ok(Math.cos(after.finalRotation - Math.atan2(body.x - goal.x, body.y - goal.y)) > 0.999);
});

test("a cat takes the corner farthest from the body, not from the dock, and moves on when it comes near", () => {
  const w = world([], { width: 5, height: 5 });
  const { ctx, ctl, show, step } = petScene(w, FLEE);
  syncRobotVacuums(ctx, w, {}, 0);
  const plan = planCleaning(w, "dock");
  // A moment when the robot is in the corner opposite its dock, where the server sends the cat.
  const body = {};
  let ms = 0;
  while (ms < plan.duration * 1000) {
    robotBodyPose(ctl, ms, body);
    if (between(body, { x: 4.25, y: 4.25 }) < 0.8) break;
    ms += 100;
  }
  assert.ok(ms < plan.duration * 1000);
  atClock(ms, show);
  const spot = at(ctx.residentGroups.get("pet"));
  const corners = [0.75, 4.25].flatMap((x) => [0.75, 4.25].map((y) => between({ x, y }, body)));
  assert.ok(between(spot, body) > Math.max(...corners) - 0.4, "the farthest corner it can stand in");
  let moves = 0, close = 0, total = 0, last = spot;
  for (let t = ms; t < ms + 240_000; t += 50) {
    const info = step(t, 0.05);
    robotBodyPose(ctl, t, body);
    total += 1;
    if (between(at(info), body) < 0.8) close += 1;
    if (!info.walk && between(at(info), last) > 1) { moves += 1; last = at(info); }
  }
  assert.ok(moves > 0, "it does not stay where the robot comes");
  assert.ok(close / total < 0.05, `${close}/${total}`);
});

test("a cat stays put while the robot is far away or no longer cleaning", () => {
  const w = world([], { width: 5, height: 5 });
  const { ctx, ctl, show, step } = petScene(w, FLEE);
  syncRobotVacuums(ctx, w, {}, 0);
  atClock(3000, show);
  const info = ctx.residentGroups.get("pet");
  const spot = at(info);
  assert.ok(between(spot, { x: 4.25, y: 4.25 }) < 0.3);
  step(3000, 0.05);
  assert.equal(info.walk, null);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "docked", last_changed: 2, changed_age: 0 };
  assert.equal(cleaningRobot(ctx, w, "home"), null);
  ctl.dock = { x: spot.x, y: spot.y, yaw: 0 };
  step(9000, 0.05);
  assert.deepEqual(at(info), spot);
});

test("with reduced motion the pets are placed by the still robot", () => {
  const w = world2();
  const still = restingPose(planCleaning(w, "dock"), {});
  const { ctx, ctl, show, step } = petScene(w, CHASE);
  syncRobotVacuums(ctx, w, {}, 0);
  const body = {};
  robotBodyPose(ctl, 70_000, body, false);
  assert.ok(between(body, still) < 1e-9);
  atClock(70_000, show);
  const dog = step(70_000, 0, false);
  assert.equal(dog.walk, null);
  assert.ok(Math.abs(between(at(dog), still)) < 0.95 && between(at(dog), still) >= 0.42);
});

test("a person standing in the way does not freeze a pet mid-walk", () => {
  for (const pet of [CHASE, FLEE]) {
    const w = world2();
    const { ctx, show, step } = petScene(w, pet);
    w.residents.push({ id: "person", kind: "person_casual", color: "#fff", activity: "rest", current_room_id: "home", x: 30, y: 80 });
    w.residents.push({ id: "other", kind: "cat", color: "#fff", activity: "rest", current_room_id: "home", x: 15, y: 50 });
    syncRobotVacuums(ctx, w, {}, 0);
    atClock(5000, show);
    let held = 0, longest = 0, last = null;
    for (let ms = 5000; ms < 305_000; ms += 50) {
      const info = step(ms, 0.05);
      held = info.walk && last && between(at(info), last) < 1e-4 ? held + 50 : 0;
      longest = Math.max(longest, held);
      last = at(info);
    }
    assert.ok(longest <= 2500, `${pet.activity} stood in a walk for ${longest} ms`);
  }
});

test("the first way out goes round the robot, and a pet in a doorway still finds one", () => {
  const w = world([], { width: 5 });
  const { ctx, ctl, show } = petScene(w, { ...FLEE, x: 20, y: 80 });
  w.residents[0].activity = "rest";
  syncRobotVacuums(ctx, w, {}, 0);
  show();
  Object.assign(ctl, { mode: "hold", hold: { x: 1.6, y: 1.9, yaw: 0 } });
  w.residents[0] = { ...w.residents[0], activity: "flee_vacuum", x: 85, y: 85 };
  const start = at(ctx.residentGroups.get("pet"));
  show();
  const { points } = ctx.residentGroups.get("pet").walk;
  let previous = start;
  for (const point of points) {
    for (let i = 0; i <= 20; i++) {
      const on = { x: previous.x + (point.x - previous.x) * i / 20, y: previous.y + (point.y - previous.y) * i / 20 };
      assert.ok(between(on, ctl.hold) > 0.4, JSON.stringify(points));
    }
    previous = point;
  }
  const two = world([], { width: 4 });
  two.spaces.push({ id: "next", kind: "living", x: 4, y: 0, width: 4, height: 3 });
  two.doors = [{ x: 4, y: 1.5, axis: "vertical", rooms: ["home", "next"] }];
  assert.ok(routeAway(two, two.spaces[0], { x: 3.9, y: 1.5, roomId: "home" }, { x: 1, y: 1 }, { radius: 0.24 }));
});

test("a spot beside the body is really beside it and the way out goes round it", () => {
  const w = world([]);
  const space = w.spaces[0];
  const options = { radius: 0.24 };
  const body = { x: 2, y: 1.5, yaw: 0 };
  const from = { x: 2, y: 2.6, roomId: "home" };
  const end = routeBeside(w, space, from, body, options, true).at(-1);
  assert.ok(Math.abs(between(end, body) - 0.5) < 0.02);
  assert.ok(end.y <= body.y + 0.11, "not in front of a robot driving towards +y");
  // Another resident on that spot: a different one.
  const other = routeBeside(w, space, from, body, { ...options, reserved: [{ ...end, radius: 0.24 }] }, true).at(-1);
  assert.ok(between(other, end) > 0.4);
  const path = routeAway(w, space, { x: 2, y: 2.1, roomId: "home" }, { x: 2, y: 1.5 }, options);
  assert.ok(path.every((point) => between(point, { x: 2, y: 1.5 }) > 0.4));
});

test("the vacuum reactions have thoughts, labels and strings in both languages", () => {
  assert.deepEqual([...VACUUM_ACTIVITIES].sort(), ["chase_vacuum", "flee_vacuum", "vacuum_help"]);
  for (const lang of ["en", "ko"]) {
    for (const key of VACUUM_ACTIVITIES) {
      for (const prefix of ["act", "emotion", "thought"]) assert.ok(messages[lang][`${prefix}_${key}`]?.trim(), `${lang}.${prefix}_${key}`);
    }
  }
  for (const activity of VACUUM_ACTIVITIES) {
    assert.equal(residentThought({ activity }), activity);
    assert.equal(residentActivityKey({ activity }), `act_${activity}`);
  }
  // Keeping away on a cat tree is not "looking out from the top".
  assert.equal(residentThought({ activity: "flee_vacuum", cat_tree_step: "perch" }), "flee_vacuum");
});

test("the vacuum reaction poses differ from standing, even without motion", () => {
  const person = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] });
  const stand = person();
  applyCharacterMotion(stand, { activity: "rest", motion: false });
  const help = person();
  applyCharacterMotion(help, { activity: "vacuum_help", motion: false });
  assert.ok(help.head.rotation.x > stand.head.rotation.x);
  assert.notEqual(help.legs[0].rotation.x, stand.legs[0].rotation.x);
  assert.notEqual(help.arms[1].rotation.x, stand.arms[1].rotation.x);
  const pet = () => {
    const head = new THREE.Group();
    return {
      pet: true, arms: [], eyes: [], head: null,
      legs: [0, 1, 2, 3].map(() => new THREE.Group()),
      petPose: { body: new THREE.Group(), head, tailPivot: new THREE.Group(), tuckedTail: new THREE.Group(), fox: false },
    };
  };
  const rest = pet(), flee = pet(), chase = pet(), ball = pet();
  applyCharacterMotion(rest, { activity: "rest", motion: false });
  applyCharacterMotion(flee, { activity: "flee_vacuum", motion: false });
  applyCharacterMotion(chase, { activity: "chase_vacuum", motion: false });
  applyCharacterMotion(ball, { activity: "play", ballStep: "chase", motion: false });
  assert.ok(flee.petPose.body.position.y < rest.petPose.body.position.y);
  assert.ok(flee.petPose.head.rotation.x > rest.petPose.head.rotation.x);
  // A dog runs only on the way (companion-motion.test.mjs); beside the robot it stands and watches.
  assert.ok(Math.abs(chase.legs[0].rotation.x) < 0.1 && Math.abs(ball.legs[0].rotation.x) > 0.5);
  assert.ok(chase.petPose.head.rotation.x > rest.petPose.head.rotation.x);
});

// Home (dock) - kitchen - bath in a row, and a closed-off store without a door.
function house(extra = []) {
  const w = world([SOFA, { id: "table", room_id: "kitchen", kind: "table", x: 50, y: 60 }, ...extra]);
  w.spaces.push({ id: "kitchen", kind: "kitchen", x: 4, y: 0, width: 3, height: 3 },
    { id: "bath", kind: "bathroom", x: 7, y: 0, width: 2, height: 3 }, { id: "store", kind: "bedroom", x: 0, y: 3, width: 3, height: 2 });
  w.doors = [{ rooms: ["home", "kitchen"], x: 4, y: 0.6, axis: "vertical" }];
  w.openings = [{ id: "o", kind: "door", room_id: "kitchen", side: "east", offset: 1 }];
  return w;
}
function sweep(w, plan, from = 0, to = plan.duration) {
  const pose = {}, rooms = new Set();
  let last = null;
  for (let t = from; t < to; t += 0.1) {
    poseAt(plan, t, pose);
    const room = roomAt(w, pose);
    assert.ok(room, "inside the house");
    if (pose.cleaning) rooms.add(room.id);
    if (last) {
      assert.ok(Math.hypot(pose.x - last.x, pose.y - last.y) < ROBOT_SPEED * 0.1 + 1e-6, "no jump");
      if (last.room !== room.id) {
        const door = [[4, 0.6], [7, 1.5]].find(([x]) => Math.abs(pose.x - x) < 0.05);
        assert.ok(door && Math.abs(pose.y - door[1]) < 0.34 - ROBOT_RADIUS, `through a door at ${pose.x},${pose.y}`);
      }
    }
    for (const item of w.furniture) {
      if (item.id === "dock") continue;
      const rect = furnitureRect(w.spaces.find(({ id }) => id === item.room_id), SIZES[item.kind], item.x, item.y, 0);
      assert.ok(Math.abs(pose.x - rect.x) > rect.halfWidth + ROBOT_RADIUS - 0.01 || Math.abs(pose.y - rect.y) > rect.halfDepth + ROBOT_RADIUS - 0.01, item.id);
    }
    last = { x: pose.x, y: pose.y, room: room.id };
  }
  return rooms;
}

test("the robot cleans every room it can reach, through the doors, and loops without a jump", () => {
  const w = house();
  assert.deepEqual(cleaningRooms(w, "home", "home"), ["home", "kitchen", "bath"]);
  const plan = planCleaning(w, "dock");
  assert.deepEqual([...sweep(w, plan, 0, plan.preamble)], ["home", "kitchen", "bath"], "the dock's room first");
  assert.deepEqual([...sweep(w, plan, plan.preamble, plan.duration + 5)].sort(), ["bath", "home", "kitchen"]);
  assert.deepEqual(planCleaning(w, "dock"), plan);
});

test("rooms mapped in HA limit the cleaning; the others are only driven through", () => {
  const w = house();
  assert.deepEqual(cleaningRooms(w, "home", "home", ["bath"]), ["home", "bath"]);
  const plan = planCleaning(w, "dock", { allowed: ["bath"] });
  assert.deepEqual([...sweep(w, plan)].sort(), ["bath", "home"]);
  assert.notEqual(robotLayoutKey(w, "dock", null, ["bath"]), robotLayoutKey(w, "dock", null));
  const moved = house();
  moved.doors[0].y = 1.6;
  assert.notEqual(robotLayoutKey(moved, "dock"), robotLayoutKey(w, "dock"));
});

test("a room blocked by furniture is left out", () => {
  const w = house();
  w.furniture_sizes = { ...SIZES, wall: [30, 100] };
  w.furniture.push({ id: "wall", room_id: "bath", kind: "wall", x: 12, y: 50 });
  const plan = planCleaning(w, "dock");
  const pose = {};
  for (let t = 0; t < plan.duration; t += 0.2) { poseAt(plan, t, pose); assert.notEqual(roomAt(w, pose)?.id, "bath"); }
});

test("the way home and a resumed clean lead back through the doors, even from a doorway", () => {
  const w = house();
  const dock = dockedPose(w, "dock");
  for (const from of [{ x: 8.4, y: 2.4, yaw: 1 }, { x: 4, y: 0.6, yaw: 0 }]) {
    const home = planReturn(w, "dock", { from });
    sweep(w, home);
    const end = poseAt(home, home.duration, {});
    assert.ok(Math.hypot(end.x - dock.x, end.y - dock.y) < 1e-6);
    const resumed = planCleaning(w, "dock", { from });
    assert.ok(Math.hypot(resumed.segments[0].x0 - from.x, resumed.segments[0].y0 - from.y) < 1e-6);
    assert.deepEqual([...sweep(w, resumed)].sort(), ["bath", "home", "kitchen"]);
  }
});

test("a pet does not leave its room after a robot that went to clean another one", () => {
  const w = house();
  const { ctx, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  syncRobotVacuums(ctx, w, {}, 0);
  let away = 0;
  const pose = {};
  while (roomAt(w, poseAt(ctl.plan, away, pose)).id !== "kitchen" || pose.x < 4.5) away += 1;
  ctx.routingWorld = w;
  ctx.spacesById = new Map(w.spaces.map((space) => [space.id, space]));
  ctx.residentGroups = new Map();
  for (const vacuumPet of ["chase", "flee"]) {
    const info = { vacuumPet, vacuumRoomId: "home", vacuumCheckAt: 0, currentRoomId: "home", routeOptions: { radius: 0.24 }, group: new THREE.Group() };
    info.group.position.set(3.5, 0, 0.6);
    updateVacuumPet(ctx, "pet", info, 1000, true, away * 1000);
    assert.equal(info.walk, undefined);
  }
});

test("vacuum controls follow what the vacuum supports and what it is doing", () => {
  const binding = (state, actions = ["start", "pause", "return"]) => ({ domain: "vacuum", state, actions });
  assert.deepEqual(vacuumControls(binding("docked")), { start: true, pause: false, return: false });
  assert.deepEqual(vacuumControls(binding("cleaning")), { start: false, pause: true, return: true });
  assert.deepEqual(vacuumControls(binding("returning")), { start: true, pause: true, return: false });
  assert.deepEqual(vacuumControls(binding("error", ["start"])), { start: true });
  assert.equal(vacuumControls(binding("unavailable", [])), null);
  assert.equal(vacuumControls({ domain: "switch", state: "on" }), null);
  for (const language of Object.keys(messages)) {
    for (const key of ["vacuumStart", "vacuumPause", "vacuumReturn", "docked", "unsupported_action"]) assert.ok(messages[language][key], `${language} ${key}`);
  }
});

test("a room is entered beside its door even when the middle is cut off", () => {
  const w = house();
  w.furniture_sizes = { ...SIZES, counter: [80, 16] };
  w.furniture = w.furniture.filter(({ id }) => id !== "table");
  for (const y of [40, 45, 50]) {
    const at = { ...w, furniture: [...w.furniture, { id: "counter", room_id: "kitchen", kind: "counter", x: 50, y }] };
    at.furniture_sizes = w.furniture_sizes;
    const pose = {}, rooms = new Set(), plan = planCleaning(at, "dock");
    for (let t = 0; t < plan.duration; t += 0.2) rooms.add(roomAt(at, poseAt(plan, t, pose)).id);
    assert.ok(rooms.has("kitchen"), `counter at ${y}`);
  }
});

test("without a way home there is no path through the wall", () => {
  const w = house();
  const from = { x: 6, y: 2.5, yaw: 0 };
  w.doors = [];
  assert.equal(planReturn(w, "dock", { from }), null);
  const gone = { ...w, spaces: w.spaces.filter(({ id }) => id !== "kitchen") };
  assert.equal(planReturn(gone, "dock", { from }), null);
  assert.deepEqual(planCleaning(gone, "dock", { from }), planCleaning(gone, "dock"));
  const stay = planCleaning(w, "dock", { from });
  assert.ok(!sweep(w, stay).has("home"), "cut off, it keeps to the rooms it can reach");
});

test("pausing and starting again right beside the dock, or under new furniture, still cleans", () => {
  const w = house();
  const fresh = planCleaning(w, "dock");
  for (const seconds of [0, 0.3, 0.5, 1, 1.3, 1.5, 3]) {
    const { x, y, yaw } = poseAt(fresh, seconds, {});
    const plan = planCleaning(w, "dock", { from: { x, y, yaw } });
    assert.ok(plan.loopLength > 60, `after ${seconds}s`);
    assert.ok(planReturn(w, "dock", { from: { x, y, yaw } }));
  }
  const covered = planCleaning(w, "dock", { from: { x: 2.3, y: 1.2, yaw: 0 } });
  assert.ok(covered.loopLength > 60);
});

// Put the bound vacuum in a state at a time and draw that moment.
function enter(ctx, w, state, at) {
  if (state) w.bindings["furniture:dock"] = { domain: "vacuum", state, last_changed: at, changed_age: 0 };
  else delete w.bindings["furniture:dock"];
  syncRobotVacuums(ctx, w, {}, at * 1000);
  updateRobotVacuumEffects(ctx, at, true, at * 1000);
}

test("the body and its trail stay true discs at the right place on a turned, squeezed dock", () => {
  for (const rotation of [0, 90, 180, 270]) {
    const w = world([SOFA], { rotation });
    const { ctx, group, ctl } = scene(w, null);
    group.scale.set(0.6, 1, 0.8);
    const check = (node, x, z, label) => {
      group.updateWorldMatrix(true, true);
      const at = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
      assert.ok(Math.hypot(at.x - x, at.z - z) < 1e-4, `${label}: place`);
      const [ax, , az] = [0, 1, 2].map((i) => new THREE.Vector3().setFromMatrixColumn(node.matrixWorld, i));
      assert.ok(Math.abs(ax.length() - 1) < 1e-4 && Math.abs(az.length() - 1) < 1e-4 && Math.abs(ax.dot(az)) < 1e-4, `${label}: shape`);
    };
    enter(ctx, w, "docked", 0);
    check(ctl.body, group.position.x, group.position.z, `docked at ${rotation}`);
    enter(ctx, w, "cleaning", 1);
    const pose = {};
    for (const t of [4, 21, 56]) {
      updateRobotVacuumEffects(ctx, t, true, t * 1000);
      poseAt(ctl.plan, t - 1, pose);
      check(ctl.body, pose.x, pose.y, `rotation ${rotation} at ${t}s`);
      assert.ok(Math.abs(Math.sin(bodyYaw(group, ctl) - pose.yaw)) < 0.02, "heading");
    }
    const slot = ctl.trail.find(({ mesh }) => mesh.visible);
    check(slot.mesh, pose.x, pose.y, `trail at ${rotation}`);
  }
});

test("a paused clean carries on along the same path, in any room and after a rebuild", () => {
  const w = house();
  const full = planCleaning(w, "dock"), expected = {};
  for (const seconds of [5, 40, 90, full.preamble + 30, full.duration + 20]) {
    let { ctx, group, ctl } = scene(w, null);
    enter(ctx, w, "cleaning", 0);
    updateRobotVacuumEffects(ctx, seconds, true, seconds * 1000);
    const stopped = bodyWorld(group, ctl);
    enter(ctx, w, "paused", seconds);
    enter(ctx, w, "error", seconds + 10);
    const { robotVacuumMemory } = ctx;
    ({ ctx, group, ctl } = scene(w, null));
    ctx.robotVacuumMemory = robotVacuumMemory;
    // Two updates may come before the next frame.
    w.bindings["furniture:dock"] = { domain: "vacuum", state: "cleaning", last_changed: 7, changed_age: 0 };
    syncRobotVacuums(ctx, w, {}, (seconds + 59) * 1000);
    enter(ctx, w, "cleaning", seconds + 60);
    assert.ok(bodyWorld(group, ctl).distanceTo(stopped) < 0.02, `no jump after ${seconds}s`);
    updateRobotVacuumEffects(ctx, seconds + 80, true, (seconds + 80) * 1000);
    poseAt(full, seconds + 20, expected);
    const at = bodyWorld(group, ctl);
    assert.ok(Math.hypot(at.x - expected.x, at.z - expected.y) < 0.02, `the same path after ${seconds}s`);
  }
});

test("a clean found paused on a fresh load carries on from there, and one in a changed room starts anew", () => {
  const w = world2();
  const { ctx, group, ctl } = scene(w, null);
  enter(ctx, w, "paused", 0);
  const stopped = bodyWorld(group, ctl);
  enter(ctx, w, "cleaning", 10);
  assert.ok(bodyWorld(group, ctl).distanceTo(stopped) < 0.02);
  assert.deepEqual(ctl.plan, planCleaning(w, "dock"));
  enter(ctx, w, "paused", 30);
  const second = bodyWorld(group, ctl);
  w.furniture.push({ id: "plant", room_id: "home", kind: "plant", x: 88, y: 88 });
  enter(ctx, w, "cleaning", 40);
  assert.ok(bodyWorld(group, ctl).distanceTo(second) < 0.02);
  assert.notDeepEqual(ctl.plan, planCleaning(w, "dock"));
});

test("a robot that is away drives home when it is docked or unbound, instead of appearing there", () => {
  for (const state of ["docked", null]) {
    const w = house();
    const { ctx, group, ctl } = scene(w, null);
    enter(ctx, w, "cleaning", 0);
    updateRobotVacuumEffects(ctx, 40, true, 40_000);
    const away = bodyWorld(group, ctl);
    enter(ctx, w, state, 40);
    assert.ok(bodyWorld(group, ctl).distanceTo(away) < 0.02, `${state}: starts where it was`);
    assert.equal(ctx.pulseFX.some((fx) => fx.active), false, "not charging yet");
    let last = bodyWorld(group, ctl);
    for (let t = 40; t < 140; t += 0.1) {
      updateRobotVacuumEffects(ctx, t, true, t * 1000);
      const at = bodyWorld(group, ctl);
      assert.ok(at.distanceTo(last) < 0.05, `${state}: no jump`);
      last = at;
    }
    assert.ok(Math.hypot(last.x - group.position.x, last.z - group.position.z) < 0.02);
    assert.equal(ctx.robotVacuumMoving, false);
    assert.equal(ctx.pulseFX.some((fx) => fx.active), state === "docked");
  }
});

test("docking on the way home finishes the same way home", () => {
  const w = world2();
  const { ctx, group, ctl } = scene(w, null);
  enter(ctx, w, "cleaning", 0);
  updateRobotVacuumEffects(ctx, 20, true, 20_000);
  enter(ctx, w, "returning", 20);
  const { plan } = ctl;
  // Already backing into the dock: it must not drive out again first.
  const at = 20 + plan.duration - 0.8;
  updateRobotVacuumEffects(ctx, at, true, at * 1000);
  const before = bodyWorld(group, ctl);
  enter(ctx, w, "docked", at);
  assert.equal(ctl.plan, plan);
  assert.ok(bodyWorld(group, ctl).distanceTo(before) < 0.02);
  updateRobotVacuumEffects(ctx, at + 1, true, (at + 1) * 1000);
  assert.ok(ctx.pulseFX.some((fx) => fx.active));
});

test("without motion a docked robot is on its dock at once", () => {
  const w = world2();
  const { ctx, group, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  syncRobotVacuums(ctx, w, {}, 0);
  updateRobotVacuumEffects(ctx, 0, false, 0);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "docked", last_changed: 2, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 1000);
  updateRobotVacuumEffects(ctx, 0, false, 1000);
  const at = bodyWorld(group, ctl);
  assert.ok(Math.hypot(at.x - group.position.x, at.z - group.position.z) < 0.01);
  assert.ok(ctx.pulseFX.some((fx) => fx.active));
});

test("hands take the dustbin at the dock, also while the robot is still on its way there", () => {
  for (const rotation of [0, 90]) {
    const w = world([SOFA], { rotation });
    const { ctx, group, ctl } = scene(w, null);
    const { contacts } = buildFurnitureModel(ctx, group, "robot_vacuum", 0.42, 0.42, { lit: true, ghost: false });
    const robot = group.userData.robotVacuum;
    assert.notEqual(robot, ctl);
    const bin = () => { const { node, at } = contacts.dustbin; node.updateWorldMatrix(true, false); return node.localToWorld(new THREE.Vector3(...at)); };
    enter(ctx, w, "docked", 0);
    const docked = bin();
    robot.body.updateWorldMatrix(true, false);
    assert.ok(robot.flap.getWorldPosition(new THREE.Vector3()).distanceTo(docked) < 0.06, "at the flap");
    enter(ctx, w, "cleaning", 1);
    updateRobotVacuumEffects(ctx, 30, true, 30_000);
    enter(ctx, w, "docked", 30);
    assert.ok(bin().distanceTo(docked) < 1e-6);
  }
});

test("the memory of a removed dock goes with it, even the last one", () => {
  const w = world2();
  const { ctx } = scene(w, null);
  enter(ctx, w, "cleaning", 0);
  assert.ok(ctx.robotVacuumMemory.has("dock"));
  w.furniture = w.furniture.filter(({ id }) => id !== "dock");
  ctx.furnitureGroups.delete("dock");
  syncRobotVacuums(ctx, w, {}, 1000);
  assert.equal(ctx.robotVacuumMemory.size, 0);
});
