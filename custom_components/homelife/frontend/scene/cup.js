import * as THREE from "../vendor/three.module.min.js";

export const CUP_COLOR = "#84d2d7";

// The one cup of the home: carried by a resident (with its lid) and standing
// under a coffee machine (open, with coffee). Every mesh owns its geometry and
// material, so disposeObjectTree frees it with whatever tree it was added to.
export function buildCup({ lid = true, liquid = "#4a2c17" } = {}) {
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
  return cup;
}
