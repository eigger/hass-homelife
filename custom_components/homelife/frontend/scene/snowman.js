// The snowman (PLAY-03): a ball of snow rolled, a second one made and lifted onto it, and then
// dressed. The model stands in the yard as an event prop, and the builders kneel on either side of
// it, facing each other, with their hands on the same ball. Standing they could not: their arms are
// shorter than their heads are round. The server says how far it has got and how much has melted; what moves while somebody is
// at it is worked out here, and their hands follow contact points that move with the snow.
//
// What is on the model at any moment is decided in one place, `animateSnowman`, by one rule:
// nothing is ever just there. A ball grows where it is packed, and whatever it is dressed with
// comes out of a builder's hand (PLACING), or at the least grows where it belongs (`ease`).
import * as THREE from "../vendor/three.module.min.js";
import { handSocket } from "./character-rig.js";
import { adder } from "./holiday.js";
import { stepSeconds } from "./step-clock.js";

export const SNOWMAN = "snowman";

const SNOW = "#f4f8fc", SHADE = "#dbe7f3", COAL = "#33302f", CARROT = "#e8883a", CONE = "#7a5236";
const TWIG = "#6b4c38", CREAM = "#fff4dd";
const HAT_COLORS = { beanie: "#c8404b", bucket: "#5b86b8", straw: "#d9b46a" };
const SCARF_COLORS = { red: "#c8404b", blue: "#4f7fc0", green: "#4d8a5f" };

const FLOOR = 0.006;
export const SEAT = 0.22;
// Radii of the lower and upper ball, for two builders and for one.
export const RADII = { pair: [0.14, 0.1], solo: [0.14, 0.095] };
// Where the shoulders of one kneeling at a seat are: how far in from the seat, up and to each side.
const KNEEL = FLOOR + 0.065;
const SHOULDER = { in: 0.012, up: 0.265, out: 0.115 };
const ROCK = 0.02, ROCK_PACE = 2.2;
// Seconds of the lift: up from where it was packed, a moment there, then pressed into place.
const UP = [0.3, 1.8], DOWN = [2.6, 4.2], LOOSE = 0.012, RAISE = 0.04, HEAD_SECONDS = 8;
const SETTLE = 0.12;
const LOWER_DONE = 2, UPPER_DONE = 3, LIFTED = 4, FACED = 5, DRESSED = 6;

// What it is dressed with, and how each part gets there: in which tick (the ticks built before
// it), at which second of it, and in whose hand. The hat and the scarf are tossed on during the
// last look, when both have sat back out of the way of the brim.
export const PLACING = {
  pair: { face: [LIFTED, 4, "a"], nose: [LIFTED, 9, "b"], buttons: [FACED, 4, "a"], arms: [FACED, 9, "b"],
    hat: ["admire", 1.6, "a"], scarf: ["admire", 2.6, "b"] },
  solo: { face: [FACED, 4, "a"], nose: [FACED, 9, "a"], buttons: [FACED, 14, "a"], arms: [FACED, 19, "a"],
    hat: ["admire", 1.6, "a"], scarf: ["admire", 2.6, "a"] },
};
// Seconds a part is on its way, and a hand before that on its way to pick it up.
const CARRY_SECONDS = 1.2, PICK_SECONDS = 1.2, BACK_SECONDS = 0.8, GROW_SECONDS = 0.6;
// The hand on the side one looks at from the front, which puts things on.
const FRONT_HAND = { a: 0, b: 1 };

const smooth = (u) => u * u * (3 - 2 * u);
const ramp = (s, from, to) => smooth(Math.max(0, Math.min(1, (s - from) / (to - from))));
const ball = (r, detail = 18) => new THREE.SphereGeometry(r, detail, Math.round(detail * 0.75));

// How big the lower ball is after so many ticks of rolling: never smaller than a fist.
export const grown = (built) => 0.75 + 0.25 * Math.min(LOWER_DONE, Math.max(0, built)) / LOWER_DONE;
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
      add(new THREE.CylinderGeometry(r * 1.05, r * 1.05, r * 0.08, 24), color, 0, r * 0.78, 0, hat);
      add(new THREE.CylinderGeometry(r * 0.56, r * 0.66, r * 0.5, 18), color, 0, r * 1.05, 0, hat);
      add(new THREE.CylinderGeometry(r * 0.665, r * 0.67, r * 0.14, 18), SCARF_COLORS.red, 0, r * 0.9, 0, hat);
    }
    return [kind, hat];
  }));
}

