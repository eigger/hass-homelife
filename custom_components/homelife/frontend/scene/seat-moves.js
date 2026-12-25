// Getting off a seat or a bed, and onto it (MOT-09): out over a side that is open, never through an
// arm, a back or a headboard, keeping the height of the seat until the body is past its edge.
// One move runs both ways: `t` counts up to get off and down to get on. Nothing is saved.
import { furnitureFootprint } from "./shared.js";
import { smoothProgress } from "./resident-animation.js";

const FLOOR = 0.02;
// Sitting up (or standing on the cushion) and turning to the way out.
const RISE = 0.3;
// Up first and round afterwards: turning while still half down would sweep the head over the back.
const UP = 0.65 * RISE;
// The mean speed across the seat and off it, and the least time that takes.
const SPEED = 0.8;
const LEAST = 0.5;
// The body's centre is this far past the edge before it starts to come down.
const PAST = 0.08;
// Beyond the body's radius, the floor point keeps this from the piece (routes keep 0.025).
const CLEAR = 0.04;
// Jumping on head first, a pet (or Mori about to lie down) turns on the floor, then at the seat.
const AIM = 0.2;
const SETTLE = 0.5;
// The fastest a body turns, also when it is sent back half way.
const TURN_RATE = 16;

// The open sides of each piece in its own frame (its front is +z); a later group is only for when
// nothing in an earlier one is free. `rails` and `rim` are how high one has to get to pass a side.
const SEAT_SIDES = [["front"], ["left", "right"]];
const ROUND = [["front", "back", "left", "right"]];
const arms = (height) => ({ left: height, right: height });
// A chair that belongs to a table or a desk (`stool` is half its width and depth) is left sideways,
// between the top and its own back. Only with both sides closed off does one climb over the back.
// `away` is the side its back is on; "out" is the side of the piece the seat is on.
const AT_TABLE = { sides: [["front", "back"], ["out"]], rails: arms(0.42), stool: [0.12, 0.13], away: "out" };
// Beside such a chair the way bends from the table (or, along a wall, in behind its corner).
const BENDS = [0.2, 0.1, 0, -0.1, -0.2, -0.3];
// Off a stool one is down on the floor this far past its edge, and walks the rest.
const LAND = 0.2;
const PIECES = {
  chair: { sides: SEAT_SIDES, rails: arms(0.41) },
  armchair: { sides: SEAT_SIDES, rails: arms(0.45) },
  sofa: { sides: SEAT_SIDES, rails: arms(0.43) },
  bed: { sides: [["left", "right"], ["front"]] },
  hammock: { sides: [["front"], ["back"]] },
  pyeongsang: { sides: [["out"], ["front", "back"]] },
  computer: { sides: [["left", "right"], ["front"]], rails: { front: 0.48 }, stool: [0.12, 0.11], away: "front" },
  dining_table: AT_TABLE,
  tea_table: AT_TABLE,
  board_game: AT_TABLE,
  puzzle_table: AT_TABLE,
  charging_station: { sides: [["front"], ["left", "right"]] },
  pet_bed: { sides: ROUND, rim: 0.1 },
  dog_cushion: { sides: ROUND },
  cat_tree: { sides: [["front"], ["left", "right"]] },
  bathtub: { sides: [["front"]], rim: 0.43 },
};
const DIRS = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0] };

export const hasOpenSides = (kind) => Object.hasOwn(PIECES, kind);
// Its chairs stand round it: from one to another the way is over the floor.
export const hasOwnChairs = (kind) => Boolean(PIECES[kind]?.stool);

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// The ways off `item` for a body at `seat` (plan coordinates): within a group the nearest to
// `toward` first.
export function seatExits(world, space, item, seat, radius, toward) {
  const piece = PIECES[item.kind];
  const size = world.furniture_sizes?.[item.kind];
  if (!piece || !size) return [];
  const [width, depth] = furnitureFootprint(size, space);
  const turn = -(world.rotations?.[item.id] ?? 0) * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const cx = space.x + space.width * item.x / 100, cy = space.y + space.height * item.y / 100;
  const lx = (seat.x - cx) * cos - (seat.y - cy) * sin, lz = (seat.x - cx) * sin + (seat.y - cy) * cos;
  const at = (x, z) => ({ x: cx + x * cos + z * sin, y: cy - x * sin + z * cos, roomId: space.id });
  const named = (side) => (side === "out" ? (lx < 0 ? "left" : "right") : side);
  const way = (side, bend) => {
    const [sx, sz] = DIRS[side], [ax, az] = bend ? DIRS[named(piece.away)] : [0, 0];
    const out = (past, dx = 0, dz = 0) => (sx ? at(sx * (width / 2 + past), lz + dz) : at(lx + dx, sz * (depth / 2 + past)));
    const { stool } = piece;
    const floor = out(radius + CLEAR, ax * bend, az * bend), beside = out(radius + CLEAR);
    return { yaw: turn + Math.atan2(sx, sz), floor,
      edge: stool ? at(lx + sx * (stool[0] + PAST), lz + sz * (stool[1] + PAST)) : out(PAST),
      land: stool ? LAND : null, bend: { x: floor.x - beside.x, y: floor.y - beside.y, late: bend < 0 ? 4 : 2 },
      lip: Math.max(piece.rim ?? 0, piece.rails?.[side] ?? 0) };
  };
  return piece.sides.flatMap((group) => {
    const sides = group.map(named);
    // Over the back there is nothing to bend round.
    const bends = piece.stool && !sides.includes(named(piece.away)) ? BENDS : [0];
    return bends.flatMap((bend) => sides.map((side) => way(side, bend))
      .sort((a, b) => gap(a.floor, toward) - gap(b.floor, toward)));
  });
}

