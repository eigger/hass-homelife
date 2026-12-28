import * as THREE from "../vendor/three.module.min.js";

// Shared uniforms across every swaying foliage material so one update animates the whole garden.
export const WIND_UNIFORMS = {
  uWindTime: { value: 0 },
  uWindStrength: { value: 1 },
};

const WIND_PATCHED = new WeakSet();

export function applyWindShader(material, { amplitude = 0.018, baseY = 0.04, topY = 0.45 } = {}) {
  if (!material?.isMeshStandardMaterial || WIND_PATCHED.has(material)) return material;
  WIND_PATCHED.add(material);
  const prevCompile = material.onBeforeCompile;
  const amp = Math.max(0, Number(amplitude) || 0).toFixed(4);
  const bY = Number(baseY).toFixed(4);
  const tY = Math.max(Number(baseY) + 0.01, Number(topY)).toFixed(4);
  const key = `homelife-wind|${amp}|${bY}|${tY}`;
  material.onBeforeCompile = (shader, renderer) => {
    prevCompile?.call(material, shader, renderer);
    shader.uniforms.uWindTime = WIND_UNIFORMS.uWindTime;
    shader.uniforms.uWindStrength = WIND_UNIFORMS.uWindStrength;
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "uniform float uWindTime;\nuniform float uWindStrength;\nvoid main() {")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         vec4 wpWind = modelMatrix * vec4(transformed, 1.0);
         float wFlex = smoothstep(${bY}, ${tY}, wpWind.y) * uWindStrength;
         transformed.x += sin(uWindTime * 2.2 + wpWind.x * 3.1 + wpWind.z * 2.4) * ${amp} * wFlex;
         transformed.z += cos(uWindTime * 1.85 + wpWind.z * 2.9 + wpWind.x * 1.7) * ${(Number(amp) * 0.68).toFixed(4)} * wFlex;`,
      );
  };
  material.customProgramCacheKey = () => key;
  material.needsUpdate = true;
  return material;
}

export function windStrengthForQuality(quality) {
  if (quality === "low") return 0;
  return quality === "high" ? 1 : 0.7;
}

export function updateWind(dt, animateMotion, quality) {
  const strength = windStrengthForQuality(quality);
  WIND_UNIFORMS.uWindStrength.value = animateMotion ? strength : 0;
  if (animateMotion && strength > 0 && dt > 0) {
    WIND_UNIFORMS.uWindTime.value += Math.min(dt, 0.1);
  }
}

export function resetWind() {
  WIND_UNIFORMS.uWindTime.value = 0;
  WIND_UNIFORMS.uWindStrength.value = 0;
}
