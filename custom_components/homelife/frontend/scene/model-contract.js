import * as THREE from "../vendor/three.module.min.js";
import { applyFurnitureFinish } from "../interior-finishes.js";
import { disposeObjectTree } from "./shared.js";

export const MODEL_BUDGETS = {
  small: 500,
  medium: 1500,
  large: 2500,
};

export const MAX_MODEL_MESHES = 3;

const PRIMARY_PATTERN = /^(?:primary|finish)(?:$|[_-])/i;
const MOVABLE_PATTERN = /^(?:move|part|anim)[_-](.+)$/i;
const EMISSIVE_PATTERN = /^(?:emissive|glow|lamp)[_-](.+)$/i;
const FOLIAGE_PATTERN = /^(?:foliage|leaves|canopy)(?:$|[_-](.*))$/i;

/**
 * Registry of furniture kinds backed by local GLB assets.
 */
export const FURNITURE_GLB_MODELS = new Map();

/**
 * Registry of non-furniture diorama props (yard trees/bushes) backed by local GLB assets.
 */
export const PROP_GLB_MODELS = new Map();

export function registerFurnitureGlbModel(kind, config) {
  if (!kind || !config?.path) {
    throw new Error("registerFurnitureGlbModel requires kind and config.path");
  }
  FURNITURE_GLB_MODELS.set(kind, { ...config });
}

export function unregisterFurnitureGlbModel(kind) {
  return FURNITURE_GLB_MODELS.delete(kind);
}

export function getFurnitureGlbModel(kind) {
  return FURNITURE_GLB_MODELS.get(kind) ?? null;
}

export function registerPropGlbModel(kind, config) {
  if (!kind || !config?.path) {
    throw new Error("registerPropGlbModel requires kind and config.path");
  }
  PROP_GLB_MODELS.set(kind, { ...config });
}

export function unregisterPropGlbModel(kind) {
  return PROP_GLB_MODELS.delete(kind);
}

export function getPropGlbModel(kind) {
  return PROP_GLB_MODELS.get(kind) ?? null;
}

/**
 * Core AST-05 low-poly GLB model specifications (12 models: 10 furniture + 2 outdoor props).
 */
export const AST05_GLB_SPECS = Object.freeze([
  { kind: "garden_tree", registry: "prop", path: "models/garden_tree.glb", category: "large", fitMode: "native", baseColor: "#64a456" },
  { kind: "garden_bush", registry: "prop", path: "models/garden_bush.glb", category: "medium", fitMode: "native", baseColor: "#629e4a" },
  { kind: "plant", registry: "furniture", path: "models/plant.glb", category: "small", fitMode: "uniform" },
  { kind: "planter_box", registry: "furniture", path: "models/planter_box.glb", category: "small", fitMode: "stretch" },
  { kind: "guitar", registry: "furniture", path: "models/guitar.glb", category: "medium", fitMode: "uniform" },
  { kind: "piano", registry: "furniture", path: "models/piano.glb", category: "medium", fitMode: "stretch" },
  { kind: "cat_tree", registry: "furniture", path: "models/cat_tree.glb", category: "medium", fitMode: "stretch" },
  { kind: "armchair", registry: "furniture", path: "models/armchair.glb", category: "medium", fitMode: "stretch" },
  { kind: "fruit_basket", registry: "furniture", path: "models/fruit_basket.glb", category: "small", fitMode: "uniform" },
  { kind: "bathtub", registry: "furniture", path: "models/bathtub.glb", category: "large", fitMode: "stretch" },
  { kind: "toilet", registry: "furniture", path: "models/toilet.glb", category: "medium", fitMode: "native" },
  { kind: "coffee_machine", registry: "furniture", path: "models/coffee_machine.glb", category: "medium", fitMode: "stretch" },
]);

/**
 * Selective AST-06 extended & hand/dynamic prop GLB specifications (13 models: 12 furniture + 1 prop).
 */
