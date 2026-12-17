import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree, furnitureRect } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import {
  ROBOT_RADIUS, ROBOT_SPEED, ROW_SPACING, UNDOCK_SECONDS, dockedPose, planCleaning, planProgressNear, planReturn, poseAt, restingPose, robotLayoutKey,
} from "../../custom_components/homelife/frontend/scene/robot-vacuum-path.js";
import { robotBodyPose, sideSpots, syncRobotVacuums, trailStyle, updateRobotVacuumEffects } from "../../custom_components/homelife/frontend/scene/robot-vacuum.js";
import { vacuumPhase } from "../../custom_components/homelife/frontend/appliance-state.js";
import { shadowRefreshDue } from "../../custom_components/homelife/frontend/render-policy.js";
import { liveStateSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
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
  for (let t = 31; t < 32; t += 0.05) { updateRobotVacuumEffects(ctx, t, true, t * 1000); yaws.add(bodyYaw(ctx.furnitureGroups.get("dock").group, ctx.furnitureGroups.get("dock").group.userData.robotVacuum).toFixed(3)); }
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
  assert.equal(chase.legs[0].rotation.x, ball.legs[0].rotation.x, "a dog follows the robot as it chases a ball");
  assert.notEqual(chase.legs[0].rotation.x, rest.legs[0].rotation.x);
});

test("it backs out of the dock nose first and drives in forward", () => {
  const w = world([SOFA]);
  const dock = dockedPose(w, "dock");
  const plan = planCleaning(w, "dock");
  const out = {};
  poseAt(plan, 0.8, out);
  assert.ok(Math.hypot(out.x - dock.x, out.y - dock.y) > 0.1);
  const forward = [Math.sin(out.yaw), Math.cos(out.yaw)];
  const travelled = [out.x - dock.x, out.y - dock.y];
  assert.ok(forward[0] * travelled[0] + forward[1] * travelled[1] < 0, "moving opposite to where the nose points");
  const home = planReturn(w, "dock", { from: { x: 3, y: 2, yaw: 0 } });
  const last = home.segments.filter((seg) => seg.x0 !== seg.x1 || seg.y0 !== seg.y1).at(-1);
  const heading = [last.x1 - last.x0, last.y1 - last.y0];
  assert.ok(Math.sin(last.yaw0) * heading[0] + Math.cos(last.yaw0) * heading[1] > 0, "drives in forward");
});

test("resuming after a pause carries on along the same rows", () => {
  const w = world([SOFA]);
  const full = planCleaning(w, "dock");
  const spot = poseAt(full, 40, {});
  const t = planProgressNear(full, spot);
  assert.ok(t !== null);
  const again = poseAt(full, t, {});
  assert.ok(Math.hypot(again.x - spot.x, again.y - spot.y) < 0.03);
  assert.equal(planProgressNear(full, { x: -5, y: -5 }), null);
  const { ctx, group, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  syncRobotVacuums(ctx, w, {}, 0);
  updateRobotVacuumEffects(ctx, 40, true, 40_000);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "paused", last_changed: 2, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 40_000);
  updateRobotVacuumEffects(ctx, 41, true, 41_000);
  const stopped = bodyWorld(group, ctl);
  w.bindings["furniture:dock"] = { domain: "vacuum", state: "cleaning", last_changed: 3, changed_age: 0 };
  syncRobotVacuums(ctx, w, {}, 60_000);
  updateRobotVacuumEffects(ctx, 60, true, 60_000);
  assert.ok(bodyWorld(group, ctl).distanceTo(stopped) < 0.05, "no jump");
  assert.equal(ctl.plan.preamble, full.preamble, "the same plan, not a new one from here");
});

test("an unbound or docked entity while away drives home instead of appearing there", () => {
  const w = world([SOFA]);
  const { ctx, group, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  syncRobotVacuums(ctx, w, {}, 0);
  updateRobotVacuumEffects(ctx, 40, true, 40_000);
  const away = bodyWorld(group, ctl);
  w.bindings = {};
  syncRobotVacuums(ctx, w, {}, 40_000);
  updateRobotVacuumEffects(ctx, 41, true, 41_000);
  assert.equal(ctl.mode, "returning");
  assert.ok(bodyWorld(group, ctl).distanceTo(away) < 0.5, "starts from where it was");
  updateRobotVacuumEffects(ctx, 500, true, 500_000);
  assert.ok(Math.hypot(bodyWorld(group, ctl).x - group.position.x, bodyWorld(group, ctl).z - group.position.z) < 0.02);
});

test("the body stays a true disc at the right place under a rotated, squeezed dock group", () => {
  for (const rotation of [0, 90, 180, 270]) {
    const w = world([SOFA], { rotation });
    const { ctx, group, ctl } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
    group.scale.set(0.6, 1, 0.8);
    syncRobotVacuums(ctx, w, {}, 0);
    const pose = {};
    for (const t of [3, 20, 55]) {
      updateRobotVacuumEffects(ctx, t, true, t * 1000);
      poseAt(ctl.plan, t, pose);
      const at = bodyWorld(group, ctl);
      assert.ok(Math.hypot(at.x - pose.x, at.z - pose.y) < 1e-4, `rotation ${rotation} t ${t}`);
      const m = ctl.body.matrixWorld;
      const ax = new THREE.Vector3().setFromMatrixColumn(m, 0), az = new THREE.Vector3().setFromMatrixColumn(m, 2);
      assert.ok(Math.abs(ax.length() - 1) < 1e-4 && Math.abs(az.length() - 1) < 1e-4 && Math.abs(ax.dot(az)) < 1e-4, "no squeeze or shear");
    }
  }
});

test("memory of a removed dock is dropped", () => {
  const w = world([SOFA]);
  const { ctx } = scene(w, { domain: "vacuum", state: "cleaning", last_changed: 1, changed_age: 0 });
  ctx.robotVacuumMemory = new Map([["gone", { x: 0, y: 0 }]]);
  syncRobotVacuums(ctx, w, {}, 0);
  assert.ok(!ctx.robotVacuumMemory.has("gone") && ctx.robotVacuumMemory.has("dock"));
});
