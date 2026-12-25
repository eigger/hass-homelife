// The dartboard, puzzle table, karaoke machine and headphone stand (O-10): models, what residents
// hold and the parts that move while somebody uses them. The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { stepSeconds } from "./step-clock.js";
import { POSES, beatAt } from "./pose-table.js";

export const PARTY_KINDS = ["dartboard", "puzzle_table", "karaoke", "headphone_stand"];
// The ones two people stand at. The puzzle has chairs, the headphones are for one.
export const PARTY_STANDS = ["dartboard", "karaoke"];

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 16) => new THREE.CylinderGeometry(top, bottom, height, sides);
const glow = (color) => new THREE.MeshBasicMaterial({ color });
const DARK = "#2c3440", CREAM = "#fff3df", RED = "#e4574c", GREEN = "#4f9a72";

function adder(ctx, group) {
  return (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, typeof color === "string" ? ctx._stdMat(color, 0.8) : color);
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
}

// A dart pointing along -z, its tip at the origin.
function dart(add, to, color) {
  const group = new THREE.Group();
  add(rod(0.0015, 0.003, 0.03, 6), "#c3ccd2", 0, 0, 0.015, group).rotation.x = -Math.PI / 2;
  add(rod(0.005, 0.005, 0.04, 8), DARK, 0, 0, 0.05, group).rotation.x = Math.PI / 2;
  for (const turn of [0, Math.PI / 2]) add(box(0.028, 0.002, 0.028), color, 0, 0, 0.08, group).rotation.z = turn;
  to.add(group);
  return group;
}

function dartboard(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  const back = -d / 2 + 0.05, y = 0.62;
  add(box(w * 0.94, 0.008, d * 0.94), "#4d6b6b", 0, 0.004, 0);
  add(box(w * 0.7, 0.01, 0.014), CREAM, 0, 0.006, d * 0.2);
  for (const x of [-1, 1]) add(box(0.026, 0.9, 0.026), "#8f5f3c", x * 0.2, 0.45, back - 0.02);
  add(box(0.44, 0.46, 0.02), "#8f5f3c", 0, y, back - 0.01);
  const face = (r, color, z) => { add(rod(r, r, 0.006, 40), color, 0, y, back + z).rotation.x = Math.PI / 2; };
  face(0.19, DARK, 0.004);
  // Twenty fields, in two colors.
  for (let i = 0; i < 20; i++) {
    const field = new THREE.CylinderGeometry(0.158, 0.158, 0.006, 3, 1, false, (i - 0.5) * Math.PI / 10, Math.PI / 10);
    add(field, i % 2 ? CREAM : "#3d4657", 0, y, back + 0.008).rotation.x = Math.PI / 2;
  }
  for (const [r, color] of [[0.155, RED], [0.095, GREEN]]) add(new THREE.TorusGeometry(r, 0.005, 6, 40), color, 0, y, back + 0.011);
  face(0.026, GREEN, 0.01);
  face(0.012, RED, 0.012);
  // A lamp for each player over the board: whose turn it is, then who won.
  data.lamps = [1, -1].map((side) => {
    add(rod(0.022, 0.022, 0.012), DARK, side * 0.12, 0.88, back + 0.004).rotation.x = Math.PI / 2;
    const lamp = add(new THREE.SphereGeometry(0.016, 12, 8), glow("#ffd766"), side * 0.12, 0.88, back + 0.014);
    lamp.visible = false;
    return lamp;
  });
  data.spots = [[0.05, 0.045], [-0.07, -0.02], [0.004, 0.006]].map(([x, up]) => new THREE.Vector3(x, y + up, back + 0.014));
  data.darts = data.spots.map((spot) => {
    const one = dart(add, group, RED);
    one.position.copy(spot);
    one.visible = false;
    return one;
  });
  data.flying = dart(add, group, RED);
  data.flying.visible = false;
  data.hand = [1, -1].map((side) => new THREE.Vector3(side * w * 0.24 - 0.09, 0.52, d * 0.2));
  const residentSeats = [1, -1].map((side) => ({ x: side * w * 0.24, y: 0.008, z: d * 0.33, yaw: Math.PI + side * 0.12 }));
  return { height: 0.92, residentAnchor: residentSeats[0], residentSeats };
}

