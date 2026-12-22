import test from "node:test";
import assert from "node:assert/strict";
import { gestureKind, applyResidentGesture, resetGestureAxes } from "../../custom_components/homelife/frontend/scene/resident-gestures.js";

function person(overrides = {}) {
  const limb = () => ({ rotation: { x: 0, z: 0 } });
  return { residentKind: "person_casual", activity: "sit", comfort: "cozy", needs: { energy: 80, fun: 80 }, idlePhase: 0,
    group: { userData: { rig: { head: limb(), arms: [limb(), limb()], legs: [limb(), limb()], eyes: [{ mesh: { scale: { y: 1 } } }] } } }, ...overrides };
}

test("needs and discomfort choose brief gestures", () => {
  assert.equal(gestureKind(person({ activity: "read", needs: { energy: 20 } }), 1), "tired_read");
  assert.equal(gestureKind(person(), 1), "restful");
  assert.equal(gestureKind(person({ needs: { fun: 10 } }), 1), "foot_tap");
  assert.equal(gestureKind(person({ comfort: "hot", coping: {} }), 1), "fan");
  assert.equal(gestureKind(person({ comfort: "cold", coping: {} }), 1), "rub");
  assert.equal(gestureKind(person(), 4), null);
  assert.equal(gestureKind(person({ walk: {} }), 1), null);
  assert.equal(gestureKind(person({ sleeping: true }), 1), null);
  assert.equal(gestureKind(person({ residentKind: "cat" }), 1), null);
});

test("idle gestures respect focus, conversation and reactions; cold hands reset", () => {
  const info = person({ comfort: "cold" });
  assert.equal(gestureKind(info, 1, true), null);
  assert.equal(gestureKind(person({ reaction: "greet" }), 1), null);
  assert.equal(gestureKind(person({ arrivalPose: {} }), 1), null);
  info.group.userData.rig.talking = true;
  assert.equal(gestureKind(info, 1), null);
  info.group.userData.rig.talking = false;
  assert.equal(applyResidentGesture(info, 1), "rub");
  assert.notEqual(info.group.userData.rig.arms[0].rotation.z, 0);
  resetGestureAxes(info.group.userData.rig);
  assert.equal(info.group.userData.rig.arms[0].rotation.z, 0);
});

test("a calm reader softens their eyes, a tired one nods, and neither moves the book", () => {
  for (const residentKind of ["person_casual", "robot", "mori"]) {
    const info = person({ residentKind, activity: "read", mood: { valence: .6, arousal: .3 } });
    const rig = info.group.userData.rig;
    rig.book = {};
    assert.equal(gestureKind(info, 1), "soft_eyes");
    info.mood.arousal = .8;
    assert.equal(gestureKind(info, 1), null);
    info.needs.energy = 20;
    assert.equal(applyResidentGesture(info, 1), "tired_read");
    assert.ok(rig.head.rotation.x > .1);
    assert.equal(rig.arms[1].rotation.x, 0);
    assert.equal(gestureKind(info, 46), "tired_read");
    assert.equal(gestureKind(info, 91), "heavy_eyes");
    assert.equal(gestureKind({ ...info, idlePhase: 1 }, 1), null);
    assert.equal(gestureKind({ ...info, arrivalTurning: true }, 1), null);
    assert.equal(gestureKind({ ...info, activity: "nap" }, 1), null);
  }
});

test("completion uses server time, yields to selection and never displaces a tool", () => {
  const info = person({ activity: "create", work: { id: "artist:1", created_at: 100 } });
  const rig = info.group.userData.rig;
  rig.instrument = {};
  rig.smile = { scale: { x: 1 } };
  assert.equal(applyResidentGesture(info, 18, false, false, true, 101), "proud");
  assert.ok(rig.smile.scale.x > 1 && rig.head.rotation.x < 0);
  assert.equal(rig.arms[1].rotation.x, 0);
  resetGestureAxes(rig, info);
  assert.equal(rig.smile.scale.x, 1);
  for (const time of [99, 103, 3600]) assert.equal(gestureKind(info, 18, false, false, time), null);
  assert.equal(gestureKind(info, 18, true, false, 101), null);
  assert.equal(gestureKind({ ...info, sleeping: true }, 18, false, false, 101), null);
  info.activity = "sit";
  info.comfort = "cold";
  assert.equal(gestureKind(info, 1, false, true), "squint");
  assert.equal(gestureKind({ ...info, activity: "hot_rest" }, 1), null);
});

test("confirmed bird sightings track the actual target and reset with the model", async () => {
  const THREE = await import("../../custom_components/homelife/frontend/vendor/three.module.min.js");
  const { buildCharacterModel } = await import("../../custom_components/homelife/frontend/scene/character-models.js");
  const { applyCharacterMotion } = await import("../../custom_components/homelife/frontend/character-motion.js");
  for (const kind of ["cat", "dog_shiba", "robot", "person_casual", "mori"]) {
    const group = new THREE.Group();
    const rig = group.userData.rig = { root: group, legs: [], arms: [], eyes: [], leaves: [], pet: ["cat", "dog_shiba"].includes(kind) };
    buildCharacterModel({ animatedTails: [] }, group, kind, "#987654");
    const target = new THREE.Group();
    new THREE.Group().add(target);
    target.position.set(-1, 1, 2);
    const info = { group, residentKind: kind, activity: "window", bird: { group: target }, discovery: 100 };
    const frame = (motion = true) => {
      resetGestureAxes(rig, info);
      applyCharacterMotion(rig, { activity: info.activity, motion, time: 1 });
      return applyResidentGesture(info, 1, false, false, motion, 101);
    };
    assert.equal(frame(), "discovery");
    const head = rig.head ?? rig.petPose?.head;
    if (head) assert.ok(head.rotation.y < 0);
    if (rig.pet) assert.ok(rig.petPose.tailPivot.rotation.x > 0);
    assert.ok(rig.eyes[0].mesh.position.x < rig.eyes[0].x);
    assert.equal(frame(false), "discovery");
    if (head) assert.equal(head.rotation.y, 0);
    if (rig.pet) assert.equal(rig.petPose.tailPivot.rotation.x, 0);
    target.visible = false;
    assert.equal(frame(), null);
    target.visible = true;
    info.discovery = undefined;
    assert.equal(frame(), null);
  }
});
