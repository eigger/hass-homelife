// MOT-14: the faults left after the motion audit. No hand or head moves in a jump anywhere in a
// cycle (its wrap and the end of a finished chore included), things carried stay in the hands,
// the folded pile lies on the basket, a climbing cat clears the platform above it and the small
// ones' feet do not slide when they shift at the fridge.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { CAT_TREE_PLATFORMS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";

const spaces = [{ id: "a", x: 0, y: 0, width: 4, height: 4 }, { id: "b", x: 4, y: 0, width: 4, height: 4 }];
// The sizes a newly placed piece has (apartment.py).
const SIZES = {
  aquarium: [18, 10], plant: [16, 16], pet_bowl: [10, 8], kimchi_fridge: [20, 18], curtain: [20, 6], blinds: [20, 6],
  cat_wand: [12, 12], pet_ball: [6, 6], humidifier: [12, 12], jangdokdae: [30, 20], pyeongsang: [40, 30], photo_booth: [32, 24], gift_boxes: [40, 30],
  kimjang_mat: [34, 26], laundry_basket: [10, 10], cat_tree: [12, 12], fridge: [24, 18],
};

// The server stands users south of the piece.
function use(kind, members, { rotation = 0, depth = 14, noSide = false } = {}) {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool(), material = () => new THREE.MeshStandardMaterial();
  Object.assign(ctx, {
    quality: "low", pool, sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials, breezeFX: [], animatedTails: [],
    practicalRequests: [],
    kit: { matWoodLight: material(), matWoodMid: material(), matMetalDark: material(), matStainless: material(), matWallCap: material(), matGlass: material(), texBlob: new THREE.Texture(), syncDynamicMaterial() {} },
    houseRoot: new THREE.Group(), residentRoot: new THREE.Group(), worldOrigin: { cx: 4, cz: 2 }, spacesById: new Map(spaces.map((space) => [space.id, space])),
    residentGroups: new Map(), residentVisuals: new Map(), furnitureGroups: new Map(), renderer: { shadowMap: {} }, theta: 0.8, phi: 0.9, radius: 9, lookTarget: new THREE.Vector3(),
  });
  const [w, d] = SIZES[kind];
  const piece = ctx._buildFurnitureItem(ctx.houseRoot, kind, 0, 0, w * 0.04, d * 0.04, true, false);
  piece.position.set(2, piece.position.y, 0);
  piece.rotation.y = -rotation * Math.PI / 180;
  ctx.furnitureGroups.set("it", { group: piece });
  // As where something else stands at the side of the piece: one is left before it.
  if (noSide) delete piece.userData.sideAnchor;
  const world = { spaces, doors: [{ x: 4, y: 2, rooms: ["a", "b"] }], openings: [], rotations: { it: rotation }, furniture_sizes: SIZES,
    furniture: [{ id: "it", kind, room_id: "b", x: 50, y: 50 }] };
  ctx.setResidents({ id: "b", apartment: { ...world, residents: members.map((member, i) => ({ id: "p" + i, kind: "person_casual", color: "#fff",
    current_room_id: "b", x: 50, y: 50 + depth, furniture_id: "it", furniture_kind: kind, ...member })) } });
  const all = [...ctx.residentGroups.values()];
  for (const info of all) {
    for (let i = 0; i < 600 && (info.walk || info.arrivalPose); i++) {
      if (info.walk) ctx.advanceResidentWalk(info, 1 / 30, true);
      else if (ctx.settleResident(info, 1 / 30) === 1) info.arrivalPose = null;
    }
    info.group.position.y = info.baseY;
    info.group.rotation.y = info.finalRotation;
  }
  return { piece, all, ctx, world };
}

