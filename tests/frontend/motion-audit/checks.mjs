// The checks of the motion audit. Each takes what stands on the stage at one moment (or two frames)
// and reports how far it is off; the limits are the first values of docs/RESIDENT-PLAY-DESIGN.md.
import * as THREE from "../../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { handSocket } from "../../../custom_components/homelife/frontend/scene/character-rig.js";
import { ROOM } from "./scenes.mjs";

export const LIMITS = {
  float: 0.02, hop: 0.045, sink: 0.02, held: 0.03, rest: 0.02, pop: 0.06, slide: 0.05,
  self: 0.75, solid: 0.03, apart: 0.11, airtime: 0.6, stacked: 0.15, leftover: 0.08, accumulate: 0.001,
};
const TRUNK = 0.06;
// The top of the floor, indoors and in the yard (room.js).
export const FLOOR = 0.005;
// Below a clay person's knee to the bottom of the shoe, and how high that is when one stands.
const SHOE = -0.0907, STANDING = 0.02;

const box = new THREE.Box3(), other = new THREE.Box3(), point = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
const caster = new THREE.Raycaster();

export const shown = (node) => {
  for (let at = node; at; at = at.parent) if (!at.visible) return false;
  return true;
};
const solidMesh = (node) => node.isMesh && node.material.visible !== false && !node.userData.floorShadow
  && !(node.material.transparent && node.material.opacity < 0.6);

// What a resident carries or stands on, which is not its body.
export function extrasOf(rig) {
  return [rig.prop, rig.snackProp, rig.instrument, rig.book, rig.tool, rig.stool, rig.step, rig.dish].filter((node) => node?.isObject3D);
}

function meshes(root, skip = []) {
  const found = [];
  const visit = (node) => {
    if (skip.includes(node)) return;
    if (solidMesh(node)) found.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  return found;
}

export function boundsOf(list, target = new THREE.Box3()) {
  target.makeEmpty();
  for (const mesh of list) if (shown(mesh)) target.union(other.setFromObject(mesh, true));
  return target;
}

// The vertices of a skinned body that follow one of these joints (and nothing further down).
function skinned(body, bones) {
  const found = [];
  for (const mesh of body) {
    if (!mesh.isSkinnedMesh) continue;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      let main = 0;
      for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, main)) main = j;
      if (bones.includes(mesh.skeleton.bones[skinIndex.getComponent(i, main)])) found.push([mesh, i]);
    }
  }
  return found;
}
const vertex = (mesh, i, target) => mesh.getVertexPosition(i, target).applyMatrix4(mesh.matrixWorld);

// The body of a resident model, measured once: its meshes, the sole of each leg, what one sits on
// and the shapes of trunk and head, each in the frame of the joint that carries it.
export function anatomy(info, shadow = info.contactShadow) {
  const rig = info.group.userData.rig;
  if (rig.anatomy) return rig.anatomy;
  info.group.updateMatrixWorld(true);
  const skip = [...extrasOf(rig), shadow].filter(Boolean);
  const body = meshes(info.group, skip);
  const skin = body.some((mesh) => mesh.isSkinnedMesh);
  // A clay person's soles are under the knees, where the shoe ends; others are the lowest point of a leg.
  const soles = rig.knees?.length ? rig.knees.map((knee) => ({ node: knee, local: new THREE.Vector3(0, SHOE, -knee.position.z), stands: STANDING }))
    : (rig.legs ?? []).map((leg) => {
      let lowest = null;
      for (const mesh of meshes(leg, skip)) {
        const at = mesh.geometry.attributes.position;
        for (let i = 0; i < at.count; i++) {
          point.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld);
          if (!lowest || point.y < lowest.y) lowest = { y: point.y, mesh, local: new THREE.Vector3().fromBufferAttribute(at, i) };
        }
      }
      return lowest && { node: lowest.mesh, local: lowest.local };
    }).filter(Boolean);
  // How high each sole is when it stands: a model may carry its feet a little off the leg's end.
  for (const sole of soles) sole.stands ??= sole.node.localToWorld(sole.local.clone()).y;
  const head = rig.head ?? rig.petPose?.head ?? null;
  const trunk = rig.spine ?? rig.petPose?.body ?? rig.trunk ?? null;
  const shape = (node, without, vertices = []) => {
    if (!node) return null;
    const inverse = node.matrixWorld.clone().invert(), bounds = new THREE.Box3(), local = new THREE.Matrix4();
    for (const mesh of meshes(node, without)) {
      mesh.geometry.computeBoundingBox();
      // Both at once: a box turned twice over grows with the way the body happens to face.
      bounds.union(other.copy(mesh.geometry.boundingBox).applyMatrix4(local.multiplyMatrices(inverse, mesh.matrixWorld)));
    }
    for (const [mesh, i] of vertices) bounds.expandByPoint(vertex(mesh, i, point).applyMatrix4(inverse));
    return bounds.isEmpty() ? null : { node, centre: bounds.getCenter(new THREE.Vector3()), half: bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5) };
  };
  return (rig.anatomy = {
    rig, body, soles, head, trunk,
    seat: skin ? skinned(body, [rig.pelvis, ...rig.legs]) : [],
    shapes: {
      head: shape(head, skip),
      trunk: shape(trunk, [...skip, head, ...(rig.arms ?? [])], skin ? skinned(body, [rig.spine]) : []),
    },
  });
}

