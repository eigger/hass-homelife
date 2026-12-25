import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { buildClayHuman, HUMAN_BONES, humanBodyOps, humanPalette } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { fieldOf, surfaceOf } from "../../custom_components/homelife/frontend/scene/sdf-mesh.js";
import { buildCharacterModel } from "../../custom_components/homelife/frontend/scene/character-models.js";
import { attachProp, handSocket, heightIn } from "../../custom_components/homelife/frontend/scene/character-rig.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { blendPose, carryPoseBlend } from "../../custom_components/homelife/frontend/scene/pose-blend.js";

const PEOPLE = ["person_casual", "person_cozy", "person_glasses", "person_formal", "person_active", "person_classic", "person_relaxed", "person_maker"];
// The joint layout every pose, seat and prop was tuned against (clay people before MOT-02).
const HIP_X = 0.036, HIP_Y = 0.128, SHOULDER_X = 0.074, SHOULDER_Y = 0.238, SPLAY = 0.22, HEAD_Y = 0.37;
const armPoint = (s, t, z = 0) => [s * (SHOULDER_X + Math.sin(SPLAY) * t), SHOULDER_Y - Math.cos(SPLAY) * t, z];

function person(kind = "person_casual", quality = "low") {
  const g = new THREE.Group();
  g.position.set(0.4, 0.02, -0.3);
  g.rotation.y = 0.7;
  g.scale.setScalar(1.3);
  g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: false, root: g };
  buildClayHuman({ quality, sharedMaterials: new Set() }, g, kind, "#c86a4a", null);
  g.updateMatrixWorld(true);
  return { g, rig: g.userData.rig, body: g.children.find((child) => child.isSkinnedMesh) };
}

// A joint's pivot in the resident group's own frame.
const local = (g, node) => g.worldToLocal(node.getWorldPosition(new THREE.Vector3())).toArray();
const near = (actual, expected, message, eps = 1e-6) => {
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(actual[i] - expected[i]) < eps, `${message}: ${actual} vs ${expected}`);
};

test("clay people have the extended skeleton in a fixed order", () => {
  for (const kind of PEOPLE) {
    const { rig, body } = person(kind);
    const bones = body.skeleton.bones;
    assert.equal(bones.length, 11, kind);
    assert.deepEqual(HUMAN_BONES, ["root", "pelvis", "spine", "hipL", "hipR", "kneeL", "kneeR", "shoulderL", "shoulderR", "elbowL", "elbowR"]);
    assert.deepEqual(bones, [bones[0], rig.pelvis, rig.spine, ...rig.legs, ...rig.knees, ...rig.arms, ...rig.elbows], kind);
    assert.equal(bones[0].name, "clay-body-root");
    assert.equal(rig.hands.length, 2);
    for (const hand of rig.hands) assert.ok(!bones.includes(hand), "hands are sockets, not weighted");
    // Every weighted index is a real bone and the (up to four) weights add up.
    const { skinIndex, skinWeight } = body.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      for (const axis of ["getX", "getY", "getZ", "getW"]) assert.ok(skinIndex[axis](i) < 11);
      assert.ok(Math.abs(skinWeight.getX(i) + skinWeight.getY(i) + skinWeight.getZ(i) + skinWeight.getW(i) - 1) < 1e-5);
    }
    // The torso splits between pelvis and spine, the limbs between their two joints. The hips
    // mostly hide under the waist, so they only share the thigh tops.
    const owned = new Set(), shared = new Set();
    for (let i = 0; i < skinIndex.count; i++) {
      if (skinWeight.getX(i) > 0.5) owned.add(skinIndex.getX(i));
      if (skinWeight.getY(i) > 0.2) shared.add(skinIndex.getY(i));
      for (const axis of ["getX", "getY", "getZ", "getW"]) {
        if (skinIndex[axis](i) === 0) assert.equal(skinWeight[axis](i), 0, "the root bone keeps no weight");
      }
    }
    for (const bone of [1, 2, 5, 6, 7, 8, 9, 10]) assert.ok(owned.has(bone), `${kind}: ${HUMAN_BONES[bone]} owns vertices`);
    if (kind !== "person_cozy") for (const bone of [3, 4]) assert.ok(owned.has(bone) || shared.has(bone), `${kind}: ${HUMAN_BONES[bone]} weighted`);
  }
});

