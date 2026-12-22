// The floor table (O-12): a low wooden table with two cushions. A portable burner comes onto it for a
// meal: a stew or pork belly, cooked and shared or cooked for one. The model, what the two hold and what
// is on the table. The poses are in pose-table.js; the dishes are those of the holiday table.
import * as THREE from "../vendor/three.module.min.js";
import { adder, bowl, buildSpoon, dishes, eatWithSpoon, plate, vessel } from "./holiday.js";
import { stepSeconds } from "./step-clock.js";
import { POSES, beatAt, poseKeyOf } from "./pose-table.js";

export const FLOOR_TABLE = "floor_table";

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 24) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const PINE = "#d3a062", PINE_DARK = "#a8743f", STEEL = "#cfd6da", IRON = "#34363a", CASE = "#e9ecee", KNOB = "#d8574a";
const POT = "#4a3a34", STEW = "#d2502e", TOFU = "#fff4dc", LEEK = "#6fa45c", CHILI = "#c93a2c", SAUCE = "#a4482c";
const LETTUCE = "#8cc063", LETTUCE_LIGHT = "#c4e09a", RAW = "#f0a59c", FAT = "#fff0e4", DONE = "#a8643a", CRUST = "#dda267";
const FLOOR = 0.012, TOP = 0.115, STOVE = 0.036;

// Rising puffs, each with its own material as they fade one by one.
function puffs(to, count, size) {
  return Array.from({ length: count }, () => {
    const puff = new THREE.Mesh(ball(size), new THREE.MeshBasicMaterial({ color: "#fffaf0", transparent: true, opacity: 0.35, depthWrite: false }));
    to.add(puff);
    return puff;
  });
}

// A slice of pork belly with its stripes of fat.
function slice(add, to, done) {
  const group = new THREE.Group();
  add(box(0.05, 0.005, 0.02), done ? DONE : RAW, 0, 0, 0, group);
  for (const z of [-0.0045, 0.0045]) add(box(0.0505, 0.0054, 0.003), done ? CRUST : FAT, 0, 0, z, group);
  to.add(group);
  return group;
}

function leaf(add, to, size = 1) {
  const group = new THREE.Group();
  add(ball(0.034), LETTUCE, 0, 0, 0, group).scale.set(1.1, 0.16, 0.9);
  add(ball(0.022), LETTUCE_LIGHT, 0, 0.003, 0, group).scale.set(0.5, 0.16, 1.2);
  for (let i = 0; i < 7; i++) add(ball(0.009), LETTUCE, Math.cos(i * 0.9) * 0.034, 0.003, Math.sin(i * 0.9) * 0.028, group).scale.y = 0.45;
  group.scale.setScalar(size);
  to.add(group);
  return group;
}

// A lettuce wrap: the leaf closed around the meat.
function wrap(add, to) {
  const group = new THREE.Group();
  add(ball(0.021), LETTUCE, 0, 0.006, 0, group).scale.set(1.1, 0.85, 1);
  add(ball(0.013), LETTUCE_LIGHT, 0.004, 0.017, 0.004, group).scale.y = 0.7;
  add(box(0.02, 0.006, 0.011), DONE, -0.004, 0.022, 0, group).rotation.z = 0.25;
  to.add(group);
  return group;
}

