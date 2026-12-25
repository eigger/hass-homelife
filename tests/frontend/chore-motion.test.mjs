// Chores, hobbies, exercise and parcels (ACT-24..36): the hands stay on what they use, the furniture
// answers them on the same clock, and nothing is left over after two cycles or an interruption.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { blendPose } from "../../custom_components/homelife/frontend/scene/pose-blend.js";
import { equipPlayer } from "../../custom_components/homelife/frontend/scene/projects.js";
import { animateParcel, syncParcel } from "../../custom_components/homelife/frontend/scene/parcel.js";
import { humanBodyOps, humanHeadOps, humanPalette } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { fieldOf } from "../../custom_components/homelife/frontend/scene/sdf-mesh.js";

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

// activity: [furniture kind, width, depth, the server's step fields]
const h = (kind, w, d, step) => [kind, w, d, { householdStep: step, householdId: "item" }];
const WORK = {
  sweep: [], household_load: h("washer", 0.6, 0.58, "load"), household_hang: h("drying_rack", 0.6, 0.33, "hang"),
  household_fold: h("drying_rack", 0.6, 0.33, "fold"), household_water: h("planter_box", 0.6, 0.4, "water"),
  water_plant: ["plant", 0.5, 0.5], refill_bowl: ["pet_bowl", 0.33, 0.26], household_feed_fish: h("aquarium", 0.6, 0.33, "feed_fish"),
  household_paint: h("easel", 0.46, 0.33, "paint"), household_piano: h("piano", 0.66, 0.33, "piano"),
  household_guitar: h("guitar", 0.33, 0.33, "guitar"), exercise_lift: ["dumbbells", 0.4, 0.4], exercise_rest: ["exercise_mat", 0.6, 0.4],
  load_dishwasher: ["dishwasher", 0.6, 0.6], unload_dishes: ["dishwasher", 0.6, 0.6], unload_laundry: ["washer", 0.6, 0.58],
  admire: ["desk", 0.9, 0.54], household_admire: h("easel", 0.42, 0.3, "admire"), household_fish: h("aquarium", 0.54, 0.3, "fish"),
  check_mail: ["mailbox", 0.3, 0.3], check_batteries: ["battery_box", 0.36, 0.3], household_collect: h("laundry_basket", 0.3, 0.3, "collect"),
  household_choose_outfit: h("wardrobe", 0.54, 0.36, "choose_outfit"), household_clean_tank: h("aquarium", 0.54, 0.3, "clean_tank"),
  household_shoes: h("shoe_cabinet", 0.46, 0.26, "shoes"), household_bag: h("trash_bin", 0.26, 0.26, "bag"),
};

function working(activity, { id = "p2", kind = "person_casual", tool } = {}) {
  const ctx = context();
  const [furniture, w, d, steps = {}] = WORK[activity] ?? [];
  const sitting = activity === "exercise_rest";
  const { group } = ctx._buildCharacterGroup(kind, "#6c92b8", 0, 0, sitting);
  ctx.residentRoot.add(group);
  let station = null;
  if (furniture) {
    station = ctx._buildFurnitureItem(ctx.houseRoot, furniture, 0, 0, w, d, true, false);
    ctx.furnitureGroups.set("item", { group: station });
    // Plates are handled from beside the dishwasher's door (characters.js).
    const at = station.userData.sideAnchor ?? station.userData.residentAnchor ?? { x: 0, z: 0.48, yaw: Math.PI };
    group.position.set(at.x * station.scale.x, 0, at.z * station.scale.z);
    group.rotation.y = at.yaw;
  }
  addChoreProp(group, { activity, id, tool }, ctx);
  const rig = group.userData.rig;
  if (rig.lift) group.position.y = rig.lift;
  const info = { group, activity, furnitureId: station ? "item" : null, idlePhase: 0, sitting, walk: null, ...steps };
  ctx.residentGroups.set(id, info);
  const show = (time, options = {}) => {
    const motion = time !== null;
    info.walk = options.walking ? {} : null;
    applyCharacterMotion(rig, { activity, sitting, motion, time: time ?? 0, furniture: info.walk || !station?.userData.contacts ? null : station, ...options });
    updateLeisureEffects(ctx, time ?? 0, motion);
    ctx.houseRoot.updateMatrixWorld(true);
    ctx.residentRoot.updateMatrixWorld(true);
  };
  return { ctx, group, rig, station, info, show, data: rig.prop?.userData, parts: rig.prop?.userData.parts, contacts: station?.userData.contacts };
}

// Resident units, whatever the resident's scale.
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const gap = (rig, hand, node, point) => at(rig.hands[hand]).distanceTo(at(node, point)) / rig.root.scale.y;
const steps = (from, to, by = 0.1) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);

// [hand, part, contact, first second, last second]
const GRIPS = {
  sweep: [[0, "handle", (c, p) => [0, p.userData.held[0], 0], 0, 6], [1, "handle", (c, p) => [0, p.userData.held[1], 0], 0, 6]],
  household_load: [[1, "first", (c) => c.grip, 1.1, 1.85], [1, "second", (c) => c.grip, 2.85, 3.6]],
  household_hang: [[0, "cloth0", (c) => c.corners[0], 1.4, 3.85], [1, "cloth0", (c) => c.corners[1], 0.5, 3.85]],
  household_fold: [[0, "cloth", (c) => c.corners[0], 2.2, 3.6], [1, "cloth", (c) => c.corners[1], 3, 4.2]],
  household_water: [[1, "can", (c) => c.grip, 0, 6]], water_plant: [[1, "can", (c) => c.grip, 0, 6]],
  refill_bowl: [[0, "bag", (c) => c.sides[0], 0, 6], [1, "bag", (c) => c.sides[1], 1.2, 4.6]],
  household_feed_fish: [[0, "can", (c) => c.grip, 0, 6]],
  household_paint: [[0, "palette", (c) => c.grip, 0, 6], [1, "brush", (c) => c.grip, 0, 6]],
  exercise_rest: [[1, "towel", (c) => c.grip, 0, 6]],
  load_dishwasher: [[0, "plate", () => [0, 0, -0.046], 1.9, 2.4], [1, "plate", () => [0, 0, 0.046], 3.3, 3.75]],
  unload_dishes: [[0, "plate", () => [0, 0, -0.046], 1.9, 2.4], [1, "plate", () => [0, 0, 0.046], 3.3, 3.75]],
  unload_laundry: [[1, "first", (c) => c.grip, 1.4, 2], [1, "second", (c) => c.grip, 3.15, 3.75]],
  check_mail: [[1, "letter", (c) => c.grips[1], 1.85, 6], [0, "letter", (c) => c.grips[0], 2.95, 4]],
  check_batteries: [[1, "cell", (c) => c.grip, 1.7, 4]],
  household_collect: [[0, "bundle", (c) => c.grips[0], 1.9, 6], [1, "bundle", (c) => c.grips[1], 1.9, 6]],
  household_choose_outfit: [[0, "left", (c) => c.grip, 1.5, 6], [1, "right", (c) => c.grip, 1.5, 6]],
  household_clean_tank: [[1, "sponge", (c) => c.grip, 0, 6]],
  household_shoes: [[0, "left", (c) => c.grip, 0.35, 1.1], [1, "right", (c) => c.grip, 2.35, 3.1]],
  household_bag: [[1, "bag", (c) => c.neck, 0, 6]],
};

