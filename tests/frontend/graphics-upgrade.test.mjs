import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { installPcssShadow, isPcssInstalled } from "../../custom_components/homelife/frontend/scene/pcss-shadow.js";
import { WIND_UNIFORMS, applyWindShader, resetWind, updateWind, windStrengthForQuality } from "../../custom_components/homelife/frontend/scene/wind-shader.js";
import { secondaryLag, walkBounceScale } from "../../custom_components/homelife/frontend/character-motion.js";
import { BalancedResolution } from "../../custom_components/homelife/frontend/render-policy.js";
import { buildVolumetricShaftGeometry } from "../../custom_components/homelife/frontend/scene/entry-lighting.js";
import { hasActiveEmissive, isOpaqueForDepth } from "../../custom_components/homelife/frontend/scene/post-process.js";

test("PCSS shadow patch installs idempotently and gates variable penumbra by shadowRadius", () => {
  assert.equal(installPcssShadow(), true);
  assert.equal(isPcssInstalled(), true);
  const patched = THREE.ShaderChunk.shadowmap_pars_fragment;
  assert.ok(patched.includes("homelife-pcss-v1"));
  assert.ok(patched.includes("if ( shadowRadius > 1.05 )"));
  assert.equal(installPcssShadow(), true);
  assert.equal(THREE.ShaderChunk.shadowmap_pars_fragment, patched);
});

test("wind shader advances time only when motion is enabled and quality is not low", () => {
  resetWind();
  assert.equal(windStrengthForQuality("low"), 0);
  assert.equal(windStrengthForQuality("balanced"), 0.7);
  assert.equal(windStrengthForQuality("high"), 1);

  updateWind(0.05, true, "low");
  assert.equal(WIND_UNIFORMS.uWindTime.value, 0);
  assert.equal(WIND_UNIFORMS.uWindStrength.value, 0);

  updateWind(0.05, false, "high");
  assert.equal(WIND_UNIFORMS.uWindTime.value, 0);
  assert.equal(WIND_UNIFORMS.uWindStrength.value, 0);

  updateWind(0.05, true, "high");
  assert.ok(Math.abs(WIND_UNIFORMS.uWindTime.value - 0.05) < 1e-6);
  assert.equal(WIND_UNIFORMS.uWindStrength.value, 1);

  // dt is clamped to 0.1s so resume pauses never jump foliage.
  updateWind(2.0, true, "balanced");
  assert.ok(Math.abs(WIND_UNIFORMS.uWindTime.value - 0.15) < 1e-6);
  assert.equal(WIND_UNIFORMS.uWindStrength.value, 0.7);

  const mat = new THREE.MeshStandardMaterial({ color: "#5d9644" });
  applyWindShader(mat, { amplitude: 0.015, baseY: 0, topY: 0.3 });
  assert.ok(mat.customProgramCacheKey().startsWith("homelife-wind|"));
  mat.dispose();
  resetWind();
});

test("walkBounceScale preserves volume and secondaryLag damps smoothly", () => {
  assert.deepEqual(walkBounceScale(0.5, 0, true), { sx: 1, sy: 1, sz: 1 });
  assert.deepEqual(walkBounceScale(0.5, 1, false), { sx: 1, sy: 1, sz: 1 });

  for (const phase of [0, 0.4, Math.PI / 2, Math.PI, 4.2]) {
    const s = walkBounceScale(phase, 1, true);
    assert.ok(Math.abs(s.sx * s.sy * s.sz - 1) < 1e-6, `phase ${phase}: ${s.sx * s.sy * s.sz}`);
    assert.ok(s.sy >= 0.968 && s.sy <= 1.035);
  }

  assert.equal(secondaryLag(0, 1, 0, 10), 0 === 1 ? 0 : 1);
  const mid = secondaryLag(0, 1, 0.1, 10);
  assert.ok(mid > 0.5 && mid < 1);
  const next = secondaryLag(mid, 1, 0.1, 10);
  assert.ok(next > mid && next < 1);
});