function apply({ piece }, info, time, motion = true) {
  applyCharacterMotion(info.group.userData.rig, { activity: info.activity, catTreeStep: info.catTreeStep, sitting: info.sitting, motion, time, phase: 0, furniture: piece });
  info.group.updateMatrixWorld(true);
  piece.updateWorldMatrix(true, true);
}
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const shared = (step, peer = step) => [step, peer].map((name, i) => ({ activity: "play", shared_step: name, shared_id: "it", seat_index: i, shared_peer_id: "p" + (1 - i) }));
const chore = (step) => [{ activity: "play", household_step: step }];

test("no hand or head jumps between two frames anywhere in a cycle", () => {
  const cases = [
    ["aquarium", chore("feed_fish")], ["plant", [{ activity: "check_soil" }]], ["pet_bowl", [{ activity: "refill_bowl" }], { depth: 8 }],
    ["kimchi_fridge", [{ activity: "cook", meal_kind: "kimchi_fridge" }]], ["curtain", chore("open_shade"), { depth: 0 }],
    ["blinds", chore("close_shade"), { depth: 0 }], ["humidifier", [{ activity: "empty_tank" }]], ["jangdokdae", chore("cover_jars")],
    ["pyeongsang", shared("pyeongsang_eat")],
  ];
  for (const [kind, members, options] of cases) {
    const scene = use(kind, members, options);
    const last = [];
    let worst = 0, when = "";
    // 10 ms frames: an ordinary quick movement stays near 0.01, a jump does not shrink with the step.
    for (let time = 100; time < 140; time += 0.01) {
      scene.all.forEach((info, i) => {
        apply(scene, info, time);
        const rig = info.group.userData.rig;
        [rig.hands[0], rig.hands[1], rig.head].forEach((node, j) => {
          const now = node.getWorldPosition(new THREE.Vector3()), before = last[i * 3 + j];
          if (before && now.distanceTo(before) > worst) { worst = now.distanceTo(before); when = `${["left hand", "right hand", "head"][j]} at ${time.toFixed(2)}`; }
          last[i * 3 + j] = now;
        });
      });
    }
    assert.ok(worst < 0.012, `${kind}: ${when} moved ${worst.toFixed(3)}`);
  }
});

test("what is carried in both hands stays in them all round, also with reduced motion", () => {
  const cases = [["photo_booth", shared("booth_print", "booth_look")], ["gift_boxes", shared("gift_give")],
    ["kimjang_mat", shared("kimjang_pack", "kimjang_tidy")], ["pyeongsang", shared("pyeongsang_eat")]];
  for (const [kind, members] of cases) {
    for (const rotation of [0, 90, 180, 270]) {
      for (const motion of [true, false]) {
        const scene = use(kind, members, { rotation });
        const [info] = scene.all;
        for (let time = 0; time < 14; time += 0.1) {
          apply(scene, info, time, motion);
          const rig = info.group.userData.rig, box = new THREE.Box3().setFromObject(rig.prop, true);
          for (const hand of rig.hands) {
            const gap = box.distanceToPoint(hand.getWorldPosition(new THREE.Vector3()));
            assert.ok(gap < 0.035, `${kind} ${rotation} ${motion}: ${gap.toFixed(3)} off a hand at ${time.toFixed(1)}`);
          }
        }
      }
    }
  }
});

test("the folded pile lies on top of the basket", () => {
  const scene = use("laundry_basket", chore("fold"));
  const [info] = scene.all;
  apply(scene, info, 3);
  const { basket, stack } = info.group.userData.rig.prop.userData.parts;
  // The basket's body is its first piece; the pile's first cloth is 0.016 thick.
  const top = basket.children[0].position.y + 0.033;
  assert.ok(stack.position.y - 0.008 >= top - 0.001, `the pile starts ${(top - stack.position.y + 0.008).toFixed(3)} inside the basket`);
});

