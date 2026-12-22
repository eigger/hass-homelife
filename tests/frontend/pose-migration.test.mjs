// MOT-04: the remaining activities moved into the pose table. Models without a spine keep the
// still poses they had before the move, and the pen, dumbbells and ball ride the hand sockets.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { attachProp } from "../../custom_components/homelife/frontend/scene/character-rig.js";
import { equipWeights } from "../../custom_components/homelife/frontend/scene/characters.js";
import { equipArtist } from "../../custom_components/homelife/frontend/scene/projects.js";
import { ballWorldPosition, throwArm } from "../../custom_components/homelife/frontend/scene/pet-ball.js";
import { humanBodyOps, humanPalette } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { fieldOf } from "../../custom_components/homelife/frontend/scene/sdf-mesh.js";

function renderer() {
  const r = Object.create(Diorama3DRenderer.prototype);
  r.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  r.animatedTails = [];
  r.houseRoot = new THREE.Group();
  return r;
}
const worldOf = (node) => { node.updateWorldMatrix(true, false); return node.getWorldPosition(new THREE.Vector3()); };

// Poses of robots and Mori taken on main before the move: still (motion off, while the player looks
// at them, lounging) and moving (mid-cycle, walking while cleaning, greeting), with and without a
// held prop, each from the rest splay (a robot's arm splay is only written by a cheer).
// Keys: kind|prop|activity|step|options. The throwing arm now follows the ball's flight, so only
// its still pose is compared.
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/legacy-still-poses.json", import.meta.url)));

test("robots and Mori keep their still poses for every activity after the move", () => {
  const r = renderer();
  let compared = 0;
  for (const kind of ["robot", "mori"]) {
    for (const withProp of [false, true]) {
      const rig = r._buildCharacterGroup(kind, "#6c92b8", 0, 0, false).group.userData.rig;
      if (withProp) {
        rig.prop = new THREE.Group();
        attachProp(rig, rig.prop);
      }
      const splay = rig.arms.map((arm) => arm.rotation.z);
      for (const [key, expected] of Object.entries(FIXTURE)) {
        const [k, prop, activity, step, options] = key.split("|");
        if (k !== kind || prop !== String(withProp)) continue;
        const moving = !options.includes('"motion":false') && !options.includes('"focused":true');
        if (moving && step.includes('"throw"')) continue;
        if (rig.prop) { rig.prop.position.set(0, 0, 0); rig.prop.rotation.set(0, 0, 0); }
        rig.arms.forEach((arm, i) => { arm.rotation.z = splay[i]; });
        applyCharacterMotion(rig, { activity, ...JSON.parse(step), ...JSON.parse(options) });
        const values = [...(rig.head ? rig.head.rotation.toArray().slice(0, 3) : []), rig.root.rotation.z];
        for (const arm of rig.arms) values.push(arm.rotation.x, arm.rotation.z);
        for (const leg of rig.legs) values.push(leg.rotation.x, leg.position.y);
        if (rig.prop) values.push(...rig.prop.position.toArray(), ...rig.prop.rotation.toArray().slice(0, 3), +rig.prop.visible);
        assert.equal(values.length, expected.length, key);
        for (const [i, v] of values.entries()) assert.ok(Math.abs(v - expected[i]) < 2e-6, `${key} [${i}] ${v} vs ${expected[i]}`);
        compared++;
      }
    }
  }
  assert.ok(compared > 1800, `compared ${compared}`);
});

test("a seated reader holds the book by its near corners", () => {
  const g = renderer()._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, true, false, true).group;
  const rig = g.userData.rig;
  applyCharacterMotion(rig, { activity: "read", sitting: true, motion: false });
  g.updateMatrixWorld(true);
  for (const [hand, x] of [[1, 0.07], [0, -0.07]]) {
    const corner = rig.book.localToWorld(new THREE.Vector3(x, -0.012, -0.055));
    assert.ok(worldOf(rig.hands[hand]).distanceTo(corner) / g.scale.y < 2e-3, `hand ${hand}`);
  }
  assert.ok(rig.spine.rotation.x < 0.2, "no hunching over the book");
  // Player attention keeps the simple pose with the book held up.
  applyCharacterMotion(rig, { activity: "read", sitting: true, focused: true, motion: false });
  assert.ok(rig.arms.every((arm) => Math.abs(arm.rotation.x + 1.08) < 1e-9));
});

test("one hand turns the page while the other supports the book through two cycles", () => {
  for (const seated of [false, true]) {
    const g = renderer()._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, seated, false, true).group;
    g.rotation.y = 1.25;
    g.scale.setScalar(1.3);
    const rig = g.userData.rig;
    const leaf = rig.book.userData.leaf;
    const pose = (time, options) => {
      applyCharacterMotion(rig, { activity: "read", sitting: seated, time, ...options });
      return rig.head.rotation.y;
    };
    pose(0);
    const support = worldOf(rig.hands[0]), corner = worldOf(rig.hands[1]);
    for (const t of [0, 9.2]) {
      pose(t + 0.3);
      assert.ok(leaf.visible);
      const grip = leaf.localToWorld(new THREE.Vector3(0.077, 0, -0.051));
      assert.ok(worldOf(rig.hands[1]).distanceTo(grip) < 0.01);
      pose(t + 0.65);
      assert.ok(leaf.rotation.z > 1.5 && worldOf(rig.hands[1]).distanceTo(corner) > 0.02);
      assert.ok(worldOf(rig.hands[0]).distanceTo(support) < 1e-6);
      assert.ok(pose(t + 1.21) < pose(t + 1.98));
      assert.equal(leaf.visible, false);
      assert.ok(worldOf(rig.hands[1]).distanceTo(corner) < 1e-6);
    }
    for (const options of [{ walking: true }, { arriving: true }, { focused: true }, { reaction: "greet" }, { motion: false }]) {
      pose(0.6);
      pose(0.6, options);
      assert.equal(leaf.visible, false);
      assert.equal(rig.book.visible, !(options.walking || options.arriving));
    }
  }
});

