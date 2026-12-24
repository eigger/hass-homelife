// MOT-10: a pet's head stays on its neck whatever the body does under it.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { buildClayPet } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { neckOffset, NECK_REACH, PET_HEAD_AT } from "../../custom_components/homelife/frontend/scene/pet-neck.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";

const KINDS = ["cat", "dog", "dog_shiba", "dog_husky", "fox"];
function pet(kind) {
  const g = new THREE.Group();
  g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: true, root: g };
  buildClayPet({ quality: "low", sharedMaterials: new Set(), animatedTails: [] }, g, kind, "#c86a4a", 0, 0);
  return g;
}

test("the head follows the neck of a body that pitches, rolls or drops", () => {
  for (const kind of KINDS) {
    const g = pet(kind), { body, head } = g.userData.rig.petPose;
    for (const [x, z, y] of [[-0.7, 0, 0], [0.6, 0, 0], [-0.5, 0.3, 0.02], [0, 1.6, 0.09], [0, 0, -0.04]]) {
      body.rotation.set(x, 0, z);
      body.position.set(0, y, 0);
      head.position.set(...PET_HEAD_AT);
      head.rotation.set(0, 0, 0);
      g.updateMatrixWorld(true);
      const gap = neckOffset(body, head).length();
      assert.ok(gap < 0.06, `${kind} body ${x},${z},${y}: ${gap.toFixed(3)}`);
    }
  }
});

test("no pose of any pet leaves the head further from the neck than its skin covers", () => {
  const states = [{}, { walking: true }, { sleeping: true }, { petBedStep: "curl" }, { petBedStep: "stretch" },
    ...["climb", "scratch", "perch", "descend"].map((catTreeStep) => ({ catTreeStep })),
    ...["chase", "fetch", "roll"].map((ballStep) => ({ ballStep })),
    ...["groom", "eat_bowl", "pet_welcome", "pet_bask", "pet_watch_tv", "pet_groove", "hot_rest", "cold_rest",
      "tired_rest", "pet_care_gnaw", "pet_care_toss", "pet_care_dig", "pet_care_cover", "pet_care_feed",
      "pet_gather", "cat_inspect", "chase_vacuum", "flee_vacuum"].map((activity) => ({ activity }))];
  const longest = Math.hypot(NECK_REACH.side, NECK_REACH.down, NECK_REACH.along + NECK_REACH.down / 2);
  for (const kind of KINDS) {
    const g = pet(kind), rig = g.userData.rig, { body, head } = rig.petPose;
    for (const state of states) {
      for (let time = 0; time < 10; time += 0.25) {
        applyCharacterMotion(rig, { ...state, time, residentKind: kind });
        g.updateMatrixWorld(true);
        const gap = neckOffset(body, head);
        assert.ok(gap.length() < Math.min(0.09, longest) && gap.y < NECK_REACH.up + 1e-9 && Math.abs(gap.x) < NECK_REACH.side + 1e-9,
          `${kind} ${JSON.stringify(state)} at ${time}: ${gap.toArray().map((v) => v.toFixed(3))}`);
      }
    }
  }
});

test("the top of the neck is skinned to the head", () => {
  for (const kind of KINDS) {
    const g = pet(kind), { head } = g.userData.rig.petPose;
    const skin = g.children.find((child) => child.isSkinnedMesh);
    const rest = new THREE.Vector3(), moved = new THREE.Vector3();
    const { position } = skin.geometry.attributes;
    let top = -1;
    for (let i = 0; i < position.count; i++) {
      if (position.getZ(i) > 0.06 && (top < 0 || position.getY(i) > position.getY(top))) top = i;
    }
    g.updateMatrixWorld(true);
    skin.getVertexPosition(top, rest);
    head.position.y -= 0.05;
    g.updateMatrixWorld(true);
    skin.getVertexPosition(top, moved);
    assert.ok(Math.abs(rest.y - moved.y - 0.05) < 0.005, `${kind}: ${(rest.y - moved.y).toFixed(3)}`);
  }
});
