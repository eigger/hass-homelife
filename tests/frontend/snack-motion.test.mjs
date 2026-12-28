// PLAY-05: the snack is taken, eaten and put away without a fault of the motion audit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { audit } from "./motion-audit/audit.mjs";
import { snackScenes } from "./motion-audit/scenes.mjs";
import { createStage, FRAME } from "./motion-audit/stage.mjs";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";

const faults = (scene, kind) => audit(scene, kind).found;

for (const scene of snackScenes) {
  for (const kind of scene.kinds) {
    test(`${scene.id} with ${kind} adds no motion fault`, () => {
      // Only what goes beyond the same resident and seat with no snack counts.
      const plain = { ...scene, actors: scene.actors.map((one) => ({ ...one, fields: { ...one.fields, snack: null } })) };
      const sound = faults(plain, kind);
      assert.deepEqual([...faults(scene, kind)].filter(([check, value]) => !(value <= (sound.get(check) ?? 0) + 0.005)), []);
    });
  }
}

// The gift from the moment it is handed over, frame by frame.
function play(scene, kind, look) {
  const stage = createStage(scene, kind);
  stage.plan(false);
  stage.plan(true);
  for (let i = 0; stage.moving() && i < 900; i++) stage.step();
  // Handed over again once everybody has arrived.
  stage.plan(true);
  const length = stage.residents[0].snack.until - stage.residents[0].snack.at;
  for (let i = 1; i < length / FRAME - 1; i++) {
    stage.step();
    look(stage.infos()[0].group.userData.rig, i * FRAME);
  }
  stage.dispose();
}

// How near the snack comes to the mouth.
function nearest(scene, kind) {
  const mouth = new THREE.Vector3(), prop = new THREE.Vector3();
  let near = Infinity;
  play(scene, kind, (rig) => {
    const head = rig.head ?? rig.petPose?.head ?? rig.trunk;
    if (!rig.snackProp?.visible) return;
    head.localToWorld(mouth.fromArray(head.userData.contacts?.mouth ?? [0, 0, 0]));
    near = Math.min(near, mouth.distanceTo(rig.snackProp.getWorldPosition(prop)));
  });
  return near;
}

const scene = (id) => snackScenes.find((one) => one.id === `treat_${id}`);

for (const [full, eaten] of [["full", "cookie"], ["full_pet", "pet"]]) {
  for (const kind of scene(full).kinds) {
    test(`a full ${kind} never takes the snack to its mouth`, () => {
      const eating = nearest(scene(eaten), kind), looking = nearest(scene(full), kind);
      assert.ok(looking > eating + 0.02, `eating ${eating}, full ${looking}`);
    });
  }
}

test("the remote is put by while a snack is in the hand", () => {
  let held = 0, shown = 0;
  play(scene("tv"), "person_casual", (rig) => {
    held += Boolean(rig.snackProp?.visible);
    shown += Boolean(rig.snackProp && rig.remote?.visible);
  });
  assert.ok(held > 0);
  assert.equal(shown, 0);
  const plain = { ...scene("tv"), actors: scene("tv").actors.map((one) => ({ ...one, fields: { ...one.fields, snack: null } })) };
  const stage = createStage(plain, "person_casual");
  stage.plan(true);
  for (let i = 0; i < 900; i++) stage.step();
  assert.ok(stage.infos()[0].group.userData.rig.remote.visible, "the scene has a remote to hide");
  stage.dispose();
});
