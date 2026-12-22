// Poses of the residents that are not people (pets, the robot, Mori) for companion-motion.test.mjs.
// companion-still-poses.json was first taken before ACT-70..73. To accept an intended change, run
//   node tests/frontend/fixtures/companion-poses.mjs hot_rest,cold_rest
// which rewrites the entries of those activities only and refuses when any other entry differs.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as THREE from "../../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../../custom_components/homelife/frontend/character-motion.js";
import { Diorama3DRenderer } from "../../../custom_components/homelife/frontend/diorama-scene.js";

export const FILE = new URL("./companion-still-poses.json", import.meta.url);

export function build(kind) {
  const r = Object.create(Diorama3DRenderer.prototype);
  r.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  r.animatedTails = [];
  r.houseRoot = new THREE.Group();
  const { group } = r._buildCharacterGroup(kind, "#6c92b8", 0, 0, false);
  group.position.set(0, 0, 0);
  group.scale.setScalar(1);
  return group.userData.rig;
}

const PETS = ["", "rest", "sit", "groom", "play", "window", "airflow", "music", "warm_hands", "fresh_air", "eat_bowl", "pet_alert",
  "hot_rest", "cold_rest", "tired_rest", "chase_vacuum", "flee_vacuum", "sleep"];
const OTHERS = ["", "rest", "sit", "tv", "read", "drink", "hot_rest", "cold_rest", "tired_rest", "airflow", "music", "vacuum",
  "fresh_air", "window", "warm_hands", "shared_win", "shared_lose", "shared_think", "admire", "charge"];
const STEPS = {
  rest: [{ petBedStep: "circle" }, { petBedStep: "stretch" }, { catTreeStep: "climb" }, { catTreeStep: "perch" }, { catTreeStep: "descend" }],
  play: [{ ballStep: "chase" }, { ballStep: "fetch" }, { ballStep: "roll" }],
  flee_vacuum: [{ catTreeStep: "perch" }],
};
const VIEWS = {
  still: { motion: false }, moving: { time: 1.37, phase: 2 }, later: { time: 6.1, phase: 2 },
  seat: { sitting: true, reclined: true, motion: false }, walk: { walking: true, gaitPhase: 0.7 },
  focused: { focused: true, focusYaw: 0.3, time: 0.5 }, greet: { reaction: "greet", time: 0.9 }, sleep: { sleeping: true, motion: false },
};
const at = new THREE.Vector3(), turn = new THREE.Quaternion();

function values(rig) {
  const out = [rig.root.rotation.z];
  if (rig.head) out.push(...rig.head.rotation.toArray().slice(0, 3));
  for (const arm of rig.arms) out.push(arm.rotation.x, arm.rotation.z);
  for (const leg of rig.legs) out.push(leg.rotation.x, leg.rotation.z, leg.position.y);
  const pet = rig.petPose;
  if (pet) {
    out.push(...pet.body.position.toArray(), ...pet.body.rotation.toArray().slice(0, 3), ...pet.head.position.toArray(),
      ...pet.head.rotation.toArray().slice(0, 3), pet.tailPivot.rotation.x, +pet.tailPivot.visible, +pet.tuckedTail.visible);
  }
  // Where the face and the leaves end up in the resident's frame, whatever they hang from.
  rig.root.updateMatrixWorld(true);
  for (const node of [...rig.eyes, ...rig.leaves].map(({ mesh }) => mesh)) {
    const local = rig.root.matrixWorld.clone().invert().multiply(node.matrixWorld);
    local.decompose(at, turn, new THREE.Vector3());
    out.push(...at.toArray(), node.scale.y, ...(pet ? [] : turn.toArray()));
  }
  return out.map((v) => Math.round(v * 1e6) / 1e6 + 0);
}

export function poses() {
  const all = {};
  for (const kind of ["cat", "dog", "fox", "robot", "mori"]) {
    for (const activity of ["cat", "dog", "fox"].includes(kind) ? PETS : OTHERS) {
      for (const step of [{}, ...(["robot", "mori"].includes(kind) ? [] : STEPS[activity] ?? [])]) {
        for (const [view, options] of Object.entries(VIEWS)) {
          all[[kind, activity, Object.values(step)[0] ?? "", view].join("|")] = { kind, options: { activity, residentKind: kind, ...step, ...options } };
        }
      }
    }
  }
  const rigs = {};
  return Object.fromEntries(Object.entries(all).map(([key, { kind, options }]) => {
    const rig = rigs[kind] ??= build(kind);
    rig.splay ??= rig.arms.map((arm) => arm.rotation.z);
    rig.arms.forEach((arm, i) => { arm.rotation.z = rig.splay[i]; });
    applyCharacterMotion(rig, options);
    return [key, values(rig)];
  }));
}

export const same = (a, b) => a?.length === b?.length && a.every((v, i) => Math.abs(v - b[i]) < 5e-6);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const accepted = process.argv[2] === undefined ? null : process.argv[2].split(",");
  const now = poses();
  const before = accepted ? JSON.parse(readFileSync(FILE)) : {};
  const changed = Object.keys(now).filter((key) => !same(before[key], now[key]));
  const unexpected = accepted ? changed.filter((key) => !accepted.includes(key.split("|")[1])) : [];
  if (unexpected.length) {
    console.error(`${unexpected.length} other poses changed:\n${unexpected.join("\n")}`);
    process.exit(1);
  }
  for (const key of changed) before[key] = now[key];
  writeFileSync(FILE, `{\n${Object.entries(before).map(([key, v]) => `${JSON.stringify(key)}:${JSON.stringify(v)}`).join(",\n")}\n}\n`);
  console.log(`${changed.length} of ${Object.keys(now).length} poses written`);
}
