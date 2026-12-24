// MOT-08: the pan stays on the hob, the plate in the sink, the hands at the basin, and a turned
// piece is still used from its front.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";

const FRAME = 1 / 30;
const spaces = [{ id: "a", x: 0, y: 0, width: 4, height: 4 }, { id: "b", x: 4, y: 0, width: 4, height: 4 }];
const SIZES = { kitchen_counter: [36, 18], induction: [18, 16], rice_cooker: [14, 14], toaster: [16, 12], fruit_basket: [14, 14],
  microwave: [18, 14], washbasin: [16, 12], coffee_machine: [16, 14], fridge: [18, 18] };
// The server stands users south of the piece by this share of the room.
const SERVER_BELOW = 14;
const USE = {
  cook: (kind) => ({ activity: "cook", ...(kind === "kitchen_counter" ? {} : { meal_kind: kind }) }),
  dishes: () => ({ activity: "wash_dishes" }), face: () => ({ activity: "wash", wash_step: "face" }),
  hands: () => ({ activity: "wash", wash_step: "hands" }), teeth: () => ({ activity: "wash", wash_step: "teeth" }),
  peek: () => ({ activity: "peek_fridge" }), brew: () => ({ activity: "coffee", coffee_stage: "brew" }),
};

function scene(kind, rotation = 0, at = { x: 50, y: 50 }) {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool(), material = () => new THREE.MeshStandardMaterial();
  Object.assign(ctx, {
    quality: "low", pool, sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials, breezeFX: [], animatedTails: [],
    practicalRequests: [],
    kit: { matWoodLight: material(), matWoodMid: material(), matMetalDark: material(), matStainless: material(), texBlob: new THREE.Texture(), syncDynamicMaterial() {} },
    houseRoot: new THREE.Group(), residentRoot: new THREE.Group(), worldOrigin: { cx: 4, cz: 2 }, spacesById: new Map(spaces.map((space) => [space.id, space])),
    residentGroups: new Map(), residentVisuals: new Map(), furnitureGroups: new Map(), renderer: { shadowMap: {} }, theta: 0.8, phi: 0.9, radius: 9, lookTarget: new THREE.Vector3(),
  });
  const [w, d] = SIZES[kind];
  const piece = ctx._buildFurnitureItem(ctx.houseRoot, kind, 0, 0, w * 0.04, d * 0.04, true, false);
  const px = 4 + 4 * at.x / 100 - 4, pz = 4 * at.y / 100 - 2;
  piece.position.set(px, piece.position.y, pz);
  piece.rotation.y = -rotation * Math.PI / 180;
  ctx.furnitureGroups.set("it", { group: piece });
  const world = { spaces, doors: [{ x: 4, y: 2, rooms: ["a", "b"] }], openings: [], rotations: { it: rotation }, furniture_sizes: SIZES,
    furniture: [{ id: "it", kind, room_id: "b", ...at }] };
  return {
    ctx, piece,
    // Walk there and settle.
    send(use, kindOfBody = "person_casual") {
      const member = { id: "p", kind: kindOfBody, color: "#fff", current_room_id: "b", x: at.x, y: at.y + SERVER_BELOW,
        furniture_id: "it", furniture_kind: kind, ...USE[use](kind) };
      ctx.setResidents({ id: "b", apartment: { ...world, residents: [member] } });
      const info = ctx.residentGroups.get("p");
      for (let i = 0; i < 600 && (info.walk || info.arrivalPose); i++) {
        if (info.walk) ctx.advanceResidentWalk(info, FRAME, true);
        else if (ctx.settleResident(info, FRAME) === 1) info.arrivalPose = null;
      }
      info.group.position.y = info.baseY;
      info.group.rotation.y = info.finalRotation;
      return info;
    },
    // How far in front of the piece a point is, along the way it faces.
    ahead(point) {
      const front = new THREE.Vector3(0, 0, 1).applyEuler(piece.rotation);
      return point.clone().sub(piece.position).dot(front);
    },
  };
}

// Sample the work cycle with the world matrices up to date.
function cycle(info, piece, visit) {
  const rig = info.group.userData.rig;
  for (let time = 0; time < 12; time += 0.1) {
    applyCharacterMotion(rig, { activity: info.activity, washStep: info.washStep, coffeeStage: info.coffeeStage,
      motion: true, time, phase: 0, furniture: piece });
    info.group.updateMatrixWorld(true);
    piece.updateWorldMatrix(true, true);
    visit(rig, time);
  }
}
const world = (node, at = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...at));
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

