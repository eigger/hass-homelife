export function lightingEntityType(entityId, copy) {
  return copy[entityId.startsWith("switch.") ? "switchEntity" : "lightEntity"];
}

// The close camera crops the room around its center; overhead uses plan coordinates.
export function lightPosition(light, close = false) {
  return close
    ? [50 + (light.x - 50) * 1.3, 50 + (light.y - 50) * 1.2]
    : [light.x, light.y];
}

export function lightPool(light, close = false, preview = false) {
  const pool = document.createElement("span");
  pool.className = preview ? "light-pool draft-pool" : "light-pool";
  pool.setAttribute("aria-hidden", "true");
  const [x, y] = lightPosition(light, close);
  const rgb = Array.isArray(light.rgb_color) && light.rgb_color.length === 3 &&
    light.rgb_color.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)
    ? light.rgb_color : [255, 209, 133];
  const brightness = Number.isInteger(light.brightness) && light.brightness >= 0 && light.brightness <= 255
    ? light.brightness / 255 : 1;
  const visibleBrightness = preview ? Math.max(brightness, 0.35) : brightness;
  pool.style.background = `radial-gradient(ellipse at var(--light-x, ${x}%) var(--light-y, ${y}%), rgba(${rgb.join(",")},${0.72 * visibleBrightness}) 0%, rgba(${rgb.join(",")},${0.32 * visibleBrightness}) 25%, transparent 62%)`;
  return pool;
}
