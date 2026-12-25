// The holiday table (O-12): a mat with a folding screen, two cushions and a low table. On Seollal a
// bow, a lucky pouch and rice cake soup; on Chuseok songpyeon filled, shaped, laughed at and tasted.
// The model, what the two hold and what is on the table. The poses are in pose-table.js, the hanbok
// in clay-residents.js.
import * as THREE from "../vendor/three.module.min.js";
import { stepSeconds } from "./step-clock.js";
import { POSES, beatAt } from "./pose-table.js";

export const HOLIDAY_TABLE = "holiday_table";

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 24) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const LACQUER = "#6b2f25", DARK = "#4a201b", BRASS = "#dcb152", CHINA = "#f7f4ec", BLUE = "#4f73a8", CREAM = "#fff6e2", SILK = "#d8425a", KNOT = "#f2c14e";
const DOUGH = ["#fbf7ec", "#a9c98a", "#f3b7bd", "#f0d583"];

export function adder(ctx, group) {
  return (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, ctx._stdMat(color, 0.75));
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
}

// A half moon of rice dough lying on its flat side, the pinched seam on top.
function songpyeon(add, to, color, size = 1) {
  const group = new THREE.Group();
  add(ball(0.02), color, 0, 0.011, 0, group).scale.set(1.25, 0.72, 0.72);
  add(new THREE.TorusGeometry(0.019, 0.0032, 6, 14, Math.PI), color, 0, 0.011, 0, group).scale.set(1.15, 0.85, 1);
  group.scale.setScalar(size);
  to.add(group);
  return group;
}

// A round vessel open at the top, `base` wide at its foot: what is in it shows.
export const vessel = (r, base, h) => new THREE.LatheGeometry(
  [[0, 0], [base, 0], [r, h], [r * 0.93, h], [base * 0.92, h * 0.12], [0, h * 0.12]].map(([x, y]) => new THREE.Vector2(x, y)), 32);

export function bowl(add, to, r = 0.052) {
  const group = new THREE.Group();
  add(vessel(r, r * 0.6, r * 0.75), CHINA, 0, 0, 0, group);
  add(new THREE.TorusGeometry(r, 0.003, 6, 28), BLUE, 0, r * 0.75, 0, group).rotation.x = Math.PI / 2;
  to.add(group);
  return group;
}

// A round silk pouch gathered with a cord.
export function pouch(add, to) {
  const group = new THREE.Group();
  add(ball(0.027), SILK, 0, -0.002, 0, group).scale.set(1.1, 0.95, 0.7);
  add(rod(0.02, 0.009, 0.016, 14), SILK, 0, 0.029, 0, group).scale.z = 0.7;
  add(new THREE.TorusGeometry(0.011, 0.003, 6, 16), KNOT, 0, 0.021, 0, group).rotation.x = Math.PI / 2;
  for (const side of [-1, 1]) for (const face of [-1, 1]) add(rod(0.0022, 0.0022, 0.03, 6), KNOT, side * 0.008, 0.006, face * 0.0195, group).rotation.z = side * 0.25;
  for (const face of [-1, 1]) add(rod(0.01, 0.01, 0.003, 16), KNOT, 0, -0.006, face * 0.0185, group).rotation.x = Math.PI / 2;
  to.add(group);
  return group;
}

export function plate(add, to, r = 0.055) {
  const group = new THREE.Group();
  add(rod(r, r * 0.7, 0.01, 28), CHINA, 0, 0.005, 0, group);
  to.add(group);
  return group;
}

