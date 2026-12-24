// What a resident's request looks like on the card: phrasing, status and the
// answers the user may give. Pure functions of the snapshot and the strings.

export const REQUEST_KINDS = ["light_up", "light_down", "heat", "cool", "sunlight", "music", "ventilate"];
export const REQUEST_VARIANTS = ["direct", "hesitant"];
export const DEFER_CHOICES = ["30m", "1h", "tonight"];
export const DECLINE_REASONS = ["not_now", "i_like_it"];
const ACTIVE_STATES = ["pending", "accepted", "deferred"];
const NOTICE_STATES = ["resolved", "declined"];

export function isActiveRequest(request) {
  return ACTIVE_STATES.includes(request?.state);
}

function variantOf(request) {
  return REQUEST_VARIANTS.includes(request?.message?.variant) ? request.message.variant : "direct";
}

function fill(template, values) {
  return String(template ?? "").replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));
}

const celsius = (value) => `${value}°C`;

// The sentence the resident says when asking, chosen by the backend's kind and variant.
export function requestText(request, copy, formatTemperature = celsius) {
  const message = request?.message ?? {};
  const key = message.key ?? `request_${request?.kind}`;
  const template = copy[`${key}_${variantOf(request)}`] ?? copy[`${key}_direct`] ?? copy.requestFallback;
  const temperature = message.params?.temperature;
  return fill(template, { temperature: Number.isFinite(temperature) ? formatTemperature(temperature) : "" });
}

// What the resident says once the user answered or the world changed.
export function reactionText(request, copy) {
  const variant = variantOf(request);
  if (request?.state === "accepted") return copy[`request_accepted_${variant}`] ?? "";
  if (request?.state === "declined") return copy[`request_declined_${variant}`] ?? "";
  if (request?.state === "resolved") {
    const key = request.resolution === "naturally" ? "naturally" : "resolved";
    return copy[`request_${key}_${variant}`] ?? "";
  }
  return "";
}

export function activeRequests(requests) {
  return (requests ?? []).filter(isActiveRequest);
}

// Resolved or declined requests the user has not been told about yet.
export function unseenNotices(requests, seen) {
  return (requests ?? []).filter((request) => NOTICE_STATES.includes(request.state) && !seen.has(request.id));
}

// Why "do it for me" did not work, in the user's words; unknown codes get the general message.
export function applyErrorText(code, copy) {
  if (!code) return "";
  return copy[code] ?? copy.apply_failed ?? "";
}

export function requestCardModel(request, copy, options = {}) {
  const { residentName = request.resident_name, roomName = "", formatTemperature, formatTime, error = "" } = options;
  const answerable = request.state === "pending";
  let status = "";
  if (request.state === "accepted") status = copy.requestWaiting;
  else if (request.state === "deferred") {
    const at = request.defer_until && formatTime ? formatTime(request.defer_until) : "";
    status = fill(copy.requestDeferred, { time: at });
  }
  return {
    id: request.id,
    state: request.state,
    kind: request.kind,
    residentId: request.resident_id,
    residentKind: request.resident_kind,
    residentName,
    roomName,
    text: requestText(request, copy, formatTemperature),
    reaction: reactionText(request, copy),
    status,
    answerable,
    // The server decides whether one safe action can serve this request.
    canApply: answerable && request.can_apply === true,
    error: applyErrorText(error, copy),
    defers: answerable ? DEFER_CHOICES : [],
    reasons: answerable ? DECLINE_REASONS : [],
  };
}

export function requestSignature(models) {
  return JSON.stringify(models.map((model) => [
    model.id, model.state, model.text, model.reaction, model.status, model.residentName, model.roomName,
    model.canApply, model.error,
  ]));
}

const NOTICE_KINDS = ["rain_forecast", "window_open", "adapted", "hazard"];
const RAIN_CONDITIONS_TEXT = { calm: "homeRain_calm", playful: "homeRain_playful", social: "homeRain_social" };

// A backend notice as the resident's line: who says it, what, and which entity it is about.
export function noticeModel(notice, copy, { residents = [], roomName = () => "" } = {}) {
  if (!NOTICE_KINDS.includes(notice?.kind)) return null;
  const speaker = residents.find(({ id }) => id === notice.resident_id) ?? null;
  const personality = speaker?.personality;
  const params = notice.params ?? {};
  let text;
  if (notice.kind === "hazard") {
    // Facts and what to do; never a resident's voice, and never a stand-in for a real alarm.
    const sensor = copy[`hazardName_${params.hazard}`];
    if (!sensor) return null;
    text = fill(params.unknown ? copy.hazardUnknown : copy.hazardDetected, { room: roomName(params.room_id), sensor }).trim();
  } else if (notice.kind === "rain_forecast") {
    text = copy[RAIN_CONDITIONS_TEXT[personality]] ?? copy.homeRainTomorrow;
  } else if (notice.kind === "adapted") {
    text = copy[`adapted_${params.coping}`] ?? copy.adaptedGeneric;
  } else {
    const template = params.rain ? copy.homeWindowRain : (copy[`homeWindow_${personality}`] ?? copy.homeWindowOpen);
    text = fill(template, { room: roomName(params.room_id) });
  }
  return { id: notice.id, kind: notice.kind, speaker, text, entityId: params.entity_id ?? null };
}

// Safety notices are always shown; the others fill what is left of a short list.
export function visibleNotices(models, limit = 3) {
  const safety = models.filter(({ kind }) => kind === "hazard");
  return [...safety, ...models.filter(({ kind }) => kind !== "hazard").slice(0, Math.max(0, limit - safety.length))];
}

export function noticeSignature(models) {
  return JSON.stringify(models.map((model) => [model.id, model.text, model.speaker?.id ?? null, model.entityId]));
}

// One "while you were away" line, gentle by design: no guilt, only what happened.
export function awayModel(item, copy, { residentName = item?.resident_name ?? "" } = {}) {
  const template = copy[`away_${item?.outcome}`];
  if (!template || !REQUEST_KINDS.includes(item?.kind)) return null;
  return {
    id: item.id,
    text: fill(template, { name: residentName, what: copy[`request_kind_${item.kind}`] ?? "" }),
  };
}
