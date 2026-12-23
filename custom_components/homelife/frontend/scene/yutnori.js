// Yutnori (O-12): a mat with two cushions, the board between them and a blanket the four sticks are
// thrown on. The model, what the two hold and what moves on the mat. The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { pouch } from "./holiday.js";
import { stepSeconds } from "./step-clock.js";
import { POSES, beatAt } from "./pose-table.js";

export const YUT_MAT = "yut_mat";

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 24) => new THREE.CylinderGeometry(top, bottom, height, sides);
const WOOD = "#e9c98f", BARK = "#8a5a34", INK = "#3a2a22";
const TEAMS = ["#c9485c", "#4f73a8"];
const UNIT = 1.55; // a resident's scale
const LONG = 0.14, ROUND = 0.0145;

// Many small parts of one color in a single mesh.
export function merged(parts) {
  const position = [], normal = [], index = [];
  for (const part of parts) {
    const base = position.length / 3;
    position.push(...part.attributes.position.array);
    normal.push(...part.attributes.normal.array);
    for (const i of part.index.array) index.push(base + i);
    part.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

// Half a rod along z on its flat side: bark with three crosses above, bare wood below.
function stick(add, to) {
  const group = new THREE.Group();
  add(new THREE.CylinderGeometry(ROUND, ROUND, LONG, 14, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2), BARK, 0, 0, 0, group);
  add(box(ROUND * 1.94, 0.002, LONG * 0.995), WOOD, 0, 0.0004, 0, group);
  const crosses = [];
  for (const z of [-0.042, 0, 0.042]) for (const turn of [-1, 1]) crosses.push(box(0.003, 0.002, 0.02).rotateY(turn * 0.7).translate(0, ROUND, z));
  add(merged(crosses), INK, 0, 0, 0, group);
  to.add(group);
  return group;
}

// The 29 places: twenty around, two diagonals of five that share the middle.
function places() {
  const list = [], edge = 0.1;
  for (let i = 0; i < 5; i++) {
    const along = -edge + i * edge * 0.4;
    list.push([along, -edge], [edge, along], [-along, edge], [-edge, -along]);
  }
  for (const u of [-0.62, -0.3, 0.3, 0.62]) list.push([u * edge, u * edge], [u * edge, -u * edge]);
  list.push([0, 0]);
  return list;
}

const FLOOR = 0.018, BLANKET = FLOOR + 0.008, BOARD = FLOOR + 0.014, LANDING = 0.295;
// Every piece has a place beside the board and one on its near edge.
const ROW = [-0.06, -0.02, 0.02, 0.06];
const HOME = 0.158, NEAR = 0.1;

export function buildYutMat(ctx, group, w, d) {
  const add = (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, ctx._stdMat(color, 0.8));
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
  const data = group.userData.yut = {};
  ctx._addRoundedBox(group, w, 0.014, d, 0, 0.007, 0, ctx._stdMat("#7f9a6a", 0.95), 0.005);
  ctx._addRoundedBox(group, w - 0.07, 0.005, d - 0.07, 0, 0.0155, 0, ctx._stdMat("#ead9a4", 0.95), 0.002);
  const pillow = 0.02;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, 0.25, pillow, 0.28, side * 0.36, FLOOR + pillow / 2, 0, ctx._stdMat(side > 0 ? TEAMS[0] : TEAMS[1], 0.9), 0.009);
    ctx._addRoundedBox(group, 0.17, 0.004, 0.19, side * 0.36, FLOOR + pillow, 0, ctx._stdMat("#f2d68b", 0.9), 0.0015);
  }
  // The blanket that keeps the sticks from bouncing away.
  ctx._addRoundedBox(group, 0.46, 0.008, 0.24, 0, FLOOR + 0.004, LANDING, ctx._stdMat("#d8576b", 0.95), 0.003);
  ctx._addRoundedBox(group, 0.4, 0.002, 0.18, 0, BLANKET, LANDING, ctx._stdMat("#f3c5c0", 0.95), 0.001);

  ctx._addRoundedBox(group, 0.25, 0.014, 0.25, 0, FLOOR + 0.007, 0, ctx._stdMat(WOOD, 0.7), 0.004);
  const spots = places(), corner = ([x, z]) => Math.abs(x) === Math.abs(z) && (x === 0 || Math.abs(x) > 0.09);
  add(merged(spots.map(([x, z]) => rod(corner([x, z]) ? 0.0125 : 0.0075, corner([x, z]) ? 0.0125 : 0.0075, 0.0016, 14).translate(x, 0, z))), INK, 0, BOARD, 0);
  add(merged([...[-0.1, 0.1].flatMap((at) => [box(0.2, 0.001, 0.002).translate(0, 0, at), box(0.002, 0.001, 0.2).translate(at, 0, 0)]),
    ...[-1, 1].map((turn) => box(0.283, 0.001, 0.002).rotateY(turn * Math.PI / 4))]), BARK, 0, BOARD, 0);

  // Four pieces for each, in the color of the cushion.
  data.pieces = [1, -1].map((side, team) => ROW.map((z) => {
    const piece = new THREE.Group();
    add(rod(0.011, 0.0135, 0.014, 18), TEAMS[team], 0, 0.007, 0, piece);
    add(rod(0.007, 0.007, 0.002, 14), "#fff6e2", 0, 0.0145, 0, piece);
    piece.userData.home = [side * HOME, FLOOR, z];
    piece.userData.near = [side * NEAR, BOARD, z];
    group.add(piece);
    return piece;
  }));
  // The pouch for the pieces, at the back until somebody packs up.
  data.pouch = pouch(add, group);
  data.pouch.position.set(0, FLOOR + 0.041, -0.29);
  data.pouch.scale.setScalar(UNIT);
  data.sticks = Array.from({ length: 4 }, () => {
    const one = stick(add, group);
    one.userData.from = new THREE.Vector3();
    return one;
  });
  rest(data);
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.34, y: FLOOR + pillow + 0.045, z: 0, yaw: -side * Math.PI / 2 }));
  return { liveTarget: null, height: 0.06, residentAnchor: residentSeats[0], residentSeats };
}

