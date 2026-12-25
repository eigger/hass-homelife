// The kimjang mat and the kimchi refrigerator (O-12): models, what the two friends hold and the parts
// that move while they work. The poses are in pose-table.js, the drawer of the refrigerator moves
// with the hands in work-motion.js.
import * as THREE from "../vendor/three.module.min.js";
import { stepSeconds } from "./step-clock.js";
import { POSES, beatAt } from "./pose-table.js";

export const KIMJANG_KINDS = ["kimjang_mat", "kimchi_fridge"];

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 24) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const CREAM = "#fff3df", DARK = "#3d4657", TUB = "#b04a3c", SPICE = "#d4402b", LID = "#d95745", BOX = "#e9f0ee", GLOVE = "#f0788c";
const RAW = ["#f3f4d8", "#9cc56a"], RED = ["#e2643c", "#a8542c"];
const dyed = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.8 });

function adder(ctx, group) {
  return (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, typeof color === "string" ? ctx._stdMat(color, 0.8) : color);
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
}

// Half a napa cabbage lying down, its leaves along z. Materials are its own: seasoning dyes it.
function cabbage(add, to, [body, leaf] = RAW, size = 1) {
  const group = new THREE.Group();
  const mats = [dyed(body), dyed(leaf)];
  add(ball(0.05), mats[0], 0, 0.028, -0.012, group).scale.set(0.8, 0.56, 1.1);
  add(ball(0.05), mats[1], 0, 0.028, 0.03, group).scale.set(0.96, 0.5, 0.9);
  for (const side of [-1, 1]) add(ball(0.03), mats[1], side * 0.026, 0.034, 0.046, group).scale.set(0.8, 0.5, 1.2);
  group.scale.setScalar(size);
  group.userData.mats = mats;
  to.add(group);
  return group;
}

// The kimchi box: `lid` is separate so that it can be off.
function kimchiBox(add, to) {
  const group = new THREE.Group();
  add(box(0.2, 0.09, 0.13), BOX, 0, 0.045, 0, group);
  add(box(0.17, 0.004, 0.1), "#8f3a2a", 0, 0.09, 0, group);
  const lid = add(box(0.21, 0.018, 0.14), LID, 0, 0.099, 0, group);
  for (const side of [-1, 1]) add(box(0.012, 0.03, 0.05), LID, side * 0.105, 0.08, 0, group);
  to.add(group);
  return { group, lid };
}

