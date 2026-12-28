// The pyeongsang (O-12): a low wooden bench where two friends share a watermelon, fan each other and
// nap in summer. The model, what the two hold and what lies between them. The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { stepSeconds } from "./step-clock.js";

export const PYEONGSANG = "pyeongsang";

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 24) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const WOOD = "#c99a63", DARK_WOOD = "#a87a48", RIND = "#3f8f4a", STRIPE = "#256233", PALE = "#e9f2c8", FLESH = "#ee4f4f", SEED = "#33241f";
const TRAY = "#8a5a36", STEEL = "#dfe6ea", PAPER = "#fff3df", TAEGEUK = ["#e4574c", "#3f78c2", "#f2c14e"];

function adder(ctx, group) {
  return (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, typeof color === "string" ? ctx._stdMat(color, 0.75) : color);
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
}

// A strip of the slice's triangle between two heights, `t` thick, its tip up.
const HIGH = 0.066, WIDE = 0.1;
function strip(low, high, t) {
  const half = (y) => WIDE / 2 * (1 - y / HIGH);
  const shape = new THREE.Shape([[-half(low), low], [half(low), low], [half(high), high], [-half(high), high]].map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
  geometry.translate(0, 0, -t / 2);
  return geometry;
}

// A slice standing on its rind: `bites` go from the tip down, `eaten` of them are gone.
function slice(add, to, eaten = 0) {
  const group = new THREE.Group();
  add(box(WIDE, 0.008, 0.021), RIND, 0, -0.007, 0, group);
  add(box(WIDE - 0.004, 0.006, 0.02), PALE, 0, 0, 0, group);
  const bites = group.userData.bites = [[0.044, HIGH], [0.023, 0.044], [0.003, 0.023]].map(([low, high], i) => {
    const bite = add(strip(low, high, 0.018), FLESH, 0, 0, 0, group);
    for (const side of [-1, 1]) for (let n = 0; n < i + 1; n++) add(ball(0.0026), SEED, (n - i / 2) * 0.022, (low + high) / 2 - 0.004, side * 0.0092, bite);
    return bite;
  });
  bites.forEach((bite, i) => { bite.visible = i >= eaten; });
  to.add(group);
  return group;
}

// The round tray with six places for slices or what is left of them.
const PLACES = [0, 1, 2, 3, 4, 5].map((i) => {
  const turn = (i + 0.5) * Math.PI / 3;
  return { x: Math.sin(turn) * 0.088, z: Math.cos(turn) * 0.088, turn };
});
function tray(add, to) {
  const group = new THREE.Group();
  add(rod(0.155, 0.145, 0.012, 32), TRAY, 0, 0.006, 0, group);
  add(new THREE.TorusGeometry(0.153, 0.006, 8, 36), TRAY, 0, 0.014, 0, group).rotation.x = Math.PI / 2;
  to.add(group);
  return group;
}
// Lying on the tray, tips to the middle; rinds only at the end.
function lay(add, to, eaten) {
  return PLACES.map(({ x, z, turn }) => {
    const one = slice(add, to, eaten);
    one.scale.setScalar(0.8);
    one.position.set(x * 1.35, 0.021, z * 1.35);
    one.rotation.set(-Math.PI / 2, turn, 0, "YXZ");
    return one;
  });
}

export function buildPyeongsang(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.pyeongsang = {};
  const top = data.top = 0.17;
  // Legs, a frame and boards with narrow gaps across the bench.
  for (const x of [-1, 1]) for (const z of [-1, 1]) add(box(0.06, top - 0.03, 0.06), DARK_WOOD, x * (w / 2 - 0.05), (top - 0.03) / 2, z * (d / 2 - 0.05));
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, w, 0.05, 0.035, 0, top - 0.04, side * (d / 2 - 0.0175), ctx._stdMat(DARK_WOOD, 0.75), 0.008);
    ctx._addRoundedBox(group, 0.035, 0.05, d - 0.07, side * (w / 2 - 0.0175), top - 0.04, 0, ctx._stdMat(DARK_WOOD, 0.75), 0.008);
  }
  add(box(w - 0.06, 0.012, d - 0.06), DARK_WOOD, 0, top - 0.024, 0);
  const boards = 9, pitch = w / boards;
  const slatMats = [WOOD, "#d3a670"].map((col) => {
    const mat = ctx._stdMat(col, 0.75).clone();
    mat.userData.pbrKind = "pyeongsang_wood";
    mat.userData.fallbackColor = col;
    ctx.kit?.syncDynamicMaterial?.(mat);
    return mat;
  });
  for (let i = 0; i < boards; i++) ctx._addRoundedBox(group, pitch - 0.006, 0.02, d, (i - (boards - 1) / 2) * pitch, top - 0.01, 0, slatMats[i % 2], 0.005);

  // Everything below is only there while somebody is on it.
  const work = data.work = new THREE.Group();
  work.position.y = top;
  work.visible = false;
  group.add(work);
  data.tray = tray(add, work);
  data.slices = lay(add, data.tray, 0);
  data.rinds = lay(add, data.tray, 3);
  // The melon behind its cut face, which stays where the knife is while the rest gets shorter.
  const melon = data.melon = new THREE.Group();
  melon.position.set(0.1, 0.012, 0.05);
  work.add(melon);
  data.rest = new THREE.Group();
  melon.add(data.rest);
  const r = 0.09;
  const shell = (color, size, from, length) => add(new THREE.SphereGeometry(size, 24, 14, from, length, 0, Math.PI / 2), color, 0, 0, 0, data.rest);
  shell(RIND, r, 0, Math.PI);
  for (let i = 0; i < 5; i++) shell(STRIPE, r + 0.0012, Math.PI * (i + 0.36) / 5, Math.PI * 0.056);
  const face = (size, color, z) => {
    const mesh = add(new THREE.CircleGeometry(size, 28, 0, Math.PI), color, 0, 0, z, melon);
    mesh.rotation.y = Math.PI;
    return mesh;
  };
  face(r, RIND, 0);
  face(r - 0.004, PALE, -0.0008);
  face(r - 0.011, FLESH, -0.0016);
  for (let i = 0; i < 7; i++) add(ball(0.003), SEED, Math.cos((i + 0.5) * Math.PI / 7) * 0.05, Math.sin((i + 0.5) * Math.PI / 7) * 0.05, -0.0022, melon);
  // A wooden headrest with a small cushion for the nap.
  const pillow = data.pillow = new THREE.Group();
  add(box(0.2, 0.018, 0.085), DARK_WOOD, 0, 0.009, 0, pillow);
  ctx._addRoundedBox(pillow, 0.19, 0.022, 0.08, 0, 0.026, 0, ctx._stdMat("#8fc9bd", 0.9), 0.01);
  work.add(pillow);

  const residentSeats = [1, -1].map((side) => ({ x: side * 0.34, y: top + 0.045, z: 0, yaw: -side * Math.PI / 2 }));
  // Whoever naps lies along the short side, the head at the back.
  const residentAnchor = { x: 0.36, y: top, z: 0, yaw: 0 };
  pillow.position.set(residentAnchor.x, 0, -0.21);
  return { liveTarget: null, height: top, residentAnchor, residentSeats };
}