// The middle of the meshes of a part, in its own frame.
function middleOf(part) {
  const box = new THREE.Box3(), one = new THREE.Box3();
  for (const mesh of part.children) {
    mesh.updateMatrix();
    mesh.geometry.computeBoundingBox();
    box.union(one.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrix));
  }
  return box.getCenter(new THREE.Vector3());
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
  // The clocks outlast the model: the house drawn again (a lamp switched) goes on where it was.
  const data = group.userData.snowman = { state: null, clock: ctx.snowClock ??= { shares: {} } };
  // Trodden snow where it is made.
  add(new THREE.CylinderGeometry(0.34, 0.36, 0.002, 30), SHADE, 0, FLOOR - 0.001, 0);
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
    set.buttons = new THREE.Group();
    for (const up of [0.45, 0, -0.45]) add(ball(base * 0.09, 8), COAL, 0, up * base, Math.sqrt(1 - up * up) * base, set.buttons);
    set.arms = new THREE.Group();
    for (const side of [-1, 1]) {
      // Short and raised: the builders are on these two sides.
      const arm = add(new THREE.CylinderGeometry(0.005, 0.007, base * 0.6, 6), TWIG, side * base * 0.98, base * 0.45, 0, set.arms);
      arm.rotation.z = -side * 0.55;
    }
    set.base.add(set.buttons, set.arms);
    // The middle of each part as it sits, which it grows about and is carried by.
    for (const part of [set.face, set.buttons, set.arms, ...[set.noses, set.hats, set.scarves].flatMap(Object.values)]) {
      part.userData.middle = part === set.arms ? new THREE.Vector3(0, base * 0.45, 0) : middleOf(part);
    }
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
  group.userData.contacts = data.clock.contacts ??= { a0: [-0.15, 0.2, 0.05], a1: [-0.15, 0.2, -0.05], b0: [0.15, 0.2, -0.05], b1: [0.15, 0.2, 0.05] };
  const residentSeats = [1, -1].map((side) => ({ x: -side * SEAT, y: KNEEL, z: 0, yaw: side * Math.PI / 2 }));
  animateSnowman(group, [], 0, false, true);
  return { liveTarget: null, height: 0.42, residentAnchor: residentSeats[0], residentSeats };
}

const WHOLE = { built: DRESSED, done: true, solo: false, melt: 0, gone: false, hat: "beanie", scarf: "red", nose: "carrot" };
const STEP = /^snow_(warm|base|head|lift|trim|admire)/;
const PHASES = ["warm", "base", "head", "lift", "trim", "admire"];

// Hands on a ball, each where it is nearest to its own shoulder; `role` a kneels at -x, b at +x.
function hold(contacts, role, at, r) {
  const way = role === "a" ? -1 : 1;
  for (const hand of [0, 1]) {
    const from = [way * (SEAT - SHOULDER.in), SHOULDER.up, (hand ? -1 : 1) * -way * SHOULDER.out];
    const to = [from[0] - at.x, from[1] - at.y, from[2] - at.z];
    const length = Math.hypot(...to);
    const point = contacts[`${role}${hand}`];
    point[0] = at.x + to[0] / length * r;
    point[1] = at.y + to[1] / length * r;
    point[2] = at.z + to[2] / length * r;
  }
}

// A share of something on its way to `aim`: never more than so far in one frame, so whatever is
// counted as done when a tick is broken off grows into place and does not jump there.
function ease(clock, key, aim, dt) {
  const was = clock.shares[key];
  return clock.shares[key] = dt === null || was === undefined ? aim : Math.min(aim, was + dt / GROW_SECONDS);
}

const hand = new THREE.Vector3(), lift = new THREE.Vector3();

// Put one part where it now is: hidden, in a hand, on its way or in place. `info` is who has it.
function place(part, share, flight, info, toss) {
  part.visible = share > 0.001;
  if (!part.visible) return;
  const { middle } = part.userData;
  const size = share * (0.4 + 0.6 * flight);
  // Scaled about its own middle, not about the middle of the ball.
  part.scale.setScalar(size);
  part.position.copy(middle).multiplyScalar(1 - size);
  const rig = flight < 1 ? info?.group.userData.rig : null;
  if (!rig) return;
  handSocket(rig, FRONT_HAND[toss.role]).getWorldPosition(hand);
  part.parent.worldToLocal(hand).sub(middle);
  part.position.addScaledVector(hand, toss.high ? (1 - flight) ** 2 : 1 - flight);
  // A toss goes up and in front, past both heads.
  if (toss.high) part.position.addScaledVector(lift.set(0, 0.12, 0.3), 2 * flight * (1 - flight));
}

