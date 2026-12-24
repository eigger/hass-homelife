// The stray cat that comes back to the front yard (STRAY-01). Everything here is drawing only.
//
// Where it walks and stays is worked out in one place (strayPath), from the window it is watched
// from and plain rectangles, so a yard of its own can take it over later.

import * as THREE from "../vendor/three.module.min.js";
import { applyCharacterMotion } from "../character-motion.js";
import { buildClayPet } from "./clay-residents.js";
import { poseCompanion } from "./companion-motion.js";
import { YARD_Y, disposeObjectTree } from "./shared.js";

// Room to spare around the cat (scene units).
const RADIUS = 0.2;
const SCALE = 1.25;
// Coats no house cat of the game starts with.
export const STRAY_COATS = ["#c9793d", "#8d8f96", "#55525c", "#a9795a", "#d9c7a5"];
// How long it takes to walk in and to leave (seconds).
export const WALK_SECONDS = 5;

/**
 * Where a visit happens: {spot, from} on the front lawn, or null where there is no room.
 * `yard` is the renderer's lawn ({baseW, baseD, baseZ, houseMaxZ, obstacles}), `window` the
 * {x, z} of the window it is watched from. The more familiar, the closer to the house.
 */
export function strayPath({ baseW, baseD, baseZ, houseMaxZ, obstacles = [] }, window, level = 0) {
  const z0 = houseMaxZ + 0.35;
  const z1 = baseZ + baseD / 2 - 0.45;
  if (z1 < z0) return null;
  const limit = baseW / 2 - 0.45;
  const clamp = (x) => Math.max(-limit, Math.min(limit, x));
  const clear = (x, z) => !obstacles.some((o) => Math.abs(o.x - x) < o.hw + RADIUS && Math.abs(o.z - z) < o.hd + RADIUS);
  const depths = [z1, (z0 + z1) / 2, z0];
  const wanted = depths[level] ?? z1;
  let spot = null;
  for (const z of [wanted, ...depths.filter((z) => z !== wanted)]) {
    for (let k = 0; !spot && k <= 80; k++) {
      const x = clamp(window.x + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.12);
      if (clear(x, z)) spot = { x, z };
    }
    if (spot) break;
  }
  if (!spot) return null;
  // It comes in from whichever side has the longer clear way, towards the near edge first.
  const reach = (side) => {
    let x = spot.x;
    while (Math.abs(x - spot.x) < 1.2 && Math.abs(x + side * 0.1) <= limit && clear(x + side * 0.1, spot.z)) x += side * 0.1;
    return x;
  };
  const near = window.x >= 0 ? 1 : -1;
  const [a, b] = [reach(near), reach(-near)];
  return { spot, from: { x: Math.abs(b - spot.x) > Math.abs(a - spot.x) + 0.3 ? b : a, z: spot.z } };
}

/**
 * A visit inside the yard (YARD-02): the server chose the spot, in percent of the yard, and the
 * cat walks up to it from the side with more room. In the coordinates of the house.
 */
export function yardPath(space, at, { cx, cz }) {
  const x = space.x + (space.width * at.x) / 100 - cx;
  const z = space.y + (space.height * at.y) / 100 - cz;
  const side = at.x > 50 ? -1 : 1;
  const room = (side > 0 ? 100 - at.x : at.x) * space.width / 100 - 0.3;
  return { spot: { x, z }, from: { x: x + side * Math.max(0, Math.min(0.9, room)), z } };
}

/** Where the cat is `elapsed` seconds into a visit with `left` seconds to go. */
export function strayPose({ spot, from }, window, elapsed, left, motion, out = {}) {
  const step = !motion ? 1 : Math.max(0, Math.min(1, elapsed / WALK_SECONDS, left / WALK_SECONDS));
  out.walking = step < 1;
  out.x = from.x + (spot.x - from.x) * step;
  out.z = spot.z;
  if (out.walking && spot.x !== from.x) {
    const forward = Math.sign(spot.x - from.x) * (left < WALK_SECONDS ? -1 : 1);
    out.yaw = forward * Math.PI / 2;
  } else {
    // At rest it lies side on to the house, looking up at the window.
    out.yaw = window.x >= spot.x ? 1.9 : -1.9;
  }
  return out;
}

