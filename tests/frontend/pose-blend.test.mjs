import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { POSE_BLEND_SECONDS, blendPose, carryPoseBlend } from "../../custom_components/homelife/frontend/scene/pose-blend.js";

const makeRig = () => ({
  root: new THREE.Group(),
  head: new THREE.Group(),
  legs: [new THREE.Group(), new THREE.Group()],
  arms: [new THREE.Group(), new THREE.Group()],
  eyes: [],
});

// One rendered frame: the motion rules write the target pose, then the blend eases toward it.
function frame(rig, info, time) {
  applyCharacterMotion(rig, { ...info, time, motion: true });
  return blendPose(rig, info, time);
}

test("a steady pose passes through the blend unchanged", () => {
  const rig = makeRig();
  const info = { activity: "wash", washStep: "face" };
  for (let t = 0; t < 1; t += 0.05) {
    assert.equal(frame(rig, info, t), 1);
    const expected = makeRig();
    applyCharacterMotion(expected, { ...info, time: t, motion: true });
    assert.equal(rig.head.rotation.x, expected.head.rotation.x);
    assert.equal(rig.arms[1].rotation.x, expected.arms[1].rotation.x);
  }
});

test("a pose change cross-fades from the last pose and settles on the new one", () => {
  const rig = makeRig();
  const info = { activity: "wash", washStep: "face" };
  for (let t = 0; t <= 0.5; t += 0.05) frame(rig, info, t);
  const before = rig.head.rotation.x;
  info.washStep = "teeth";
  const start = 0.55;
  assert.equal(frame(rig, info, start), 0);
  assert.ok(Math.abs(rig.head.rotation.x - before) < 1e-6, "the first frame keeps the old pose");
  let previous = rig.head.rotation.x;
  for (let t = start + 0.05; t < start + POSE_BLEND_SECONDS; t += 0.05) {
    const weight = frame(rig, info, t);
    assert.ok(weight > 0 && weight < 1);
    assert.ok(rig.head.rotation.x < previous, "the head rises steadily toward the new pitch");
    previous = rig.head.rotation.x;
  }
  assert.equal(frame(rig, info, start + POSE_BLEND_SECONDS + 0.01), 1);
  assert.ok(Math.abs(rig.head.rotation.x - 0.04) < 1e-6);
});

test("a pose after a long pause starts without a blend", () => {
  const rig = makeRig();
  const info = { activity: "wash", washStep: "face" };
  frame(rig, info, 0);
  info.washStep = "teeth";
  // Reduced motion or a hidden tab: no frames for a while, then the new pose.
  assert.equal(frame(rig, info, 2), 1);
  assert.ok(Math.abs(rig.head.rotation.x - 0.04) < 1e-6);
  // Time running backwards (a new clock) also starts fresh.
  info.washStep = "face";
  assert.equal(frame(rig, info, 1), 1);
});

test("a rebuilt model continues the cross-fade and new joints restart it", () => {
  const rig = makeRig();
  const info = { activity: "wash", washStep: "face" };
  for (let t = 0; t <= 0.5; t += 0.05) frame(rig, info, t);
  const before = rig.head.rotation.x;
  const rebuilt = makeRig();
  carryPoseBlend(rig, rebuilt);
  info.washStep = "teeth";
  assert.equal(frame(rebuilt, info, 0.55), 0);
  assert.ok(Math.abs(rebuilt.head.rotation.x - before) < 1e-6);
  assert.notEqual(rebuilt.poseBlend.channels[0][0], rig.poseBlend.channels[0][0]);
  // A rig that gained an arm (Mori's drawing arms) cannot reuse the old channels.
  const grown = makeRig();
  grown.arms.push(new THREE.Group());
  carryPoseBlend(rig, grown);
  assert.equal(grown.poseBlend, undefined);
  assert.equal(frame(grown, info, 0.6), 1);
  rebuilt.arms.push(new THREE.Group());
  assert.equal(frame(rebuilt, info, 0.6), 1);
});

test("a pet's body and head blend with its legs", () => {
  const pet = {
    pet: true, legs: Array.from({ length: 4 }, () => new THREE.Group()), arms: [], eyes: [],
    petPose: { body: new THREE.Group(), head: new THREE.Group(), tailPivot: new THREE.Group(), tuckedTail: new THREE.Group() },
  };
  const info = { activity: "rest" };
  for (let t = 0; t <= 0.5; t += 0.05) frame(pet, info, t);
  info.activity = "eat_bowl";
  frame(pet, info, 0.55);
  frame(pet, info, 0.55 + POSE_BLEND_SECONDS / 2);
  const head = pet.petPose.head;
  assert.ok(head.rotation.x > 0.1 && head.rotation.x < 0.9, String(head.rotation.x));
  assert.ok(head.position.y > 0.125 && head.position.y < 0.218, String(head.position.y));
});
