// The snowman (PLAY-03): two balls of snow rolled, lifted one onto the other and dressed. The model
// stands in the yard as an event prop, and the builders stand on either side of it, facing each
// other. The server says how far it has got and how much has melted; what moves while somebody is
// at it is worked out here, and their hands follow contact points that move with the snow.
import * as THREE from "../vendor/three.module.min.js";
import { adder } from "./holiday.js";
import { stepSeconds } from "./step-clock.js";

export const SNOWMAN = "snowman";

const SNOW = "#f4f8fc", SHADE = "#dbe7f3", COAL = "#33302f", CARROT = "#e8883a", CONE = "#7a5236";
const TWIG = "#6b4c38", CREAM = "#fff4dd";
const HAT_COLORS = { beanie: "#c8404b", bucket: "#5b86b8", straw: "#d9b46a" };
const SCARF_COLORS = { red: "#c8404b", blue: "#4f7fc0", green: "#4d8a5f" };

const FLOOR = 0.006;
export const SEAT = 0.32;
// The two stand a little to either side of the line between them, so that their heads pass each
// other when both bend over. One alone builds in front of where the first stands.
export const ASIDE = 0.16;
// Radii of the lower and upper ball, for two builders and for one.
export const RADII = { pair: [0.15, 0.12], solo: [0.135, 0.105] };
// Where the balls are rolled, side by side, before one goes on the other.
const BASE_AT = { pair: -0.1, solo: -0.09 }, HEAD_AT = 0.13;
const ROCK = 0.025, ROCK_PACE = 2.2;
const LIFT = 2, CARRY = 4, LET_GO = 7, PUT_ON = 3;
const GROWN = 3, LIFTED = 4, DRESSED = 5, FACED = 6;

const smooth = (u) => u * u * (3 - 2 * u);
const ramp = (s, from, to) => smooth(Math.max(0, Math.min(1, (s - from) / (to - from))));
const ball = (r, detail = 18) => new THREE.SphereGeometry(r, detail, Math.round(detail * 0.75));

// How big a ball is after so many ticks of rolling: never smaller than a fist.
export const grown = (built) => 0.75 + 0.25 * Math.min(GROWN, Math.max(0, built)) / GROWN;
// The height of the upper ball's middle once it sits on the lower one.
export const seated = (base, head) => FLOOR + base * 1.86 + head * 0.82;

// A ball of snow about its middle, with a few dents that show it turning.
function snowball(add, to, r) {
  const group = new THREE.Group();
  add(ball(r), SNOW, 0, 0, 0, group);
  for (let i = 0; i < 9; i++) {
    const y = 1 - (i + 0.5) / 4.5, flat = Math.sqrt(1 - y * y), turn = i * 2.4;
    add(ball(r * 0.14, 8), SHADE, Math.cos(turn) * flat * r * 0.9, y * r * 0.9, Math.sin(turn) * flat * r * 0.9, group);
  }
  to.add(group);
  return group;
}

// The three things that may be chosen, each built about the upper ball's middle.
function hats(add, r) {
  return Object.fromEntries(Object.entries(HAT_COLORS).map(([kind, color]) => {
    const hat = new THREE.Group();
    if (kind === "beanie") {
      add(new THREE.SphereGeometry(r * 0.86, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2), color, 0, r * 0.5, 0, hat);
      add(new THREE.TorusGeometry(r * 0.83, r * 0.12, 8, 22), CREAM, 0, r * 0.52, 0, hat).rotation.x = Math.PI / 2;
      add(ball(r * 0.2, 10), CREAM, 0, r * 1.4, 0, hat);
    } else if (kind === "bucket") {
      add(new THREE.CylinderGeometry(r * 0.55, r * 0.72, r * 0.85, 18), color, 0, r * 1.2, 0, hat);
      add(new THREE.CylinderGeometry(r * 0.82, r * 0.86, r * 0.14, 20), color, 0, r * 0.78, 0, hat);
    } else {
      add(new THREE.CylinderGeometry(r * 1.2, r * 1.2, r * 0.08, 24), color, 0, r * 0.78, 0, hat);
      add(new THREE.CylinderGeometry(r * 0.56, r * 0.66, r * 0.5, 18), color, 0, r * 1.05, 0, hat);
      add(new THREE.CylinderGeometry(r * 0.665, r * 0.67, r * 0.14, 18), SCARF_COLORS.red, 0, r * 0.9, 0, hat);
    }
    return [kind, hat];
  }));
}

