import { destinations, onFurniture } from "../resident-traffic.js";
import { residentRadius, residentRoute } from "../resident-routing.js";
import { vacuumPhase } from "../appliance-state.js";
import { ROBOT_RADIUS, roomAt } from "./robot-vacuum-path.js";
import { robotBodyPose, sideSpots } from "./robot-vacuum.js";

// How pets react to where a cleaning robot vacuum's body really is. The backend decides that a pet
// follows ("chase_vacuum") or keeps away ("flee_vacuum") but only knows the dock; the path is drawn
// by the scene, so the scene also picks the floor spot, and picks again as the body drives on.
// Nothing is saved: every client works it out from the same path.
const CHECK_MS = 500;
const BLOCKED_MS = 2000;
// A followed body may get this near to or far from the dog's spot before the dog moves again.
const FOLLOW_NEAR = 0.42;
const FOLLOW_FAR = 0.9;
// A cat or fox moves on when the body comes this near, if another corner is clearly farther.
const FLEE_NEAR = 1.2;
const FLEE_GAIN = 0.4;
// Percent of the room, the same corners as VACUUM_CORNERS in room_snapshot.py.
const CORNERS = [[15, 15], [85, 15], [15, 85], [85, 85]];

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const bodyDistance = (radius) => 0.2 + radius + 0.06;

// The cleaning robot of a room, the first by ID like the backend, or null.
export function cleaningRobot(renderer, world, roomId) {
  let found = null;
  for (const item of world?.furniture ?? []) {
    if (item.kind !== "robot_vacuum" || item.room_id !== roomId || (found && found.id < item.id)) continue;
    const binding = world.bindings?.[`furniture:${item.id}`];
    if (binding && vacuumPhase(binding.domain, binding.state) === "cleaning") found = item;
  }
  return found && (renderer.furnitureGroups?.get(found.id)?.group.userData.robotVacuum ?? null);
}

// A pet already in the room stays in it, which also keeps the routing graph small. One that is
// still in the doorway needs the door to get off it.
function roomRoute(world, space, from, goal, options) {
  const local = from?.roomId === space.id
    && residentRoute({ ...world, spaces: [space], doors: [], openings: [] }, from, goal, options);
  return local || residentRoute(world, from, goal, options);
}

// A route to a free spot right beside the body, or null. A moving body's front comes last, so the
// dog runs along with the robot instead of standing in its way.
export function routeBeside(world, space, from, body, options, behind = false) {
  const spots = sideSpots(body, from, bodyDistance(options.radius));
  if (behind) {
    const ahead = (spot) => ((spot.x - body.x) * Math.sin(body.yaw) + (spot.y - body.y) * Math.cos(body.yaw) > 0.1 ? 1 : 0);
    spots.sort((a, b) => ahead(a) - ahead(b));
  }
  for (const spot of spots) {
    const route = roomRoute(world, space, from, { x: spot.x, y: spot.y, roomId: space.id }, options);
    // The router ends at the nearest free floor when the spot itself is taken: not beside the body.
    if (route && gap(route.at(-1), spot) < 0.02) return route;
  }
  return null;
}

// A route to the reachable corner farthest from the body, going round the body when it can.
export function routeAway(world, space, from, body, options) {
  const around = [{ x: body.x, y: body.y, radius: ROBOT_RADIUS }];
  for (const blockers of [around, []]) {
    let best = null;
    let bestGap = -1;
    for (const [x, y] of CORNERS) {
      const goal = { x: space.x + (space.width * x) / 100, y: space.y + (space.height * y) / 100, roomId: space.id };
      const route = roomRoute(world, space, from, goal, { ...options, blockers: [...(options.blockers ?? []), ...blockers] });
      const distance = route ? gap(route.at(-1), body) : -1;
      if (distance > bestGap + 1e-6) { best = route; bestGap = distance; }
    }
    if (best) return best;
  }
  return null;
}

