// The ironing board, cleaning cabinet and storage box, and the robot vacuum's dustbin (O-10): models,
// what residents hold and the parts that move while somebody uses them. The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { addShirt } from "./chore-props.js";

export const UPKEEP_KINDS = ["ironing_board", "cleaning_cabinet", "storage_box"];
// Furniture that is wiped with the cloth of a cleaning cabinet, as in room_snapshot.py.
export const WIPE_KINDS = ["table", "side_table", "console", "dresser"];

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 18) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const CREAM = "#fff3df", MINT = "#8fc9bd", DARK = "#3d4657", RED = "#e4574c", YELLOW = "#f2c63d", BLUE = "#4f9bd0", WOOD = "#c08a58", BEAR = "#b98555";
const SHIRT = "#e2788c", CLOTH = "#f6d865";

function adder(ctx, group) {
  return (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, typeof color === "string" ? ctx._stdMat(color, 0.8) : color);
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
}

function ironingBoard(ctx, group, w, d, data) {
  const add = adder(ctx, group), top = 0.3, half = d * 0.36;
  // The board narrows to a round nose on the left.
  add(box(w * 0.72, 0.022, half * 2), "#9fc4de", w * 0.12, top - 0.011, 0);
  const nose = add(rod(half, half, 0.022, 28), "#9fc4de", -w * 0.24, top - 0.011, 0);
  nose.scale.x = Math.min(1.6, (w * 0.25) / half);
  for (const z of [-0.2, 0.2]) add(box(w * 0.7, 0.002, 0.008), CREAM, w * 0.12, top + 0.001, z * half * 2);
  // Crossed legs.
  for (const [z, turn] of [[-half * 0.5, 0.72], [half * 0.5, -0.72]]) {
    const leg = add(rod(0.01, 0.01, (top - 0.03) / Math.cos(0.72), 10), "#8b949c", 0, (top - 0.022) / 2, z);
    leg.rotation.z = turn;
  }
  for (const x of [-1, 1]) add(rod(0.011, 0.011, d * 0.8, 10), DARK, x * (top - 0.03) * 0.5 * Math.tan(0.72), 0.013, 0).rotation.x = Math.PI / 2;
  // A rest for the iron at the square end.
  data.park = [w * 0.41, top + 0.004, 0];
  add(box(0.075, 0.006, 0.1), "#8b949c", data.park[0], top + 0.003, 0);
  const shirt = data.shirt = new THREE.Group();
  add(box(0.17, 0.008, 0.13), SHIRT, 0, 0.004, 0, shirt);
  for (const side of [-1, 1]) add(box(0.07, 0.007, 0.045), SHIRT, side * 0.095, 0.004, -0.03, shirt).rotation.y = side * -0.5;
  add(box(0.05, 0.004, 0.014), CREAM, 0, 0.009, -0.056, shirt);
  shirt.position.set(-w * 0.04, top, 0);
  shirt.visible = false;
  group.add(shirt);
  const iron = data.iron = new THREE.Group();
  add(box(0.05, 0.008, 0.08), "#cfd6da", 0, 0.004, 0.008, iron);
  const tip = add(rod(0.0355, 0.0355, 0.008, 3), "#cfd6da", 0, 0.004, -0.045, iron);
  tip.scale.set(0.82, 1, 0.9);
  tip.rotation.y = Math.PI;
  add(box(0.042, 0.024, 0.076), BLUE, 0, 0.02, 0.004, iron);
  add(box(0.012, 0.022, 0.012), DARK, 0, 0.042, -0.024, iron);
  add(box(0.012, 0.022, 0.012), DARK, 0, 0.042, 0.032, iron);
  add(box(0.015, 0.012, 0.078), DARK, 0, 0.056, 0.004, iron);
  iron.position.set(...data.park);
  group.add(iron);
  data.steam = [0, 1, 2].map(() => {
    const puff = add(ball(0.014), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.55, depthWrite: false }), 0, top, 0);
    puff.visible = false;
    return puff;
  });
  data.stroke = [-w * 0.04, w * 0.1];
  group.userData.contacts = {
    board: [-w * 0.04, top + 0.014, half * 0.2],
    hem: [-w * 0.04 - 0.09, top + 0.014, half * 0.35],
    iron: { node: iron, at: [0, 0.064, 0.012] },
  };
  return { height: 0.37, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.12, yaw: Math.PI } };
}