function scarves(add, r) {
  return Object.fromEntries(Object.entries(SCARF_COLORS).map(([kind, color]) => {
    const scarf = new THREE.Group();
    add(new THREE.TorusGeometry(r * 0.76, r * 0.19, 8, 26), color, 0, -r * 0.74, 0, scarf).rotation.x = Math.PI / 2;
    const tail = add(new THREE.BoxGeometry(r * 0.34, r * 0.9, r * 0.14), color, r * 0.36, -r * 1.1, r * 0.95, scarf);
    tail.rotation.set(-0.3, 0, 0.12);
    return [kind, scarf];
  }));
}

function noses(add, r) {
  const cone = (radius, length, color) => {
    const mesh = add(new THREE.ConeGeometry(radius, length, 10), color, 0, 0, r + length / 2 - 0.006);
    mesh.rotation.x = Math.PI / 2;
    return mesh;
  };
  return Object.fromEntries(Object.entries({
    carrot: () => cone(r * 0.16, r * 0.8, CARROT),
    pinecone: () => cone(r * 0.24, r * 0.46, CONE),
    button: () => add(ball(r * 0.17, 10), "#c8404b", 0, 0, r * 0.98),
  }).map(([kind, make]) => {
    const nose = new THREE.Group();
    nose.add(make());
    return [kind, nose];
  }));
}

export function buildSnowman(ctx, group) {
  const add = adder(ctx, group);
  const data = group.userData.snowman = { state: null };
  // Trodden snow where it is made.
  add(new THREE.CylinderGeometry(0.3, 0.32, 0.002, 30), SHADE, 0, FLOOR - 0.001, 0);
  const figure = data.figure = new THREE.Group();
  group.add(figure);
  const sizes = {};
  for (const [kind, [base, head]] of Object.entries(RADII)) {
    const set = sizes[kind] = { base: snowball(add, figure, base), head: snowball(add, figure, head) };
    const face = set.face = new THREE.Group();
    for (const side of [-1, 1]) add(ball(head * 0.11, 8), COAL, side * head * 0.33, head * 0.22, head * 0.92, face);
    set.head.add(face);
    set.noses = noses(add, head);
    set.hats = hats(add, head);
    set.scarves = scarves(add, head);
    for (const part of [set.noses, set.hats, set.scarves]) for (const one of Object.values(part)) set.head.add(one);
    // Buttons down the front and two twigs for arms.
    set.trim = new THREE.Group();
    for (const up of [0.45, 0, -0.45]) add(ball(base * 0.09, 8), COAL, 0, up * base, Math.sqrt(1 - up * up) * base, set.trim);
    for (const side of [-1, 1]) {
      // Short and raised: the builders stand on these two sides.
      const arm = add(new THREE.CylinderGeometry(0.005, 0.007, base * 0.6, 6), TWIG, side * base * 0.98, base * 0.45, 0, set.trim);
      arm.rotation.z = -side * 0.55;
    }
    set.base.add(set.trim);
  }
  data.sizes = sizes;
  // What is left when the snow is gone: the hat, the scarf and the nose on the ground.
  data.left = new THREE.Group();
  data.leftHats = hats(add, RADII.pair[1]);
  data.leftScarves = scarves(add, RADII.pair[1]);
  data.leftNoses = noses(add, RADII.pair[1]);
  const [, r] = RADII.pair;
  for (const hat of Object.values(data.leftHats)) hat.position.set(-0.06, FLOOR - r * 0.7, 0);
  for (const scarf of Object.values(data.leftScarves)) {
    scarf.position.set(0.09, FLOOR + r * 0.93, -0.03);
    // Its end lies flat too, instead of hanging down from a neck.
    const tail = scarf.children[1];
    tail.position.set(r * 0.36, -r * 0.86, r * 1.25);
    tail.rotation.set(-Math.PI / 2, 0, 0);
  }
  for (const nose of Object.values(data.leftNoses)) nose.position.set(0.03, FLOOR + 0.014, -r * 0.9);
  for (const part of [data.leftHats, data.leftScarves, data.leftNoses]) for (const one of Object.values(part)) data.left.add(one);
  group.add(data.left);
  // Where the hands of the two go; moved with the snow.
  group.userData.contacts = { a0: [-0.15, 0.2, 0.05], a1: [-0.15, 0.2, -0.05], b0: [0.15, 0.2, -0.05], b1: [0.15, 0.2, 0.05] };
  const residentSeats = [1, -1].map((side) => ({ x: -side * SEAT, y: 0, z: -side * ASIDE, yaw: side * Math.PI / 2 }));
  animateSnowman(group, [], 0, false);
  return { liveTarget: null, height: 0.42, residentAnchor: residentSeats[0], residentSeats };
}

