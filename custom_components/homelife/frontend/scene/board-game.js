// The board of the game table (ACT-69): two halves on a hinge, a pawn for each seat and the box they
// are packed into. While it is tidied up, everything here is a function of one clock, so both players'
// hands (play-motion.js) can follow the same grips. Seat 0 is on +x, seat 1 on -x.
import * as THREE from "../vendor/three.module.min.js";
import { ramp } from "./work-motion.js";

const THICK = 0.013;
const INSET = 0.045; // the middle of the box, in from the edge of the board: clear of a bowed head
const UNIT = 1.55; // a resident's scale: seat positions below are in resident units
const QUARTER = Math.PI / 2;
const sideOf = (seat) => (seat ? -1 : 1);

// Several boxes in one mesh: [w, h, d, x, y, z, color].
function boxes(list) {
  const position = [], normal = [], color = [], index = [];
  const tint = new THREE.Color();
  for (const [w, h, d, x, y, z, hex] of list) {
    const part = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const base = position.length / 3;
    position.push(...part.attributes.position.array);
    normal.push(...part.attributes.normal.array);
    tint.set(hex);
    for (let i = 0; i < part.attributes.position.count; i++) color.push(tint.r, tint.g, tint.b);
    for (const i of part.index.array) index.push(base + i);
    part.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function buildBoardGame(ctx, g, height, tile, seatX) {
  const add = (name) => {
    const group = new THREE.Group();
    group.name = name;
    group.userData.preserveOnGlbSwap = true;
    g.add(group);
    return group;
  };
  const colors = ["#437979", "#f6dbad"], top = height + THICK;
  // Each half turns on the hinge along x = 0, at the playing surface. The middle column is cut in two.
  const halves = [1, -1].map((side) => {
    const half = add(side > 0 ? "board-right" : "board-left");
    half.position.y = top;
    const list = [[tile * 2.5, THICK * 0.6, tile * 5, side * tile * 1.25, -THICK * 0.7, 0, "#7a4a2b"]];
    for (let column = 0; column <= 2; column++) for (let z = -2; z <= 2; z++) {
      const width = column ? tile : tile / 2, x = column ? column * tile : tile / 4;
      list.push([width * 0.98, THICK * 0.4, tile * 0.98, side * x, -THICK * 0.2, z * tile, colors[(column + z + 4) % 2]]);
    }
    half.add(boxes(list));
    return half;
  });
  const pawns = ["#ff815d", "#5274d7"].map((color, index) => {
    const pawn = add("pawn" + index);
    const mat = ctx._stdMat(color, 0.48);
    const put = (geometry, y) => {
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.position.y = y;
      mesh.castShadow = true;
      pawn.add(mesh);
    };
    put(new THREE.CylinderGeometry(0.012, 0.027, 0.046, 12), 0.023);
    put(new THREE.SphereGeometry(0.022, 12, 8), 0.055);
    const lane = sideOf(index) * tile;
    pawn.position.set(2 * lane, top, lane);
    return pawn;
  });
  // The box looks at whoever has it: -z is the near side, +x the right hand. The lid opens away.
  const box = add("board-box");
  box.visible = false;
  const wood = "#b9793f", felt = "#6b3f35";
  box.add(boxes([
    [0.13, 0.006, 0.096, 0, 0.003, 0, felt],
    [0.13, 0.062, 0.006, 0, 0.031, 0.045, wood], [0.13, 0.062, 0.006, 0, 0.031, -0.045, wood],
    [0.006, 0.062, 0.084, 0.062, 0.031, 0, wood], [0.006, 0.062, 0.084, -0.062, 0.031, 0, wood],
  ]));
  const lid = new THREE.Group();
  lid.position.set(0, 0.063, 0.047);
  lid.add(boxes([
    [0.134, 0.009, 0.098, 0, 0.0045, -0.048, "#d59a58"], [0.05, 0.004, 0.05, 0, 0.0105, -0.048, "#437979"],
    [0.026, 0.012, 0.008, 0, 0.003, -0.1, "#f6dbad"],
  ]));
  box.add(lid);
  g.userData.pawns = pawns;
  return {
    model: g, halves, pawns, box, lid, tile, top, seatX,
    pawnGrip: [0, 0.042, -0.018], boxSide: [-0.066, 0.03, -0.042], boxNear: [0, 0.034, -0.05], lidGrip: [0.045, 0.01, -0.09],
    edges: [1, -1].map((side) => [-1, 1].map((hand) => [side * tile * 2.5, -THICK / 2, side * hand * 0.075])),
    from: [0, 0], elapsed: 0, last: null, posed: 0, seats: 0, packing: false,
  };
}

// ------------------------------------------------------------------ the clock
// Seconds. The first player brings the box, packs a pawn and pushes the box over; the second one packs
// the other pawn, shuts the lid and takes the box off the board; the first one folds the board.
export const PACK = {
  back: [0.1, 1.1], bring: [0.4, 1.6], pawn: [[2, 3], [5.2, 6.2]], slide: [3.6, 4.6], shut: [6.8, 7.4], lift: [7.6, 8.5], fold: [9, 10.4], put: [10.8, 11.9], end: 13,
  // Alone, the pawn goes in and the lid is shut. The other pawn and the board are out of reach.
  alone: { shut: [3.8, 4.4], end: 5.4 },
};
export const packEnd = (board) => (board.seats === 3 ? PACK.end : PACK.alone.end);
// The clock both hands and furniture use now. Reduced motion shows the finished table.
export const packTime = (board, moving) => (moving ? board.elapsed : PACK.end);
export const packLead = (board) => (board.seats === 2 ? 1 : 0);

const mix = (x, y, u) => x + (y - x) * u;
const spot = new THREE.Vector3(), next = new THREE.Vector3();
const lying = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), QUARTER);
const turned = new THREE.Quaternion(), upright = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
// A point beside a sitter, in the table's frame.
const beside = (board, seat, x, y, z, out) => out.set(sideOf(seat) * (board.seatX - z * UNIT), y, sideOf(seat) * x * UNIT);
const before = (board, seat, out) => out.set(sideOf(seat) * (board.tile * 2.5 - INSET), board.top, 0);
// The box between the free hand beside a player (0) and the table in front (1). Beside means just
// short of the board, so that the half that folds over lands clear of it.
function carry(board, seat, u, out) {
  const over = ramp(u, 0, 0.7), middle = ramp(u, 0.25, 1);
  const depth = (board.seatX - (board.tile * 2.5 - INSET)) / UNIT;
  return beside(board, seat, -0.1 * (1 - middle), board.top + 0.02 * (1 - ramp(u, 0.6, 1)) + 0.012 * Math.sin(Math.PI * u), mix(0.048, depth, over), out);
}

