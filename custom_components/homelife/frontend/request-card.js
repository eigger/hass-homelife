// What a resident's request looks like on the card: phrasing, status and the
// answers the user may give. Pure functions of the snapshot and the strings.

export const REQUEST_KINDS = ["light_up", "light_down", "heat", "cool", "sunlight", "music"];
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

export function requestCardModel(request, copy, options = {}) {
  const { residentName = request.resident_name, roomName = "", formatTemperature, formatTime } = options;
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
    defers: answerable ? DEFER_CHOICES : [],
    reasons: answerable ? DECLINE_REASONS : [],
  };
}

export function requestSignature(models) {
  return JSON.stringify(models.map((model) => [
    model.id, model.state, model.text, model.reaction, model.status, model.residentName, model.roomName,
  ]));
}