test("unbent, the new bones deform the body exactly like the parts they split", () => {
  // Folding each new bone back into its body part (pelvis and spine into the torso root, knee into
  // hip, elbow into shoulder) gives the one-bone-per-part weights every existing pose was made with.
  const part = [0, 0, 0, 3, 4, 3, 4, 7, 8, 7, 8];
  for (const kind of PEOPLE) {
    const ops = humanBodyOps(kind, humanPalette(kind, "#c86a4a", null));
    const options = { bounds: [-0.17, -0.004, -0.085, 0.17, 0.32, 0.105], cell: 0.0135, boneCount: 11, boneBlend: 0.006 };
    const split = surfaceOf(ops, options);
    const whole = surfaceOf(ops.map(({ group, bones, seam, ...op }) => (op.op === "add" ? { ...op, bone: group ?? op.bone } : op)), options);
    assert.deepEqual(split.position, whole.position, kind);
    const folded = new Float64Array(11);
    for (let n = 0; n < whole.position.length / 3; n++) {
      folded.fill(0);
      for (let k = 0; k < 4; k++) folded[part[split.skinIndex[n * 4 + k]]] += split.skinWeight[n * 4 + k];
      for (let k = 0; k < 2; k++) {
        const bone = whole.skinIndex[n * 4 + k];
        const weight = whole.skinWeight[n * 4 + k];
        if (weight > 0) assert.ok(Math.abs(folded[bone] - weight) < 1e-6, `${kind} vertex ${n}: ${HUMAN_BONES[bone]} ${folded[bone]} vs ${weight}`);
      }
    }
  }
});

test("existing joints keep their places and new joints rest straight", () => {
  for (const kind of PEOPLE) {
    const { g, rig } = person(kind);
    const check = (label) => {
      g.updateMatrixWorld(true);
      for (const [i, s] of [[0, -1], [1, 1]]) {
        near(local(g, rig.legs[i]), [s * HIP_X, HIP_Y, 0], `${kind} ${label} hip`);
        near(local(g, rig.arms[i]), [s * SHOULDER_X, SHOULDER_Y, 0], `${kind} ${label} shoulder`);
      }
      near(local(g, rig.head), [0, HEAD_Y, 0], `${kind} ${label} head`);
      near(local(g, rig.pelvis), [0, HIP_Y, 0], `${kind} ${label} pelvis`);
      near(local(g, rig.spine), [0, 0.19, 0], `${kind} ${label} spine`);
      for (const node of [rig.pelvis, rig.spine]) assert.deepEqual(node.rotation.toArray().slice(0, 3), [0, 0, 0]);
      // A walking leg bends at the knee; everything else that moves there rests straight.
      for (const node of [...(label === "walk" || label === "cook" ? [] : rig.knees), ...rig.elbows]) assert.equal(node.rotation.x, 0);
    };
    check("built");
    // At rest the new joints sit on the arm and leg shapes: the elbow and hand ball along the arm.
    for (const [i, s] of [[0, -1], [1, 1]]) {
      near(local(g, rig.elbows[i]), armPoint(s, 0.05), `${kind} elbow`);
      near(local(g, rig.hands[i]), armPoint(s, 0.094, 0.007), `${kind} hand`);
      assert.ok(Math.abs(local(g, rig.knees[i])[1] - 0.09) < 1e-9);
    }
    // Shoulders keep their splay as seen from the resident group.
    const turn = new THREE.Quaternion();
    for (const [i, s] of [[0, -1], [1, 1]]) {
      rig.arms[i].getWorldQuaternion(turn).premultiply(g.getWorldQuaternion(new THREE.Quaternion()).invert());
      assert.ok(Math.abs(new THREE.Euler().setFromQuaternion(turn).z - s * SPLAY) < 1e-9);
    }
    assert.ok(Math.abs(heightIn(rig.head, g) - HEAD_Y) < 1e-9);
    assert.ok(Math.abs(heightIn(rig.legs[0], g) - HIP_Y) < 1e-9);
    // Activities outside the pose table (and table activities during player attention or a walk)
    // only turn the old joints; a stray value left on a new joint (or a crouch and a reached arm's
    // splay from a table pose) is cleared.
    for (const info of [
      { activity: "sweep", focused: true, time: 1.3, phase: 2 }, { activity: "walk", walking: true, time: 0.4 },
      { activity: "tv", sitting: true, motion: false }, { activity: "rest", motion: false },
      { activity: "cook", walking: true, time: 0.7 },
    ]) {
      rig.elbows[1].rotation.x = 0.8;
      rig.spine.rotation.y = 0.3;
      rig.pelvis.position.y = 0.1;
      rig.arms[0].rotation.z = 0.4;
      applyCharacterMotion(rig, { phase: 0, ...info });
      check(info.activity);
      assert.equal(rig.arms[0].rotation.z, -SPLAY);
    }
  }
});

