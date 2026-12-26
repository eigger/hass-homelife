// The motion audit (PLAY-00) itself: every named activity has a scene, the scenes are the ones they
// say, the list of known faults is sound and each check catches a fault put there on purpose.
// The audit of the scenes is in motion-audit-1..4.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { residentActivityKey } from "../../custom_components/homelife/frontend/resident-thought.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { audit } from "./motion-audit/audit.mjs";
import { partsOf } from "./motion-audit/checks.mjs";
import { baselineCases, compare } from "./motion-audit/report.mjs";
import { NO_BODY, sceneResidents, scenes } from "./motion-audit/scenes.mjs";

const scene = (id) => scenes.find((one) => one.id === id);

test("every named activity has a scene, and a scene shows what it names", () => {
  const keys = Object.keys(messages.en).filter((key) => key.startsWith("act_")).map((key) => key.slice(4));
  const covered = new Set(scenes.flatMap((one) => one.keys));
  assert.deepEqual(keys.filter((key) => !covered.has(key) && !NO_BODY.includes(key)), [], "add a scene to motion-audit/scenes.mjs");
  for (const key of [...covered, ...NO_BODY]) assert.ok(keys.includes(key), `${key} is still an activity`);
  for (const one of scenes) {
    const shown = sceneResidents(one, one.kinds[0], true).map((member) => residentActivityKey(member).replace(/^place_(.+)_rug$/, "$1").replace(/^act_/, ""));
    assert.ok(shown.includes(one.keys[0]) && shown.every((key) => one.keys.includes(key)), `${one.id} shows ${shown}`);
  }
});

test("the list of known faults names only scenes and kinds there are", () => {
  const names = new Set(scenes.flatMap((one) => one.kinds.map((kind) => `${one.id}/${kind}`)));
  for (const key of baselineCases().keys()) assert.ok(names.has(key.slice(0, key.indexOf(" "))), `${key}: no such scene`);
});

test("a new fault, a grown one and a fixed one each fail", () => {
  const cases = new Map([["a/b float", 0.1]]), where = new Map([["float", "work"], ["sink", "work"]]);
  assert.deepEqual(compare("a/b", new Map([["float", 0.1]]), where, cases), []);
  assert.match(compare("a/b", new Map([["float", 0.1], ["sink", 0.05]]), where, cases)[0], /^new/);
  assert.match(compare("a/b", new Map([["float", 0.2]]), where, cases)[0], /^worse/);
  assert.match(compare("a/b", new Map(), where, cases)[0], /^fixed/);
});

// The checks a tampered run has and the sound one of the same scene has not.
function caught(id, kind, tamper) {
  const sound = audit(scene(id), kind).found, broken = audit(scene(id), kind, { tamper }).found;
  return [...broken].filter(([check, value]) => !(value <= (sound.get(check) ?? 0) + 0.005)).map(([check]) => check);
}

test("lifted feet are caught", () => {
  const found = caught("rest", "person_casual", (info, { layer }) => { if (!layer) info.group.position.y += 0.1; });
  assert.ok(found.includes("float"), `${found}`);
});

test("a thing taken out of the hand is caught", () => {
  const found = caught("household_feed_fish", "person_casual", (info, { layer, phase }) => {
    if (layer || phase !== "work") return;
    // The thing is set down in the air, wherever the pose has put it.
    for (const part of partsOf(info.group.userData.rig)) part.position.y += 0.6;
  });
  assert.ok(found.includes("prop"), `${found}`);
});

test("a joint turned a second time on top of the action is caught", () => {
  const found = caught("household_iron", "person_casual", (info, { layer, phase }) => {
    const arm = info.group.userData.rig.arms?.[1];
    if (layer && phase === "work" && arm) arm.rotation.x *= 2;
  });
  assert.ok(found.includes("stacked"), `${found}`);
});

test("a turn that adds to itself draw after draw is caught", () => {
  let draws = 0;
  const found = caught("household_iron", "person_casual", (info, { layer }) => {
    const arm = info.group.userData.rig.arms?.[0];
    if (layer && arm) arm.rotation.x += (draws++ % 50) * 0.02;
  });
  assert.ok(found.includes("accumulate"), `${found}`);
});

test("a thing left behind after the action is caught", () => {
  const given = new WeakSet();
  const found = caught("household_iron", "person_casual", (info, { phase }) => {
    if (!/^(work|leave)/.test(phase) || given.has(info.group)) return;
    given.add(info.group);
    const thing = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshStandardMaterial());
    thing.position.y = 0.2;
    info.group.add(thing);
  });
  assert.ok(found.includes("leftover-thing"), `${found}`);
});

test("a body sunk into its seat is caught, however deep", () => {
  for (const [id, down] of [...[0.04, 0.1, 0.2, 0.25].flatMap((down) => [["sit", down], ["meal_eat", down]]), ["sleep", 0.1], ["sleep", 0.25]]) {
    // Only the body that sits or lies at its work goes down: a standing one is the feet's business.
    const found = caught(id, "person_casual", (info, { layer, phase }) => {
      if (!layer && phase === "work" && !info.walk && (info.sitting || info.sleeping)) info.group.position.y -= down;
    });
    assert.ok(found.includes("sink"), `${id} ${down}: ${found}`);
  }
});

test("a lean that snaps in one frame is caught", () => {
  const found = caught("household_iron", "person_casual", (info, { layer, phase, frame }) => {
    if (!layer && phase === "work" && frame % 600 === 0) info.group.rotation.z += 0.4;
  });
  assert.ok(found.includes("pop"), `${found}`);
});