export const handsOf = (rig) => (rig.hands?.length ? rig.hands : [0, 1].map((i) => handSocket(rig, i))).filter(Boolean);

// The meshes of the pieces in the room, measured once.
export function scenery(ctx) {
  ctx.houseRoot.updateMatrixWorld(true);
  return [...ctx.furnitureGroups.values()].map(({ group }) => ({ group, meshes: meshes(group) }));
}

// How far above a body's lowest point the look for its support starts: a body sunk that deep in a
// seat or a mattress still finds the top of it, and a table or a blanket above stays out.
const DEEP = 0.14;
// Above every seat and mattress, below every table top beside them: looking down from here, what
// carries a sitting or lying body is found however far the body is in it.
const SEAT_CEILING = 0.42;

// The height of what is under a point: a piece, a step or the floor. `from` is how far above the
// point the look starts.
export function supportAt(pieces, rig, at, from = 0.05) {
  caster.set(point.set(at.x, at.y + from, at.z), down);
  const list = [];
  for (const piece of pieces) for (const mesh of piece.meshes) if (shown(mesh)) list.push(mesh);
  for (const node of [rig?.step, rig?.stool]) if (node?.isObject3D && shown(node)) node.traverse((mesh) => solidMesh(mesh) && list.push(mesh));
  const [hit] = caster.intersectObjects(list, false);
  return Math.max(FLOOR, hit?.point.y ?? FLOOR);
}

// ---------------------------------------------------------------- floating and sinking
// How far the lowest foot is off what it stands on: positive floats, negative is sunk. A clay
// person's soles are cheap to find every frame; the others are measured by their whole body.
export const quickFeet = (info) => Boolean(anatomy(info).rig.knees?.length);
export function footGap(info, pieces) {
  const { rig, soles, body } = anatomy(info);
  if (!quickFeet(info)) {
    boundsOf(body, box);
    return box.min.y - supportAt(pieces, rig, box.getCenter(point).setY(box.min.y), DEEP);
  }
  let lowest = null;
  for (const sole of soles) {
    const at = sole.node.localToWorld(sole.local.clone());
    const gap = at.y - supportAt(pieces, rig, at, DEEP);
    lowest = lowest === null ? gap : Math.min(lowest, gap);
  }
  return lowest;
}