// Where the table stands between the two, and where it waits by the screen.
const STOWED = -0.29;
const TOP = 0.115;
export function buildHolidayTable(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.holiday = {};
  const floor = data.floor = 0.018;
  ctx._addRoundedBox(group, w, 0.014, d, 0, 0.007, 0, ctx._stdMat("#c9a55c", 0.95), 0.005);
  ctx._addRoundedBox(group, w - 0.08, 0.005, d - 0.08, 0, 0.0155, 0, ctx._stdMat("#ead9a4", 0.95), 0.002);
  // The folding screen: painted panels, bent a little against each other.
  const panels = 6, pitch = (w - 0.06) / panels;
  const scenes = [["#d8576b", "#6f9a5c"], ["#4f73a8", "#d9a441"], ["#e58a9b", "#5f8a56"]];
  for (let i = 0; i < panels; i++) {
    const panel = new THREE.Group();
    panel.position.set((i - (panels - 1) / 2) * pitch, floor, -d / 2 + 0.05);
    panel.rotation.y = i % 2 ? 0.16 : -0.16;
    group.add(panel);
    add(box(pitch + 0.004, 0.46, 0.012), LACQUER, 0, 0.23, 0, panel);
    add(box(pitch - 0.018, 0.4, 0.004), CREAM, 0, 0.24, 0.006, panel);
    // A branch with blossoms.
    const [flower, leaf] = scenes[i % scenes.length];
    add(rod(0.0022, 0.0035, 0.2, 6), "#7a5a3c", -0.008, 0.2, 0.0085, panel).rotation.z = i % 2 ? 0.22 : -0.22;
    for (let n = 0; n < 4; n++) {
      const side = (n + i) % 2 ? 1 : -1;
      add(ball(n % 2 ? 0.012 : 0.016), n === 1 ? leaf : flower, side * (0.018 + n * 0.004), 0.17 + n * 0.055, 0.0085, panel).scale.z = 0.14;
    }
  }
  const pillow = 0.02;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, 0.27, pillow, 0.3, side * 0.36, floor + pillow / 2, 0, ctx._stdMat(side < 0 ? "#4f73a8" : "#c9485c", 0.9), 0.009);
    ctx._addRoundedBox(group, 0.18, 0.004, 0.2, side * 0.36, floor + pillow, 0, ctx._stdMat("#f2d68b", 0.9), 0.0015);
  }

  // The table is always there, by the screen while nobody needs it between them.
  const table = data.table = new THREE.Group();
  table.position.set(0, floor, STOWED);
  group.add(table);
  const tw = 0.42, td = 0.28;
  ctx._addRoundedBox(table, tw, 0.014, td, 0, TOP - 0.007, 0, ctx._stdMat(LACQUER, 0.4), 0.005);
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(table, tw, 0.012, 0.01, 0, TOP + 0.002, side * (td / 2 - 0.005), ctx._stdMat(DARK, 0.4), 0.004);
    add(box(tw - 0.06, 0.018, 0.008), DARK, 0, TOP - 0.022, side * (td / 2 - 0.03), table);
    for (const end of [-1, 1]) {
      const leg = add(rod(0.011, 0.008, TOP - 0.014, 10), DARK, end * (tw / 2 - 0.035), (TOP - 0.014) / 2, side * (td / 2 - 0.03), table);
      leg.rotation.z = end * 0.1;
    }
  }
  // Everything on it is only there while somebody is at it.
  const work = data.work = new THREE.Group();
  work.position.y = TOP;
  work.visible = false;
  table.add(work);

  // Seollal: a bowl of soup for each, with egg, seaweed and slices of rice cake, and side dishes.
  const feast = data.feast = new THREE.Group();
  work.add(feast);
  data.soups = [1, -1].map((side) => {
    const one = bowl(add, feast);
    one.position.set(side * 0.15, 0, 0);
    const soup = new THREE.Group();
    one.add(soup);
    add(rod(0.047, 0.044, 0.004, 24), "#f6e8c3", 0, 0, 0, soup);
    for (let i = 0; i < 6; i++) add(rod(0.0115, 0.0115, 0.003, 14), "#ffffff", Math.cos(i * 2.4) * 0.026, 0.003, Math.sin(i * 2.4) * 0.026, soup).rotation.set(0.12 * (i % 3 - 1), 0, 0.1);
    for (let i = 0; i < 3; i++) add(box(0.018, 0.003, 0.004), ["#f0c341", "#2f3a30", "#6fa45c"][i], (i - 1) * 0.009, 0.006, 0.004 * (i - 1), soup).rotation.y = i * 1.1;
    const steam = [0, 1, 2].map(() => {
      const puff = new THREE.Mesh(ball(0.009), new THREE.MeshBasicMaterial({ color: "#fffaf0", transparent: true, opacity: 0.4, depthWrite: false }));
      one.add(puff);
      return puff;
    });
    return { group: one, soup, steam };
  });
  const fruit = plate(add, feast, 0.05);
  fruit.position.z = -0.08;
  for (const [x, y, z] of [[-0.02, 0, 0.012], [0.02, 0, 0.012], [0, 0, -0.02], [0, 0.03, 0]]) add(ball(0.02), y ? "#d8533f" : "#e2b660", x, 0.028 + y, z, fruit);
  const cakes = plate(add, feast, 0.05);
  cakes.position.z = 0.08;
  for (let i = 0; i < 6; i++) {
    const turn = i * Math.PI / 3;
    add(rod(0.016, 0.016, 0.007, 16), "#f0c65a", Math.cos(turn) * 0.025, 0.014 + (i % 2) * 0.004, Math.sin(turn) * 0.025, cakes);
    add(ball(0.004), i % 2 ? "#cf4b3c" : "#6fa45c", Math.cos(turn) * 0.025, 0.019 + (i % 2) * 0.004, Math.sin(turn) * 0.025, cakes);
  }

  // Chuseok: a bowl of sweet filling, a lump of dough and a plate that fills with songpyeon.
  const kitchen = data.kitchen = new THREE.Group();
  work.add(kitchen);
  data.filling = bowl(add, kitchen, 0.04);
  data.filling.position.set(0.1, 0, -0.08);
  add(ball(0.034), "#b98a4c", 0, 0.028, 0, data.filling).scale.y = 0.4;
  data.lump = add(ball(0.04), DOUGH[0], -0.1, 0.022, -0.08, kitchen);
  data.lump.scale.set(1.2, 0.7, 1);
  const tray = data.tray = plate(add, kitchen, 0.088);
  for (let i = 0; i < 9; i++) add(box(0.075, 0.0015, 0.0025), "#5d8a4b", Math.cos(i * 2.1) * 0.03, 0.011, Math.sin(i * 2.1) * 0.03, tray).rotation.y = i * 0.8;
  data.cakes = Array.from({ length: 9 }, (_, i) => {
    const one = songpyeon(add, tray, DOUGH[i % DOUGH.length], 0.95), turn = i * Math.PI / 3;
    one.position.set(i < 6 ? Math.cos(turn) * 0.055 : (i - 7) * 0.026, i < 6 ? 0.012 : 0.03, i < 6 ? Math.sin(turn) * 0.055 : (i % 2) * 0.02 - 0.01);
    one.rotation.y = turn + 0.6;
    return one;
  });

  // The pouch on its way between their hands, as large as the ones they hold.
  data.gift = pouch(add, group);
  data.gift.scale.setScalar(1.55);
  data.gift.visible = false;

  const residentSeats = [1, -1].map((side) => ({ x: side * 0.34, y: floor + pillow + 0.045, z: 0, yaw: -side * Math.PI / 2 }));
  return { liveTarget: null, height: floor + TOP, residentAnchor: residentSeats[0], residentSeats };
}

