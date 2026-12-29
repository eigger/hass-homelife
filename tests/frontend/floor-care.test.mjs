// Floor cleaning (MOT-13): the tool goes by the room, the stand is empty while its tool is out,
// the head stays on the floor, and whoever cleans on the spot turns to where there is floor.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { cleaningTool, sweepFacing } from "../../custom_components/homelife/frontend/scene/floor-care.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = () => new THREE.MeshStandardMaterial();
  Object.assign(ctx, {
    kit: { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), matStainless: mat(), matWallCap: mat(), matGlass: mat(), texBlob: new THREE.Texture() },
    pool, quality: "balanced", sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials,
    practicalRequests: [], animatedTails: [], houseRoot: new THREE.Group(), residentRoot: new THREE.Group(),
    furnitureGroups: new Map(), residentGroups: new Map(),
  });
  return ctx;
}

function cleaner(tool, kind = "person_casual", in_yard = false) {
  const ctx = context();
  const { group } = ctx._buildCharacterGroup(kind, "#6c92b8", 0, 0, false);
  ctx.residentRoot.add(group);
  addChoreProp(group, { activity: "sweep", id: "a", tool, in_yard }, ctx);
  const rig = group.userData.rig;
  const show = (time, options = {}) => {
    applyCharacterMotion(rig, { activity: "sweep", motion: time !== null, time: time ?? 0, ...options });
    ctx.residentRoot.updateMatrixWorld(true);
  };
  return { group, rig, show };
}

test("yard brushing sweeps leaves away, holds still with reduced motion and hides while walking", () => {
  for (const kind of ["person_casual", "mori", "robot"]) {
    const { rig, show } = cleaner("brush", kind, true);
    assert.ok(rig.prop.getObjectByName("broom-straw"));
    const leaves = rig.yardLeaves;
    assert.ok(leaves, kind);
    show(0);
    assert.equal(leaves.visible, true);
    const before = leaves.children.map(leaf => leaf.scale.x);
    show(3);
    assert.ok(leaves.children.some((leaf, i) => leaf.scale.x < before[i]), kind);
    show(null);
    const still = leaves.children.map(leaf => leaf.position.toArray());
    applyCharacterMotion(rig, { activity: "sweep", motion: false, time: 20 });
    assert.deepEqual(leaves.children.map(leaf => leaf.position.toArray()), still);
    show(1, { walking: true });
    assert.equal(leaves.visible, false);
    show(1, { activity: "rest" });
    assert.equal(leaves.visible, false);
  }
  assert.equal(cleaner("brush").rig.yardLeaves, undefined);
  assert.equal(cleaner("brush").rig.prop.getObjectByName("broom-straw"), undefined);
  assert.equal(cleaner("vacuum", "person_casual", true).rig.yardLeaves, undefined);
});

// The lowest point of the floor head, whatever the kind of body.
function headBottom(rig, group) {
  const head = rig.prop.userData.parts?.head ?? rig.prop.children[0].children[0];
  return new THREE.Box3().setFromObject(head, true).min.y - group.position.y;
}

test("dry rooms are vacuumed, wet and outdoor floors are brushed", () => {
  for (const kind of ["living", "bedroom", "kitchen", "hallway", undefined]) assert.equal(cleaningTool(kind), "vacuum", kind);
  for (const kind of ["bathroom", "yard"]) assert.equal(cleaningTool(kind), "brush", kind);
});

test("every kind gets the tool asked for and its head stays on the floor", () => {
  for (const kind of ["person_casual", "person_cozy", "mori", "robot"]) {
    for (const tool of ["vacuum", "brush"]) {
      const { group, rig, show } = cleaner(tool, kind);
      assert.equal(rig.prop.userData.tool, tool);
      for (const time of [null, 0, 0.6, 1.2, 2.4, 3.6, 4.8, 5.4, 6.6, 9]) {
        show(time);
        const bottom = headBottom(rig, group);
        assert.ok(rig.prop.visible && Math.abs(bottom) < 0.004, `${kind} ${tool} at ${time}: ${bottom}`);
      }
    }
  }
});