test("bending knees and elbows 90° keeps a whole clay surface on every quality", () => {
  for (const quality of ["low", "balanced", "high"]) {
    for (const kind of ["person_casual", "person_cozy", "person_maker"]) {
      const { g, rig, body } = person(kind, quality);
      const count = body.geometry.attributes.position.count;
      const index = body.geometry.index.array;
      const at = () => {
        g.updateMatrixWorld(true);
        // Skinned positions in the body's own frame, which is the resident group's.
        return Array.from({ length: count }, (_, i) => body.getVertexPosition(i, new THREE.Vector3()));
      };
      const rest = at();
      const joints = [...rig.knees, ...rig.elbows].map((node) => new THREE.Vector3(...local(g, node)));
      const restHand = new THREE.Vector3(...local(g, rig.hands[1]));
      for (const knee of rig.knees) knee.rotation.x = Math.PI / 2;
      for (const elbow of rig.elbows) elbow.rotation.x = -Math.PI / 2;
      const bent = at();
      const label = `${kind} ${quality}`;
      assert.ok(bent.every((p) => Number.isFinite(p.x + p.y + p.z)), label);
      let restEdge = 0, foldEdge = 0;
      const nearJoint = (p) => joints.some((joint) => joint.distanceTo(p) < 0.035);
      for (let t = 0; t < index.length; t += 3) {
        const tri = [index[t], index[t + 1], index[t + 2]];
        for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
          restEdge = Math.max(restEdge, rest[tri[a]].distanceTo(rest[tri[b]]));
          if (tri.every((i) => nearJoint(rest[i]))) foldEdge = Math.max(foldEdge, bent[tri[a]].distanceTo(bent[tri[b]]));
        }
      }
      // The fold stretches a little but never tears into long slivers.
      assert.ok(foldEdge < restEdge * 2.6, `${label}: fold ${foldEdge} rest ${restEdge}`);
      for (const joint of [...rig.knees, ...rig.elbows]) {
        const pivot = new THREE.Vector3(...local(g, joint));
        // The limb keeps its thickness around the bent pivot instead of pinching to a point.
        assert.ok(Math.min(...bent.map((p) => p.distanceTo(pivot))) > 0.015, `${label}: pinched at ${joint.name}`);
      }
      // Shins swing back and forearms forward; the hand ball follows its socket.
      for (const [i, knee] of rig.knees.entries()) {
        const pivot = local(g, knee);
        const shoe = bent.filter((p, n) => rest[n].y < 0.03 && (i ? rest[n].x : -rest[n].x) > 0.02);
        const bad = shoe.find((p) => p.z >= pivot[2]);
        assert.ok(shoe.length > 4 && !bad, `${label}: shoe ${i} ${bad?.toArray()} knee ${pivot}`);
      }
      const hand = new THREE.Vector3(...local(g, rig.hands[1]));
      assert.ok(hand.z > restHand.z + 0.03, label);
      // The hand ball's surface (radius 0.028) keeps its distance from the socket. Vertices where
      // the ball touches the hip are shared with the pelvis and stay behind, as with a raised arm.
      const { skinIndex, skinWeight } = body.geometry.attributes;
      const ball = bent.filter((p, n) => rest[n].distanceTo(restHand) < 0.031 && skinIndex.getX(n) === 10 && skinWeight.getX(n) > 0.95);
      assert.ok(ball.length > 4, label);
      for (const p of ball) assert.ok(p.distanceTo(hand) < 0.034, `${label}: hand ${p.distanceTo(hand)}`);
    }
  }
});