const PHASES = {
  seollal_bow: "bow", seollal_receive: "bow", seollal_give: "gift", seollal_thank: "gift", seollal_eat: "eat",
  chuseok_fill: "shape", chuseok_shape: "shape", chuseok_show: "show", chuseok_laugh: "show", chuseok_feed: "taste", chuseok_taste: "taste",
  holiday_clear: "clear", holiday_wipe: "clear",
};
const SOUP_SECONDS = 45, CAKE_SECONDS = 6;

// `users` have arrived at this table.
export function animateHolidayTable(data, users, time, motion) {
  const phase = users.length ? PHASES[users[0].sharedStep] ?? null : null;
  const seconds = stepSeconds(data, phase, time, motion);
  data.work.visible = Boolean(phase);
  // Room for the bow and the gift first; then the table comes between the two.
  const between = Boolean(phase) && phase !== "bow" && phase !== "gift";
  data.table.position.z = between ? 0 : STOWED;
  data.gift.visible = false;
  if (!phase) return;
  // A still picture shows a step half done.
  const spent = seconds ?? 25;
  const seollal = ["bow", "gift", "eat"].includes(phase), shaping = phase === "shape";
  data.feast.visible = seollal;
  data.kitchen.visible = !seollal && phase !== "clear";
  const left = phase === "eat" ? 1 - Math.min(1, spent / SOUP_SECONDS) : 1;
  data.soups.forEach(({ soup, steam }, side) => {
    soup.position.y = 0.014 + left * 0.018;
    soup.scale.set(0.72 + left * 0.28, 1, 0.72 + left * 0.28);
    steam.forEach((puff, i) => {
      const rise = motion ? (time * 0.35 + i / 3 + side * 0.4) % 1 : (i + 0.5) / 3;
      puff.visible = left > 0.3;
      puff.position.set(Math.sin(rise * 5 + i) * 0.008, 0.045 + rise * 0.06, 0);
      puff.scale.setScalar(0.6 + rise);
      puff.material.opacity = 0.38 * (1 - rise);
    });
  });
  data.filling.visible = data.lump.visible = shaping;
  // The plate begins empty; later one is in the hand.
  const made = shaping ? Math.min(9, Math.floor(spent / CAKE_SECONDS)) : phase === "show" ? 9 : 8;
  data.cakes.forEach((one, i) => { one.visible = i < made; });
  for (const { group, sharedStep } of users) {
    const rig = group?.userData.rig;
    if (rig?.prop?.userData.holiday) animateHeld(rig, sharedStep, time, motion);
  }
  if (phase === "gift" && motion) passGift(data, users, time);
}

