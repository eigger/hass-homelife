import * as THREE from "../vendor/three.module.min.js";
import { vacuumPhase } from "../appliance-state.js";
import { dockedPose, planCleaning, planReturn, poseAt, restingPose, restingSeconds, robotLayoutKey } from "./robot-vacuum-path.js";

// The robot vacuum object: the placed furniture group is the dock (it never moves, nor do its anchors);
// the round body is a child mesh that is moved in world space each frame, like the toy ball. Which way
// it drives is decided in sync() when the bound vacuum's state or the layout changes (never per frame):
// docked, cleaning (a deterministic path, positioned by the time since the entity last changed),
// returning, or stopped where it is. A path that was interrupted is carried on with, and a robot that is
// away when it is docked or unbound drives home. Nothing is allocated per frame and nothing is saved.
export const BODY_Y = 0.012;
const TRAIL_SLOTS = 24;
// The sheen a dry robot leaves and the darker, slower-fading wet trail of a mopping one.
const TRAIL_STYLES = {
  dry: { color: "#d9f4ff", opacity: 0.3, fade: 3.5, every: 0.22 },
  mop: { color: "#6f9db8", opacity: 0.38, fade: 7, every: 0.3 },
};
export const trailStyle = (mopping) => (mopping ? TRAIL_STYLES.mop : TRAIL_STYLES.dry);
const DOCK_DISTANCE = 0.06;
const ON_PATH = 0.03;

const LEDS = {
  cleaning: ["#7dffb0", "#2ee88a", 1.0],
  returning: ["#ffd27a", "#ffb23e", 1.0],
  docked: ["#7dffb0", "#2ee88a", 0.35],
  idle: ["#cfe3ff", "#9dc4ff", 0.4],
  error: ["#ff7a6a", "#ff3b2e", 1.2],
  off: ["#89949e", "#000000", 0],
};
const POSE = { x: 0, y: 0, yaw: 0, moving: false, cleaning: false, turning: false, finished: false };
// The dock's group can be turned and, in a small room, squeezed; the body and its trail are placed
// with a whole matrix that undoes both, so they stay round.
const INVERSE = new THREE.Matrix4();
const WANTED = new THREE.Matrix4();
const TILT = new THREE.Matrix4();

