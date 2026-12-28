import * as THREE from "../vendor/three.module.min.js";

function emissiveLuminance(mat) {
  if (!mat?.isMeshStandardMaterial) return 0;
  const ei = mat.emissiveIntensity || 0;
  const e = mat.emissive;
  if (!e || ei <= 0) return 0;
  return (e.r * 0.2126 + e.g * 0.7152 + e.b * 0.0722) * ei;
}

export function isOpaqueForDepth(obj) {
  if (!obj) return false;
  if (!obj.isMesh && !obj.isPoints && !obj.isLine && !obj.isSprite) return false;
  if (obj.userData?.floorShadow) return false;
  const m = obj.material;
  if (!m) return false;
  if (Array.isArray(m)) return m.some((one) => one && one.visible !== false && one.depthWrite !== false && !one.transparent);
  return m.visible !== false && m.depthWrite !== false && !m.transparent;
}

const BLOOM_THRESHOLD = 0.45;

export function hasActiveEmissive(sceneObj) {
  if (!sceneObj?.scene) return false;
  if (sceneObj.fireflyGroup?.visible && sceneObj.fireflies?.some((f) => f.mesh?.visible)) return true;
  const roots = [sceneObj.houseRoot, sceneObj.residentRoot].filter(Boolean);
  if (!roots.length) roots.push(sceneObj.scene);
  let found = false;
  for (const root of roots) {
    root.traverseVisible((obj) => {
      if (found || !obj.isMesh || !obj.material || Array.isArray(obj.material)) return;
      if (emissiveLuminance(obj.material) >= BLOOM_THRESHOLD) found = true;
    });
    if (found) break;
  }
  return found;
}

function makeBlackTexture() {
  const data = new Uint8Array([0, 0, 0, 255]);
  const tex = new THREE.DataTexture(data, 1, 1);
  tex.needsUpdate = true;
  return tex;
}