const WHOLE = { built: FACED, solo: false, melt: 0, gone: false, hat: "beanie", scarf: "red", nose: "carrot" };
const STEP = /^snow_(roll_base|roll_head|lift|shape_head|trim|warm|admire)/;
const PHASES = ["warm", "roll_base", "shape_head", "lift", "trim", "admire"];

// Hands on a ball from the side they stand on (-1 left, 1 right), one to each side of it: on top
// of a ball that is pushed along the ground, on the near side of one that is up high, and there
// somewhat round toward where they stand. Each is [near, up, spread, round] in radii.
const PUSH = [0.55, 0.75, 0.4, 0], SIDE = [0.75, -0.2, 0.25, 0.55];
function hold(contacts, role, x, y, z, r, [near, up, spread, round]) {
  const way = role === "a" ? -1 : 1;
  for (const hand of [0, 1]) {
    const point = contacts[`${role}${hand}`];
    point[0] = x + way * r * near;
    point[1] = y + r * up;
    point[2] = z + way * r * round + (hand ? -1 : 1) * -way * r * spread;
  }
}

function mix(contacts, role, from, u) {
  for (const hand of [0, 1]) {
    const point = contacts[`${role}${hand}`];
    for (let i = 0; i < 3; i++) point[i] = from[hand][i] + (point[i] - from[hand][i]) * u;
  }
}

const before = [[0, 0, 0], [0, 0, 0]];
function keep(contacts, role) {
  for (const hand of [0, 1]) for (let i = 0; i < 3; i++) before[hand][i] = contacts[`${role}${hand}`][i];
}

