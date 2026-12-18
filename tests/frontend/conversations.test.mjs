import test from "node:test";
import assert from "node:assert/strict";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { conversationText } from "../../custom_components/homelife/frontend/resident-thought.js";
import { thoughtPosition } from "../../custom_components/homelife/frontend/render-policy.js";

test("conversation lines follow server time and never interpolate unknown facts", () => {
  for (const copy of [messages.en, messages.ko]) {
    for (const topic of ["bird", "shared_bird", "shared", "picture", "text"]) {
      for (const suffix of ["", "_reply"]) {
        const line = {id:"1", speaker:"a", listener:"b", started:10, ends:14, key:"talk_"+topic+suffix};
        assert.ok(conversationText(line, copy, 10));
        assert.equal(conversationText(line, copy, 13), copy[line.key]);
        assert.equal(conversationText(line, copy, 14), null);
        assert.equal(conversationText(line, {[line.key]:"{name}"}, 11), null);
        assert.equal(conversationText(line, {[line.key]:"긴 문장".repeat(20)}, 11), null);
        assert.equal(conversationText({...line, speaker:null}, copy, 11), null);
      }
    }
  }
  assert.equal(thoughtPosition(40, 90, 150, 100, [], 156, 46), null);
  assert.equal(thoughtPosition(40, 90, 320, 100, [{left:0, right:250, top:0, bottom:100}], 156, 46), null);
});