test("the vacuum is pushed and pulled with stepping feet, turns to the next strip and keeps to the floor there is", () => {
  const { rig, show } = cleaner("vacuum");
  const head = rig.prop.userData.parts.head;
  const seen = [];
  let last = null;
  for (let time = 0; time <= 12; time += 1 / 30) {
    show(time);
    const now = head.position.clone();
    if (last) assert.ok(now.distanceTo(last) < 0.012, `jumps at ${time}`);
    last = now;
    seen.push({ x: now.x, z: now.z, body: rig.pelvis.position.z });
  }
  const range = (key) => Math.max(...seen.map((s) => s[key])) - Math.min(...seen.map((s) => s[key]));
  assert.ok(range("z") > 0.06, "pushed and pulled");
  assert.ok(range("x") > 0.05, "on to the next strip");
  assert.ok(range("body") > 0.026, "far enough for a step");
  rig.sweepReach = 0.15;
  for (let time = 0; time <= 6; time += 0.2) {
    show(time);
    assert.ok(head.position.z <= 0.15 + 1e-9, `into the wall at ${time}`);
  }
  // Without motion: one calm pose, the body over its feet.
  show(null);
  assert.equal(rig.pelvis.position.z, 0);
});

test("the robot's arm stays on the stick", () => {
  for (const tool of ["vacuum", "brush"]) {
    const { rig, show } = cleaner(tool, "robot");
    for (const time of [null, 1, 2.5, 4]) {
      show(time);
      const handle = rig.prop.children[0].children[1];
      const line = new THREE.Line3(handle.localToWorld(new THREE.Vector3()), handle.localToWorld(new THREE.Vector3(0, 0.25, 0)));
      const hand = rig.toolArm.localToWorld(new THREE.Vector3(0, -rig.handReach, 0));
      assert.ok(hand.distanceTo(line.closestPointToPoint(hand, true, new THREE.Vector3())) < 0.01, `${tool} at ${time}`);
    }
  }
});

test("the stand shows the tool of its room and is empty exactly while that tool is out", () => {
  for (const [kind, tool] of [["living", "vacuum"], ["bathroom", "brush"]]) {
    const ctx = context();
    ctx.spacesById = new Map([["room", { id: "room", kind }]]);
    const group = ctx._buildFurnitureItem(ctx.houseRoot, "vacuum_stand", 0, 0, 0.3, 0.24, true, false);
    ctx.furnitureGroups.set("stand", { group, roomId: "room" });
    const resident = { householdId: "stand", householdStep: null, walk: null };
    ctx.residentGroups.set("a", resident);
    const hung = () => group.userData.tool.filter((part) => part.visible).map((part) => part.name);
    for (const [step, walk, expected] of [
      [null, null, [tool]], ["take_tool", {}, [tool]], ["take_tool", null, []], ["clean_floor", null, []],
      ["clean_floor", {}, []], ["return_tool", {}, []], ["return_tool", null, [tool]], [null, null, [tool]],
    ]) {
      Object.assign(resident, { householdStep: step, walk });
      updateLeisureEffects(ctx, 0, false);
      assert.deepEqual(hung(), expected, `${kind} ${step} ${walk ? "walking" : ""}`);
    }
  }
});

test("one turns to where the head has floor in front", () => {
  const space = { id: "r", x: 0, y: 0, width: 3, height: 3 };
  const world = { furniture: [], furniture_sizes: {}, rotations: {} };
  const middle = { x: 1.5, y: 1.5 };
  const open = sweepFacing(world, space, middle, 0.4, "vacuum");
  assert.ok(open.yaw === 0.4 && open.clear > 0.49);
  // Facing a wall right ahead (yaw 0 is +y): turned away, with the whole stroke free.
  const near = { x: 1.5, y: 2.75 };
  const turned = sweepFacing(world, space, near, 0, "vacuum");
  assert.ok(turned.clear >= 0.45 && near.y + Math.cos(turned.yaw) * turned.clear < 2.9);
  // A cupboard in the way counts like a wall; a rug does not.
  const full = { ...world, furniture_sizes: { wardrobe: [30, 20], rug: [60, 60] },
    furniture: [{ id: "w", kind: "wardrobe", room_id: "r", x: 50, y: 70 }, { id: "g", kind: "rug", room_id: "r", x: 50, y: 30 }] };
  const around = sweepFacing(full, space, middle, 0, "vacuum");
  assert.ok(around.yaw !== 0 && around.clear >= 0.45);
});

