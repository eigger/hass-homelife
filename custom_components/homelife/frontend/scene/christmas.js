// Christmas (O-12): a tree that is hung with ornaments and lit, and a rug with presents that are swapped,
// opened, held up and hugged. The models, what the residents hold and what moves. The poses are in
// pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { adder } from "./holiday.js";
import { merged } from "./yutnori.js";
import { stepSeconds } from "./step-clock.js";

export const CHRISTMAS_TREE = "christmas_tree";
export const GIFT_BOXES = "gift_boxes";
export const PRESENTS = ["bear", "scarf", "mug", "globe"];

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 20) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const RED = "#c8404b", GOLD = "#efc04a", GREEN = "#3f7d56", BLUE = "#5b86b8", CREAM = "#fff4dd", BARK = "#7a5236", FIR = ["#2f6b4b", "#38785a"];
const UNIT = 1.55; // a resident's scale

function star(add, to, r) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const far = i % 2 ? r * 0.46 : r, turn = i * Math.PI / 5;
    shape[i ? "lineTo" : "moveTo"](Math.sin(turn) * far, Math.cos(turn) * far);
  }
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: r * 0.3, bevelEnabled: false });
  geometry.translate(0, 0, -r * 0.15);
  return add(geometry, GOLD, 0, 0, 0, to);
}

// About its middle, with the small cap it hangs from.
function ornament(add, to, color, r = 0.026) {
  const group = new THREE.Group();
  add(ball(r), color, 0, 0, 0, group);
  add(rod(r * 0.3, r * 0.3, r * 0.4, 10), GOLD, 0, r * 1.05, 0, group);
  to.add(group);
  return group;
}

// A present with a ribbon over the top; its lid comes off.
function present(add, to, w, h, d, paper, ribbon) {
  const group = new THREE.Group(), lid = new THREE.Group(), high = Math.min(h * 0.26, 0.03);
  const base = new THREE.Group();
  group.add(base, lid);
  add(box(w, h - high, d), paper, 0, (h - high) / 2, 0, base);
  add(box(w * 0.16, h - high, d * 1.02), ribbon, 0, (h - high) / 2, 0, base);
  add(box(w * 1.02, h - high, d * 0.16), ribbon, 0, (h - high) / 2, 0, base);
  lid.position.y = h - high;
  add(box(w * 1.06, high, d * 1.06), paper, 0, high / 2, 0, lid);
  add(box(w * 0.16, high * 1.04, d * 1.08), ribbon, 0, high / 2, 0, lid);
  add(box(w * 1.08, high * 1.04, d * 0.16), ribbon, 0, high / 2, 0, lid);
  for (const side of [-1, 1]) {
    const loop = add(new THREE.TorusGeometry(w * 0.13, w * 0.035, 6, 14), ribbon, side * w * 0.13, high + w * 0.09, 0, lid);
    loop.rotation.z = side * 0.5;
    loop.scale.y = 0.75;
  }
  to.add(group);
  return { group, lid, shut: h - high };
}