test("attachProp holds props in hand sockets and falls back for older models", () => {
  const { g, rig } = person();
  const cup = new THREE.Group();
  assert.equal(attachProp(rig, cup, { hand: 1, offset: [0, 0.01, 0.02], rotation: [0.3, 0, 0] }), rig.hands[1]);
  assert.deepEqual(cup.position.toArray(), [0, 0.01, 0.02]);
  assert.equal(cup.rotation.x, 0.3);
  const basket = new THREE.Group();
  assert.equal(attachProp(rig, basket, { hand: "both" }), rig.hands[1]);
  const mop = new THREE.Group();
  assert.equal(attachProp(rig, mop), g);
  assert.equal(attachProp(rig, new THREE.Group(), { hand: 0 }), rig.hands[0]);
  // The prop follows the bent elbow.
  rig.elbows[1].rotation.x = -Math.PI / 2;
  g.updateMatrixWorld(true);
  const held = rig.hands[1].localToWorld(new THREE.Vector3(0, 0.01, 0.02));
  near(cup.getWorldPosition(new THREE.Vector3()).toArray(), held.toArray(), "cup");
  assert.ok(local(g, cup)[2] > 0.025, "the cup comes forward with the forearm");

  for (const [kind, reach] of [["robot", 0.075]]) {
    const model = new THREE.Group();
    model.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: false, root: model };
    buildCharacterModel({ quality: "low", sharedMaterials: new Set() }, model, kind, "#6bb7d8");
    const old = model.userData.rig;
    assert.equal(old.hands, undefined);
    const tool = new THREE.Group();
    const socket = attachProp(old, tool, { hand: 1 });
    assert.equal(socket.parent, old.arms[1]);
    assert.equal(socket.position.y, -reach);
    assert.equal(handSocket(old, 1), socket, "the socket is made once");
    assert.equal(attachProp(old, new THREE.Group()), model);
  }
  // No arms at all (Mori before drawing, pets): the prop stays on the group.
  const mori = new THREE.Group();
  mori.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: false, root: mori };
  buildCharacterModel({ quality: "low", sharedMaterials: new Set() }, mori, "mori", "#98bd5e");
  assert.equal(attachProp(mori.userData.rig, new THREE.Group(), { hand: 1 }), mori);
  assert.equal(handSocket(mori.userData.rig, 0), null);
});

test("pose blending covers the new joints and carries between clay people", () => {
  const { rig } = person();
  const info = { activity: "cook", time: 0 };
  applyCharacterMotion(rig, { ...info, motion: false });
  blendPose(rig, info, 0);
  const channels = rig.poseBlend.channels.map(([target]) => target);
  for (const node of [rig.pelvis, rig.spine]) assert.ok(channels.includes(node.rotation));
  for (const node of [...rig.knees, ...rig.elbows]) assert.ok(channels.includes(node.rotation));
  // A changed pose cross-fades a new joint from its last value.
  rig.elbows[1].rotation.x = 0;
  blendPose(rig, info, 0.1);
  rig.elbows[1].rotation.x = -1;
  blendPose(rig, { activity: "wash", time: 0.2 }, 0.2);
  assert.equal(rig.elbows[1].rotation.x, 0);
  rig.elbows[1].rotation.x = -1;
  blendPose(rig, { activity: "wash", time: 0.35 }, 0.35);
  assert.ok(rig.elbows[1].rotation.x < 0 && rig.elbows[1].rotation.x > -1);
  const next = person("person_maker").rig;
  carryPoseBlend(rig, next);
  assert.equal(next.poseBlend.channels.length, rig.poseBlend.channels.length);
  // A robot has no bending joints, so it starts fresh.
  const robot = new THREE.Group();
  robot.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: false, root: robot };
  buildCharacterModel({ quality: "low", sharedMaterials: new Set() }, robot, "robot", "#6bb7d8");
  carryPoseBlend(rig, robot.userData.rig);
  assert.equal(robot.userData.rig.poseBlend, undefined);
});

