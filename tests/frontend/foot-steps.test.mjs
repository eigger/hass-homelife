// Real steps (MOT-07): work that moves the body toward a piece of furniture (stepTo and the other
// pelvis moves) leaves the shoes on the floor where they are, and lifts them one at a time.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { blendPose } from "../../custom_components/homelife/frontend/scene/pose-blend.js";
import { plantFeet } from "../../custom_components/homelife/frontend/scene/foot-steps.js";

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

const h = (kind, w, d, step) => [kind, w, d, { householdStep: step, householdId: "item" }];
// Every chore that moves the pelvis to get its hands there.
const WORK = {
  household_load: h("washer", 0.6, 0.58, "load"), unload_laundry: ["washer", 0.6, 0.58], load_dishwasher: ["dishwasher", 0.6, 0.6],
  unload_dishes: ["dishwasher", 0.6, 0.6], watch_machine: ["washer", 0.6, 0.58], household_hang: h("drying_rack", 0.6, 0.33, "hang"),
  household_water: h("planter_box", 0.6, 0.4, "water"), water_plant: ["plant", 0.5, 0.5], refill_bowl: ["pet_bowl", 0.33, 0.26],
  household_feed_fish: h("aquarium", 0.6, 0.33, "feed_fish"), household_paint: h("easel", 0.46, 0.33, "paint"),
  household_piano: h("piano", 0.66, 0.33, "piano"), household_shoes: h("shoe_cabinet", 0.46, 0.26, "shoes"),
  household_bag: h("trash_bin", 0.26, 0.26, "bag"), admire: ["desk", 0.9, 0.54], household_admire: h("easel", 0.42, 0.3, "admire"),
  household_fish: h("aquarium", 0.54, 0.3, "fish"), check_mail: ["mailbox", 0.3, 0.3], check_batteries: ["battery_box", 0.36, 0.3],
  household_collect: h("laundry_basket", 0.3, 0.3, "collect"), household_choose_outfit: h("wardrobe", 0.54, 0.36, "choose_outfit"),
  household_clean_tank: h("aquarium", 0.54, 0.3, "clean_tank"),
};

function working(activity) {
  const ctx = context();
  const [furniture, w, d, steps = {}] = WORK[activity];
  const { group } = ctx._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, false);
  ctx.residentRoot.add(group);
  const station = ctx._buildFurnitureItem(ctx.houseRoot, furniture, 0, 0, w, d, true, false);
  const at = station.userData.residentAnchor ?? { x: 0, z: 0.48, yaw: Math.PI };
  group.position.set(at.x * station.scale.x, 0, at.z * station.scale.z);
  group.rotation.y = at.yaw;
  addChoreProp(group, { activity, id: "p2" }, ctx);
  const rig = group.userData.rig;
  if (rig.lift) group.position.y = rig.lift;
  const info = { activity, furnitureId: "item", walk: null, sitting: false, ...steps };
  const show = (time, { motion = true, plant = true } = {}) => {
    applyCharacterMotion(rig, { activity, sitting: false, motion, time, furniture: station.userData.contacts ? station : null, ...steps });
    blendPose(rig, info, time);
    if (plant) plantFeet(rig, { standing: true, time, motion });
    ctx.houseRoot.updateMatrixWorld(true);
    ctx.residentRoot.updateMatrixWorld(true);
  };
  return { rig, show };
}

// Where the shoes stand, in resident units.
const soles = (rig) => rig.knees.map((knee) => knee.localToWorld(new THREE.Vector3(0, -0.07, -knee.position.z)).divideScalar(rig.root.getWorldScale(new THREE.Vector3()).y));

// Twelve seconds at 30 frames a second: how far the feet travel while on the floor, and in the air.
function walkThrough(activity, options) {
  const { rig, show } = working(activity);
  const frames = [];
  for (let i = 0; i <= 360; i++) {
    show(i / 30, options);
    frames.push({ feet: soles(rig), body: rig.pelvis.position.clone() });
  }
  const floor = [0, 1].map((foot) => Math.min(...frames.map((frame) => frame.feet[foot].y)));
  let slid = 0, air = 0, body = 0;
  for (let i = 1; i < frames.length; i++) {
    body += Math.hypot(frames[i].body.x - frames[i - 1].body.x, frames[i].body.z - frames[i - 1].body.z);
    for (const foot of [0, 1]) {
      const a = frames[i - 1].feet[foot], b = frames[i].feet[foot], moved = Math.hypot(b.x - a.x, b.z - a.z);
      if (Math.max(a.y, b.y) < floor[foot] + 0.0015) slid += moved;
      else air += moved;
    }
  }
  return { slid, air, body };
}

test("a planted foot does not slide while the body works", () => {
  let without = 0, stepped = 0;
  for (const activity of Object.keys(WORK)) {
    const { slid, air, body } = walkThrough(activity);
    assert.ok(slid < 0.012, `${activity}: a foot slid ${slid.toFixed(4)} on the floor (the body moved ${body.toFixed(3)})`);
    without += walkThrough(activity, { plant: false }).slid;
    stepped += air;
  }
  // The check means something: without the steps these chores drag the shoes, with them they lift.
  assert.ok(without > 1, `without steps the feet slid only ${without.toFixed(3)}`);
  assert.ok(stepped > 0.5, `the feet hardly left the floor (${stepped.toFixed(3)})`);
});

test("a still picture stands with the feet under the body", () => {
  for (const activity of Object.keys(WORK)) {
    const planted = working(activity), posed = working(activity);
    planted.show(0, { motion: false });
    posed.show(0, { motion: false, plant: false });
    soles(planted.rig).forEach((sole, i) => assert.ok(sole.distanceTo(soles(posed.rig)[i]) < 0.02, `${activity}: foot ${i} stands apart`));
  }
});

test("walking and sitting leave the legs to the pose", () => {
  const { rig, show } = working("household_load");
  show(1);
  plantFeet(rig, { standing: false, upright: false, time: 1.05 });
  for (const leg of rig.legs) assert.deepEqual(leg.scale.toArray(), [1, 1, 1]);
});