// Sitting compares the hips and thighs with the seat, lying the whole body with what is under it.
export function seatGap(info, pieces, lying, within = false) {
  const { rig, body, seat } = anatomy(info);
  // Under a rim or a quilt the look starts just above the body instead.
  // A body already above that height (a perch) is looked under from just above itself.
  const under = (at) => (within ? supportAt(pieces, rig, at, DEEP)
    : supportAt(pieces, rig, { x: at.x, y: Math.max(SEAT_CEILING, at.y + 0.05), z: at.z }, 0));
  if (!lying && seat.length) {
    const at = new THREE.Vector3();
    let low = null;
    for (const [mesh, i] of seat) {
      vertex(mesh, i, at);
      if (!low || at.y < low.y) low = at.clone();
    }
    return low.y - under(low);
  }
  boundsOf(body, box);
  if (box.isEmpty()) return 0;
  const bottom = box.min.y, centre = box.getCenter(new THREE.Vector3());
  return bottom - under(centre.setY(bottom));
}

// How far the footstool or the step of a resident is off the floor or the piece under it: what one
// stands or sits on moves with the body, so it says nothing until it stands itself.
export function standGap(info, pieces) {
  const { rig } = anatomy(info);
  let worst = 0;
  for (const node of [rig.stool, rig.step]) {
    if (!node?.isObject3D || !shown(node)) continue;
    boundsOf(meshes(node), box);
    if (box.isEmpty()) continue;
    const at = box.getCenter(new THREE.Vector3()).setY(box.min.y);
    const gap = at.y - supportAt(pieces, null, at, 0.05);
    if (Math.abs(gap) > Math.abs(worst)) worst = gap;
  }
  return worst;
}

// ---------------------------------------------------------------- props
// The loose things of a resident: the named parts of what is held, and what else is in use.
export function partsOf(rig) {
  const parts = [];
  for (const node of [rig.prop, rig.snackProp, rig.instrument, rig.book, rig.tool]) {
    if (!node?.isObject3D || !shown(node)) continue;
    const named = Object.values(node.userData.parts ?? {}).filter((part) => part?.isObject3D);
    for (const part of named.length ? named : [node]) if (shown(part)) parts.push(part);
  }
  return parts;
}

const worn = (part, rig) => {
  for (let at = part.parent; at; at = at.parent) if (at === rig.head || at === rig.spine || at === rig.trunk || at === rig.petPose?.head) return true;
  return false;
};

// How far the loosest thing is from a hand (or a mouth) and from anything that could hold it up.
export function propGap(info, pieces) {
  const { rig, body, head } = anatomy(info);
  const things = partsOf(rig).map((part) => ({ part, box: boundsOf(meshes(part)).clone() })).filter((thing) => !thing.box.isEmpty());
  // Things that touch make one: a bowl holds its food.
  const groups = [];
  for (const thing of things) {
    const near = groups.filter((group) => group.some((one) => one.box.clone().expandByScalar(0.012).intersectsBox(thing.box)));
    const merged = [thing, ...near.flat()];
    for (const group of near) groups.splice(groups.indexOf(group), 1);
    groups.push(merged);
  }
  const hands = handsOf(rig).map((hand) => hand.getWorldPosition(new THREE.Vector3()));
  const pet = rig.pet && head ? boundsOf(meshes(head)).clone() : null;
  const whole = groups.length ? boundsOf(body).clone().expandByScalar(0.02) : null;
  let worst = 0;
  for (const group of groups) {
    let off = Infinity;
    for (const { part, box: around } of group) {
      // A hand at 0.03 counts as holding it: report only what lies beyond.
      for (const hand of hands) off = Math.min(off, around.distanceToPoint(hand) - LIMITS.held);
      if (pet) off = Math.min(off, pet.clone().expandByScalar(LIMITS.held).intersectsBox(around) ? 0 : Infinity);
      if (worn(part, rig) && whole.intersectsBox(around)) off = 0;
      const bottom = around.getCenter(new THREE.Vector3()).setY(around.min.y);
      off = Math.min(off, Math.abs(around.min.y - supportAt(pieces, rig, bottom, 0.03)) - LIMITS.rest);
    }
    worst = Math.max(worst, off);
  }
  return worst;
}