test("BalancedResolution drops postScale before pixel ratio in high mode", () => {
  const policy = new BalancedResolution(2, { minRatio: 1, postScale: 0.75, minPostScale: 0.5 });
  let now = 0;
  function frames(count, interval) {
    const changes = [];
    for (let i = 0; i < count; i++) {
      const ratio = policy.sample(now += interval);
      if (ratio != null) changes.push({ ratio, postScale: policy.postScale });
    }
    return changes;
  }
  // Two slow 1.5s windows lower postScale first while keeping ratio intact.
  assert.deepEqual(frames(62, 50), [{ ratio: 2, postScale: 0.5 }]);
  // Next two slow windows step pixel ratio down.
  assert.deepEqual(frames(62, 50), [{ ratio: 1.75, postScale: 0.5 }]);
  assert.equal(policy.restore(), 2);
  assert.equal(policy.postScale, 0.75);
});

test("volumetric shaft merges 3 slices into one indexed mesh", () => {
  const geo = buildVolumetricShaftGeometry();
  assert.equal(geo.attributes.position.count, 12);
  assert.equal(geo.index.count, 18);
  assert.ok(geo.boundingSphere.radius > 0.5);
  geo.dispose();
});

test("post-process filters separate opaque depth meshes and active emissives", () => {
  const opaque = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: "#fff" }));
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
  shadow.userData.floorShadow = true;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.2 }));
  assert.equal(isOpaqueForDepth(opaque), true);
  assert.equal(isOpaqueForDepth(shadow), false);
  assert.equal(isOpaqueForDepth(glass), false);

  const root = new THREE.Group();
  const houseRoot = new THREE.Group();
  const skyFxGroup = new THREE.Group();
  root.add(houseRoot, skyFxGroup);
  houseRoot.add(opaque);
  // Subtle cloud emissive inside skyFxGroup must never trigger selective bloom.
  const cloud = new THREE.Mesh(
    new THREE.SphereGeometry(0.2),
    new THREE.MeshStandardMaterial({ color: "#fff", emissive: "#d8e4f0", emissiveIntensity: 0.42 }),
  );
  skyFxGroup.add(cloud);
  assert.equal(hasActiveEmissive({ scene: root, houseRoot, skyFxGroup }), false);

  const glowing = new THREE.Mesh(
    new THREE.SphereGeometry(0.1),
    new THREE.MeshStandardMaterial({ color: "#fff", emissive: "#ffbe6f", emissiveIntensity: 1.2 }),
  );
  houseRoot.add(glowing);
  assert.equal(hasActiveEmissive({ scene: root, houseRoot, skyFxGroup }), true);

  glowing.visible = false;
  assert.equal(hasActiveEmissive({ scene: root, houseRoot, skyFxGroup }), false);

  opaque.geometry.dispose(); opaque.material.dispose();
  shadow.geometry.dispose(); shadow.material.dispose();
  glass.geometry.dispose(); glass.material.dispose();
  cloud.geometry.dispose(); cloud.material.dispose();
  glowing.geometry.dispose(); glowing.material.dispose();
});

test("DioramaPostProcess quantizes emissive cache and keeps it bounded", async () => {
  const { DioramaPostProcess } = await import("../../custom_components/homelife/frontend/scene/post-process.js");
  const pp = new DioramaPostProcess({ capabilities: { isWebGL2: false } });
  const mats = [];
  for (let i = 0; i < 100; i++) {
    const m = new THREE.MeshStandardMaterial({
      color: "#ffffff",
      emissive: new THREE.Color().setHSL(i / 100, 0.8, 0.6),
      emissiveIntensity: 0.9 + (i % 5) * 0.02,
    });
    mats.push(m);
    pp._getEmissiveMat(m);
  }
  assert.ok(pp._emissiveCache.size <= 64);
  pp.dispose();
  assert.equal(pp._emissiveCache.size, 0);
  for (const m of mats) m.dispose();
});
