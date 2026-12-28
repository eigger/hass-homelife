// HA-07: how a potted plant shows the soil stage the server sends ("fine", "dry", "parched").
// Geometry and materials are made once per stage and swapped in, never per frame. The GLB pot's
// geometry and materials are shared by every copy, so nothing of theirs is changed in place.
import * as THREE from "../vendor/three.module.min.js";

const LEVELS = { dry: 1, parched: 2 };
const SOIL = [null, "#8d7058", "#bfa282"];
const LEAF = [null, "#8d9444", "#a89545"];
// GLB leaf colours are baked into the mesh: these multiply them.
const TINT = [null, [1.25, 1.02, 0.6], [1.55, 1.02, 0.5]];
const FOLIAGE = /foliage|leaves/i;
// The GLB pot's own soil disc, in the model's frame.
const GLB_SOIL = { radius: 0.0995, y: 0.1992 };

const drooped = new WeakMap();
const tinted = new WeakMap();
const discs = new Map();

// The outer leaves hang lower than the inner ones, down toward the rim of the pot.
function droopedGeometry(source, level) {
  let made = drooped.get(source);
  if (!made) drooped.set(source, made = []);
  if (!made[level]) {
    const geometry = source.clone();
    const position = geometry.attributes.position;
    geometry.computeBoundingBox();
    const base = geometry.boundingBox.min.y;
    const at = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      at.fromBufferAttribute(position, i);
      const out = Math.hypot(at.x, at.z);
      const up = (at.y - base) * (1 - 0.14 * level);
      position.setXYZ(i, at.x, base + up - level * 1.6 * out * out, at.z);
    }
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    made[level] = geometry;
  }
  return made[level];
}

function tintedMaterial(source, level) {
  let made = tinted.get(source);
  if (!made) tinted.set(source, made = []);
  if (!made[level]) {
    made[level] = source.clone();
    made[level].color.multiply(new THREE.Color(...TINT[level]));
  }
  return made[level];
}

function share(ctx, mesh) {
  ctx.sharedGeometries?.add(mesh.geometry);
  ctx.sharedMaterials?.add(mesh.material);
}

function applyGlb(ctx, visual, level) {
  let soil = visual.getObjectByName("soil-overlay");
  visual.traverse((mesh) => {
    if (!mesh.isMesh || !FOLIAGE.test(mesh.name) || mesh.material.transparent) return;
    const base = mesh.userData.soilBase ??= { geometry: mesh.geometry, material: mesh.material };
    mesh.geometry = level ? droopedGeometry(base.geometry, level) : base.geometry;
    mesh.material = level ? tintedMaterial(base.material, level) : base.material;
    share(ctx, mesh);
  });
  if (!soil && level) {
    const pot = visual.getObjectByName("primary_pot");
    if (!pot) return;
    let disc = discs.get("geometry");
    if (!disc) discs.set("geometry", disc = new THREE.CircleGeometry(GLB_SOIL.radius, 16).rotateX(-Math.PI / 2));
    const mat = ctx._stdMat(SOIL[level], 0.95).clone();
    mat.userData.pbrKind = "soil";
    mat.userData.fallbackColor = SOIL[level];
    mat.userData.soilTint = SOIL[level];
    ctx.kit?.syncDynamicMaterial?.(mat);
    soil = new THREE.Mesh(disc, mat);
    soil.name = "soil-overlay";
    soil.position.y = GLB_SOIL.y;
    pot.add(soil);
  }
  if (!soil) return;
  soil.visible = level > 0;
  if (level) {
    const mat = ctx._stdMat(SOIL[level], 0.95).clone();
    mat.userData.pbrKind = "soil";
    mat.userData.fallbackColor = SOIL[level];
    mat.userData.soilTint = SOIL[level];
    ctx.kit?.syncDynamicMaterial?.(mat);
    soil.material = mat;
  }
  share(ctx, soil);
}

function applyBuilt(ctx, group, level) {
  group.traverse((mesh) => {
    const part = mesh.userData.plantPart;
    if (!part) return;
    const base = mesh.userData.soilBase ??= {
      material: mesh.material, y: mesh.position.y, x: mesh.rotation.x, z: mesh.rotation.z,
    };
    if (part === "soil") {
      mesh.material = level ? ctx._stdMat(SOIL[level], 0.95) : base.material;
    } else if (part === "leaf") {
      // Tipped outward and down from where it grows.
      mesh.position.y = base.y - 0.032 * level;
      mesh.rotation.x = base.x + Math.sign(mesh.position.z) * 0.38 * level;
      mesh.rotation.z = base.z - Math.sign(mesh.position.x) * 0.38 * level;
      mesh.material = level ? ctx._stdMat(LEAF[level], 0.8) : base.material;
    }
  });
}

export function applySoil(ctx, group, stage) {
  const level = LEVELS[stage] ?? 0;
  const visual = group.userData.glbVisual ?? null;
  const shown = group.userData.soilShown;
  group.userData.soilStage = stage;
  if (shown ? shown.level === level && shown.visual === visual : !level) return;
  group.userData.soilShown = { level, visual };
  if (visual) applyGlb(ctx, visual, level);
  else applyBuilt(ctx, group, level);
}
