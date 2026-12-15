import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DECLINE_REASONS,
  DEFER_CHOICES,
  REQUEST_KINDS,
  REQUEST_VARIANTS,
  activeRequests,
  reactionText,
  requestCardModel,
  requestSignature,
  requestText,
  unseenNotices,
} from "../../custom_components/homelife/frontend/request-card.js";
import { messages } from "../../custom_components/homelife/frontend/strings.js";

const request = (overrides = {}) => ({
  id: "rq_1",
  resident_id: "a",
  resident_name: "Ann",
  resident_kind: "person_casual",
  kind: "heat",
  room_id: "home",
  state: "pending",
  resolution: null,
  message: { key: "request_heat", variant: "direct", params: { room_id: "home", temperature: 17.5 } },
  defer_until: null,
  ...overrides,
});

test("every kind has at least two phrasings in both languages, and every reaction exists", () => {
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    for (const kind of REQUEST_KINDS) {
      for (const variant of REQUEST_VARIANTS) {
        assert.ok(copy[`request_${kind}_${variant}`], `${lang} request_${kind}_${variant}`);
      }
      assert.ok(copy[`request_kind_${kind}`], `${lang} request_kind_${kind}`);
    }
    for (const reaction of ["accepted", "declined", "resolved", "naturally"]) {
      for (const variant of REQUEST_VARIANTS) assert.ok(copy[`request_${reaction}_${variant}`]);
    }
    for (const event of ["resolved", "declined", "expired"]) assert.ok(copy[`journal_request_${event}`]);
  }
});

test("the phrasing follows the backend's variant, with the temperature filled in", () => {
  const copy = messages.en;
  const direct = requestText(request(), copy);
  const hesitant = requestText(request({ message: { ...request().message, variant: "hesitant" } }), copy);
  assert.notEqual(direct, hesitant);
  assert.match(direct, /17\.5°C/);
  assert.match(hesitant, /17\.5°C/);
  assert.match(requestText(request(), copy, (value) => `${value} F`), /17\.5 F/);
  // An unknown variant falls back to the plain phrasing; a missing message to the generic one.
  assert.equal(requestText(request({ message: { key: "request_heat", variant: "shy", params: {} } }), copy).includes("{"), false);
  assert.equal(requestText({ kind: "music" }, copy), copy.request_music_direct);
  assert.equal(requestText({ message: { key: "request_unknown" } }, copy), copy.requestFallback);
  assert.notEqual(requestText(request(), messages.ko), direct);
});

test("only a pending request offers answers; accepted and deferred show what is going on", () => {
  const copy = messages.en;
  const pending = requestCardModel(request(), copy, { residentName: "Ann", roomName: "Bedroom" });
  assert.equal(pending.answerable, true);
  assert.deepEqual(pending.defers, DEFER_CHOICES);
  assert.deepEqual(pending.reasons, DECLINE_REASONS);
  assert.equal(pending.status, "");

  const accepted = requestCardModel(request({ state: "accepted" }), copy);
  assert.equal(accepted.answerable, false);
  assert.equal(accepted.status, copy.requestWaiting);
  assert.equal(accepted.reaction, copy.request_accepted_direct);

  const deferred = requestCardModel(request({ state: "deferred", defer_until: 100 }), copy, {
    formatTime: () => "20:00",
  });
  assert.equal(deferred.answerable, false);
  assert.match(deferred.status, /20:00/);
  assert.deepEqual(deferred.defers, []);
});

test("reactions depend on how the request ended", () => {
  const copy = messages.en;
  assert.equal(reactionText(request({ state: "resolved", resolution: "verified" }), copy), copy.request_resolved_direct);
  assert.equal(reactionText(request({ state: "resolved", resolution: "naturally" }), copy), copy.request_naturally_direct);
  assert.equal(reactionText(request({ state: "declined" }), copy), copy.request_declined_direct);
  assert.equal(reactionText(request({ state: "expired" }), copy), "");
  assert.equal(reactionText(request({ state: "cancelled" }), copy), "");
  const hesitant = { message: { key: "request_heat", variant: "hesitant" } };
  assert.equal(reactionText(request({ ...hesitant, state: "declined" }), copy), copy.request_declined_hesitant);
});

test("active requests and one-time notices are picked from the snapshot", () => {
  const list = [
    request({ id: "a", state: "pending" }),
    request({ id: "b", state: "accepted" }),
    request({ id: "c", state: "deferred" }),
    request({ id: "d", state: "resolved" }),
    request({ id: "e", state: "declined" }),
    request({ id: "f", state: "expired" }),
    request({ id: "g", state: "cancelled" }),
  ];
  assert.deepEqual(activeRequests(list).map(({ id }) => id), ["a", "b", "c"]);
  assert.deepEqual(unseenNotices(list, new Set()).map(({ id }) => id), ["d", "e"]);
  assert.deepEqual(unseenNotices(list, new Set(["d"])).map(({ id }) => id), ["e"]);
  assert.deepEqual(activeRequests(undefined), []);
  assert.deepEqual(unseenNotices(undefined, new Set()), []);
});

test("the signature changes with state and text but not with timestamps", () => {
  const copy = messages.en;
  const model = (overrides) => requestCardModel(request(overrides), copy, { residentName: "Ann", roomName: "Bedroom" });
  const base = requestSignature([model({})]);
  assert.equal(base, requestSignature([model({ expires_at: 5, created_at: 2 })]));
  assert.notEqual(base, requestSignature([model({ state: "accepted" })]));
  assert.notEqual(base, requestSignature([requestCardModel(request(), messages.ko, { residentName: "Ann", roomName: "Bedroom" })]));
});