// What is inside. About its middle, as large as two hands can hold.
function presentModel(add, to, kind) {
  const group = new THREE.Group();
  if (kind === "scarf") {
    for (let i = 0; i < 4; i++) add(rod(0.024 - i * 0.003, 0.024 - i * 0.003, 0.007, 18), i % 2 ? CREAM : RED, 0, (i - 1.5) * 0.007, 0, group);
    for (let i = 0; i < 4; i++) add(box(0.016, 0.012, 0.006), i % 2 ? CREAM : RED, 0.012, -0.012 - i * 0.011, 0.022, group);
  } else if (kind === "mug") {
    add(rod(0.018, 0.016, 0.034, 20), BLUE, 0, 0, 0, group);
    add(rod(0.0155, 0.0155, 0.002, 20), "#6a4430", 0, 0.0172, 0, group);
    add(rod(0.0183, 0.0178, 0.006, 20), CREAM, 0, 0.004, 0, group);
    add(new THREE.TorusGeometry(0.01, 0.003, 8, 16), BLUE, 0.021, 0, 0, group);
  } else if (kind === "globe") {
    add(rod(0.017, 0.021, 0.012, 20), RED, 0, -0.018, 0, group);
    add(ball(0.0215), "#d8ecf4", 0, 0.004, 0, group).material.opacity = 0.45;
    group.children.at(-1).material.transparent = true;
    add(rod(0.0165, 0.0135, 0.005, 18), "#ffffff", 0, -0.0105, 0, group);
    add(new THREE.ConeGeometry(0.008, 0.021, 10), GREEN, 0, 0.002, 0, group);
    for (let i = 0; i < 5; i++) add(ball(0.0018), "#ffffff", Math.cos(i * 2.4) * 0.012, 0.004 + (i % 3) * 0.004, Math.sin(i * 2.4) * 0.012, group);
  } else {
    const fur = "#b98553", light = "#ecd0a4";
    add(ball(0.0175), fur, 0, -0.013, 0, group);
    add(ball(0.0105), light, 0, -0.013, 0.0095, group);
    add(ball(0.0155), fur, 0, 0.011, 0, group);
    add(ball(0.0065), light, 0, 0.0075, 0.013, group);
    add(ball(0.0024), "#33251e", 0, 0.0095, 0.0195, group);
    for (const side of [-1, 1]) {
      add(ball(0.0056), fur, side * 0.0115, 0.0235, 0, group);
      add(ball(0.0019), "#33251e", side * 0.0055, 0.0145, 0.0137, group);
      add(ball(0.0064), fur, side * 0.0165, -0.009, 0.005, group);
      add(ball(0.0072), fur, side * 0.009, -0.0265, 0.008, group);
    }
    add(box(0.014, 0.006, 0.005), RED, 0, -0.001, 0.0135, group);
  }
  to.add(group);
  return group;
}

// ------------------------------------------------------------------ the tree
// The tiers from below: foot, radius and height. Only the lower part of each is seen.
const TIERS = [[0.13, 0.27, 0.3], [0.27, 0.225, 0.27], [0.41, 0.175, 0.24], [0.54, 0.12, 0.2]];
const TIP = 0.74, MIDDLE = -0.12;
const EACH = 6; // ornaments hung by each of two
export const surface = (y) => Math.max(...TIERS.map(([foot, r, h]) => (y >= foot && y <= foot + h ? r * (1 - (y - foot) / h) : 0)));

export function buildChristmasTree(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.christmasTree = { trimmed: true };
  add(rod(0.3, 0.31, 0.012, 36), RED, 0, 0.006, MIDDLE);
  add(rod(0.27, 0.27, 0.004, 36), CREAM, 0, 0.0135, MIDDLE);
  add(rod(0.085, 0.068, 0.09, 20), "#a8683f", 0, 0.06, MIDDLE);
  add(new THREE.TorusGeometry(0.084, 0.007, 8, 28), GOLD, 0, 0.1, MIDDLE).rotation.x = Math.PI / 2;
  add(rod(0.028, 0.034, 0.1, 12), BARK, 0, 0.13, MIDDLE);
  TIERS.forEach(([foot, r, h], i) => add(new THREE.ConeGeometry(r, h, 24), FIR[i % 2], 0, foot + h / 2, MIDDLE));

  // Two on the right for every two on the left, from below: seat 0 hangs its own side first.
  const colors = [RED, GOLD, BLUE, CREAM];
  data.spots = [1, -1].flatMap((side) => Array.from({ length: EACH }, (_, i) => {
    const y = [0.17, 0.2, 0.31, 0.34, 0.45, 0.57][i], turn = side * [0.35, 1.35, 0.75, 1.8, 0.4, 1][i];
    const r = surface(y) + 0.006;
    return new THREE.Vector3(Math.sin(turn) * r, y, MIDDLE + Math.cos(turn) * r);
  }));
  data.ornaments = data.spots.map((spot, i) => {
    const one = ornament(add, group, colors[(i + Math.floor(i / EACH)) % colors.length]);
    one.position.copy(spot);
    return one;
  });
  data.star = new THREE.Group();
  star(add, data.star, 0.062);
  data.star.position.set(0, TIP + 0.045, MIDDLE);
  group.add(data.star);
  data.starAt = data.star.position.clone();

  // Small lights wound around, two circuits that take turns.
  const bulbs = [[], []];
  for (let i = 0; i < 44; i++) {
    const u = i / 43, y = 0.15 + u * 0.53, turn = u * Math.PI * 9, r = surface(y) + 0.003;
    bulbs[i % 2].push(new THREE.SphereGeometry(0.0085, 8, 6).translate(Math.sin(turn) * r, y, MIDDLE + Math.cos(turn) * r));
  }
  data.lights = bulbs.map((parts, i) => {
    const mesh = new THREE.Mesh(merged(parts), new THREE.MeshBasicMaterial({ color: ["#ffe08a", "#ffb0a0"][i] }));
    group.add(mesh);
    return mesh;
  });
  // On each side of the tree, turned to it.
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.38, y: 0, z: 0.17, yaw: Math.PI + side * Math.atan2(0.38, 0.29) }));
  return { liveTarget: null, height: TIP + 0.1, residentAnchor: residentSeats[0], residentSeats };
}

