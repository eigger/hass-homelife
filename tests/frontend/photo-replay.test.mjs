import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPhotoReplay } from "../../custom_components/homelife/frontend/memory-replay.js";
import { audit } from "./motion-audit/audit.mjs";
import { photoScenes, SIZES } from "./motion-audit/scenes.mjs";
import { createStage } from "./motion-audit/stage.mjs";

const scene = (id) => photoScenes.find((one) => one.id === "photo_" + id);

test("a 3D photo replays all pose and non-participant state from the saved room", () => {
  const record = {
    id: "photo", at: 1234, angle: -1.2, season: "winter",
    room: { id: "bedroom", name: "Before edits", kind: "bedroom", width: 4, height: 3, floor: "tile" },
    actors: ["peace", "wave", "together", null].map((photo_pose, i) => ({
      id: String(i), name: "Before " + i, kind: "person_casual",
      x: 10 + i * 20, y: 41 + i,
      activity: i === 3 ? "sleep" : "rest", photo_pose,
      ...(i === 3 && { furniture_id: "bed", furniture_kind: "bed" }),
    })),
    furniture: [{ id: "bed", kind: "bed", x: 55, y: 45, rotation: 90 }],
    events: [{ id: "box", kind: "parcel", room: "bedroom", offset: [1, 2] }],
    openings: [{ id: "window", kind: "window", side: "north", offset: 1 }],
    lit: true,
  };
  const replay = buildPhotoReplay(record, SIZES);
  assert.deepEqual(replay.steps[0].snapshot(1234).events.active, record.events);
  const world = replay.steps[0].snapshot(1234).apartment;
  assert.deepEqual(world.residents.map((resident) => [resident.name, resident.x, resident.y, resident.photo_pose]), [
    ["Before 0", 10, 41, { kind: "peace", angle: -1.2 }],
    ["Before 1", 30, 42, { kind: "wave", angle: -1.2 }],
    ["Before 2", 50, 43, { kind: "together", angle: -1.2 }],
    ["Before 3", 70, 44, undefined],
  ]);
  assert.equal(world.residents[3].activity, "sleep");
  assert.equal(world.residents[3].furniture_id, "bed");
  assert.equal(world.rotations.bed, 90);
  assert.equal(world.openings[0].room_id, "bedroom");
  assert.equal(world.spaces[0].name, "Before edits");
  assert.equal(buildPhotoReplay({ ...record, actors: [] }).actors.length, 0);
});

test("active poses win over the viewer greeting, then return to the old motion", () => {
  const stage = createStage(scene("peace"), "person_casual");
  stage.plan(false);
  stage.step(true, 0.3);
  const info = stage.infos()[0];
  const rig = info.group.userData.rig;
  const loose = rig.arms[1].rotation.x;
  stage.plan(true);
  stage.ctx.viewerGreeting = { id: "p", start: stage.now, duration: 5000, wave: true, card: true };
  for (let i = 0; i < 9; i++) stage.step(true, 0.08);
  assert.ok(rig.arms[1].rotation.x < -1.8);
  assert.equal(rig.peaceFingers.visible, true);
  const held = rig.arms[1].rotation.x;
  stage.again();
  assert.equal(rig.arms[1].rotation.x, held);
  stage.plan(false);
  stage.step(true, 0.01);
  assert.ok(Math.abs(rig.arms[1].rotation.x - held) < 0.05);
  assert.equal(rig.peaceFingers.visible, false);
  assert.equal(rig.peaceFingers.parent, null);
  stage.ctx.viewerGreeting = null;
  for (let i = 0; i < 10; i++) stage.step(true, 0.04);
  assert.ok(Math.abs(rig.arms[1].rotation.x - loose) < 0.05);
  stage.dispose();
});

test("a rear shot preserves the standing person's, sitter's and pet's original direction", () => {
  for (const [id, kind] of [["rear", "person_casual"], ["seat", "person_casual"], ["look", "dog"]]) {
    const stage = createStage(scene(id), kind);
    stage.plan(false);
    stage.step(false);
    const info = stage.infos()[0];
    const rig = info.group.userData.rig;
    const head = rig.head ?? rig.petPose.head;
    const neutral = head.rotation.y;
    stage.plan(true);
    if (id === "rear") assert.equal(info.photoPose.angle, Math.PI);
    else info.photoPose.angle = Math.PI;
    stage.step(false);
    assert.equal(head.rotation.y, neutral, id);
    assert.equal(rig.peaceFingers?.visible ?? false, false, id);
    stage.dispose();
  }
});

test("a greeting across the shutter boundaries does not snap the arm", () => {
  const stage = createStage(scene("peace"), "person_casual");
  stage.plan(false);
  const greet = (start) => {
    stage.ctx.viewerGreeting = { id: "p", start, duration: 2500, wave: true };
  };
  greet(stage.now);
  for (let i = 0; i < 35; i++) stage.step();
  stage.plan(true);
  const arm = stage.infos()[0].group.userData.rig.arms[1];
  for (let i = 0; i < 140; i++) {
    if (i === 50) greet(stage.now);
    const before = arm.rotation.x;
    stage.step();
    assert.ok(Math.abs(arm.rotation.x - before) < 0.24, `frame ${i}: ${before} → ${arm.rotation.x}`);
  }
  stage.dispose();
});

test("reduced motion keeps the posed joint only while the shot is active", () => {
  for (const kind of scene("look").kinds) {
    const stage = createStage(scene("look"), kind);
    stage.plan(false);
    stage.step(false, 0.1);
    const rig = stage.infos()[0].group.userData.rig;
    const head = rig.head ?? rig.petPose?.head ?? rig.trunk;
    const neutral = head.rotation.y;
    stage.plan(true);
    stage.step(false, 0.1);
    assert.notEqual(head.rotation.y, neutral, kind);
    stage.step(false, 2);
    assert.equal(head.rotation.y, neutral, kind);
    stage.dispose();
  }
});

test("the frame scenes reach the shutter pose they are meant to show", () => {
  for (const frame of photoScenes) {
    for (const kind of frame.kinds) {
      const stage = createStage(frame, kind);
      stage.plan(false);
      stage.step(true);
      stage.plan(true);
      for (let i = 0; i < 50; i++) stage.step(true);
      assert.deepEqual(stage.infos().map((info) => info.photoActive), frame.actors.map((actor) =>
        frame.id === "photo_rear" ? null : actor.fields.photo_pose?.kind ?? null), `${frame.id}/${kind}`);
      stage.dispose();
    }
  }
});

test("PLAY-00 finds no additional geometry or transition defects in the photo poses", () => {
  for (const [id, kind, base] of [
    ["peace", "person_casual", "rest"], ["wave", "person_casual", "rest"],
    ["together", "person_casual", "rest"], ["seat", "person_casual", "sit"],
    ["floor", "person_casual", "floor_sit"], ["look", "cat", "rest"],
    ["look", "dog", "rest"], ["look", "mori", "rest"], ["look", "robot", "rest"],
  ]) {
    const { found, where } = audit(scene(id), kind, { cycle: 2 });
    // Keep only faults that exceed the same scene without the photo overlay.
    const normal = scene(id);
    const reference = { ...normal, actors: normal.actors.map((one) => ({
      ...one, fields: { ...one.fields, photo_pose: null },
    })) };
    const prior = audit(reference, kind, { cycle: 2 }).found;
    for (const [check, value] of found) {
      assert.ok(value <= (prior.get(check) ?? 0) + 0.01, `${id}/${kind} on ${base}: ${check} ${value} at ${where.get(check)}`);
    }
  }
});