test("hands stay on what they hold for two cycles", () => {
  const report = [];
  for (const [activity, grips] of Object.entries(GRIPS)) {
    for (const tool of activity === "sweep" ? ["vacuum", "brush"] : [undefined]) {
      const id = tool ?? "p2";
      const { rig, parts, show } = working(activity, { tool });
      const worst = grips.map(() => 0);
      const when = grips.map(() => 0);
      for (const time of steps(0, 12)) {
        show(time);
        if (time > 6 && ["household_shoes", "household_hang", "household_choose_outfit", "unload_laundry"].includes(activity)) break;
        if (time > 11.95) break;
        grips.forEach(([hand, part, point, start, end], i) => {
          const t = time % 6;
          if (t < start || t > end) return;
          assert.ok(parts[part].visible, `${activity}: ${part} at ${time.toFixed(1)}`);
          const now = gap(rig, hand, parts[part], point(parts[part].userData.contacts, parts[part]));
          if (now > worst[i]) { worst[i] = now; when[i] = time; }
        });
      }
      report.push(...grips.map(([hand, part], i) => [`${activity} ${id} hand ${hand} on ${part}`, worst[i], when[i]]));
    }
  }
  if (process.env.SHOW_GAPS) for (const [name, value, when] of report) console.log(name, value.toFixed(4), when.toFixed(1));
  for (const [name, value, when] of report) assert.ok(value < 0.014, `${name}: gap ${value} at ${when}`);
});

test("pieces stay out of the head and the body, and feet stay on the floor", () => {
  const palette = humanPalette("person_casual", "#6c92b8", null);
  const head = fieldOf(humanHeadOps(palette.skin));
  const ops = humanBodyOps("person_casual", palette);
  const torso = fieldOf(ops.filter((op) => op.group === ops[0].group));
  const v = new THREE.Vector3(), p = new THREE.Vector3();
  const report = new Map();
  const note = (name, depth) => { if (depth > (report.get(name) ?? -1)) report.set(name, depth); };
  for (const activity of Object.keys(WORK)) {
    for (const tool of activity === "sweep" ? ["vacuum", "brush"] : [undefined]) {
      const id = tool ?? "p2";
      const { rig, group, show } = working(activity, { tool });
      const body = group.children.find((child) => child.isSkinnedMesh);
      for (const time of steps(0, 6, 0.3)) {
        show(time);
        if (activity !== "exercise_rest" && activity !== "household_shoes") {
          let low = Infinity;
          for (let i = 0; i < body.geometry.attributes.position.count; i += 3) low = Math.min(low, body.getVertexPosition(i, v).y);
          note(`${activity}: feet off the floor`, Math.abs(low) - 0.01);
        }
        rig.prop?.traverseVisible((mesh) => {
          if (!mesh.isMesh) return;
          let part = mesh;
          while (part.parent !== rig.prop) part = part.parent;
          const name = `${activity} ${id}: ${part.name || "bits"}`;
          const positions = mesh.geometry.attributes.position;
          for (let i = 0; i < positions.count; i += 2) {
            const point = mesh.localToWorld(v.fromBufferAttribute(positions, i));
            rig.head.worldToLocal(p.copy(point));
            note(`${name} in the head`, -head(p.x, p.y, p.z));
            rig.spine.worldToLocal(p.copy(point));
            p.y += 0.19;
            if (p.y < 0.19) { rig.pelvis.worldToLocal(p.copy(point)); p.y += rig.pelvisY; }
            note(`${name} in the body`, -torso(p.x, p.y, p.z));
          }
        });
      }
    }
  }
  if (process.env.SHOW_GAPS) for (const [name, depth] of report) if (depth > 0) console.log(name, depth.toFixed(4));
  for (const [name, depth] of report) assert.ok(depth < 0.013, `${name}: ${depth}`);
});

const visibleParts = (parts) => Object.entries(parts).filter(([, part]) => part.visible).map(([name]) => name);

test("a resident works from the side of the rack with either camera direction", () => {
  for (const turn of [-Math.PI / 6, Math.PI / 6]) {
    const { rig, group, parts, show } = working("household_hang");
    group.rotation.y += turn;
    rig.workTurn = turn;
    for (const time of steps(1.4, 3.8)) {
      show(time);
      for (const hand of [0, 1]) {
        const off = gap(rig, hand, parts.cloth0, parts.cloth0.userData.contacts.corners[hand]);
        assert.ok(off < 0.035, `side ${turn} hand ${hand} at ${time.toFixed(1)}: ${off}`);
      }
    }
  }
});

test("the washer door follows the hands and shuts when its user leaves", () => {
  const { ctx, rig, contacts, parts, show } = working("household_load");
  const { door, pile, knob } = contacts.washer;
  show(0.02);
  assert.ok(door.rotation.y < 0.05 && !pile.visible);
  show(0.25);
  assert.ok(gap(rig, 1, door, knob) < 0.05, "the right hand pulls the knob");
  for (const time of [1.5, 3.3]) {
    show(time);
    assert.ok(door.rotation.y > 1.8, "open while clothes go in");
  }
  assert.ok(pile.visible);
  show(5);
  assert.ok(gap(rig, 0, door, knob) < 0.09, "the left hand pushes it shut");
  show(5.8);
  assert.ok(door.rotation.y < 0.05);
  show(8.5);
  assert.ok(door.rotation.y > 1.8, "the next load opens it again");
  // Carrying the basket away.
  show(8.6, { walking: true });
  assert.deepEqual(visibleParts(parts), ["basket"]);
  assert.ok(rig.prop.visible && door.rotation.y === 0 && !pile.visible);
  for (const hand of [0, 1]) assert.ok(gap(rig, hand, parts.basket, parts.basket.userData.contacts.rims[hand]) < 0.02);
  ctx.residentGroups.clear();
  updateLeisureEffects(ctx, 9, true);
  assert.equal(door.rotation.y, 0);
});

