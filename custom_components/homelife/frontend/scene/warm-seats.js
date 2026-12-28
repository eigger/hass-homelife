// The warm seats of the cold months (O-12): the heated part of an ondol floor, where two share a blanket
// and tangerines, and a fireplace to watch in the evening. The models, what the residents hold and what
// moves. The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { adder } from "./holiday.js";
import { merged } from "./yutnori.js";
import { stepSeconds } from "./step-clock.js";
import { POSES, beatAt, poseKeyOf } from "./pose-table.js";

export const ONDOL_NOOK = "ondol_nook";
export const FIREPLACE = "fireplace";

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 20) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const FLOOR = 0.018, PILLOW = 0.02;
const RED = "#c4545c", NAVY = "#4a6596", YELLOW = "#efc868", CREAM = "#fff3df", OAK = "#a8743f", OAK_DARK = "#7b4f2c";
const ORANGE = "#f39a35", PULP = "#f8b85c", PEEL = "#f2a64a", LEAF = "#4f8a4a";
const smooth = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };

// The latest step anybody shows: whoever is held at the one before does not hold the rest back.
function latest(phases, order, users) {
  let phase = null;
  for (const { sharedStep } of users) {
    const own = phases[sharedStep];
    if (own && (!phase || order.indexOf(own) > order.indexOf(phase))) phase = own;
  }
  return phase;
}

// ------------------------------------------------------------------ the warm floor
// The blanket over two laps: flat in the middle, up over the knees, down to the floor at the sides.
const HALF_X = 0.37, HALF_Z = 0.3;
const drape = (x, z) => 0.012 + 0.15 * smooth((Math.abs(x) - 0.13) / 0.1) * smooth((HALF_Z - 0.02 - Math.abs(z)) / 0.13);

// Patches of one color of the patchwork as a single mesh.
function patches(cells) {
  const step = 0.002;
  return merged(cells.map(([x0, x1, z0, z1]) => {
    const geometry = new THREE.PlaneGeometry(x1 - x0, z1 - z0, 6, 6).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    const at = geometry.attributes.position, normal = new THREE.Vector3();
    for (let i = 0; i < at.count; i++) {
      const x = at.getX(i), z = at.getZ(i);
      at.setY(i, drape(x, z));
      normal.set(drape(x - step, z) - drape(x + step, z), 2 * step, drape(x, z - step) - drape(x, z + step)).normalize();
      geometry.attributes.normal.setXYZ(i, normal.x, normal.y, normal.z);
    }
    return geometry;
  }));
}

function foldedBlanket(add, to, w, h, d) {
  const group = new THREE.Group();
  [RED, CREAM, NAVY].forEach((color, i) => add(box(w - (i === 1 ? w * 0.03 : 0), h / 3, d), color, 0, h * (i + 0.5) / 3, 0, group));
  add(box(w * 0.18, h * 1.02, d * 1.02), YELLOW, w * 0.2, h / 2, 0, group);
  to.add(group);
  return group;
}

function tangerine(add, to, r) {
  const group = new THREE.Group();
  add(ball(r), ORANGE, 0, 0, 0, group).scale.y = 0.84;
  add(rod(r * 0.13, r * 0.13, r * 0.22, 8), LEAF, 0, r * 0.88, 0, group);
  to.add(group);
  return group;
}

// A peel opened flat like a flower.
function peel(add, to, r) {
  const group = new THREE.Group();
  for (let i = 0; i < 5; i++) {
    const turn = i * Math.PI * 2 / 5, petal = add(ball(r * 0.62), PEEL, Math.sin(turn) * r * 0.75, 0, Math.cos(turn) * r * 0.75, group);
    petal.scale.set(0.62, 0.16, 1);
    petal.rotation.y = turn;
  }
  to.add(group);
  return group;
}