export const AST06_GLB_SPECS = Object.freeze([
  { kind: "pet_bowl", registry: "furniture", path: "models/pet_bowl.glb", category: "small", fitMode: "uniform" },
  { kind: "pet_bed", registry: "furniture", path: "models/pet_bed.glb", category: "small", fitMode: "stretch" },
  { kind: "scratching_post", registry: "furniture", path: "models/scratching_post.glb", category: "small", fitMode: "stretch" },
  { kind: "turntable", registry: "furniture", path: "models/turntable.glb", category: "small", fitMode: "stretch" },
  { kind: "board_game", registry: "furniture", path: "models/board_game.glb", category: "medium", fitMode: "stretch" },
  { kind: "washbasin", registry: "furniture", path: "models/washbasin.glb", category: "medium", fitMode: "stretch" },
  { kind: "toaster", registry: "furniture", path: "models/toaster.glb", category: "small", fitMode: "stretch" },
  { kind: "floor_lamp", registry: "furniture", path: "models/floor_lamp.glb", category: "medium", fitMode: "uniform" },
  { kind: "fan", registry: "furniture", path: "models/fan.glb", category: "medium", fitMode: "uniform" },
  { kind: "mailbox", registry: "furniture", path: "models/mailbox.glb", category: "small", fitMode: "uniform" },
  { kind: "umbrella_stand", registry: "furniture", path: "models/umbrella_stand.glb", category: "small", fitMode: "uniform" },
  { kind: "pet_ball", registry: "furniture", path: "models/pet_ball.glb", category: "small", fitMode: "native" },
  { kind: "mug_cup", registry: "prop", path: "models/mug_cup.glb", category: "small", fitMode: "native" },
]);

function mountPlanterBox({ group, roles }) {
  const plants = roles?.movable?.plants;
  if (plants && group.userData.hobby) {
    group.userData.hobby.plants = plants;
  }
}

function mountGuitar({ group, roles }) {
  const instrument = roles?.movable?.instrument;
  if (instrument && group.userData.hobby) {
    group.userData.hobby.instrument = instrument;
  }
}

function mountToilet({ group, roles }) {
  const lid = roles?.movable?.lid ?? null;
  const water = roles?.movable?.water ?? null;
  const baseLidRx = lid ? lid.rotation.x : 0;
  const baseWaterY = water ? water.position.y : 0.304;
  const prev = group.userData.baseSetToiletState ?? group.userData.setToiletState;
  if (prev && !group.userData.baseSetToiletState) {
    group.userData.baseSetToiletState = prev;
  }
  const apply = (state) => {
    prev?.(state);
    if (lid) lid.rotation.x = state === "use" ? baseLidRx - 1.45 : baseLidRx;
    if (water) water.position.y = state === "flush" ? baseWaterY + 0.048 : baseWaterY;
  };
  group.userData.setToiletState = apply;
  if (group.userData.lastToiletState !== undefined) {
    apply(group.userData.lastToiletState);
  }
}

function mountCoffeeMachine({ group, mountRoot, roles, ghost }) {
  if (ghost) return;
  const lamp = roles?.emissive?.lamp ?? null;
  const lampMat = lamp?.material && !Array.isArray(lamp.material) ? lamp.material : null;
  const prev = group.userData.baseSetBrewing ?? group.userData.setBrewing;
  if (prev && !group.userData.baseSetBrewing) {
    group.userData.baseSetBrewing = prev;
  }
  const apply = (on) => {
    const active = Boolean(on);
    group.userData.lastBrewing = active;
    prev?.(active);
    if (lampMat) {
      lampMat.color?.set(active ? "#ffb347" : "#3a3030");
      lampMat.emissive?.set(active ? "#ff9d2e" : "#000000");
      lampMat.emissiveIntensity = active ? 1.4 : 0;
    }
  };
  group.userData.setBrewing = apply;
  apply(Boolean(mountRoot?.userData?.lastBrewing ?? group.userData.lastBrewing));
}

