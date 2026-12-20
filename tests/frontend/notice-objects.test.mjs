import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { buildFurnitureModel, PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { OBJECT_CATEGORIES, furnitureIcon } from "../../custom_components/homelife/frontend/view/furniture-catalog.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { NOTICE_ACTIVITIES, residentActivityKey, residentThought } from "../../custom_components/homelife/frontend/resident-thought.js";
import { residentVisual } from "../../custom_components/homelife/frontend/resident-diff.js";
import { alarmRinging, calendarBusy, doorbellRinging, mailWaiting } from "../../custom_components/homelife/frontend/notice-state.js";

function context() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const mat = () => new THREE.MeshStandardMaterial();
  ctx.kit = { matWoodLight: mat(), matWoodMid: mat(), matMetalDark: mat(), matStainless: mat(), texBlob: new THREE.Texture() };
  ctx.pool = pool;
  ctx.quality = "balanced";
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = pool.sharedMaterials;
  ctx.breezeFX = [];
  ctx.pulseFX = [];
  for (const m of Object.values(ctx.kit)) if (m.isMaterial) ctx.sharedMaterials.add(m);
  return ctx;
}

const rig = () => ({ legs: [new THREE.Group(), new THREE.Group()], arms: [new THREE.Group(), new THREE.Group()], head: new THREE.Group(), eyes: [] });
const KINDS = ["doorbell", "mailbox", "wall_calendar", "alarm_clock", "umbrella_stand", "battery_box", "smart_panel"];
const DEFAULT_DOMAINS = { doorbell: "event", mailbox: "binary_sensor", wall_calendar: "calendar", alarm_clock: "sensor", umbrella_stand: "weather", battery_box: "sensor" };
const NOW = Date.parse("2026-12-16T09:00:00Z");

test("the notice objects are in the editor catalog with distinct icons and both languages", () => {
  for (const kind of KINDS) assert.ok(OBJECT_CATEGORIES.appliances.includes(kind), kind);
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, classList: { add() {} }, innerHTML: "" }) };
  try {
    const icons = KINDS.map((kind) => furnitureIcon(kind).innerHTML);
    assert.equal(new Set(icons).size, KINDS.length);
    for (const other of ["thermometer", "washer", "plant", "bookcase", "tv", "pet_bowl"]) {
      for (const icon of icons) assert.notEqual(icon, furnitureIcon(other).innerHTML, other);
    }
  } finally {
    delete globalThis.document;
  }
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    for (const kind of KINDS) {
      assert.ok(PROCEDURAL_FURNITURE_KINDS.includes(kind));
      assert.ok(copy[`furniture_${kind}`]?.trim(), `${lang} ${kind}`);
    }
    for (const domain of ["event", "calendar", "weather"]) assert.ok(copy[`domain_${domain}`]?.trim(), `${lang} ${domain}`);
    for (const key of [...NOTICE_ACTIVITIES, "special_day"]) {
      for (const prefix of ["emotion", "thought"]) assert.ok(copy[`${prefix}_${key}`]?.trim(), `${lang}.${prefix}_${key}`);
      if (key !== "special_day") assert.ok(copy[`act_${key}`]?.trim(), `${lang}.act_${key}`);
    }
  }
});

test("every notice model builds, ghosts add nothing and nothing starts lit", () => {
  const ctx = context();
  for (const kind of KINDS) {
    const built = buildFurnitureModel(ctx, new THREE.Group(), kind, 0.4, 0.4, {});
    assert.ok(built, kind);
    assert.ok(built.residentAnchor, kind);
    assert.ok(built.height > 0.25, kind);
  }
  const ghostCtx = context();
  for (const kind of KINDS) buildFurnitureModel(ghostCtx, new THREE.Group(), kind, 0.4, 0.4, { ghost: true });
  assert.equal(ghostCtx.breezeFX.length, 0);
  assert.equal(ghostCtx.pulseFX.length, 0);
});