export function buildFloorTable(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.floorTable = {};
  ctx._addRoundedBox(group, w - 0.04, FLOOR, d - 0.04, 0, FLOOR / 2, 0, ctx._stdMat("#cbb994", 0.95), 0.005);
  const pillow = 0.026;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, 0.27, pillow, 0.3, side * 0.36, FLOOR + pillow / 2, 0, ctx._stdMat(side < 0 ? "#6f9a8d" : "#d98d5f", 0.9), 0.011);
    add(rod(0.012, 0.012, 0.004, 14), "#fff1d6", side * 0.36, FLOOR + pillow, 0);
  }

  const table = data.table = new THREE.Group();
  table.position.y = FLOOR;
  group.add(table);
  const tw = 0.42, td = 0.4;
  ctx._addRoundedBox(table, tw, 0.018, td, 0, TOP - 0.009, 0, ctx._stdMat(PINE, 0.6), 0.008);
  for (const z of [-0.12, 0, 0.12]) add(box(tw - 0.03, 0.0008, 0.0025), PINE_DARK, 0, TOP + 0.0002, z, table);
  for (const side of [-1, 1]) {
    add(box(tw - 0.08, 0.02, 0.01), PINE_DARK, 0, TOP - 0.028, side * (td / 2 - 0.04), table);
    for (const end of [-1, 1]) add(rod(0.014, 0.01, TOP - 0.018, 12), PINE_DARK, end * (tw / 2 - 0.04), (TOP - 0.018) / 2, side * (td / 2 - 0.04), table).rotation.z = end * 0.08;
  }

  // Everything on it is only there while somebody is at it.
  const work = data.work = new THREE.Group();
  work.position.y = TOP;
  work.visible = false;
  table.add(work);
  // The burner: a case with the gas can at its side, a knob and four arms around the flame.
  const stove = data.stove = new THREE.Group();
  work.add(stove);
  ctx._addRoundedBox(stove, 0.15, 0.024, 0.13, 0, 0.012, 0, ctx._stdMat(CASE, 0.4), 0.006);
  add(rod(0.012, 0.012, 0.11, 16), STEEL, -0.06, 0.02, 0, stove).rotation.x = Math.PI / 2;
  const knob = add(rod(0.009, 0.009, 0.008, 16), KNOB, 0.03, 0.013, 0.068, stove);
  knob.rotation.x = Math.PI / 2;
  add(rod(0.026, 0.03, 0.006, 24), IRON, 0, 0.026, 0, stove);
  for (let i = 0; i < 4; i++) {
    const arm = add(box(0.032, 0.008, 0.005), IRON, Math.cos(i * Math.PI / 2 + 0.785) * 0.042, STOVE - 0.005, Math.sin(i * Math.PI / 2 + 0.785) * 0.042, stove);
    arm.rotation.y = -(i * Math.PI / 2 + 0.785);
  }
  data.flames = Array.from({ length: 10 }, (_, i) => {
    const turn = i * Math.PI / 5;
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.0055, 0.014, 8), new THREE.MeshBasicMaterial({ color: i % 2 ? "#5cb2ff" : "#3f8df2", transparent: true, opacity: 0.85 }));
    flame.position.set(Math.cos(turn) * 0.031, 0.03, Math.sin(turn) * 0.031);
    stove.add(flame);
    return flame;
  });

  // The stew: an earthen pot that fills with tofu, leek and chili, and a bowl for each.
  const stew = data.stew = new THREE.Group();
  work.add(stew);
  const pot = data.pot = new THREE.Group();
  pot.position.y = STOVE;
  stew.add(pot);
  add(vessel(0.062, 0.05, 0.042), POT, 0, 0, 0, pot);
  add(new THREE.TorusGeometry(0.061, 0.005, 8, 36), "#5d4a42", 0, 0.043, 0, pot).rotation.x = Math.PI / 2;
  for (const side of [-1, 1]) add(ball(0.011), POT, 0, 0.034, side * 0.068, pot).scale.set(1.5, 0.6, 0.9);
  data.soup = new THREE.Group();
  pot.add(data.soup);
  add(rod(0.057, 0.057, 0.003, 32), STEW, 0, 0, 0, data.soup);
  data.pieces = Array.from({ length: 10 }, (_, i) => {
    const turn = i * 2.4, far = 0.016 + (i % 3) * 0.013;
    const piece = i % 3 === 0 ? add(box(0.018, 0.011, 0.018), TOFU, 0, 0, 0, data.soup)
      : i % 3 === 1 ? add(rod(0.0065, 0.0065, 0.006, 12), LEEK, 0, 0, 0, data.soup) : add(rod(0.0055, 0.0055, 0.005, 12), CHILI, 0, 0, 0, data.soup);
    piece.position.set(Math.cos(turn) * far, 0.003, Math.sin(turn) * far);
    piece.rotation.y = turn;
    return piece;
  });
  data.bubbles = Array.from({ length: 6 }, (_, i) => add(ball(0.005), "#ee8058", Math.cos(i * 2.1 + 1) * 0.036, 0.002, Math.sin(i * 2.1 + 1) * 0.036, data.soup));
  data.bowls = [1, -1].map((side) => {
    const one = bowl(add, stew, 0.045);
    one.position.set(side * 0.158, 0, 0);
    const fill = new THREE.Group();
    one.add(fill);
    add(rod(0.04, 0.037, 0.004, 24), STEW, 0, 0, 0, fill);
    add(box(0.013, 0.007, 0.013), TOFU, -0.012, 0.004, 0.006, fill);
    add(rod(0.005, 0.005, 0.005, 10), LEEK, 0.012, 0.003, -0.009, fill);
    return { group: one, fill };
  });
  const greens = plate(add, stew, 0.042);
  greens.position.z = -0.135;
  for (let i = 0; i < 9; i++) add(box(0.03, 0.003, 0.004), i % 3 ? "#5d8a4b" : CHILI, Math.cos(i * 2) * 0.014, 0.013 + (i % 3) * 0.003, Math.sin(i * 2) * 0.014, greens).rotation.y = i * 0.9;

  // Pork belly: a round grill plate, six slices that are turned one after the other, lettuce and sauce.
  const grill = data.grill = new THREE.Group();
  work.add(grill);
  add(rod(0.082, 0.074, 0.008, 36), IRON, 0, STOVE + 0.004, 0, grill);
  add(new THREE.TorusGeometry(0.081, 0.003, 6, 40), "#4b4e54", 0, STOVE + 0.008, 0, grill).rotation.x = Math.PI / 2;
  data.slices = Array.from({ length: 6 }, (_, i) => {
    const one = new THREE.Group();
    one.position.set(i % 2 ? 0.03 : -0.03, STOVE + 0.0115, (Math.floor(i / 2) - 1) * 0.034);
    one.rotation.y = (i % 3 - 1) * 0.14;
    grill.add(one);
    return { group: one, raw: slice(add, one, false), done: slice(add, one, true) };
  });
  const basket = plate(add, grill, 0.05);
  basket.position.z = -0.142;
  for (let i = 0; i < 4; i++) {
    const one = leaf(add, basket, 0.95);
    one.position.set((i % 2 - 0.5) * 0.02, 0.014 + i * 0.006, (i % 3 - 1) * 0.008);
    one.rotation.set(0.12 * (i % 2 ? 1 : -1), i * 1.3, 0.1);
  }
  const sauce = bowl(add, grill, 0.024);
  sauce.position.set(0.05, 0, 0.142);
  add(rod(0.02, 0.018, 0.004, 18), SAUCE, 0, 0.0155, 0, sauce);
  const garlic = plate(add, grill, 0.032);
  garlic.position.set(-0.03, 0, 0.142);
  for (let i = 0; i < 6; i++) add(ball(0.0065), i % 2 ? "#fff6df" : LEEK, Math.cos(i * 1.05) * 0.015, 0.0145, Math.sin(i * 1.05) * 0.015, garlic).scale.y = 0.6;

  data.steam = puffs(stove, 4, 0.011);

  const residentSeats = [1, -1].map((side) => ({ x: side * 0.34, y: FLOOR + pillow + 0.045, z: 0, yaw: -side * Math.PI / 2 }));
  return { liveTarget: null, height: FLOOR + TOP, residentAnchor: residentSeats[0], residentSeats };
}