test("a turned piece is used from its front, on a step that stays clear of it", () => {
  for (const [kind, use] of [["kitchen_counter", "cook"], ["kitchen_counter", "dishes"], ["induction", "cook"], ["rice_cooker", "cook"],
    ["toaster", "cook"], ["fruit_basket", "cook"], ["microwave", "cook"], ["washbasin", "face"], ["washbasin", "teeth"],
    ["coffee_machine", "brew"], ["fridge", "peek"]]) {
    for (const rotation of [0, 90, 180, 270]) {
      const { ctx, piece, send, ahead } = scene(kind, rotation);
      const info = send(use);
      const name = `${kind} ${use} ${rotation}`;
      assert.equal(info.walk, null, name);
      assert.ok(ahead(info.group.position) > 0.15, `${name} stands in front: ${ahead(info.group.position).toFixed(2)}`);
      const front = new THREE.Vector3(0, 0, 1).applyEuler(piece.rotation);
      const side = new THREE.Vector3(1, 0, 0).applyEuler(piece.rotation);
      assert.ok(Math.abs(info.group.position.clone().sub(piece.position).dot(side)) < 0.6, `${name} is not at the side`);
      const facing = new THREE.Vector3(0, 0, 1).applyEuler(info.group.rotation);
      assert.ok(facing.dot(front) < -0.8, `${name} faces the piece`);
      const step = info.group.userData.rig.step;
      assert.equal(Boolean(step), use !== "brew" && use !== "peek", `${name}: a step where one is too short`);
      if (!step) continue;
      info.group.updateMatrixWorld(true);
      const cabinet = (piece.userData.contacts.front ?? 0.2) * piece.scale.z;
      for (const mesh of step.children) {
        const box = mesh.geometry.parameters;
        for (const x of [-1, 1]) for (const z of [-1, 1]) {
          const corner = world(mesh, [x * box.width / 2, 0, z * box.depth / 2]);
          assert.ok(ahead(corner) > cabinet, `${name}: the step is clear of the piece`);
        }
      }
      assert.ok(Math.abs(world(step, [0, -0.02 - info.group.userData.rig.lift, 0]).y - 0.0) < 0.06, `${name}: the step stands on the floor`);
      ctx.residentGroups.clear();
    }
  }
});

test("the pan stays on the hob and the plate in the sink", () => {
  for (const rotation of [0, 90, 180, 270]) {
    for (const [kind, use, contact] of [["kitchen_counter", "cook", "induction"], ["induction", "cook", "induction"]]) {
      const { piece, send } = scene(kind, rotation);
      const info = send(use);
      const zone = piece.userData.contacts[contact];
      cycle(info, piece, (rig, time) => {
        const hob = Array.isArray(zone) ? world(piece, zone) : world(zone.model, zone.at);
        const pan = world(rig.prop);
        assert.ok(flat(pan, hob) < 0.05, `${kind} ${rotation} @${time.toFixed(1)}: pan off the zone by ${flat(pan, hob).toFixed(2)}`);
        assert.ok(pan.y - hob.y > 0 && pan.y - hob.y < 0.12, `${kind} ${rotation}: pan height ${(pan.y - hob.y).toFixed(2)}`);
        const handle = world(rig.prop, rig.prop.userData.contacts.handle);
        assert.ok(world(rig.hands[0]).distanceTo(handle) < 0.07, `${kind} ${rotation} @${time.toFixed(1)}: hand ${world(rig.hands[0]).distanceTo(handle).toFixed(2)} from the handle`);
      });
    }
    const { piece, send } = scene("kitchen_counter", rotation);
    const info = send("dishes");
    const sink = world(piece, piece.userData.contacts.sink);
    let scrubbed = 0;
    cycle(info, piece, (rig, time) => {
      const t = (time % 6);
      if (t > 4.2) return; // on the way to the drainer and back
      const plate = world(rig.prop);
      assert.ok(flat(plate, sink) < 0.08 && plate.y - sink.y < 0.14 && plate.y > sink.y, `${rotation} @${time.toFixed(1)}: plate out of the sink`);
      if (t > 0.5 && t < 2.3) {
        scrubbed = Math.max(scrubbed, world(rig.hands[1]).distanceTo(world(rig.prop.userData.sponge)));
        assert.ok(flat(world(rig.hands[1]), sink) < 0.2, `${rotation}: scrubbing hand out of the sink`);
      }
    });
    assert.ok(scrubbed < 0.09, `${rotation}: the hand holds the sponge (${scrubbed.toFixed(2)})`);
  }
});

test("face and hands are washed at the basin", () => {
  for (const rotation of [0, 90, 180, 270]) for (const use of ["face", "hands"]) {
    const { piece, send } = scene("washbasin", rotation);
    const info = send(use);
    const basin = world(piece, piece.userData.contacts.basin);
    cycle(info, piece, (rig, time) => {
      const t = time % 6;
      // Face washing carries the water up to the face; the rest of the time the hands are in the bowl.
      if (use === "face" && t > 0.6 && t < 5.4) return;
      for (const hand of [0, 1]) {
        const at = world(rig.hands[hand]);
        assert.ok(flat(at, basin) < 0.13 && Math.abs(at.y - basin.y) < 0.1,
          `${use} ${rotation} @${time.toFixed(1)}: hand ${flat(at, basin).toFixed(2)} from the basin, ${(at.y - basin.y).toFixed(2)} above`);
      }
    });
  }
});

test("Mori and the robot work at the same places", () => {
  for (const kind of ["mori", "robot"]) {
    const { piece, send, ahead } = scene("kitchen_counter", 90);
    const info = send("cook", kind);
    assert.ok(ahead(info.group.position) > 0.15, kind);
    applyCharacterMotion(info.group.userData.rig, { activity: "cook", motion: false, furniture: piece });
    info.group.updateMatrixWorld(true);
    assert.ok(flat(world(info.group.userData.rig.prop), world(piece, piece.userData.contacts.induction)) < 0.05, `${kind}: pan on the hob`);
  }
});

test("a front that is walled off leaves them on the free floor, without a step", () => {
  // Turned to the south wall of its room, the counter has no room before it.
  const { piece, send } = scene("kitchen_counter", 0, { x: 50, y: 95 });
  const info = send("cook");
  assert.equal(info.walk, null);
  assert.ok(info.group.position.z <= 2 - 0.1, `inside the room: ${info.group.position.z.toFixed(2)}`);
  assert.ok(!info.group.userData.rig.step && !info.furnitureId);
  assert.ok(flat(info.group.position, piece.position) > 0.2, "not inside the counter");
});