// ---------------------------------------------------------------- penetration
// How deep a hand or a thing is inside the trunk or the head: 0 outside, towards 1 at the middle.
export function selfDepth(info) {
  const { rig, shapes } = anatomy(info);
  const points = handsOf(rig).map((hand) => hand.getWorldPosition(new THREE.Vector3()));
  for (const part of partsOf(rig)) if (!worn(part, rig)) points.push(boundsOf(meshes(part), box).getCenter(new THREE.Vector3()));
  let worst = 0;
  for (const shape of [shapes.head, shapes.trunk]) {
    if (!shape) continue;
    for (const at of points) {
      const local = shape.node.worldToLocal(at.clone()).sub(shape.centre).divide(shape.half);
      const reach = local.length();
      if (reach < LIMITS.self) worst = Math.max(worst, 1 - reach);
    }
  }
  return worst;
}

// How deep the slim trunk is inside a piece or past a wall. `skip` is the piece one sits or lies on.
export function solidDepth(info, pieces, skip = null) {
  const { rig } = anatomy(info);
  const centre = (rig.pelvis ?? rig.petPose?.body ?? rig.trunk ?? info.group).getWorldPosition(new THREE.Vector3());
  const feet = info.group.position.y;
  let worst = Math.max(0, Math.abs(centre.x) + TRUNK - ROOM / 2, Math.abs(centre.z) + TRUNK - ROOM / 2);
  for (const piece of pieces) {
    if (piece.group === skip) continue;
    for (const mesh of piece.meshes) {
      if (!shown(mesh)) continue;
      mesh.geometry.boundingBox ?? mesh.geometry.computeBoundingBox();
      box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      // What is below the shins is stepped over, what is above the head walked under.
      if (box.max.y < feet + 0.1 || box.min.y > feet + 0.55) continue;
      worst = Math.max(worst, Math.min(centre.x + TRUNK - box.min.x, box.max.x - centre.x + TRUNK,
        centre.z + TRUNK - box.min.z, box.max.z - centre.z + TRUNK));
    }
  }
  return worst;
}

// How far two residents' trunks are into each other.
export function overlapDepth(one, two) {
  const [a, b] = [one, two].map((info) => {
    const { rig } = anatomy(info);
    return (rig.pelvis ?? rig.petPose?.body ?? rig.trunk ?? info.group).getWorldPosition(new THREE.Vector3());
  });
  if (Math.abs(a.y - b.y) > 0.3) return 0;
  return Math.max(0, LIMITS.apart - Math.hypot(a.x - b.x, a.z - b.z));
}

// ---------------------------------------------------------------- two frames
// Where the body, its hands, head, hips and things are in the room, to compare with the next frame.
// A turn or a lean that snaps moves them as much as a joint does.
export function trace(info) {
  const { rig, head } = anatomy(info);
  const names = new Map(Object.entries(rig.prop?.userData?.parts ?? {}).map(([name, part]) => [part, name]));
  const nodes = [["body", info.group], ...handsOf(rig).map((hand, i) => [`hand${i}`, hand]), ["head", head],
    ["hips", rig.pelvis ?? rig.petPose?.body ?? rig.trunk],
    ...partsOf(rig).map((part, i) => [`thing:${names.get(part) ?? i}`, part])];
  return new Map(nodes.filter(([, node]) => node && shown(node)).map(([name, node]) => [name, node.getWorldPosition(new THREE.Vector3())]));
}

export function popOf(before, now) {
  let worst = 0;
  for (const [name, at] of now) if (before.has(name)) worst = Math.max(worst, at.distanceTo(before.get(name)));
  return worst;
}

// Feet on the floor while standing at work: how far the worst one has gone from where it came down.
export function slideTracker() {
  const anchors = new Map();
  return {
    reset: () => anchors.clear(),
    step(info, pieces) {
      const { rig, soles } = anatomy(info);
      let worst = 0;
      soles.forEach((sole, i) => {
        const at = sole.node.localToWorld(sole.local.clone());
        if (at.y - supportAt(pieces, rig, at) > sole.stands - FLOOR + 0.004) anchors.delete(i);
        else if (!anchors.has(i)) anchors.set(i, at);
        else worst = Math.max(worst, Math.hypot(at.x - anchors.get(i).x, at.z - anchors.get(i).z));
      });
      return worst;
    },
  };
}