test("plates go into the dishwasher and out of it one by one, over an open door", () => {
  for (const [activity, first, last] of [["load_dishwasher", 0, 4], ["unload_dishes", 4, 0]]) {
    const { ctx, rig, contacts, parts, data, show } = working(activity);
    const { door, rack, rim, handle, plates, slots } = contacts.dishes;
    const inRack = () => plates.filter((plate) => plate.visible).length;
    const seen = [];
    let worst = 0;
    show(0);
    for (const time of steps(0.05, 11.95, 0.05)) {
      show(time);
      seen.push(inRack());
      // No pile in the hand any more: the crate's walls hide what waits there (MOT-11).
      assert.ok(!parts.pile.visible && parts.crate.visible, `${activity}: the crate at ${time.toFixed(2)}`);
      if (parts.plate.visible || rack.position.z > contacts.dishes.in + 0.01) assert.ok(door.rotation.x > 1.4, `${activity}: open at ${time.toFixed(2)}`);
      // Where the hand lets go of a plate, or takes it, the rack has its place.
      const t = time % 6, edge = first < last ? [2.43, 3.78] : [1.92, 3.27];
      if (parts.plate.visible && edge.some((when) => Math.abs(t - when) < 0.03)) {
        worst = Math.max(worst, at(parts.plate).distanceTo(at(rack, slots[inRack()])) / rig.root.scale.y);
      }
    }
    if (process.env.SHOW_GAPS) console.log(activity, "slot", worst.toFixed(4));
    assert.ok(worst < 0.03, `${activity}: plate to slot ${worst}`);
    assert.deepEqual([...new Set(seen)], first < last ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0]);
    show(0.5);
    assert.ok(gap(rig, 1, door, handle) < 0.04, `handle ${gap(rig, 1, door, handle)}`);
    show(0.9);
    assert.ok(gap(rig, 1, door, handle) < 0.05, `handle down ${gap(rig, 1, door, handle)}`);
    show(1.3);
    assert.ok(gap(rig, 1, rack, rim) < 0.05, `rim ${gap(rig, 1, rack, rim)}`);
    show(2);
    show(5.9);
    assert.ok(door.rotation.x < 0.01 && !rack.visible, "shut at the end");
    show(2);
    ctx.residentGroups.clear();
    updateLeisureEffects(ctx, 3, true);
    assert.ok(door.rotation.x === 0 && !rack.visible && inRack() === 0, "shut when its user is gone");
  }
});

test("a running machine is never opened by hand", () => {
  for (const activity of ["load_dishwasher", "unload_dishes", "unload_laundry"]) {
    const { contacts, show } = working(activity);
    const machine = contacts.dishes ?? contacts.washer;
    machine.load.visible = true;
    for (const time of steps(0, 6)) {
      show(time);
      assert.ok(machine.door.rotation.x === 0 && machine.door.rotation.y === 0, `${activity} at ${time}`);
    }
    machine.load.visible = false;
    show(3);
    assert.ok(machine.door.rotation.x + machine.door.rotation.y > 1.4, activity);
  }
});

test("a machine that starts while its door is open is shut again", () => {
  for (const activity of ["load_dishwasher", "unload_dishes", "unload_laundry"]) {
    // With and without motion: the still pose holds the door open as well.
    for (const time of [3, null]) {
      const { contacts, show } = working(activity);
      const machine = contacts.dishes ?? contacts.washer;
      show(0);
      show(time);
      assert.ok(machine.door.rotation.x + machine.door.rotation.y > 1.4, `${activity} open at ${time}`);
      machine.load.visible = true;
      show(time);
      assert.ok(machine.door.rotation.x === 0 && machine.door.rotation.y === 0, `${activity} shut at ${time}`);
      assert.ok(!(machine.rack ?? machine.pile).visible, `${activity} put away at ${time}`);
    }
  }
});

test("clothes leave the washer for the basket and the drum empties", () => {
  const { ctx, contacts, data, show } = working("unload_laundry");
  const { door, pile } = contacts.washer;
  const count = (list) => list.filter((cloth) => cloth.visible).length;
  const drum = [], heap = [];
  show(0);
  for (const time of steps(0.9, 4.5, 0.05)) { show(time); drum.push(count(pile.children)); heap.push(count(data.heap)); assert.ok(door.rotation.y > 1.4); }
  assert.deepEqual([...new Set(drum)], [3, 1, 0]);
  assert.deepEqual([...new Set(heap)], [0, 1, 3]);
  show(8);
  assert.equal(count(data.heap), 3, "the basket stays full");
  assert.ok(door.rotation.y < 0.01 && !pile.visible, "and the door shut");
  ctx.residentGroups.clear();
  updateLeisureEffects(ctx, 9, true);
  assert.ok(door.rotation.y === 0 && !pile.visible && count(pile.children) === 3);
});

test("a watcher bends to the glass, follows the drum and leaves the machine alone", () => {
  for (const kind of ["washer", "dryer", "dishwasher"]) {
    WORK.watch_machine = [kind, 0.6, 0.58];
    const { rig, contacts, show } = working("watch_machine");
    delete WORK.watch_machine;
    const yaws = [], bends = [];
    for (const time of steps(0, 6)) { show(time); yaws.push(rig.head.rotation.y); bends.push(rig.spine.rotation.x); }
    assert.ok(Math.max(...yaws) - Math.min(...yaws) > 0.25 && Math.max(...bends) - Math.min(...bends) > 0.1 && Math.min(...bends) > 0.3, kind);
    show(4.2);
    assert.ok(rig.hands[1].getWorldPosition(new THREE.Vector3()).distanceTo(at(rig.head)) / rig.root.scale.y < 0.16, `${kind} hand at the brow`);
    const machine = contacts.dishes ?? contacts.washer;
    if (machine) assert.ok(machine.door.rotation.x === 0 && machine.door.rotation.y === 0);
  }
});

test("appliance work moves smoothly", () => {
  for (const activity of ["load_dishwasher", "unload_dishes", "unload_laundry"]) {
    const { rig, show } = working(activity);
    const joints = () => [rig.head, rig.spine, ...rig.arms, ...rig.elbows].flatMap(({ quaternion }) => [quaternion.clone()]);
    show(0);
    let previous = joints(), worst = 0, when = 0;
    for (let time = 1 / 60; time < 12; time += 1 / 60) {
      show(time);
      const now = joints();
      now.forEach((q, i) => { const d = q.angleTo(previous[i]) / (i ? 1 : 0.35); if (d > worst) { worst = d; when = time; } });
      previous = now;
    }
    if (process.env.SHOW_GAPS) console.log(activity, "step", worst.toFixed(3), when.toFixed(2));
    assert.ok(worst < 0.8, `${activity} ${worst} at ${when}`);
  }
});

