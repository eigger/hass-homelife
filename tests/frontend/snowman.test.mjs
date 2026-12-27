// The snowman (PLAY-03) as it is drawn: two people, their hands and the snow between them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { handSocket } from "../../custom_components/homelife/frontend/scene/character-rig.js";
import { grown, RADII, seated } from "../../custom_components/homelife/frontend/scene/snowman.js";
import { SNOWMAN_PARTS } from "../../custom_components/homelife/frontend/view/requests.js";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { scenes } from "./motion-audit/scenes.mjs";
import { createStage, FRAME } from "./motion-audit/stage.mjs";

const scene = (id) => scenes.find((item) => item.id === id);
const PAIRS = ["shared_snow_roll_base+snow_roll_head", "shared_snow_lift_a+snow_lift_b", "shared_snow_trim_a+snow_trim_b"];
const ALONE = ["shared_snow_roll_alone", "shared_snow_shape_head", "shared_snow_trim_alone"];

// Walks them to their places, then looks at the snow and at them every tenth of a second.
function watch(id, seconds, look) {
  const stage = createStage(scene(id), "person_casual");
  try {
    stage.plan(false);
    for (let i = 0; i < 30; i++) stage.step();
    stage.plan(true);
    for (let i = 0; i < 900 && (i < 30 || stage.moving()); i++) stage.step();
    const { group } = stage.ctx.furnitureGroups.get("it");
    for (let i = 0; i < seconds / FRAME; i++) {
      stage.step();
      if (i % 6 === 0) look({ time: i * FRAME, group, data: group.userData.snowman, infos: stage.infos() });
    }
  } finally {
    stage.dispose();
  }
}

// How far each hand of one resident is from where the model asks it to be.
function reach(group, info) {
  const role = info.seatIndex ? "b" : "a";
  return [0, 1].map((hand) => handSocket(info.group.userData.rig, hand).getWorldPosition(new THREE.Vector3())
    .distanceTo(group.localToWorld(new THREE.Vector3(...group.userData.contacts[`${role}${hand}`]))));
}

test("a hand is on the snow, and the other one next to it", () => {
  for (const id of [...PAIRS, ...ALONE]) {
    watch(id, 10, ({ time, group, infos }) => {
      for (const info of infos) {
        const [near, far] = reach(group, info).sort((a, b) => a - b);
        assert.ok(near <= 0.1, `${id} ${time.toFixed(1)}: ${near.toFixed(3)}`);
        assert.ok(far <= 0.16, `${id} ${time.toFixed(1)}: ${far.toFixed(3)}`);
      }
    });
  }
});

test("the heads of the two pass each other", () => {
  for (const id of PAIRS) {
    watch(id, 10, ({ time, infos }) => {
      const [a, b] = infos.map((info) => new THREE.Box3().setFromObject(info.group.userData.rig.head));
      const apart = Math.max(b.min.x - a.max.x, a.min.x - b.max.x, b.min.z - a.max.z, a.min.z - b.max.z);
      assert.ok(apart > 0, `${id} ${time.toFixed(1)}: ${apart.toFixed(3)}`);
    });
  }
});

test("the snow rests on the ground and on itself, never through", () => {
  for (const id of [...PAIRS, ...ALONE]) {
    watch(id, 10, ({ time, data }) => {
      const kind = data.state.solo ? "solo" : "pair", [R, r] = RADII[kind], set = data.sizes[kind];
      const lower = R * set.base.scale.x, upper = r * set.head.scale.x, at = `${id} ${time.toFixed(1)}`;
      assert.ok(Math.abs(set.base.position.y - lower - 0.006) < 1e-6, at);
      if (!set.head.visible) return;
      assert.ok(set.head.position.y - upper >= 0.005, at);
      // Seated, the upper ball is pressed a little into the lower one and no further.
      const least = seated(lower, upper) - (0.006 + lower);
      assert.ok(set.base.position.distanceTo(set.head.position) >= Math.min(least, lower + upper) - 1e-3, at);
    });
  }
});

test("a ball turns as far as it rolls", () => {
  let last = null, rolled = 0;
  watch("shared_snow_roll_base+snow_roll_head", 6, ({ data }) => {
    const { base } = data.sizes.pair, now = [base.position.x, base.rotation.z];
    const radius = RADII.pair[0] * base.scale.x;
    if (last) {
      assert.ok(Math.abs((now[0] - last[0]) + (now[1] - last[1]) * radius) < 0.002);
      rolled += Math.abs(now[0] - last[0]);
    }
    last = now;
  });
  assert.ok(rolled > 0.05);
  assert.ok(grown(0) < grown(1) && grown(3) === 1);
});

test("what is left of a melted one lies on the ground", () => {
  const stage = createStage(scene("shared_snow_admire"), "person_casual");
  stage.world.furniture[0].snow = { ...stage.world.furniture[0].snow, gone: true };
  stage.plan(false);
  for (let i = 0; i < 30; i++) stage.step();
  const data = stage.ctx.furnitureGroups.get("it").group.userData.snowman;
  assert.equal(data.figure.visible, false);
  assert.equal(data.left.visible, true);
  data.left.updateMatrixWorld(true);
  for (const one of data.left.children.filter((item) => item.visible)) {
    const box = new THREE.Box3().setFromObject(one);
    assert.ok(box.min.y > -0.01 && box.min.y < 0.04, `${box.min.y}`);
  }
  assert.equal(data.left.children.filter((item) => item.visible).length, 3);
  stage.dispose();
});

test("the choices offered are those the server takes", () => {
  const source = readFileSync(new URL("../../custom_components/homelife/snowman.py", import.meta.url), "utf8");
  for (const [part, values] of Object.entries(SNOWMAN_PARTS)) {
    assert.ok(source.includes(`${part.toUpperCase()}S = (${values.map((value) => `"${value}"`).join(", ")})`)
      || (part === "scarf" && source.includes(`SCARVES = (${values.map((value) => `"${value}"`).join(", ")})`)), part);
  }
});
