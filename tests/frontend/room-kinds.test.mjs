// What kind each room is, on the screen side (SPACE-07). The server's table is room_kinds.py.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ROOM_LOOKS } from "../../custom_components/homelife/frontend/scene/shared.js";
import { cleaningTool } from "../../custom_components/homelife/frontend/scene/floor-care.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { INDOOR_KINDS, chosenKind, roomNameKind } from "../../custom_components/homelife/frontend/view/catalog.js";

const table = readFileSync(new URL("../../custom_components/homelife/room_kinds.py", import.meta.url), "utf8");
// kind -> [English, Korean], read from the server's rows.
const server = Object.fromEntries([...table.matchAll(/^    (?:"(\w+)"|(YARD)): RoomKind\(\s*\(\d+, \d+\),\s*\("([^"]+)", "([^"]+)"\)/gm)]
  .map(([, kind, yard, en, ko]) => [kind ?? yard.toLowerCase(), [en, ko]]));

test("every kind the server knows has a name, a look and a place in the forms", () => {
  const kinds = Object.keys(server).sort();
  assert.equal(kinds.length, 9);
  assert.deepEqual(Object.keys(ROOM_LOOKS).sort(), kinds);
  assert.deepEqual([...INDOOR_KINDS].sort(), kinds.filter((kind) => kind !== "yard"));
  // A room is matched to the HA area that has the name it is shown with.
  for (const [kind, [en, ko]] of Object.entries(server)) {
    assert.deepEqual([messages.en[kind], messages.ko[kind]], [en, ko], kind);
    assert.deepEqual(Object.keys(ROOM_LOOKS[kind]).sort(), ["brush", "floor", "prints", "sunbeam"], kind);
  }
});

test("new kinds are drawn like the kind they start from", () => {
  assert.deepEqual(ROOM_LOOKS.entrance, ROOM_LOOKS.hallway);
  assert.deepEqual(ROOM_LOOKS.utility, ROOM_LOOKS.hallway);
  assert.deepEqual(ROOM_LOOKS.study, ROOM_LOOKS.bedroom);
  assert.deepEqual(["bathroom", "yard", "utility", "study", "observatory"].map(cleaningTool),
    ["brush", "brush", "vacuum", "vacuum", "vacuum"]);
});

test("the first room is called the living room only while it is saved as a bedroom", () => {
  assert.equal(roomNameKind({ id: "home", kind: "bedroom" }), "living");
  assert.equal(roomNameKind({ id: "home", kind: "study" }), "study");
  assert.equal(roomNameKind({ id: "other", kind: "bedroom" }), "bedroom");
  // A first room with a name of its own shows what it is saved as, so both choices can be made.
  assert.equal(chosenKind({ id: "home", kind: "bedroom", name: "" }), "living");
  assert.equal(chosenKind({ id: "home", kind: "bedroom", name: "침실" }), "bedroom");
});