function cleaningCabinet(ctx, group, w, d, data) {
  const add = adder(ctx, group), top = 0.3;
  add(box(w, top - 0.02, 0.014), MINT, 0, top / 2 + 0.005, -d / 2 + 0.03);
  for (const x of [-1, 0, 1]) add(box(0.016, top - 0.03, d - 0.05), MINT, x * (w / 2 - 0.008), top / 2 + 0.005, 0);
  add(box(w - 0.02, 0.02, d - 0.05), MINT, 0, 0.02, 0);
  add(box(w + 0.01, 0.02, d - 0.01), WOOD, 0, top - 0.01, 0);
  // Bottles, a brush and a bucket behind the doors.
  for (const [x, height, color] of [[-0.17, 0.12, BLUE], [-0.11, 0.09, YELLOW], [-0.055, 0.11, RED]]) {
    add(rod(0.02, 0.022, height, 12), color, x * w / 0.48, 0.03 + height / 2, 0.03);
    add(rod(0.009, 0.012, 0.022, 10), CREAM, x * w / 0.48, 0.04 + height, 0.03);
  }
  add(rod(0.052, 0.04, 0.09, 20), RED, w * 0.25, 0.075, 0.02);
  add(rod(0.046, 0.046, 0.004, 20), "#bfe3f2", w * 0.25, 0.119, 0.02);
  data.doors = [-1, 1].map((side) => {
    const door = new THREE.Group();
    door.position.set(side * (w / 2 - 0.004), top / 2 + 0.005, d / 2 - 0.028);
    add(box(w / 2 - 0.008, top - 0.045, 0.014), CREAM, -side * (w / 4 - 0.004), 0, 0, door);
    add(ball(0.01), DARK, -side * (w / 2 - 0.035), 0.02, 0.012, door);
    group.add(door);
    return door;
  });
  // On top: a spray bottle and the folded cloth.
  const bottle = new THREE.Group();
  add(rod(0.022, 0.026, 0.07, 14), "#7fc4e8", 0, 0.035, 0, bottle);
  add(rod(0.008, 0.012, 0.02, 10), CREAM, 0, 0.08, 0, bottle);
  add(box(0.018, 0.018, 0.045), RED, 0, 0.097, 0.008, bottle);
  bottle.position.set(-w * 0.28, top, -d * 0.12);
  bottle.rotation.y = 0.5;
  group.add(bottle);
  data.cloth = add(box(0.085, 0.018, 0.065), CLOTH, w * 0.12, top + 0.009, d * 0.16);
  add(box(0.087, 0.004, 0.02), CREAM, 0, 0.002, 0.012, data.cloth);
  group.userData.contacts = { cloth: [w * 0.12, top + 0.024, d * 0.18], wipe: [w * 0.02, top + 0.012, d * 0.3] };
  return { height: 0.41, residentAnchor: { x: w * 0.04, y: 0, z: d / 2 + 0.11, yaw: Math.PI } };
}

// A small sitting bear, its middle at the origin and its front toward +z. `put` adds one part.
function bear(put, scale = 1) {
  const part = (r, color, x, y, z, sx = 1, sy = 1, sz = 1) => put(ball(r * scale), color, x * scale, y * scale, z * scale).scale.set(sx, sy, sz);
  part(0.03, BEAR, 0, -0.016, 0, 1, 1.05, 0.85);
  part(0.027, BEAR, 0, 0.032, 0);
  part(0.012, CREAM, 0, 0.026, 0.021, 1, 0.8, 0.7);
  part(0.004, DARK, 0, 0.03, 0.03);
  part(0.019, CREAM, 0, -0.016, 0.014, 1, 1.1, 0.7);
  for (const side of [-1, 1]) {
    part(0.01, BEAR, side * 0.021, 0.054, 0);
    part(0.0036, DARK, side * 0.01, 0.039, 0.024);
    part(0.011, BEAR, side * 0.031, -0.004, 0.006, 1, 1.4, 1);
    part(0.013, BEAR, side * 0.018, -0.038, 0.014, 1, 0.9, 1.3);
  }
}

