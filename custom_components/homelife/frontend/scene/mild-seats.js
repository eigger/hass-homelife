// The seats of the mild months (O-12): an azalea in a pot that is looked at, smelled and watered while it
// blooms, and a hammock that sways with whoever naps in it. The models, what the residents hold and what
// moves. The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { adder, vessel } from "./holiday.js";
import { merged } from "./yutnori.js";
import { stepSeconds } from "./step-clock.js";
import { POSES, beatAt, poseKeyOf } from "./pose-table.js";

export const AZALEA_POT = "azalea_pot";
export const HAMMOCK = "hammock";

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 20) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r, w = 14, h = 10) => new THREE.SphereGeometry(r, w, h);
const FLOOR = 0.018, PILLOW = 0.02;
const CREAM = "#fff3df", OAK = "#b9834c", OAK_DARK = "#8a5a33", BARK = "#7a5a48";

// ------------------------------------------------------------------ the azalea
const PINKS = ["#e889b8", "#dd6fa6", "#f2a9cb"];
const PLANT = { y: 0.255, z: -0.19 };

// Five petals open to +y, in one geometry.
function blossom(r) {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    parts.push(ball(r * 0.56, 8, 5).scale(0.72, 0.26, 1).rotateX(-0.42).translate(0, r * 0.2, r * 0.56).rotateY(i * Math.PI * 2 / 5));
  }
  return merged(parts);
}

// Where the twigs end, spread over a dome: [direction, distance].
const TWIGS = Array.from({ length: 34 }, (_, i) => {
  const up = 1 - (i + 0.5) / 34 * 0.92, turn = i * 2.39996, flat = Math.sqrt(1 - up * up);
  return { way: new THREE.Vector3(Math.sin(turn) * flat, up, Math.cos(turn) * flat), far: 0.165 + (i * 7 % 5) * 0.011 };
});