test("work with an end is done once on arrival, and the hands stay empty for the rest of the turn", () => {
  const LASTS = { load_dishwasher: 12, unload_dishes: 12, unload_laundry: 6, household_load: 12, check_batteries: 18, household_fold: 24 };
  for (const [activity, seconds] of Object.entries(LASTS)) {
    const { rig, station, contacts, parts, show } = working(activity);
    const machine = contacts.dishes ?? contacts.washer;
    const open = () => (machine ? Math.abs(machine.door.rotation.x) + Math.abs(machine.door.rotation.y) > 0.05
      : contacts.battery ? contacts.battery.drawer.position.z > contacts.battery.in + 0.005 : parts.cloth?.visible);
    // The walk there takes as long as it takes: the work starts from the beginning when it is over.
    for (const time of steps(100, 104.3)) show(time, { walking: true });
    let opened = 0, was = false;
    let previous = null, worst = 0;
    for (const time of steps(104.4, 155, 1 / 30)) {
      show(time);
      const now = open();
      if (now && !was) opened++;
      was = now;
      if (time - 104.4 > seconds + 0.05) {
        assert.ok(!now, `${activity} is over at ${(time - 104.4).toFixed(1)}`);
        for (const [name, piece] of Object.entries(parts)) assert.equal(piece.visible, name === "basket" || name === "stack", `${activity} ${name}`);
      }
      const joints = [rig.head, rig.spine, ...rig.arms].map(({ quaternion }) => quaternion.clone());
      if (previous) joints.forEach((q, i) => { worst = Math.max(worst, q.angleTo(previous[i]) / (i ? 1 : 0.5)); });
      previous = joints;
    }
    assert.equal(opened, Math.round(seconds / 6), `${activity}: rounds`);
    assert.ok(worst < 1.2, `${activity} moves smoothly: ${worst}`);
    assert.ok(station);
  }
});

// ------------------------------------------------------------------ ACT-60..66
const middle = (node) => new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3());
const near = (name, distance, limit) => {
  if (process.env.SHOW_GAPS) console.log("near", name, distance.toFixed(4));
  assert.ok(distance < limit, `${name}: ${distance}`);
};
const units = (rig, p, q) => p.distanceTo(q) / rig.root.scale.y;

test("the mailbox opens once, hands over its letter and shuts, then the letter is read", () => {
  const { ctx, rig, contacts, parts, show } = working("check_mail");
  const { door, letter, front, slot, knob } = contacts.mailbox;
  assert.ok(rig.stool && rig.lift > 0.1);
  show(0.02);
  assert.ok(door.rotation.y < 0.05 && !letter.visible && !parts.letter.visible);
  show(0.29);
  near("mailbox knob", gap(rig, 1, door, knob), 0.03);
  show(1.6);
  assert.ok(door.rotation.y > 1.8 && letter.visible && !parts.letter.visible, "the letter is seen in the box first");
  near("hand at the letter", gap(rig, 1, front, slot), 0.06);
  show(1.82);
  assert.ok(!letter.visible && parts.letter.visible, "one letter in all");
  near("letter from the slot", units(rig, at(parts.letter), at(front, slot)), 0.03);
  show(4.8);
  near("hand at the open door", gap(rig, 0, door, knob), 0.09);
  show(5.6);
  assert.ok(door.rotation.y < 0.01 && !letter.visible);
  for (const time of steps(6, 18, 0.2)) {
    show(time);
    assert.ok(door.rotation.y === 0 && parts.letter.visible && !letter.visible, `reads on at ${time}`);
  }
  // Joining halfway through waits for the next full cycle, with the door shut.
  const late = working("check_mail");
  for (const time of steps(2, 5.9, 0.3)) {
    late.show(time);
    assert.ok(late.contacts.mailbox.door.rotation.y < 0.01 && !late.parts.letter.visible, `waits at ${time}`);
  }
  late.show(7.6);
  assert.ok(late.contacts.mailbox.door.rotation.y > 1.8);
  late.ctx.residentGroups.clear();
  updateLeisureEffects(late.ctx, 8, true);
  assert.ok(late.contacts.mailbox.door.rotation.y === 0 && !late.contacts.mailbox.letter.visible);
  ctx.residentGroups.clear();
});

test("a battery leaves its place in the drawer and goes back, another one each cycle", () => {
  const { ctx, rig, contacts, parts, show } = working("check_batteries");
  const { drawer, inside, cells, slots, handle } = contacts.battery;
  show(0);
  show(0.02);
  assert.ok(Math.abs(drawer.position.z - contacts.battery.in) < 1e-3);
  for (const cycle of [0, 1, 2]) {
    const start = cycle * 6;
    for (const when of [0.44, 1, 5]) { show(start + when); near(`drawer handle ${when}`, gap(rig, 0, drawer, handle), 0.035); }
    show(start + 1.6);
    assert.ok(cells.every((cell) => cell.visible) && !parts.cell.visible && inside.visible);
    for (const when of [1.66, 4.09]) {
      show(start + when);
      near(`battery ${cycle % 3} at ${when}`, units(rig, at(parts.cell), at(inside, slots[cycle % 3])), 0.02);
    }
    for (const time of steps(start + 1.7, start + 4, 0.1)) {
      show(time);
      assert.deepEqual(cells.map((cell) => cell.visible), [0, 1, 2].map((i) => i !== cycle % 3));
      assert.ok(parts.cell.visible && drawer.position.z > contacts.battery.out - 0.001);
    }
    show(start + 2.8);
    near("battery to the eyes", units(rig, at(parts.cell), at(rig.head, rig.head.userData.contacts.mouth)), 0.09);
  }
  ctx.residentGroups.clear();
  updateLeisureEffects(ctx, 30, true);
  assert.ok(drawer.position.z === contacts.battery.in && !inside.visible && cells.every((cell) => cell.visible));
});