// How many of the four land with the flat side up: do, gae, geol, yut and mo.
const THROWS = [2, 3, 1, 4, 2, 0, 3];
const FLIPS = [[0, 0, 0, 0], [0, 1, 0, 0], [1, 0, 0, 1], [1, 1, 0, 1], [1, 1, 1, 1]];
const smooth = (u) => u * u * (3 - 2 * u);

// Where stick `i` lies after a throw; before the first one they are side by side.
function lay(one, i, thrown) {
  const flat = thrown ? FLIPS[THROWS[(thrown - 1) % THROWS.length]][i] : 0;
  const wobble = thrown ? Math.sin(thrown * 5.3 + i * 2.1) : 0;
  one.position.set((i - 1.5) * (thrown ? 0.062 : 0.036), BLANKET + 0.001 + flat * ROUND, LANDING + wobble * 0.018);
  one.rotation.set(0, wobble * 0.45, flat * Math.PI);
}

function stand(piece, on) {
  piece.position.fromArray(on ? piece.userData.near : piece.userData.home);
  piece.visible = true;
}

// The game as it waits for the next two.
function rest(data) {
  data.thrown = data.moved = 0;
  data.holding = data.tapping = false;
  data.air = null;
  data.pouch.visible = true;
  data.sticks.forEach((one, i) => { one.visible = true; lay(one, i, 0); });
  for (const team of data.pieces) for (const piece of team) stand(piece, false);
}

const PHASES = { yut_throw: "throw", yut_watch: "throw", yut_move: "move", yut_point: "move", yut_cheer: "result", yut_groan: "result", yut_gather: "tidy", yut_tidy: "tidy" };
const ORDER = ["throw", "move", "result", "tidy"];
const RELEASE = 0.4, PIECE_SECONDS = 4;

// `users` have arrived at this mat.
export function animateYut(data, users, time, motion) {
  // Somebody being looked after stays at an earlier step for a while: the later one counts.
  const phase = ORDER[Math.max(-1, ...users.map((info) => ORDER.indexOf(PHASES[info.sharedStep])))] ?? null;
  const seconds = stepSeconds(data, phase, time, motion);
  if (!phase) {
    if (data.playing) rest(data);
    data.playing = false;
    return;
  }
  data.playing = true;
  if (phase !== "throw") { data.holding = false; data.air = null; }
  // The next step came with the piece half way: it has arrived.
  if (phase !== "move" && data.tapping) { data.moved++; data.tapping = false; }
  const held = (step) => users.find((info) => info.sharedStep === step)?.group?.userData.rig?.prop;
  for (const { group, sharedStep } of users) {
    const bundle = group?.userData.rig?.prop?.userData.yut?.bundle;
    if (bundle) bundle.visible = sharedStep === "yut_gather";
  }
  data.pouch.visible = !held("yut_tidy");
  if (phase === "throw") {
    throwSticks(data, held("yut_throw"), time, motion);
    return;
  }
  data.sticks.forEach((one, i) => {
    one.visible = phase !== "tidy" || !held("yut_gather");
    // Whoever looks in later, or without motion, still finds a game under way.
    lay(one, i, data.thrown || 1);
  });
  if (phase === "move") movePiece(data, users.some((info) => info.sharedStep === "yut_move"), time, motion);
  // One after the other goes into the pouch. A still picture shows half of them gone.
  const packed = phase !== "tidy" || !held("yut_tidy") ? 0 : Math.floor((seconds ?? 4 * PIECE_SECONDS) / PIECE_SECONDS);
  const count = moves(data.moved || 2);
  data.pieces.forEach((team, t) => team.forEach((piece, i) => {
    if (phase !== "move" || t) stand(piece, !t && i < count.on && i >= count.off);
    piece.visible = i * 2 + t >= packed;
  }));
}