function mat(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  ctx._addRoundedBox(group, w, 0.014, d, 0, 0.007, 0, ctx._stdMat("#e08a98", 0.9), 0.006);
  ctx._addRoundedBox(group, w - 0.07, 0.004, d - 0.07, 0, 0.0155, 0, ctx._stdMat("#fae3df", 0.9), 0.0015);
  // The edges stand up a little and are snapped together at the corners.
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, w - 0.04, 0.034, 0.016, 0, 0.026, side * (d / 2 - 0.01), ctx._stdMat("#e08a98", 0.9), 0.006);
    ctx._addRoundedBox(group, 0.016, 0.034, d - 0.04, side * (w / 2 - 0.01), 0.026, 0, ctx._stdMat("#e08a98", 0.9), 0.006);
    for (const end of [-1, 1]) add(ball(0.012), CREAM, side * (w / 2 - 0.022), 0.04, end * (d / 2 - 0.022));
  }
  const floor = data.floor = 0.018;
  // Everything below is only there while somebody makes kimchi.
  const work = data.work = new THREE.Group();
  work.position.y = floor;
  work.visible = false;
  group.add(work);
  const vessel = (color, r, h) => {
    const one = new THREE.Group();
    add(rod(r, r * 0.86, h, 32), color, 0, h / 2, 0, one);
    add(new THREE.TorusGeometry(r, 0.007, 8, 32), color, 0, h, 0, one).rotation.x = Math.PI / 2;
    work.add(one);
    return one;
  };
  // Salting: a strainer with a cabbage before one, a bowl of seasoning before the other.
  const strainer = data.strainer = vessel("#7fb7c9", 0.095, 0.05);
  strainer.position.x = 0.12;
  add(rod(0.086, 0.086, 0.004), "#cfe3ea", 0, 0.044, 0, strainer);
  data.salted = cabbage(add, strainer, RAW, 1.05);
  data.salted.position.y = 0.05;
  data.salt = [0, 1, 2, 3, 4].map(() => add(ball(0.005), "#ffffff", 0, 0, 0, work));
  const bowl = data.bowl = vessel(TUB, 0.095, 0.05);
  bowl.position.x = -0.12;
  data.mix = new THREE.Group();
  data.mix.position.y = 0.05;
  add(ball(0.084), SPICE, 0, 0, 0, data.mix).scale.y = 0.2;
  // Radish, spring onion and chili in it.
  for (let i = 0; i < 9; i++) {
    const shred = add(box(0.03, 0.005, 0.006), ["#fff3df", "#79b86a", "#a82a1e"][i % 3], Math.cos(i * 2.4) * (0.022 + i * 0.005), 0.015 - i * 0.0009, Math.sin(i * 2.4) * (0.022 + i * 0.005), data.mix);
    shred.rotation.y = i * 1.3;
  }
  bowl.add(data.mix);
  // Rubbing: one large tub between the two, wider than deep.
  const tub = data.tub = vessel(TUB, 0.17, 0.045);
  tub.scale.z = 1.25;
  data.spice = add(ball(0.155), SPICE, 0, 0.044, 0, tub);
  data.spice.scale.y = 0.08;
  // In the hands of seat 0 and seat 1 (0, 1), finished ones at the ends (2, 3).
  data.heads = [[0.11, 0], [-0.11, 0], [0.02, -0.14], [-0.02, 0.14]].map(([x, z], i) => {
    const one = cabbage(add, work, i < 2 ? RAW : RED, i < 2 ? 1.05 : 0.9);
    one.position.set(x, 0.05, z);
    one.rotation.y = i < 2 ? (i ? Math.PI : 0) : Math.PI / 2;
    return one;
  });
  // Cabbages waiting for their turn at one end, the box at the other.
  data.pile = [[0.1, 0, -0.28], [-0.02, 0, -0.29], [-0.14, 0, -0.28], [0.04, 0.045, -0.285]].map(([x, y, z], i) => {
    const one = cabbage(add, work, RAW, 1.05);
    one.position.set(x, y, z);
    one.rotation.y = 0.3 - i * 0.2;
    return one;
  });
  const { group: crate, lid } = kimchiBox(add, work);
  data.crate = crate;
  data.crateLid = lid;
  data.packed = [-0.055, 0, 0.055].map((x) => {
    const one = cabbage(add, crate, RED, 0.7);
    one.position.set(x, 0.082, 0);
    return one;
  });
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.3, y: floor + 0.045, z: 0, yaw: -side * Math.PI / 2 }));
  return { height: 0.045, residentAnchor: residentSeats[0], residentSeats };
}