function basket(add, to, r, h) {
  const group = new THREE.Group();
  add(rod(r, r * 0.86, h, 24), OAK, 0, h / 2, 0, group);
  for (const y of [0.35, 0.95]) add(new THREE.TorusGeometry(r * (0.9 + y * 0.12), h * 0.09, 6, 28), OAK_DARK, 0, h * y, 0, group).rotation.x = Math.PI / 2;
  to.add(group);
  return group;
}

export function buildOndolNook(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.ondol = {};
  // Oiled paper, darker where the flue comes in.
  const floorMat = ctx._stdMat("#e6c274", 0.45).clone();
  floorMat.userData.pbrKind = "ondol_hanji";
  floorMat.userData.fallbackColor = "#e6c274";
  ctx.kit?.syncDynamicMaterial?.(floorMat);
  ctx._addRoundedBox(group, w, FLOOR, d, 0, FLOOR / 2, 0, floorMat, 0.005);
  for (const x of [-1, 0, 1]) add(box(0.003, 0.0012, d - 0.04), "#cda75a", x * w * 0.25, FLOOR, 0);
  for (const [r, color, y] of [[0.24, "#d8a955", 0.0006], [0.15, "#c58e42", 0.0012]]) add(rod(r, r, 0.001, 32), color, 0.08, FLOOR + y, -0.12).scale.z = 0.7;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, 0.28, PILLOW, 0.32, side * 0.4, FLOOR + PILLOW / 2, 0.04, ctx._stdMat(side < 0 ? NAVY : RED, 0.9), 0.009);
    ctx._addRoundedBox(group, 0.18, 0.004, 0.21, side * 0.4, FLOOR + PILLOW, 0.04, ctx._stdMat(CREAM, 0.9), 0.0015);
  }
  // A low chest at the wall with the bedding on it. The top blanket is the one that is taken.
  ctx._addRoundedBox(group, 0.56, 0.15, 0.17, 0, FLOOR + 0.075, -d / 2 + 0.09, ctx._stdMat(OAK_DARK, 0.6), 0.008);
  for (const side of [-1, 1]) add(box(0.25, 0.115, 0.004), OAK, side * 0.135, FLOOR + 0.075, -d / 2 + 0.176);
  add(rod(0.026, 0.026, 0.005, 20), "#dcb152", 0, FLOOR + 0.085, -d / 2 + 0.179).rotation.x = Math.PI / 2;
  ctx._addRoundedBox(group, 0.48, 0.045, 0.15, 0, FLOOR + 0.173, -d / 2 + 0.09, ctx._stdMat("#8fb7a4", 0.9), 0.015);
  ctx._addRoundedBox(group, 0.48, 0.045, 0.15, 0, FLOOR + 0.217, -d / 2 + 0.09, ctx._stdMat("#f1c7bd", 0.9), 0.015);
  data.folded = foldedBlanket(add, group, 0.46, 0.06, 0.145);
  data.folded.position.set(0, FLOOR + 0.24, -d / 2 + 0.09);

  const work = data.work = new THREE.Group();
  work.position.set(0, FLOOR, 0.04);
  work.visible = false;
  group.add(work);
  const blanket = data.blanket = new THREE.Group();
  work.add(blanket);
  const colors = [RED, CREAM, NAVY, YELLOW], cells = colors.map(() => []), across = 6, along = 5;
  for (let i = 0; i < across; i++) for (let j = 0; j < along; j++) {
    const x = (n) => -HALF_X + 2 * HALF_X * n / across, z = (n) => -HALF_Z + 2 * HALF_Z * n / along;
    cells[(i + 2 * j) % colors.length].push([x(i), x(i + 1), z(j), z(j + 1)]);
  }
  cells.forEach((own, i) => { add(patches(own), colors[i], 0, 0, 0, blanket).material.side = THREE.DoubleSide; });
  const fruit = data.basket = basket(add, work, 0.078, 0.034);
  fruit.position.set(0, 0.014, -0.04);
  data.fruit = [[-0.03, 0.03, -0.024], [0.03, 0.03, -0.024], [0, 0.03, 0.032], [-0.045, 0.028, 0.026], [0.046, 0.028, 0.026], [0, 0.056, 0]].map((place) => {
    const one = tangerine(add, fruit, 0.026);
    one.position.set(place[0], place[1] + 0.012, place[2]);
    return one;
  });
  data.peels = [[-0.035, 0.105], [0.04, 0.12], [-0.02, 0.165], [0.045, 0.18]].map(([x, z], i) => {
    const one = peel(add, work, 0.024);
    one.position.set(x, 0.02, z);
    one.rotation.y = i;
    return one;
  });
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.34, y: FLOOR + PILLOW + 0.045, z: 0.04, yaw: -side * Math.PI / 2 }));
  return { liveTarget: null, height: FLOOR + 0.3, residentAnchor: residentSeats[0], residentSeats };
}