test("a climbing cat passes its ears under the platform above", () => {
  const under = CAT_TREE_PLATFORMS.top - 0.03;
  for (const rotation of [0, 90, 180, 270]) {
    for (const motion of [true, false]) {
      const scene = use("cat_tree", [{ kind: "cat", activity: "play", cat_tree_step: "climb" }], { rotation });
      const [info] = scene.all;
      for (let time = 0; time < 8; time += 0.1) {
        apply(scene, info, time, motion);
        const top = new THREE.Box3().setFromObject(info.group.userData.rig.petPose.head, true).max.y;
        assert.ok(top < under, `${rotation} ${motion}: head top ${top.toFixed(3)} reaches the platform at ${under}`);
      }
    }
  }
});

test("from before the fridge the robot steps and Mori hops up to it without sliding", () => {
  for (const kind of ["robot", "mori"]) {
    for (const rotation of [0, 90, 180, 270]) {
      const scene = use("fridge", [{ kind, activity: "peek_fridge" }], { rotation, noSide: true });
      const [info] = scene.all;
      const rig = info.group.userData.rig;
      let before = null, slid = 0, stretch = 1, floor = null;
      for (let time = 100; time < 112; time += 1 / 30) {
        apply(scene, info, time);
        // The robot's soles, or the ground point of Mori's body.
        const feet = kind === "robot" ? rig.legs.map((leg) => at(leg, [0, -0.082, 0])) : [at(rig.trunk)];
        floor ??= Math.min(...feet.map((foot) => foot.y));
        if (before) feet.forEach((foot, i) => {
          if (foot.y - floor < 0.004 && before[i].y - floor < 0.004) slid += Math.hypot(foot.x - before[i].x, foot.z - before[i].z);
        });
        before = feet;
        for (const leg of rig.legs) stretch = Math.max(stretch, leg.scale.x);
      }
      assert.ok(slid < 0.02, `${kind} ${rotation}: slid ${slid.toFixed(3)} with a foot down`);
      assert.ok(stretch < 1.2, `${kind} ${rotation}: a leg stretched ${stretch.toFixed(2)} times`);
    }
  }
});

test("the can or bag goes down with its hand when the work is done", () => {
  for (const [kind, members, piece, hand, options] of [["aquarium", chore("feed_fish"), "can", 0], ["pet_bowl", [{ activity: "refill_bowl" }], "bag", 1, { depth: 8 }]]) {
    const scene = use(kind, members, options);
    const [info] = scene.all;
    for (let time = 100; time < 112; time += 0.05) {
      apply(scene, info, time);
      const rig = info.group.userData.rig, part = rig.prop?.userData.parts?.[piece];
      if (!part?.visible) continue;
      const gap = new THREE.Box3().setFromObject(part, true).distanceToPoint(rig.hands[hand].getWorldPosition(new THREE.Vector3()));
      // At work the bag and can are held or set down close by; once it is over they are only in the hand.
      if (time > 108.01 && info.activity) assert.ok(gap < 0.035, `${kind}: the ${piece} is ${gap.toFixed(3)} off the hand at ${time.toFixed(2)}`);
    }
  }
});

// How deep the door's leaf stands inside one of the body's meshes (arms and what they hold aside).
function throughDoor(info, door) {
  const rig = info.group.userData.rig, skip = new Set([...(rig.arms ?? []), ...(rig.hands ?? []), rig.prop].filter(Boolean));
  const toDoor = door.matrixWorld.clone().invert(), thick = door.getWorldScale(new THREE.Vector3()).z, point = new THREE.Vector3();
  let worst = 0;
  const visit = (node) => {
    if (skip.has(node) || !node.visible) return;
    node.children.forEach(visit);
    if (!node.isMesh || (node.material.transparent && node.material.opacity < 0.6)) return;
    const vertices = node.geometry.attributes.position;
    let front = 0, back = 0;
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(node.matrixWorld).applyMatrix4(toDoor);
      if (point.x < 0.005 || point.x > 0.505 || Math.abs(point.y) > 0.23) continue;
      front = Math.max(front, point.z * thick);
      back = Math.max(back, -point.z * thick);
    }
    worst = Math.max(worst, Math.min(front, back));
  };
  visit(info.group);
  return worst;
}

