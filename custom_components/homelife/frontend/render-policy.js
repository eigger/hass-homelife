export function frameDue(time, lastRendered, fps) {
  return lastRendered == null || time - lastRendered >= 1000 / fps - 0.001;
}

// Keep the fractional remainder so refresh rates that are not multiples of
// the requested rate do not systematically render too slowly.
export function advanceFrameTime(time, lastRendered, fps) {
  if (lastRendered == null || time < lastRendered) return time;
  const interval = 1000 / fps;
  return lastRendered + Math.floor((time - lastRendered + 0.001) / interval) * interval;
}

export function bubbleFits(x, y, width, height, stageWidth, stageHeight, obstacles) {
  const rect = { left: x - width / 2, right: x + width / 2, top: y - height, bottom: y };
  if (rect.left < 0 || rect.right > stageWidth || rect.top < 0 || rect.bottom > stageHeight) return false;
  return !obstacles.some((other) => rect.left < other.right && rect.right > other.left
    && rect.top < other.bottom && rect.bottom > other.top);
}

export function overlayRect(x, y, width, height) {
  return { left: x - width / 2, right: x + width / 2, top: y - height, bottom: y };
}

export function thoughtPosition(x, y, width, height, obstacles, w = 22, h = 22) {
  for (const [dx, dy] of [[0, -8], [28, -8], [-28, -8], [0, -36], [28, -36], [-28, -36], [0, 26]]) {
    const px = w === 22 ? x + dx : Math.max(w / 2, Math.min(width - w / 2, x + dx)), py = y + dy;
    if (bubbleFits(px, py, w, h, width, height, obstacles)) return { x: px, y: py };
  }
  return null;
}

export const SHADOW_REFRESH_INTERVAL_MS = 50;

// Decide whether the (manually updated) shadow map must be refreshed this frame
// while characters move. Static scenes never refresh; when motion stops one
// final refresh lands the shadow at the resting position.
export function shadowRefreshDue({ moving, wasMoving, enabled, now, lastRefresh, everyFrame = false }) {
  if (!enabled) return false;
  if (!moving) return Boolean(wasMoving);
  if (everyFrame || lastRefresh == null) return true;
  return now - lastRefresh >= SHADOW_REFRESH_INTERVAL_MS;
}