// Unified WebGL2 multi-pass compositor for panel "high" quality:
// MSAA HDR color pass -> opaque depth pass -> GTAO + bilateral blur ->
// emissive-mask-only Selective Bloom (skipped when no emissive source is active) ->
// ACES Filmic + warm diorama Color Grading with depth writeback for outline.js.
export class DioramaPostProcess {
  constructor(renderer) {
    this.renderer = renderer;
    this.width = 0;
    this.height = 0;
    this.aoScale = 0.75;
    this.bloomActive = false;
    this.disposed = false;
    this._warned = false;
    this._emissiveCache = new Map();
    this._blackBg = new THREE.Color(0x000000);
    this._aoTintDay = new THREE.Color("#635248");
    this._aoTintNight = new THREE.Color("#2a2636");

    this._blackTex = makeBlackTexture();
    this._fsGeo = new THREE.PlaneGeometry(2, 2);
    this._fsScene = new THREE.Scene();
    this._fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this._blackMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this._fsQuad = new THREE.Mesh(this._fsGeo, this._blackMat);
    this._fsScene.add(this._fsQuad);

    this._depthMat = new THREE.MeshDepthMaterial({ colorWrite: false });

    this._gtaoMat = new THREE.ShaderMaterial({
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDepth: { value: null },
        uInvProj: { value: new THREE.Matrix4() },
        uProj: { value: new THREE.Matrix4() },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uRadius: { value: 0.36 },
        uBias: { value: 0.022 },
        uIntensity: { value: 1.25 },
      },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `
        uniform sampler2D tDepth;
        uniform mat4 uInvProj;
        uniform mat4 uProj;
        uniform vec2 uResolution;
        uniform float uRadius;
        uniform float uBias;
        uniform float uIntensity;
        varying vec2 vUv;

        vec3 getViewPos(vec2 uv) {
          float d = texture2D(tDepth, uv).r;
          vec4 ndc = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
          vec4 vp = uInvProj * ndc;
          return vp.xyz / vp.w;
        }

        vec3 getViewNormal(vec2 uv, vec3 pC) {
          vec2 tex = 1.0 / uResolution;
          vec3 pL = getViewPos(uv - vec2(tex.x, 0.0));
          vec3 pR = getViewPos(uv + vec2(tex.x, 0.0));
          vec3 pD = getViewPos(uv - vec2(0.0, tex.y));
          vec3 pU = getViewPos(uv + vec2(0.0, tex.y));
          vec3 dX = abs(pR.z - pC.z) < abs(pC.z - pL.z) ? (pR - pC) : (pC - pL);
          vec3 dY = abs(pU.z - pC.z) < abs(pC.z - pD.z) ? (pU - pC) : (pC - pD);
          return normalize(cross(dX, dY));
        }

        void main() {
          float depth = texture2D(tDepth, vUv).r;
          if (depth >= 0.9999) {
            gl_FragColor = vec4(1.0, depth, 0.0, 1.0);
            return;
          }
          vec3 p = getViewPos(vUv);
          vec3 n = getViewNormal(vUv, p);
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float rotA = ign * 6.2831853;
          float occ = 0.0;
          const int DIRS = 8;
          const int STEPS = 3;
          float projScale = abs(uProj[1][1]) * 0.5;
          vec2 screenR = vec2(uRadius * projScale / max(-p.z, 0.25));
          screenR.x *= uResolution.y / uResolution.x;
          screenR = clamp(screenR, vec2(2.0 / uResolution), vec2(0.095));
          for (int i = 0; i < DIRS; i++) {
            float ang = rotA + (float(i) / float(DIRS)) * 6.2831853;
            vec2 dir = vec2(cos(ang), sin(ang));
            float maxHorizon = 0.0;
            for (int s = 1; s <= STEPS; s++) {
              float t = (float(s) - 0.35 + fract(ign * 7.3 + float(i) * 0.37) * 0.5) / float(STEPS);
              vec2 sUv = vUv + dir * screenR * t;
              if (sUv.x < 0.0 || sUv.x > 1.0 || sUv.y < 0.0 || sUv.y > 1.0) continue;
              vec3 sP = getViewPos(sUv);
              vec3 diff = sP - p;
              float dist = length(diff);
              if (dist < 1e-4 || dist > uRadius * 1.4) continue;
              float nDotV = dot(n, diff / dist);
              float horizon = clamp((nDotV - uBias) * 1.35, 0.0, 1.0);
              float falloff = smoothstep(uRadius * 1.4, uRadius * 0.25, dist);
              maxHorizon = max(maxHorizon, horizon * falloff);
            }
            occ += maxHorizon;
          }
          float ao = clamp(1.0 - (occ / float(DIRS)) * uIntensity, 0.14, 1.0);
          gl_FragColor = vec4(ao, depth, 0.0, 1.0);
        }
      `,
    });

    this._aoBlurMat = new THREE.ShaderMaterial({
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tAO: { value: null },
        uDir: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `
        uniform sampler2D tAO;
        uniform vec2 uDir;
        varying vec2 vUv;
        void main() {
          vec2 center = texture2D(tAO, vUv).rg;
          float sum = center.r * 0.22;
          float wSum = 0.22;
          for (int k = -4; k <= 4; k++) {
            if (k == 0) continue;
            vec2 s = texture2D(tAO, vUv + uDir * float(k) * 1.25).rg;
            float spatial = exp(-float(k * k) * 0.12);
            float dDiff = abs(s.g - center.g);
            float range = exp(-dDiff * dDiff * 180000.0);
            float w = spatial * range;
            sum += s.r * w;
            wSum += w;
          }
          gl_FragColor = vec4(sum / wSum, center.g, 0.0, 1.0);
        }
      `,
    });

    this._blurMat = new THREE.ShaderMaterial({
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tInput: { value: null },
        uDir: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `
        uniform sampler2D tInput;
        uniform vec2 uDir;
        varying vec2 vUv;
        void main() {
          vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
          sum += texture2D(tInput, vUv + uDir * 1.384615).rgb * 0.316216;
          sum += texture2D(tInput, vUv - uDir * 1.384615).rgb * 0.316216;
          sum += texture2D(tInput, vUv + uDir * 3.230769).rgb * 0.070270;
          sum += texture2D(tInput, vUv - uDir * 3.230769).rgb * 0.070270;
          gl_FragColor = vec4(sum, 1.0);
        }
      `,
    });