export function packBoard(board, t) {
  const { box, lid, halves, pawns, top } = board;
  const lead = packLead(board), other = 1 - lead, pair = board.seats === 3;
  // The game ends with the pieces in the middle: they go back to their owners first.
  if (!board.packing) board.from = pawns.map((pawn) => pawn.position.x);
  board.packing = true;
  const back = ramp(t, ...PACK.back);
  const bring = ramp(t, ...PACK.bring);
  carry(board, lead, bring, spot);
  box.visible = t > 0.1;
  box.scale.setScalar(Math.max(0.01, ramp(t, 0.1, 0.4)));
  let yaw = -sideOf(lead) * QUARTER, open = 1 - ramp(t, ...(pair ? PACK.shut : PACK.alone.shut));
  let fold = 0;
  if (pair) {
    const slide = ramp(t, ...PACK.slide);
    spot.lerp(before(board, other, next), slide);
    yaw += Math.PI * slide;
    // Out of the way beside the second player while the board comes down, then set on top of it.
    if (t > PACK.lift[0]) {
      const put = ramp(t, ...PACK.put);
      carry(board, other, 1 - ramp(t, ...PACK.lift) + put, spot).y += THICK * put;
    }
    fold = ramp(t, ...PACK.fold);
  }
  box.position.copy(spot);
  box.rotation.y = yaw;
  lid.rotation.x = 1.75 * open;
  box.updateMatrix();
  for (const [seat, half] of halves.entries()) half.rotation.z = seat === lead ? sideOf(seat) * Math.PI * fold : 0;
  for (const [seat, pawn] of pawns.entries()) {
    const order = seat === lead ? 0 : 1, lane = sideOf(seat) * board.tile;
    const packed = pair || !order ? ramp(t, ...PACK.pawn[order]) : 0;
    // Lying in the box with its foot to the player who packs it. The first one rolls over to the other
    // side as the box is turned round.
    next.set(order || !pair ? 0.03 : 0.03 - 0.06 * ramp(t, ...PACK.slide), 0.034, -0.036).applyMatrix4(box.matrix);
    pawn.position.set(mix(board.from[seat], 2 * lane, back), top, lane).lerp(next, packed);
    pawn.position.y += 0.042 * Math.sin(Math.PI * packed);
    turned.copy(box.quaternion).multiply(lying);
    // A pawn is round: turn it so that the grip faces its owner.
    pawn.quaternion.copy(upright.setFromAxisAngle(Y, -sideOf(seat) * QUARTER)).slerp(turned, ramp(packed, 0.35, 0.9));
  }
}

export function unpackBoard(board) {
  board.elapsed = 0;
  if (!board.packing) return;
  board.packing = false;
  board.box.visible = false;
  for (const half of board.halves) half.rotation.z = 0;
  for (const [seat, pawn] of board.pawns.entries()) {
    const lane = sideOf(seat) * board.tile;
    pawn.position.set(2 * lane, board.top, lane);
    pawn.quaternion.identity();
  }
}

// Once a frame, after the residents. The clock runs only while everyone who packs is at it: it waits
// for a partner on the way, and stops while one of them is being looked after.
export function tickBoard(board, seats, time, motion) {
  // When only one of two is left, the table stays as the two had it until both are gone.
  if (!seats || seats & ~board.seats) {
    if (seats !== board.seats) board.elapsed = 0;
    board.seats = seats;
  }
  if (!seats) unpackBoard(board);
  else if (motion && board.last !== null && board.posed === board.seats) board.elapsed += Math.max(0, time - board.last);
  board.last = motion ? time : null;
  board.posed = 0;
}
