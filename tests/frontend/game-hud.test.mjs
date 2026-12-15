import assert from "node:assert/strict";
import { test } from "node:test";
import { hudIcon, portraitIcon } from "../../custom_components/homelife/frontend/hud-icons.js";
import { dioramaLayout } from "../../custom_components/homelife/frontend/diorama.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

test("resident portraits and controls use original decorative SVG icons", () => {
  for (const kind of ["mori", "cat", "dog", "dog_shiba", "dog_husky", "fox", "robot", "person_casual", "person_glasses", "person_formal"]) {
    assert.match(portraitIcon(kind), /<svg[^>]+aria-hidden="true"/);
  }
  assert.notEqual(portraitIcon("cat"), portraitIcon("dog"));
  assert.notEqual(portraitIcon("fox"), portraitIcon("dog"));
  assert.equal(portraitIcon("dog_shiba"), portraitIcon("dog"));
  assert.equal(portraitIcon("person_glasses"), portraitIcon("person_casual"));
  assert.equal(hudIcon("<script>"), hudIcon("person"));
});

test("resident card has accessible meters and camera options retain controls", () => {
  assert.match(dioramaLayout, /id="resident-card"[^>]*hidden/);
  assert.equal((dioramaLayout.match(/<meter /g) ?? []).length, 3);
  for (const action of ["focus-resident", "toggle-thought", "interact-resident", "zoom-in", "zoom-out", "show-sensors", "journal", "auto-cutaway", "top-view", "whole-home", "reset-view"]) {
    assert.ok(dioramaLayout.includes(`data-diorama-action="${action}"`));
  }
  assert.ok(dioramaLayout.indexOf("frame-rate-select") > dioramaLayout.indexOf("camera-menu"));
  for (const language of ["en", "ko"]) {
    for (const key of ["closeResident", "cameraControls", "weatherCompact", "interactionGreet", "interactionPlay", "interactionPet", "needEnergy", "needHunger", "needFun"]) assert.ok(messages[language][key]);
  }
});