function mountPetBowl({ group, roles }) {
  const food = roles?.movable?.food ?? null;
  const prev = group.userData.baseSetLevel ?? group.userData.setLevel;
  if (prev && !group.userData.baseSetLevel) {
    group.userData.baseSetLevel = prev;
  }
  const apply = (fraction) => {
    const level = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 1;
    group.userData.lastBowlLevel = level;
    prev?.(level);
    if (food) {
      food.visible = level > 0.01;
      food.scale.y = Math.max(0.006 / 0.04, level);
    }
  };
  group.userData.setLevel = apply;
  apply(group.userData.lastBowlLevel ?? 1);
}

function mountTurntable({ group, mountRoot, roles }) {
  const disc = roles?.movable?.disc ?? null;
  if (disc) {
    group.userData.turntableDisc = disc;
    if (mountRoot && mountRoot !== group) mountRoot.userData.turntableDisc = disc;
  }
}

function mountToaster({ group, mountRoot, roles }) {
  const toast = roles?.movable?.toast ?? null;
  if (toast) {
    const wasVisible = Boolean(group.userData.toast?.visible ?? mountRoot?.userData?.toast?.visible);
    toast.userData.restY = toast.position.y;
    toast.visible = wasVisible;
    group.userData.toast = toast;
    if (mountRoot && mountRoot !== group) mountRoot.userData.toast = toast;
  }
}

function mountFloorLamp({ group, roles }) {
  const shade = roles?.emissive?.shade ?? null;
  const liveTarget = group.userData.liveTarget;
  if (shade?.material && !Array.isArray(shade.material)) {
    shade.material.side = THREE.DoubleSide;
    if (liveTarget) {
      const prevMat = liveTarget.outerShadeMat;
      if (prevMat) {
        shade.material.color?.copy?.(prevMat.color);
        shade.material.emissive?.copy?.(prevMat.emissive);
        shade.material.emissiveIntensity = prevMat.emissiveIntensity;
      }
      liveTarget.outerShadeMat = shade.material;
    }
  }
}

function mountMailbox({ group, visual, roles }) {
  const flag = roles?.movable?.flag ?? null;
  // The door was built on the same body, which the GLB scales to its own footprint.
  const front = group.getObjectByName("mailbox-front");
  if (front && visual) visual.add(front);
  const liveTarget = group.userData.liveTarget;
  if (!liveTarget?.setFlag) return;
  const prev = liveTarget.baseSetFlag ?? liveTarget.setFlag;
  if (!liveTarget.baseSetFlag) {
    liveTarget.baseSetFlag = prev;
  }
  const apply = (up) => {
    const raised = Boolean(up);
    group.userData.lastFlagUp = raised;
    prev(raised);
    if (flag) flag.rotation.x = raised ? 0 : Math.PI / 2;
  };
  liveTarget.setFlag = apply;
  apply(Boolean(group.userData.lastFlagUp));
}

function mountPetBall({ group, roles }) {
  const ball = roles?.movable?.ball ?? null;
  if (ball) {
    group.userData.ballMesh = ball;
  }
}

const AST05_MOUNT_HOOKS = {
  planter_box: mountPlanterBox,
  guitar: mountGuitar,
  toilet: mountToilet,
  coffee_machine: mountCoffeeMachine,
};

const AST06_MOUNT_HOOKS = {
  pet_bowl: mountPetBowl,
  turntable: mountTurntable,
  toaster: mountToaster,
  floor_lamp: mountFloorLamp,
  mailbox: mountMailbox,
  pet_ball: mountPetBall,
};

const ALL_MOUNT_HOOKS = { ...AST05_MOUNT_HOOKS, ...AST06_MOUNT_HOOKS };