test("the pen and the dumbbells ride the hand sockets and follow the elbows", () => {
  const r = renderer();
  const g = r._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, false).group;
  const rig = g.userData.rig;
  equipArtist(rig, { kind: "sketch", stage: "draft" }, false);
  assert.equal(rig.instrument.parent, rig.hands[1]);
  applyCharacterMotion(rig, { activity: "create", motion: false });
  assert.equal(rig.instrument.visible, true);
  // The drawing hand strokes at the tool's rate: the pen moves with it.
  const pen = [0.2, 0.35, 0.5].map((time) => {
    applyCharacterMotion(rig, { activity: "create", time });
    return worldOf(rig.instrument);
  });
  assert.ok(pen[0].distanceTo(pen[1]) > 1e-3 || pen[1].distanceTo(pen[2]) > 1e-3, "the pen moves");
  equipWeights(rig);
  assert.deepEqual(rig.weights.map((weight) => weight.parent), rig.hands);
  // A curl bends the elbow, and the weight stays in the hand.
  const heights = [];
  for (let time = 0; time < 3.4; time += 0.2) {
    applyCharacterMotion(rig, { activity: "exercise_lift", time });
    assert.ok(rig.weights.every((weight) => weight.visible));
    g.updateMatrixWorld(true);
    heights.push(worldOf(rig.weights[1]).y);
    assert.ok(worldOf(rig.weights[1]).distanceTo(worldOf(rig.hands[1])) / g.scale.y < 4e-3);
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > 0.02 * g.scale.y, "the weight rises and falls");
  // The plates stay out of the body through the curl.
  const ops = humanBodyOps("person_casual", humanPalette("person_casual", "#6c92b8", null));
  const torso = fieldOf(ops.filter((op) => op.group === ops[0].group));
  const v = new THREE.Vector3();
  for (let time = 0; time < 3.4; time += 0.25) {
    applyCharacterMotion(rig, { activity: "exercise_lift", time });
    g.updateMatrixWorld(true);
    for (const weight of rig.weights) {
      weight.traverse((mesh) => {
        if (!mesh.isMesh) return;
        const positions = mesh.geometry.attributes.position;
        for (let i = 0; i < positions.count; i++) {
          const world = mesh.localToWorld(v.fromBufferAttribute(positions, i));
          const s = rig.spine.worldToLocal(world.clone()).add(rig.spine.position).add(new THREE.Vector3(0, rig.pelvisY, 0));
          assert.ok(torso(s.x, s.y, s.z) > -0.004, `plate inside the torso at ${time}`);
        }
      });
    }
  }
  // A robot's dumbbells and pen sit at its own hand ball.
  const robot = r._buildCharacterGroup("robot", "#6c92b8", 0, 0, false).group.userData.rig;
  equipWeights(robot);
  equipArtist(robot, { kind: "memo", stage: "draft" }, false);
  assert.equal(robot.weights[0].parent.position.y, -0.075);
  assert.equal(robot.instrument.parent, robot.weights[1].parent);
});

test("a thrown ball leaves the thrower's hand in step with the arm", () => {
  assert.equal(throwArm(1.3, false), -2.2);
  // The arm winds up and swings without jumps, and is held out through the flight.
  let previous = throwArm(0);
  for (let t = 0.01; t < 4.8; t += 0.01) {
    const a = throwArm(t);
    assert.ok(Math.abs(a - previous) < 0.2, `arm jumps at ${t}`);
    previous = a;
  }
  assert.equal(throwArm(0.72 + 0.4), throwArm(0.72 + 0.8));
  const r = renderer();
  const group = r._buildCharacterGroup("person_casual", "#6c92b8", 0, 0, false).group;
  group.position.set(0.3, 0.02, -0.2);
  group.rotation.y = 0.6;
  const rig = group.userData.rig;
  const thrower = { group, baseScale: group.scale.y };
  const out = new THREE.Vector3();
  for (const time of [0.1, 0.4, 0.65, 0.71]) {
    applyCharacterMotion(rig, { activity: "play", ballStep: "throw", time });
    group.updateMatrixWorld(true);
    ballWorldPosition(out, { thrower }, time, true);
    assert.ok(out.distanceTo(worldOf(rig.hands[1])) < 1e-6, `in the hand at ${time}`);
  }
  // Right after the release it starts from where the hand let go.
  applyCharacterMotion(rig, { activity: "play", ballStep: "throw", time: 0.73 });
  const hand = worldOf(rig.hands[1]);
  ballWorldPosition(out, { thrower }, 0.73, true);
  assert.ok(out.distanceTo(hand) < 0.02, "no jump at the release");
  ballWorldPosition(out, { thrower }, 1.2, true);
  assert.ok(out.distanceTo(hand) > 0.1, "then it flies");
  // Reduced motion: held up in the raised hand.
  applyCharacterMotion(rig, { activity: "play", ballStep: "throw", motion: false });
  ballWorldPosition(out, { thrower }, 0, false);
  assert.ok(out.distanceTo(worldOf(rig.hands[1])) < 1e-6);
  assert.ok(worldOf(rig.hands[1]).y > worldOf(rig.arms[1]).y, "the hand is raised");
});
