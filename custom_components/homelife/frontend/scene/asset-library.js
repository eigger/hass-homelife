import * as THREE from "../vendor/three.module.min.js";
import { GLTFLoader } from "../vendor/GLTFLoader.js";

export const FURNITURE_ASSETS = {
  sofa: { file: "couch_pillows.gltf", rotY: 0, targetHeight: 0.56 },
  chair: { file: "armchair_pillows.gltf", rotY: 0, targetHeight: 0.54 },
  bed: { file: "bed_double_A.gltf", rotY: 0, targetHeight: 0.52 },
  desk: { file: "table_medium.gltf", rotY: 0, targetHeight: 0.50 },
  table: { file: "table_low.gltf", rotY: 0, targetHeight: 0.42 },
  dining_table: { file: "table_medium_long.gltf", rotY: 0, targetHeight: 0.48 },
  side_table: { file: "table_small.gltf", rotY: 0, targetHeight: 0.38 },
  bookcase: { file: "cabinet_medium_decorated.gltf", rotY: 0, targetHeight: 1.08 },
  dresser: { file: "cabinet_medium.gltf", rotY: 0, targetHeight: 0.56 },
  console: { file: "cabinet_small.gltf", rotY: Math.PI / 2, targetHeight: 0.51 },
  floor_lamp: { file: "lamp_standing.gltf", rotY: 0, targetHeight: 1.12 },
};

export function createAssetLibrary({ sharedMaterials, sharedGeometries, onAssetReady, onProgress } = {}) {
  const templates = new Map();
  const loading = new Map();
  const failed = new Set();
  const requested = new Set();
  const completed = new Set();
  const basePath = new URL("../assets/furniture/", import.meta.url).href;
  let sharedAtlas = null;
  let anisotropy = 4;
  let loader = null;
  let disposed = false;

  function getProgress() {
    return {
      loaded: completed.size,
      total: requested.size,
      pending: loading.size,
    };
  }

  function emitProgress() {
    onProgress?.(getProgress());
  }

  function disposeDetachedScene(scene) {
    scene?.traverse?.((obj) => {
      if (obj.geometry) obj.geometry.dispose?.();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          m?.map?.dispose?.();
          m?.dispose?.();
        }
      }
    });
  }

  function ensureLoader() {
    if (!loader) {
      loader = new GLTFLoader();
      loader.setPath(basePath);
    }
    return loader;
  }

  function normalizeTemplate(scene, spec) {
    const pivot = new THREE.Group();
    scene.rotation.y = spec.rotY ?? 0;
    pivot.add(scene);
    pivot.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(pivot);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    scene.position.x -= center.x;
    scene.position.z -= center.z;
    scene.position.y -= box.min.y;
    pivot.updateMatrixWorld(true);

    pivot.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.geometry) sharedGeometries?.add(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats = mats.map((mat) => {
        if (!mat) return mat;
        if (mat.map) {
          if (!sharedAtlas) {
            sharedAtlas = mat.map;
            sharedAtlas.colorSpace = THREE.SRGBColorSpace;
            sharedAtlas.anisotropy = anisotropy;
            sharedAtlas.needsUpdate = true;
          } else if (mat.map !== sharedAtlas) {
            mat.map.dispose();
            mat.map = sharedAtlas;
          }
        }
        mat.roughness = 0.84;
        mat.metalness = 0.02;
        mat.needsUpdate = true;
        sharedMaterials?.add(mat);
        return mat;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    });

    return { root: pivot, size };
  }

  function loadKind(kind) {
    const spec = FURNITURE_ASSETS[kind];
    if (disposed || !spec || templates.has(kind) || failed.has(kind) || loading.has(kind)) return;
    requested.add(kind);
    const promise = ensureLoader()
      .loadAsync(spec.file)
      .then((gltf) => {
        loading.delete(kind);
        if (disposed) {
          disposeDetachedScene(gltf?.scene);
          return;
        }
        templates.set(kind, normalizeTemplate(gltf.scene, spec));
        completed.add(kind);
        emitProgress();
        onAssetReady?.(kind);
      })
      .catch(() => {
        loading.delete(kind);
        if (disposed) return;
        failed.add(kind);
        completed.add(kind);
        emitProgress();
      });
    loading.set(kind, promise);
    emitProgress();
  }

  function getTemplate(kind) {
    if (!FURNITURE_ASSETS[kind] || failed.has(kind)) return null;
    const tpl = templates.get(kind);
    if (tpl) return tpl;
    loadKind(kind);
    return null;
  }

  function instantiate(kind, targetW, targetD) {
    const tpl = getTemplate(kind);
    if (!tpl) return null;
    const spec = FURNITURE_ASSETS[kind];
    const clone = tpl.root.clone(true);
    const sx = targetW / Math.max(0.01, tpl.size.x);
    const sz = targetD / Math.max(0.01, tpl.size.z);
    const sy = spec.targetHeight
      ? spec.targetHeight / Math.max(0.01, tpl.size.y)
      : Math.sqrt(sx * sz);
    clone.scale.set(sx, sy, sz);
    return {
      meshGroup: clone,
      height: tpl.size.y * sy,
    };
  }

  function setAnisotropy(level) {
    anisotropy = level;
    if (sharedAtlas) {
      sharedAtlas.anisotropy = level;
      sharedAtlas.needsUpdate = true;
    }
  }

  function dispose() {
    disposed = true;
    for (const tpl of templates.values()) {
      tpl.root.traverse((obj) => {
        if (obj.geometry) {
          sharedGeometries?.delete(obj.geometry);
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            sharedMaterials?.delete(m);
            m.dispose();
          }
        }
      });
    }
    templates.clear();
    loading.clear();
    requested.clear();
    completed.clear();
    if (sharedAtlas) {
      sharedAtlas.dispose();
      sharedAtlas = null;
    }
  }

  return {
    getTemplate,
    instantiate,
    setAnisotropy,
    getProgress,
    dispose,
  };
}
