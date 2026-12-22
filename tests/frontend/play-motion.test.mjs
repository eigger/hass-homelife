// Games at the table and in front of the TV (ACT-67..69): the hands follow the pieces, the box and the
// board, both players share one clock, and the table is whole again when they leave.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { addChoreProp } from "../../custom_components/homelife/frontend/scene/characters.js";
import { updateLeisureEffects } from "../../custom_components/homelife/frontend/scene/leisure-effects.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { PACK } from "../../custom_components/homelife/frontend/scene/board-game.js";
import { humanBodyOps, humanHeadOps, humanPalette } from "../../custom_components/homelife/frontend/scene/clay-residents.js";
import { fieldOf } from "../../custom_components/homelife/frontend/scene/sdf-mesh.js";

const SHOW = process.env.SHOW_GAPS;
function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = () => new THREE.MeshStandardMaterial();
  Object.assign(ctx, {
    kit: { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), matStainless: mat(), matWallCap: mat(), matGlass: mat(), texBlob: new THREE.Texture() },
    pool, quality: "balanced", sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials,
    practicalRequests: [], animatedTails: [], houseRoot: new THREE.Group(), residentRoot: new THREE.Group(),
    furnitureGroups: new Map(), residentGroups: new Map(),
  });
  return ctx;
}

// People at a table (or on a seat) with the steps the server sends: [seat, step].
function table(kind, players, { size = [1.02, 0.78], turn = 0, person = "person_casual" } = {}) {
  const ctx = context();
  const station = ctx._buildFurnitureItem(ctx.houseRoot, kind, 0, 0, ...size, true, false);
  station.rotation.y = turn;
  ctx.furnitureGroups.set("item", { group: station });
  ctx.houseRoot.updateMatrixWorld(true);
  const sitters = players.map(([seat, step], i) => {
    const { group, baseY } = ctx._buildCharacterGroup(person, "#6c92b8", 0, 0, true);
    ctx.residentRoot.add(group);
    const at = station.userData.residentSeats?.[seat] ?? station.userData.residentAnchor;
    station.localToWorld(group.position.set(at.x, at.y, at.z));
    group.position.y += baseY;
    group.rotation.y = at.yaw + turn;
    const activity = `shared_${step}`;
    addChoreProp(group, { id: `p${i}`, activity, furniture_kind: kind }, ctx);
    const info = { group, activity, sharedStep: step, seatIndex: seat, furnitureId: "item", idlePhase: 0, walk: null };
    ctx.residentGroups.set(`p${i}`, info);
    return { group, rig: group.userData.rig, info, seat, options: {} };
  });
  const show = (time, motion = true) => {
    for (const { rig, info, options } of sitters) {
      applyCharacterMotion(rig, { activity: info.activity, sitting: true, motion, time, phase: info.idlePhase, furniture: info.walk ? null : station, walking: Boolean(info.walk), ...options });
    }
    updateLeisureEffects(ctx, time, motion);
    ctx.houseRoot.updateMatrixWorld(true);
    ctx.residentRoot.updateMatrixWorld(true);
  };
  const run = (from, to, visit = () => {}) => {
    for (let i = 0; i <= Math.round((to - from) * 30); i++) { show(from + i / 30); visit(from + i / 30); }
  };
  return { ctx, station, sitters, show, run, board: station.userData.contacts?.board };
}
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const gap = (rig, hand, node, point) => at(rig.hands[hand]).distanceTo(at(node, point)) / 1.55;
const joints = (rig) => [rig.head, rig.spine, ...rig.arms, ...rig.elbows, ...rig.legs, ...rig.knees].flatMap(({ rotation: r }) => [r.x, r.y, r.z]);
const steady = (seconds, { sitters, run }, name) => {
  const root = sitters.map(({ group }) => group.position.clone()), last = [];
  let worst = 0, when = 0;
  run(0, seconds, (time) => sitters.forEach(({ rig, group }, i) => {
    const now = [...rig.hands, rig.head].map((node) => at(node));
    if (last[i]) {
      const jump = Math.max(...now.map((p, k) => p.distanceTo(last[i][k]))) / 1.55;
      if (jump > worst) { worst = jump; when = time; }
    }
    last[i] = now;
    assert.ok(group.position.equals(root[i]) && rig.pelvis.position.x === 0 && rig.pelvis.position.z >= 0 && rig.pelvis.position.z <= 0.015, `${name} keeps the seat`);
  }));
  if (SHOW) console.log(name, "moves", worst.toFixed(3), "at", when.toFixed(2));
  assert.ok(worst < 0.035, `${name} jumps ${worst} at ${when}`);
};