test("the laundry goes from the basket into both arms and stays there", () => {
  const { ctx, rig, station, data, parts, show } = working("household_collect");
  const { linen } = station.userData;
  show(0.9);
  assert.ok(linen.every((cloth) => cloth.visible) && !parts.bundle.visible);
  show(1.02);
  assert.ok(linen.every((cloth) => !cloth.visible) && parts.bundle.visible);
  near("bundle from the basket", units(rig, middle(parts.bundle), at(station, station.userData.contacts.laundry.at)), 0.05);
  const low = at(parts.bundle).y;
  for (const time of steps(2, 17.9, 0.2)) {
    show(time);
    assert.ok(data.taken && linen.every((cloth) => !cloth.visible));
    assert.ok(at(parts.bundle).y > low + 0.02, `held up at ${time}`);
    for (const hand of [0, 1]) assert.ok(gap(rig, hand, parts.bundle, parts.bundle.userData.contacts.grips[hand]) < 0.014);
  }
  ctx.residentGroups.clear();
  updateLeisureEffects(ctx, 20, true);
  assert.ok(linen.every((cloth) => cloth.visible));
});

test("two shirts are tried in turn, one goes back and the doors shut on it", () => {
  for (const [first, kept] of [[0, 0], [6, 1]]) {
    const { ctx, rig, contacts, parts, show } = working("household_choose_outfit");
    const { doors, knobs, inside, outfits } = contacts.wardrobe;
    const shirts = [parts.left, parts.right];
    const middleOf = (hand) => Math.abs(rig.root.worldToLocal(at(shirts[hand])).x);
    show(first + 0.02);
    assert.ok(doors.every((door) => Math.abs(door.rotation.y) < 0.05));
    show(first + 0.32);
    for (const hand of [0, 1]) near(`wardrobe knob ${hand}`, gap(rig, hand, doors[hand], knobs[hand]), 0.05);
    show(first + 1.4);
    assert.ok(inside.visible && outfits.every((shirt) => shirt.visible) && shirts.every((shirt) => !shirt.visible));
    show(first + 1.46);
    for (const hand of [0, 1]) near(`shirt ${hand} from the rail`, units(rig, at(shirts[hand]), at(outfits[hand])), 0.03);
    show(first + 3);
    assert.ok(middleOf(0) < 0.02 && middleOf(1) > 0.06, "the left one first");
    show(first + 4.6);
    assert.ok(middleOf(1) < 0.02 && middleOf(0) > 0.06, "then the right one");
    show(first + 8.38);
    near("shirt back on the rail", units(rig, at(shirts[1 - kept]), at(outfits[1 - kept])), 0.04);
    for (const time of steps(first + 10.5, first + 23.9, 0.2)) {
      show(time);
      assert.ok(doors.every((door) => door.rotation.y === 0) && !inside.visible, `shut at ${time}`);
      assert.deepEqual(shirts.map((shirt) => shirt.visible), [kept === 0, kept === 1]);
    }
    show(first + 1.2);
    ctx.residentGroups.clear();
    updateLeisureEffects(ctx, 30, true);
    assert.ok(doors.every((door) => door.rotation.y === 0) && !inside.visible && outfits.every((shirt) => shirt.visible));
  }
});

test("the sponge stays on the glass while it wipes both ways, then the glass is checked", () => {
  const { rig, station, parts, contacts, show } = working("household_clean_tank");
  const range = [[], []];
  let worst = 0;
  for (const time of steps(0.5, 3.9, 0.05)) {
    show(time);
    const p = station.worldToLocal(at(parts.sponge));
    worst = Math.max(worst, Math.abs(p.z - contacts.tank.glass[2]));
    range[time < 2.1 ? 0 : 1].push(p);
  }
  near("sponge to the glass (world)", worst, 0.04);
  const span = (list, axis) => Math.max(...list.map((p) => p[axis])) - Math.min(...list.map((p) => p[axis]));
  if (process.env.SHOW_GAPS) console.log("wipes", span(range[0], "x"), span(range[0], "y"), span(range[1], "x"), span(range[1], "y"));
  assert.ok(span(range[0], "y") > 0.08 && span(range[1], "x") > 0.12 && span(range[0], "x") > 0.12);
  const wiping = rig.spine.rotation.x;
  show(5);
  assert.ok(rig.spine.rotation.x < wiping - 0.15 && rig.head.rotation.z > 0.15);
});

test("a watcher follows one fish, and another one the next time", () => {
  const { rig, station, contacts, show } = working("household_fish");
  const { school } = contacts.tank;
  const followed = [0, 1, 2].map((turn) => {
    const yaws = [], fish = school.map(() => []);
    for (const time of steps(turn * 6 + 1, turn * 6 + 5.9, 0.1)) {
      show(time);
      yaws.push(rig.head.rotation.y);
      school.forEach((one, i) => fish[i].push(rig.root.worldToLocal(at(one)).x));
      assert.ok(rig.spine.rotation.x > 0.3);
    }
    const error = fish.map((xs) => xs.reduce((sum, x, i) => sum + Math.abs(Math.atan2(x, 0.12) - yaws[i]), 0));
    return error.indexOf(Math.min(...error));
  });
  assert.deepEqual([...followed].sort(), [0, 1, 2]);
  assert.ok(station.userData.contacts.tank.glass);
});

test("a picture is taken in from further back, then from close by", () => {
  for (const activity of ["admire", "household_admire"]) {
    const { rig, contacts, show, station } = working(activity);
    const distance = () => at(rig.head).distanceTo(at(station, contacts.view));
    show(0);
    const plain = distance();
    show(1.6);
    assert.ok(distance() > plain + 0.06 && Math.abs(rig.head.rotation.z) > 0.15, activity);
    near(`${activity} hand at the chin`, units(rig, at(rig.hands[1]), at(rig.head, rig.head.userData.contacts.mouth)), 0.06);
    show(4.2);
    assert.ok(distance() < plain - 0.06, activity);
  }
});

test("looking around the home moves smoothly over every cycle", () => {
  for (const activity of ["admire", "household_fish", "check_mail", "check_batteries", "household_collect", "household_choose_outfit", "household_clean_tank"]) {
    for (const start of [0, 2.5]) {
      const { rig, parts, show } = working(activity);
      const joints = () => [rig.head, rig.spine, ...rig.arms, ...rig.elbows].map(({ quaternion }) => quaternion.clone());
      const places = () => [rig.head, ...rig.hands, rig.pelvis].map((node) => at(node));
      const pieces = () => Object.entries(parts ?? {}).map(([name, piece]) => [name, piece.visible, at(piece)]);
      // The fish swim one frame behind the eyes.
      show(start);
      show(start);
      let last = [joints(), places(), pieces()], turn = [0, 0], move = [0, 0], piece = [0, 0];
      for (let time = start + 1 / 60; time < 25; time += 1 / 60) {
        show(time);
        const now = [joints(), places(), pieces()];
        now[0].forEach((q, i) => { const d = q.angleTo(last[0][i]); if (d > turn[0]) turn = [d, time, i]; });
        now[1].forEach((p, i) => { const d = p.distanceTo(last[1][i]) / 1.55; if (d > move[0]) move = [d, time, i]; });
        now[2].forEach(([name, seen, p], i) => { const d = seen && last[2][i][1] ? p.distanceTo(last[2][i][2]) / 1.55 : 0; if (d > piece[0]) piece = [d, time, name]; });
        last = now;
      }
      if (process.env.SHOW_GAPS) console.log("smooth", activity, start, turn.map((v) => +v.toFixed(3)), move.map((v) => +v.toFixed(3)), piece[0].toFixed(3), piece[1].toFixed(2), piece[2]);
      assert.ok(turn[0] < 0.42 && move[0] < 0.02 && piece[0] < 0.02, `${activity} from ${start}: ${turn} / ${move} / ${piece}`);
    }
  }
});