export function buildRobotVacuum(ctx, g, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.4, 0.4, 0, 0, 0.45);
  ctx._addRoundedBox(g, 0.3, 0.012, 0.3, 0, 0.006, 0, ctx._stdMat("#dfe4e7", 0.5), 0.03, false, true);
  ctx._addRoundedBox(g, 0.12, 0.004, 0.14, 0, 0.014, 0.01, ctx.kit.matMetalDark, 0.01, false, false);
  ctx._addRoundedBox(g, 0.2, 0.16, 0.05, 0, 0.09, -0.125, ctx._stdMat("#eef1f3", 0.45), 0.025);
  const dockLed = new THREE.MeshStandardMaterial({ color: "#89949e", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
  ctx._addBox(g, 0.07, 0.016, 0.01, 0, 0.14, -0.097, dockLed, false, false);
  const fx = { mat: dockLed, active: false };
  if (!ghost) ctx.pulseFX?.push(fx);

  // The body: a low disc, a bumper at the front, a sensor turret, a status LED and two side brushes.
  const body = new THREE.Group();
  body.position.y = BODY_Y;
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.062, 28), ctx._stdMat("#f1f3f4", 0.4));
  shell.position.y = 0.039;
  shell.castShadow = true;
  body.add(shell);
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.006, 28), ctx._stdMat("#343b43", 0.5));
  deck.position.y = 0.073;
  body.add(deck);
  const bumper = new THREE.Mesh(new THREE.TorusGeometry(0.166, 0.011, 8, 20, Math.PI), ctx._stdMat("#59626b", 0.6));
  bumper.rotation.x = Math.PI / 2;
  bumper.position.y = 0.04;
  body.add(bumper);
  // The dustbin under a flap in front of the turret, away from the dock.
  const well = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.004, 0.05), ctx._stdMat("#15191d", 0.7));
  well.position.set(0, 0.0765, 0.05);
  body.add(well);
  const flap = new THREE.Group();
  flap.position.set(0, 0.079, 0.023);
  const flapLid = new THREE.Mesh(new THREE.BoxGeometry(0.106, 0.005, 0.056), ctx._stdMat("#59626b", 0.6));
  flapLid.position.z = 0.028;
  flap.add(flapLid);
  body.add(flap);
  const turret = new THREE.Group();
  turret.position.set(0, 0.076, -0.03);
  turret.add(new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.024, 20), ctx._stdMat("#252b31", 0.5)));
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.01, 0.012), ctx._stdMat("#7b8792", 0.3));
  lens.position.set(0, 0.008, 0.044);
  turret.add(lens);
  body.add(turret);
  const led = new THREE.MeshStandardMaterial({ color: "#89949e", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
  const ledMesh = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.007, 0.012), led);
  ledMesh.position.set(0, 0.078, 0.095);
  body.add(ledMesh);
  const brushMat = ctx._stdMat("#e9863f", 0.7);
  const brushes = [-1, 1].map((side) => {
    const brush = new THREE.Group();
    brush.position.set(side * 0.1, 0.012, 0.135);
    for (let i = 0; i < 3; i++) {
      const bristle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.004, 0.012), brushMat);
      bristle.rotation.y = (i * Math.PI * 2) / 3;
      brush.add(bristle);
    }
    body.add(brush);
    return brush;
  });
  body.updateMatrix();
  body.matrixAutoUpdate = false;
  g.add(body);
  // Where the dustbin is while the robot stands in its dock (see syncRobot).
  const binSpot = new THREE.Object3D();
  binSpot.position.y = BODY_Y;
  g.add(binSpot);

  // A "cleaned" sheen: a fixed pool of flat discs that fade out behind the robot.
  const trail = [];
  if (!ghost) {
    const disc = new THREE.CircleGeometry(0.15, 16);
    disc.rotateX(-Math.PI / 2);
    for (let i = 0; i < TRAIL_SLOTS; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: "#d9f4ff", transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(disc, mat);
      mesh.visible = false;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = 1;
      g.add(mesh);
      trail.push({ mesh, mat, born: -1e9, fade: TRAIL_STYLES.dry.fade, peak: TRAIL_STYLES.dry.opacity });
    }
  }

  const ctl = {
    body, binSpot, brushes, turret, flap, led, fx, trail, group: g,
    phase: null, mopping: false, mode: "docked", plan: null, startMs: 0, key: null, stamp: null,
    dock: null, hold: null, synced: false, memory: null, moving: false, nextTrail: 0, trailIndex: 0,
    sync(world, binding, item, lamp, nowMs, memories) {
      return syncRobot(ctl, world, binding, item, lamp, nowMs, memories);
    },
    tick(renderer, time, motion, wallMs) {
      return tickRobot(ctl, renderer, time, motion, wallMs);
    },
  };
  g.userData.robotVacuum = ctl;
  return {
    liveTarget: ghost ? null : { kind: "robot_vacuum", ctl },
    height: 0.16,
    residentAnchor: { x: 0, y: 0, z: 0.34, yaw: Math.PI },
    // Its top, where a resident helping it out reaches. It follows the body, which leaves the dock.
    // The dustbin is only taken at the dock, maybe while the body is still on its way there.
    contacts: { top: { node: body, at: [0, 0.07, 0] }, dustbin: { node: binSpot, at: [0, 0.085, 0.07] } },
  };
}

function setLed(ctl, name) {
  const [color, emissive, intensity] = LEDS[name] ?? LEDS.off;
  ctl.led.color.set(color);
  ctl.led.emissive.set(emissive);
  ctl.led.emissiveIntensity = intensity;
}

const sameSpot = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < DOCK_DISTANCE;

// Carry on with the path the robot was on, when it is one of this kind through the same layout and the
// robot is still where it left off. False when it needs a new one.
function carryOn(ctl, home, layout, from, nowMs) {
  const { trip } = ctl.memory;
  if (!from || !trip || trip.home !== home || trip.layout !== layout) return false;
  const at = poseAt(trip.plan, trip.seconds, { x: 0, y: 0, yaw: 0 });
  if (Math.hypot(at.x - from.x, at.y - from.y) > ON_PATH) return false;
  ctl.plan = trip.plan;
  ctl.startMs = nowMs - trip.seconds * 1000;
  return true;
}

