import { crossesResident, finishRoute, residentRadius, residentRoute } from "./resident-routing.js";

// The piece a body is at or on: also on the first steps off it and the last ones up to it, where
// it is inside the clearance that routes keep from furniture.
export function onFurniture(info) {
  const { walk } = info;
  if (!walk) return info.furnitureId;
  if (onFirstLeg(walk)) return walk.leaving;
  return onLastLeg(walk) ? info.furnitureId : undefined;
}
const onFirstLeg = (walk) => Boolean(walk.leaving) && walk.index === 0;
export const onLastLeg = (walk) => Boolean(walk.finish) && walk.index >= walk.points.length - 1;

// Where someone will be once a walk or a sitting down is over.
export const settlesAt = (info) => info.walk?.goal ?? info.arrivalPose?.at ?? null;

function position(scene, info) {
  return {
    furnitureId: onFurniture(info),
    roomId: info.currentRoomId,
    x: info.group.position.x + scene.worldOrigin.cx,
    y: info.group.position.z + scene.worldOrigin.cz,
  };
}

export function destinations(scene, pending, id, furnitureId) {
  const reserved = [];
  for (const [key, peer] of scene.residentGroups) {
    // Authored seats on the same piece (and paired toy poses) have their own spacing.
    if (key === id || pending.has(key) || (furnitureId && peer.furnitureId === furnitureId)) continue;
    const point = settlesAt(peer) ?? position(scene, peer);
    reserved.push({ ...point, id: key, fixed: Boolean(peer.furnitureId || scene.residentFocus?.id === key), radius: residentRadius(peer.residentKind) });
  }
  return reserved;
}

function detour(scene, info, start, blockers) {
  const { walk, routeOptions } = info;
  if (!routeOptions || !scene.routingWorld) return null;
  // Cleaning passes must stay on the floor of their own room even if the
  // resident originally walked up to a tool rack.
  const world = walk.cleaning ? {
    ...scene.routingWorld, spaces: [scene.spacesById.get(start.roomId)], doors: [],
  } : scene.routingWorld;
  const opts = walk.cleaning
    ? { radius: routeOptions.radius, lamp: routeOptions.lamp, blockers }
    : { ...routeOptions, blockers, departure: onFirstLeg(walk) ? walk.departure : undefined };
  // Climbing on, the walk is to the floor beside the piece, not onto it.
  const mount = walk.finish?.mount;
  if (mount) {
    const beside = residentRoute(world, start, mount.floor, { radius: opts.radius, lamp: opts.lamp, blockers });
    const last = beside?.at(-1);
    return last && Math.hypot(last.x - mount.floor.x, last.y - mount.floor.y) < 1e-6 ? beside : null;
  }
  const path = residentRoute(world, start, walk.goal, opts);
  if (!path?.length) return null;
  // A peer may be standing on our destination while leaving it. Never snap
  // from an alternative floor node onto that peer.
  const end = path.at(-1);
  if (!opts.goalFurnitureId && Math.hypot(end.x - walk.goal.x, end.y - walk.goal.y) > 1e-6) return null;
  return walk.finish ? finishRoute(world, path, walk.goal, walk.finish) : path;
}