const ONDOL_ORDER = ["tuck", "peel", "feed", "doze", "fold"];
const ONDOL_PHASE = {
  ondol_tuck: "tuck", ondol_peel: "peel", ondol_feed: "feed", ondol_taste: "feed",
  ondol_doze: "doze", ondol_warm: "doze", ondol_fold: "fold", ondol_gather: "fold",
};
const SPREAD_SECONDS = 5, PEEL_SECONDS = 20;

// `users` have arrived at this floor.
export function animateOndolNook(data, users, time, motion) {
  const phase = latest(ONDOL_PHASE, ONDOL_ORDER, users);
  const seconds = stepSeconds(data, phase, time, motion);
  const out = Boolean(phase) && phase !== "fold";
  data.work.visible = out;
  // In the last step it is in the hands of whoever folds it.
  data.folded.visible = !out && !users.some(({ sharedStep }) => sharedStep === "ondol_fold");
  // A still picture shows a step half done.
  const spent = seconds ?? (phase === "tuck" ? SPREAD_SECONDS : 26);
  if (out) {
    data.blanket.scale.x = phase === "tuck" ? 0.45 + 0.55 * smooth(spent / SPREAD_SECONDS) : 1;
    // One each at a time; the peels are laid down when the next one is taken.
    const taken = phase === "tuck" ? 0 : phase === "peel" ? 1 + Math.min(1, Math.floor(spent / PEEL_SECONDS)) : 2;
    data.fruit.forEach((one, i) => { one.visible = i < data.fruit.length - 2 * taken; });
    data.peels.forEach((one, i) => { one.visible = i < (phase === "peel" ? 2 * (taken - 1) : 2 * taken); });
  }
  for (const { group, sharedStep } of users) {
    const held = group?.userData.rig?.prop?.userData.warmSeat;
    if (!held) continue;
    if (sharedStep === "ondol_peel") {
      const open = Math.min(PEEL_SECONDS * 2 - 1, spent) % PEEL_SECONDS > PEEL_SECONDS * 0.45;
      held.whole.visible = !open;
      held.bare.visible = open;
    } else if (sharedStep === "ondol_feed") {
      const { name, u } = beatAt(POSES[poseKeyOf("shared_ondol_feed")].cycle, time, 0);
      held.bite.visible = !motion || name === "reach" || (name === "offer" && u < 0.5);
    }
  }
}

// ------------------------------------------------------------------ the fireplace
const BRICK = ["#a9604a", "#b87058", "#98523f"], STONE = "#d8cdbb", SOOT = "#2f2826";
const BACK = 0.24; // depth of the hearth

