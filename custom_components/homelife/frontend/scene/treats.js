// The ice cream freezer, blender and food waste bin (O-10): models, what residents hold and the parts
// that move while somebody uses them. The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { stepSeconds } from "./step-clock.js";

export const TREAT_KINDS = ["ice_cream_freezer", "blender", "food_waste_bin"];

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 18) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const glass = (color, opacity) => new THREE.MeshStandardMaterial({ color, transparent: true, opacity, roughness: 0.15, depthWrite: false });
const CREAM = "#fff3df", MINT = "#8fc9bd", DARK = "#3d4657", RED = "#e4574c", WAFFLE = "#d9a25c", ORANGE = "#f39a3d";
const FLAVORS = ["#f7b8c4", "#fff1c9", "#a9dcc3", "#8a5a3c"];

function adder(ctx, group) {
  return (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, typeof color === "string" ? ctx._stdMat(color, 0.8) : color);
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
}

function freezer(ctx, group, w, d, data) {
  const add = adder(ctx, group), top = 0.25;
  add(box(w - 0.03, 0.02, d - 0.03), DARK, 0, 0.01, 0);
  add(box(w, top - 0.02, d), CREAM, 0, top / 2 + 0.01, 0);
  add(box(w + 0.004, 0.05, d + 0.004), MINT, 0, 0.06, 0);
  // A rim around the tubs, and a glass lid over each half; the one in use slides over the other.
  for (const side of [-1, 1]) {
    add(box(0.022, 0.036, d), MINT, side * (w / 2 - 0.011), top + 0.018, 0);
    add(box(w - 0.044, 0.036, 0.022), MINT, 0, top + 0.018, side * (d / 2 - 0.011));
  }
  const inner = w - 0.05;
  FLAVORS.forEach((color, i) => {
    const x = (i - 1.5) * inner / 4;
    add(box(inner / 4 - 0.01, 0.012, d - 0.06), "#cfe3ea", x, top + 0.004, 0);
    add(ball(1), color, x, top + 0.008, 0).scale.set(inner / 9.5, 0.02, d / 2 - 0.045);
  });
  add(box(inner / 2, 0.006, d - 0.02), glass("#d9f1fa", 0.4), -inner / 4, top + 0.039, 0);
  data.lid = add(box(inner / 2, 0.006, d - 0.02), glass("#d9f1fa", 0.4), inner / 4, top + 0.046, 0);
  data.lidX = data.lid.position.x;
  data.lidOpen = -inner / 4;
  // The cone on the front panel.
  const sign = new THREE.Group();
  add(new THREE.ConeGeometry(0.028, 0.07, 14), WAFFLE, 0, -0.02, 0, sign).rotation.x = Math.PI;
  add(ball(0.03), FLAVORS[0], 0, 0.024, 0, sign);
  add(ball(0.009), RED, 0, 0.056, 0, sign);
  sign.scale.z = 0.3;
  sign.position.set(-w * 0.3, 0.15, d / 2 + 0.004);
  group.add(sign);
  group.userData.contacts = { tub: [inner / 4, top + 0.045, d * 0.16], edge: [inner / 4 - 0.1, top + 0.05, d / 2 - 0.01] };
  return { height: 0.31, residentAnchor: { x: inner / 4, y: 0, z: d / 2 + 0.13, yaw: Math.PI } };
}

function blender(ctx, group, w, d, data) {
  const add = adder(ctx, group), top = data.top = 0.17;
  add(box(w, 0.02, d), "#c08a58", 0, top - 0.01, 0);
  add(box(w - 0.05, 0.014, d - 0.05), "#c08a58", 0, 0.07, 0);
  for (const x of [-1, 1]) for (const z of [-1, 1]) add(box(0.02, top - 0.02, 0.02), CREAM, x * (w / 2 - 0.018), (top - 0.02) / 2, z * (d / 2 - 0.018));
  // Fruit waiting on the shelf and the board.
  for (const [x, y, z, r, color] of [[-0.05, 0.1, 0, 0.024, ORANGE], [0.01, 0.099, 0.02, 0.023, RED], [0.06, 0.1, -0.01, 0.024, "#f2c63d"], [-w * 0.34, top + 0.02, -d * 0.1, 0.02, ORANGE], [-w * 0.3, top + 0.018, d * 0.16, 0.018, RED]]) {
    add(ball(r), color, x, y, z);
  }
  const machine = data.machine = new THREE.Group();
  machine.position.set(0.03, top, d * 0.28);
  group.add(machine);
  add(rod(0.04, 0.05, 0.045), RED, 0, 0.0225, 0, machine);
  data.button = add(rod(0.009, 0.009, 0.008, 12), CREAM, -0.012, 0.024, 0.046, machine);
  data.button.rotation.x = Math.PI / 2;
  const fruit = data.fruit = new THREE.Group();
  // Close to the glass, so they show around the juice while it is thick with them.
  for (const [angle, y, color] of [[0.4, 0, RED], [2.5, 0.006, "#f2c63d"], [4.5, 0.002, "#79b86a"], [1.5, 0.026, "#f2c63d"], [3.6, 0.03, RED]]) add(ball(0.012), color, Math.cos(angle) * 0.022, y, Math.sin(angle) * 0.022, fruit);
  fruit.position.y = 0.064;
  machine.add(fruit);
  data.juice = add(rod(0.028, 0.025, 0.062), ORANGE, 0, 0.082, 0, machine);
  data.juice.visible = false;
  add(rod(0.043, 0.034, 0.09), glass("#e3f3f7", 0.35), 0, 0.09, 0, machine);
  add(rod(0.045, 0.045, 0.012), DARK, 0, 0.14, 0, machine);
  add(rod(0.014, 0.017, 0.014, 14), DARK, 0, 0.152, 0, machine);
  const base = machine.position;
  group.userData.contacts = { lid: [base.x + 0.01, top + 0.156, base.z + 0.012], button: [base.x - 0.012, top + 0.03, base.z + 0.062] };
  return { height: 0.33, residentAnchor: { x: 0.03, y: 0, z: d / 2 + 0.085, yaw: Math.PI } };
}

