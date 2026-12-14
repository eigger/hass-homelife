import assert from "node:assert/strict";
import { test } from "node:test";
import { AmbientSound } from "../../custom_components/homelife/frontend/ambient-sound.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";

test("audio is opt-in, suspends while hidden, mutes and disposes", async () => {
  const calls = [];
  const node = () => ({ connect() {}, disconnect() { calls.push("disconnect"); }, start() {}, stop() { calls.push("stop"); }, frequency: {}, gain: {} });
  const context = { state: "suspended", sampleRate: 10, destination: {}, createBuffer: () => ({ getChannelData: () => new Float32Array(20) }), createBufferSource: node, createBiquadFilter: node, createGain: node,
    async resume() { calls.push("resume"); this.state = "running"; }, async suspend() { calls.push("suspend"); this.state = "suspended"; }, async close() { calls.push("close"); this.state = "closed"; } };
  let created = 0;
  const sound = new AmbientSound(() => { created++; return context; });
  await sound.setVisible(true); assert.equal(created, 0);
  await sound.enable(true); assert.equal(created, 1); assert.equal(context.state, "running");
  await sound.setVisible(false); assert.equal(context.state, "suspended");
  await sound.setVisible(true); await sound.mute(); assert.equal(context.state, "suspended");
  await sound.dispose(); assert.equal(context.state, "closed");
  assert.deepEqual(calls.filter((c) => ["resume", "suspend", "stop", "close"].includes(c)), ["resume", "suspend", "resume", "suspend", "stop", "close"]);
});

test("season changes garden flowers without overriding real snow", () => {
  const changes = [];
  const bush = { material: { color: { set(value) { changes.push(value); }, multiplyScalar() {} } } };
  const flower = { visible: true };
  const scene = { gardenBushes: [{ mesh: bush, color: "green" }], flowerMeshes: [flower], weather: { sky: "day" }, renderer: { shadowMap: {} } };
  scene.updateGarden = Diorama3DRenderer.prototype.updateGarden;
  Diorama3DRenderer.prototype.setSeason.call(scene, "autumn");
  assert.equal(flower.visible, false); assert.notEqual(changes.at(-1), "green");
  scene.weather.sky = "snow";
  Diorama3DRenderer.prototype.setSeason.call(scene, "spring"); assert.equal(flower.visible, false);
  scene.weather.sky = "day"; scene.updateGarden(); assert.equal(flower.visible, true);
});