// In the order of the meal. Somebody who still shows the step before (a selected resident) does not hold
// the table back.
const PHASES = ["cook", "eat", "clear"];
const PHASE = {
  stew_cook: "cook", stew_wait: "cook", pork_grill: "cook", pork_wait: "cook",
  stew_eat: "eat", pork_eat: "eat", pork_feed: "eat", pork_taste: "eat", floor_clear: "clear", floor_wipe: "clear",
};
const ADD_SECONDS = 2.5, TURN_SECONDS = 5, EAT_SECONDS = 45;

// `users` have arrived at this table.
export function animateFloorTable(data, users, time, motion) {
  let lead = null;
  for (const info of users) {
    if (PHASE[info.sharedStep] && (!lead || PHASES.indexOf(PHASE[info.sharedStep]) > PHASES.indexOf(PHASE[lead.sharedStep]))) lead = info;
  }
  const phase = lead ? PHASE[lead.sharedStep] : null, pork = Boolean(lead?.sharedStep.startsWith("pork_"));
  const seconds = stepSeconds(data, phase && `${phase}${pork}`, time, motion);
  data.work.visible = Boolean(phase);
  if (!phase) return;
  // A still picture shows a step half done.
  const spent = seconds ?? (phase === "cook" ? 15 : 22);
  const cooking = phase === "cook", clearing = phase === "clear";
  data.stew.visible = !pork && !clearing;
  data.grill.visible = pork && !clearing;
  data.flames.forEach((flame, i) => {
    flame.visible = !clearing;
    flame.scale.y = (cooking ? 1 : 0.6) * (motion ? 1 + Math.sin(time * 11 + i * 1.7) * 0.18 : 1);
  });
  const left = phase === "eat" ? 1 - Math.min(1, spent / EAT_SECONDS) : 1;

  if (data.stew.visible) {
    // Ingredients go in one by one; later the pot and the bowls empty together.
    data.pieces.forEach((piece, i) => { piece.visible = cooking ? i < spent / ADD_SECONDS : i < Math.ceil(left * 10); });
    data.soup.position.y = 0.014 + left * 0.022;
    data.soup.scale.set(0.84 + left * 0.16, 1, 0.84 + left * 0.16);
    data.bubbles.forEach((bubble, i) => {
      const pop = motion ? (time * 1.3 + i * 0.37) % 1 : 0.5;
      bubble.visible = cooking && pop < 0.85;
      bubble.scale.setScalar(0.4 + pop);
    });
    data.bowls.forEach(({ group, fill }, seat) => {
      // Alone there is one bowl to fill.
      group.visible = users.some((info) => (info.seatIndex ?? 0) === seat);
      fill.visible = !cooking && left > 0.02;
      fill.position.y = 0.014 + left * 0.014;
      fill.scale.set(0.76 + left * 0.24, 1, 0.76 + left * 0.24);
    });
  }
  if (data.grill.visible) data.slices.forEach(({ group, raw, done }, i) => {
    group.visible = cooking || i < Math.ceil(left * 6);
    done.visible = !cooking || spent >= (i + 1) * TURN_SECONDS;
    raw.visible = !done.visible;
  });
  data.steam.forEach((puff, i) => {
    const rise = motion ? (time * 0.3 + i / 4) % 1 : (i + 0.5) / 4;
    puff.visible = cooking || (phase === "eat" && left > 0.4);
    puff.position.set(Math.sin(rise * 5 + i * 2) * 0.02, (pork ? 0.05 : 0.085) + rise * 0.11, Math.cos(rise * 4 + i * 2) * 0.016);
    puff.scale.setScalar(0.7 + rise * 1.1);
    puff.material.opacity = 0.34 * (1 - rise);
  });
  for (const { group, sharedStep } of users) {
    const rig = group?.userData.rig, held = rig?.prop?.userData.floorMeal;
    if (!held) continue;
    const { name, u } = beatAt(POSES[poseKeyOf(`shared_${sharedStep}`)].cycle, time, 0);
    if (sharedStep === "stew_eat") eatWithSpoon(rig, held, name, u, motion);
    // The wrap is gone once it has reached a mouth.
    else if (sharedStep === "pork_feed") held.bite.visible = !motion || name === "reach" || (name === "offer" && u < 0.5);
    else if (sharedStep === "pork_eat") held.bite.visible = !motion || name === "reach" || (name === "munch" && u < 0.6);
  }
}