test("the player who waits rests the chin, looks from the board to the friend and hovers over a piece", () => {
  for (const seat of [0, 1]) {
    // While seat 0 moves, the other pawn is still at its owner's side. Seat 0 thinks second.
    const scene = table("board_game", [[seat, "think"], [1 - seat, "move"]], { turn: 0.6 });
    const { rig } = scene.sitters[0];
    const chin = (time) => { scene.show(time); return at(rig.hands[1]).distanceTo(at(rig.head, [0.028, -0.092, 0.086])) / 1.55; };
    assert.ok(chin(0.5) < 0.02 && chin(8.9) < 0.02, `chin ${chin(0.5)}`);
    scene.show(0.8);
    const down = rig.head.rotation.x + rig.spine.rotation.x;
    scene.show(2.5);
    assert.ok(rig.head.rotation.x + rig.spine.rotation.x < down - 0.15, "up at the friend");
    const pawn = scene.board.pawns[seat];
    scene.show(4.4);
    const before = gap(rig, 1, pawn, [0, 0.1, 0]);
    scene.show(6.4);
    const near = gap(rig, 1, pawn, [0, 0.1, 0]);
    if (SHOW) console.log("think", seat, before.toFixed(3), near.toFixed(3));
    assert.ok(near < before - 0.02, `seat ${seat} reaches for the piece: ${before} to ${near}`);
    if (seat) assert.ok(near < 0.04, `over the piece: ${near}`);
    assert.ok(gap(rig, 1, pawn, scene.board.pawnGrip) > 0.015, "without taking it");
    assert.ok(chin(8.8) < 0.03, "and thinks again");
    steady(18, scene, `think ${seat}`);
  }
});

test("the controller stays in both hands while the body steers and ducks", () => {
  for (const [kind, size] of [["sofa", [1.26, 0.72]], ["armchair", [0.78, 0.72]], ["chair", [0.66, 0.66]]]) {
    const scene = table(kind, [[0, "console"]], { size });
    const { rig } = scene.sitters[0];
    const { sticks, thumbs } = rig.prop.userData;
    const lean = [], bend = [], press = [[], []];
    let worst = 0;
    scene.run(0, 20, () => {
      for (const hand of [0, 1]) {
        worst = Math.max(worst, gap(rig, hand, rig.prop, [(hand ? 1 : -1) * 0.066, -0.01, -0.012]));
        press[hand].push(thumbs[hand].position.y);
      }
      lean.push(rig.spine.rotation.z);
      bend.push(rig.spine.rotation.x);
    });
    if (SHOW) console.log(kind, "controller", worst.toFixed(4));
    assert.ok(worst < 0.014, `${kind}: hand ${worst} from the grip`);
    assert.ok(Math.max(...lean) > 0.1 && Math.min(...lean) < -0.1, "both ways");
    assert.ok(Math.max(...bend) - Math.min(...bend) > 0.25, "down for a close call");
    assert.ok(press[0].some((y, i) => Math.abs(y - press[1][i]) > 0.004), "thumbs work on their own");
    assert.ok(sticks.length === 2 && thumbs.every((thumb) => thumb.parent === rig.prop));
    steady(20, scene, `console on ${kind}`);
  }
});

test("two players pack the pieces one by one, shut the box and fold the board", () => {
  for (const turn of [0, Math.PI / 2]) {
    const scene = table("board_game", [[0, "clear"], [1, "clear"]], { turn });
    const [one, two] = scene.sitters.map(({ rig }) => rig);
    const { board, station } = scene;
    const worst = {};
    const touch = (name, rig, hand, node, point) => { worst[name] = Math.max(worst[name] ?? 0, gap(rig, hand, node, point)); };
    const packed = [];
    scene.run(0, 14, () => {
      const t = board.elapsed - 1 / 30;
      const during = ([from, to], margin = 0) => t >= from - margin && t <= to;
      if (during([0.5, 3.2])) touch("box, first", one, 0, board.box, board.boxSide);
      if (during(PACK.pawn[0], 0.1)) touch("pawn, first", one, 1, board.pawns[0], board.pawnGrip);
      if (during([PACK.slide[0], PACK.slide[0] + 0.25])) touch("push", one, 0, board.box, board.boxNear);
      if (during([4.65, 11.85])) touch("box, second", two, 0, board.box, board.boxSide);
      if (during(PACK.pawn[1], 0.1)) touch("pawn, second", two, 1, board.pawns[1], board.pawnGrip);
      if (during([7.3, 7.4])) touch("lid", two, 1, board.lid, board.lidGrip);
      if (during([9, 9.2])) for (const hand of [0, 1]) touch("edge", one, hand, board.halves[0], board.edges[0].find(([, , z]) => (z > 0) === Boolean(hand)));
      for (const i of [0, 1]) {
        const inside = board.box.worldToLocal(at(board.pawns[i], [0, 0.038, 0]));
        if (packed[i] === undefined && Math.abs(inside.x) < 0.045 && inside.y < 0.05 && Math.abs(inside.z) < 0.01) packed[i] = t;
        else if (packed[i] !== undefined) assert.ok(inside.y < 0.05 && Math.abs(inside.z) < 0.01, `pawn ${i} stays in the box at ${t}`);
      }
    });
    if (SHOW) console.log(worst, packed);
    assert.ok(packed[0] < packed[1] && packed[1] < PACK.shut[0], `one after the other: ${packed}`);
    for (const [name, value] of Object.entries(worst)) assert.ok(value < 0.025, `${name}: ${value}`);
    assert.ok(Math.abs(board.halves[0].rotation.z - Math.PI) < 1e-9 && board.halves[1].rotation.z === 0 && board.lid.rotation.x === 0);
    assert.ok(Math.abs(board.box.position.y - board.top - 0.013) < 1e-6, "the box is on the folded board");
    // Another resident's update leaves the finished table alone; when both leave it is set up again.
    const x = board.box.position.x;
    updateLeisureEffects(scene.ctx, 0, false);
    scene.show(14.1);
    assert.equal(board.box.position.x, x);
    scene.ctx.residentGroups.clear();
    updateLeisureEffects(scene.ctx, 15, true);
    assert.ok(!board.box.visible && board.halves.every((half) => half.rotation.z === 0));
    assert.ok(station.userData.pawns.every((pawn) => pawn.rotation.x === 0 && Math.abs(Math.abs(pawn.position.x) - 2 * board.tile) < 1e-9));
  }
});