// The upright kind: a door above, two drawers below. The upper drawer slides out for the hands.
const SLIDE = 0.2;
function fridge(ctx, group, w, d, data) {
  const add = adder(ctx, group), shell = "#e9e4da", front = "#c9574a", height = 1.08, z = d / 2 - 0.03;
  const panel = (y, h, to, at) => {
    ctx._addRoundedBox(to, w - 0.012, h, 0.034, 0, y, at, ctx._stdMat(front, 0.45), 0.012);
    return add(box(w * 0.5, 0.014, 0.014), CREAM, 0, y + h / 2 - 0.028, at + 0.024, to);
  };
  // The case is open at the front where the drawer slides.
  add(box(w - 0.03, 0.02, d - 0.06), DARK, 0, 0.01, -0.01);
  ctx._addRoundedBox(group, w, 0.135, d - 0.045, 0, 0.0875, -0.0225, ctx._stdMat(shell, 0.5), 0.012);
  ctx._addRoundedBox(group, w, height - 0.31, d - 0.045, 0, (height + 0.31) / 2, -0.0225, ctx._stdMat(shell, 0.5), 0.012);
  for (const side of [-1, 1]) add(box(0.02, 0.17, d - 0.05), shell, side * (w / 2 - 0.01), 0.23, -0.022);
  add(box(w - 0.02, 0.17, 0.02), shell, 0, 0.23, -d / 2 + 0.012);
  panel(0.0875, 0.135, group, z + 0.012);
  panel((height + 0.31) / 2 + 0.002, height - 0.32, group, z + 0.012).position.y = 0.345;
  add(box(0.11, 0.034, 0.004), DARK, 0, height - 0.12, z + 0.031);
  data.light = add(ball(0.006), new THREE.MeshBasicMaterial({ color: "#7ce0d3" }), 0.03, height - 0.12, z + 0.033);
  // The drawer with a box of kimchi on the cook's right, which is open, and room beside it.
  const drawer = data.drawer = new THREE.Group();
  group.add(drawer);
  const handle = panel(0.232, 0.142, drawer, z + 0.012);
  const inner = w - 0.07;
  add(box(inner, 0.008, d - 0.1), "#f4f8f8", 0, 0.165, -0.02, drawer);
  for (const side of [-1, 1]) add(box(0.008, 0.075, d - 0.1), "#f4f8f8", side * inner / 2, 0.2, -0.02, drawer);
  const x = -(inner / 4 + 0.004), inside = z - 0.105;
  add(box(inner / 2 - 0.02, 0.09, 0.17), BOX, x, 0.212, inside, drawer);
  add(box(inner / 2 - 0.04, 0.004, 0.15), "#8f3a2a", x, 0.258, inside, drawer);
  for (const [i, at] of [-0.04, 0.035].entries()) {
    const one = cabbage(add, drawer, RED, 0.75);
    one.position.set(x, 0.24, inside + at);
    one.rotation.y = Math.PI / 2 + i * 0.4;
  }
  group.userData.contacts = {
    kimchi_fridge: { drawer, slide: SLIDE, handle: handle.position.toArray().map((v, i) => (i === 2 ? v + 0.008 : v)), source: [x, 0.262, inside], slot: [-x, 0.2, inside] },
  };
  return { height, residentAnchor: { x: 0, y: 0, z: d / 2 + SLIDE + 0.13, yaw: Math.PI } };
}

const BUILDERS = { kimjang_mat: mat, kimchi_fridge: fridge };
export function buildKimjang(ctx, group, kind, w, d) {
  const data = group.userData.kimjang = { kind };
  return { liveTarget: null, ...BUILDERS[kind](ctx, group, w, d, data) };
}

const from = RAW.map((c) => new THREE.Color(c)), to = RED.map((c) => new THREE.Color(c));
const dye = (one, amount) => one.userData.mats.forEach((material, i) => material.color.lerpColors(from[i], to[i], amount));
const RUB_SECONDS = 30, PACK_SECONDS = 9;

function animateMat(data, id, users, residents, time, motion) {
  // The step of the two; the one with the box may be on the way to the refrigerator.
  const shown = users.find((info) => info.sharedStep !== "kimjang_store")?.sharedStep ?? null;
  const step = shown === "kimjang_season" ? "kimjang_salt" : shown === "kimjang_taste" ? "kimjang_feed" : shown;
  const seconds = stepSeconds(data, step, time, motion);
  data.work.visible = Boolean(step);
  if (!step) return;
  const spent = seconds ?? 1e9;
  const is = (name) => step === `kimjang_${name}`;
  const salting = is("salt"), rubbing = is("rub"), feeding = is("feed"), packing = is("pack"), tidying = is("tidy");
  // Washed up at the end: the tub upside down with the other two on it.
  data.strainer.visible = data.bowl.visible = salting || tidying;
  data.salted.visible = data.mix.visible = salting;
  data.spice.visible = !tidying;
  for (const [vessel, x] of [[data.strainer, 1], [data.bowl, -1]]) {
    vessel.rotation.x = tidying ? Math.PI : 0;
    vessel.position.set(x * (tidying ? 0.09 : 0.12), tidying ? 0.097 : 0, 0);
  }
  data.tub.rotation.x = tidying ? Math.PI : 0;
  data.tub.position.y = tidying ? 0.047 : 0;
  data.mix.rotation.y = motion ? time * 0.9 : 0.4;
  const salter = salting && motion && users.find((info) => info.sharedStep === "kimjang_salt");
  const pouring = salter && beatAt(POSES.shared_kimjang_salt.cycle, time, salter.idlePhase).name === "salt";
  data.salt.forEach((grain, i) => {
    const fall = (time * 1.6 + i / 5) % 1;
    grain.visible = Boolean(pouring);
    if (pouring) grain.position.set(0.12 + Math.sin(i * 2.1) * 0.022, 0.18 - fall * fall * 0.09, Math.cos(i * 2.1) * 0.03);
  });
  data.tub.visible = rubbing || feeding || tidying;
  const color = rubbing ? Math.min(1, spent / RUB_SECONDS) : 1;
  data.heads.forEach((one, i) => {
    one.visible = i < 2 ? rubbing || feeding : feeding;
    if (i < 2) dye(one, color);
  });
  data.pile.forEach((one, i) => { one.visible = salting || (rubbing && i < 2); });
  data.crate.visible = packing || (tidying && ![...residents].some((info) => info.sharedStep === "kimjang_store" && info.sharedId === id));
  // Open between the two while they fill it, then shut and out of the way.
  data.crate.position.set(0, 0, tidying ? -0.27 : 0);
  data.crate.scale.setScalar(tidying ? 1 : 1.15);
  data.crateLid.visible = tidying;
  data.packed.forEach((one, i) => { one.visible = packing && (i === 0 || spent >= i * PACK_SECONDS); });
}

