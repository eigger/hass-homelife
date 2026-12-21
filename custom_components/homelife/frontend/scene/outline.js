import * as THREE from "../vendor/three.module.min.js";

function resolveGroup(scene, hit) {
  if (!hit) return;
  if (hit.type === "lamp") return scene.lampGroup;
  if (hit.type === "fixture") return scene.fixtureGroups.get(hit.id);
  if (hit.type === "resident") return scene.residentGroups.get(hit.id)?.group;
  if (hit.type === "furniture") return scene.furnitureGroups.get(hit.id)?.group;
  if (hit.type === "opening") return scene.openingGroups.get(hit.id)?.group;
}

export function outlineTarget(scene) {
  if (scene.viewingMode) return null;
  if (scene.editMode && scene.activeDraft && scene.draftOutline) {
    return { group: scene.draftGroup, color: scene.draftOutline.material.color };
  }
  let group;
  if (scene.editMode) {
    group = scene.furnitureGroups.get(scene.selectedItemId)?.group
      ?? scene.fixtureGroups.get(scene.selectedLightId)
      ?? (scene.selectedLamp ? scene.lampGroup : null)
      ?? scene.openingGroups.get(scene.selectedOpeningId)?.group;
  } else {
    group = scene.residentGroups?.get(scene.highlightResidentId)?.group
      ?? resolveGroup(scene, scene.liveHighlight)
      ?? resolveGroup(scene, scene.liveLightHit);
  }
  if (group) return { group, color: "#ffcf65" };
  group = resolveGroup(scene, scene.hoverHit);
  return group ? { group, color: "#fffefa" } : null;
}

function createMask() {
  const depthTexture = new THREE.DepthTexture(1, 1);
  const target = new THREE.WebGLRenderTarget(1, 1, { depthTexture });
  const depth = new THREE.MeshDepthMaterial({ colorWrite: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: {
      mask: { value: depthTexture }, tint: { value: new THREE.Color() },
      stepUV: { value: new THREE.Vector2() },
      rect: { value: new THREE.Vector4() },
    },
    depthWrite: false,
    vertexShader: `varying vec2 vUv;
      uniform vec4 rect;
      void main() {
        vec2 ndc = mix(rect.xy, rect.zw, uv);
        vUv = ndc * 0.5 + 0.5;
        gl_Position = vec4(ndc, 0., 1.);
      }`,
    fragmentShader: `varying vec2 vUv;
      uniform sampler2D mask;
      uniform vec3 tint;
      uniform vec2 stepUV;
      void main() {
        if (texture2D(mask, vUv).r < 1.) discard;
        float z = 1.;
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
          z = min(z, texture2D(mask, vUv + vec2(float(x), float(y)) * stepUV).r);
        }
        if (z >= 1.) discard;
        gl_FragDepth = z;
        gl_FragColor = vec4(tint, 1.);
        #include <colorspace_fragment>
      }`,
  }));
  quad.frustumCulled = false;
  const bounds = new THREE.Box3();
  const projection = new THREE.Matrix4();
  return { target, depth, quad, bounds, projection, parts: [], dispose() {
    target.dispose();
    depth.dispose();
    quad.geometry.dispose();
    quad.material.dispose();
  } };
}

function solid(node, draft) {
  return node.isMesh && node.material.visible !== false && (draft || node.material.depthWrite !== false);
}

function expandBounds(bounds, node, part) {
  const shape = node.isInstancedMesh || node.isSkinnedMesh ? node : node.geometry;
  if (!shape.boundingBox || node.isSkinnedMesh) shape.computeBoundingBox();
  bounds.union(part.copy(shape.boundingBox).applyMatrix4(node.matrixWorld));
}

// Cache only the target depth. Occluders still come from the current main frame.
// Keep matrix copies and numeric IDs so a discarded room is never retained.
function maskChanged(mask, group, draft, camera, width, height) {
  const projection = mask.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const { target, parts } = mask;
  let changed = target.width !== width || target.height !== height || !mask.previous?.equals(projection);
  let index = 0;
  group.traverseVisible(node => {
    if (!solid(node, draft)) return;
    const part = parts[index++] ??= { matrix: new THREE.Matrix4() };
    const version = node.geometry.attributes.position.version;
    if (node.isSkinnedMesh || node.morphTargetInfluences || part.id !== node.id ||
        part.geometry !== node.geometry.id || part.version !== version ||
        part.instances !== node.instanceMatrix?.version || !part.matrix.equals(node.matrixWorld)) {
      changed = true;
      part.id = node.id;
      part.geometry = node.geometry.id;
      part.version = version;
      part.instances = node.instanceMatrix?.version;
      part.matrix.copy(node.matrixWorld);
    }
  });
  if (parts.length !== index) changed = true;
  parts.length = index;
  return changed;
}

// Reuse the main depth buffer for occlusion. The mask contains only the target.
export function drawOutline(scene) {
  const highlight = outlineTarget(scene);
  if (!highlight) return;
  const { group, color } = highlight;
  for (let node = group; node; node = node.parent) if (!node.visible) return;
  const { renderer, camera } = scene;
  const autoClear = renderer.autoClear;
  const saved = [];
  const draft = group === scene.draftGroup;
  const part = new THREE.Box3();
  try {
    if (scene.quality === "low") {
      const box = scene.outlineBox ??= new THREE.Box3Helper(new THREE.Box3());
      box.box.makeEmpty();
      group.traverseVisible(node => {
        if (solid(node, draft)) expandBounds(box.box, node, part);
      });
      if (box.box.isEmpty()) return;
      box.material.color.set(color);
      renderer.autoClear = false;
      renderer.render(box, camera);
      return;
    }
    const mask = scene.outlineMask ??= createMask();
    const { target, depth, quad, bounds, projection } = mask;
    const { width, height } = renderer.domElement;
    const uniforms = quad.material.uniforms;
    const pixels = Math.max(1, Math.round(1.6 * renderer.getPixelRatio()));
    uniforms.tint.value.set(color);
    if (!maskChanged(mask, group, draft, camera, width, height) && pixels === mask.pixels) {
      renderer.autoClear = false;
      if (mask.parts.length) renderer.render(quad, camera);
      return;
    }
    mask.pixels = pixels;
    mask.previous = null;
    target.setSize(width, height);
    uniforms.stepUV.value.set(pixels / width, pixels / height);
    bounds.makeEmpty();
    group.traverseVisible(node => {
      if (!node.material) return;
      saved.push([node, node.material, node.layers.mask]);
      if (solid(node, draft)) {
        expandBounds(bounds, node, part);
        node.material = depth;
      } else node.layers.disableAll();
    });
    if (bounds.isEmpty()) return;
    // Restrict the nine depth samples to the projected silhouette and its border.
    bounds.applyMatrix4(projection);
    const dx = 2 * (pixels + 1) / width, dy = 2 * (pixels + 1) / height;
    uniforms.rect.value.set(bounds.min.x - dx, bounds.min.y - dy, bounds.max.x + dx, bounds.max.y + dy);
    renderer.setRenderTarget(target);
    renderer.render(group, camera);
    mask.previous = projection.clone();
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    renderer.render(quad, camera);
  } finally {
    for (const [node, material, mask] of saved) {
      node.material = material;
      node.layers.mask = mask;
    }
    if (renderer.getRenderTarget()) renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }
}