test("after the result the pieces slide back from the middle before they are packed", () => {
  const scene = table("board_game", [[0, "win"], [1, "lose"]]);
  const { board, sitters } = scene;
  scene.run(0, 1);
  assert.ok(board.pawns.every((pawn) => Math.abs(pawn.position.x) < 1e-9), "in the middle");
  for (const { info } of sitters) Object.assign(info, { activity: "shared_clear", sharedStep: "clear" });
  let last = board.pawns.map((pawn) => pawn.position.clone());
  scene.run(1, 15, (time) => {
    const now = board.pawns.map((pawn) => pawn.position.clone());
    now.forEach((p, i) => assert.ok(p.distanceTo(last[i]) < 0.035, `pawn ${i} jumps ${p.distanceTo(last[i])} at ${time}`));
    last = now;
  });
  assert.ok(board.halves[0].rotation.z === Math.PI);
});

test("a selected player who still shows the step before neither restarts nor undoes the packing", () => {
  const scene = table("board_game", [[0, "win"], [1, "lose"]]);
  const { board, sitters: [a, b] } = scene;
  a.info.sharedPeer = "p1";
  b.info.sharedPeer = "p0";
  const clear = ({ info }) => Object.assign(info, { activity: "shared_clear", sharedStep: "clear" });
  scene.run(0, 1);
  clear(b);
  scene.run(1, 7);
  assert.ok(board.elapsed === 0 && !board.box.visible && board.pawns.every((pawn) => Math.abs(pawn.position.x) < 1e-9), "waits");
  clear(a);
  scene.run(7, 21);
  assert.ok(board.halves[0].rotation.z === Math.PI);
  // The other one leaves first: the table stays tidy, then it is laid out for the next game.
  Object.assign(b.info, { activity: "rest", sharedStep: null, sharedPeer: null, furnitureId: null });
  scene.run(21, 24);
  assert.ok(board.halves[0].rotation.z === Math.PI && board.box.visible && board.lid.rotation.x === 0);
  Object.assign(a.info, { activity: "rest", sharedStep: null, sharedPeer: null, furnitureId: null });
  scene.run(24, 24.1);
  assert.ok(board.halves[0].rotation.z === 0 && !board.box.visible && board.seats === 0);
});

test("packing waits for the partner, stops while one is looked after, and one alone keeps to the own piece", () => {
  const scene = table("board_game", [[0, "clear"], [1, "clear"]]);
  const { board, sitters } = scene;
  sitters[1].info.walk = {};
  scene.run(0, 3);
  assert.equal(board.elapsed, 0);
  assert.ok(!board.box.visible);
  sitters[1].info.walk = null;
  scene.run(3, 5);
  const before = board.elapsed;
  assert.ok(before > 1.5);
  sitters[1].options.focused = true;
  scene.run(5, 9);
  assert.ok(board.elapsed - before < 0.1, "stopped");
  sitters[1].options = {};
  scene.run(9, 22);
  assert.ok(Math.abs(board.halves[0].rotation.z - Math.PI) < 1e-9);
  for (const seat of [0, 1]) {
    const alone = table("board_game", [[seat, "clear"]]);
    alone.run(0, 14);
    assert.ok(alone.board.lid.rotation.x === 0 && alone.board.halves.every((half) => half.rotation.z === 0));
    assert.ok(Math.abs(alone.board.pawns[1 - seat].position.x) > 0.2 && alone.board.pawns[seat].rotation.x !== 0);
  }
  // Reduced motion: one finished picture at any time.
  const still = table("board_game", [[0, "clear"], [1, "clear"]]);
  still.show(1, false);
  still.show(1, false);
  const pose = still.sitters.map(({ rig }) => joints(rig));
  still.show(7, false);
  assert.deepEqual(still.sitters.map(({ rig }) => joints(rig)), pose);
  assert.ok(still.board.halves[0].rotation.z === Math.PI && still.board.box.visible);
});