test("an effect left in the home is caught, see-through or not", () => {
  for (const make of [() => new THREE.Sprite(new THREE.SpriteMaterial()),
    () => new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4 }))]) {
    const given = new WeakSet();
    const found = caught("household_iron", "person_casual", (info, { phase, stage }) => {
      if (phase !== "work" || given.has(stage)) return;
      given.add(stage);
      stage.ctx.furnitureGroups.get("it").group.add(make());
    });
    assert.ok(found.includes("leftover-effect"), `${found}`);
  }
});

test("a lean left behind after the action is caught", () => {
  const found = caught("household_iron", "person_casual", (info, { layer, phase }) => {
    if (!layer && phase.startsWith("leave")) info.group.userData.rig.root.rotation.z = 0.3;
  });
  assert.ok(found.includes("leftover-pose"), `${found}`);
});

test("a body past the wall, or walking through the piece, is caught", () => {
  const wall = caught("rest", "person_casual", (info, { layer, phase }) => {
    if (!layer && phase === "work") info.group.position.x = 2.6;
  });
  assert.ok(wall.includes("solid"), `${wall}`);
  const through = caught("household_iron", "person_casual", (info, { layer, stage }) => {
    if (!layer && info.walk) info.group.position.copy(stage.ctx.furnitureGroups.get("it").group.position);
  });
  assert.ok(through.includes("solid-walk"), `${through}`);
});

test("a body that vanishes or is placed by no number is caught", () => {
  const gone = caught("household_iron", "person_casual", (info, { layer, phase }) => { if (!layer && phase === "work") info.group.visible = false; });
  assert.ok(gone.includes("hidden"), `${gone}`);
  const broken = caught("household_iron", "person_casual", (info, { layer, phase }) => {
    if (!layer && phase === "work") info.group.position.y = NaN;
  });
  assert.ok(broken.includes("broken"), `${broken}`);
});

test("a piece left changed is caught, one that moves by itself too", () => {
  for (const id of ["airflow", "shared_console", "household_iron"]) {
    const found = caught(id, "person_casual", (info, { layer, phase, stage }) => {
      if (layer || !phase.startsWith("leave")) return;
      for (const { group } of stage.ctx.furnitureGroups.values()) group.children[0].position.x += 0.01;
    });
    assert.ok(found.includes("leftover-piece"), `${id}: ${found}`);
  }
});

test("a foot sliding under a standing body is caught", () => {
  const found = caught("household_iron", "person_casual", (info, { layer, phase, frame }) => {
    if (!layer && phase === "work") info.group.position.x += (frame % 240) * 0.001;
  });
  assert.ok(found.includes("slide"), `${found}`);
});

test("a hand put into the head is caught", () => {
  const found = caught("rest", "person_casual", (info, { layer, phase }) => {
    const rig = info.group.userData.rig;
    if (layer || phase !== "work") return;
    info.group.updateMatrixWorld(true);
    const inside = rig.head.getWorldPosition(new THREE.Vector3());
    rig.hands[0].position.copy(rig.hands[0].parent.worldToLocal(inside));
  });
  assert.ok(found.includes("self"), `${found}`);
});

test("two residents in one place are caught", () => {
  const found = caught("shared_clear", "person_casual", (info, { layer, phase, stage }) => {
    if (!layer && phase === "work") info.group.position.copy(stage.infos()[0].group.position);
  });
  assert.ok(found.includes("overlap"), `${found}`);
});

test("a jump that stays in the air too long is caught", () => {
  const found = caught("welcome_home", "person_casual", (info, { layer, phase }) => {
    if (!layer && phase === "work") info.group.position.y += 0.2;
  });
  assert.ok(found.includes("airtime"), `${found}`);
});

test("a piece of an event left changed is caught, under parts that are hidden too", () => {
  for (const id of ["shared_dol_eat", "shared_stew_eat", "shared_ondol_tuck", "shared_kimjang_rub"]) {
    const found = caught(id, "person_casual", (info, { layer, phase, stage }) => {
      if (layer || !phase.startsWith("leave")) return;
      for (const { group } of stage.ctx.furnitureGroups.values()) group.children[0].position.x += 0.3;
    });
    assert.ok(found.includes("leftover-piece"), `${id}: ${found}`);
  }
});

test("a footstool that floats with whoever stands on it is caught", () => {
  for (const id of ["wash_face", "cook_hob", "wake_alarm"]) {
    const found = caught(id, "person_casual", (info, { layer }) => {
      const { rig } = info.group.userData;
      if (!layer && !info.walk && (rig.stool?.visible || rig.step?.visible)) info.group.position.y += 0.1;
    });
    assert.ok(found.includes("float-stand"), `${id}: ${found}`);
  }
});

test("a body off the ground on the way, or getting onto its seat, is caught", () => {
  for (const [way, moving] of [["walk", (info) => info.walk], ["move", (info) => info.arrivalPose || info.seatMove || info.departPose]]) {
    const found = caught("sit", "person_casual", (info, { layer }) => { if (!layer && moving(info)) info.group.position.y += 0.5; });
    assert.ok(found.includes(`float-${way}`), `${way}: ${found}`);
    const under = caught("sit", "person_casual", (info, { layer }) => { if (!layer && moving(info)) info.group.position.y -= 0.3; });
    assert.ok(under.includes(`sink-${way}`), `${way}: ${under}`);
  }
});

test("a jump between two frames is caught", () => {
  const found = caught("rest", "person_casual", (info, { layer, frame }) => {
    if (!layer && frame === 40) info.group.userData.rig.head.position.x += 0.2;
  });
  assert.ok(found.includes("pop"), `${found}`);
});

test("a scene plays the same every time", () => {
  assert.deepEqual([...audit(scene("shared_clear"), "person_casual").found], [...audit(scene("shared_clear"), "person_casual").found]);
});