const HANG = 4.6; // seconds from one ornament to the next
const FLY = 0.7;
const from = new THREE.Vector3();
const PHASES = ["hang", "star", "light"];
const PHASE = { tree_hang: "hang", tree_pass: "hang", tree_star: "star", tree_cheer: "star", tree_light: "light", tree_admire: "light" };
const smooth = (u) => u * u * (3 - 2 * u);

// From the hand to its place in a small arc.
function fly(data, one, to, hand, u) {
  if (hand && u < 1) {
    data.ornaments[0].parent.worldToLocal(hand.getWorldPosition(from));
    one.position.lerpVectors(from, to, smooth(u));
    one.position.y += Math.sin(u * Math.PI) * 0.05;
  } else one.position.copy(to);
}

// `trimmed` is what the server says. `users` have arrived at this tree.
export function animateChristmasTree(data, users, time, motion) {
  let phase = null, hanger = null;
  // Whoever has a friend leaves half of them, also before the friend is there.
  const alone = users.length < 2 && !users[0]?.sharedPeer;
  for (const info of users) {
    const own = PHASE[info.sharedStep];
    if (own && (!phase || PHASES.indexOf(own) > PHASES.indexOf(phase))) phase = own;
  }
  if (phase === "hang") hanger = users.find(({ sharedStep }) => sharedStep === "tree_hang") ?? null;
  // Without a hanger (one is still on the way or held by the player) the box tells whose turn it is.
  const passer = users.find(({ sharedStep }) => sharedStep === "tree_pass");
  const second = (hanger?.seatIndex ?? (phase === "hang" && passer ? 1 - (passer.seatIndex ?? 0) : 0)) === 1;
  const seconds = stepSeconds(data, phase && `${phase}${second}`, time, motion);
  const spent = seconds ?? HANG * 3.5;
  let hung = data.trimmed ? data.spots.length : 0, moving = -1;
  if (phase === "hang") {
    const first = second ? EACH : 0, room = alone ? data.spots.length : EACH;
    // The first is let go of after a while in the hand.
    const done = hanger ? Math.min(room, Math.floor(spent / HANG)) : 0;
    hung = first + done;
    if (motion && done && spent - done * HANG < FLY) moving = hung - 1;
  } else if (phase) hung = data.spots.length;
  data.ornaments.forEach((one, i) => {
    one.visible = i < hung;
    if (i === moving) fly(data, one, data.spots[i], hanger.group?.userData.rig?.prop, (spent - Math.floor(spent / HANG) * HANG) / FLY);
    else one.position.copy(data.spots[i]);
  });

  const setter = phase === "star" ? users.find(({ sharedStep }) => sharedStep === "tree_star") : null;
  // Held up once, then it goes on top and stays there.
  const up = !setter ? 1 : Math.min(1, (spent - HANG) / FLY);
  data.star.visible = phase ? phase === "light" || (phase === "star" && up >= 0) : data.trimmed;
  fly(data, data.star, data.starAt, motion ? setter?.group?.userData.rig?.prop : null, Math.max(0, up));
  for (const { group, sharedStep } of users) {
    const held = group?.userData.rig?.prop?.userData.christmas;
    if (!held) continue;
    if (sharedStep === "tree_star") held.thing.visible = !data.star.visible;
    // The next one is taken out of the box while the last is on its way.
    if (sharedStep === "tree_hang") held.thing.visible = !motion || (moving < 0 && hung < (second || alone ? data.spots.length : EACH));
  }

  const lit = phase ? phase === "light" && spent > 2.5 : data.trimmed;
  data.lights.forEach((circuit, i) => {
    circuit.visible = lit;
    circuit.material.opacity = 1;
    circuit.scale.setScalar(1);
    if (motion && lit) circuit.visible = Math.sin(time * 1.6 + i * Math.PI) > -0.75;
  });
}