test("one towel appears per cycle, the row stays full and clears on leaving", () => {
  const { ctx, station, parts, show } = working("household_hang");
  const count = () => station.userData.towels.filter((towel) => towel.visible).length;
  const seen = [];
  for (const time of steps(0.1, 23.9, 0.2)) {
    show(time);
    seen.push(count());
    const held = Object.keys(parts).filter((name) => name !== "basket" && parts[name].visible).length;
    assert.ok(held <= 1 && (time < 18 || held === 0), "one cloth in the hands and none after the last");
  }
  assert.deepEqual([...new Set(seen)], [0, 1, 2, 3]);
  show(3.8);
  assert.equal(count(), 0);
  assert.ok(parts.cloth0.visible);
  show(3.95);
  assert.equal(count(), 1, "the cloth changes owner in one frame");
  assert.ok(!parts.cloth0.visible);
  show(null);
  assert.equal(count(), 3);
  ctx.residentGroups.clear();
  updateLeisureEffects(ctx, 30, true);
  assert.equal(count(), 0);
  assert.equal(station.userData.contacts.rack.worker, null);
});

test("folded clothes pile up one per cycle", () => {
  const { parts, show } = working("household_fold");
  const high = () => parts.stack.children.filter((piece) => piece.visible).length;
  const seen = steps(0.1, 29.9, 0.4).map((time) => { show(time); return high(); });
  assert.deepEqual([...new Set(seen)], [0, 1, 2, 3, 4]);
  assert.deepEqual(seen, [...seen].sort());
  const flaps = parts.cloth.userData.flaps;
  show(0.9);
  assert.ok(flaps.every((flap) => Math.abs(flap.rotation.z) < 0.05), "spread out");
  show(1.8);
  assert.ok(flaps[0].rotation.z < -2.9 && Math.abs(flaps[1].rotation.z) < 0.05, "left side first");
  show(2.8);
  assert.ok(flaps[1].rotation.z > 2.9);
});

test("water leaves the spout and lands in the soil, only while tilted and in reach", () => {
  for (const activity of ["water_plant", "household_water"]) {
    const { rig, group, data, parts, contacts, station, show } = working(activity);
    let poured = 0;
    for (const time of steps(0, 12)) {
      show(time);
      if (!data.stream.visible) continue;
      poured++;
      const t = time % 6;
      assert.ok(t > 1 && t < 4.6);
      assert.ok(parts.can.rotation.x > 0.35);
      assert.ok(at(data.stream).distanceTo(at(parts.can, parts.can.userData.contacts.tip)) < 1e-6);
      const end = station.worldToLocal(at(data.stream, [0, -1, 1]));
      assert.ok(Math.abs(end.y - contacts.soil[1]) < 0.02 && Math.abs(end.x) < 0.1, `${activity} lands at ${end.toArray()}`);
    }
    assert.ok(poured > 30);
    show(null);
    assert.ok(data.stream.visible, "the still picture pours");
    group.position.z += 1;
    show(2.5);
    assert.ok(!data.stream.visible && rig.prop.visible, "too far away to pour");
  }
});

test("kibble and the bowl level share one clock", () => {
  const { ctx, station, data, show } = working("refill_bowl");
  const levels = [];
  const { setLevel } = station.userData;
  station.userData.setLevel = (level) => { levels.push(level); setLevel(level); };
  for (const time of steps(0.1, 5.9)) {
    show(time);
    const falling = data.bits.visible;
    assert.equal(falling, time > 1.7 && time < 4.05, `bits at ${time}`);
  }
  assert.equal(levels[0], 0);
  assert.equal(levels.at(-1), 1);
  assert.deepEqual(levels, [...levels].sort((x, y) => x - y));
  assert.ok(levels[20] > 0 && levels[20] < 0.2 && levels[36] > 0.8);
  show(6.5);
  assert.equal(levels.at(-1), 1, "a filled bowl stays full");
  ctx.residentGroups.clear();
  updateLeisureEffects(ctx, 7, true);
  assert.equal(levels.at(-1), 1);
});

test("fish food starts at the fingers and falls over the water", () => {
  const { rig, station, data, contacts, show } = working("household_feed_fish");
  assert.ok(rig.stool && rig.lift > 0.1, "a step brings the hands above the tank");
  for (const time of steps(1.8, 3.2)) {
    show(time);
    assert.ok(data.bits.visible);
    const hand = station.worldToLocal(at(rig.hands[1]));
    assert.ok(hand.y > contacts.tank.surface[1], `hand above the water at ${time}: ${hand.y}`);
    for (const bit of data.bits.children) assert.ok(station.worldToLocal(at(bit)).y < hand.y);
  }
  show(4.6);
  assert.ok(!data.bits.visible);
  show(4.6, { walking: true });
  assert.ok(!rig.stool.visible && !rig.prop.visible);
});

test("the picture grows under the brush and is whole when nobody paints", () => {
  const { ctx, station, parts, contacts, show } = working("household_paint");
  const { hobby } = station.userData;
  const { canvas } = contacts;
  let before = 0;
  for (const time of steps(0.1, 23.9, 0.1)) {
    show(time);
    assert.ok(canvas.progress >= before - 1e-9);
    const t = time % 6;
    if (canvas.progress > before + 1e-6) {
      assert.ok((t > 1 && t < 2.8) || (t > 3.6 && t < 4.6), `paint without a stroke at ${time}`);
      const tip = station.worldToLocal(at(parts.brush, parts.brush.userData.contacts.tip));
      assert.ok(Math.abs(tip.z - canvas.at[2]) < 0.05, `brush ${tip.z - canvas.at[2]} from the canvas at ${time}`);
    }
    before = canvas.progress;
  }
  assert.equal(canvas.progress, 1);
  assert.ok(hobby.sun.visible);
  show(0.5);
  ctx.residentGroups.clear();
  updateLeisureEffects(ctx, 1, true);
  assert.ok(hobby.sun.visible && hobby.landscape.visible && hobby.landscape.scale.x === 1);
});