// `users` have arrived at this snowman; `data.state` is what the server says of it.
export function animateSnowman(group, users, time, motion) {
  const data = group.userData.snowman;
  const state = data.state ?? WHOLE;
  let phase = null;
  for (const info of users) {
    const own = STEP.exec(info.sharedStep ?? "")?.[1];
    const name = own === "roll_head" ? "roll_base" : own;
    if (name && (!phase || PHASES.indexOf(name) > PHASES.indexOf(phase))) phase = name;
  }
  const seconds = stepSeconds(data, phase, time, motion);
  const s = seconds ?? 30;
  const kind = state.solo ? "solo" : "pair";
  const [R, r] = RADII[kind];
  const built = state.built;
  data.figure.visible = !state.gone;
  data.left.visible = Boolean(state.gone);
  for (const [part, chosen] of [[data.leftHats, state.hat], [data.leftScarves, state.scarf], [data.leftNoses, state.nose]]) {
    for (const [name, one] of Object.entries(part)) one.visible = Boolean(state.gone) && name === chosen;
  }
  for (const [name, set] of Object.entries(data.sizes)) set.base.visible = set.head.visible = name === kind;
  const set = data.sizes[kind];

  // It shrinks from the ground up as it melts.
  const size = 1 - 0.65 * state.melt;
  data.figure.scale.setScalar(size);
  data.figure.position.y = FLOOR * (1 - size);
  data.figure.position.z = data.left.position.z = state.solo ? -ASIDE : 0;

  // The balls swell to their new size rather than jump to it.
  const aim = grown(built);
  data.size = !motion || data.size === undefined || data.kind !== kind ? aim
    : data.size + Math.max(-0.004, Math.min(0.004, aim - data.size));
  data.kind = kind;
  const lower = R * data.size;
  const headGrown = state.solo ? 0.4 + 0.6 * Math.max(0, Math.min(2, built - GROWN)) / 2 : data.size;
  const upper = r * headGrown;
  set.base.scale.setScalar(data.size);
  set.head.scale.setScalar(headGrown);

  const lifting = phase === "lift";
  let baseX = state.solo ? BASE_AT.solo : built >= LIFTED ? 0 : BASE_AT.pair;
  let headX = state.solo ? baseX : built >= LIFTED ? 0 : HEAD_AT;
  let headY = state.solo || built >= LIFTED ? seated(lower, upper) : FLOOR + upper;
  let baseZ = state.solo || built >= LIFTED ? 0 : -ASIDE;
  let headZ = -baseZ;
  if (lifting && !state.solo) {
    // Up first, over the lower ball while that is rolled into the middle, and then down on it.
    const raise = ramp(s, 0.2, 1.4), slide = ramp(s, 0.7, LIFT + 0.4), down = ramp(s, LIFT + 0.4, CARRY);
    const high = seated(lower, upper) + 0.02;
    baseX = BASE_AT.pair * (1 - slide);
    headX = HEAD_AT * (1 - slide);
    headY = FLOOR + upper + (high - FLOOR - upper) * raise + (seated(lower, upper) - high) * down;
    baseZ = -ASIDE * (1 - slide);
    headZ = ASIDE * (1 - slide);
  }
  const rocking = phase === "roll_base" && motion ? Math.sin(time * ROCK_PACE) * ROCK : 0;
  set.base.position.set(baseX + rocking, FLOOR + lower, baseZ);
  set.base.rotation.set(0, 0, -rocking / lower);
  // Alone there is no second ball until the lower one is done.
  const second = !state.solo && built < LIFTED && !lifting ? rocking : 0;
  set.head.position.set(headX + second, headY, headZ);
  set.head.rotation.set(0, 0, -second / upper);
  if (state.solo) set.head.visible = built >= GROWN || phase === "shape_head";

  const trimming = phase === "trim" && s > PUT_ON;
  const dressed = built >= DRESSED || (trimming && built >= LIFTED);
  const faced = built >= FACED || (trimming && built >= DRESSED);
  for (const [part, chosen] of [[set.hats, state.hat], [set.scarves, state.scarf]]) {
    for (const [name, one] of Object.entries(part)) one.visible = dressed && name === chosen;
  }
  for (const [name, one] of Object.entries(set.noses)) one.visible = faced && name === state.nose;
  set.face.visible = set.trim.visible = faced;

  const { contacts } = group.userData;
  if (!["roll_base", "lift", "shape_head", "trim"].includes(phase)) return;
  const headAt = set.head.position, baseAt = set.base.position;
  const onHead = (role, grip, dx = 0, dy = 0) => hold(contacts, role, headAt.x + dx, headAt.y + dy, headAt.z, upper, grip);
  const onBase = (role) => hold(contacts, role, baseAt.x, baseAt.y, baseAt.z, lower, PUSH);
  if (phase === "roll_base") {
    onBase("a");
    onHead("b", PUSH);
  } else if (lifting) {
    // One rolls the lower ball in while the other raises the upper one, then both carry it.
    onBase("a");
    keep(contacts, "a");
    // Low on the ground it is held from above, and from its sides once it is up.
    const raised = ramp(s, 0.2, LIFT);
    const grip = PUSH.map((value, i) => value + (SIDE[i] - value) * raised);
    onHead("a", grip);
    mix(contacts, "a", before, ramp(s, LIFT, LIFT + 0.8));
    onHead("b", grip);
    // And then they let go, hands coming back a little toward each of them.
    const off = ramp(s, LET_GO, LET_GO + 1);
    if (off > 0) for (const role of ["a", "b"]) onHead(role, SIDE, (role === "a" ? -1 : 1) * 0.02 * off, -0.01 * off);
  } else if (phase === "shape_head" || phase === "trim") {
    // Patting it round, or putting something on: the hands come and go.
    for (const role of ["a", "b"]) {
      const pat = motion ? Math.max(0, Math.sin(time * 3 + (role === "a" ? 0 : Math.PI))) * 0.018 : 0;
      onHead(role, SIDE, role === "a" ? -pat : pat, pat);
    }
  }
  for (const point of Object.values(contacts)) {
    for (let i = 0; i < 3; i++) point[i] *= size;
    point[2] += data.figure.position.z;
  }
}
