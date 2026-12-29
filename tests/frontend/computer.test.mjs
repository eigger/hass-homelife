import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { buildGlows, updateGlows } from "../../custom_components/homelife/frontend/scene/glow.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { planResidentUpdates } from "../../custom_components/homelife/frontend/resident-diff.js";
import { residentRoute } from "../../custom_components/homelife/frontend/resident-routing.js";

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = () => new THREE.MeshStandardMaterial();
  ctx.kit = { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), matStainless: mat(), texBlob: new THREE.Texture() };
  ctx.pool = pool;
  ctx.quality = "balanced";
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = pool.sharedMaterials;
  for (const m of Object.values(ctx.kit)) if (m.isMaterial) ctx.sharedMaterials.add(m);
  return ctx;
}

const visibleLayers = (g) => {
  const names = [];
  g.traverse((node) => { if (node.name?.startsWith("screen_") && node.visible) names.push(node.name); });
  return names;
};

test("computer is in the editor catalog with an icon and both languages", () => {
  assert.ok(OBJECT_CATEGORIES.furniture.includes("computer"));
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    assert.notEqual(furnitureIcon("computer").innerHTML, furnitureIcon("chair").innerHTML);
  } finally {
    delete globalThis.document;
  }
  assert.ok(PROCEDURAL_FURNITURE_KINDS.includes("computer"));
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    assert.ok(copy.furniture_computer?.trim(), `${lang} name`);
    for (const key of ["act_computer", ...["type", "game", "video"].flatMap((m) => [`act_computer_${m}`, `thought_computer_${m}`, `emotion_computer_${m}`])]) {
      assert.ok(copy[key]?.trim(), `${lang}.${key}`);
    }
  }
});

test("computer model has a front stool anchor and a screen layer per mode, disposed with the tree", () => {
  const ctx = context();
  const g = new THREE.Group();
  const built = buildFurnitureModel(ctx, g, "computer", 0.9, 0.54, { ghost: true });
  assert.deepEqual(visibleLayers(g), ["screen_off"]);
  assert.equal(built.residentAnchor.yaw, Math.PI);
  assert.ok(built.residentAnchor.z > 0 && built.residentAnchor.z < 0.27);
  const bounds = new THREE.Box3().setFromObject(g);
  assert.ok(bounds.max.z <= 0.27 + 1e-6 && bounds.min.z >= -0.27 - 1e-6, "inside the footprint");
  for (const mode of ["type", "game", "video"]) {
    built.setScreenMode(mode);
    assert.deepEqual(visibleLayers(g), [`screen_${mode}`]);
  }
  built.setScreenMode("nonsense");
  assert.deepEqual(visibleLayers(g), ["screen_off"]);
  let disposed = 0;
  g.traverse((node) => node.material && !ctx.sharedMaterials.has(node.material) && node.material.addEventListener("dispose", () => disposed++));
  disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
  assert.ok(disposed > 0);
});

test("only the active monitor layer contributes a halo and off clears it", () => {
  const ctx = context();
  ctx.kit.texParticle = new THREE.Texture();
  const group = new THREE.Group();
  const built = buildFurnitureModel(ctx, group, "computer", 0.9, 0.54, {});
  ctx.fixtureStates = new Map();
  ctx.furnitureGroups = new Map([["computer", { group }]]);
  ctx.glows = buildGlows(ctx);
  for (const mode of ["type", "game", "video", null]) {
    built.setScreenMode(mode);
    updateGlows(ctx);
    assert.deepEqual(ctx.glows.filter(g => g.sprite.visible).map(g => g.sprite.parent.name),
      mode ? [`screen_${mode}`] : []);
  }
  disposeObjectTree(group, ctx.sharedMaterials, ctx.sharedGeometries);
  ctx.pool.dispose();
});

test("labels and thoughts follow the computer mode", () => {
  const member = { activity: "computer", computer_mode: "game", needs: {} };
  assert.equal(residentActivityKey(member), "act_computer_game");
  assert.equal(residentThought(member), "computer_game");
  assert.equal(residentActivityKey({ activity: "computer" }), "act_computer");
  assert.equal(residentThought({ activity: "computer" }), "computer_type");
});

test("a mode change is a pose change", () => {
  const a = { id: "a", kind: "person_casual", color: "#fff", activity: "computer", furniture_kind: "computer", computer_mode: "type", current_room_id: "home", x: 1, y: 1 };
  const first = planResidentUpdates(new Map(), [a]);
  assert.equal(planResidentUpdates(first.next, [{ ...a, computer_mode: "game" }]).changes[0].kind, "rebuild");
});

