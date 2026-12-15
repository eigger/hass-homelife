import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DECLINE_REASONS,
  DEFER_CHOICES,
  REQUEST_KINDS,
  REQUEST_VARIANTS,
  activeRequests,
  applyErrorText,
  awayModel,
  noticeModel,
  noticeSignature,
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

test('"do it for me" is offered only for a pending request the server says it can apply', () => {
  const copy = messages.en;
  assert.equal(requestCardModel(request({ can_apply: true }), copy).canApply, true);
  assert.equal(requestCardModel(request({ can_apply: false }), copy).canApply, false);
  assert.equal(requestCardModel(request(), copy).canApply, false, "missing flag means no");
  assert.equal(requestCardModel(request({ can_apply: "yes" }), copy).canApply, false);
  for (const state of ["accepted", "deferred", "resolved", "declined"]) {
    assert.equal(requestCardModel(request({ state, can_apply: true }), copy).canApply, false, state);
  }
  assert.notEqual(
    requestSignature([requestCardModel(request({ can_apply: true }), copy)]),
    requestSignature([requestCardModel(request({ can_apply: false }), copy)]),
  );
});

test("a failed attempt shows an error on the card, in both languages, and never claims success", () => {
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    for (const code of ["apply_unsupported", "apply_changed", "apply_not_allowed", "apply_failed", "entity_busy", "light_busy", "entity_unavailable", "request_not_pending"]) {
      assert.ok(applyErrorText(code, copy), `${lang} ${code}`);
    }
    assert.equal(applyErrorText("", copy), "");
    assert.equal(applyErrorText("surprise", copy), copy.apply_failed);
    assert.ok(copy.requestApply && copy.awayTitle && copy.awayDismiss);
  }
  const copy = messages.en;
  const model = requestCardModel(request({ can_apply: true }), copy, { error: "apply_unsupported" });
  assert.equal(model.error, copy.apply_unsupported);
  assert.equal(model.state, "pending");
  assert.equal(model.status, "");
  assert.equal(requestCardModel(request(), copy).error, "");
});

test("backend notices become the resident's line, with the speaker's personality and the room", () => {
  const copy = messages.en;
  const residents = [{ id: "a", personality: "playful" }, { id: "b", personality: "social" }];
  const roomName = (id) => ({ kitchen: "Kitchen" })[id] ?? "";
  const rain = noticeModel({ id: "n1", kind: "rain_forecast", resident_id: "a", params: { entity_id: "weather.home" } }, copy, { residents, roomName });
  assert.equal(rain.text, copy.homeRain_playful);
  assert.equal(rain.speaker.id, "a");
  assert.equal(rain.entityId, "weather.home");
  const window = noticeModel({ id: "n2", kind: "window_open", resident_id: "b", params: { room_id: "kitchen", entity_id: "binary_sensor.w", rain: false } }, copy, { residents, roomName });
  assert.equal(window.text, "Did you see the open window in Kitchen?");
  const wet = noticeModel({ id: "n3", kind: "window_open", resident_id: null, params: { room_id: "kitchen", rain: true } }, copy, { residents, roomName });
  assert.match(wet.text, /raining.*Kitchen/);
  assert.equal(wet.speaker, null);
  assert.equal(wet.entityId, null);
  const adapted = noticeModel({ id: "n5", kind: "adapted", resident_id: "a", params: { coping: "blanket", axis: "cold" } }, copy, { residents, roomName });
  assert.equal(adapted.text, copy.adapted_blanket);
  assert.equal(adapted.entityId, null);
  assert.equal(noticeModel({ id: "n6", kind: "adapted", params: { coping: "mystery" } }, copy).text, copy.adaptedGeneric);
  assert.equal(noticeModel({ id: "x", kind: "unknown" }, copy), null);
  assert.equal(noticeModel(null, copy), null);
  // A removed resident or a missing personality falls back to the plain message.
  assert.equal(noticeModel({ id: "n4", kind: "rain_forecast", resident_id: "gone", params: {} }, copy, { residents }).text, copy.homeRainTomorrow);
  assert.notEqual(noticeSignature([rain]), noticeSignature([window]));
  for (const lang of ["en", "ko"]) {
    for (const key of ["homeRainTomorrow", "homeRain_calm", "homeRain_playful", "homeRain_social", "homeWindowOpen", "homeWindowRain", "homeWindow_calm", "homeWindow_playful", "homeWindow_social"]) {
      assert.ok(messages[lang][key], `${lang} ${key}`);
    }
  }
});

test("the away summary is gentle: it says what happened and never blames", () => {
  for (const lang of ["en", "ko"]) {
    const copy = messages[lang];
    for (const outcome of ["expired", "naturally", "cancelled"]) {
      for (const kind of REQUEST_KINDS) {
        const line = awayModel({ id: "r", kind, outcome, resident_name: "Mori" }, copy);
        assert.ok(line.text.includes("Mori"), `${lang} ${outcome} ${kind}`);
        assert.ok(!line.text.includes("{"));
      }
    }
  }
  assert.equal(awayModel({ id: "r", kind: "heat", outcome: "ignored" }, messages.en), null);
  assert.equal(awayModel({ id: "r", kind: "lock", outcome: "expired" }, messages.en), null);
  assert.equal(awayModel({ id: "r", kind: "heat", outcome: "expired" }, messages.en, { residentName: "Nabi" }).text.startsWith("Nabi"), true);
});