test("a doorbell, a calendar, an alarm clock and a battery box light up only when told to", () => {
  const ctx = context();
  const lit = (group) => {
    let found = false;
    group.traverse((node) => { if (node.isMesh && node.material?.emissive && node.material.emissive.getHex() !== 0 && node.material.emissiveIntensity > 0.5) found = true; });
    return found;
  };
  for (const [kind, setter, off] of [["doorbell", "setRinging", false], ["wall_calendar", "setBusy", false], ["alarm_clock", "setRinging", false], ["battery_box", "setLow", false]]) {
    const group = new THREE.Group();
    const built = buildFurnitureModel(ctx, group, kind, 0.4, 0.4, {});
    assert.equal(built.liveTarget.kind, kind);
    assert.equal(lit(group), off, `${kind} starts unlit`);
    built.liveTarget[setter](true);
    assert.equal(lit(group), true, `${kind} lit`);
    built.liveTarget[setter](false);
    assert.equal(lit(group), false, `${kind} unlit again`);
  }
  const group = new THREE.Group();
  const mailbox = buildFurnitureModel(ctx, group, "mailbox", 0.4, 0.4, {});
  const flag = group.children.find((child) => child.isGroup);
  assert.ok(flag, "flag");
  mailbox.liveTarget.setFlag(true);
  const up = flag.rotation.x;
  mailbox.liveTarget.setFlag(false);
  assert.notEqual(flag.rotation.x, up);
  // The umbrella stand and the panel need no binding.
  assert.equal(buildFurnitureModel(ctx, new THREE.Group(), "umbrella_stand", 0.4, 0.4, {}).liveTarget, null);
  assert.equal(buildFurnitureModel(ctx, new THREE.Group(), "smart_panel", 0.4, 0.4, {}).liveTarget, null);
});

test("a doorbell only rings for a doorbell device class and a recent event", () => {
  const event = (state, extra = {}) => ({ domain: "event", device_class: "doorbell", state, ...extra });
  const at = (offsetMs) => new Date(NOW + offsetMs).toISOString();
  assert.equal(doorbellRinging(event(at(-30000)), NOW), true);
  assert.equal(doorbellRinging(event(at(-119000)), NOW), true);
  assert.equal(doorbellRinging(event(at(-121000)), NOW), false);
  assert.equal(doorbellRinging(event(at(60000)), NOW), false);
  // A phone's door events are presence, not a doorbell.
  assert.equal(doorbellRinging(event(at(-30000), { device_class: null }), NOW), false);
  assert.equal(doorbellRinging(event(at(-30000), { device_class: "motion" }), NOW), false);
  for (const state of ["unavailable", "unknown", "garbage", "2026-12-16T08:59:30"]) assert.equal(doorbellRinging(event(state), NOW), false, state);
  assert.equal(doorbellRinging({ domain: "binary_sensor", device_class: "doorbell", state: "on" }, NOW), true);
  assert.equal(doorbellRinging({ domain: "binary_sensor", device_class: "doorbell", state: "off" }, NOW), false);
  assert.equal(doorbellRinging({ domain: "sensor", device_class: "doorbell", state: at(-1000) }, NOW), false);
  assert.equal(doorbellRinging(null, NOW), false);
});

test("mail, calendar and alarm states are understood conservatively", () => {
  assert.equal(mailWaiting({ domain: "binary_sensor", state: "on" }), true);
  assert.equal(mailWaiting({ domain: "binary_sensor", state: "off" }), false);
  assert.equal(mailWaiting({ domain: "switch", state: "on" }), false);
  assert.equal(calendarBusy({ domain: "calendar", state: "on" }), true);
  assert.equal(calendarBusy({ domain: "calendar", state: "off" }), false);
  assert.equal(calendarBusy({ domain: "sensor", state: "on" }), false);
  const sensor = (state, device_class = "timestamp") => ({ domain: "sensor", device_class, state });
  assert.equal(alarmRinging(sensor(new Date(NOW - 60000).toISOString()), NOW), true);
  assert.equal(alarmRinging(sensor(new Date(NOW - 301000).toISOString()), NOW), false);
  assert.equal(alarmRinging(sensor(new Date(NOW + 3600000).toISOString()), NOW), false);
  assert.equal(alarmRinging(sensor(new Date(NOW - 60000).toISOString(), "battery"), NOW), false);
  assert.equal(alarmRinging(sensor("unavailable"), NOW), false);
});