// `users` have arrived at this object; `residents` is everybody.
export function animateKimjang(data, id, users, residents, time, motion) {
  if (data.work) animateMat(data, id, users, residents, time, motion);
  else data.light.visible = users.length > 0;
  for (const { group, sharedStep, idlePhase } of users) {
    // The bite is gone once the friend has eaten it, and back for the next one.
    const bite = sharedStep === "kimjang_feed" && group?.userData.rig?.prop?.userData.bite;
    if (!bite) continue;
    const { name, u } = beatAt(POSES.shared_kimjang_feed.cycle, time, 0);
    bite.visible = !motion || name === "reach" || (name === "offer" && u < 0.55);
  }
}

// What the resident holds. Returns false for a step done with empty hands.
export function addKimjangProp(part, prop, activity) {
  const add = (geometry, color, x, y, z, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    if (typeof color === "string") mesh.material.color.set(color);
    else mesh.material = color;
    target.add(mesh);
    return mesh;
  };
  if (activity === "shared_kimjang_feed") {
    const bite = prop.userData.bite = new THREE.Group();
    prop.add(bite);
    // A strip torn off along the leaf.
    add(ball(0.013), RED[0], 0, 0, -0.012, bite).scale.set(0.8, 0.6, 1.7);
    add(ball(0.012), RED[1], 0, -0.003, 0.01, bite).scale.set(1.1, 0.5, 1.5);
    return true;
  }
  if (activity === "shared_kimjang_pack") {
    cabbage(add, prop, RED, 0.72);
    return true;
  }
  if (activity === "shared_kimjang_store") {
    const { group } = kimchiBox(add, prop);
    group.scale.setScalar(0.62);
    group.rotation.y = Math.PI / 2;
    return true;
  }
  if (activity === "shared_kimjang_tidy") {
    add(box(0.075, 0.012, 0.055), "#8fd0c4", 0, 0, 0);
    add(box(0.076, 0.013, 0.012), CREAM, 0, 0, 0.012);
    return true;
  }
  return false;
}

// Rubber gloves for everybody whose hands touch the seasoning.
export function addGloves(rig, activity) {
  if (!rig?.spine || !/^shared_kimjang_(season|rub|feed|taste|pack)$/.test(activity ?? "")) return;
  const material = new THREE.MeshStandardMaterial({ color: GLOVE, roughness: 0.45 });
  for (const hand of rig.hands) {
    const glove = new THREE.Mesh(ball(0.0245), material);
    glove.position.y = 0.002;
    const cuff = new THREE.Mesh(rod(0.023, 0.0215, 0.02, 16), material);
    cuff.position.set(0, 0.02, -0.003);
    hand.add(glove, cuff);
  }
}