// ------------------------------------------------------------------ the presents
const FLOOR = 0.018;
const PAPERS = [[RED, GOLD], [GREEN, CREAM]];
const OPEN_AFTER = 7;

export function buildGiftBoxes(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.gifts = {};
  ctx._addRoundedBox(group, w, 0.014, d, 0, 0.007, 0, ctx._stdMat("#a94b50", 0.95), 0.005);
  ctx._addRoundedBox(group, w - 0.08, 0.005, d - 0.08, 0, 0.0155, 0, ctx._stdMat("#f3e3c6", 0.95), 0.002);
  const pillow = 0.02;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, 0.27, pillow, 0.3, side * 0.36, FLOOR + pillow / 2, 0.05, ctx._stdMat(side < 0 ? RED : GREEN, 0.9), 0.009);
    ctx._addRoundedBox(group, 0.18, 0.004, 0.2, side * 0.36, FLOOR + pillow, 0.05, ctx._stdMat(CREAM, 0.9), 0.0015);
  }
  // The pile at the back, always there.
  for (const [x, y, z, w1, h, d1, paper, ribbon, turn] of [
    [-0.2, 0, -0.31, 0.2, 0.15, 0.17, GREEN, GOLD, 0.12], [0.04, 0, -0.3, 0.17, 0.19, 0.16, RED, CREAM, -0.1],
    [0.25, 0, -0.32, 0.18, 0.11, 0.16, BLUE, CREAM, 0.2], [-0.2, 0.15, -0.31, 0.12, 0.09, 0.11, CREAM, RED, -0.3],
    [0.25, 0.11, -0.32, 0.11, 0.1, 0.1, GOLD, RED, 0.45],
  ]) {
    const one = present(add, group, w1, h, d1, paper, ribbon).group;
    one.position.set(x, FLOOR + y, z);
    one.rotation.y = turn;
  }
  // In front of each while they are opened: the box given by the other, what is in it and the paper.
  data.places = [1, -1].map((side, seat) => {
    const place = new THREE.Group();
    place.position.set(side * 0.13, FLOOR, 0.05);
    group.add(place);
    const one = present(add, place, 0.105, 0.085, 0.105, ...PAPERS[1 - seat]);
    const things = new THREE.Group();
    place.add(things);
    const inside = PRESENTS.map((kind) => {
      const thing = presentModel(add, things, kind);
      thing.scale.setScalar(UNIT);
      thing.rotation.y = side * Math.PI / 2;
      return thing;
    });
    const scraps = [[0.03, 0.15], [-0.05, 0.13], [0.01, -0.13]].map(([x, z], i) => {
      const scrap = add(box(0.05, 0.004, 0.035), PAPERS[1 - seat][i % 2], x, 0.004, z, place);
      scrap.rotation.set(0.12, i * 1.3, 0.1);
      return scrap;
    });
    place.visible = false;
    return { group: place, lid: one.lid, shut: one.shut, things, inside, scraps };
  });
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.34, y: FLOOR + pillow + 0.045, z: 0.05, yaw: -side * Math.PI / 2 }));
  return { liveTarget: null, height: 0.26, residentAnchor: residentSeats[0], residentSeats };
}

const GIFT_PHASES = ["give", "open", "show", "tidy"];
const GIFT_PHASE = { gift_give: "give", gift_open: "open", gift_show: "show", gift_clap: "show", gift_hug: "tidy", gift_tidy: "tidy" };