test("the objects offer a sensible default domain in the picker", () => {
  // The picker lists these domains; the list is shared with the backend's link domains.
  for (const domain of Object.values(DEFAULT_DOMAINS)) assert.ok(messages.en[`domain_${domain}`], domain);
});

test("labels and thoughts follow the notice reactions", () => {
  for (const activity of NOTICE_ACTIVITIES) {
    assert.equal(residentThought({ activity }), activity);
    assert.equal(residentActivityKey({ activity }), `act_${activity}`);
  }
  // Events of the moment come before tiredness; a glance does not.
  for (const activity of ["answer_door", "pet_alert", "wake_alarm"]) assert.equal(residentThought({ activity, needs: { energy: 5 } }), activity);
  assert.equal(residentThought({ activity: "check_panel", needs: { energy: 5 } }), "sleepy");
  // A calendar glance on an all-day event is a special-day thought; no text of the event exists.
  assert.equal(residentThought({ activity: "look_calendar", calendar_step: "special" }), "special_day");
  assert.equal(residentThought({ activity: "look_calendar", calendar_step: null }), "look_calendar");
  assert.equal(residentActivityKey({ activity: "look_calendar", calendar_step: "special" }), "act_look_calendar");
  const plain = residentVisual({ kind: "person_casual", activity: "look_calendar", calendar_step: null });
  const special = residentVisual({ kind: "person_casual", activity: "look_calendar", calendar_step: "special" });
  assert.notEqual(plain.pose, special.pose);
});

test("each notice reaction differs from standing still, even without motion", () => {
  const stand = rig();
  applyCharacterMotion(stand, { activity: "rest", motion: false });
  for (const activity of NOTICE_ACTIVITIES) {
    const posed = rig();
    applyCharacterMotion(posed, { activity, motion: false });
    const same = posed.head.rotation.x === stand.head.rotation.x
      && posed.arms.every((arm, index) => arm.rotation.x === stand.arms[index].rotation.x);
    assert.equal(same, false, activity);
  }
  // Waking raises both arms; answering the door reaches out with one.
  const wake = rig();
  applyCharacterMotion(wake, { activity: "wake_alarm", motion: false });
  assert.ok(wake.arms[0].rotation.x < -1 && wake.arms[1].rotation.x < -1);
  const door = rig();
  applyCharacterMotion(door, { activity: "answer_door", motion: false });
  assert.notEqual(door.arms[1].rotation.x, door.arms[0].rotation.x);
});

test("wall fixtures have no floor stand and keep their status markers above the face", () => {
  for (const kind of ["thermometer", "doorbell", "wall_calendar", "smart_panel"]) {
    for (const ghost of [false, true]) {
      const g = new THREE.Group();
      const model = buildFurnitureModel(context(), g, kind, 0.42, 0.18, { ghost });
      const bounds = new THREE.Box3().setFromObject(g);
      assert.ok(bounds.min.y > 0.8 && bounds.max.y < g.userData.mount.indicator, kind);
      assert.ok(bounds.min.y < g.userData.mount.center && bounds.max.y > g.userData.mount.center, kind);
      assert.ok(Math.abs(bounds.min.z + 0.09) < 0.003 && bounds.max.z < 0, kind);
      assert.equal(model.residentAnchor.y, 0);
      assert.equal(g.children.length, 1);
    }
  }
});