export function buildAzaleaPot(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.azalea = {};
  ctx._addRoundedBox(group, w, 0.014, d, 0, 0.007, 0, ctx._stdMat("#a9b98a", 0.95), 0.005);
  ctx._addRoundedBox(group, w - 0.07, 0.005, d - 0.07, 0, 0.0155, 0, ctx._stdMat("#eef0d8", 0.95), 0.002);
  for (const side of [-1, 1]) ctx._addRoundedBox(group, 0.3, PILLOW, 0.28, side * 0.25, FLOOR + PILLOW / 2, 0.23, ctx._stdMat(side < 0 ? "#7fae96" : "#e2a0b8", 0.9), 0.009);
  // A low stand and a glazed pot with soil.
  for (const x of [-1, 1]) for (const z of [-1, 1]) add(box(0.024, 0.06, 0.024), OAK_DARK, x * 0.12, FLOOR + 0.03, PLANT.z + z * 0.09);
  ctx._addRoundedBox(group, 0.3, 0.02, 0.24, 0, FLOOR + 0.07, PLANT.z, ctx._stdMat(OAK, 0.6), 0.006);
  add(vessel(0.105, 0.072, 0.135), "#9fc4b6", 0, FLOOR + 0.08, PLANT.z).material.side = THREE.DoubleSide;
  add(new THREE.TorusGeometry(0.103, 0.008, 8, 32), "#b7d6ca", 0, FLOOR + 0.212, PLANT.z).rotation.x = Math.PI / 2;
  add(rod(0.094, 0.09, 0.006, 24), "#5b4334", 0, FLOOR + 0.198, PLANT.z);

  const plant = data.plant = new THREE.Group();
  plant.position.set(0, FLOOR + 0.2, PLANT.z);
  group.add(plant);
  const heart = new THREE.Vector3(0, 0.1, 0), Y = new THREE.Vector3(0, 1, 0), turn = new THREE.Quaternion(), move = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  const twig = (from, to, r) => rod(r * 0.7, r, from.distanceTo(to), 6)
    .applyMatrix4(move.compose(from.clone().lerp(to, 0.5), turn.setFromUnitVectors(Y, to.clone().sub(from).normalize()), one));
  const ends = TWIGS.map(({ way, far }) => heart.clone().addScaledVector(way, far));
  add(merged([twig(new THREE.Vector3(), heart, 0.012), ...ends.map((end) => twig(heart, end, 0.0048))]), BARK, 0, 0, 0, plant);
  const placed = (geometry, end, way, size = 1) => geometry.applyMatrix4(move.compose(end, turn.setFromUnitVectors(Y, way), one.clone().multiplyScalar(size)));
  data.flowers = PINKS.map((color, tone) => add(merged(TWIGS.flatMap(({ way }, i) => (i % 3 === tone ? [placed(blossom(0.042), ends[i], way, 0.9 + (i % 4) * 0.08)] : []))), color, 0, 0, 0, plant));
  // Dark dots of the stamens.
  data.flowers.push(add(merged(TWIGS.map(({ way }, i) => ball(0.0065, 6, 5).translate(...ends[i].clone().addScaledVector(way, 0.017).toArray()))), "#a03d70", 0, 0, 0, plant));
  // Few young leaves with the flowers, all of them later.
  const leaves = (from, count, size) => merged(TWIGS.flatMap(({ way }, i) => Array.from({ length: count }, (_, n) => {
    const side = new THREE.Vector3(Math.sin(i + n * 2.1), 0.35, Math.cos(i + n * 2.1)).add(way).normalize();
    return placed(ball(size, 7, 5).scale(0.5, 1, 0.16), heart.clone().addScaledVector(way, TWIGS[i].far * from).addScaledVector(side, size * 0.8), side);
  })));
  data.young = add(leaves(0.72, 1, 0.019), "#8dbb62", 0, 0, 0, plant);
  data.leaves = add(leaves(0.93, 3, 0.03), "#5c9a55", 0, 0, 0, plant);
  data.leaves.material = data.leaves.material.clone();
  data.petals = Array.from({ length: 5 }, (_, i) => {
    const petal = add(ball(0.012, 8, 5).scale(0.75, 0.25, 1), PINKS[i % 3]);
    petal.visible = false;
    return petal;
  });
  data.drops = Array.from({ length: 5 }, () => {
    const drop = add(ball(0.0052, 8, 6), "#8fd3f2");
    drop.visible = false;
    return drop;
  });
  setAzaleaSeason(data, ctx.season);
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.25, y: FLOOR + PILLOW + 0.045, z: 0.23, yaw: Math.PI + side * Math.atan2(0.25, 0.42) }));
  return { liveTarget: null, height: 0.56, residentAnchor: residentSeats[0], residentSeats };
}

const LEAF_COLORS = { summer: "#5c9a55", autumn: "#c0673c" };
// It blooms on nearly bare twigs, is green in summer, turns red and stands bare in winter.
export function setAzaleaSeason(data, season = "spring") {
  const blooming = !["summer", "autumn", "winter"].includes(season);
  data.blooming = blooming;
  for (const mesh of data.flowers) mesh.visible = blooming;
  data.young.visible = blooming;
  data.leaves.visible = season in LEAF_COLORS;
  if (data.leaves.visible) data.leaves.material.color.set(LEAF_COLORS[season]);
}

const point = new THREE.Vector3();

// `users` have arrived at the pot.
export function animateAzalea(data, users, time, motion) {
  const busy = users.some(({ sharedStep }) => sharedStep?.startsWith("azalea_"));
  data.plant.rotation.z = motion && busy ? 0.018 * Math.sin(time * 1.3) : 0;
  // A petal comes down now and then while somebody looks.
  data.petals.forEach((petal, i) => {
    const u = (time * 0.13 + i * 0.37) % 1.6;
    petal.visible = motion && busy && data.blooming && u < 1;
    if (!petal.visible) return;
    const turn = i * 2.2 + Math.floor((time * 0.13 + i * 0.37) / 1.6), out = 0.15 + 0.07 * u;
    petal.position.set(Math.sin(turn) * out + 0.02 * Math.sin(u * 14), 0.4 - 0.375 * u, PLANT.z + 0.06 + Math.abs(Math.cos(turn)) * out);
    petal.rotation.set(u * 5, turn, u * 4);
  });
  const waterer = users.find(({ sharedStep }) => sharedStep === "azalea_water");
  const spout = waterer?.group?.userData.rig?.prop?.userData.mildSeat?.spout;
  const beat = spout && motion ? beatAt(POSES[poseKeyOf("shared_azalea_water")].cycle, time, waterer.idlePhase ?? 0) : null;
  const pouring = beat?.name === "sprinkle" && beat.u > 0.25 && beat.u < 0.85;
  data.drops.forEach((drop, i) => {
    drop.visible = Boolean(pouring);
    if (!pouring) return;
    const u = (time * 1.9 + i / 5) % 1;
    data.plant.parent.worldToLocal(spout.getWorldPosition(point));
    // Onto the soil between the twigs.
    drop.position.set(point.x * (1 - 0.35 * u), point.y + (FLOOR + 0.2 - point.y) * u * u, point.z + (PLANT.z + 0.06 - point.z) * u);
  });
}

