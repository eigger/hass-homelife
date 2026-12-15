import * as THREE from "../vendor/three.module.min.js";
import { GLTFLoader } from "../vendor/GLTFLoader.js";
import * as SkeletonUtils from "../vendor/SkeletonUtils.js";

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

const KENNEY_CLIPS = {
  static: "static",
  idle: "idle",
  walk: "walk",
  sit: "sit",
  greet: "emote-yes",
  play: "emote-yes",
  read: "holding-both",
  act: "interact-right",
};

const QUATERNIUS_CUBE_CLIPS = {
  idle: "idle",
  walk: "walk",
  eat: "idle_eating",
  play: "jump_start",
  greet: "jump_start",
};

const QUATERNIUS_ANIMAL_CLIPS = {
  idle: "idle",
  sleep: "idle_2_headlow",
  walk: "walk",
  eat: "eating",
  play: "jump_toidle",
  greet: "idle_2",
};

export const CHARACTER_ASSETS = {
  person_casual: { file: "character-male-f.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.35, clips: KENNEY_CLIPS },
  person_cozy: { file: "character-female-b.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.35, clips: KENNEY_CLIPS },
  person_glasses: { file: "character-male-a.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.35, clips: KENNEY_CLIPS },
  person_formal: { file: "character-male-d.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.35, clips: KENNEY_CLIPS },
  person_active: { file: "character-female-c.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.35, clips: KENNEY_CLIPS },
  person_classic: { file: "character-female-d.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.35, clips: KENNEY_CLIPS },
  person_relaxed: { file: "character-female-f.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.35, clips: KENNEY_CLIPS },
  person_maker: { file: "character-worker.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.35, clips: KENNEY_CLIPS },
  robot: { file: "character-robot.glb", rotY: 0, targetHeight: 0.46, family: "kenney", tintMesh: "body-mesh", tintStrength: 0.4, roughness: 0.48, metalness: 0.14, clips: KENNEY_CLIPS },
  cat: { file: "quaternius_cat.glb", rotY: 0, targetHeight: 0.28, family: "quaternius_cube", tintMaterial: "AtlasMaterial", tintStrength: 0.25, clips: QUATERNIUS_CUBE_CLIPS },
  dog: { file: "quaternius_dog.glb", rotY: 0, targetHeight: 0.30, family: "quaternius_cube", tintMaterial: "AtlasMaterial", tintStrength: 0.25, clips: QUATERNIUS_CUBE_CLIPS },
  dog_shiba: { file: "quaternius_shiba.glb", rotY: 0, targetHeight: 0.38, family: "quaternius_animal", tintMaterial: "Main", tintStrength: 0.42, clips: QUATERNIUS_ANIMAL_CLIPS },
  dog_husky: { file: "quaternius_husky.glb", rotY: 0, targetHeight: 0.39, family: "quaternius_animal", tintMaterial: "Material", tintStrength: 0.42, clips: QUATERNIUS_ANIMAL_CLIPS },
  fox: { file: "quaternius_fox.glb", rotY: 0, targetHeight: 0.36, family: "quaternius_animal", tintMaterial: "Main", tintStrength: 0.42, clips: QUATERNIUS_ANIMAL_CLIPS },
};

function resolveCharacterActions(mixer, animations, clipMap) {
  const byShortName = new Map();
  for (const clip of animations ?? []) {
    const low = (clip.name || "").toLowerCase();
    byShortName.set(low, clip);
    const short = low.split("|").pop();
    if (short && !byShortName.has(short)) byShortName.set(short, clip);
  }
  const actions = {};
  for (const [key, clipName] of Object.entries(clipMap ?? {})) {
    const clip = byShortName.get(clipName.toLowerCase());
    if (clip) actions[key] = mixer.clipAction(clip);
  }
  return actions;
}

export function createAssetLibrary({ sharedMaterials, sharedGeometries, onAssetReady, onProgress } = {}) {
  const templates = new Map();
  const characterTemplates = new Map();
  const loading = new Map();
  const failed = new Set();
  const requested = new Set();
  const completed = new Set();
  const furnitureBasePath = new URL("../assets/furniture/", import.meta.url).href;
  const characterBasePath = new URL("../assets/characters/", import.meta.url).href;
  let sharedAtlas = null;
  let characterAtlas = null;
  const extraTextures = new Set();
  let anisotropy = 4;
  let furnitureLoader = null;
  let characterLoader = null;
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

  function ensureFurnitureLoader() {
    if (!furnitureLoader) {
      furnitureLoader = new GLTFLoader();
      furnitureLoader.setPath(furnitureBasePath);
    }
    return furnitureLoader;
  }

  function ensureCharacterLoader() {
    if (!characterLoader) {
      characterLoader = new GLTFLoader();
      characterLoader.setPath(characterBasePath);
    }
    return characterLoader;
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

  function normalizeCharacterTemplate(gltf, spec) {
    const scene = gltf.scene;
    const pivot = new THREE.Group();
    scene.rotation.y = spec.rotY ?? 0;
    pivot.add(scene);
    pivot.updateMatrixWorld(true);

    // Apply target scale uniformly first so SkinnedMesh bounds stay proportional.
    const rawBox = new THREE.Box3().setFromObject(pivot);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);
    const uniformScale = (spec.targetHeight ?? 0.46) / Math.max(0.01, rawSize.y);
    scene.scale.multiplyScalar(uniformScale);
    pivot.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(pivot);
    const scaledCenter = new THREE.Vector3();
    const scaledSize = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);
    scaledBox.getSize(scaledSize);
    scene.position.x -= scaledCenter.x;
    scene.position.z -= scaledCenter.z;
    scene.position.y -= scaledBox.min.y;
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
          if (spec.family === "kenney") {
            if (!characterAtlas) {
              characterAtlas = mat.map;
              characterAtlas.colorSpace = THREE.SRGBColorSpace;
              characterAtlas.anisotropy = anisotropy;
              characterAtlas.needsUpdate = true;
            } else if (mat.map !== characterAtlas) {
              mat.map.dispose();
              mat.map = characterAtlas;
            }
          } else {
            mat.map.colorSpace = THREE.SRGBColorSpace;
            mat.map.anisotropy = anisotropy;
            mat.map.needsUpdate = true;
            extraTextures.add(mat.map);
          }
        }
        mat.roughness = spec.roughness ?? 0.84;
        mat.metalness = spec.metalness ?? 0.02;
        mat.needsUpdate = true;
        sharedMaterials?.add(mat);
        return mat;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    });

    return {
      root: pivot,
      size: scaledSize,
      animations: gltf.animations ?? [],
      spec,
    };
  }

  function loadKind(kind) {
    const spec = FURNITURE_ASSETS[kind];
    const key = `furniture:${kind}`;
    if (disposed || !spec || templates.has(kind) || failed.has(key) || loading.has(key)) return;
    requested.add(key);
    const promise = ensureFurnitureLoader()
      .loadAsync(spec.file)
      .then((gltf) => {
        loading.delete(key);
        if (disposed) {
          disposeDetachedScene(gltf?.scene);
          return;
        }
        templates.set(kind, normalizeTemplate(gltf.scene, spec));
        completed.add(key);
        emitProgress();
        onAssetReady?.(kind, "furniture");
      })
      .catch(() => {
        loading.delete(key);
        if (disposed) return;
        failed.add(key);
        completed.add(key);
        emitProgress();
      });
    loading.set(key, promise);
    emitProgress();
  }

  function loadCharacterKind(kind) {
    const spec = CHARACTER_ASSETS[kind];
    const key = `character:${kind}`;
    if (disposed || !spec || characterTemplates.has(kind) || failed.has(key) || loading.has(key)) return;
    requested.add(key);
    const promise = ensureCharacterLoader()
      .loadAsync(spec.file)
      .then((gltf) => {
        loading.delete(key);
        if (disposed) {
          disposeDetachedScene(gltf?.scene);
          return;
        }
        characterTemplates.set(kind, normalizeCharacterTemplate(gltf, spec));
        completed.add(key);
        emitProgress();
        onAssetReady?.(kind, "character");
      })
      .catch(() => {
        loading.delete(key);
        if (disposed) return;
        failed.add(key);
        completed.add(key);
        emitProgress();
      });
    loading.set(key, promise);
    emitProgress();
  }

  function getTemplate(kind) {
    if (!FURNITURE_ASSETS[kind] || failed.has(`furniture:${kind}`)) return null;
    const tpl = templates.get(kind);
    if (tpl) return tpl;
    loadKind(kind);
    return null;
  }

  function getCharacterTemplate(kind) {
    if (!CHARACTER_ASSETS[kind] || failed.has(`character:${kind}`)) return null;
    const tpl = characterTemplates.get(kind);
    if (tpl) return tpl;
    loadCharacterKind(kind);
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

  function instantiateCharacter(kind, accentColor) {
    const tpl = getCharacterTemplate(kind);
    if (!tpl) return null;
    const { spec } = tpl;
    const clone = SkeletonUtils.clone(tpl.root);
    if (accentColor && spec.tintStrength > 0) {
      const targetColor = new THREE.Color(accentColor);
      const clonedMaterials = new Map();
      clone.traverse((obj) => {
        if (!obj.isMesh) return;
        if (spec.tintMesh && obj.name !== spec.tintMesh) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const nextMats = mats.map((mat) => {
          if (!mat) return mat;
          if (spec.tintMaterial && mat.name !== spec.tintMaterial) return mat;
          let tinted = clonedMaterials.get(mat);
          if (!tinted) {
            tinted = mat.clone();
            tinted.color.lerp(targetColor, spec.tintStrength);
            tinted.needsUpdate = true;
            clonedMaterials.set(mat, tinted);
          }
          return tinted;
        });
        obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
      });
    }
    const mixer = new THREE.AnimationMixer(clone);
    const actions = resolveCharacterActions(mixer, tpl.animations, spec.clips);
    return {
      meshGroup: clone,
      mixer,
      actions,
      clips: tpl.animations,
      family: spec.family,
      height: tpl.size.y,
    };
  }

  function setAnisotropy(level) {
    anisotropy = level;
    for (const tex of [sharedAtlas, characterAtlas, ...extraTextures]) {
      if (tex) {
        tex.anisotropy = level;
        tex.needsUpdate = true;
      }
    }
  }

  function dispose() {
    disposed = true;
    for (const tpl of [...templates.values(), ...characterTemplates.values()]) {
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
    characterTemplates.clear();
    loading.clear();
    requested.clear();
    completed.clear();
    if (sharedAtlas) {
      sharedAtlas.dispose();
      sharedAtlas = null;
    }
    if (characterAtlas) {
      characterAtlas.dispose();
      characterAtlas = null;
    }
    for (const tex of extraTextures) tex.dispose();
    extraTextures.clear();
  }

  return {
    getTemplate,
    getCharacterTemplate,
    instantiate,
    instantiateCharacter,
    setAnisotropy,
    getProgress,
    dispose,
  };
}