export function buildFireplace(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.fire = {};
  const wide = Math.min(0.86, w - 0.1), back = -d / 2, face = back + BACK, high = 0.52, hole = 0.42, open = 0.29;
  // Two pillars and a lintel of bricks around the opening.
  const wall = (x, y, width, height) => {
    add(box(width, height, BACK), "#7d5a4c", x, y + height / 2, back + BACK / 2);
    const rows = Math.round(height / 0.044), tall = height / rows;
    const bricks = BRICK.map(() => []);
    for (let row = 0; row < rows; row++) {
      const count = Math.max(1, Math.round(width / 0.1)), long = width / count, shift = row % 2 && count > 1 ? long / 2 : 0;
      for (let i = 0; i < count + (shift ? 1 : 0); i++) {
        const from = Math.max(0, i * long - shift), to = Math.min(width, (i + 1) * long - shift);
        bricks[(row * 2 + i) % 3].push(box(to - from - 0.007, tall - 0.007, 0.01).translate(x - width / 2 + (from + to) / 2, y + (row + 0.5) * tall, face + 0.003));
      }
    }
    bricks.forEach((parts, i) => { if (parts.length) add(merged(parts), BRICK[i]); });
  };
  const pillar = (wide - hole) / 2;
  for (const side of [-1, 1]) wall(side * (hole + pillar) / 2, 0, pillar, high);
  wall(0, open, hole, high - open);
  add(box(wide, high, 0.012), "#7d5a4c", 0, high / 2, back + 0.006);
  add(box(hole, open, 0.012), SOOT, 0, open / 2, back + 0.02);
  add(box(hole, 0.014, BACK), "#4a3f3b", 0, 0.007, back + BACK / 2);
  ctx._addRoundedBox(group, wide + 0.1, 0.045, BACK + 0.07, 0, high + 0.0225, back + BACK / 2 + 0.03, ctx._stdMat(OAK_DARK, 0.6), 0.01);
  ctx._addRoundedBox(group, wide + 0.06, 0.02, 0.15, 0, 0.01, face + 0.075, ctx._stdMat(STONE, 0.9), 0.005);
  // On the shelf: two candles, a clock and a picture; beside the opening a pile of wood.
  const shelf = high + 0.045;
  for (const x of [-0.36, -0.29]) {
    add(rod(0.02, 0.024, 0.01, 16), "#dcb152", x, shelf + 0.005, face - 0.05);
    add(rod(0.0095, 0.0095, x < -0.3 ? 0.09 : 0.06, 12), CREAM, x, shelf + (x < -0.3 ? 0.055 : 0.04), face - 0.05);
  }
  ctx._addRoundedBox(group, 0.11, 0.12, 0.045, 0, shelf + 0.06, face - 0.06, ctx._stdMat(OAK, 0.6), 0.02);
  add(rod(0.041, 0.041, 0.004, 28), CREAM, 0, shelf + 0.066, face - 0.036).rotation.x = Math.PI / 2;
  add(box(0.003, 0.026, 0.002), SOOT, 0, shelf + 0.077, face - 0.033);
  add(box(0.019, 0.003, 0.002), SOOT, 0.008, shelf + 0.066, face - 0.033);
  add(box(0.1, 0.12, 0.01), "#dcb152", 0.31, shelf + 0.06, face - 0.07).rotation.x = -0.1;
  add(box(0.082, 0.102, 0.004), "#8fb7a4", 0.31, shelf + 0.061, face - 0.063).rotation.x = -0.1;
  for (const [x, y] of [[-0.03, 0], [0.03, 0], [0, 0.05]]) {
    add(rod(0.028, 0.028, 0.13, 14), OAK_DARK, 0.45 + x, 0.048 + y, face + 0.08).rotation.x = Math.PI / 2;
    add(rod(0.021, 0.021, 0.132, 14), "#d9ab72", 0.45 + x, 0.048 + y, face + 0.08).rotation.x = Math.PI / 2;
  }
  // The rug and a cushion for each.
  ctx._addRoundedBox(group, 0.98, 0.012, 0.46, 0, 0.006, d / 2 - 0.24, ctx._stdMat("#8c4a4f", 0.95), 0.005);
  ctx._addRoundedBox(group, 0.9, 0.005, 0.38, 0, 0.0145, d / 2 - 0.24, ctx._stdMat("#ecd9b6", 0.95), 0.002);
  const z = d / 2 - 0.25;
  for (const side of [-1, 1]) ctx._addRoundedBox(group, 0.31, PILLOW, 0.29, side * 0.24, FLOOR + PILLOW / 2, z, ctx._stdMat(side < 0 ? "#5d7f74" : "#d08a4a", 0.9), 0.009);

  // Logs, embers, flames and their light on the hearthstone.
  const grate = new THREE.Group();
  grate.position.set(0, 0.014, back + BACK * 0.55);
  group.add(grate);
  for (const [x, y, lean, turn] of [[-0.055, 0.03, 0, 0.25], [0.055, 0.03, 0, -0.25], [0, 0.072, 0.12, 0]]) {
    const log = add(rod(0.024, 0.027, 0.27, 12), OAK_DARK, x * 0.2, y, x * 0.8, grate);
    log.rotation.set(0, turn, Math.PI / 2 + lean);
  }
  data.embers = new THREE.Mesh(merged(Array.from({ length: 11 }, (_, i) => new THREE.SphereGeometry(0.011 + (i % 3) * 0.003, 8, 6)
    .translate(Math.sin(i * 2.4) * 0.09, 0.008, Math.cos(i * 2.4) * 0.045))), new THREE.MeshBasicMaterial({ color: "#4a3a36" }));
  grate.add(data.embers);
  data.flames = [[0, 0.05, 0.16, "#ff8a2b"], [-0.07, 0.036, 0.11, "#ff9d38"], [0.07, 0.038, 0.12, "#ff7f2a"], [-0.028, 0.03, 0.115, "#ffc648"], [0.034, 0.03, 0.1, "#ffd35c"], [0, 0.02, 0.07, "#fff0b0"]].map(([x, r, h, color], i) => {
    const flame = new THREE.Mesh(new THREE.ConeGeometry(r, h, 10).translate(0, h / 2, 0), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }));
    flame.position.set(x, 0.045, i > 2 ? 0.03 : 0);
    grate.add(flame);
    return flame;
  });
  data.light = new THREE.Mesh(new THREE.CircleGeometry(0.5, 32, 0, Math.PI).rotateX(-Math.PI / 2).rotateY(Math.PI), new THREE.MeshBasicMaterial({ color: "#ffb04a", transparent: true, opacity: 0, depthWrite: false }));
  data.light.position.set(0, 0.0225, face + 0.005);
  data.light.scale.set(0.95, 1, 0.8);
  group.add(data.light);
  data.emberSprites = [];
  if (ctx.kit?.texEmber && ctx.quality !== "low") {
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.SpriteMaterial({
        map: ctx.kit.texEmber,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.scale.setScalar(0.055);
      sp.visible = false;
      sp.position.set((i - 1.5) * 0.06, 0.14, 0.03);
      grate.add(sp);
      data.emberSprites.push(sp);
    }
  }
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.24, y: FLOOR + PILLOW + 0.045, z, yaw: Math.PI + side * 0.22 }));
  return { liveTarget: null, height: shelf + 0.12, residentAnchor: residentSeats[0], residentSeats };
}

