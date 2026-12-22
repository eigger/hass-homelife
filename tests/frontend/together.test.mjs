import assert from "node:assert/strict";
import { test } from "node:test";
import { journalParticipants } from "../../custom_components/homelife/frontend/journal-filter.js";
import { projectText } from "../../custom_components/homelife/frontend/resident-thought.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";
import { ViewJournalMethods } from "../../custom_components/homelife/frontend/view/journal.js";
import { workArt } from "../../custom_components/homelife/frontend/work-art.js";

const ambitions = ["exhibition", "author", "garden", "chef"];
const journal = (copy, entry) => ViewJournalMethods.prototype.formatJournalEvent.call({ copy }, entry);

test("books, ambitions, presents and lessons read in both languages", () => {
  for (const copy of [messages.en, messages.ko]) {
    for (const kind of ["picture_book", "recipe_book", "plant_study"]) assert.ok(copy["project_" + kind], kind);
    const entries = [
      { event: "resident_picture_book", detail: "picture_book" },
      { event: "resident_gift", detail: "sketch" },
      { event: "resident_lesson", detail: "writing" },
      ...ambitions.map((detail) => ({ event: "resident_ambition", detail })),
      { event: "memory_gift" },
      ...ambitions.map((name) => ({ event: "memory_ambition_" + name })),
    ];
    for (const entry of entries) {
      // Names with and without a final consonant read with the same wording.
      for (const peer_name of ["하늘", "보라", "Ada"]) {
        const text = journal(copy, { ...entry, peer_id: "p1", peer_name });
        assert.ok(text !== entry.event && !/[{}]|undefined/.test(text), text);
      }
    }
    for (const name of ambitions) assert.ok(copy["thought_recall_ambition_" + name], name);
  }
});

test("the card shows the ambition, the friend of a book and a lesson", () => {
  const project = { interest: { writing: 70 }, ambition: { kind: "author", progress: 3, target: 36 },
    goal: { kind: "picture_book", topic: "home", stage: "draft", coauthor: { id: "p1", name: "하늘" } } };
  const lesson = { field: "art", role: "learner", peer: "p1", peer_name: "하늘" };
  assert.equal(projectText(messages.ko, project, undefined, "mori", lesson),
    "관심사 문학 70\n하늘님에게 배우는 중 · 미술\n집의 풍경 · 그림책 · 원고 쓰기\n하늘님의 그림을 담아요\n꿈 · 작가 되기 3/36"
      .replace("집의 풍경", messages.ko.project_home).replace("원고 쓰기", messages.ko.project_draft));
  const english = projectText(messages.en, project, undefined, "mori", { ...lesson, role: "teacher", peer: "mori", peer_name: "Mori" });
  assert.match(english, /Teaching Mori · Art.*With a picture by 하늘.*Ambition · Becoming an author 3\/36/s);
});

test("a present names both people once in the journal filter", () => {
  const rows = [{ event: "resident_gift", resident_id: "p1", resident_name: "Ada", peer_id: "mori", peer_name: "Mori" }];
  assert.deepEqual(journalParticipants(rows, [], "모리").map(([, name]) => name).sort(), ["Ada", "모리"].sort());
});

const record = (work) => {
  const log = [];
  const ctx = new Proxy({}, {
    get: (_, name) => (...args) => log.push([name, ...args]),
    set: (_, name, value) => log.push([name, value]),
  });
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  workArt({ version: 1, seed: 1234, topic: "home", ...work });
  delete globalThis.document;
  return JSON.stringify(log);
};

test("each book has a print of its own", () => {
  const prints = [["picture_book", "text"], ["recipe_book", "text"], ["plant_study", "picture"], ["story", "text"],
    ["watercolor", "picture"]].map(([kind, result]) => record({ kind, result }));
  assert.equal(new Set(prints).size, prints.length);
});