// Their short arms do not meet: the pouch hops over between the two pairs of hands.
const start = new THREE.Vector3(), end = new THREE.Vector3();
function passGift(data, users, time) {
  const [from, to] = ["seollal_give", "seollal_thank"].map((step) => users.find((info) => info.sharedStep === step)?.group?.userData.rig?.prop);
  const { name, u } = beatAt(POSES.shared_seollal_give.cycle, time, 0);
  if (!from?.userData.holiday || !to?.userData.holiday || name !== "hand_over") return;
  data.gift.parent.updateWorldMatrix(true, false);
  data.gift.parent.worldToLocal(from.getWorldPosition(start));
  data.gift.parent.worldToLocal(to.getWorldPosition(end));
  data.gift.position.lerpVectors(start, end, smooth(u));
  data.gift.position.y += Math.sin(Math.PI * u) * 0.04;
  data.gift.rotation.y = Math.PI / 2;
  data.gift.visible = true;
}

// What changes in the hands with the beats: a gift passes over, a bite is eaten, a spoon is filled.
const DIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.75);
const point = new THREE.Vector3(), aim = new THREE.Quaternion();
function animateHeld(rig, step, time, motion) {
  const held = rig.prop.userData.holiday;
  const { name, u } = beatAt(POSES[`shared_${step}`].cycle, time, 0);
  const after = name === "settle" || name === "hold";
  if (step === "seollal_give") held.gift.visible = !motion || name === "reach";
  else if (step === "seollal_thank") held.gift.visible = motion && after;
  else if (step === "chuseok_feed") held.bite.visible = !motion || name === "reach" || (name === "offer" && u < 0.5);
  else if (step === "seollal_eat") {
    eatWithSpoon(rig, held, name, u, motion);
  }
}
// Down into the bowl, then up with its tip at the mouth.
export function eatWithSpoon(rig, held, name, u, motion) {
  const lifted = !motion ? 0 : name === "settle" ? smooth(u) : name === "hold" ? 1 : name === "reach" ? 1 - smooth(u) : 0;
  const mouth = rig.head?.userData.contacts?.mouth;
  held.spoon.quaternion.copy(DIP);
  if (lifted && mouth) {
    held.spoon.updateWorldMatrix(true, false);
    held.spoon.lookAt(rig.head.localToWorld(point.fromArray(mouth)));
    aim.copy(held.spoon.quaternion);
    held.spoon.quaternion.copy(DIP).slerp(aim, lifted);
  }
  held.slice.visible = !motion || (name === "scoop" && u > 0.6) || name === "look_up" || name === "settle" || (name === "hold" && u < 0.3);
}
const smooth = (u) => u * u * (3 - 2 * u);