// `surface` is the height the hips rest on, `drop` how far a sitting body's origin is below its hips
// (0 for a pet, which stands on the cushion).
export function seatMove(furnitureId, exit, seat, { surface, drop, sits, hop }) {
  const across = gap(seat, exit.floor);
  const edge = across ? Math.min(0.9, gap(seat, exit.edge) / across) : 0;
  return {
    furnitureId, seat: { x: seat.x, y: seat.y }, floor: exit.floor, yaw: exit.yaw, sits, hop,
    sitY: Math.max(surface, exit.lip) + FLOOR - drop,
    edge, land: exit.land && across ? Math.min(1, edge + exit.land / across) : 1, bend: exit.bend,
    hold: RISE, seconds: RISE + Math.max(LEAST, across / SPEED),
    // The pose on the seat, the way one faces on the floor and the way one faces now.
    rest: null, floorYaw: exit.yaw, forward: false, facing: null,
  };
}

// Onto the seat head first instead of backwards. Returns how long the whole climb then takes.
export function headFirst(move) {
  move.forward = true;
  move.seconds += SETTLE - move.hold;
  move.hold = SETTLE;
  return move.seconds + AIM;
}

const turned = (from, to, k) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * k;

// Place the body `t` seconds away from the seat. `rest` is the pose on it: height, turn and tilt.
// `on` is the way onto it, `dt` the time since the last placing.
export function placeOnMove(info, move, t, rest, origin, on = false, dt = 0) {
  const { group } = info;
  const ahead = on && move.forward;
  const rise = smoothProgress(t, UP);
  const round = smoothProgress(t - move.hold + (ahead ? move.hold - UP : UP), ahead ? move.hold - UP : UP);
  const along = smoothProgress(t - move.hold, move.seconds - move.hold);
  const down = Math.max(0, (Math.min(along, move.land) - move.edge) / (move.land - move.edge));
  // A bend comes in late, past the chair's back or the table's corner.
  const { bend } = move, bent = along ** bend.late - along;
  const x = move.seat.x + (move.floor.x - move.seat.x) * along + bend.x * bent - origin.cx;
  const z = move.seat.y + (move.floor.y - move.seat.y) * along + bend.y * bent - origin.cz;
  const moved = Math.hypot(x - group.position.x, z - group.position.z);
  // Falling: high over the edge, fastest at the floor.
  const y = down > 0
    ? move.sitY + (FLOOR - move.sitY) * down * down + move.hop * Math.sin(Math.PI * down)
    : rest.y + (move.sitY - rest.y) * rise;
  group.position.set(x, y, z);
  const out = ahead ? move.yaw + Math.PI : move.yaw;
  const aim = turned(turned(rest.yaw, out, round), move.floorYaw, ahead ? smoothProgress(t - move.seconds, AIM) : down);
  const from = move.facing ?? aim;
  const left = Math.atan2(Math.sin(aim - from), Math.cos(aim - from));
  move.facing = from + Math.max(-TURN_RATE * dt, Math.min(TURN_RATE * dt, left));
  group.rotation.set(rest.tilt * (1 - rise), move.facing, 0, "YXZ");
  const walking = down > 0 || ((!move.sits || ahead) && along > 0);
  if (walking) {
    info.gaitStrength = 0.7;
    info.gaitPhase = (info.gaitPhase ?? 0) + moved * 11;
  }
  // The legs stretch out once one faces the way out, not while turning beside an arm.
  info.seatPose = { walk: walking ? true : null, sitting: move.sits && !ahead && !walking && round > 0.6, sleeping: false };
}

// Whether the body has come round to the way it faces on the seat.
export const facesRest = (move, yaw) => Math.abs(Math.atan2(Math.sin(yaw - move.facing), Math.cos(yaw - move.facing))) < 0.02;

// A move under way, to carry it into another plan or a rebuilt model.
export function seatState(info) {
  if (info?.seatMove) return { ...info.seatMove, off: true };
  const mount = info?.arrivalPose?.mount;
  if (!mount) return null;
  mount.move.rest = { y: info.baseY, yaw: info.finalRotation, tilt: info.sleepTilt };
  return { move: mount.move, t: mount.t, off: false };
}

// How far a body is off its place: up at the fridge, at play, running after the ball.
export function shiftsOf(info) {
  const copy = (shift) => shift && { ...shift };
  return { work: copy(info.group.userData.rig?.workShift), play: copy(info.playShift), chase: copy(info.chaseShift), activity: info.activity };
}