test("the fridge door swings past whoever looks in, and a person still takes the handle", () => {
  const people = ["casual", "cozy", "glasses", "formal", "active", "classic", "relaxed", "maker"].map((name) => `person_${name}`);
  for (const kind of [...people, "mori", "robot"]) {
    for (const rotation of [0, 90, 180, 270]) {
      const scene = use("fridge", [{ kind, activity: "peek_fridge" }], { rotation });
      const [info] = scene.all;
      const { door } = scene.piece.userData.contacts.fridge;
      let worst = 0, reach = 9;
      for (let time = 0; time < 6; time += 0.1) {
        apply(scene, info, time);
        door.updateWorldMatrix(true, false);
        worst = Math.max(worst, throughDoor(info, door));
        const hand = info.group.userData.rig.hands?.[0];
        if (hand && time > 0.3 && time < 1.4) reach = Math.min(reach, at(hand).distanceTo(at(door, [0.44, 0.15, 0.032])));
      }
      assert.ok(worst < 0.03, `${kind} ${rotation}: the door is ${worst.toFixed(3)} inside the body`);
      if (kind.startsWith("person_")) assert.ok(reach < 0.035, `${kind} ${rotation}: ${reach.toFixed(3)} short of the handle`);
    }
  }
});

// The largest move of the body between two frames, from the change of plan on.
function leaving(scene, info, kind, redraw) {
  const before = info.group.position.clone();
  const room = { id: "b", apartment: { ...scene.world, residents: [{ id: "p0", kind, color: "#fff", current_room_id: "b", x: 80, y: 80, activity: "rest" }] } };
  const held = redraw ? scene.ctx._holdResidents() : null;
  if (redraw) {
    scene.ctx.residentGroups = new Map();
    scene.ctx.residentVisuals = new Map();
    scene.ctx.setResidents(room, held);
  } else scene.ctx.setResidents(room);
  const now = scene.ctx.residentGroups.get("p0");
  let last = now.group.position.clone(), worst = last.distanceTo(before);
  for (let frame = 0; frame < 30; frame++) {
    if (now.walk) scene.ctx.advanceResidentWalk(now, 1 / 30, true);
    apply(scene, now, 110 + frame / 30);
    worst = Math.max(worst, now.group.position.distanceTo(last));
    last = now.group.position.clone();
  }
  return worst;
}

test("leaving while up at the fridge walks on from where the body is", () => {
  for (const kind of ["robot", "mori"]) {
    for (const noSide of [false, true]) {
      for (const redraw of [false, true]) {
        for (let moment = 0; moment < 6; moment += 0.5) {
          const scene = use("fridge", [{ kind, activity: "peek_fridge" }], { noSide });
          const [info] = scene.all;
          for (let time = 96; time <= 96 + moment + 0.001; time += 1 / 30) apply(scene, info, time);
          const worst = leaving(scene, info, kind, redraw);
          assert.ok(worst < 0.04, `${kind} ${noSide} ${redraw}: jumped ${worst.toFixed(3)} leaving at ${moment}`);
        }
      }
    }
  }
});

test("a dog or a cat called away from its play walks on from where it is", () => {
  for (const [kind, piece, shift] of [["dog", "pet_ball", "chaseShift"], ["cat", "cat_wand", "playShift"]]) {
    for (const redraw of [false, true]) {
      const scene = use(piece, [{ kind, activity: "play", ...(kind === "dog" ? { ball_step: "chase" } : { pet_step: "play" }), seat_index: 0 }]);
      const [info] = scene.all;
      // Off its place as the play puts it (pet-ball.js, cat-play.js).
      info[shift] = { x: 0.3, z: 0.2, yaw: 0, time: null };
      info.group.position.x += 0.3;
      info.group.position.z += 0.2;
      const worst = leaving(scene, info, kind, redraw);
      assert.ok(worst < 0.05, `${kind} ${redraw}: jumped ${worst.toFixed(3)}`);
    }
  }
});
