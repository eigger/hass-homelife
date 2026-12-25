// MOT-08: the pan stays on the hob, the plate in the sink, the hands at the basin, and a turned
// piece is still used from its front.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { climbStep } from "../../custom_components/homelife/frontend/scene/work-stations.js";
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
  const plan = (use, kindOfBody = "person_casual", extra = {}) => {
    const member = { id: "p", kind: kindOfBody, color: "#fff", current_room_id: "b", x: at.x, y: at.y + SERVER_BELOW,
      ...(use === "rest" ? { activity: "rest", x: 20, y: 80 } : { furniture_id: "it", furniture_kind: kind, ...USE[use](kind) }), ...extra };
    ctx.setResidents({ id: "b", apartment: { ...world, residents: [member] } });
    return ctx.residentGroups.get("p");
  };
  return {
    ctx, piece, plan,
    // As `setRoom` does it, with a change of plan in the same update.
    redraw(use, kindOfBody = "person_casual", extra = {}, doors = world.doors) {
      const previous = ctx._holdResidents();
      disposeObjectTree(ctx.residentRoot, ctx.sharedMaterials, ctx.sharedGeometries);
      ctx.residentRoot.clear();
      ctx.residentVisuals.clear();
      ctx.residentGroups.clear();
      const member = { id: "p", kind: kindOfBody, color: "#fff", current_room_id: "b", x: at.x, y: at.y + SERVER_BELOW,
        ...(use === "rest" ? { activity: "rest", x: 20, y: 80 } : { furniture_id: "it", furniture_kind: kind, ...USE[use](kind) }), ...extra };
      ctx._returnResidents({ id: "b", apartment: { ...world, doors, residents: [member] } }, previous);
      return ctx.residentGroups.get("p");
    },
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
      // The fridge is looked into from beside the swing of its door, facing across its front (MOT-14).
      assert.ok(facing.dot(use === "peek" ? side : front) < -0.8, `${name} faces the piece`);
      const step = info.group.userData.rig.step;
      assert.equal(Boolean(step), use !== "peek", `${name}: a step where one is too short`);
      if (!step) continue;
      info.group.updateMatrixWorld(true);
      const cabinet = (piece.userData.contacts.front ?? 0.2) * piece.scale.z;
      // A table is open underneath, so a low step may stand under its rim (MOT-11).
      for (const mesh of kind === "coffee_machine" ? [] : step.children) {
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

test("a tossed egg stays over the pan and clear of the head", () => {
  const points = (root, stride) => {
    const out = [];
    root.traverse((node) => {
      if (!node.isMesh) return;
      const position = node.geometry.attributes.position;
      for (let i = 0; i < position.count; i += stride) out.push(node.localToWorld(new THREE.Vector3().fromBufferAttribute(position, i)));
    });
    return out;
  };
  for (const who of ["active", "casual", "classic", "cozy", "formal", "glasses", "maker", "relaxed"]) {
    const { piece, send } = scene("induction", 270);
    const info = send("cook", `person_${who}`);
    let closest = Infinity, rise = 0;
    cycle(info, piece, (rig) => {
      const { food } = rig.prop.userData;
      const head = points(rig.head, 4);
      for (const point of points(food, 3)) for (const other of head) closest = Math.min(closest, point.distanceTo(other));
      assert.ok(flat(world(food), world(rig.prop)) < 0.03, `${who}: the egg left the pan`);
      rise = Math.max(rise, food.position.y);
    });
    assert.ok(closest > 0.05, `${who}: the egg comes ${closest.toFixed(3)} from the head`);
    assert.ok(rise > 0.02, `${who}: still tossed`);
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

// One frame of the body as the render loop moves it.
function frame(ctx, motion = true) {
  const info = ctx.residentGroups.get("p");
  if (info.walk) {
    ctx.advanceResidentWalk(info, FRAME, motion);
    info.group.position.y = info.stepDown?.y ?? (info.walk ? 0.02 : info.group.position.y);
  } else if (info.arrivalPose) {
    const pose = info.arrivalPose, blend = ctx.settleResident(info, FRAME);
    info.group.position.y = pose.y + (info.baseY - pose.y) * blend;
    if (info.group.userData.rig.step) climbStep(info, pose, blend, ctx.worldOrigin);
    if (blend === 1) { info.arrivalPose = null; info.group.userData.rig.step?.position.set(0, 0, 0); }
  }
  return info;
}

// Above the floor there is a step under the body, and that step stands on the floor.
function supported(ctx, name) {
  const info = ctx.residentGroups.get("p"), y = info.group.position.y;
  if (y < 0.08) return;
  const step = info.stepDown?.step ?? info.group.userData.rig.step;
  assert.ok(step, `${name}: up at ${y.toFixed(2)} with no step`);
  info.group.updateMatrixWorld(true);
  step.updateWorldMatrix(true, true);
  const top = world(step.children[0]);
  assert.ok(flat(info.group.position, top) < 0.24, `${name}: up at ${y.toFixed(2)}, ${flat(info.group.position, top).toFixed(2)} off the step`);
}

function run(ctx, name, frames = 600) {
  for (let i = 0; i < frames; i++) {
    const info = frame(ctx);
    supported(ctx, name);
    if (!info.walk && !info.arrivalPose) return info;
  }
  return ctx.residentGroups.get("p");
}
const leftovers = (ctx) => ctx.residentRoot.children.filter((node) => node.userData.leftBehind).length;

test("leaving a step goes over its edge and down, and only then walks on", () => {
  for (const kindOfBody of ["person_casual", "mori", "robot"]) for (const extra of [{}, { color: "#123456" }]) {
    const { ctx, send, plan } = scene("kitchen_counter", 90);
    const up = send("cook", kindOfBody);
    assert.ok(up.group.position.y > 0.1, `${kindOfBody} is up on the step`);
    const stood = up.group.position.clone();
    plan("rest", kindOfBody, extra);
    const info = ctx.residentGroups.get("p");
    assert.ok(info.stepDown && leftovers(ctx) === 1, "the step stays behind");
    assert.ok(flat(info.group.position, stood) < 1e-6 && info.group.position.y === stood.y, "no jump on the first frame");
    const step = info.stepDown.step, at = step.position.clone();
    let last = stood.y;
    while (info.stepDown) {
      frame(ctx);
      supported(ctx, kindOfBody);
      assert.ok(step.position.equals(at), "the step does not move");
      assert.ok(Math.abs(info.group.position.y - last) < 0.08, `a jump of ${(last - info.group.position.y).toFixed(2)}`);
      last = info.group.position.y;
    }
    assert.ok(last < 0.05 && flat(info.group.position, stood) > 0.2, "down beside the step");
    assert.equal(leftovers(ctx), 0);
    run(ctx, kindOfBody);
    assert.equal(ctx.residentGroups.get("p").walk, null);
  }
});

test("a plan that changes on the way up or down leaves nobody in the air and no step behind", () => {
  for (const [first, second, wait] of [["rest", "cook", 5], ["rest", "dishes", 5], ["dishes", "cook", 5], ["cook", "dishes", 0]]) {
    const { ctx, send, plan } = scene("kitchen_counter", 180);
    send("cook");
    plan(first);
    for (let i = 0; i < wait; i++) { frame(ctx); supported(ctx, first); }
    plan(second);
    const info = run(ctx, `${first} then ${second}`);
    assert.equal(info.walk, null);
    assert.equal(leftovers(ctx), 0);
    assert.ok(info.group.userData.rig.step && info.group.position.y > 0.1, `${second}: up on a step again`);
  }
  // Called away while still climbing.
  const { ctx, send, plan } = scene("kitchen_counter", 0);
  send("cook");
  plan("rest");
  run(ctx, "down");
  const info = plan("cook");
  for (let i = 0; i < 600 && !(info.arrivalPose?.elapsed > 0.5); i++) frame(ctx);
  assert.ok(info.group.position.y > 0.08, "part way up");
  plan("rest");
  run(ctx, "called away climbing");
  assert.equal(leftovers(ctx), 0);
  assert.ok(ctx.residentGroups.get("p").group.position.y < 0.05);
});

test("a room drawn again as someone leaves a step, or on the way down, climbs down the same way", () => {
  for (const kindOfBody of ["person_casual", "mori", "robot"]) for (const wait of [0, 6]) {
    const way = (redrawn) => {
      const { ctx, send, plan, redraw } = scene("kitchen_counter", 90);
      send("cook", kindOfBody);
      if (wait) plan("rest", kindOfBody);
      for (let i = 0; i < wait; i++) frame(ctx);
      if (redrawn) redraw("rest", kindOfBody);
      else if (!wait) plan("rest", kindOfBody);
      const frames = [ctx.residentGroups.get("p").group.position.toArray()];
      for (let i = 0; i < 600 && ctx.residentGroups.get("p").walk; i++) {
        frames.push(frame(ctx).group.position.toArray());
        supported(ctx, kindOfBody);
      }
      assert.equal(leftovers(ctx), 0);
      return frames;
    };
    const plain = way(false), drawn = way(true), label = `${kindOfBody} after ${wait}`;
    assert.equal(drawn.length, plain.length, label);
    drawn.forEach((spot, i) => spot.forEach((value, at) => assert.ok(Math.abs(value - plain[i][at]) < 1e-6, `${label}, frame ${i}`)));
  }
  const { ctx, send, redraw } = scene("kitchen_counter", 90);
  const at = send("cook").group.position.clone(), info = redraw("cook");
  assert.ok(!info.walk && !info.stepDown && leftovers(ctx) === 0 && info.group.userData.rig.step, "stays up on a new step");
  assert.ok(info.group.position.distanceTo(at) < 1e-6);
});

test("drawn again with no way to walk where one is wanted, someone on a step is simply there", () => {
  const { ctx, send, redraw } = scene("kitchen_counter", 90);
  send("cook");
  const info = redraw("rest", "person_casual", { current_room_id: "a" }, []);
  assert.ok(!info.walk && !info.stepDown && info.currentRoomId === "a" && info.group.position.y < 0.05);
  assert.equal(leftovers(ctx), 0);
});

test("reduced motion just leaves the step", () => {
  const { ctx, send, plan } = scene("kitchen_counter");
  send("cook");
  const info = plan("rest");
  frame(ctx, false);
  assert.equal(info.stepDown, null);
  assert.equal(leftovers(ctx), 0);
});

test("a lid, a door or a lever is worked once a meal, and what came out stays", () => {
  for (const kind of ["rice_cooker", "microwave", "toaster"]) {
    const { piece, send } = scene(kind, 0);
    const info = send("cook");
    const rig = info.group.userData.rig;
    const { contacts, toast } = piece.userData;
    const { paddle, handFood } = rig.prop.userData;
    const moved = () => kind === "rice_cooker" ? contacts.rice_cooker.lid.rotation.x < -0.5
      : kind === "microwave" ? contacts.microwave.door.rotation.y < -0.5 : toast.visible && toast.position.y > toast.userData.restY + 0.04;
    let times = 0, was = false;
    for (let time = 100; time < 155; time += 0.05) {
      applyCharacterMotion(rig, { activity: "cook", motion: true, time, phase: 0, furniture: piece });
      info.group.updateMatrixWorld(true);
      if (moved() && !was) times++;
      was = moved();
      if (time < 107) continue;
      assert.ok(!moved() && rig.spine.rotation.x < 0.45, `${kind} ${time}`);
      // Both hands stay at the bowl or the plate.
      for (const hand of rig.hands) assert.ok(world(hand).distanceTo(world(rig.prop)) < 0.19, `${kind} ${time}`);
      if (paddle) assert.equal(paddle.visible, false);
      if (handFood) assert.ok(handFood.visible && handFood.scale.x === 1, `${kind} ${time}: the toast stays on the plate`);
    }
    // The door of the microwave opens to put in and again to take out.
    assert.equal(times, kind === "microwave" ? 2 : 1, kind);
  }
});

test("a redrawn house or a rebuilt resident goes on with the same meal", () => {
  const { piece, send, plan, redraw } = scene("rice_cooker", 0);
  let info = send("cook"), time = 100;
  const { lid } = piece.userData.contacts.rice_cooker;
  const run = (seconds) => {
    for (const until = time + seconds; time < until; time += 0.1) {
      applyCharacterMotion(info.group.userData.rig, { activity: "cook", motion: true, time, phase: 0, furniture: piece });
    }
  };
  run(10);
  for (const again of [() => plan("cook", "person_casual", { listening_to: "q" }), () => redraw("cook")]) {
    const before = info.group.userData.rig;
    info = again();
    assert.notEqual(info.group.userData.rig, before, "a new body");
    info.walk = info.arrivalPose = null;
    run(1);
    assert.ok(Math.abs(lid.rotation.x) < 1e-6);
  }
});

test("what was taken out stays during a greeting", () => {
  for (const kind of ["microwave", "toaster"]) {
    const { piece, send } = scene(kind, 0);
    const info = send("cook");
    const rig = info.group.userData.rig;
    const { handFood, cloth } = rig.prop.userData;
    const frame = (time, reaction) => applyCharacterMotion(rig, { activity: "cook", motion: true, time, phase: 0, reaction, furniture: piece });
    for (let time = 100; time < 110; time += 0.1) frame(time);
    const food = () => rig.prop.children.filter((one) => one !== cloth && one.visible).length;
    const before = food();
    for (let time = 110; time < 116; time += 0.1) {
      frame(time, "greet");
      assert.ok(rig.prop.visible && !cloth.visible && food() === before, `${kind} ${time}`);
      if (handFood) assert.ok(handFood.visible);
    }
  }
});

test("a greeting while the toast is on its way puts the tongs by and leaves the bread in one place", () => {
  for (const at of [1, 2.4, 3.2, 4.2]) {
    const { ctx, piece, send } = scene("toaster", 0);
    const info = send("cook");
    const rig = info.group.userData.rig;
    const { handFood, tongs } = rig.prop.userData;
    const frame = (time, reaction) => {
      applyCharacterMotion(rig, { activity: "cook", motion: true, time, phase: 0, reaction, furniture: piece });
      updateLeisureEffects(ctx, time);
    };
    for (let step = 0; step <= at * 20; step++) frame(100 + step / 20);
    frame(100 + at + 0.05, "greet");
    assert.ok(!tongs.visible && handFood.position.length() === 0, `${at}`);
    assert.equal(piece.userData.toast.visible, !handFood.visible, `${at}: one piece of bread`);
  }
});

test("a rebuild or a redraw around a greeting keeps what was taken out", () => {
  for (const kind of ["rice_cooker", "toaster"]) {
    // The greeting is under way, or starts with the same snapshot as the rebuild.
    for (const under of [true, false]) {
      const { piece, send, plan, redraw } = scene(kind, 0);
      let info = send("cook");
      const frame = (time, reaction) => applyCharacterMotion(info.group.userData.rig, { activity: "cook", motion: true, time, phase: 0, reaction, furniture: piece });
      for (let step = 0; step <= 200; step++) frame(100 + step / 20);
      if (under) frame(111, "greet");
      for (const again of [() => plan("cook", "person_casual", { listening_to: "q" }), () => redraw("cook")]) {
        info = again();
        frame(112, "greet");
        const { paddle, handFood } = info.group.userData.rig.prop.userData;
        if (paddle) assert.equal(paddle.visible, false, `${kind} ${under}`);
        if (handFood) assert.ok(handFood.visible, `${kind} ${under}`);
        if (!under) frame(112.05);
      }
    }
  }
});