test("all clay character SDF meshes are closed with consistent outward winding across qualities", () => {
  const PETS = ["cat", "dog", "dog_shiba", "dog_husky", "fox"];
  for (const quality of ["low", "balanced", "high"]) {
    for (const kind of [...PEOPLE, ...PETS]) {
      const g = new THREE.Group();
      const isPet = PETS.includes(kind);
      g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: isPet, root: g };
      buildCharacterModel({ quality, sharedMaterials: new Set(), animatedTails: [] }, g, kind, "#6c92b8", {});
      let meshIndex = 0;
      g.traverse((node) => {
        if (!node.isMesh || node.material?.customProgramCacheKey?.() !== "homelife-clay") return;
        const pos = node.geometry.getAttribute("position");
        const nor = node.geometry.getAttribute("normal");
        const arr = node.geometry.getIndex().array;
        const edgeCount = new Map();
        const dirEdges = new Map();
        let aligned = 0;
        const totalTris = arr.length / 3;
        const addEdge = (a, b) => {
          const lo = Math.min(a, b), hi = Math.max(a, b);
          const key = lo * 1000000 + hi;
          edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
          const dkey = a * 1000000 + b;
          dirEdges.set(dkey, (dirEdges.get(dkey) || 0) + 1);
        };
        for (let t = 0; t < arr.length; t += 3) {
          const a = arr[t], b = arr[t + 1], c = arr[t + 2];
          addEdge(a, b); addEdge(b, c); addEdge(c, a);
          const ux = pos.getX(b) - pos.getX(a), uy = pos.getY(b) - pos.getY(a), uz = pos.getZ(b) - pos.getZ(a);
          const vx = pos.getX(c) - pos.getX(a), vy = pos.getY(c) - pos.getY(a), vz = pos.getZ(c) - pos.getZ(a);
          const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
          const dot = fx * (nor.getX(a) + nor.getX(b) + nor.getX(c))
            + fy * (nor.getY(a) + nor.getY(b) + nor.getY(c))
            + fz * (nor.getZ(a) + nor.getZ(b) + nor.getZ(c));
          if (dot > 0) aligned++;
        }
        let boundary = 0, manifoldFlips = 0;
        for (const count of edgeCount.values()) if (count === 1) boundary++;
        for (const [dkey, count] of dirEdges) {
          if (count <= 1) continue;
          const a = Math.floor(dkey / 1000000), b = dkey % 1000000;
          if (edgeCount.get(Math.min(a, b) * 1000000 + Math.max(a, b)) === 2) manifoldFlips++;
        }
        const label = `${kind} ${quality} mesh#${meshIndex++}`;
        assert.equal(boundary, 0, `${label}: open boundary edges`);
        assert.equal(manifoldFlips, 0, `${label}: flipped manifold edges`);
        assert.ok(aligned / totalTris > 0.99, `${label}: normal alignment ${aligned}/${totalTris}`);
      });
    }
  }
});

test("human shoes stay separated across the midline without stretching webs while walking", () => {
  for (const kind of ["person_casual", "person_maker", "person_active"]) {
    const field = fieldOf(humanBodyOps(kind, humanPalette(kind, "#6c92b8", null)));
    for (let y = 0; y <= 0.05; y += 0.005) {
      for (let z = -0.05; z <= 0.08; z += 0.005) {
        assert.ok(field(0, y, z) > 0, `${kind} shoes fused at y=${y}, z=${z}`);
      }
    }
    const { g, rig, body } = person(kind, "balanced");
    const pos = body.geometry.getAttribute("position");
    const index = body.geometry.index.array;
    const rest = Array.from({ length: pos.count }, (_, i) => body.getVertexPosition(i, new THREE.Vector3()));
    applyCharacterMotion(rig, { walking: true, motion: true, gaitPhase: Math.PI / 2, gaitStrength: 1, residentKind: kind });
    g.updateMatrixWorld(true);
    const walked = Array.from({ length: pos.count }, (_, i) => body.getVertexPosition(i, new THREE.Vector3()));
    let maxShoeStretch = 0;
    for (let t = 0; t < index.length; t += 3) {
      const tri = [index[t], index[t + 1], index[t + 2]];
      for (const [a, b] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
        const y = (rest[a].y + rest[b].y) / 2;
        if (y >= 0.05) continue;
        const d0 = rest[a].distanceTo(rest[b]);
        if (d0 <= 0.002) continue;
        maxShoeStretch = Math.max(maxShoeStretch, walked[a].distanceTo(walked[b]) / d0);
      }
    }
    assert.ok(maxShoeStretch < 2.5, `${kind} shoe stretch ${maxShoeStretch.toFixed(2)}x`);
  }
});