// ------------------------------------------------------------------ the hammock
const HANG = 0.5, LOW = 0.2, MIDDLE = -0.1; // the hooks, the lowest cloth and the line it hangs in
const SWING = 0.11, PACE = 1.6; // radians, radians per second
const STRIPES = ["#4f9a94", CREAM, "#f2b45a", CREAM, "#4f9a94"];

// The cloth, by place along (-1..1) and across (-1..1).
const REACH = 0.52;
function cloth(along, across) {
  const s = Math.abs(along), wide = 0.185 * (1 - 0.8 * Math.max(0, (s - 0.45) / 0.55) ** 1.5);
  const rise = 0.17 * Math.max(0, (s - 0.45) / 0.55) ** 1.8;
  return [along * REACH, LOW + rise + 0.055 * across * across * (1 - s * 0.6), across * wide];
}

export function buildHammock(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.hammock = { swing: 0, reach: 0 };
  const post = w / 2 - 0.05;
  ctx._addRoundedBox(group, w - 0.08, 0.035, 0.05, 0, 0.03, MIDDLE, ctx._stdMat(OAK_DARK, 0.7), 0.01);
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, 0.055, 0.035, 0.46, side * (post - 0.05), 0.0175, MIDDLE, ctx._stdMat(OAK, 0.7), 0.01);
    const pole = add(rod(0.017, 0.022, HANG + 0.04, 14), OAK, side * (post - 0.02), (HANG + 0.04) / 2 + 0.02, MIDDLE);
    pole.rotation.z = -side * 0.1;
    add(ball(0.022), OAK_DARK, side * (post + 0.007), HANG + 0.06, MIDDLE);
  }
  // Everything that swings hangs from the line between the hooks.
  const sling = data.sling = new THREE.Group();
  sling.position.set(0, HANG, MIDDLE);
  group.add(sling);
  const N = 28;
  STRIPES.forEach((color, i) => {
    const position = [], index = [], from = -1 + 2 * i / STRIPES.length, to = -1 + 2 * (i + 1) / STRIPES.length;
    for (let n = 0; n <= N; n++) for (let m = 0; m <= 3; m++) {
      const [x, y, z] = cloth(-1 + 2 * n / N, from + (to - from) * m / 3);
      position.push(x, y - HANG, z);
      if (n < N && m < 3) { const a = n * 4 + m; index.push(a, a + 1, a + 4, a + 1, a + 5, a + 4); }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    add(geometry, color, 0, 0, 0, sling).material.side = THREE.DoubleSide;
  });
  const cords = [], Y = new THREE.Vector3(0, 1, 0);
  for (const side of [-1, 1]) for (let i = 0; i < 5; i++) {
    const [x, y, z] = cloth(side, -1 + i / 2), end = new THREE.Vector3(x, y - HANG, z), hook = new THREE.Vector3(side * post, 0.035, 0);
    cords.push(rod(0.0032, 0.0032, end.distanceTo(hook), 6).applyMatrix4(new THREE.Matrix4().compose(end.clone().lerp(hook, 0.5), new THREE.Quaternion().setFromUnitVectors(Y, hook.clone().sub(end).normalize()), new THREE.Vector3(1, 1, 1))));
  }
  add(merged(cords), "#d9c39a", 0, 0, 0, sling);
  // Tassels along the edge toward the room.
  add(merged(Array.from({ length: 9 }, (_, i) => { const [x, y, z] = cloth((i - 4) * 0.13, 1); return rod(0.002, 0.007, 0.035, 6).translate(x, y - HANG - 0.017, z + 0.002); })), "#f2b45a", 0, 0, 0, sling);

  const stand = [{ x: 0.32, y: 0, z: d / 2 - 0.1, yaw: -0.8 }, { x: -0.16, y: 0, z: d / 2 - 0.1, yaw: Math.PI }];
  return { liveTarget: null, height: HANG + 0.08, residentAnchor: { x: 0, y: LOW + 0.012, z: MIDDLE, yaw: 0 }, residentSeats: stand };
}