// The pieces go onto the board one by one, then off it again on the way home.
const moves = (moved) => ({ on: Math.min(4, moved % 8), off: Math.max(0, moved % 8 - 4) });

// The first of the two moves a piece while the hand taps it along.
function movePiece(data, moving, time, motion) {
  const { name, u } = beatAt(POSES.shared_yut_move.cycle, time, 0);
  const tapping = moving && motion && name === "tap";
  // Counted when the hand lets go, however long the frame in between was.
  if (motion && data.tapping && !tapping) data.moved++;
  if (motion) data.tapping = tapping;
  const count = moves(data.moved), next = data.moved % 4, leaving = data.moved % 8 >= 4;
  data.pieces[0].forEach((piece, i) => {
    stand(piece, i < count.on && i >= count.off);
    if (!tapping || i !== next) return;
    const { home, near } = piece.userData, [from, to] = leaving ? [near, home] : [home, near];
    // Two hops.
    const hop = Math.min(1, u * 1.15) * 2, part = hop >= 2 ? 1 : hop % 1;
    piece.position.set(...from.map((at, axis) => at + (to[axis] - at) * Math.min(1, hop / 2)));
    piece.position.y += 0.022 * Math.sin(Math.PI * part);
  });
}

// From the hands into the air, down onto the blanket and, for the next throw, back into the hands.
const hand = new THREE.Vector3(), land = new THREE.Vector3();
function throwSticks(data, prop, time, motion) {
  const bundle = prop?.userData.yut?.bundle;
  const { name, u } = beatAt(POSES.shared_yut_throw.cycle, time, 0);
  const holding = Boolean(bundle) && (!motion || name === "jiggle" || (name === "toss" && u < RELEASE));
  const flying = Boolean(bundle) && motion && name === "toss" && u >= RELEASE;
  if (bundle) bundle.visible = holding;
  // A flight begins at the hands of whoever throws, also when the step starts in the middle of one.
  // It is counted when they let go, even if a slow frame rate skips it.
  const letGo = flying && data.air !== prop;
  if (motion) {
    if (letGo || (data.holding && !holding && !flying)) data.thrown++;
    data.holding = holding;
    data.air = flying ? prop : null;
  }
  if (bundle) {
    data.sticks[0].parent.updateWorldMatrix(true, false);
    data.sticks[0].parent.worldToLocal(prop.getWorldPosition(hand));
  }
  data.sticks.forEach((one, i) => {
    one.visible = !holding;
    lay(one, i, data.thrown);
    if (flying) {
      if (letGo) one.userData.from.copy(hand);
      const fall = (u - RELEASE) / (1 - RELEASE), left = 1 - fall;
      land.copy(one.position);
      one.position.copy(one.userData.from).lerp(land, fall);
      one.position.y += 0.9 * fall * left;
      one.rotation.x += left * left * (i % 2 ? 5 : -5);
      one.rotation.z += left * (9 + i);
    } else if (bundle && motion && name === "reach") {
      one.position.lerp(hand, smooth(u));
      one.position.y += 0.05 * Math.sin(Math.PI * u);
      one.rotation.y *= 1 - u;
    }
  });
}

// What the resident holds. Returns false for a step done with empty hands.
export function addYutProp(part, prop, activity) {
  const add = (geometry, color, x = 0, y = 0, z = 0, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    target.add(mesh);
    return mesh;
  };
  const held = {};
  if (activity === "shared_yut_throw" || activity === "shared_yut_gather") {
    // The four sticks upright side by side, as large as those on the mat.
    const bundle = held.bundle = new THREE.Group();
    prop.add(bundle);
    for (let i = 0; i < 4; i++) {
      const one = stick(add, bundle);
      one.position.set((i % 2 ? 1 : -1) * 0.013, 0, i < 2 ? 0.001 : -0.001);
      one.rotation.set(Math.PI / 2, i < 2 ? 0 : Math.PI, 0);
    }
    bundle.scale.setScalar(1 / UNIT);
  } else if (activity === "shared_yut_tidy") {
    pouch(add, prop);
  } else return false;
  prop.userData.yut = held;
  return true;
}