    this._compositeMat = new THREE.ShaderMaterial({
      toneMapped: false,
      depthTest: true,
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        tAO: { value: null },
        tBloom1: { value: this._blackTex },
        tBloom2: { value: this._blackTex },
        uExposure: { value: 1.05 },
        uBloomStrength: { value: 0.0 },
        uAoStrength: { value: 0.78 },
        uAoTint: { value: this._aoTintDay.clone() },
        uVibrance: { value: 0.12 },
        uWarmth: { value: 0.02 },
        uVignette: { value: 0.11 },
      },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `
        uniform sampler2D tColor;
        uniform sampler2D tDepth;
        uniform sampler2D tAO;
        uniform sampler2D tBloom1;
        uniform sampler2D tBloom2;
        uniform float uExposure;
        uniform float uBloomStrength;
        uniform float uAoStrength;
        uniform vec3 uAoTint;
        uniform float uVibrance;
        uniform float uWarmth;
        uniform float uVignette;
        varying vec2 vUv;

        vec3 acesFilm(vec3 x) {
          x *= 0.6;
          return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
        }

        vec3 linearToSrgb(vec3 c) {
          vec3 lo = c * 12.92;
          vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
          return mix(lo, hi, step(vec3(0.0031308), c));
        }

        void main() {
          vec3 col = texture2D(tColor, vUv).rgb;
          float ao = texture2D(tAO, vUv).r;
          col *= mix(uAoTint, vec3(1.0), mix(1.0, ao, uAoStrength));

          if (uBloomStrength > 0.001) {
            vec3 bloom = texture2D(tBloom1, vUv).rgb * 0.55 + texture2D(tBloom2, vUv).rgb * 0.65;
            col += bloom * uBloomStrength;
          }

          col = acesFilm(col * uExposure);
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col *= mix(vec3(0.96, 0.97, 1.04), vec3(1.0 + uWarmth * 1.4, 1.0 + uWarmth * 0.45, 1.0 - uWarmth), smoothstep(0.12, 0.85, luma));
          col = pow(max(col, vec3(0.0)), vec3(0.975));
          col = mix(col, col * col * (3.0 - 2.0 * col), 0.18);

          float maxC = max(col.r, max(col.g, col.b));
          float minC = min(col.r, min(col.g, col.b));
          float vBoost = uVibrance * (1.0 - (maxC - minC));
          col = mix(vec3(luma), col, 1.0 + vBoost);

          vec2 d = (vUv - 0.5) * vec2(1.0, 1.08);
          col *= clamp(1.0 - dot(d, d) * uVignette, 0.78, 1.0);

          gl_FragDepth = texture2D(tDepth, vUv).r;
          gl_FragColor = vec4(linearToSrgb(clamp(col, 0.0, 1.0)), 1.0);
        }
      `,
    });

    this._tiltShiftMat = new THREE.ShaderMaterial({
      toneMapped: false,
      depthTest: true,
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uFocusY: { value: 0.52 },
        uBand: { value: 0.17 },
        uMaxBlur: { value: 5.5 },
      },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `
        uniform sampler2D tColor;
        uniform sampler2D tDepth;
        uniform vec2 uTexel;
        uniform float uFocusY;
        uniform float uBand;
        uniform float uMaxBlur;
        varying vec2 vUv;

        void main() {
          gl_FragDepth = texture2D(tDepth, vUv).r;
          float dy = abs(vUv.y - uFocusY);
          float coc = smoothstep(uBand, 0.52, dy);
          float radius = coc * uMaxBlur;
          if (radius < 0.35) {
            gl_FragColor = vec4(texture2D(tColor, vUv).rgb, 1.0);
            return;
          }
          vec3 acc = vec3(0.0);
          float wSum = 0.0;
          const int SAMPLES = 16;
          for (int i = 0; i < SAMPLES; i++) {
            float fi = float(i);
            float r = sqrt((fi + 0.5) / float(SAMPLES));
            float theta = fi * 2.3999632;
            vec2 off = vec2(cos(theta), sin(theta)) * r * radius * uTexel;
            vec3 s = texture2D(tColor, clamp(vUv + off, vec2(0.0), vec2(1.0))).rgb;
            float w = 1.0 + dot(s, vec3(0.299, 0.587, 0.114)) * 0.25;
            acc += s * w;
            wSum += w;
          }
          gl_FragColor = vec4(acc / wSum, 1.0);
        }
      `,
    });

    this.colorRT = null;
    this.depthRT = null;
    this.aoRT = null;
    this.aoTmpRT = null;
    this.bloomSrcRT = null;
    this.bloomA = null;
    this.bloomB = null;
    this.bloomWideA = null;
    this.bloomWideB = null;
    this.gradedRT = null;
  }

  _canUseHalfFloat() {
    const gl = this.renderer.getContext();
    if (!gl) return false;
    return Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
  }

  _ensureTargets(width, height, aoScale, needBloom, needTiltShift) {
    const targetScale = Math.max(0.5, Math.min(1, aoScale || 0.75));
    const resized = width !== this.width || height !== this.height;
    const aoChanged = Math.abs(targetScale - this.aoScale) > 0.01;
    if (resized) {
      this._disposeTargets();
      this.width = width;
      this.height = height;
      const type = this._canUseHalfFloat() ? THREE.HalfFloatType : THREE.UnsignedByteType;
      const samples = Math.min(4, this.renderer.capabilities.maxSamples || 0);
      this.colorRT = new THREE.WebGLRenderTarget(width, height, {
        type,
        samples,
        depthBuffer: true,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      this.depthRT = new THREE.WebGLRenderTarget(width, height, {
        depthTexture: new THREE.DepthTexture(width, height),
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      });
    }
    if (resized || aoChanged || !this.aoRT) {
      this.aoRT?.dispose();
      this.aoTmpRT?.dispose();
      this.aoScale = targetScale;
      const aoW = Math.max(1, Math.round(width * this.aoScale));
      const aoH = Math.max(1, Math.round(height * this.aoScale));
      const type = this._canUseHalfFloat() ? THREE.HalfFloatType : THREE.UnsignedByteType;
      this.aoRT = new THREE.WebGLRenderTarget(aoW, aoH, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      this.aoTmpRT = new THREE.WebGLRenderTarget(aoW, aoH, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      this._gtaoMat.uniforms.uResolution.value.set(aoW, aoH);
    }
    if (needBloom && !this.bloomSrcRT) {
      const bW = Math.max(1, Math.round(width * 0.5));
      const bH = Math.max(1, Math.round(height * 0.5));
      const bW2 = Math.max(1, Math.round(width * 0.25));
      const bH2 = Math.max(1, Math.round(height * 0.25));
      const type = this._canUseHalfFloat() ? THREE.HalfFloatType : THREE.UnsignedByteType;
      const opts = { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
      this.bloomSrcRT = new THREE.WebGLRenderTarget(bW, bH, opts);
      this.bloomA = new THREE.WebGLRenderTarget(bW, bH, opts);
      this.bloomB = new THREE.WebGLRenderTarget(bW, bH, opts);
      this.bloomWideA = new THREE.WebGLRenderTarget(bW2, bH2, opts);
      this.bloomWideB = new THREE.WebGLRenderTarget(bW2, bH2, opts);
    } else if (!needBloom && this.bloomSrcRT) {
      this._disposeBloomTargets();
    }
    if (needTiltShift && !this.gradedRT) {
      this.gradedRT = new THREE.WebGLRenderTarget(width, height, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    } else if (!needTiltShift && this.gradedRT) {
      this.gradedRT.dispose();
      this.gradedRT = null;
    }
  }

  _disposeBloomTargets() {
    this.bloomSrcRT?.dispose(); this.bloomSrcRT = null;
    this.bloomA?.dispose(); this.bloomA = null;
    this.bloomB?.dispose(); this.bloomB = null;
    this.bloomWideA?.dispose(); this.bloomWideA = null;
    this.bloomWideB?.dispose(); this.bloomWideB = null;
  }

  _disposeTargets() {
    this.colorRT?.dispose(); this.colorRT = null;
    if (this.depthRT) {
      this.depthRT.depthTexture?.dispose();
      this.depthRT.dispose();
      this.depthRT = null;
    }
    this.aoRT?.dispose(); this.aoRT = null;
    this.aoTmpRT?.dispose(); this.aoTmpRT = null;
    this._disposeBloomTargets();
    this.gradedRT?.dispose(); this.gradedRT = null;
    this.width = 0;
    this.height = 0;
  }

  _getEmissiveMat(mat) {
    const lum = emissiveLuminance(mat);
    if (lum < BLOOM_THRESHOLD) return null;
    const e = mat.emissive;
    // Quantize intensity in 0.1 steps and cap the cache so pulsing LEDs never leak materials.
    const eiQ = Math.round((mat.emissiveIntensity || 0) * 10) / 10;
    const key = `${e.getHexString()}|${eiQ.toFixed(1)}`;
    let cached = this._emissiveCache.get(key);
    if (!cached) {
      if (this._emissiveCache.size >= 64) {
        const oldestKey = this._emissiveCache.keys().next().value;
        this._emissiveCache.get(oldestKey)?.dispose();
        this._emissiveCache.delete(oldestKey);
      }
      const boost = Math.min(2.4, Math.max(0.55, eiQ * 1.1));
      cached = new THREE.MeshBasicMaterial({ color: e.clone().multiplyScalar(boost) });
      this._emissiveCache.set(key, cached);
    }
    return cached;
  }

  render(sceneObj, { tiltShift = false, aoScale = 0.75 } = {}) {
    if (this.disposed || !this.renderer?.capabilities?.isWebGL2) return false;
    const gl = this.renderer;
    const w = gl.domElement?.width || 0;
    const h = gl.domElement?.height || 0;
    if (w < 2 || h < 2) return false;

    const scene = sceneObj.scene;
    const camera = sceneObj.camera;
    const isNight = Boolean(sceneObj._isNightEnv);
    const needBloom = hasActiveEmissive(sceneObj);
    this.bloomActive = needBloom;

    const prevAutoClear = gl.autoClear;
    const prevOverride = scene.overrideMaterial;
    const prevBg = scene.background;
    const prevTone = gl.toneMapping;
    const hidden = [];
    const swapped = [];

    try {
      this._ensureTargets(w, h, aoScale, needBloom, Boolean(tiltShift));
      gl.toneMapping = THREE.NoToneMapping;

      // Pass 1: Main HDR MSAA render
      gl.setRenderTarget(this.colorRT);
      gl.clear();
      gl.render(scene, camera);

      // Pass 2: Opaque depth pass (excludes transparent, sky/weather FX, floor shadows)
      const hideNode = (node) => {
        if (node?.visible) { node.visible = false; hidden.push(node); }
      };
      hideNode(sceneObj.skyFxGroup);
      hideNode(sceneObj.weatherFxGroup);
      hideNode(sceneObj.studioGround);
      sceneObj.houseRoot?.traverse((o) => {
        if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && !isOpaqueForDepth(o)) hideNode(o);
      });
      sceneObj.residentRoot?.traverse((o) => {
        if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && !isOpaqueForDepth(o)) hideNode(o);
      });

      scene.background = null;
      scene.overrideMaterial = this._depthMat;
      gl.setRenderTarget(this.depthRT);
      gl.clear();
      gl.render(scene, camera);
      scene.overrideMaterial = prevOverride;
      for (const node of hidden) node.visible = true;
      hidden.length = 0;

      // Pass 3: Emissive-mask-only Selective Bloom (skipped entirely when nothing glows)
      if (needBloom) {
        hideNode(sceneObj.skyFxGroup);
        // Hide weatherFX children except visible fireflies so clouds/rain/snow never bloom.
        if (sceneObj.weatherFxGroup?.visible) {
          for (const child of sceneObj.weatherFxGroup.children) {
            if (child !== sceneObj.fireflyGroup) hideNode(child);
          }
        }
        const roots = [sceneObj.houseRoot, sceneObj.residentRoot].filter(Boolean);
        for (const root of roots) {
          root.traverseVisible((obj) => {
            if (obj.isSprite || obj.isPoints || obj.isLine || obj.userData?.floorShadow) {
              hideNode(obj);
              return;
            }
            if (!obj.isMesh || !obj.material) return;
            const m = obj.material;
            if (Array.isArray(m)) {
              if (!isOpaqueForDepth(obj)) {
                hideNode(obj);
                return;
              }
              swapped.push([obj, m]);
              obj.material = this._blackMat;
              return;
            }
            const targetMat = this._getEmissiveMat(m);
            if (!targetMat && !isOpaqueForDepth(obj)) {
              hideNode(obj);
              return;
            }
            swapped.push([obj, m]);
            obj.material = targetMat ?? this._blackMat;
          });
        }
        hideNode(sceneObj.studioGround);
        scene.background = this._blackBg;
        gl.setRenderTarget(this.bloomSrcRT);
        gl.clear();
        gl.render(scene, camera);
        for (const [obj, origMat] of swapped) obj.material = origMat;
        swapped.length = 0;
        for (const obj of hidden) obj.visible = true;
        hidden.length = 0;
        scene.background = prevBg;
      }

      // Pass 4: GTAO + separable bilateral blur
      const isClose = (sceneObj.radius ?? 7) < 4.2;
      this._gtaoMat.uniforms.tDepth.value = this.depthRT.depthTexture;
      this._gtaoMat.uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      this._gtaoMat.uniforms.uProj.value.copy(camera.projectionMatrix);
      this._gtaoMat.uniforms.uRadius.value = isClose ? 0.24 : 0.36;
      this._gtaoMat.uniforms.uBias.value = isClose ? 0.014 : 0.022;
      this._gtaoMat.uniforms.uIntensity.value = isNight ? 1.35 : 1.25;

      this._fsQuad.material = this._gtaoMat;
      gl.setRenderTarget(this.aoRT);
      gl.render(this._fsScene, this._fsCam);

      const aoW = this.aoRT.width;
      const aoH = this.aoRT.height;
      this._fsQuad.material = this._aoBlurMat;
      this._aoBlurMat.uniforms.tAO.value = this.aoRT.texture;
      this._aoBlurMat.uniforms.uDir.value.set(1 / aoW, 0);
      gl.setRenderTarget(this.aoTmpRT);
      gl.render(this._fsScene, this._fsCam);
      this._aoBlurMat.uniforms.tAO.value = this.aoTmpRT.texture;
      this._aoBlurMat.uniforms.uDir.value.set(0, 1 / aoH);
      gl.setRenderTarget(this.aoRT);
      gl.render(this._fsScene, this._fsCam);

      // Pass 5: Multi-scale separable Gaussian blur (only when bloom is active)
      if (needBloom) {
        const bW = this.bloomA.width;
        const bH = this.bloomA.height;
        const bW2 = this.bloomWideA.width;
        const bH2 = this.bloomWideA.height;
        this._fsQuad.material = this._blurMat;
        this._blurMat.uniforms.tInput.value = this.bloomSrcRT.texture;
        this._blurMat.uniforms.uDir.value.set(1.2 / bW, 0);
        gl.setRenderTarget(this.bloomA);
        gl.render(this._fsScene, this._fsCam);
        this._blurMat.uniforms.tInput.value = this.bloomA.texture;
        this._blurMat.uniforms.uDir.value.set(0, 1.2 / bH);
        gl.setRenderTarget(this.bloomB);
        gl.render(this._fsScene, this._fsCam);
        this._blurMat.uniforms.tInput.value = this.bloomB.texture;
        this._blurMat.uniforms.uDir.value.set(2.0 / bW, 0);
        gl.setRenderTarget(this.bloomA);
        gl.render(this._fsScene, this._fsCam);
        this._blurMat.uniforms.tInput.value = this.bloomA.texture;
        this._blurMat.uniforms.uDir.value.set(0, 2.0 / bH);
        gl.setRenderTarget(this.bloomB);
        gl.render(this._fsScene, this._fsCam);

        this._blurMat.uniforms.tInput.value = this.bloomB.texture;
        this._blurMat.uniforms.uDir.value.set(1.5 / bW2, 0);
        gl.setRenderTarget(this.bloomWideA);
        gl.render(this._fsScene, this._fsCam);
        this._blurMat.uniforms.tInput.value = this.bloomWideA.texture;
        this._blurMat.uniforms.uDir.value.set(0, 1.5 / bH2);
        gl.setRenderTarget(this.bloomWideB);
        gl.render(this._fsScene, this._fsCam);
        this._blurMat.uniforms.tInput.value = this.bloomWideB.texture;
        this._blurMat.uniforms.uDir.value.set(2.5 / bW2, 0);
        gl.setRenderTarget(this.bloomWideA);
        gl.render(this._fsScene, this._fsCam);
        this._blurMat.uniforms.tInput.value = this.bloomWideA.texture;
        this._blurMat.uniforms.uDir.value.set(0, 2.5 / bH2);
        gl.setRenderTarget(this.bloomWideB);
        gl.render(this._fsScene, this._fsCam);

        this._compositeMat.uniforms.tBloom1.value = this.bloomB.texture;
        this._compositeMat.uniforms.tBloom2.value = this.bloomWideB.texture;
        this._compositeMat.uniforms.uBloomStrength.value = isNight ? 1.0 : 0.16;
      } else {
        this._compositeMat.uniforms.tBloom1.value = this._blackTex;
        this._compositeMat.uniforms.tBloom2.value = this._blackTex;
        this._compositeMat.uniforms.uBloomStrength.value = 0.0;
      }

      // Pass 6: Composite (ACES + Warm Grading + Depth Writeback for outline.js)
      const cu = this._compositeMat.uniforms;
      cu.tColor.value = this.colorRT.texture;
      cu.tDepth.value = this.depthRT.depthTexture;
      cu.tAO.value = this.aoRT.texture;
      cu.uExposure.value = isNight ? 1.05 : 1.06;
      cu.uAoStrength.value = isNight ? 0.85 : 0.78;
      cu.uAoTint.value.copy(isNight ? this._aoTintNight : this._aoTintDay);
      cu.uVibrance.value = isNight ? 0.16 : 0.12;
      cu.uWarmth.value = isNight ? 0.032 : 0.02;
      cu.uVignette.value = isNight ? 0.22 : 0.11;

      this._fsQuad.material = this._compositeMat;
      if (tiltShift && this.gradedRT) {
        gl.setRenderTarget(this.gradedRT);
        gl.render(this._fsScene, this._fsCam);
        this._tiltShiftMat.uniforms.tColor.value = this.gradedRT.texture;
        this._tiltShiftMat.uniforms.tDepth.value = this.depthRT.depthTexture;
        this._tiltShiftMat.uniforms.uTexel.value.set(1 / w, 1 / h);
        this._fsQuad.material = this._tiltShiftMat;
        gl.setRenderTarget(null);
        gl.render(this._fsScene, this._fsCam);
      } else {
        gl.setRenderTarget(null);
        gl.render(this._fsScene, this._fsCam);
      }
      return true;
    } catch (err) {
      if (!this._warned) {
        this._warned = true;
        console.warn("HomeLife post-process disabled after error:", err);
      }
      return false;
    } finally {
      for (const [obj, origMat] of swapped) obj.material = origMat;
      for (const node of hidden) node.visible = true;
      scene.overrideMaterial = prevOverride;
      scene.background = prevBg;
      if (gl.getRenderTarget()) gl.setRenderTarget(null);
      gl.toneMapping = prevTone;
      gl.autoClear = prevAutoClear;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._disposeTargets();
    this._blackTex.dispose();
    this._fsGeo.dispose();
    this._depthMat.dispose();
    this._blackMat.dispose();
    this._gtaoMat.dispose();
    this._aoBlurMat.dispose();
    this._blurMat.dispose();
    this._compositeMat.dispose();
    this._tiltShiftMat.dispose();
    for (const mat of this._emissiveCache.values()) mat.dispose();
    this._emissiveCache.clear();
  }
}