// Decide what the robot is doing and where its path is. Called when the bound entity or the layout
// changes (and once after the room is built), never per frame.
export function syncRobot(ctl, world, binding, item, lamp, nowMs, memories) {
  const dockPose = dockedPose(world, item.id);
  if (!dockPose) { ctl.synced = false; return; }
  const phase = binding ? vacuumPhase(binding.domain, binding.state) : null;
  const stamp = binding?.last_changed ?? null;
  const mopping = Boolean(binding?.mopping);
  // The rooms the real robot is set up to clean in HA, or null when that is not known.
  const allowed = binding?.clean_rooms ?? null;
  const layout = robotLayoutKey(world, item.id, lamp, allowed);
  const key = `${binding ? "b" : "u"}|${phase}|${stamp}|${mopping}|${layout}`;
  if (ctl.synced && key === ctl.key) return;
  ctl.key = key;
  ctl.phase = phase;
  ctl.mopping = mopping;
  ctl.synced = true;
  ctl.dock = dockPose;
  placeBinSpot(ctl);
  const store = memories ?? new Map();
  if (!store.has(item.id)) store.set(item.id, { x: dockPose.x, y: dockPose.y, yaw: dockPose.yaw, has: false, trip: null, dockX: dockPose.x, dockY: dockPose.y });
  const mem = store.get(item.id);
  // A dock that was moved starts over on it.
  if (mem.dockX !== dockPose.x || mem.dockY !== dockPose.y) Object.assign(mem, { x: dockPose.x, y: dockPose.y, yaw: dockPose.yaw, has: false, trip: null, dockX: dockPose.x, dockY: dockPose.y });
  ctl.memory = mem;
  // Where the robot is now, when it has been shown anywhere before (a live change or a rebuild).
  const current = mem.has ? { x: mem.x, y: mem.y, yaw: mem.yaw } : null;
  const away = current && !sameSpot(current, dockPose) ? current : null;
  const age = Number(binding?.changed_age);
  // A fresh load joins the path part-way; a live change starts it now.
  ctl.startMs = away || !Number.isFinite(age) ? nowMs : nowMs - Math.max(0, age) * 1000;
  ctl.plan = null;
  ctl.hold = null;
  ctl.mode = "docked";
  if (phase === "cleaning") {
    if (!carryOn(ctl, false, layout, away, nowMs)) ctl.plan = planCleaning(world, item.id, { lamp, from: away, allowed });
    if (ctl.plan) ctl.mode = "cleaning";
  } else if (phase === "returning" || (away && (phase === "docked" || !binding))) {
    if (!carryOn(ctl, true, layout, away, nowMs)) ctl.plan = planReturn(world, item.id, { lamp, from: away });
    if (ctl.plan) ctl.mode = "returning";
  } else if (binding && phase !== "docked") {
    // Paused, errored or unavailable: stop where it is. Found stopped on a fresh load, it is
    // somewhere on its cleaning path, the same for everyone.
    const fresh = phase && !current ? planCleaning(world, item.id, { lamp, allowed }) : null;
    const resting = current ?? (fresh ? restingPose(fresh, { x: 0, y: 0, yaw: 0 }) : null);
    if (fresh) mem.trip = { plan: fresh, home: false, layout, seconds: restingSeconds(fresh) };
    if (resting) { ctl.mode = "hold"; ctl.hold = { x: resting.x, y: resting.y, yaw: resting.yaw }; }
  }
  // One carried on with stays as it was left until the next frame, however often it is synced.
  if (ctl.plan && ctl.plan !== mem.trip?.plan) mem.trip = { plan: ctl.plan, home: ctl.mode === "returning", layout, seconds: 0 };
  setLed(ctl, binding ? (phase ?? "off") : "off");
}

// The dock's front can be another side than the model's, so the spot is set from the docked pose.
function placeBinSpot(ctl) {
  ctl.binSpot.rotation.y = ctl.dock.yaw - ctl.group.rotation.y;
}