function wasteBin(ctx, group, w, d, data) {
  const add = adder(ctx, group), r = Math.min(w, d) / 2 - 0.012, top = 0.15;
  add(rod(r, r * 0.84, top - 0.012, 24), MINT, 0, top / 2 + 0.006, 0);
  add(rod(r * 0.86, r * 0.86, 0.014, 24), DARK, 0, 0.007, 0);
  add(rod(r * 0.88, r * 0.88, 0.004, 24), "#4a5a3c", 0, top + 0.001, 0);
  // A leaf, so nobody takes it for the ordinary bin.
  const leaf = add(ball(0.026), "#4f9a72", 0, 0.085, r * 0.95);
  leaf.scale.set(0.62, 1, 0.2);
  leaf.rotation.z = -0.5;
  add(box(0.04, 0.008, 0.03), DARK, 0, 0.012, r + 0.004);
  // The lid is hinged at the back.
  const lid = data.cover = new THREE.Group();
  lid.position.set(0, top + 0.006, -r);
  add(rod(r * 0.94, r * 1.03, 0.022, 24), CREAM, 0, 0.008, r, lid);
  add(ball(0.013), DARK, 0, 0.022, r, lid);
  group.add(lid);
  data.scraps = [RED, "#79b86a"].map((color, i) => add(ball(0.0075), color, (i - 0.5) * 0.03, top, 0.012));
  for (const scrap of data.scraps) scrap.visible = false;
  data.scrapY = top;
  return { height: 0.19, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.12, yaw: Math.PI } };
}

const BUILDERS = { ice_cream_freezer: freezer, blender, food_waste_bin: wasteBin };
export function buildTreat(ctx, group, kind, w, d) {
  const data = group.userData.treat = {};
  return { liveTarget: null, ...BUILDERS[kind](ctx, group, w, d, data) };
}

// `step` is the household step of whoever has arrived, or null when the object is free.
export function animateTreat(data, step, time, motion) {
  const t = motion ? time : 0;
  if (data.lid) data.lid.position.x = step === "pick_ice_cream" ? data.lidOpen : data.lidX;
  if (data.machine) {
    const running = step === "blend", done = step === "juice";
    data.machine.position.y = data.top + (running && motion ? Math.abs(Math.sin(t * 17)) * 0.002 : 0);
    data.fruit.rotation.y = running ? t * 14 : 0;
    // Somebody with a glass has poured it all out.
    data.fruit.visible = !done;
    data.juice.visible = running;
    // It fills up over the first seconds; a still shows it full.
    const seconds = stepSeconds(data, step, time, motion);
    const level = seconds === null ? 1 : Math.min(1, 0.25 + seconds / 8);
    data.juice.scale.y = level;
    data.juice.position.y = 0.051 + 0.031 * level;
    data.button.position.z = running ? 0.043 : 0.046;
  }
  if (data.cover) {
    const open = step === "scrape_plate";
    data.cover.rotation.x = open ? -1.75 : 0;
    data.scraps.forEach((scrap, i) => {
      const fall = (t * 0.9 + i * 0.5) % 1;
      scrap.visible = open && motion;
      scrap.position.y = data.scrapY + 0.05 * (1 - fall * fall);
    });
  }
}

// What the resident holds. Returns false for a step done with empty hands.
export function addTreatProp(part, activity) {
  if (activity === "household_ice_cream") {
    part(new THREE.ConeGeometry(0.019, 0.055, 14), WAFFLE, 0, 0, 0).rotation.x = Math.PI;
    part(ball(0.021), FLAVORS[0], 0, 0.036, 0);
    part(ball(0.016), FLAVORS[1], 0, 0.06, 0);
    return true;
  }
  if (activity === "household_juice") {
    part(rod(0.024, 0.019, 0.05), ORANGE, 0, -0.003, 0);
    const cup = part(rod(0.027, 0.021, 0.064), "#e3f3f7", 0, 0, 0);
    Object.assign(cup.material, { transparent: true, opacity: 0.35, depthWrite: false });
    const straw = part(rod(0.0035, 0.0035, 0.075, 8), RED, 0, 0.034, -0.004);
    straw.rotation.x = -0.25;
    return true;
  }
  if (activity === "household_scrape_plate") {
    part(rod(0.052, 0.036, 0.009, 24), "#fffaf0", 0, 0, 0);
    part(rod(0.036, 0.036, 0.002, 24), "#cfe3ea", 0, 0.005, 0);
    for (const [x, z, color] of [[0.018, 0.006, RED], [0.006, -0.012, "#79b86a"], [0.022, -0.012, ORANGE]]) part(ball(0.0075), color, x, 0.008, z);
    return true;
  }
  return false;
}
