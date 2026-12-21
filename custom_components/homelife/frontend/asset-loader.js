import * as THREE from "./vendor/three.module.min.js";
import { parseGLB } from "./vendor/glb-loader.js";

const sharedTextureCache = new Map();
const sharedModelCache = new Map();
let defaultTextureLoader = null;
let defaultModelLoader = null;

function getDefaultTextureLoader() {
  if (!defaultTextureLoader) {
    defaultTextureLoader = new THREE.TextureLoader();
  }
  return defaultTextureLoader;
}

function getDefaultModelLoader() {
  if (!defaultModelLoader) {
    defaultModelLoader = {
      async loadBuffer(url) {
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(`Failed to load model (${response.status}): ${url}`);
        }
        return response.arrayBuffer();
      },
    };
  }
  return defaultModelLoader;
}

/**
 * Resolve a local asset path relative to the frontend module URL so assets work
 * identically under both `/homelife_frontend/{version}/` and `/homelife_frontend/latest/`.
 */
export function resolveAssetUrl(path, baseUrl = import.meta.url) {
  const cleaned = String(path ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/|\/)+/, "");
  const relative = cleaned.startsWith("assets/") ? cleaned : `assets/${cleaned}`;
  return new URL(relative, baseUrl).href;
}

/**
 * Clear the module-level shared texture and model caches (intended for tests).
 */
export function clearAssetCache() {
  sharedTextureCache.clear();
  sharedModelCache.clear();
  defaultTextureLoader = null;
  defaultModelLoader = null;
}

const MATERIAL_TEXTURE_SLOTS = [
  "map",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "emissiveMap",
  "aoMap",
  "bumpMap",
  "alphaMap",
  "envMap",
];

function collectSceneResources(scene) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  scene?.traverse?.((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of list) {
        if (!mat) continue;
        materials.add(mat);
        for (const slot of MATERIAL_TEXTURE_SLOTS) {
          if (mat[slot]) textures.add(mat[slot]);
        }
      }
    }
  });
  return { geometries, materials, textures };
}

function disposeModelRecord(record) {
  if (!record) return;
  for (const geo of record.geometries ?? []) geo?.dispose?.();
  for (const mat of record.materials ?? []) mat?.dispose?.();
  for (const tex of record.textures ?? []) tex?.dispose?.();
  record.geometries?.clear?.();
  record.materials?.clear?.();
  record.textures?.clear?.();
}

function createModelRecord(url, scene) {
  const { geometries, materials, textures } = collectSceneResources(scene);
  return {
    url,
    scene,
    geometries,
    materials,
    textures,
    clone() {
      return scene.clone(true);
    },
  };
}

function requestSharedModel(url, loader) {
  const existing = sharedModelCache.get(url);
  if (existing) return existing;

  const entry = {
    status: "pending",
    buffer: null,
    prebuilt: null,
    error: null,
    promise: null,
  };
  sharedModelCache.set(url, entry);

  entry.promise = new Promise((resolve) => {
    let settled = false;
    const finishBuffer = (data) => {
      if (settled) return;
      settled = true;
      if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        entry.buffer = data;
        entry.status = "loaded";
      } else if (data?.scene) {
        entry.prebuilt = data;
        entry.status = "loaded";
      } else {
        entry.status = "failed";
        entry.error = new Error(`Loaded model has no binary or scene data: ${url}`);
      }
      resolve(entry);
    };
    const finishFailed = (error) => {
      if (settled) return;
      settled = true;
      entry.status = "failed";
      entry.error = error ?? new Error(`Failed to load model: ${url}`);
      resolve(entry);
    };

    try {
      if (typeof loader.loadBuffer === "function") {
        Promise.resolve(loader.loadBuffer(url)).then(finishBuffer, finishFailed);
      } else if (typeof loader.load === "function") {
        loader.load(url, finishBuffer, undefined, finishFailed);
      } else {
        finishFailed(new Error(`Invalid modelLoader for ${url}`));
      }
    } catch (error) {
      finishFailed(error);
    }
  });

  return entry;
}

function requestSharedImage(url, loader) {
  const existing = sharedTextureCache.get(url);
  if (existing) return existing;

  const entry = {
    status: "pending",
    image: null,
    error: null,
    promise: null,
  };
  sharedTextureCache.set(url, entry);

  entry.promise = new Promise((resolve) => {
    let settled = false;
    const finishLoaded = (loadedTexture) => {
      if (settled) return;
      settled = true;
      entry.image = loadedTexture?.image ?? null;
      entry.status = entry.image ? "loaded" : "failed";
      if (!entry.image) {
        entry.error = new Error(`Loaded asset has no image data: ${url}`);
      }
      // Dispose the temporary loader texture wrapper; each renderer creates its
      // own THREE.Texture (and isolated THREE.Source) from the cached image.
      loadedTexture?.dispose?.();
      resolve(entry);
    };
    const finishFailed = (error) => {
      if (settled) return;
      settled = true;
      entry.status = "failed";
      entry.error = error ?? new Error(`Failed to load asset: ${url}`);
      resolve(entry);
    };

    try {
      loader.load(url, finishLoaded, undefined, finishFailed);
    } catch (error) {
      finishFailed(error);
    }
  });

  return entry;
}

