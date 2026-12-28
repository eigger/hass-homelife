// Rounded animation timestamps can land just before a frame boundary.
// Use the same tolerance when accepting a frame and advancing its deadline.
const FRAME_TOLERANCE_MS = 0.5;

export function frameDue(time, lastRendered, fps) {
  return lastRendered == null || time - lastRendered >= 1000 / fps - FRAME_TOLERANCE_MS;
}

// Keep the fractional remainder so refresh rates that are not multiples of
// the requested rate do not systematically render too slowly.
export function advanceFrameTime(time, lastRendered, fps) {
  if (lastRendered == null || time < lastRendered) return time;
  const interval = 1000 / fps;
  return lastRendered + Math.floor((time - lastRendered + FRAME_TOLERANCE_MS) / interval) * interval;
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

// Decide whether the (manually updated) shadow map must be refreshed this frame. While characters
// move it is refreshed on every rendered frame: a frame drawn with the shadow map of an earlier
// frame shades a walking character as if it stood a step back, so throttling the refresh makes its
// own shading flicker and the walk look choppy. Static scenes never refresh; when motion stops one
// final refresh lands the shadow at the resting position.
export function shadowRefreshDue({ moving, wasMoving, enabled }) {
  if (!enabled) return false;
  return Boolean(moving || wasMoving);
}

// Measure delivered frames only during continuous motion. One slow shader
// compile or a pause between interactions must not lower the resolution.
export class BalancedResolution {
  constructor(maxRatio, { minRatio = 1, postScale = 1, minPostScale = postScale } = {}) {
    this.max = maxRatio;
    this.minRatio = minRatio;
    this.ratio = maxRatio;
    this.maxPostScale = postScale;
    this.minPostScale = minPostScale;
    this.postScale = postScale;
    this.reset();
  }

  reset() {
    this.prev = null;
    this.frames = this.elapsed = this.slow = this.fast = 0;
  }

  restore() {
    if (this.prev != null) this.reset();
    const changed = this.ratio !== this.max || this.postScale !== this.maxPostScale;
    this.postScale = this.maxPostScale;
    if (this.ratio === this.max) return changed ? this.max : undefined;
    this.ratio = this.max;
    return this.max;
  }

  sample(now) {
    const delta = now - this.prev;
    if (this.prev == null || delta <= 0 || delta > 250) {
      this.reset();
      this.prev = now;
      return;
    }
    this.prev = now;
    this.elapsed += delta;
    this.frames++;
    if (this.elapsed < 1500) return;
    const fps = this.frames * 1000 / this.elapsed;
    this.frames = this.elapsed = 0;
    this.slow = fps < 26 ? this.slow + 1 : 0;
    this.fast = fps >= 29 ? this.fast + 1 : 0;
    if (this.slow >= 2) {
      if (this.postScale > this.minPostScale) {
        this.postScale = Math.max(this.minPostScale, this.postScale - 0.25);
        this.reset();
        return this.ratio;
      }
      const next = Math.max(this.minRatio, this.ratio - 0.25);
      if (next === this.ratio) return;
      this.ratio = next;
      this.reset();
      return next;
    }
    if (this.fast >= 8) {
      if (this.ratio < this.max) {
        this.ratio = Math.min(this.max, this.ratio + 0.25);
        this.reset();
        return this.ratio;
      }
      if (this.postScale < this.maxPostScale) {
        this.postScale = Math.min(this.maxPostScale, this.postScale + 0.25);
        this.reset();
        return this.ratio;
      }
    }
  }
}
