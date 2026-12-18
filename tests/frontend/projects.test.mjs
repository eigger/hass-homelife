import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { equipArtist, syncProjects } from "../../custom_components/homelife/frontend/scene/projects.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { projectText } from "../../custom_components/homelife/frontend/resident-thought.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

test("each project has its own tool and stroke, with a gentler finishing pass", () => {
  const strokes = new Set();
  for (const kind of ["memo", "diary", "story", "sketch", "colored_pencil", "watercolor"]) {
    const make = stage => {
      const rig = { root: new THREE.Group(), arms: [] };
      equipArtist(rig, { kind, stage }, true);
      return rig;
    };
    const rig = make("ready");
    strokes.add(JSON.stringify(rig.stroke));
    const end = make(["memo", "diary", "story"].includes(kind) ? "proofread" : "detail");
    assert.ok(end.stroke.range < rig.stroke.range);
    applyCharacterMotion(rig, { activity: "create", walking: true });
    assert.equal(rig.instrument.visible, false);
    assert.equal(rig.stool.visible, false);
    applyCharacterMotion(rig, { activity: "create", time: 1 });
    const angle = rig.arms[1].rotation.x;
    assert.ok(rig.instrument.visible && rig.stool.visible);
    applyCharacterMotion(rig, { activity: "create", time: 2 });
    assert.notEqual(angle, rig.arms[1].rotation.x);
  }
  assert.equal(strokes.size, 6);
});

test("paused paper stays on its desk, reuses meshes and disposes replaced stages", () => {
  const group = new THREE.Group();
  const scene = { furnitureGroups: new Map([["d", { group }]]) };
  const goal = { desk: "d", kind: "sketch", stage: "outline" };
  const residents = [{ activity: "rest", project: { goal } }];
  group.userData.deskItems = [];
  syncProjects(scene, residents);
  const first = group.userData.paper;
  let disposed = 0;
  for (const part of first.children) {
    part.geometry.addEventListener("dispose", () => disposed++);
    part.material.addEventListener("dispose", () => disposed++);
  }
  syncProjects(scene, residents);
  assert.equal(group.userData.paper, first);
  goal.stage = "shade";
  syncProjects(scene, residents);
  assert.equal(disposed, first.children.length * 2);
  assert.equal(first.parent, null);
  syncProjects(scene, []);
  assert.equal(group.children.length, 0);
});

test("the project card explains progress, interruption and new skills in both languages", () => {
  const project = { goal: { kind: "sketch", stage: "shade", reason: "busy" }, unlocked: ["diary"] };
  assert.equal(projectText(messages.en), "");
  assert.equal(projectText(messages.ko, {}), "");
  assert.match(projectText(messages.en, project), /Sketch.*Shading.*Desk in use.*Diary/s);
  assert.match(projectText(messages.ko, project), /스케치.*명암과 색 넣기.*책상 사용 중.*일기/s);
});
