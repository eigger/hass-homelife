// Games for clay people at a table or in front of the TV (ACT-67..69): thinking over the board, the
// controller, and putting the game or the tea things away. The seat and the legs stay put.
// Positions are in resident units (+z in front, y up from the feet).
import * as THREE from "../vendor/three.module.min.js";
import { PACK, packBoard, packEnd, packLead, packTime } from "./board-game.js";
import { attachProp } from "./character-rig.js";
import { inRoot, lookAt, on, squint } from "./chore-hands.js";
import { bow, onHead, reach } from "./social-motion.js";
import { pulse, ramp } from "./work-motion.js";

const a = new THREE.Vector3(), b = new THREE.Vector3(), goal = new THREE.Vector3(), eyes = new THREE.Vector3();
const homes = [new THREE.Vector3(), new THREE.Vector3()];
const PLAY = new Set(["shared_think", "shared_console", "shared_clear"]);
const side = (hand) => (hand ? 1 : -1);
const own = (time, phase, cycle) => (((time + phase * 1.913) % cycle) + cycle) % cycle;

const boardOf = (furniture) => furniture?.userData.contacts?.board ?? null;
const seatAt = (rig, furniture) => (furniture.worldToLocal(rig.root.getWorldPosition(a)).x < 0 ? 1 : 0);

// Which of these motions a resident shows now. Without motion the table pose (pose-table.js) stays,
// except at a board, where the finished table is the still picture.
export function playPose(rig, activity, furniture, moving) {
  if (!PLAY.has(activity)) return null;
  if (activity === "shared_clear") return boardOf(furniture) ? "pack" : moving && rig.prop?.userData.tea ? "tea" : null;
  return moving && (activity !== "shared_console" || rig.prop?.userData.sticks) ? activity.slice(7) : null;
}

// Where the hands lie between two moves: the near edge of the table, or the lap.
function settle(rig, furniture) {
  for (let hand = 0; hand < 2; hand++) homes[hand].set(side(hand) * 0.05, 0.158, 0.074);
  for (const at of furniture?.userData.contacts?.edges ?? []) {
    inRoot(rig, furniture, at, a);
    if (Math.abs(a.x) < 0.02 && a.z > 0.05 && a.z < 0.11) for (let hand = 0; hand < 2; hand++) homes[hand].set(side(hand) * 0.045, a.y, a.z);
  }
}
// From rest to a point and back. The way there bows forward, so that the elbow never folds shut.
function bring(rig, hand, point, weight) {
  goal.copy(homes[hand]).lerp(point, weight);
  goal.z += bow(weight);
  reach(rig, hand, goal);
}

// ------------------------------------------------------------------ ACT-67
const THINK = 9;
function think(rig, t, furniture) {
  const pawn = boardOf(furniture)?.pawns[seatAt(rig, furniture)];
  const chin = 1 - pulse(t, 4.4, 5.2, 7.7, 8.6), out = pulse(t, 5, 5.8, 6.9, 7.8);
  const friend = pulse(t, 1.5, 2, 3, 3.5), doubt = pulse(t, 6, 6.3, 6.6, 7);
  if (pawn) inRoot(rig, pawn, [0, 0.092, 0], b);
  else b.set(0.05, 0.28, 0.13);
  rig.pelvis.position.z = 0.015 * out;
  rig.spine.rotation.set(0.12, -0.35 * out - 0.05 * friend, 0.03 * Math.sin(t * Math.PI * 4 / THINK));
  // The opponent sits straight across; between two looks the eyes wander over the board.
  eyes.set(0.05 * Math.sin(t * 2.1), 0.25, 0.2).lerp(b, 0.7 * out).lerp(goal.set(0, 0.34, 0.55), friend);
  lookAt(rig, eyes, 1);
  rig.head.rotation.y -= rig.spine.rotation.y;
  rig.head.rotation.z = -0.1 * chin * (1 - friend) + 0.05 * friend;
  // Changing the mind: a shake of the head while the hand hangs over the piece.
  rig.head.rotation.y += 0.14 * doubt * Math.sin((t - 6) * 13);
  b.x += 0.012 * doubt * Math.sin((t - 6) * 9);
  // The other hand never leaves the edge.
  reach(rig, 0, homes[0]);
  goal.copy(homes[1]).lerp(onHead(rig, 0.028, -0.092, 0.086), chin).lerp(b, out);
  goal.z += bow(chin) + bow(out);
  goal.y += 0.008 * chin * (1 - friend) * Math.max(0, Math.sin(t * 5));
  reach(rig, 1, goal);
}

