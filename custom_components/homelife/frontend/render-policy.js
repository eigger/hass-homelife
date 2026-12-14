export function frameDue(time, lastRendered, fps) {
  return lastRendered == null || time - lastRendered >= 1000 / fps - 1;
}

export function bubbleFits(x, y, width, height, stageWidth, stageHeight, obstacles) {
  const rect = { left: x - width / 2, right: x + width / 2, top: y - height, bottom: y };
  if (rect.left < 0 || rect.right > stageWidth || rect.top < 0 || rect.bottom > stageHeight) return false;
  return !obstacles.some((other) => rect.left < other.right && rect.right > other.left
    && rect.top < other.bottom && rect.bottom > other.top);
}