// What the resident holds. Returns false for a step done with empty hands.
export function addFloorTableProp(part, prop, activity) {
  const add = (geometry, color, x = 0, y = 0, z = 0, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    target.add(mesh);
    return mesh;
  };
  const step = activity?.startsWith("shared_") ? activity.slice("shared_".length) : null;
  const held = {};
  if (step === "stew_cook") {
    add(rod(0.0036, 0.0036, 0.09, 8), PINE_DARK, 0, -0.03, 0);
    add(ball(0.013), PINE_DARK, 0, -0.08, 0).scale.z = 0.55;
  } else if (step === "stew_eat") {
    held.spoon = buildSpoon(add, prop);
    held.slice = add(box(0.012, 0.007, 0.012), TOFU, 0, 0.0055, 0.07, held.spoon);
  } else if (step === "pork_grill") {
    for (const side of [-1, 1]) add(box(0.004, 0.09, 0.007), STEEL, side * 0.006, -0.035, 0).rotation.z = side * 0.06;
    add(box(0.012, 0.006, 0.008), KNOB, 0, 0.01, 0);
  } else if (step === "pork_wait") {
    leaf(add, prop);
  } else if (step === "pork_eat" || step === "pork_feed") {
    held.bite = wrap(add, prop);
  } else if (step === "floor_clear") {
    const tray = new THREE.Group();
    prop.add(tray);
    dishes(add, tray);
  } else if (step === "floor_wipe") {
    add(box(0.075, 0.012, 0.055), "#eef3f2", 0, 0, 0);
    add(box(0.076, 0.013, 0.012), "#6f9a8d", 0, 0, 0.012);
  } else return false;
  prop.userData.floorMeal = held;
  return true;
}