// ------------------------------------------------------------------ ACT-68
const GAME = 10;
function game(rig, t) {
  const { prop } = rig, data = prop.userData;
  const w = Math.PI * 2 / GAME;
  const steer = 0.6 * Math.sin(3 * w * t) + 0.4 * Math.sin(5 * w * t + 1);
  // A close call: down over the controller, still steering, then a breath of relief.
  const close = pulse(t, 4.6, 5.3, 7.3, 7.9), relief = pulse(t, 7.7, 8.3, 8.9, 9.7);
  const wide = 1 + 0.35 * close;
  rig.spine.rotation.set(0.08 + 0.26 * close - 0.12 * relief, 0.1 * steer * wide, -0.15 * steer * wide);
  // The head stays with the screen while the body swings.
  rig.head.rotation.x = -0.04 - 0.2 * close + 0.02 * relief;
  rig.head.rotation.y -= 0.06 * steer;
  rig.head.rotation.z = -0.1 * steer * wide;
  squint(rig, 0.3 * close);
  if (prop.parent !== rig.root) attachProp(rig, prop);
  prop.visible = true;
  prop.position.set(0.02 * steer, 0.204, 0.084 + 0.012 * close);
  prop.rotation.set(-0.25 + 0.2 * close, 0, -0.3 * steer * wide);
  // Each thumb works its own stick and button: quicker when it matters.
  for (let hand = 0; hand < 2; hand++) {
    const press = Math.max(0, Math.sin(w * t * (hand ? 23 : 17) + hand * 2)) * (1 - 0.7 * relief);
    const push = Math.sin(w * t * (hand ? 9 : 7) + hand);
    data.sticks[hand].rotation.set(0.35 * push, 0, -0.5 * steer);
    data.thumbs[hand].rotation.set(0.3 * press, 0, -0.3 * steer - side(hand) * 0.2 * push);
    data.thumbs[hand].position.y = 0.028 - 0.006 * press;
    on(prop, [side(hand) * 0.066, -0.008 - 0.004 * press, -0.012 + 0.003 * push], b);
    reach(rig, hand, b);
  }
}

// ------------------------------------------------------------------ ACT-69
function pack(rig, furniture, moving, time, phase) {
  const board = boardOf(furniture), seat = seatAt(rig, furniture);
  const t = packTime(board, moving), pair = board.seats === 3, first = seat === packLead(board);
  if (moving) board.posed |= 1 << seat;
  packBoard(board, t);
  const [start, stop] = PACK.pawn[first ? 0 : 1];
  const near = (point, x) => inRoot(rig, board.box, x, point);
  // Hand 1 packs the pawn and shuts the lid, hand 0 keeps the box.
  const pick = pulse(t, start - 0.8, start - 0.15, stop, stop + 0.55);
  const closer = pair ? !first : first, [shutFrom, shutTo] = pair ? PACK.shut : PACK.alone.shut;
  const shut = closer ? pulse(t, shutFrom, shutTo - 0.15, shutTo, shutTo + 0.5) : 0;
  const [slide, slid] = PACK.slide, [fold, folded] = PACK.fold, [put, down] = PACK.put;
  let hold = 0, push = 0, lift = 0, pat = 0;
  if (first) {
    hold = pulse(t, 0.05, 0.45, pair ? slide - 0.35 : shutTo, pair ? slide - 0.02 : shutTo + 0.5);
    push = pair ? pulse(t, slide - 0.35, slide - 0.02, slide + 0.3, slide + 0.8) : 0;
    lift = pair ? pulse(t, fold - 0.7, fold - 0.05, fold + 0.45, fold + 0.95) : 0;
  } else if (pair) {
    hold = pulse(t, slid - 0.45, slid, down, down + 0.6);
    pat = pulse(t, folded - 0.55, folded - 0.05, folded + 0.15, put + 0.3);
  }
  const finished = ramp(t, packEnd(board) - 1, packEnd(board));
  const clock = own(time, phase, 8), nod = moving ? finished * pulse(clock, 1, 1.6, 2.6, 3.4) : 0;
  const busy = Math.max(pick, shut, hold, push, lift, pat);
  const idle = moving ? (1 - busy) * (1 - finished) : 0;
  // Upright, because the head would come down on the box. The working shoulder comes forward, and
  // the head keeps clear of the box while it is beside it.
  const passing = first ? 1 - ramp(t, 0.9, 1.5) : pair ? pulse(t, 7.7, 8.2, 11.2, 11.8) : 0;
  const falling = pair && !first ? pulse(t, fold, fold + 0.5, folded, put + 0.4) : 0;
  rig.pelvis.position.z = 0.01 * Math.max(pick, push, lift);
  rig.spine.rotation.set(-0.03 + 0.1 * push - 0.07 * falling, -0.4 * pick - 0.3 * shut + 0.25 * push,
    (moving ? 0.025 * Math.sin(clock * Math.PI / 2) * (idle + finished) : 0) - 0.18 * passing);
  // What the hands are at, else the friend's hands, and each other at the end.
  if (pick > 0 && t < stop) inRoot(rig, board.pawns[seat], board.pawnGrip, eyes);
  else inRoot(rig, board.box, [0, 0.03, 0], eyes);
  eyes.lerp(b.set(first ? 0 : -0.07, 0.28, 0.2), first ? lift : falling);
  eyes.lerp(b.set(0, 0.34, 0.55), pair ? 0.8 * finished : 0);
  eyes.lerp(b.set(0, 0.25, 0.2), 0.7 * (1 - ramp(t, 0.2, 0.8)));
  lookAt(rig, eyes, 0.9);
  rig.head.rotation.y -= rig.spine.rotation.y;
  rig.head.rotation.x += 0.16 * nod * Math.sin((clock - 1) * 7) ** 2 + 0.03 * idle * Math.sin(clock * Math.PI);
  rig.head.rotation.z = 0.12 * nod;
  if (nod > 0.5) for (const eye of rig.eyes) if (eye.happy) { eye.happy.visible = true; eye.mesh.visible = false; }

  // The left hand on the box, or both under the edge of the board.
  goal.copy(homes[0]);
  if (hold) goal.lerp(near(b, board.boxSide), hold);
  if (push) goal.lerp(near(b, board.boxNear), push);
  if (lift) goal.lerp(edge(rig, board, seat, 0, b), lift);
  goal.z += bow(Math.max(hold, push, lift));
  reach(rig, 0, goal);
  goal.copy(homes[1]);
  if (pick) goal.lerp(inRoot(rig, board.pawns[seat], board.pawnGrip, b), pick);
  if (shut) goal.lerp(inRoot(rig, board.lid, board.lidGrip, b), shut);
  if (lift) goal.lerp(edge(rig, board, seat, 1, b), lift);
  // The falling half lands under this hand.
  if (pat) goal.lerp(b.set(0.05, homes[1].y + 0.022, homes[1].z + 0.02), pat);
  goal.z += bow(Math.max(pick, shut, lift, pat));
  reach(rig, 1, goal);
}
// The two points of a half's outer edge, by the side of the sitter they are on.
const other = new THREE.Vector3();
function edge(rig, board, seat, hand, out) {
  const [one, two] = board.edges[seat];
  inRoot(rig, board.halves[seat], one, out);
  inRoot(rig, board.halves[seat], two, other);
  return (out.x > other.x) === Boolean(hand) ? out : out.copy(other);
}