test("modes differ by static pose, so reduced motion still tells them apart", () => {
  const rig = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] });
  const pose = (mode) => {
    const r = rig();
    applyCharacterMotion(r, { sitting: true, activity: "computer", computerMode: mode, motion: false });
    return [r.head.rotation.x, r.head.rotation.z, r.arms[0].rotation.x].map((v) => Math.round(v * 100));
  };
  const poses = ["type", "game", "video"].map(pose);
  assert.equal(new Set(poses.map((p) => p.join())).size, 3);
  // Moving hands: typing alternates the arms.
  const r = rig();
  applyCharacterMotion(r, { sitting: true, activity: "computer", computerMode: "type", time: 0.1 });
  assert.notEqual(r.arms[0].rotation.x, r.arms[1].rotation.x);
});

test("a computer is approached from the front", () => {
  const world = {
    spaces: [{ id: "a", x: 0, y: 0, width: 3, height: 3 }], doors: [], rotations: {}, furniture_sizes: { computer: [30, 18] },
    furniture: [{ id: "pc", kind: "computer", room_id: "a", x: 50, y: 30 }],
  };
  const goal = { roomId: "a", x: 1.5, y: 1.05 };
  const start = { roomId: "a", x: 0.5, y: 2.5 };
  const front = residentRoute(world, start, goal, { goalFurnitureId: "pc", approach: { x: 1.5, y: 1.4 } });
  const near = (route) => Math.hypot(route.at(-1).x - 1.5, route.at(-1).y - 1.4) < 0.5;
  assert.ok(near(front), JSON.stringify(front));
  // Even from behind the desk the walk ends on the stool side.
  const behind = residentRoute(world, { ...start, y: 0.4 }, goal, { goalFurnitureId: "pc", approach: { x: 1.5, y: 1.4 } });
  assert.ok(near(behind), JSON.stringify(behind));
});

test("leaving a computer first steps out on the stool side", () => {
  const world = {
    spaces: [{ id: "a", x: 0, y: 0, width: 3, height: 3 }], doors: [], rotations: {}, furniture_sizes: { computer: [30, 18] },
    furniture: [{ id: "pc", kind: "computer", room_id: "a", x: 50, y: 30 }],
  };
  const start = { roomId: "a", x: 1.5, y: 1.05, furnitureId: "pc" };
  const goal = { roomId: "a", x: 0.5, y: 0.45 };
  const out = residentRoute(world, start, goal, { departure: { x: 1.5, y: 1.4 } });
  assert.ok(out.length > 1 && out[0].y > 1.2, JSON.stringify(out));
});

test("coding stages use the computer seat and real controls for people and Mori", async () => {
  const { createStage } = await import("./motion-audit/stage.mjs");
  const { scenes } = await import("./motion-audit/scenes.mjs");
  for (const kind of ["person_casual", "mori"]) {
    const stage = createStage(scenes.find(scene => scene.id === "computer_type"), kind);
    const pc = [...stage.ctx.furnitureGroups.values()][0].group;
    for (const mode of ["design", "coding", "debug", "launch", "trial"]) {
      stage.plan(true, { computer_mode: mode });
      assert.deepEqual(visibleLayers(pc), ["screen_" + (mode === "trial" ? "game" : mode)]);
      const [keys, mouse] = ["keys", "mouse"].map(key => new THREE.Vector3(...pc.userData.contacts[key]));
      keys.x += 0.085;
      let keyboardGap = Infinity, mouseGap = Infinity, raised = false;
      for (let frame = 0; frame < 390; frame++) {
        stage.step();
        const info = stage.infos()[0], rig = info.group.userData.rig;
        assert.ok(info.sitting && !rig.stool);
        if (mode === "trial") continue;
        const hands = rig.nubs?.map(hand => hand.children[0]) ?? rig.hands;
        const [a, b] = hands.map(hand => pc.worldToLocal(hand.getWorldPosition(new THREE.Vector3())));
        keyboardGap = Math.min(keyboardGap, a.distanceTo(keys));
        mouseGap = Math.min(mouseGap, b.distanceTo(mouse));
        if (Math.min(a.y, b.y) > keys.y + 0.08) raised = true;
      }
      if (mode === "coding" || mode === "debug") assert.ok(keyboardGap < 0.03 && mouseGap < 0.03);
      if (mode === "launch") assert.ok(raised);
      for (const copy of [messages.en, messages.ko]) {
        const key = residentActivityKey({ activity: "computer", computer_mode: mode });
        assert.ok(copy[key] && copy["thought_computer_" + mode] && copy["emotion_computer_" + mode]);
      }
    }
    stage.dispose();
  }
});

test("software cards show different pixel art for the author's actual subject", async () => {
  const { workArt } = await import("../../custom_components/homelife/frontend/work-art.js");
  const draw = topic => {
    const pixels = [];
    globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect(...args) { pixels.push([this.fillStyle, ...args]); } }) }) };
    try {
      workArt({ kind: "mini_game", result: "software", topic, seed: 1, version: 1 });
      return pixels;
    } finally {
      delete globalThis.document;
    }
  };
  assert.notDeepEqual(draw("bird"), draw("snow"));
  assert.deepEqual(draw("bird"), draw("bird"));
});