// The others in the room where they stand now, to route round instead of into.
function peersIn(renderer, info, roomId) {
  const { cx, cz } = renderer.worldOrigin;
  const peers = [];
  for (const peer of renderer.residentGroups.values()) {
    if (peer === info || peer.currentRoomId !== roomId) continue;
    peers.push({ x: peer.group.position.x + cx, y: peer.group.position.z + cz, radius: residentRadius(peer.residentKind) });
  }
  return peers;
}

const BODY = { x: 0, y: 0, yaw: 0 };

// Called from the render loop for each resident before it walks. ``info.vacuumPet`` is "chase",
// "flee" or null; the check itself runs twice a second, and at every still frame.
export function updateVacuumPet(renderer, id, info, now, motion, wallMs = Date.now()) {
  if (!info.vacuumPet || !info.routeOptions) return;
  if (motion && now < info.vacuumCheckAt) return;
  info.vacuumCheckAt = now + CHECK_MS;
  // Stepping aside for someone at a doorway comes first.
  if (info.walk?.pauseAt != null) return;
  const world = renderer.routingWorld;
  const space = renderer.spacesById?.get(info.vacuumRoomId);
  const ctl = space && cleaningRobot(renderer, world, space.id);
  if (!ctl || !robotBodyPose(ctl, wallMs, BODY, motion)) return;
  // The robot also cleans other rooms; the pet stays in this one until it comes back.
  if (roomAt(world, BODY)?.id !== space.id) return;
  const { cx, cz } = renderer.worldOrigin;
  const here = { x: info.group.position.x + cx, y: info.group.position.z + cz, roomId: info.currentRoomId, furnitureId: onFurniture(info) };
  const goal = info.walk?.goal ?? here;
  const chase = info.vacuumPet === "chase";
  const distance = gap(goal, BODY);
  // Walking but not getting anywhere for two checks in a row: someone stands in the way
  // (yieldToResident holds it). A new route alone does not count as getting on.
  const was = info.vacuumAt;
  info.vacuumStalls = info.walk && was && gap(here, was) < 0.02 ? (info.vacuumStalls ?? 0) + 1 : 0;
  info.vacuumAt = info.walk ? here : null;
  // On the way to the robot's room the walk itself waits and then gets past (yieldToResident).
  const coming = here.roomId !== space.id;
  const stalled = !coming && info.vacuumStalls >= 2;
  const settled = stalled ? false : chase ? distance >= FOLLOW_NEAR && distance <= FOLLOW_FAR
    : distance >= FLEE_NEAR && (!info.walk || gap(here, BODY) >= FLEE_NEAR);
  if (!settled) {
    const options = {
      radius: info.routeOptions.radius, lamp: info.routeOptions.lamp,
      reserved: destinations(renderer, new Set(), id),
    };
    const pick = (more) => (chase ? routeBeside(world, space, here, BODY, { ...options, ...more }, true)
      : routeAway(world, space, here, BODY, { ...options, ...more }));
    const route = pick({ blockers: peersIn(renderer, info, here.roomId) }) ?? (stalled ? null : pick());
    const end = route?.at(-1);
    if (stalled && !end) {
      // No way round: stay here for now rather than walk on the spot.
      info.walk = { points: [here], index: 0, goal: here, leaving: here.furnitureId };
      info.vacuumAt = null;
      info.vacuumCheckAt = now + BLOCKED_MS;
    } else if (!end || (!chase && !stalled && gap(end, BODY) < distance + FLEE_GAIN)) info.vacuumCheckAt = now + (chase && !info.walk ? BLOCKED_MS : CHECK_MS);
    else if (gap(end, here) > 0.02) {
      info.walk = { points: route, index: 0, goal: end, leaving: here.furnitureId, speed: info.walk?.speed,
        ...(coming && { blocked: info.walk?.blocked, passing: info.walk?.passing }) };
      info.arrivalTurning = false;
    }
  }
  // Keep an eye on the robot, also after arriving.
  const at = info.walk?.goal ?? here;
  info.finalRotation = Math.atan2(BODY.x - at.x, BODY.y - at.y);
  if (!info.walk) {
    const turn = info.finalRotation - info.group.rotation.y;
    if (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) > 0.15) info.arrivalTurning = true;
  }
}