const FIRE_ORDER = ["light", "burn", "bank"];
const FIRE_PHASE = { fire_light: "light", fire_wait: "light", fire_gaze: "burn", fire_warm: "burn", fire_bank: "bank", fire_drowse: "bank" };
const COLD = new THREE.Color("#4a3a36"), GLOWING = new THREE.Color("#ff6a2a");

// How high the fire burns, 0..1: it takes for a while and goes down to embers at the end.
function fireLevel(phase, spent) {
  if (phase === "light") return smooth((spent - 4) / 16);
  if (phase === "burn") return 1;
  return phase === "bank" ? 1 - 0.88 * smooth((spent - 5) / 28) : 0;
}

export function animateFireplace(data, users, time, motion) {
  const phase = latest(FIRE_PHASE, FIRE_ORDER, users);
  const seconds = stepSeconds(data, phase, time, motion);
  const level = data.level = fireLevel(phase, seconds ?? (phase === "bank" ? 22 : 12));
  data.embers.material.color.copy(COLD).lerp(GLOWING, Math.min(1, level * 3));
  data.flames.forEach((flame, i) => {
    flame.visible = level > 0.04;
    const lick = motion ? 0.14 * Math.sin(time * (7.3 + i) + i * 2.1) + 0.08 * Math.sin(time * (12.1 - i) + i) : 0;
    flame.scale.set(0.45 + 0.55 * level, Math.max(0.05, level * (1 + lick)), 0.45 + 0.55 * level);
    flame.rotation.z = motion ? 0.09 * Math.sin(time * (3.1 + i * 0.4) + i * 1.7) : 0;
  });
  data.light.visible = level > 0.04;
  data.light.material.opacity = level * (0.3 + (motion ? 0.035 * Math.sin(time * 6.1) + 0.025 * Math.sin(time * 9.7) : 0));
  if (data.emberSprites?.length) {
    data.emberSprites.forEach((sp, i) => {
      sp.visible = level > 0.15;
      if (!sp.visible) return;
      const p = motion ? ((time * 0.65 + i * 0.27) % 1) : (0.25 + i * 0.18);
      sp.position.set((i - 1.5) * 0.06 + (motion ? Math.sin(time * 3.2 + i * 1.9) * 0.022 : 0), 0.11 + p * 0.18, 0.025);
      sp.scale.setScalar(0.045 * level * (1 - p * 0.45));
      sp.material.opacity = level * 0.85 * (1 - p);
    });
  }
}

