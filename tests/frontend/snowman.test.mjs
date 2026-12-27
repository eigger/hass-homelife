// The snowman (PLAY-03) as it is drawn: two people, their hands and the snow between them.
import { snowAt } from "../../custom_components/homelife/frontend/memory-replay.js";
import { readFile } from "node:fs/promises";
import { liveStateSignature, structureSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { handSocket } from "../../custom_components/homelife/frontend/scene/character-rig.js";
import { grown, PLACING, RADII, seated } from "../../custom_components/homelife/frontend/scene/snowman.js";
import { SNOWMAN_PARTS } from "../../custom_components/homelife/frontend/view/requests.js";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { scenes } from "./motion-audit/scenes.mjs";
import { createStage, FRAME } from "./motion-audit/stage.mjs";

const scene = (id) => scenes.find((item) => item.id === id);
const PAIRS = ["base_a+snow_base_b", "head_a+snow_head_b", "lift_a+snow_lift_b", "trim_a+snow_trim_b"]
  .map((name) => `shared_snow_${name}`);
const ALONE = ["base", "head", "trim"].map((name) => `shared_snow_${name}_alone`);
const HATS = ["beanie", "bucket", "straw"];

// Walks them to their places, then looks at the snow and at them every tenth of a second.
function watch(id, seconds, look, resident = "person_casual") {
  const stage = createStage(scene(id), resident);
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

// The ball the two have their hands on: the lower one while it is rolled, else the upper.
function held(data, id) {
  const kind = data.state.solo ? "solo" : "pair", set = data.sizes[kind];
  const which = id.includes("base") ? 0 : 1, ball = which ? set.head : set.base;
  return { set, lower: RADII[kind][0] * set.base.scale.x, upper: RADII[kind][1] * set.head.scale.x, ball,
    radius: RADII[kind][which] * ball.scale.x };
}

const points = new WeakMap();
// Every third vertex of a head, in the world.
function skin(info) {
  const { head } = info.group.userData.rig;
  let list = points.get(head);
  if (!list) {
    list = [];
    head.traverse((mesh) => {
      const at = mesh.isMesh && mesh.visible && mesh.geometry.attributes.position;
      if (at) for (let i = 0; i < at.count; i += 3) list.push([mesh, new THREE.Vector3().fromBufferAttribute(at, i)]);
    });
    points.set(head, list);
  }
  return list.map(([mesh, at]) => at.clone().applyMatrix4(mesh.matrixWorld));
}

test("both hands of both are on the snow", () => {
  for (const id of [...PAIRS, ...ALONE]) {
    watch(id, 10, ({ time, group, data, infos }) => {
      const { ball, radius } = held(data, id);
      const centre = ball.getWorldPosition(new THREE.Vector3());
      for (const info of infos) for (const hand of [0, 1]) {
        // While something is put on, the hand on the front side is off the snow with it.
        const role = /_b$/.test(info.sharedStep) ? "b" : "a";
        if (id.includes("trim") && hand === (role === "a" ? 0 : 1)) continue;
        const gap = handSocket(info.group.userData.rig, hand).getWorldPosition(new THREE.Vector3()).distanceTo(centre) - radius;
        assert.ok(gap <= 0.055 && gap >= -0.02, `${id} ${time.toFixed(1)} hand ${hand}: ${gap.toFixed(3)}`);
      }
    });
  }
});

test("no head goes into the snow or what it wears", () => {
  // The glasses reach furthest forward of all the looks.
  for (const id of [...PAIRS, ...ALONE]) {
    for (const [hat, resident] of [...HATS.map((one) => [one, "person_casual"]), ["beanie", "person_glasses"]]) {
      watch(id, 10, ({ time, data, infos }) => {
        const { set, lower, upper } = held(data, id);
        data.state.hat = hat;
        set.head.updateWorldMatrix(true, true);
        const balls = [[set.base, lower], [set.head, upper]].filter(([ball]) => ball.visible)
          .map(([ball, radius]) => [ball.getWorldPosition(new THREE.Vector3()), radius]);
        const worn = set.hats[hat].visible ? new THREE.Box3().setFromObject(set.hats[hat]) : null;
        for (const info of infos) for (const at of skin(info)) {
          for (const [centre, radius] of balls) {
            assert.ok(at.distanceTo(centre) > radius - 0.015, `${id} ${time.toFixed(1)}: in the snow`);
          }
          assert.ok(!worn?.containsPoint(at), `${id} ${hat} ${time.toFixed(1)}: in the hat`);
        }
      }, resident);
    }
  }
});

test("the heads of the two are apart", () => {
  for (const id of PAIRS) {
    watch(id, 10, ({ time, infos }) => {
      const [a, b] = infos.map((info) => new THREE.Box3().setFromObject(info.group.userData.rig.head));
      assert.ok(!a.intersectsBox(b), `${id} ${time.toFixed(1)}`);
    });
  }
});

test("the snow rests on the ground and on itself, never through", () => {
  for (const id of [...PAIRS, ...ALONE]) {
    watch(id, 10, ({ time, data }) => {
      const { set, lower, upper } = held(data, id), at = `${id} ${time.toFixed(1)}`;
      assert.ok(Math.abs(set.base.position.y - lower - 0.006) < 1e-6, at);
      if (!set.head.visible || set.head.scale.y < 1) return;
      // Seated, the upper ball is pressed a little into the lower one and no further.
      const apart = set.base.position.distanceTo(set.head.position);
      assert.ok(apart >= seated(lower, upper) - 0.006 - lower - 1e-3, at);
    });
  }
});

test("a ball turns as far as it rolls", () => {
  let last = null, rolled = 0;
  watch("shared_snow_base_a+snow_base_b", 6, ({ data }) => {
    const { base } = data.sizes.pair, now = [base.position.x, base.rotation.z];
    const radius = RADII.pair[0] * base.scale.x;
    if (last) {
      assert.ok(Math.abs((now[0] - last[0]) + (now[1] - last[1]) * radius) < 0.002);
      rolled += Math.abs(now[0] - last[0]);
    }
    last = now;
  });
  assert.ok(rolled > 0.05);
  assert.ok(grown(0) < grown(1) && grown(2) === 1);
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

test("what becomes of it is put on the model without building the house again", () => {
  const room = (snow) => ({ apartment: { spaces: [], furniture_sizes: {},
    event_props: [{ id: "event_prop_snowman", kind: "snowman", room_id: "yard", x: 50, y: 50, snow }] } });
  const one = room({ built: 2, melt: 0, hat: "beanie" }), two = room({ built: 3, melt: 0.01, hat: "straw" });
  assert.equal(structureSignature(one), structureSignature(two));
  assert.notEqual(liveStateSignature(one), liveStateSignature(two));
  // Coming and going still builds it.
  assert.notEqual(structureSignature(one), structureSignature({ apartment: { spaces: [], furniture_sizes: {} } }));
});

// Every tick of a whole session one after another, with what the server says at each.
const SESSIONS = {
  pair: [["warm", 0], ["base", 0], ["base", 1], ["head", 2], ["lift", 3], ["trim", 4], ["trim", 5], ["admire", 6]],
  solo: [["warm", 0], ["base", 0], ["base", 1], ["base", 2], ["head", 3], ["head", 4], ["trim", 5], ["admire", 6]],
};
const parts = (set, state) => ({ head: set.head.children[0], face: set.face, nose: set.noses[state.nose], buttons: set.buttons,
  arms: set.arms, hat: set.hats[state.hat], scarf: set.scarves[state.scarf] });
const shown = (one) => { for (let at = one; at; at = at.parent) if (!at.visible) return false; return true; };

for (const [kind, ticks] of Object.entries(SESSIONS)) {
  const id = kind === "pair" ? "shared_snow_base_a+snow_base_b" : "shared_snow_base_alone";
  // As planned, and with every tick broken off early so that the next one has all of it at once.
  for (const seconds of [28, 2]) {
    test(`${kind}: nothing is ever just there, at ${seconds} s a tick`, () => {
      const stage = createStage(scene(id), "person_casual");
      try {
        stage.plan(false);
        for (let i = 0; i < 30; i++) stage.step();
        stage.plan(true);
        for (let i = 0; i < 900 && (i < 30 || stage.moving()); i++) stage.step();
        const { group } = stage.ctx.furnitureGroups.get("it");
        const data = group.userData.snowman;
        const last = new Map(), box = new THREE.Box3();
        const seen = new Set();
        for (const [index, [phase, built]] of ticks.entries()) {
          data.state = { ...data.state, built, done: phase === "admire", solo: kind === "solo" };
          for (const info of stage.infos()) info.sharedStep = `snow_${phase}_${/_b$/.test(info.sharedStep) ? "b" : "a"}`;
          // The last look is never broken off here.
          const length = index === ticks.length - 1 ? 28 : seconds;
          for (let i = 0; i < length / FRAME; i++) {
            stage.step();
            group.updateWorldMatrix(true, true);
            const hands = stage.infos().flatMap((info) => [0, 1].map((hand) => handSocket(info.group.userData.rig, hand).getWorldPosition(new THREE.Vector3())));
            for (const [name, part] of Object.entries(parts(data.sizes[kind], data.state))) {
              const now = shown(part) ? box.setFromObject(part).getCenter(new THREE.Vector3()) : null;
              const size = now ? box.getSize(new THREE.Vector3()).length() : 0;
              const was = last.get(name), at = `${kind} ${index} ${phase} ${(i * FRAME).toFixed(2)} ${name}`;
              if (now && !was && index) {
                const near = Math.min(...hands.map((hand) => box.distanceToPoint(hand)));
                // The second ball rises out of the first one; everything else comes small, out of a hand.
                const sunk = name === "head" && box.max.y <= new THREE.Box3().setFromObject(data.sizes[kind].base.children[0]).max.y + 0.01;
                // What a broken off tick left to do grows where it belongs, from nothing.
                assert.ok(sunk || size < 0.01 || (size < 0.12 && near < 0.05), `${at}: appears, ${size.toFixed(3)}, ${near.toFixed(3)} from a hand`);
              }
              if (now && was) {
                assert.ok(now.distanceTo(was.at) < 0.02, `${at}: jumps ${now.distanceTo(was.at).toFixed(3)}`);
                assert.ok(size - was.size < 0.02, `${at}: swells ${(size - was.size).toFixed(3)}`);
              }
              if (now) seen.add(name);
              last.set(name, now && { at: now, size });
            }
          }
        }
        // However short the ticks before it were, the finished one shows everything.
        assert.deepEqual([...seen].sort(), Object.keys(parts(data.sizes[kind], data.state)).sort());
      } finally {
        stage.dispose();
      }
    });
  }
}

test("the house drawn again goes on where the snowman was", () => {
  const stage = createStage(scene("shared_snow_trim_a+snow_trim_b"), "person_casual");
  try {
    stage.plan(true);
    for (let i = 0; i < 900; i++) stage.step();
    const before = stage.ctx.furnitureGroups.get("it").group.userData.snowman.clock;
    const since = before.since;
    stage.redraw();
    stage.step();
    assert.equal(stage.ctx.furnitureGroups.get("it").group.userData.snowman.clock.since, since);
  } finally {
    stage.dispose();
  }
});

test("no snow is laid on the snowman by the weather", async () => {
  const source = await readFile(new URL("../../custom_components/homelife/frontend/scene/room.js", import.meta.url), "utf8");
  assert.match(source, /item\.kind !== SNOWMAN\) this\._weatherYardPiece/);
});

test("a replay has built what had been built, however its frames were sampled", () => {
  const frames = (...names) => names.map((name) => [{ shared_step: `snow_${name}_a` }, { shared_step: `snow_${name}_b` }]);
  const built = (list, alone) => list.map((_, index) => snowAt(list, index, alone).built);
  assert.deepEqual(built(frames("warm", "base", "head", "lift", "trim", "admire"), false), [0, 0, 2, 3, 4, 6]);
  assert.deepEqual(built(frames("warm", "base", "head", "trim", "admire"), true), [0, 0, 3, 5, 6]);
  // Gone on with another day: only the last look was left.
  assert.deepEqual(built(frames("warm", "admire"), false), [6, 6]);
  assert.equal(snowAt(frames("admire"), 0, false, "straw|blue|button|").done, true);
});

test("the hat and the scarf are on before a replay stops", () => {
  for (const places of Object.values(PLACING)) {
    for (const part of ["hat", "scarf"]) assert.ok(places[part][1] < 3, part);
  }
});
