// Seconds since an object's current step began, or null in a still picture. A resident sync draws one
// still at time 0 as soon as the step changes, so the clock starts with the first moving frame.
export function stepSeconds(data, step, time, motion) {
  if (data.step !== step) { data.step = step; data.since = null; }
  if (!motion) return null;
  data.since ??= time;
  return Math.max(0, time - data.since);
}