// ---------------------------------------------------------------- joints
// Every joint channel the pose blend knows, with the legs' length.
export function joints(rig) {
  const channels = rig.poseBlend?.channels ?? [];
  return [...channels.map(([target, axis]) => target[axis] ?? 0), ...(rig.legs ?? []).map((leg) => leg.scale.y)];
}

const nameOf = (rig, target) => {
  for (const part of ["head", "spine", "pelvis", "root", "trunk"]) if (rig[part]?.rotation === target || rig[part]?.position === target || rig[part]?.scale === target) return part;
  for (const list of ["arms", "elbows", "legs", "knees"]) {
    const i = (rig[list] ?? []).findIndex((joint) => joint.rotation === target || joint.position === target);
    if (i >= 0) return `${list}${i}`;
  }
  return "other";
};

// Joints that the action already moved and the layer on top (gestures, greetings) turned again.
export function stackedJoints(rig, rest, action, layered) {
  const found = [];
  (rig.poseBlend?.channels ?? []).forEach(([target, axis], i) => {
    if (!target?.isEuler || rest[i] === undefined) return;
    if (Math.abs(action[i] - rest[i]) > 0.25 && Math.abs(layered[i] - action[i]) > LIMITS.stacked) {
      found.push({ joint: `${nameOf(rig, target)}.${axis.replace("_", "")}`, by: Math.abs(layered[i] - action[i]) });
    }
  });
  return found;
}

// The largest difference between two lists of joint values.
export function jointDiff(a, b) {
  let worst = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst;
}

// Everything that is drawn under a node: solid or see-through meshes, sprites, points and lines.
export function drawn(root, skip = []) {
  let count = 0;
  const visit = (node) => {
    if (skip.includes(node) || !node.visible || node.userData.floorShadow) return;
    if ((node.isMesh || node.isSprite || node.isPoints || node.isLine) && node.material.visible !== false
      && !(node.material.transparent && node.material.opacity < 0.05)) count++;
    node.children.forEach(visit);
  };
  visit(root);
  return count;
}

// What is drawn in the home besides the residents: the pieces, their effects and anything else added.
export function houseDrawn(ctx) {
  const residents = [...ctx.residentGroups.values()].map((info) => info.group);
  return drawn(ctx.houseRoot) + drawn(ctx.residentRoot, residents) + drawn(ctx.scene, [ctx.houseRoot, ctx.residentRoot]);
}

// Whether every number that places the body is one.
export function finite(info) {
  const { rig } = anatomy(info);
  return [...joints(rig), ...info.group.position.toArray(), info.group.rotation.x, info.group.rotation.y, info.group.rotation.z].every(Number.isFinite);
}

// What shows of a resident besides its joints: the things, the lean and the length of the legs.
export function traits(info) {
  const { rig } = anatomy(info);
  return { parts: drawn(info.group, [info.contactShadow]), lean: info.group.rotation.x, sway: rig.root.rotation.z, size: info.group.scale.x / info.baseScale };
}

// Every node of the pieces beside its twin in the home where nothing was done. A piece that moves
// by itself (a fan, a clock) moves the same in both.
export function arrangement(pieces, untouched) {
  const found = [];
  const pair = (node, twin) => {
    found.push({ node, twin });
    for (let i = 0; i < Math.min(node.children.length, twin.children.length); i++) pair(node.children[i], twin.children[i]);
  };
  pieces.forEach((piece, i) => pair(piece.group, untouched[i].group));
  return found;
}

export function displaced(pairs) {
  let worst = 0;
  for (const { node, twin } of pairs) {
    // What is hidden in both, itself or by what holds it, is not to be seen.
    if (shown(node) !== shown(twin)) worst = Math.max(worst, 1);
    if (!shown(node) || !shown(twin)) continue;
    worst = Math.max(worst, node.position.distanceTo(twin.position), node.scale.distanceTo(twin.scale));
    for (const axis of ["x", "y", "z"]) {
      const off = Math.abs(node.rotation[axis] - twin.rotation[axis]);
      // What has gone round more than once spins (a record): where it stops is no leftover.
      if (off < Math.PI * 2) worst = Math.max(worst, off);
    }
  }
  return worst;
}