// Set on a table built by buildDiningTable: a picture of a house on a hill, four by three.
const PICTURE = ["#9fd3ea", "#9fd3ea", "#ffd766", "#9fd3ea", "#9fd3ea", "#e4574c", "#e4574c", "#9fd3ea", "#79b86a", "#fff3df", "#a5714a", "#79b86a"];
export function buildPuzzle(ctx, group, height, tableW, tableD) {
  const add = adder(ctx, group);
  const data = group.userData.party = { kind: "puzzle_table" };
  const size = Math.min(tableW * 0.13, tableD * 0.17), y = height + 0.006;
  add(box(size * 4.4, 0.006, size * 3.4), "#6b4a33", 0, height + 0.002, 0);
  data.pieces = PICTURE.map((color, i) => {
    const home = new THREE.Vector3((i % 4 - 1.5) * size, y + 0.003, (Math.floor(i / 4) - 1) * size);
    const piece = add(box(size * 0.95, 0.009, size * 0.95), color, home.x, home.y, home.z);
    if (i % 4 < 3) add(rod(size * 0.16, size * 0.16, 0.009, 10), color, size * 0.52, 0, 0, piece);
    // Loose pieces lie along the far and near edge.
    const loose = new THREE.Vector3((i % 6 - 2.5) * tableW * 0.13, y, (i < 6 ? -1 : 1) * tableD * 0.38);
    return { piece, home, loose, turn: (i * 1.7) % 3 - 1.5 };
  });
  showPuzzle(data, 5);
}

function showPuzzle(data, count) {
  if (data.count === count) return;
  data.count = count;
  // Scattered over the frame: the order in which they are found.
  data.pieces.forEach(({ piece, home, loose, turn }, i) => {
    const placed = (i * 5) % 12 < count;
    piece.position.copy(placed ? home : loose);
    piece.rotation.y = placed ? 0 : turn;
  });
}

function karaoke(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  const back = -d / 2 + 0.1;
  add(box(w, 0.03, d), "#6a5a9c", 0, 0.015, 0);
  add(box(w - 0.04, 0.004, d - 0.04), "#8574bd", 0, 0.031, 0);
  add(box(0.36, 0.42, 0.14), "#e06c9f", 0, 0.24, back);
  add(box(0.4, 0.27, 0.05), DARK, 0, 0.62, back);
  add(box(0.36, 0.23, 0.004), "#3b4a70", 0, 0.62, back + 0.026);
  for (const x of [-1, 1]) {
    add(box(0.13, 0.42, 0.13), DARK, x * (w / 2 - 0.08), 0.24, back);
    for (const [y, r] of [[0.16, 0.046], [0.32, 0.034]]) add(rod(r, r, 0.008, 20), "#8b949c", x * (w / 2 - 0.08), y, back + 0.067).rotation.x = Math.PI / 2;
  }
  // Lines of the song, lit one after the other, and two notes.
  const song = data.song = new THREE.Group();
  data.lines = [0.05, 0, -0.05].map((y, i) => add(box(0.26 - i * 0.04, 0.02, 0.003), glow("#fff7ea"), 0, 0.62 + y, back + 0.03, song));
  data.notes = [-1, 1].map((side) => {
    const note = new THREE.Group();
    add(new THREE.SphereGeometry(0.018, 10, 8), glow(side > 0 ? "#ffd766" : "#7ce0d3"), 0, 0, 0, note).scale.set(1.2, 0.9, 0.6);
    add(box(0.006, 0.07, 0.006), glow(side > 0 ? "#ffd766" : "#7ce0d3"), 0.017, 0.035, 0, note);
    note.position.set(side * 0.27, 0.72, back);
    song.add(note);
    return note;
  });
  song.visible = false;
  group.add(song);
  const pole = add(rod(0.008, 0.008, 0.2, 8), DARK, 0, 0.85, back);
  pole.updateMatrix();
  const ball = data.ball = add(new THREE.IcosahedronGeometry(0.055, 1), new THREE.MeshStandardMaterial({ color: "#cfd8ea", roughness: 0.25, metalness: 0.5, flatShading: true }), 0, 0.98, back);
  ball.castShadow = false;
  const residentSeats = [1, -1].map((side) => ({ x: side * w * 0.23, y: 0.033, z: d * 0.2, yaw: -side * 0.2 }));
  return { height: 1.04, residentAnchor: residentSeats[0], residentSeats };
}

// Headphones sit on the head they are for (MOT-11): `side` is how far it reaches beside the ears and
// `top` how high, hair included, from the head's center. The stand shows them at the plainest fit.
const PLAIN_HEAD = { side: 0.096, top: 0.096 };
// Mori is all head, its cups on the widest of the body behind the sprout; the robot's ear pods.
export const HEAD_FITS = {
  mori: { side: 0.139, top: 0.13, x: 0, y: 0.17, z: -0.03 },
  robot: { side: 0.122, top: 0.094, x: 0, y: 0.312, z: -0.022 },
};