export function animateGiftBoxes(data, users, time, motion) {
  let phase = null;
  for (const info of users) {
    const own = GIFT_PHASE[info.sharedStep];
    if (own && (!phase || GIFT_PHASES.indexOf(own) > GIFT_PHASES.indexOf(phase))) phase = own;
  }
  const seconds = stepSeconds(data, phase, time, motion), spent = seconds ?? 30;
  data.places.forEach((place, seat) => {
    const user = users.find((info) => (info.seatIndex ?? 0) === seat);
    place.group.visible = Boolean(user) && (phase === "open" || phase === "show");
    if (!place.group.visible) return;
    // The ribbon is pulled for a while, then the lid goes to the side and the present looks out.
    const open = phase === "show" ? 1 : smooth(Math.max(0, Math.min(1, spent - OPEN_AFTER)));
    place.lid.position.set(0, place.shut * (1 - open) + Math.sin(open * Math.PI) * 0.07, open * 0.17);
    place.lid.rotation.x = open * 0.12;
    place.scraps.forEach((scrap, i) => { scrap.visible = open === 1 && i < 2; });
    const kind = Math.max(0, PRESENTS.indexOf(user.present));
    place.inside.forEach((thing, i) => { thing.visible = i === kind; });
    // Whoever holds it up or hugs it has it in the hands.
    place.things.visible = open > 0.4 && user.sharedStep !== "gift_show";
    const bob = motion ? Math.sin(time * 2.2 + seat) * 0.006 : 0;
    place.things.position.y = 0.055 + smooth(Math.max(0, open * 2 - 1)) * 0.05 + bob * open;
  });
}

// What the resident holds. Returns false for a step done with empty hands.
export function addChristmasProp(part, prop, activity, { present: kind, seat_index: seat } = {}) {
  const step = activity?.startsWith("shared_") ? activity.slice("shared_".length) : null;
  if (!/^(tree|gift)_/.test(step ?? "")) return false;
  const add = (geometry, color, x = 0, y = 0, z = 0, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    target.add(mesh);
    return mesh;
  };
  const held = {};
  if (step === "tree_hang") held.thing = ornament(add, prop, RED, 0.026 / UNIT);
  else if (step === "tree_star") {
    held.thing = new THREE.Group();
    prop.add(held.thing);
    star(add, held.thing, 0.062 / UNIT);
  } else if (step === "tree_pass") {
    // An open box of ornaments.
    add(box(0.1, 0.006, 0.07), BARK, 0, -0.018, 0);
    for (const side of [-1, 1]) {
      add(box(0.1, 0.034, 0.005), "#b98a5c", 0, -0.004, side * 0.035);
      add(box(0.005, 0.034, 0.07), "#b98a5c", side * 0.05, -0.004, 0);
    }
    [RED, GOLD, BLUE, CREAM, GOLD, RED].forEach((color, i) => ornament(add, prop, color, 0.0145).position.set((i % 3 - 1) * 0.031, 0.004, (i < 3 ? -1 : 1) * 0.0155));
  } else if (step === "tree_light") {
    // The switch on its cord.
    add(box(0.026, 0.042, 0.014), CREAM, 0, 0, 0);
    add(box(0.011, 0.015, 0.006), RED, 0, 0.005, 0.0085);
    add(rod(0.0018, 0.0018, 0.06, 6), "#4a4a48", 0, -0.05, 0);
  } else if (step === "gift_give") present(add, prop, 0.066, 0.055, 0.066, ...PAPERS[seat === 1 ? 1 : 0]).group.position.y = -0.028;
  else if (step === "gift_show" || step === "gift_hug") held.thing = presentModel(add, prop, kind);
  else if (step === "gift_tidy") {
    // The empty box with the paper in it.
    add(box(0.12, 0.05, 0.08), GREEN, 0, 0.012, 0);
    for (let i = 0; i < 7; i++) add(new THREE.IcosahedronGeometry(0.015, 0), i % 2 ? GOLD : RED, (i % 4 - 1.5) * 0.026, 0.04, (i < 4 ? -1 : 1) * 0.017);
  } else return false;
  prop.userData.christmas = held;
  return true;
}