// Per frame: move and spin the body. Reads the current mode; allocates nothing.
export function tickRobot(ctl, renderer, time, motion, wallMs) {
  ctl.moving = false;
  if (!ctl.synced) return;
  const dock = ctl.dock;
  const pose = POSE;
  pose.moving = false; pose.cleaning = false; pose.turning = false; pose.finished = false;
  if (ctl.mode === "cleaning" || ctl.mode === "returning") {
    const seconds = motion ? (wallMs - ctl.startMs) / 1000 : restingSeconds(ctl.plan);
    if (motion) poseAt(ctl.plan, seconds, pose);
    else if (ctl.mode === "cleaning") restingPose(ctl.plan, pose);
    else pose.finished = true;
    ctl.memory.trip.seconds = seconds;
    if (pose.finished && ctl.mode === "returning") { pose.x = dock.x; pose.y = dock.y; pose.yaw = dock.yaw; }
  } else if (ctl.mode === "hold") {
    pose.x = ctl.hold.x; pose.y = ctl.hold.y; pose.yaw = ctl.hold.yaw;
  } else {
    pose.x = dock.x; pose.y = dock.y; pose.yaw = dock.yaw;
  }
  const mem = ctl.memory;
  mem.x = pose.x; mem.y = pose.y; mem.yaw = pose.yaw; mem.has = true;

  const group = ctl.group;
  const { cx, cz } = renderer.worldOrigin;
  group.updateWorldMatrix(true, false);
  INVERSE.copy(group.matrixWorld).invert();
  const x = pose.x - cx, z = pose.y - cz;
  const driving = motion && ctl.mode === "cleaning" && pose.moving;
  const erroring = motion && ctl.mode === "hold" && ctl.phase === "error";
  // An error is a small back-and-forth jiggle on the spot, driving a slight tremble.
  const shake = erroring ? Math.sin(time * 9) * 0.01 : 0;
  WANTED.makeRotationY(pose.yaw + (erroring ? Math.sin(time * 16) * 0.1 : 0));
  if (driving) WANTED.multiply(TILT.makeRotationZ(Math.sin(time * 43) * 0.005));
  WANTED.setPosition(x + Math.sin(pose.yaw) * shake, BODY_Y + (driving ? Math.sin(time * 60) * 0.0012 : 0), z + Math.cos(pose.yaw) * shake);
  ctl.body.matrix.multiplyMatrices(INVERSE, WANTED);
  ctl.body.matrixWorldNeedsUpdate = true;
  const spin = driving || (motion && ctl.mode === "cleaning" && pose.turning);
  ctl.brushes[0].rotation.y = spin ? time * 14 : 0.35;
  ctl.brushes[1].rotation.y = spin ? -time * 14 : 0.9;
  ctl.turret.rotation.y = driving ? time * 3.2 : 0.4;

  // Lights: the dock's pulses while the robot sits on it and the bound vacuum says docked.
  const charging = ctl.phase === "docked" && Math.hypot(pose.x - dock.x, pose.y - dock.y) < DOCK_DISTANCE;
  if (ctl.fx.active !== charging) {
    ctl.fx.active = charging;
    const mat = ctl.fx.mat;
    mat.color.set(charging ? "#7dffb0" : "#89949e");
    mat.emissive.set(charging ? "#2ee88a" : "#000000");
    mat.emissiveIntensity = charging ? 0.9 : 0;
  }
  if (ctl.phase === "error") ctl.led.emissiveIntensity = !motion || Math.sin(time * 8) > 0 ? LEDS.error[2] : 0.08;

  // The sheen: drop a disc now and then where it has cleaned, fade them all out.
  const trail = ctl.trail;
  if (trail.length) {
    if (driving && pose.cleaning && time >= ctl.nextTrail) {
      const slot = trail[ctl.trailIndex];
      ctl.trailIndex = (ctl.trailIndex + 1) % trail.length;
      slot.mesh.matrix.multiplyMatrices(INVERSE, WANTED.makeTranslation(x, 0.02, z));
      slot.mesh.matrixWorldNeedsUpdate = true;
      const style = trailStyle(ctl.mopping);
      slot.born = time;
      slot.fade = style.fade;
      slot.peak = style.opacity;
      slot.mat.color.set(style.color);
      ctl.nextTrail = time + style.every;
    }
    for (const slot of trail) {
      const age = motion ? time - slot.born : Infinity;
      const opacity = age < slot.fade ? slot.peak * (1 - age / slot.fade) : 0;
      if (opacity > 0) { slot.mat.opacity = opacity; slot.mesh.visible = true; }
      else if (slot.mesh.visible) { slot.mesh.visible = false; slot.mat.opacity = 0; }
    }
  }
  ctl.moving = driving || erroring || (motion && ctl.mode === "returning" && pose.moving);
}