for (const spec of [...AST05_GLB_SPECS, ...AST06_GLB_SPECS]) {
  const hook = ALL_MOUNT_HOOKS[spec.kind];
  const entry = {
    path: spec.path,
    category: spec.category,
    fitMode: spec.fitMode,
    ...(spec.baseColor ? { baseColor: spec.baseColor } : {}),
    ...(hook ? { onMount: hook } : {}),
  };
  if (spec.registry === "prop") {
    PROP_GLB_MODELS.set(spec.kind, entry);
  } else {
    FURNITURE_GLB_MODELS.set(spec.kind, entry);
  }
}

function classifyRole(name) {
  if (!name) return null;
  const trimmed = String(name).trim();
  if (PRIMARY_PATTERN.test(trimmed)) return { role: "primary", key: trimmed.toLowerCase() };
  const movable = MOVABLE_PATTERN.exec(trimmed);
  if (movable) return { role: "movable", key: movable[1].toLowerCase(), raw: trimmed.toLowerCase() };
  const emissive = EMISSIVE_PATTERN.exec(trimmed);
  if (emissive) return { role: "emissive", key: emissive[1].toLowerCase(), raw: trimmed.toLowerCase() };
  const foliage = FOLIAGE_PATTERN.exec(trimmed);
  if (foliage) return { role: "foliage", key: (foliage[1] || trimmed).toLowerCase(), raw: trimmed.toLowerCase() };
  return null;
}

/**
 * Traverse a GLB scene graph, tag `userData.modelRole`, and collect role handles.
 */
export function extractModelRoles(root) {
  const roles = {
    primary: [],
    movable: {},
    emissive: {},
    foliage: {},
  };
  if (!root) return roles;

  const visit = (node, inheritedRole) => {
    const match = classifyRole(node.name);
    const activeRole = match?.role ?? inheritedRole;

    if (match) {
      node.userData.modelRole = match.role;
      if (match.role === "movable") {
        roles.movable[match.key] = node;
        if (match.raw && match.raw !== match.key) roles.movable[match.raw] = node;
      }
    } else if (activeRole && !node.userData.modelRole) {
      node.userData.modelRole = activeRole;
    }

    if (node.isMesh) {
      if (activeRole === "primary") {
        roles.primary.push(node);
      } else if (activeRole === "emissive") {
        const key = match?.key ?? (node.name || `emissive_${Object.keys(roles.emissive).length}`).toLowerCase();
        roles.emissive[key] = node;
        if (match?.raw && match.raw !== key) roles.emissive[match.raw] = node;
      } else if (activeRole === "foliage") {
        const key = match?.key ?? (node.name || `foliage_${Object.keys(roles.foliage).length}`).toLowerCase();
        roles.foliage[key] = node;
        if (match?.raw && match.raw !== key) roles.foliage[match.raw] = node;
      }
    }

    for (const child of node.children ?? []) {
      visit(child, activeRole);
    }
  };

  visit(root, null);
  return roles;
}

function countGeometryTriangles(geometry) {
  if (!geometry) return 0;
  if (geometry.index) return Math.floor(geometry.index.count / 3);
  const pos = geometry.attributes?.position;
  return pos ? Math.floor(pos.count / 3) : 0;
}

/**
 * Validate a GLB object against HomeLife's AST-04 3D object contract.
 */
