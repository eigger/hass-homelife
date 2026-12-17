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

test("click greeting is brief and keeps occupied hands in place", () => {
  const info = person({ activity: "read", greetingUntil: 12 });
  assert.equal(applyResidentGesture(info, 11), "eye_greeting");
  assert.equal(info.group.userData.rig.arms[0].rotation.x, 0);
  assert.equal(gestureKind(info, 13), null);
  assert.equal(gestureKind(person({ greetingUntil: 12 }), 11), "bow");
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

test("headless resident gets a soft eye greeting", () => {
  const info = person({ residentKind: "mori", greetingUntil: 12 });
  info.group.userData.rig.head = null;
  assert.equal(applyResidentGesture(info, 11.25), "eye_greeting");
  assert.ok(info.group.userData.rig.eyes[0].mesh.scale.y > 0);
});