// It turns about the grip: down into the bowl, up to the mouth.
export function buildSpoon(add, to) {
  const spoon = new THREE.Group();
  to.add(spoon);
  add(rod(0.0028, 0.0034, 0.075, 8), BRASS, 0, 0, 0.026, spoon).rotation.x = Math.PI / 2;
  add(ball(0.0135), BRASS, 0, 0, 0.07, spoon).scale.set(0.9, 0.3, 1.2);
  return spoon;
}

// What the resident holds. Returns false for a step done with empty hands.
export function addHolidayProp(part, prop, activity) {
  const add = (geometry, color, x = 0, y = 0, z = 0, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    target.add(mesh);
    return mesh;
  };
  const step = activity?.startsWith("shared_") ? activity.slice("shared_".length) : null;
  const held = {};
  if (step === "seollal_give" || step === "seollal_thank") {
    held.gift = pouch(add, prop);
  } else if (step === "seollal_eat") {
    const spoon = held.spoon = buildSpoon(add, prop);
    held.slice = add(rod(0.0105, 0.0105, 0.004, 14), "#ffffff", 0, 0.0055, 0.07, spoon);
  } else if (step === "chuseok_fill") {
    // Dough pressed into a cup around its filling.
    add(ball(0.026), DOUGH[0], 0, 0, 0).scale.set(1.1, 0.62, 1.1);
    add(ball(0.015), "#b98a4c", 0, 0.0105, 0).scale.y = 0.5;
  } else if (step === "chuseok_shape") {
    songpyeon(add, prop, DOUGH[2], 1.25);
  } else if (step === "chuseok_show") {
    // Far too large, with a face pressed into it.
    songpyeon(add, prop, DOUGH[1], 2.1);
    for (const side of [-1, 1]) add(ball(0.0042), "#33241f", side * 0.014, 0.028, 0.0285);
    add(new THREE.TorusGeometry(0.009, 0.0018, 6, 12, Math.PI), "#33241f", 0, 0.021, 0.0305).rotation.z = Math.PI;
  } else if (step === "chuseok_feed") {
    held.bite = songpyeon(add, prop, DOUGH[2], 0.9);
  } else if (step === "holiday_clear") {
    const tray = new THREE.Group();
    prop.add(tray);
    dishes(add, tray);
  } else if (step === "holiday_wipe") {
    add(box(0.075, 0.012, 0.055), "#f3e3c0", 0, 0, 0);
    add(box(0.076, 0.013, 0.012), SILK, 0, 0, 0.012);
  } else return false;
  prop.userData.holiday = held;
  return true;
}

// The empty dishes on a small tray.
export function dishes(add, to) {
  add(box(0.17, 0.008, 0.11), LACQUER, 0, 0, 0, to);
  for (const side of [-1, 1]) {
    add(box(0.17, 0.014, 0.005), DARK, 0, 0.005, side * 0.0525, to);
    add(box(0.005, 0.014, 0.11), DARK, side * 0.0825, 0.005, 0, to);
  }
  for (const [x, r, n] of [[-0.036, 0.034, 2], [0.04, 0.032, 1]]) for (let i = 0; i < n; i++) bowl(add, to, r).position.set(x, 0.004 + i * 0.012, 0);
}
