export function residentPhase(id) {
  let hash = 2166136261;
  for (const char of String(id)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return ((hash >>> 0) / 4294967296) * Math.PI * 2;
}

export function residentPace(personality) {
  return personality === "playful" ? 1.1 : personality === "calm" ? 0.92 : 1;
}

export function smoothProgress(elapsed, duration) {
  const t = Math.max(0, Math.min(1, elapsed / duration));
  return t * t * (3 - 2 * t);
}