test("both hands play their own part of the instrument", () => {
  const piano = working("household_piano");
  const [, keyY, keyZ] = piano.contacts.piano.at;
  const travel = [[], []];
  for (const time of steps(0, 5, 0.1)) {
    piano.show(time);
    for (const hand of [0, 1]) {
      const p = piano.station.worldToLocal(at(piano.rig.hands[hand]));
      assert.ok(Math.abs(p.z - keyZ) < 0.04 && p.y > keyY && p.y < keyY + 0.09, `piano hand ${hand} at ${time}: ${p.toArray()}`);
      travel[hand].push(p);
    }
  }
  const press = travel.map((list) => list.map((p, i) => i && Math.sign(p.y - list[i - 1].y)));
  assert.ok(press[0].some((v, i) => v !== press[1][i]), "the hands keep different rhythms");

  const { rig, parts, show } = working("household_guitar");
  const { guitar } = parts;
  const across = [], frets = new Set();
  for (const time of steps(0, 12, 0.05)) {
    show(time);
    const strum = guitar.worldToLocal(at(rig.hands[0])), chord = guitar.worldToLocal(at(rig.hands[1]));
    assert.ok(strum.z > 0.01 && Math.abs(strum.x + 0.045) < 0.05 && Math.abs(strum.y) < 0.055, `strumming hand at ${strum.toArray()}`);
    assert.ok(chord.x > 0.05 && chord.x < 0.17 && Math.abs(chord.y) < 0.045, `chord hand at ${chord.toArray()}`);
    across.push(strum.y);
    frets.add(chord.x.toFixed(2));
  }
  assert.ok(Math.max(...across) - Math.min(...across) > 0.02, "the hand crosses the strings");
  assert.ok(frets.size > 2, "chords change");
});

test("a beginner, practised hands and a recital look different on both instruments (ACT-96)", () => {
  for (const activity of ["household_piano", "household_guitar"]) {
    const played = (music) => {
      const { rig, show } = working(activity);
      rig.music = music;
      return steps(0, 6, 0.1).map((time) => {
        show(time);
        return [rig.head.rotation.x, rig.head.rotation.y, rig.spine.rotation.x];
      });
    };
    const casual = played(null), beginner = played({ step: "practice", level: 0 });
    const skilled = played({ step: "practice", level: 2 }), recital = played({ step: "recital", level: 1 });
    const mean = (rows, i) => rows.reduce((sum, row) => sum + row[i], 0) / rows.length;
    assert.ok(mean(beginner, 2) > mean(casual, 2) + 0.05 && mean(skilled, 2) < mean(casual, 2) - 0.02, `${activity} leans`);
    assert.ok(mean(beginner, 0) > mean(skilled, 0) + 0.1, `${activity} head`);
    assert.ok(Math.max(...recital.map((row, i) => Math.abs(row[1] - casual[i][1]))) > 0.4, `${activity} turns to the room`);
    // An ordinary level plays exactly as casual playing always has.
    assert.deepEqual(played({ step: "practice", level: 1 }), casual, activity);
  }
});

test("Mori plays with two little arms, slower as a beginner (ACT-96)", () => {
  const { group } = context()._buildCharacterGroup("mori", "#98bd5e", 0, 0, false);
  const rig = group.userData.rig;
  equipPlayer(rig);
  equipPlayer(rig);
  assert.equal(rig.playing.length, 2);
  const played = (level) => {
    rig.music = { step: "practice", level };
    return steps(0, 4, 0.05).map((time) => {
      applyCharacterMotion(rig, { activity: "play", motion: true, time, phase: 0 });
      return [rig.playing[0].rotation.x, rig.root.rotation.z];
    });
  };
  const turns = (rows) => rows.filter((row, i) => i > 1 && (row[0] - rows[i - 1][0]) * (rows[i - 1][0] - rows[i - 2][0]) < 0).length;
  const beginner = played(0), skilled = played(2);
  assert.ok(turns(skilled) > turns(beginner) && turns(beginner) > 0);
  const sway = (rows) => Math.max(...rows.map((row) => Math.abs(row[1])));
  assert.ok(sway(skilled) > sway(beginner) * 3);
});

test("a listener tilts the head and closes the eyes (ACT-97)", () => {
  const { group } = context()._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, false);
  const rig = group.userData.rig;
  const pose = (listening) => {
    rig.listening = listening;
    applyCharacterMotion(rig, { activity: "rest", motion: true, time: 0.5, phase: 0 });
    return [rig.head.rotation.z, rig.eyes[0].mesh.scale.y];
  };
  const before = pose(false), heard = pose(true);
  assert.ok(heard[0] > before[0] + 0.1 && heard[1] < before[1]);
});

test("exercise breathes, strains and rests on one clock", () => {
  const { rig, show } = working("exercise_lift");
  show(4.3);
  const strained = rig.eyes[0].mesh.scale.y, elbow = rig.elbows[0].rotation.x;
  show(5.35);
  assert.ok(strained < rig.eyes[0].mesh.scale.y * 0.7 && elbow < rig.elbows[0].rotation.x - 1);
  const rest = working("exercise_rest");
  rest.show(2.5);
  const face = rest.rig.head.worldToLocal(at(rest.parts.towel));
  assert.ok(face.x > 0.07 && face.x < 0.13 && Math.abs(face.y) < 0.07, `towel at ${face.toArray()}`);
  for (const activity of ["exercise_stretch", "exercise_yoga", "exercise_walk", "exercise_run"]) {
    const runner = working(activity);
    runner.show(1);
    const one = runner.rig.spine.rotation.x + runner.rig.head.rotation.x;
    runner.show(1.6);
    assert.notEqual(runner.rig.spine.rotation.x + runner.rig.head.rotation.x, one, activity);
  }
});