function storageBox(ctx, group, w, d, data) {
  const add = adder(ctx, group), top = 0.23, inner = 0.02;
  add(box(w - 0.02, 0.02, d - 0.02), "#a5714a", 0, 0.018, 0);
  for (const z of [-1, 1]) add(box(w, top - 0.02, inner), WOOD, 0, top / 2 + 0.01, z * (d / 2 - inner / 2));
  for (const x of [-1, 1]) add(box(inner, top - 0.02, d - inner * 2), WOOD, x * (w / 2 - inner / 2), top / 2 + 0.01, 0);
  for (const x of [-1, 1]) add(box(0.03, top - 0.018, 0.006), "#8f5f3c", x * w * 0.36, top / 2 + 0.01, d / 2 + 0.002);
  add(box(0.09, 0.05, 0.004), CREAM, 0, top * 0.55, d / 2 + 0.002);
  // Things packed up to just under the rim.
  data.things = [
    add(ball(0.05), RED, -w * 0.28, top - 0.055, -d * 0.08),
    add(box(0.11, 0.03, 0.08), BLUE, w * 0.02, top - 0.05, d * 0.18),
    add(box(0.09, 0.1, 0.05), YELLOW, w * 0.3, top - 0.075, -d * 0.12),
  ];
  data.things[1].rotation.y = 0.4;
  data.things[2].rotation.z = 0.25;
  data.thingY = data.things.map((thing) => thing.position.y);
  data.bear = new THREE.Group();
  bear((geometry, color, x, y, z) => add(geometry, color, x, y, z, data.bear), 1.3);
  data.bear.position.set(w * 0.05, top - 0.045, -d * 0.14);
  group.add(data.bear);
  // The lid is hinged at the back.
  const lid = data.cover = new THREE.Group();
  lid.position.set(0, top, -d / 2 + 0.006);
  add(box(w + 0.014, 0.024, d + 0.006), "#d39c66", 0, 0.014, d / 2 - 0.004, lid);
  add(box(0.05, 0.03, 0.01), YELLOW, 0, 0.002, d + 0.002, lid);
  group.add(lid);
  group.userData.contacts = { inside: [0, top - 0.005, d * 0.06], rim: [-w * 0.24, top + 0.012, d / 2 - 0.01] };
  return { height: 0.26, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.12, yaw: Math.PI } };
}

const BUILDERS = { ironing_board: ironingBoard, cleaning_cabinet: cleaningCabinet, storage_box: storageBox };
export function buildUpkeep(ctx, group, kind, w, d) {
  const data = group.userData.upkeep = { kind };
  return { liveTarget: null, ...BUILDERS[kind](ctx, group, w, d, data) };
}

// `step` is the household step of whoever has arrived, or null when the object is free. `away` tells
// that somebody has taken the cloth to another piece of furniture.
export function animateUpkeep(data, step, away, time, motion) {
  const t = motion ? time : 0;
  if (data.iron) {
    const ironing = step === "iron";
    data.shirt.visible = step === "lay_shirt" || ironing;
    data.iron.position.fromArray(data.park);
    if (ironing) data.iron.position.x = data.stroke[0] + (data.stroke[1] - data.stroke[0]) * (0.5 + 0.5 * Math.sin(t * 1.6));
    data.steam.forEach((puff, i) => {
      const rise = (t * 0.5 + i / 3) % 1;
      puff.visible = ironing && motion;
      puff.position.set(data.iron.position.x + (i - 1) * 0.03, data.park[1] + 0.03 + rise * 0.13, -0.05);
      puff.scale.setScalar(0.6 + rise);
      puff.material.opacity = 0.55 * (1 - rise);
    });
  }
  if (data.doors) {
    const open = step === "take_cloth" || step === "return_cloth";
    data.doors.forEach((door, i) => { door.rotation.y = open ? (i ? 1 : -1) * 1.9 : 0; });
    data.cloth.visible = !away && step !== "wipe" && step !== "return_cloth";
  }
  if (data.cover) {
    const searching = step === "search_box", open = searching || step === "found_item";
    data.cover.rotation.x = open ? -1.8 : 0;
    data.things.forEach((thing, i) => { thing.position.y = data.thingY[i] + (searching && motion ? Math.max(0, Math.sin(t * 5 + i * 2.1)) * 0.022 : 0); });
    data.bear.visible = step !== "found_item";
  }
}

// What the resident holds. Returns false for a step done with empty hands.
export function addUpkeepProp(part, prop, activity) {
  if (activity === "household_wipe" || activity === "household_return_cloth") {
    const folded = activity === "household_return_cloth";
    part(box(folded ? 0.06 : 0.066, folded ? 0.014 : 0.009, 0.046), CLOTH, 0, 0, 0);
    part(box(folded ? 0.061 : 0.067, 0.004, 0.014), CREAM, 0, folded ? 0.006 : 0.004, 0.008);
    return true;
  }
  if (activity === "household_show_shirt") {
    addShirt(prop, SHIRT);
    return true;
  }
  if (activity === "household_found_item") {
    bear(part);
    return true;
  }
  if (activity === "household_empty_dustbin") {
    const bin = part(box(0.09, 0.042, 0.05), "#c9e4ee", 0, 0, 0);
    Object.assign(bin.material, { transparent: true, opacity: 0.45, depthWrite: false });
    part(box(0.092, 0.012, 0.052), DARK, 0, 0.025, 0);
    for (const [x, z, r] of [[-0.022, 0.004, 0.015], [0.004, -0.006, 0.013], [0.025, 0.005, 0.012]]) part(ball(r), "#9a9388", x, -0.006, z);
    return true;
  }
  return false;
}