// At a one-person doorway there is no through route around an oncoming
// walker. Back out to a clear side pocket, let the other pass, then resume.
function stepAside(scene, info, start, peer, blockers) {
  const { walk, routeOptions } = info;
  if (walk.cleaning || !peer.walk || peer.walk.pauseAt != null || !routeOptions || walk.pauseAt != null) return null;
  const other = position(scene, peer);
  const length = Math.hypot(other.x - start.x, other.y - start.y);
  if (!length) return null;
  const dx = (other.x - start.x) / length, dy = (other.y - start.y) / length;
  const { radius, lamp } = routeOptions;
  for (const side of [0.8, -0.8]) {
    const pocket = { x: start.x - dx * 0.65 + dy * side, y: start.y - dy * 0.65 - dx * side, roomId: start.roomId };
    // Only the destination is reserved: the walker may already be in the
    // doorway. Actual steps are still checked against every moving body.
    const out = residentRoute(scene.routingWorld, start, pocket, { radius, lamp, reserved: blockers, departure: onFirstLeg(walk) ? walk.departure : undefined });
    if (!out?.length) continue;
    const stop = out.at(-1);
    if (Math.abs((stop.x - start.x) * dy - (stop.y - start.y) * dx) < 0.6) continue;
    const mount = walk.finish?.mount;
    const back = mount
      ? residentRoute(scene.routingWorld, stop, mount.floor, { radius, lamp })
      : residentRoute(scene.routingWorld, stop, walk.goal, routeOptions);
    if (!back?.length) continue;
    walk.pauseAt = out.length;
    walk.pauseSeconds = 2;
    return out.concat(walk.finish && !mount ? finishRoute(scene.routingWorld, back, walk.goal, walk.finish) : back);
  }
  return null;
}

// How long a walk may stand blocked in total before it goes past the others. Bodies overlap
// for a moment, but nobody stays in the wrong room while the plan has moved on.
export const BLOCKED_LIMIT = 4;

// Check each swept segment against current bodies, including across doorways.
// A resident already inside another's radius may only move away from it.
export function yieldToResident(scene, info, end, dt) {
  if (!(scene.residentGroups?.size > 1)) return false;
  const start = position(scene, info);
  const radius = residentRadius(info.residentKind);
  const blockers = [];
  let collision = null;
  for (const peer of scene.residentGroups.values()) {
    if (peer === info) continue;
    const p = position(scene, peer);
    // Shared furniture has authored contact poses inside the normal walking
    // clearance. Only relax spacing on the final approach to distinct anchors.
    if (info.furnitureId && info.furnitureId === peer.furnitureId &&
        ((info.petStep && peer.petStep) || (info.ballStep && peer.ballStep) ||
         (info.seatIndex != null && peer.seatIndex != null && info.seatIndex !== peer.seatIndex)) &&
        info.walk.index >= info.walk.points.length - 1 &&
        (!peer.walk || peer.walk.index >= peer.walk.points.length - 1)) continue;
    // Getting up beside someone on the same sofa or at the same table.
    if (onFirstLeg(info.walk) && info.walk.leaving === p.furnitureId) continue;
    p.radius = residentRadius(peer.residentKind);
    if (crossesResident(start, start, p, radius) &&
        (end.x - start.x) * (start.x - p.x) + (end.y - start.y) * (start.y - p.y) >= 0) continue;
    blockers.push(p);
    if (crossesResident(start, end, p, radius)) collision ??= peer;
  }
  const walk = info.walk;
  if (!collision) {
    // Clear of everyone again: yield as usual from here on.
    if (walk.passing) { walk.passing = false; walk.blocked = 0; }
    return false;
  }
  if (walk.passing) return false;
  // One long frame is not a long wait.
  walk.blocked = (walk.blocked ?? 0) + Math.min(dt, 0.1);
  if (walk.blocked >= BLOCKED_LIMIT) {
    walk.passing = true;
    return false;
  }
  walk.speed = 0;
  info.gaitStrength = 0;
  walk.retry = (walk.retry ?? 0) - dt;
  // A step away from the furniture there is nothing to go round: wait, then go past.
  // And a booth has one door: no way round through its walls.
  if (walk.retry <= 0 && !onLastLeg(walk) && !(onFirstLeg(walk) && walk.oneDoor)) {
    walk.retry = 0.4;
    const direct = detour(scene, info, start, blockers);
    const path = direct ?? stepAside(scene, info, start, collision, blockers);
    if (path) {
      if (direct) walk.pauseAt = null;
      walk.points = path;
      walk.index = 0;
      walk.leaving = start.furnitureId ?? null;
      walk.remainingLengths = null;
    }
  }
  return true;
}