// Called from the render loop in both the animated and the static branch.
export function updateRobotVacuumEffects(renderer, time, motion, wallMs = Date.now()) {
  let moving = false;
  if (renderer.furnitureGroups) {
    for (const entry of renderer.furnitureGroups.values()) {
      const ctl = entry.group?.userData?.robotVacuum;
      if (!ctl) continue;
      ctl.tick(renderer, time, motion, wallMs);
      if (ctl.moving) moving = true;
    }
  }
  renderer.robotVacuumMoving = moving;
  return moving;
}

// Sync every robot vacuum with the bound entity and layout: after the room is built and whenever the
// live state changes.
export function syncRobotVacuums(renderer, world, room, nowMs = Date.now()) {
  if (!renderer.furnitureGroups) return;
  renderer.robotVacuumMemory ??= new Map();
  // A removed dock takes its memory with it.
  for (const id of renderer.robotVacuumMemory.keys()) if (!(world.furniture ?? []).some((item) => item.id === id)) renderer.robotVacuumMemory.delete(id);
  for (const [id, entry] of renderer.furnitureGroups) {
    const ctl = entry.group?.userData?.robotVacuum;
    const item = ctl && (world.furniture ?? []).find((candidate) => candidate.id === id);
    if (item) ctl.sync(world, world.bindings?.[`furniture:${id}`] ?? null, item, room?.lamp, nowMs, renderer.robotVacuumMemory);
  }
}

// Where the robot body is right now in world metres, written into ``out`` ({x, y, yaw}), for
// residents that go to it (a dog following, a person helping). It is the same path pose the
// body is drawn at (``poseAt`` at the time since the state began), the held spot of a stopped
// robot, or the dock. Without motion it is the still spot tickRobot draws. False before the robot
// has been synced.
export function robotBodyPose(ctl, nowMs, out, motion = true) {
  if (!ctl?.synced) return false;
  const pose = { ...POSE_SCRATCH };
  if ((ctl.mode === "cleaning" || ctl.mode === "returning") && ctl.plan) {
    if (motion) poseAt(ctl.plan, (nowMs - ctl.startMs) / 1000, pose);
    else if (ctl.mode === "cleaning") restingPose(ctl.plan, pose);
    else pose.finished = true;
    if (pose.finished && ctl.mode === "returning") Object.assign(pose, ctl.dock);
  } else if (ctl.mode === "hold" && ctl.hold) Object.assign(pose, ctl.hold);
  else Object.assign(pose, ctl.dock);
  out.x = pose.x; out.y = pose.y; out.yaw = pose.yaw;
  return true;
}
const POSE_SCRATCH = { x: 0, y: 0, yaw: 0, moving: false, cleaning: false, turning: false, finished: false };

// Spots for a resident next to the body, nearest the way they come from first (``from`` is where
// they are). Each is ``distance`` metres from the body and looks at it (yaw: forward = (sin, cos)).
export function sideSpots(body, from, distance) {
  const spots = [];
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const x = body.x + Math.sin(angle) * distance;
    const y = body.y + Math.cos(angle) * distance;
    spots.push({ x, y, yaw: Math.atan2(body.x - x, body.y - y) });
  }
  const near = from ? (spot) => Math.hypot(spot.x - from.x, spot.y - from.y) : () => 0;
  return spots.sort((a, b) => near(a) - near(b));
}