const vertex = new THREE.Vector3(), into = new THREE.Matrix4();
// The head's width at the ears and its height at the crown, read from what is on it.
export function headFit(head) {
  if (!head) return PLAIN_HEAD;
  head.updateWorldMatrix(true, true);
  const from = new THREE.Matrix4().copy(head.matrixWorld).invert();
  let side = 0, top = 0;
  const profile = [];
  head.traverse((mesh) => {
    const points = mesh.isMesh && mesh.geometry.attributes.position;
    if (!points) return;
    into.multiplyMatrices(from, mesh.matrixWorld);
    for (let i = 0; i < points.count; i++) {
      vertex.fromBufferAttribute(points, i).applyMatrix4(into);
      if (Math.abs(vertex.z) > 0.015) continue;
      if (Math.abs(vertex.y + 0.012) < 0.02) side = Math.max(side, Math.abs(vertex.x));
      if (Math.abs(vertex.x) < 0.015) top = Math.max(top, vertex.y);
      if (vertex.y > 0) profile.push(vertex.x, vertex.y);
    }
  });
  if (!side || !top) return PLAIN_HEAD;
  // A head fuller than an oval between those two pushes the band out.
  let bulge = 1;
  for (let i = 0; i < profile.length; i += 2) bulge = Math.max(bulge, Math.hypot(profile[i] / side, profile[i + 1] / top));
  return { side, top, bulge };
}

// Around a head whose center is the origin.
function headset(add, to, { side: half, top, bulge = 1 } = PLAIN_HEAD) {
  const radius = half * bulge + 0.006;
  const band = add(new THREE.TorusGeometry(radius, 0.008, 8, 28, Math.PI), "#3d4657", 0, 0, 0, to);
  band.scale.y = (top * bulge + 0.006) / radius;
  for (const side of [-1, 1]) {
    add(rod(0.028, 0.028, 0.016, 20), RED, side * Math.max(half + 0.012, radius + 0.002), -0.012, 0, to).rotation.z = Math.PI / 2;
    add(rod(0.023, 0.023, 0.01, 20), "#3d4657", side * (half + 0.004), -0.012, 0, to).rotation.z = Math.PI / 2;
  }
  return band;
}

function headphones(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  add(rod(0.1, 0.11, 0.024, 24), "#b98555", 0, 0.012, 0);
  add(rod(0.012, 0.014, 0.46, 12), "#8f5f3c", 0, 0.25, 0);
  add(rod(0.04, 0.04, 0.05, 16), "#b98555", 0, 0.49, 0).rotation.x = Math.PI / 2;
  // The player at the foot, with a light while it runs.
  add(box(0.06, 0.012, 0.045), CREAM, 0, 0.03, 0.065);
  data.light = add(new THREE.SphereGeometry(0.006, 8, 6), glow("#6fe08f"), 0.018, 0.038, 0.07);
  data.light.visible = false;
  data.headset = new THREE.Group();
  data.headset.position.y = 0.412;
  headset(add, data.headset);
  group.add(data.headset);
  return { height: 0.53, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.2, yaw: 0 } };
}

const BUILDERS = { dartboard, karaoke, headphone_stand: headphones };
export function buildParty(ctx, group, kind, w, d) {
  const data = group.userData.party = { kind };
  return { liveTarget: null, ...BUILDERS[kind](ctx, group, w, d, data) };
}

const PIECE_SECONDS = 5;
function animatePuzzle(data, users, time, motion) {
  const steps = users.map((info) => info.sharedStep);
  const placer = users.find((info) => info.sharedStep === "puzzle_place");
  const step = steps.includes("puzzle_done") ? "done" : placer ? `place${placer.seatIndex ? 1 : 0}` : steps[0] ?? null;
  const seconds = stepSeconds(data, step, time, motion);
  // Each turn adds up to three pieces; left alone, the puzzle waits as it was started.
  const [base, most] = step === "done" ? [12, 12] : step === "place1" ? [8, 11] : step ? [5, step === "place0" ? 8 : 5] : [5, 5];
  showPuzzle(data, Math.min(most, base + Math.floor((seconds ?? 0) / PIECE_SECONDS)));
}