const PHASES = { slice: "slice", wait: "slice", eat: "eat", fan: "fan", cool: "fan", nap: "nap", lull: "nap", stretch: "tidy", tidy: "tidy" };
const SLICE_SECONDS = 7, EAT_SECONDS = 18;

// `users` have arrived at this bench.
export function animatePyeongsang(data, users, time, motion) {
  const name = (info) => info.sharedStep.slice("pyeongsang_".length);
  const phase = users.length ? PHASES[name(users[0])] ?? null : null;
  const seconds = stepSeconds(data, phase, time, motion);
  data.work.visible = Boolean(phase);
  if (!phase) return;
  // A still picture shows a step half done.
  const spent = seconds ?? 25;
  const slicing = phase === "slice", eating = phase === "eat";
  const cut = slicing ? Math.min(6, Math.floor(spent / SLICE_SECONDS)) : 6;
  // Two slices at a time, one for each.
  const round = eating ? Math.min(2, Math.floor(spent / EAT_SECONDS)) : 3;
  data.melon.visible = slicing && cut < 6;
  data.rest.scale.z = 1.5 - cut * 0.2;
  data.slices.forEach((one, i) => { one.visible = slicing ? i < cut : eating && i >= (round + 1) * 2; });
  data.rinds.forEach((one, i) => { one.visible = !slicing && i < round * 2; });
  // Out of the way of the melon, and at the end in the hands of the one who clears up.
  data.tray.position.set(slicing ? -0.07 : phase === "nap" ? -0.1 : 0, 0, slicing ? -0.17 : phase === "nap" ? 0.27 : 0);
  data.tray.visible = !users.some((info) => name(info) === "tidy");
  data.pillow.visible = users.some((info) => ["nap", "stretch"].includes(name(info)));
  for (const info of users) {
    const bites = info.group?.userData.rig?.prop?.userData.bites;
    if (!bites) continue;
    const gone = motion ? Math.min(3, Math.floor((spent - round * EAT_SECONDS) / (EAT_SECONDS / 4))) : 1;
    bites.forEach((bite, i) => { bite.visible = i >= gone; });
  }
}

// A round paper fan, held at the bottom of its handle.
function fan(add, prop) {
  add(rod(0.0055, 0.0065, 0.07, 12), DARK_WOOD, 0, 0.022, 0);
  add(rod(0.062, 0.062, 0.004, 32), PAPER, 0, 0.112, 0).rotation.x = Math.PI / 2;
  add(new THREE.TorusGeometry(0.062, 0.003, 8, 36), DARK_WOOD, 0, 0.112, 0);
  for (const side of [-1, 1]) TAEGEUK.forEach((color, i) => {
    const turn = i * Math.PI * 2 / 3;
    add(ball(0.019), color, Math.sin(turn) * 0.021, 0.112 + Math.cos(turn) * 0.021, side * 0.0018).scale.z = 0.08;
  });
  prop.userData.fan = true;
}

// What the resident holds. Returns false for a step done with empty hands.
export function addPyeongsangProp(part, prop, activity) {
  const add = (geometry, color, x = 0, y = 0, z = 0, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    target.add(mesh);
    return mesh;
  };
  const step = /^shared_pyeongsang_(.+)$/.exec(activity)?.[1];
  if (step === "slice") {
    // The blade points away from the hand, its edge down.
    add(rod(0.007, 0.007, 0.05, 12), DARK_WOOD, 0, 0, 0).rotation.x = Math.PI / 2;
    add(box(0.003, 0.024, 0.1), STEEL, 0, -0.004, 0.073);
    return true;
  }
  if (["wait", "fan", "lull"].includes(step)) {
    fan(add, prop);
    return true;
  }
  if (step === "eat") {
    prop.userData.bites = slice(add, prop).userData.bites;
    return true;
  }
  if (step === "tidy") {
    const held = tray(add, prop);
    lay(add, held, 3);
    held.scale.setScalar(0.62);
    return true;
  }
  return false;
}
