import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { hazardRooms, quietHazards, syncHazardMarkers } from "../../custom_components/homelife/frontend/scene/hazard-markers.js";
import { liveStateSignature } from "../../custom_components/homelife/frontend/scene/state-signature.js";
import { noticeModel, visibleNotices } from "../../custom_components/homelife/frontend/request-card.js";
import { residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

const notice = (id, hazard, unknown = false, room = "kitchen") => ({
  id, kind: "hazard", resident_id: null, params: { entity_id: `binary_sensor.${id}`, room_id: room, hazard, unknown },
});
const roomName = () => "주방";

test("a safety notice states the fact and what to do, in both languages", () => {
  assert.equal(noticeModel(notice("a", "moisture"), messages.ko, { roomName }).text,
    "주방 누수 센서가 감지했어요. 직접 확인해 주세요.");
  for (const copy of [messages.ko, messages.en]) {
    for (const hazard of ["moisture", "smoke", "gas", "carbon_monoxide"]) {
      for (const unknown of [false, true]) {
        const model = noticeModel(notice("a", hazard, unknown), copy, { roomName });
        assert.ok(model.text.includes("주방") && !model.text.includes("{"), model.text);
        assert.equal(model.speaker, null);
      }
    }
  }
  assert.equal(noticeModel(notice("a", "fire"), messages.en, { roomName }), null);
});

test("safety notices are never cut from the short list", () => {
  const other = (id) => ({ id, kind: "adapted" });
  const safety = ["a", "b", "c", "d"].map((id) => ({ id, kind: "hazard" }));
  assert.deepEqual(visibleNotices([...safety, other("x")]), safety);
  assert.deepEqual(visibleNotices([safety[0], other("x"), other("y"), other("z")]).map((n) => n.id), ["a", "x", "y"]);
});

test("each room has one marker, grey only when none of its sensors can be read", () => {
  const room = { notices: [notice("a", "smoke", true), notice("b", "gas"), notice("c", "gas", true, "bath"), { kind: "adapted" }] };
  assert.deepEqual(hazardRooms(room), [["bath", true], ["kitchen", false]]);
  const spaces = ["kitchen", "bath"].map((id, i) => ({ id, x: i * 4, y: 0, width: 4, height: 3 }));
  const scene = { houseRoot: new THREE.Group(), worldOrigin: { cx: 4, cz: 1.5 } };
  syncHazardMarkers(scene, { ...room, apartment: { spaces } });
  const group = scene.hazardGroup;
  assert.deepEqual(group.children.map((c) => c.userData.hazard), [{ room: "bath", unknown: true }, { room: "kitchen", unknown: false }]);
  syncHazardMarkers(scene, { ...room, apartment: { spaces } });
  assert.equal(scene.hazardGroup, group, "an unchanged state is not rebuilt");
  syncHazardMarkers(scene, { notices: [], apartment: { spaces } });
  assert.equal(scene.hazardGroup, null);
  assert.equal(scene.houseRoot.children.length, 0);
  const world = { spaces: [] };
  assert.notEqual(liveStateSignature({ apartment: world, notices: [] }), liveStateSignature({ apartment: world, ...room }));
});

test("a safety sensor linked to an object does not switch the object on", () => {
  const leak = { domain: "binary_sensor", device_class: "moisture", state: "on" };
  const door = { domain: "binary_sensor", device_class: "door", state: "on" };
  const world = { bindings: { "furniture:a": leak, "furniture:b": door } };
  assert.deepEqual(Object.keys(quietHazards(world).bindings), ["furniture:b"]);
  const plain = { bindings: { "furniture:b": door } };
  assert.equal(quietHazards(plain), plain);
});

test("the look has its own words", () => {
  const member = { activity: "safety_look" };
  assert.equal(residentActivityKey(member), "act_safety_look");
  assert.equal(residentThought(member), "safety_look");
  for (const copy of [messages.ko, messages.en]) {
    for (const field of ["act", "emotion", "thought"]) assert.ok(copy[`${field}_safety_look`]);
  }
});