// `users` have arrived at this snowman; `data.state` is what the server says of it.
export function animateSnowman(group, users, time, motion, still = false) {
  const data = group.userData.snowman;
  // The house put together in the middle of a frame leaves what is running as it stands.
  if (!motion && !still && data.clock.time !== undefined) return;
  const state = data.state ?? WHOLE;
  let phase = null;
  const roles = {};
  for (const info of users) {
    const name = STEP.exec(info.sharedStep ?? "")?.[1];
    if (!name) continue;
    roles[/_b$/.test(info.sharedStep) ? "b" : "a"] = info;
    if (!phase || PHASES.indexOf(name) > PHASES.indexOf(phase)) phase = name;
  }
  const built = state.built;
  const kind = state.solo ? "solo" : "pair";
  // A still picture (reduced motion) has everything of its moment and leaves the clocks alone.
  const clock = motion ? data.clock : { kind, shares: {} };
  if (motion) {
    // The builders drawn again are not at it for a frame; what they were at has not ended by that.
    if (phase) Object.assign(clock, { phase, roles, seen: time });
    else if (time - clock.seen <= 0.5) phase = Object.assign(roles, clock.roles) && clock.phase;
    // Another snowman, or one not looked at for a while, starts over.
    if (clock.kind !== kind || !(time - clock.time <= 1)) Object.assign(clock, { kind, shares: {}, step: null });
  }
  // Each tick has its own clock: two of the same kind of work follow one another.
  const seconds = stepSeconds(clock, phase && `${phase}:${built}`, time, motion);
  const s = seconds ?? 60;
  const dt = motion && clock.time !== undefined ? Math.max(0, Math.min(0.1, time - clock.time)) : null;
  clock.time = time;
  const [R, r] = RADII[kind];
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

  const swell = ease(clock, "base", Math.min(LOWER_DONE, built), dt);
  const lower = R * grown(swell);
  // The second ball is heaped up on top of the first: a flat patch of snow that rounds.
  const heaping = phase === "head" ? ramp(s, 0, HEAD_SECONDS) : 0;
  const made = ease(clock, "head", state.solo ? Math.min(2, Math.max(0, built - UPPER_DONE) + heaping) / 2
    : built >= UPPER_DONE ? 1 : built >= LOWER_DONE ? heaping : 0, dt);
  const wide = 0.75 + 0.25 * made, tall = 0.15 + 0.85 * made;
  const upper = r * wide;
  set.base.scale.setScalar(lower / R);
  set.head.scale.set(wide, tall, wide);
  set.head.visible = made > 0.001;

  // Until it is lifted and pressed into place it only rests on the top of the lower one.
  const home = seated(lower, r), rest = home + LOOSE, bed = FLOOR + lower * 1.86;
  let headY = state.solo || built >= LIFTED ? home : rest;
  if (phase === "lift" && !state.solo) headY = rest + RAISE * ramp(s, ...UP) - (LOOSE + RAISE) * ramp(s, ...DOWN);
  // Broken off while held up, it is set down and not dropped there.
  const down = dt === null || clock.shares.height === undefined ? headY
    : clock.shares.height + Math.max(-SETTLE * dt, Math.min(SETTLE * dt, headY - clock.shares.height));
  headY = clock.shares.height = down;
  // It comes up out of the lower ball as it rounds.
  headY = bed + (headY - bed) * made;
  const rocking = phase === "base" && motion ? Math.sin(time * ROCK_PACE) * ROCK : 0;
  set.base.position.set(rocking, FLOOR + lower, 0);
  set.base.rotation.set(0, 0, -rocking / lower);
  set.head.position.set(0, headY, 0);
  data.figure.updateWorldMatrix(true, true);

  const parts = { face: set.face, nose: set.noses[state.nose], buttons: set.buttons, arms: set.arms,
    hat: set.hats[state.hat], scarf: set.scarves[state.scarf] };
  for (const one of [set.noses, set.hats, set.scarves].flatMap(Object.values)) one.visible = false;
  let placing = null;
  for (const [name, [tick, at, role]] of Object.entries(PLACING[kind])) {
    const toss = tick === "admire";
    const now = toss ? phase === "admire" : phase === "trim" && built === tick;
    const there = toss ? built >= DRESSED && state.done && !now : built > tick;
    const flight = now ? ramp(s, at - CARRY_SECONDS, at) : 1;
    const share = ease(clock, name, there || (now && s >= at - CARRY_SECONDS) ? 1 : 0, dt);
    place(parts[name], share, flight, roles[role], { role, high: toss });
    if (now && !toss && s >= at - CARRY_SECONDS - PICK_SECONDS && s < at + BACK_SECONDS) placing = { role, at, part: parts[name] };
  }

  if (!["base", "head", "lift", "trim"].includes(phase)) return;
  const { contacts } = group.userData;
  const low = phase === "base";
  for (const role of ["a", "b"]) {
    // Hands close on the patch about where the finished ball will be.
    hold(contacts, role, (low ? set.base : set.head).position, low ? lower : upper);
  }
  if (placing) reachFor(group, contacts[`${placing.role}${FRONT_HAND[placing.role]}`], placing, s);
  if (size !== 1) for (const point of Object.values(contacts)) for (let i = 0; i < 3; i++) point[i] *= size;
}

// One hand leaves the snow, picks the part up from beside the knees and brings it to where it goes.
function reachFor(group, point, { role, at, part }, s) {
  const way = role === "a" ? -1 : 1;
  const pick = [way * (SEAT - 0.08), 0.18, 0.12];
  part.parent.localToWorld(lift.copy(part.userData.middle));
  const spot = group.worldToLocal(lift).toArray();
  const start = at - CARRY_SECONDS - PICK_SECONDS;
  const down = ramp(s, start, at - CARRY_SECONDS), over = ramp(s, at - CARRY_SECONDS, at), back = ramp(s, at, at + BACK_SECONDS);
  for (let i = 0; i < 3; i++) {
    const held = point[i];
    const carried = held + (pick[i] - held) * down * (1 - over) + (spot[i] - held) * over;
    point[i] = carried + (held - carried) * back;
  }
}