function makeRequestKey(url, options) {
  const repeatKey = Array.isArray(options.repeat) && options.repeat.length >= 2
    ? `${options.repeat[0]},${options.repeat[1]}`
    : "";
  return [
    url,
    options.colorSpace,
    options.wrapS,
    options.wrapT,
    repeatKey,
    options.anisotropy ?? "",
    options.isSurface ? "1" : "0",
    options.flipY ? "1" : "0",
  ].join("|");
}

function applyTextureOptions(tex, options, defaultAnisotropy) {
  tex.colorSpace = options.colorSpace;
  tex.wrapS = options.wrapS;
  tex.wrapT = options.wrapT;
  tex.flipY = options.flipY;
  if (Array.isArray(options.repeat) && options.repeat.length >= 2) {
    tex.repeat.set(options.repeat[0], options.repeat[1]);
  }
  tex.anisotropy = options.anisotropy ?? (options.isSurface ? defaultAnisotropy : 1);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Create a per-renderer asset loader backed by the shared module-level image cache.
 * - Always returns `fallback` synchronously while loading or on failure.
 * - Deduplicates network requests across room rebuilds, panel, and dashboard card.
 * - Disposes all renderer-owned textures and tracked render targets on `dispose()`.
 */
export function createAssetLoader({
  onProgress = null,
  textureLoader = null,
  modelLoader = null,
  baseUrl = import.meta.url,
  anisotropy = 4,
} = {}) {
  let _disposed = false;
  let _anisotropy = anisotropy;
  const _instanceTextures = new Map();
  const _instanceModels = new Map();
  const _surfaceTextures = new Set();
  const _requests = new Map();
  const _waiters = new Map();
  const _renderTargets = new Set();

  function getProgress() {
    let loaded = 0;
    let pending = 0;
    let failed = 0;
    for (const status of _requests.values()) {
      if (status === "pending") {
        pending++;
      } else if (status === "failed") {
        failed++;
        loaded++;
      } else {
        loaded++;
      }
    }
    return { loaded, total: _requests.size, pending, failed };
  }

  function notifyProgress() {
    if (_disposed || typeof onProgress !== "function") return;
    onProgress(getProgress());
  }

  function materializeTexture(key, image, opts) {
    const tex = new THREE.Texture(image);
    applyTextureOptions(tex, opts, _anisotropy);
    _instanceTextures.set(key, tex);
    if (opts.isSurface) {
      _surfaceTextures.add(tex);
    }
    return tex;
  }

  function loadTexture(path, rawOptions = {}) {
    const opts = {
      fallback: rawOptions.fallback ?? null,
      colorSpace: rawOptions.colorSpace ?? THREE.SRGBColorSpace,
      wrapS: rawOptions.wrapS ?? THREE.ClampToEdgeWrapping,
      wrapT: rawOptions.wrapT ?? THREE.ClampToEdgeWrapping,
      repeat: rawOptions.repeat ?? null,
      anisotropy: rawOptions.anisotropy ?? null,
      isSurface: Boolean(rawOptions.isSurface),
      flipY: rawOptions.flipY ?? true,
    };
    const { onLoad, onError } = rawOptions;

    if (_disposed) return opts.fallback;

    const url = resolveAssetUrl(path, baseUrl);
    const key = makeRequestKey(url, opts);

    if (_requests.has(key)) {
      const status = _requests.get(key);
      if (status === "loaded") {
        const tex = _instanceTextures.get(key) ?? opts.fallback;
        if (tex && tex !== opts.fallback) onLoad?.(tex);
        return tex;
      }
      if (status === "failed") {
        onError?.(sharedTextureCache.get(url)?.error ?? new Error(`Asset failed: ${url}`));
        return opts.fallback;
      }
      if (onLoad || onError) {
        const list = _waiters.get(key) ?? [];
        list.push({ onLoad, onError });
        _waiters.set(key, list);
      }
      return opts.fallback;
    }

    const loader = textureLoader ?? getDefaultTextureLoader();
    const entry = requestSharedImage(url, loader);

    if (entry.status === "loaded") {
      const tex = materializeTexture(key, entry.image, opts);
      _requests.set(key, "loaded");
      onLoad?.(tex);
      notifyProgress();
      return tex;
    }

    if (entry.status === "failed") {
      _requests.set(key, "failed");
      onError?.(entry.error);
      notifyProgress();
      return opts.fallback;
    }

    _requests.set(key, "pending");
    if (onLoad || onError) {
      _waiters.set(key, [{ onLoad, onError }]);
    }
    notifyProgress();

    entry.promise.then((resolved) => {
      if (_disposed) return;
      const waiters = _waiters.get(key) ?? [];
      _waiters.delete(key);

      if (resolved.status === "loaded" && resolved.image) {
        const tex = materializeTexture(key, resolved.image, opts);
        _requests.set(key, "loaded");
        for (const waiter of waiters) waiter.onLoad?.(tex);
        notifyProgress();
      } else {
        _requests.set(key, "failed");
        for (const waiter of waiters) waiter.onError?.(resolved.error);
        notifyProgress();
      }
    });

    return opts.fallback;
  }

  async function materializeModelRecord(url, entry) {
    if (entry.buffer) {
      const parsed = await parseGLB(entry.buffer);
      return createModelRecord(url, parsed.scene);
    }
    if (entry.prebuilt?.scene) {
      return createModelRecord(url, entry.prebuilt.scene.clone(true));
    }
    throw new Error(`No model payload available for ${url}`);
  }

  function loadModel(path, rawOptions = {}) {
    const { onLoad, onError } = rawOptions;
    if (_disposed) return null;

    const url = resolveAssetUrl(path, baseUrl);
    const key = `model|${url}`;

    if (_requests.has(key)) {
      const status = _requests.get(key);
      if (status === "loaded") {
        const record = _instanceModels.get(url) ?? null;
        if (record) onLoad?.(record);
        return record;
      }
      if (status === "failed") {
        onError?.(sharedModelCache.get(url)?.error ?? new Error(`Model failed: ${url}`));
        return null;
      }
      if (onLoad || onError) {
        const list = _waiters.get(key) ?? [];
        list.push({ onLoad, onError });
        _waiters.set(key, list);
      }
      return null;
    }

    const loader = modelLoader ?? getDefaultModelLoader();
    const entry = requestSharedModel(url, loader);

    if (entry.status === "failed") {
      _requests.set(key, "failed");
      onError?.(entry.error);
      notifyProgress();
      return null;
    }

    _requests.set(key, "pending");
    if (onLoad || onError) {
      _waiters.set(key, [{ onLoad, onError }]);
    }
    notifyProgress();

    entry.promise.then(async (resolved) => {
      if (_disposed) return;

      if (resolved.status !== "loaded") {
        const waiters = _waiters.get(key) ?? [];
        _waiters.delete(key);
        _requests.set(key, "failed");
        for (const waiter of waiters) waiter.onError?.(resolved.error);
        notifyProgress();
        return;
      }

      let record = null;
      try {
        record = await materializeModelRecord(url, resolved);
      } catch (error) {
        if (_disposed) return;
        const waiters = _waiters.get(key) ?? [];
        _waiters.delete(key);
        _requests.set(key, "failed");
        for (const waiter of waiters) waiter.onError?.(error);
        notifyProgress();
        return;
      }

      if (_disposed) {
        disposeModelRecord(record);
        return;
      }

      for (const tex of record.textures) {
        if (tex.colorSpace === THREE.SRGBColorSpace) {
          tex.anisotropy = _anisotropy;
          _surfaceTextures.add(tex);
        }
      }
      _instanceModels.set(url, record);
      const waiters = _waiters.get(key) ?? [];
      _waiters.delete(key);
      _requests.set(key, "loaded");
      for (const waiter of waiters) waiter.onLoad?.(record);
      notifyProgress();
    });

    return null;
  }

  function applyAnisotropy(level) {
    _anisotropy = level;
    if (_disposed) return;
    for (const tex of _surfaceTextures) {
      tex.anisotropy = level;
      tex.needsUpdate = true;
    }
  }

  function trackRenderTarget(renderTarget) {
    if (_disposed || !renderTarget) return renderTarget;
    _renderTargets.add(renderTarget);
    return renderTarget;
  }

  function untrackRenderTarget(renderTarget) {
    _renderTargets.delete(renderTarget);
  }

  function dispose() {
    if (_disposed) return;
    _disposed = true;
    for (const tex of _instanceTextures.values()) {
      tex.dispose?.();
    }
    _instanceTextures.clear();
    for (const record of _instanceModels.values()) {
      disposeModelRecord(record);
    }
    _instanceModels.clear();
    _surfaceTextures.clear();
    for (const target of _renderTargets) {
      target.dispose?.();
    }
    _renderTargets.clear();
    _requests.clear();
    _waiters.clear();
  }

  return {
    loadTexture,
    loadModel,
    applyAnisotropy,
    trackRenderTarget,
    untrackRenderTarget,
    getProgress,
    dispose,
  };
}