export function inspectGlbModel(root, {
  category = "medium",
  maxMeshes = MAX_MODEL_MESHES,
  groundTolerance = 0.02,
} = {}) {
  const issues = [];
  const roles = extractModelRoles(root);
  let meshCount = 0;
  let triangleCount = 0;
  const bounds = new THREE.Box3();

  if (root) {
    root.updateMatrixWorld?.(true);
    const partBox = new THREE.Box3();
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      meshCount++;
      triangleCount += countGeometryTriangles(obj.geometry);
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      if (obj.geometry.boundingBox) {
        partBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
        bounds.union(partBox);
      }
    });
  }

  const maxTriangles = MODEL_BUDGETS[category] ?? MODEL_BUDGETS.medium;
  const withinMeshBudget = meshCount > 0 && meshCount <= maxMeshes;
  const withinTriangleBudget = triangleCount > 0 && triangleCount <= maxTriangles;
  const grounded = !bounds.isEmpty() && Math.abs(bounds.min.y) <= groundTolerance;

  if (meshCount === 0) issues.push("no_meshes");
  if (meshCount > maxMeshes) issues.push(`mesh_budget_exceeded:${meshCount}/${maxMeshes}`);
  if (triangleCount > maxTriangles) issues.push(`triangle_budget_exceeded:${triangleCount}/${maxTriangles}`);
  if (!grounded) {
    const minY = bounds.isEmpty() ? "empty" : bounds.min.y.toFixed(4);
    issues.push(`not_grounded:minY=${minY}`);
  }

  return {
    valid: issues.length === 0,
    meshCount,
    triangleCount,
    bounds,
    grounded,
    withinMeshBudget,
    withinTriangleBudget,
    roles,
    issues,
  };
}

function shouldPreserveChild(child, breezeGroup) {
  if (child === breezeGroup) return true;
  if (child.userData?.floorShadow || child.userData?.preserveOnGlbSwap) return true;
  if (child.userData?.glbModel) return false;
  if (child.isMesh) {
    const mat = child.material;
    if (mat && !Array.isArray(mat) && mat.visible === false) return true;
    return false;
  }
  // Keep pure Object3D anchors or groups that only hold preserved children/anchors.
  let hasVisualMesh = false;
  child.traverse((node) => {
    if (!node.isMesh) return;
    if (node.userData?.floorShadow || node.userData?.preserveOnGlbSwap) return;
    if (node.material && !Array.isArray(node.material) && node.material.visible === false) return;
    hasVisualMesh = true;
  });
  return !hasVisualMesh;
}

/**
 * Mount a loaded GLB record onto a furniture group while preserving anchors,
 * shadow blobs, binding indicators, hit pads, finish tinting, and pick tags.
 */