// At the tea table the cup goes onto its saucer and a cloth goes over the table.
const TIDY = 6;
function tidyTea(rig, t, furniture) {
  const { prop } = rig, { saucer, cup, cloth } = prop.userData.tea;
  const top = furniture?.userData.contacts?.edges ? homes[0].y - 0.0116 : 0.2;
  if (prop.parent !== rig.root) attachProp(rig, prop);
  prop.visible = true;
  prop.position.set(0, 0, 0);
  prop.rotation.set(0, 0, 0);
  const wipe = pulse(t, 0.2, 0.9, 3.7, 4.2), check = pulse(t, 3.9, 4.5, 5.3, 5.9);
  const angle = t * Math.PI * 2;
  rig.spine.rotation.set(0.01 + 0.03 * wipe, 0, -0.04 * wipe * Math.sin(angle));
  saucer.position.set(-0.066, top + 0.006, 0.133);
  cup.position.set(-0.066, top + 0.051, 0.133);
  cloth.visible = true;
  cloth.position.set(0.068 + 0.018 * wipe * Math.cos(angle), top + 0.008 + 0.045 * check, 0.098 + 0.014 * wipe * Math.sin(angle) - 0.012 * check);
  cloth.rotation.x = -0.8 * check;
  reach(rig, 0, b.set(-0.079, top + 0.042, 0.094));
  reach(rig, 1, on(cloth, [0, 0.008, -0.006], b));
  lookAt(rig, eyes.copy(cloth.position), 0.9);
  rig.head.rotation.z = -0.14 * check;
  rig.head.rotation.x += 0.08 * check * Math.sin((t - 3.9) * 9);
}

// Put the tea things back as one piece for the poses that carry them together.
export function resetPlay(rig) {
  const tea = rig.prop?.userData.tea;
  if (!tea) return;
  tea.saucer.position.set(0, -0.042, 0);
  tea.cup.position.set(0, 0, 0);
  tea.cloth.visible = false;
}

export function posePlay(rig, kind, { furniture = null, moving = false, time = 0, phase = 0 } = {}) {
  rig.root.updateWorldMatrix(true, false);
  settle(rig, furniture);
  if (kind === "think") think(rig, own(time, phase, THINK), furniture);
  else if (kind === "console") game(rig, own(time, phase, GAME));
  else if (kind === "tea") tidyTea(rig, own(time, phase, TIDY), furniture);
  else pack(rig, furniture, moving, time, phase);
}
