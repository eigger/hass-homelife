// What a bound notice entity says, read from its state alone. This mirrors
// custom_components/homelife/signals.py: only states, timestamps, device classes and booleans are
// looked at, never the text of a calendar event, an event payload or a notification, and only a
// device class that really means the thing counts.
export const DOORBELL_WINDOW_MS = 120000;
export const MAIL_WINDOW_MS = 15 * 60000;
export const ALARM_WINDOW_MS = 5 * 60000;
const CLOCK_SKEW_MS = 5000;
const NO_REAL_STATE = new Set(["unavailable", "unknown"]);

function timestampMs(value) {
  if (typeof value !== "string" || NO_REAL_STATE.has(value)) return null;
  // A timestamp without a zone is not understood.
  if (!/(Z|[+-]\d\d:?\d\d)$/i.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function within(stamp, nowMs, windowMs) {
  return stamp !== null && nowMs - stamp >= -CLOCK_SKEW_MS && nowMs - stamp <= windowMs;
}

// A doorbell is only a device_class "doorbell" event entity (state: the time of its last event)
// or binary sensor that is on. Other event entities (a phone's door or presence events) are not.
export function doorbellRinging(binding, nowMs) {
  if (typeof binding?.ringing === "boolean") return binding.ringing;
  if (!binding || binding.device_class !== "doorbell" || NO_REAL_STATE.has(binding.state)) return false;
  if (binding.domain === "event") return within(timestampMs(binding.state), nowMs, DOORBELL_WINDOW_MS);
  return binding.domain === "binary_sensor" && binding.state === "on";
}

// A mailbox sensor that is on says there is mail, however long ago it turned on.
export function mailWaiting(binding) {
  return Boolean(binding && binding.domain === "binary_sensor" && binding.state === "on");
}

// A calendar says "on" while an event is happening now.
export function calendarBusy(binding) {
  return Boolean(binding && binding.domain === "calendar" && binding.state === "on");
}

// A device_class "timestamp" sensor whose time has just passed rings the alarm clock.
export function alarmRinging(binding, nowMs) {
  if (!binding || binding.domain !== "sensor" || binding.device_class !== "timestamp") return false;
  return within(timestampMs(binding.state), nowMs, ALARM_WINDOW_MS);
}