test("the opener's hands pull the flaps, then hold the present", () => {
  const { ctx, rig, group } = working("rest");
  const space = { id: "home", x: 0, y: 0, width: 3, height: 3 };
  Object.assign(ctx, { spacesById: new Map([["home", space]]), worldOrigin: { cx: 0, cz: 0 }, eventClock: 0 });
  ctx._tagPick = () => {};
  const event = { id: "pc", kind: "parcel", room: "home", seed: 0, offset: [1.5, 0.4], phase: "opened", opened: 0, transition: 60, ends: 90 };
  syncParcel(ctx, { events: { active: [event] } });
  group.position.set(1.5, 0, 0.92);
  group.rotation.y = Math.PI;
  rig.parcelPose = "open";
  rig.parcelBox = ctx.parcel;
  const show = (time, motion = true) => {
    animateParcel(ctx, time * 1000, motion);
    ctx.houseRoot.updateMatrixWorld(true);
    applyCharacterMotion(rig, { activity: "rest", motion, time });
    ctx.residentRoot.updateMatrixWorld(true);
  };
  const held = (hand) => {
    const p = ctx.parcel.gift.worldToLocal(at(rig.hands[hand]));
    return Math.abs(Math.abs(p.x) - 0.065) < 0.035 && Math.abs(p.y) < 0.05 && Math.abs(p.z) < 0.05;
  };
  show(0.3);
  assert.ok(!held(0) && !ctx.parcel.gift.visible);
  for (const time of [5, 7, 13]) {
    show(time);
    assert.ok(held(0) && held(1), `both hands on the present at ${time}`);
    assert.ok(rig.eyes[0].happy.visible);
  }
  show(0, false);
  const still = rig.arms.map((arm) => arm.rotation.x);
  show(3, false);
  assert.ok(held(0) && held(1));
  assert.deepEqual(rig.arms.map((arm) => arm.rotation.x).length, still.length);
  // Closed again: the hands and the step go back.
  rig.parcelPose = null;
  show(14);
  assert.equal(rig.pelvis.position.z, 0);
});

test("the tool stays on the floor on the move, and one hand waves", () => {
  for (const id of ["vacuum", "brush"]) {
    const { rig, group, parts, show } = working("sweep", { tool: id });
    for (const time of steps(0, 6)) {
      const moving = time > 2;
      group.position.y = moving ? 0.02 + Math.abs(Math.sin(time * 9)) * 0.015 : 0;
      show(time, { walking: moving, cleaning: moving });
      const floor = at(parts.head).y - (moving ? 0.02 : 0);
      assert.ok(Math.abs(floor) < 1e-6, `${id} tool at ${floor}`);
      assert.ok(rig.prop.visible && gap(rig, 0, parts.handle, [0, parts.handle.userData.held[0], 0]) < 0.014);
    }
    show(1, { reaction: "greet" });
    assert.ok(gap(rig, 0, parts.handle, [0, parts.handle.userData.held[0], 0]) < 0.03);
    assert.ok(gap(rig, 1, parts.handle, [0, 0.17, 0]) > 0.03, "the other hand waves");
    show(1, { walking: true });
    assert.ok(!rig.prop.visible);
  }
  const back = working("household_return_tool");
  back.show(1, { walking: true });
  assert.ok(back.rig.prop.visible && Math.abs(at(back.parts.head).y - 0.02) < 1e-6, "rolls back on the floor");
  back.show(1);
  assert.ok(!back.rig.prop.visible, "back on its stand");
});

test("clothes and bag go on once and stay on", () => {
  const shoes = working("household_shoes");
  const worn = (side) => gap(shoes.rig, side, shoes.parts[side ? "right" : "left"], [0, 0, 0]);
  shoes.show(0.6);
  assert.ok(shoes.parts.left.visible && !shoes.parts.right.visible);
  assert.ok(!shoes.station.userData.organizedShoe.visible, "the pair left the floor");
  shoes.show(1.7);
  for (const time of [4.5, 7, 13]) {
    shoes.show(time);
    for (const name of ["left", "right"]) {
      const y = at(shoes.parts[name]).y / 1.55;
      assert.ok(shoes.parts[name].visible && y > 0 && y < 0.03, `${name} shoe on the floor at ${time}: ${y}`);
    }
  }
  assert.ok(worn(0) > 0.05);
  const bag = working("household_bag");
  bag.show(0.2);
  const low = at(bag.parts.bag).y;
  for (const time of [3, 6.5, 9, 14]) {
    bag.show(time);
    const local = bag.group.worldToLocal(at(bag.parts.bag, [0, -0.095, 0]));
    assert.ok(at(bag.parts.bag).y > low + 0.05 && local.z < -0.03, `on the back at ${time}`);
  }
});

const pose = (rig) => [...rig.arms, ...rig.elbows, ...rig.legs, ...rig.knees, rig.spine, rig.head]
  .flatMap((joint) => joint.rotation.toArray().slice(0, 3)).concat(rig.pelvis.position.toArray());

test("one still picture without motion, no jumps with it, and nothing left after an interruption", () => {
  const worst = new Map();
  for (const activity of Object.keys(WORK)) {
    const { rig, group, info, station, show } = working(activity);
    show(null);
    const still = pose(rig);
    show(null, { phase: 3 });
    assert.deepEqual(pose(rig), still, `${activity} stays still`);
    assert.ok(!rig.prop || rig.prop.visible, activity);
    // Thirty frames a second through a full cycle and over its end.
    let last = null;
    for (const time of steps(6.1, 12.5, 1 / 30)) {
      show(time);
      const now = [...rig.hands, rig.head, rig.pelvis, ...rig.knees].map((node) => at(node));
      if (last) {
        const jump = Math.max(...now.map((p, i) => p.distanceTo(last[i]))) / 1.55;
        if (jump > (worst.get(activity)?.[0] ?? 0)) worst.set(activity, [jump, time % 6]);
      }
      last = now;
    }
    // Leaving mid-cycle: the step, the props and the furniture go back.
    for (const cut of [1.3, 2.9, 4.4]) {
      show(cut);
      show(cut + 0.03, { walking: true });
      assert.equal(rig.pelvis.position.x, 0, activity);
      assert.equal(rig.pelvis.position.z, 0, activity);
      if (rig.prop?.visible) assert.deepEqual(visibleParts(rig.prop.userData.parts), ["basket"], activity);
      assert.ok(!station?.userData.working);
      blendPose(rig, info, cut, false);
    }
    show(2, { arriving: true });
    assert.equal(group.userData.rig.pelvis.position.z, 0, `${activity} waits until it has turned`);
  }
  if (process.env.SHOW_GAPS) console.log([...worst].map(([k, [v, t]]) => `${k} moves ${v.toFixed(3)} at ${t.toFixed(2)}`).join("\n"));
  for (const [activity, [jump, t]] of worst) assert.ok(jump < 0.035, `${activity} jumps ${jump} at ${t}`);
});

test("robots and Mori keep their one-piece props and old motion", () => {
  for (const kind of ["robot", "mori"]) {
    for (const activity of ["household_hang", "sweep", "household_guitar", "refill_bowl", "water_plant"]) {
      const { rig, show } = working(activity, { kind });
      assert.equal(rig.prop.userData.chore, undefined);
      show(1.2);
      assert.ok(rig.prop.visible && !rig.pelvis);
    }
  }
});
