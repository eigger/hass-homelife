// The jar stand (O-12): words, the lid that waits for its user, and hands that reach it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { buildFurnitureModel } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { liveStateSignature, structureSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { OBJECT_CATEGORIES } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { build } from "./fixtures/companion-poses.mjs";

const CATALOG = readFileSync(new URL("../../custom_components/homelife/frontend/view/furniture-catalog.js", import.meta.url), "utf8");
const ctx = Object.assign(Object.create(Diorama3DRenderer.prototype), { quality: "low", _stdMat: () => new THREE.MeshStandardMaterial(), kit: {} });
const STEPS = ["check_jars", "cover_jars"];

function scene(kind = "person_casual") {
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "jangdokdae", 30 * 0.03, 20 * 0.03);
  group.position.set(1.4, 0, -0.8);
  group.rotation.y = 0.7;
  const data = group.userData.jangdok, residentGroups = new Map();
  const renderer = { furnitureGroups: new Map([["jars", { group }]]), residentGroups };
  const show = (step, time, { motion = true, walk = false } = {}) => {
    if (residentGroups.get("a")?.householdStep !== step) {
      residentGroups.clear();
      if (step) {
        const rig = build(kind), place = built.residentAnchor;
        let body = rig.root;
        while (body.parent) body = body.parent;
        body.position.set(place.x, 0.02, place.z).applyEuler(group.rotation).add(group.position);
        body.rotation.y = group.rotation.y + place.yaw;
        body.scale.setScalar(1.55);
        body.userData.rig ??= rig;
        addChoreProp(body, { activity: `household_${step}`, id: "a" });
        residentGroups.set("a", { group: body, householdStep: step, householdId: "jars", furnitureId: "jars", idlePhase: 0, activity: `household_${step}` });
      }
    }
    const user = residentGroups.get("a");
    if (user) user.walk = walk ? {} : null;
    updateLeisureEffects(renderer, time, motion);
    group.updateMatrixWorld(true);
    if (user) {
      applyCharacterMotion(user.group.userData.rig, { activity: user.activity, motion, time, phase: 0, furniture: group });
      user.group.updateMatrixWorld(true);
    }
  };
  const lid = () => data.lid.position.distanceTo(data.shut) / data.aside.distanceTo(data.shut);
  return { group, data, show, lid, rig: () => residentGroups.get("a").group.userData.rig };
}

test("the jar stand is in the catalog and both steps have their words", () => {
  assert.ok(OBJECT_CATEGORIES.props.includes("jangdokdae") && CATALOG.includes("  jangdokdae: '<"));
  const has = (key) => { for (const lang of ["en", "ko"]) assert.ok(messages[lang][key], `${lang} ${key}`); };
  has("furniture_jangdokdae");
  for (const step of STEPS) {
    const member = { id: "a", kind: "person_casual", activity: "rest", household_step: step };
    assert.equal(residentActivityKey(member), `act_household_${step}`);
    assert.equal(residentThought(member), `household_${step}`);
    for (const part of ["act", "emotion", "thought"]) has(`${part}_household_${step}`);
  }
});

test("a lid is live state, not structure", () => {
  const room = (lid_open, x = 50) => ({ apartment: { spaces: [], furniture: [{ id: "jars", kind: "jangdokdae", room_id: "home", x, y: 50, lid_open }] } });
  assert.equal(structureSignature(room(true)), structureSignature(room(false)));
  assert.notEqual(structureSignature(room(true)), structureSignature(room(true, 51)));
  assert.notEqual(liveStateSignature(room(true)), liveStateSignature(room(false)));
});

test("the lid waits for whoever is on the way, moves smoothly and stays", () => {
  const { data, show, lid } = scene();
  show(null, 0);
  assert.equal(lid(), 0);
  data.lidOpen = true;
  for (let time = 0; time < 3; time += 0.1) { show("check_jars", time, { walk: true }); assert.equal(lid(), 0); }
  let last = data.lid.position.clone();
  for (let time = 3; time < 6; time += 0.05) {
    show("check_jars", time);
    assert.ok(data.lid.position.distanceTo(last) < 0.05, `jump at ${time}`);
    last = data.lid.position.clone();
    // Every update draws a still frame as well, which must not finish the movement.
    if (time < 3.5) { show("check_jars", 0, { motion: false }); show("check_jars", time); assert.ok(data.lid.position.distanceTo(last) < 0.05); }
  }
  assert.equal(lid(), 1);
  show(null, 6);
  assert.equal(lid(), 1);
  data.lidOpen = false;
  show("cover_jars", 6.1, { walk: true });
  assert.equal(lid(), 1);
  for (let time = 6.2; time < 9; time += 0.05) show("cover_jars", time);
  assert.equal(lid(), 0);
  // Rain that is over, or a day that is: nobody at the jars, and the lid follows.
  data.lidOpen = true;
  for (let time = 9; time < 12; time += 0.05) show(null, time);
  assert.equal(lid(), 1);
});

test("a view opened while somebody walks to an open jar shows it open", () => {
  const { data, show, lid } = scene();
  data.lidOpen = false;
  show("cover_jars", 0, { walk: true, motion: false });
  assert.equal(lid(), 1);
});

test("without motion the lid is simply where it belongs", () => {
  const { data, show, lid } = scene();
  data.lidOpen = true;
  show("check_jars", 0, { motion: false });
  assert.equal(lid(), 1);
  data.lidOpen = false;
  show("cover_jars", 0, { motion: false });
  assert.equal(lid(), 0);
  // Turning motion on later does not play the move again.
  show("cover_jars", 50);
  assert.equal(lid(), 0);
});

test("the ladle goes into the open jar and both hands reach the lid", () => {
  const point = new THREE.Vector3();
  for (const motion of [true, false]) {
    const { group, data, show, rig } = scene();
    data.lidOpen = true;
    for (let time = 0; time < 3; time += 0.05) show("check_jars", time, { motion });
    const ladle = rig().prop;
    assert.ok(ladle.visible);
    group.worldToLocal(ladle.localToWorld(point.set(0, -0.095, 0.008)));
    assert.ok(Math.hypot(point.x - data.shut.x, point.z - data.shut.z) < 0.062, `ladle beside the jar: ${point.toArray()}`);
    assert.ok(point.y < data.shut.y - 0.01 && point.y > 0.1, `ladle at ${point.y}, rim ${data.shut.y}`);
    data.lidOpen = false;
    let nearest = Infinity;
    for (let time = 3; time < 9; time += 0.05) {
      show("cover_jars", time, { motion });
      nearest = Math.min(nearest, Math.max(...rig().hands.map((hand) => group.worldToLocal(hand.getWorldPosition(point)).distanceTo(data.lid.position))));
    }
    assert.ok(nearest < 0.12, `hands ${nearest} from the lid`);
  }
});
