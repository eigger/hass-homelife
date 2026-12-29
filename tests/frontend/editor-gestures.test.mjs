import assert from "node:assert/strict";
import { test } from "node:test";
import { snapToEdges, furnitureHistoryState, canStartFurnitureDrag } from "../../custom_components/homelife/frontend/editor-gestures.js";

test("edge snap is bounded and optional", () => {
  assert.equal(snapToEdges(15, 12, 88, true), 12);
  assert.equal(snapToEdges(15, 12, 88, false), 15);
  assert.equal(snapToEdges(86, 12, 88, true), 88);
  assert.equal(snapToEdges(50, 12, 88, true), 50);
  assert.equal(snapToEdges(-10, 12, 88, false), 12);
});

test("history state retains finishes, names and binding and returns null without an item", () => {
  const item = { id: "a", room_id: "home", kind: "sofa", x: 40, y: 50, color: "sage", material: "satin" };
  const world = { rotations: { a: 90 }, labels: { "furniture:a": "Sofa" }, bindings: { "furniture:a": { entity_id: "switch.sofa" } } };
  assert.deepEqual(furnitureHistoryState(item, world), { ...item, rotation: 90, label: "Sofa", entity_id: "switch.sofa" });
  assert.equal(furnitureHistoryState(null, world), null);
});

test("history replay reverses both directions and clears on stale rejection", async () => {
  const { DioramaView } = await import("../../custom_components/homelife/frontend/diorama.js");
  const view = Object.create(DioramaView.prototype);
  view.undoMoves = []; view.redoMoves = []; view.pending = false; view.draft = null; view.refresh = () => {};
  const after = { id: "a", x: 50 };
  view.recordFurnitureHistory(null, after);
  let call;
  view.request = async (type, payload) => { call = { type, payload }; return true; };
  await view.replayFurnitureMove(true);
  assert.deepEqual(call.payload, { item_id: "a", expected: after, desired: null });
  assert.equal(view.redoMoves.length, 1);
  await view.replayFurnitureMove(false);
  assert.deepEqual(call.payload, { item_id: "a", expected: null, desired: after });
  view.request = async () => false;
  await view.replayFurnitureMove(true);
  assert.equal(view.undoMoves.length, 0); assert.equal(view.redoMoves.length, 0);
});

test("furniture and floor plan edits undo newest first from one list", async () => {
  const { DioramaView } = await import("../../custom_components/homelife/frontend/diorama.js");
  const view = Object.create(DioramaView.prototype);
  view.undoMoves = []; view.redoMoves = []; view.pending = false; view.draft = null; view.refresh = () => {};
  view.recordFurnitureHistory(null, { id: "a" });
  view.recordLayoutHistory("h1");
  const calls = [];
  view.request = async (type, payload) => { calls.push([type, payload]); return true; };
  await view.replayFurnitureMove(true);
  await view.replayFurnitureMove(true);
  await view.replayFurnitureMove(false);
  await view.replayFurnitureMove(false);
  assert.deepEqual(calls.map(([type]) => type), ["apply_layout_history", "apply_furniture_history", "apply_furniture_history", "apply_layout_history"]);
  assert.deepEqual(calls[0][1], { history_id: "h1", direction: "undo" });
  assert.deepEqual(calls[3][1], { history_id: "h1", direction: "redo" });
  view.request = async () => false;
  await view.replayFurnitureMove(true);
  assert.equal(view.undoMoves.length, 0); assert.equal(view.redoMoves.length, 0);
});

test("the list drops what the server no longer keeps", async () => {
  const { DioramaView } = await import("../../custom_components/homelife/frontend/diorama.js");
  const view = Object.create(DioramaView.prototype);
  view.undoMoves = []; view.redoMoves = [];
  view.recordLayoutHistory("h0");
  view.recordFurnitureHistory(null, { id: "a" });
  for (let step = 1; step <= 20; step += 1) view.recordLayoutHistory(`h${step}`);
  assert.equal(view.undoMoves.filter((entry) => entry.historyId).length, 20);
  assert.equal(view.undoMoves[0].id, "a");
  view.recordLayoutHistory("h21");
  assert.equal(view.undoMoves[0].historyId, "h2");
});

test("direct dragging only starts on furniture in edit mode", () => {
  const state = { editing: true, pending: false, draft: null, openingDraft: null, hit: { type: "furniture" } };
  assert.equal(canStartFurnitureDrag(state), true);
  assert.equal(canStartFurnitureDrag({ ...state, editing: false }), false);
  assert.equal(canStartFurnitureDrag({ ...state, pending: true }), false);
  assert.equal(canStartFurnitureDrag({ ...state, hit: { type: "fixture" } }), false);
  assert.equal(canStartFurnitureDrag({ ...state, draft: {} }), false);
});
