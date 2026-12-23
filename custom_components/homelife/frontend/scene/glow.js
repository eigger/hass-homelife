import * as THREE from "../vendor/three.module.min.js";
import { rgbToHex } from "./shared.js";
import { isHazardBinding } from "./hazard-markers.js";

export function lightTint(light, fallback) {
  const kelvin = light?.color_temp_kelvin;
  if (Number.isFinite(kelvin) && kelvin > 0) {
    const t = THREE.MathUtils.clamp((kelvin - 2200) / 4300, 0, 1);
    fallback = "#" + new THREE.Color("#ffb366").lerp(new THREE.Color("#eaf4ff"), t).getHexString();
  }
  return rgbToHex(light?.rgb_color, fallback);
}

// Parent the halo beside its source so the source's box scale cannot stretch it.
export function buildGlows(scene) {
  const sources = [];
  function add(root, material, size, active, tint = () => material.emissive) {
    if (!root || !material) return;
    const mesh = root.getObjectByProperty("material", material);
    if (!mesh) return;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: scene.kit.texParticle, transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, opacity: 0.15,
    }));
    sprite.position.copy(mesh.position);
    sprite.scale.setScalar(size);
    sprite.raycast = () => {};
    sprite.visible = false;
    mesh.parent.add(sprite);
    sources.push({ sprite, active, tint });
    return sprite;
  }

  for (const [id, state] of scene.fixtureStates) {
    const halo = add(scene.fixtureGroups.get(id), state.diffuserMat, 0.72,
      () => state.lightRequest.active ? state.washMat.opacity * 2.5 : 0);
    // The upper rim masks the entire diffuser from a steep camera angle.
    if (halo) halo.position.y += 0.085;
  }
  add(scene.lampGroup, scene.lampLiveTarget?.shadeMat, 0.53, () => {
    const lamp = scene._lastRoom?.lamp;
    return lamp?.entity_id && lamp.state === "on" ? 0.18 : 0;
  });
  for (const [id, { group }] of scene.furnitureGroups) {
    const target = group.userData.liveTarget;
    for (const { layer, face, accent } of group.userData.screenLights ?? []) {
      add(layer, face, 0.64, () => layer.visible ? 0.13 : 0, () => accent);
    }
    if (!target) continue;
    if (target.kind === "robot_vacuum") {
      add(group, target.ctl.fx.mat, 0.19, () => target.ctl.fx.active ? 0.26 : 0);
      continue;
    }
    const mat = target.shadeMat ?? target.screenMat ?? target.ledMat ?? target.topRingMat;
    add(group, mat, target.shadeMat ? 0.6 : target.screenMat ? 1.05 : 0.18, () => {
      const binding = scene._lastRoom?.apartment?.bindings?.[`furniture:${id}`];
      if (!binding || isHazardBinding(binding) || !binding.state || ["off", "unknown", "unavailable"].includes(binding.state)) return 0;
      if (target.screenMat && !["on", "playing", "paused"].includes(binding.state)) return 0;
      if (target.shadeMat && binding.state !== "on") return 0;
      return Math.min(0.2, mat.emissiveIntensity * 0.14) * ((binding.brightness ?? 255) / 255);
    });
  }
  return sources;
}

export function updateGlows(scene) {
  for (const { sprite, active, tint } of scene.glows ?? []) {
    const strength = scene.quality === "low" ? 0 : active();
    sprite.visible = strength > 0;
    if (!sprite.visible) continue;
    sprite.material.opacity = strength;
    sprite.material.color.set(tint());
  }
}