function animateDarts(data, users, time, motion) {
  const thrower = users.find((info) => info.sharedStep === "dart_throw");
  const winner = users.find((info) => ["win", "dart_bull"].includes(info.sharedStep));
  data.lamps.forEach((lamp, seat) => { lamp.visible = Boolean(users.length) && ((winner ?? thrower)?.seatIndex ? 1 : 0) === seat; });
  data.flying.visible = false;
  let stuck = users.length ? 3 : 0;
  if (thrower && motion) {
    const { cycle } = POSES.shared_dart_throw, phase = thrower.idlePhase ?? 0;
    const total = cycle.beats.reduce((sum, [, length]) => sum + length, 0);
    const { name, u } = beatAt(cycle, time, phase);
    // The rest after every other throw is a little longer or shorter (beatAt), so near the middle of
    // a pair the beat tells which throw this is.
    const clock = (time + phase * 1.913) / total, part = ((clock % 2) + 2) % 2;
    const round = Math.floor(clock) + (part > 0.8 && part < 1 && name !== "hold" ? 1 : part >= 1 && part < 1.2 && name === "hold" ? -1 : 0);
    const index = ((round % 3) + 3) % 3;
    // Out of the hand halfway through the throw, in the board at its end.
    const flight = name === "fling" ? (u - 0.5) * 2 : name === "hold" ? 1 : 0;
    stuck = index + (flight >= 1 ? 1 : 0);
    if (flight > 0 && flight < 1) {
      data.flying.visible = true;
      data.flying.position.lerpVectors(data.hand[thrower.seatIndex ? 1 : 0], data.spots[index], flight);
      data.flying.position.y += Math.sin(flight * Math.PI) * 0.04;
    }
  }
  data.darts.forEach((one, i) => { one.visible = i < stuck; });
}

const SINGING = new Set(["karaoke_sing", "karaoke_duet"]);
export const partySinging = (data, users) => data.kind === "karaoke" && users.some((info) => SINGING.has(info.sharedStep));

function animateKaraoke(data, users, time, motion) {
  const on = users.length > 0, singing = partySinging(data, users);
  data.song.visible = on;
  data.ball.rotation.y = on && motion ? time * 0.8 : 0;
  const line = motion ? Math.floor(time / 2) % 3 : 0;
  const lit = singing ? line : -1;
  if (data.lit !== lit) {
    data.lit = lit;
    data.lines.forEach((mesh, i) => mesh.material.color.set(i === lit ? "#ffd766" : "#fff7ea"));
  }
  data.notes.forEach((note, i) => {
    note.visible = singing;
    note.position.y = 0.72 + (motion ? Math.sin(time * 2.4 + i * 2) * 0.035 : 0);
    note.rotation.z = motion ? Math.sin(time * 2 + i) * 0.2 : 0;
  });
}

// `users` are the residents who have arrived at this object.
export function animateParty(data, users, time, motion) {
  if (data.pieces) animatePuzzle(data, users, time, motion);
  if (data.darts) animateDarts(data, users, time, motion);
  if (data.song) animateKaraoke(data, users, time, motion);
  if (data.headset) {
    data.headset.visible = !users.length;
    data.light.visible = users.length > 0;
  }
}

// What the resident holds or wears. Returns false for a step done with empty hands.
export function addPartyProp(part, prop, activity, rig) {
  if (activity === "shared_dart_throw") {
    part(rod(0.0015, 0.003, 0.03, 6), "#c3ccd2", 0, 0, 0.045).rotation.x = Math.PI / 2;
    part(rod(0.005, 0.005, 0.04, 8), DARK, 0, 0, 0.012).rotation.x = Math.PI / 2;
    for (const turn of [0, Math.PI / 2]) part(box(0.026, 0.002, 0.026), RED, 0, 0, -0.018).rotation.z = turn;
    return true;
  }
  if (["shared_karaoke_sing", "shared_karaoke_duet"].includes(activity)) {
    part(rod(0.011, 0.008, 0.07, 12), DARK, 0, 0, 0);
    part(new THREE.SphereGeometry(0.018, 14, 10), "#aeb8c0", 0, 0.044, 0);
    return true;
  }
  if (activity === "shared_puzzle_place" || activity === "shared_puzzle_find") {
    const color = activity.endsWith("place") ? RED : "#79b86a";
    part(box(0.036, 0.008, 0.036), color, 0, 0, 0);
    part(rod(0.007, 0.007, 0.008, 10), color, 0.02, 0, 0);
    return true;
  }
  if (["household_headphones_pick", "household_headphones", "household_headphones_groove"].includes(activity)) {
    prop.userData.headphones = true;
    headset((geometry, color, x, y, z, to) => { const mesh = part(geometry, color, x, y, z); to.add(mesh); return mesh; }, prop,
      rig?.trunk ? HEAD_FITS.mori : rig?.handReach ? HEAD_FITS.robot : headFit(rig?.head));
    return true;
  }
  return false;
}