function buildCat(renderer, seed, level) {
  const group = new THREE.Group();
  group.name = "stray-cat";
  group.scale.setScalar(SCALE);
  group.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: true };
  group.userData.rig.root = group;
  group.rotation.order = "YXZ";
  renderer._addShadowBlob(group, 0.28, 0.28, 0, 0, 0.72, 0);
  buildClayPet(renderer, group, "cat", STRAY_COATS[seed % STRAY_COATS.length], 0, 0, { stray: true });
  // One ear folds: the mark it is known by.
  group.userData.rig.ears?.[seed % 2].scale.set(1, 0.6, 1);
  group.position.y = YARD_Y;
  return { group, rig: group.userData.rig, level, at: {} };
}

function disposeCat(renderer, cat) {
  cat.group.removeFromParent();
  disposeObjectTree(cat.group, renderer.sharedMaterials, renderer.sharedGeometries);
  renderer.animatedTails = renderer.animatedTails.filter((tail) => tail.owner !== cat.group);
}

// Match the yard to the snapshot: after the house is built and whenever the live state changes.
export function syncStrayCat(renderer, room, nowMs = performance.now()) {
  const scene = room?.events?.active?.find((event) => event.kind === "stray");
  let cat = renderer.strayCat;
  const window = scene && renderer.openingGroups.get(scene.target);
  let path = null, at = null, ground = YARD_Y;
  const yard = scene?.yard && room.apartment?.spaces?.find((space) => space.id === scene.yard.room_id);
  if (yard && renderer.worldOrigin) {
    path = yardPath(yard, scene.yard, renderer.worldOrigin);
    at = path.from;
    ground = 0;
  } else if (window && renderer.mowerYard) {
    renderer.houseRoot.updateWorldMatrix(true, true);
    at = renderer.houseRoot.worldToLocal(window.group.getWorldPosition(new THREE.Vector3()));
    const mower = renderer.lawnMower;
    // A mower that stands about is one more thing to keep clear of.
    const stopped = mower ? [mower.loop.dock, [mower.robot.position.x, mower.robot.position.z]]
      .map(([x, z]) => ({ x, z, hw: 0.2, hd: 0.2 })) : [];
    path = strayPath({ ...renderer.mowerYard, obstacles: [...renderer.mowerYard.obstacles, ...stopped] }, at, scene.level);
  }
  // A rebuilt house takes its old cat with it.
  if (cat && (!path || cat.id !== scene.id || cat.group.parent !== renderer.houseRoot)) {
    disposeCat(renderer, cat);
    cat = renderer.strayCat = null;
  }
  if (!path) return;
  if (!cat) {
    cat = renderer.strayCat = { id: scene.id, ...buildCat(renderer, scene.seed, scene.level) };
    renderer.houseRoot.add(cat.group);
    renderer._tagPick(cat.group, { type: "stray", id: scene.id });
  }
  Object.assign(cat, { path, window: at, ground, started: scene.started, ends: scene.ends });
  updateStrayCat(renderer, nowMs, false);
}

// Called from the render loop in both the animated and the still branch.
export function updateStrayCat(renderer, nowMs, motion) {
  const cat = renderer.strayCat;
  if (!cat) return;
  const time = renderer.eventClock + nowMs / 1000;
  cat.group.visible = time < cat.ends;
  if (!cat.group.visible) return;
  const { x, z, yaw, walking } = strayPose(cat.path, cat.window, time - cat.started, cat.ends - time, motion, cat.at);
  cat.group.position.set(x, cat.ground, z);
  cat.group.rotation.y = yaw;
  const { rig, level } = cat;
  const state = { motion, time: nowMs / 1000, phase: 0 };
  applyCharacterMotion(rig, { ...state, walking: walking && motion, gaitPhase: walking ? state.time * 9 : null });
  if (walking) return;
  if (level > 0) poseCompanion(rig, level > 1 ? "bask" : "still", state);
  else rig.petPose.head.rotation.y = motion ? Math.sin(state.time * 0.9) * 0.8 : 0.6;
  rig.tailSway = level > 1 ? [1, 0.08] : [2, 0.2];
}