export function mountGlbToFurnitureGroup(renderer, group, record, options = {}) {
  if (!group || !record?.clone) return null;

  const {
    targetW = 1,
    targetD = 1,
    ghost = false,
    fitMode = "uniform",
    scale = 1,
    castShadow = true,
    receiveShadow = true,
    onMount = null,
  } = options;

  // Register shared template resources so room rebuilds/deletions do not dispose them.
  if (renderer?.sharedGeometries && record.geometries) {
    for (const geo of record.geometries) renderer.sharedGeometries.add(geo);
  }
  if (renderer?.sharedMaterials && record.materials) {
    for (const mat of record.materials) renderer.sharedMaterials.add(mat);
  }
  renderer?._mountedGlbRecords?.add?.(record);

  const mountRoot = group.getObjectByName?.("tabletop") ?? group;
  const clone = record.clone();
  const roles = extractModelRoles(clone);

  // Compute local bounds before attaching to group so grounding & scaling are exact.
  clone.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(clone);
  if (!box.isEmpty()) {
    clone.position.y -= box.min.y;
  }

  const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
  const gsx = Math.abs(group.scale.x) > 1e-4 ? group.scale.x : 1;
  const gsy = Math.abs(group.scale.y) > 1e-4 ? group.scale.y : 1;
  const gsz = Math.abs(group.scale.z) > 1e-4 ? group.scale.z : 1;

  const sx = size.x > 1e-4 ? targetW / size.x : 1;
  const sz = size.z > 1e-4 ? targetD / size.z : 1;
  const glbVisual = new THREE.Group();
  glbVisual.name = "glb-visual";
  glbVisual.userData.glbModel = true;
  glbVisual.userData.glbRoles = roles;

  if (fitMode === "native") {
    glbVisual.scale.set(scale, scale, scale);
  } else if (fitMode === "stretch") {
    glbVisual.scale.set((sx * scale) / gsx, scale / gsy, (sz * scale) / gsz);
  } else {
    const uniform = Math.min(sx, sz) * scale;
    glbVisual.scale.set(uniform / gsx, uniform / gsy, uniform / gsz);
  }

  clone.traverse((obj) => {
    if (!obj.isMesh) return;
    if (ghost) {
      obj.material = new THREE.MeshStandardMaterial({
        color: "#b6eb7a",
        emissive: "#7ec84b",
        emissiveIntensity: 0.35,
        transparent: true,
        opacity: 0.72,
        roughness: 0.5,
        depthWrite: false,
      });
      obj.castShadow = false;
      obj.receiveShadow = false;
      return;
    }
    const isEmissive = obj.userData?.modelRole === "emissive";
    if (isEmissive && obj.material && !Array.isArray(obj.material)) {
      // Per-instance emissive material so state changes never leak across instances.
      obj.material = obj.material.clone();
    }
    obj.castShadow = isEmissive ? false : castShadow;
    obj.receiveShadow = isEmissive ? false : receiveShadow;
  });

  glbVisual.add(clone);

  // Remove only procedural visual children; keep shadows, indicators, hit pads, and anchors.
  const breezeGroup = group.userData?.liveTarget?.breezeGroup ?? null;
  const toRemove = [];
  for (const child of mountRoot.children) {
    if (!shouldPreserveChild(child, breezeGroup)) {
      toRemove.push(child);
    }
  }
  for (const child of toRemove) {
    mountRoot.remove(child);
    disposeObjectTree(child, renderer?.sharedMaterials, renderer?.sharedGeometries);
  }

  mountRoot.add(glbVisual);
  group.userData.glbVisual = glbVisual;
  group.userData.glbRoles = roles;
  group.userData.glbFallback = false;

  if (!ghost && group.userData.furnitureFinish) {
    applyFurnitureFinish(group, group.userData.furnitureFinish, renderer?.sharedMaterials);
  }
  if (group.userData.pick && typeof renderer?._tagPick === "function") {
    renderer._tagPick(group, group.userData.pick);
  }

  onMount?.({ group, mountRoot, visual: glbVisual, roles, record, ghost });

  if (renderer?.renderer?.shadowMap) {
    renderer.renderer.shadowMap.needsUpdate = true;
  }
  return { visual: glbVisual, roles };
}

/**
 * Mount a loaded GLB record onto a small non-furniture prop group (e.g. mug cup)
 * while registering shared template resources and preserving disposal hygiene.
 */
export function mountGlbToPropGroup(renderer, group, record, {
  offsetY = 0,
  scale = 1,
  castShadow = false,
  receiveShadow = false,
  onMount = null,
} = {}) {
  if (!group || !record?.clone) return null;

  if (renderer?.sharedGeometries && record.geometries) {
    for (const geo of record.geometries) renderer.sharedGeometries.add(geo);
  }
  if (renderer?.sharedMaterials && record.materials) {
    for (const mat of record.materials) renderer.sharedMaterials.add(mat);
  }
  renderer?._mountedGlbRecords?.add?.(record);

  const clone = record.clone();
  const roles = extractModelRoles(clone);
  clone.position.y += offsetY;

  const glbVisual = new THREE.Group();
  glbVisual.name = "glb-visual";
  glbVisual.userData.glbModel = true;
  glbVisual.userData.glbRoles = roles;
  if (scale !== 1) glbVisual.scale.setScalar(scale);

  clone.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = castShadow;
    obj.receiveShadow = receiveShadow;
  });
  glbVisual.add(clone);

  const toRemove = [...group.children];
  for (const child of toRemove) {
    group.remove(child);
    disposeObjectTree(child, renderer?.sharedMaterials, renderer?.sharedGeometries);
  }
  group.add(glbVisual);
  group.userData.glbVisual = glbVisual;
  group.userData.glbRoles = roles;
  group.userData.glbFallback = false;

  onMount?.({ group, visual: glbVisual, roles, record });
  return { visual: glbVisual, roles };
}
