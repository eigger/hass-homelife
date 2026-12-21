import * as THREE from "../vendor/three.module.min.js";
import { getPropGlbModel, mountGlbToPropGroup } from "./model-contract.js";

export const CUP_COLOR = "#84d2d7";

// The one cup of the home: carried by a resident (with its lid) and standing
// under a coffee machine (open, with coffee). Every procedural mesh owns its
// geometry and material so disposeObjectTree frees it cleanly; when mug_cup.glb
// is available via ctx.assets, it mounts on top of the same fallback group.
export function buildCup({ lid = true, liquid = "#4a2c17", ctx = null } = {}) {
  const cup = new THREE.Group();
  const part = (geometry, color, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    cup.add(mesh);
  };
  part(new THREE.CylinderGeometry(0.036, 0.031, 0.079, 16), CUP_COLOR, 0, 0, 0);
  part(new THREE.TorusGeometry(0.022, 0.006, 6, 16), CUP_COLOR, 0.038, 0, 0);
  // A lid while carried, hot coffee in the open cup under the machine.
  if (lid) part(new THREE.CylinderGeometry(0.03, 0.03, 0.004, 16), "#825737", 0, 0.04, 0);
  else part(new THREE.CylinderGeometry(0.031, 0.031, 0.004, 16), liquid, 0, 0.036, 0);

  const glbConfig = ctx?.assets?.loadModel
    ? (ctx._getFurnitureGlbConfig?.("mug_cup") ?? getPropGlbModel("mug_cup"))
    : null;
  if (glbConfig?.path) {
    let mounted = false;
    const mount = (record, allowDetached = false) => {
      if (mounted || ctx._disposed || (!allowDetached && !cup.parent)) return;
      mounted = true;
      mountGlbToPropGroup(ctx, cup, record, {
        offsetY: -0.0395,
        onMount: ({ roles }) => {
          const lidNode = roles?.movable?.lid;
          if (!lidNode || lid) return;
          lidNode.position.y -= 0.004;
          if (lidNode.isMesh && lidNode.material && !Array.isArray(lidNode.material)) {
            lidNode.material = lidNode.material.clone();
            lidNode.material.color?.set(liquid);
          }
        },
      });
    };
    const fail = () => {
      if (ctx._disposed) return;
      cup.userData.glbFallback = true;
    };
    const cached = ctx.assets.loadModel(glbConfig.path, { onLoad: mount, onError: fail });
    if (cached && !mounted) mount(cached, true);
  }
  return cup;
}