// ------------------------------------------------------------------ in the hands
// What the resident holds. Returns false for a step done with empty hands.
export function addWarmSeatProp(part, prop, activity) {
  const step = activity?.startsWith("shared_") ? activity.slice("shared_".length) : null;
  const add = (geometry, color, x = 0, y = 0, z = 0, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    target.add(mesh);
    return mesh;
  };
  const held = {};
  if (step === "ondol_peel") {
    held.whole = tangerine(add, prop, 0.022);
    held.bare = new THREE.Group();
    prop.add(held.bare);
    for (let i = 0; i < 7; i++) {
      const turn = i * Math.PI * 2 / 7, slice = add(ball(0.011), PULP, Math.sin(turn) * 0.0085, 0.002, Math.cos(turn) * 0.0085, held.bare);
      slice.scale.set(0.62, 1.35, 0.95);
      slice.rotation.y = turn;
    }
    peel(add, held.bare, 0.024).position.y = -0.013;
    held.bare.visible = false;
  } else if (step === "ondol_feed") {
    held.bite = add(ball(0.0125), PULP);
    held.bite.scale.set(0.6, 0.75, 1.3);
  } else if (step === "ondol_fold") {
    foldedBlanket(add, prop, 0.17, 0.045, 0.1).position.y = -0.012;
  } else if (step === "ondol_gather") {
    const own = basket(add, prop, 0.07, 0.03);
    own.scale.x = 1.15;
    [[-0.028, 0.012], [0.03, 0.02], [0.006, -0.026]].forEach(([x, z], i) => {
      const one = peel(add, own, 0.02);
      one.position.set(x, 0.034, z);
      one.rotation.set(0.25, i * 1.3, 0);
    });
    tangerine(add, own, 0.018).position.set(-0.035, 0.042, -0.024);
  } else if (step === "fire_light") {
    // A long match, burning at the far end.
    add(rod(0.0024, 0.0024, 0.095, 6), "#d9ab72", 0, -0.045, 0);
    const flame = new THREE.Mesh(ball(0.0065), new THREE.MeshBasicMaterial({ color: "#ffc94d" }));
    flame.position.y = -0.094;
    flame.scale.y = 1.4;
    prop.add(flame);
  } else if (step === "fire_bank") {
    add(rod(0.0042, 0.0042, 0.13, 8), "#4b4a4d", 0, -0.05, 0);
    add(rod(0.0062, 0.0062, 0.036, 10), "#dcb152", 0, 0.02, 0);
    add(rod(0.0036, 0.0036, 0.022, 8), "#4b4a4d", 0, -0.112, 0.008).rotation.x = 1.1;
  } else return false;
  prop.userData.warmSeat = held;
  return true;
}