test("the tool follows a cleaner from room to room, changed only when they set off", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  const spaces = [{ id: "bath", kind: "bathroom", x: 0, y: 0, width: 3, height: 3 }, { id: "hall", kind: "living", x: 3, y: 0, width: 3, height: 3 }];
  Object.assign(renderer, {
    kit: { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() },
    houseRoot: new THREE.Group(), residentRoot: new THREE.Group(), animatedTails: [],
    worldOrigin: { cx: 0, cz: 0 }, spacesById: new Map(spaces.map((space) => [space.id, space])),
    residentGroups: new Map(), residentVisuals: new Map(), sharedMaterials: new Set(), renderer: { shadowMap: {} },
  });
  const member = { id: "a", kind: "person_casual", activity: "sweep", current_room_id: "bath", x: 50, y: 50 };
  const room = { id: "bath", apartment: { residents: [member], spaces, doors: [{ rooms: ["bath", "hall"], x: 3, y: 1.5, axis: "vertical" }],
    furniture: [], furniture_sizes: {}, rotations: {} } };
  const info = () => { renderer.setResidents(room); return renderer.residentGroups.get("a"); };
  const rig = () => renderer.residentGroups.get("a").group.userData.rig;
  info();
  assert.equal(rig().prop.userData.tool, "brush");
  Object.assign(member, { current_room_id: "hall", x: 40 });
  const moved = info();
  assert.equal(rig().prop.userData.tool, "vacuum");
  assert.ok(moved.walk, "on the way there");
  applyCharacterMotion(rig(), { activity: "sweep", walking: true });
  assert.equal(rig().prop.visible, false);
});

test("Mori and the robot keep the head on the floor through the hops of a walk", () => {
  for (const kind of ["mori", "robot"]) {
    for (const tool of ["vacuum", "brush"]) {
      const { group, rig, show } = cleaner(tool, kind);
      const floor = group.position.y;
      for (let time = 0; time <= 3; time += 0.07) {
        group.position.y = floor + Math.abs(Math.sin(time * 9)) * 0.025;
        show(time, { walking: true, cleaning: true });
        const bottom = new THREE.Box3().setFromObject(rig.prop.children[0].children[0], true).min.y;
        assert.ok(rig.prop.visible && Math.abs(bottom - 0.02) < 0.004, `${kind} ${tool} at ${time}: ${bottom}`);
      }
    }
  }
});

test("on the spot Mori and the robot push and pull, the body with it, the tool clear of Mori's face", () => {
  for (const kind of ["mori", "robot"]) {
    for (const tool of ["vacuum", "brush"]) {
      const { group, rig, show } = cleaner(tool, kind);
      const head = rig.prop.children[0].children[0], handle = rig.prop.children[0].children[1];
      const z = [], body = [];
      for (let time = 0; time <= 4.8; time += 0.1) {
        show(time);
        z.push(group.worldToLocal(head.getWorldPosition(new THREE.Vector3())).z);
        body.push(rig.trunk ? rig.trunk.rotation.x : group.rotation.z);
        assert.ok(Math.abs(headBottom(rig, group)) < 0.004, `${kind} ${tool} floor at ${time}`);
        if (kind !== "mori") continue;
        // Every point of the stick stays outside the round body and face.
        for (let at = 0; at <= 0.235; at += 0.01) {
          const p = rig.trunk.worldToLocal(handle.localToWorld(new THREE.Vector3(0, at, 0)));
          assert.ok(Math.hypot(p.x / 0.145, (p.y - 0.14) / 0.157, p.z / 0.138) > 1, `${tool} into Mori at ${time}, ${at}`);
        }
      }
      assert.ok(Math.max(...z) - Math.min(...z) > 0.04, `${kind} ${tool} stroke`);
      assert.ok(Math.max(...body) - Math.min(...body) > 0.05, `${kind} ${tool} body`);
      show(null);
      const still = head.getWorldPosition(new THREE.Vector3());
      show(null, { phase: 2 });
      assert.ok(still.distanceTo(head.getWorldPosition(new THREE.Vector3())) < 1e-9, "calm without motion");
    }
  }
});