test("packing and tidying are smooth, and pieces stay out of the players", () => {
  const palette = humanPalette("person_casual", "#6c92b8", null);
  const head = fieldOf(humanHeadOps(palette.skin));
  const ops = humanBodyOps("person_casual", palette);
  const torso = fieldOf(ops.filter((op) => op.group === ops[0].group));
  const v = new THREE.Vector3(), p = new THREE.Vector3();
  const report = new Map();
  const inspect = (name, { sitters, board }) => {
    for (const { rig, seat } of sitters) for (const root of [rig.prop, board?.box, ...(board?.packing ? [...board.pawns, ...board.halves] : [])]) {
      root?.traverseVisible((mesh) => {
        if (!mesh.isMesh) return;
        const positions = mesh.geometry.attributes.position;
        for (let i = 0; i < positions.count; i += 2) {
          mesh.localToWorld(v.fromBufferAttribute(positions, i));
          rig.head.worldToLocal(p.copy(v));
          const inHead = -head(p.x, p.y, p.z);
          rig.spine.worldToLocal(p.copy(v));
          p.y += 0.19;
          const key = `${name} seat ${seat} ${root.name || "prop"}`;
          report.set(key, Math.max(report.get(key) ?? 0, inHead, -torso(p.x, p.y, p.z)));
        }
      });
    }
  };
  const pack = table("board_game", [[0, "clear"], [1, "clear"]]);
  for (let i = 0; i < 390; i++) { pack.show(i / 30); if (i % 6 === 0) inspect("pack", pack); }
  const tea = table("tea_table", [[0, "clear"], [1, "clear"]]);
  for (let time = 0; time < 6; time += 0.3) { tea.show(time); inspect("tea", tea); }
  const game = table("sofa", [[0, "console"]], { size: [1.26, 0.72] });
  for (let time = 0; time < 10; time += 0.3) { game.show(time); inspect("console", game); }
  if (SHOW) console.log([...report].filter(([, depth]) => depth > 0).map(([key, depth]) => `${key} ${depth.toFixed(4)}`).join("\n"));
  for (const [key, depth] of report) assert.ok(depth < 0.013, `${key}: ${depth}`);
  steady(13, table("board_game", [[0, "clear"], [1, "clear"]]), "pack");
  steady(12, table("tea_table", [[0, "clear"], [1, "clear"]]), "tea");
});

test("tea things: one hand on the cup, a cloth over the table, and one piece again afterwards", () => {
  const scene = table("tea_table", [[0, "clear"]]);
  const { rig } = scene.sitters[0];
  const { cup, saucer, cloth } = rig.prop.userData.tea;
  const xs = [];
  scene.run(1, 3.5, () => {
    assert.ok(gap(rig, 1, cloth, [0, 0.008, -0.006]) < 0.02, `cloth ${gap(rig, 1, cloth, [0, 0.008, -0.006])}`);
    const cupped = at(rig.hands[0]).distanceTo(at(cup)) / 1.55;
    assert.ok(cupped < 0.06, `hand ${cupped} from the middle of the cup`);
    const low = at(cloth, [0, -0.006, 0]).y;
    assert.ok(Math.abs(low - 0.48) < 0.02, `cloth on the table: ${low}`);
    xs.push(cloth.position.x);
  });
  assert.ok(Math.max(...xs) - Math.min(...xs) > 0.03);
  scene.show(1, false);
  assert.ok(!cloth.visible && cup.position.length() === 0 && Math.abs(saucer.position.y + 0.042) < 1e-9);
});

test("robots and Mori keep their old pose at every step", () => {
  for (const person of ["robot", "mori"]) for (const step of ["think", "clear", "console"]) {
    const scene = table("board_game", [[0, step], [1, step]], { person });
    scene.show(1);
    scene.show(2);
    assert.ok(!scene.board.packing && !scene.board.box.visible);
    assert.ok(scene.sitters.every(({ rig }) => !rig.prop?.userData.tea && !rig.prop?.userData.thumbs));
  }
});