const rest = new THREE.Vector3(), tilt = new THREE.Quaternion(), axis = new THREE.Vector3(), flat = new THREE.Quaternion(), facing = new THREE.Euler();

// `users` have arrived. Whoever lies in it is carried along; the friend pushes to the same clock. Without
// `motion` it is held where it is for the moment, or level when the picture is a `still` one.
export function animateHammock(data, group, users, time, motion, still = false) {
  const sleeper = users.find((info) => info.sleeping && /^hammock_(sway|nap)$/.test(info.sharedStep));
  if (motion) {
    // It starts gently and dies down once it is empty.
    const passed = Math.max(0, Math.min(0.2, time - (data.time ?? time)));
    data.time = time;
    data.reach += Math.max(-passed / 4, Math.min(passed / 3, (sleeper ? 1 : 0) - data.reach));
    data.swing = SWING * data.reach * Math.sin(time * PACE);
  } else if (still) {
    data.swing = data.reach = 0;
    data.time = undefined;
  }
  data.sling.rotation.x = data.swing;
  if (!sleeper || sleeper.arrivalPose || sleeper.arrivalTurning) return;
  // Turned about the line between the hooks, from where the resident lies when it is still.
  const body = sleeper.group;
  axis.set(1, 0, 0).applyQuaternion(group.quaternion);
  tilt.setFromAxisAngle(axis, data.swing);
  rest.set(0, 0, MIDDLE).multiply(group.scale);
  // Bodies keep their size in a hammock made narrower for a small room.
  rest.x = sleeper.centeredSleepZ ?? 0;
  rest.applyQuaternion(group.quaternion).add(group.position);
  rest.y = sleeper.baseY;
  const hook = group.position.y + HANG * group.scale.y;
  rest.y -= hook;
  const side = point.set(0, 0, MIDDLE).multiply(group.scale).applyQuaternion(group.quaternion).add(group.position);
  body.position.set(rest.x - side.x, rest.y, rest.z - side.z).applyQuaternion(tilt);
  body.position.x += side.x;
  body.position.y += hook;
  body.position.z += side.z;
  // Read back from the turned body the angles are others: getting up starts from these.
  const lying = sleeper.lying ??= { tilt: 0, yaw: 0 };
  lying.tilt = sleeper.sleepTilt ?? 0;
  lying.yaw = sleeper.finalRotation ?? 0;
  body.quaternion.setFromEuler(facing.set(sleeper.sleepTilt ?? 0, sleeper.finalRotation ?? 0, 0, "YXZ")).premultiply(flat.copy(tilt));
}

// ------------------------------------------------------------------ in the hands
// What the resident holds. Returns false for a step done with empty hands.
export function addMildSeatProp(part, prop, activity) {
  if (activity !== "shared_azalea_water") return false;
  const add = (geometry, color, x = 0, y = 0, z = 0) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    return mesh;
  };
  // A small can with a long spout, held by the handle on top.
  add(rod(0.026, 0.031, 0.048), "#d9a441", 0, -0.032, 0);
  add(rod(0.0045, 0.008, 0.096, 10), "#d9a441", 0, -0.008, 0.058).rotation.x = 0.85;
  add(new THREE.TorusGeometry(0.019, 0.004, 8, 18, Math.PI), "#b9852f", 0, -0.01, 0).rotation.y = Math.PI / 2;
  const spout = new THREE.Object3D();
  spout.position.set(0, 0.024, 0.094);
  prop.add(spout);
  prop.userData.mildSeat = { spout };
  return true;
}
