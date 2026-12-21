import * as THREE from "./three.module.min.js";

/**
 * Lightweight local glTF 2.0 Binary (.glb) loader for HomeLife.
 * Licensed under MIT. Reuses the bundled `./three.module.min.js` directly
 * to guarantee zero duplicate Three.js loading.
 */

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const COMPONENT_TYPES = {
  5120: { ctor: Int8Array, size: 1, max: 127 },
  5121: { ctor: Uint8Array, size: 1, max: 255 },
  5122: { ctor: Int16Array, size: 2, max: 32767 },
  5123: { ctor: Uint16Array, size: 2, max: 65535 },
  5125: { ctor: Uint32Array, size: 4, max: 4294967295 },
  5126: { ctor: Float32Array, size: 4, max: 1 },
};

const TYPE_COUNTS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

const WRAP_MODES = {
  33071: THREE.ClampToEdgeWrapping,
  33648: THREE.MirroredRepeatWrapping,
  10497: THREE.RepeatWrapping,
};

const MAG_FILTERS = {
  9728: THREE.NearestFilter,
  9729: THREE.LinearFilter,
};

const MIN_FILTERS = {
  9728: THREE.NearestFilter,
  9729: THREE.LinearFilter,
  9984: THREE.NearestMipmapNearestFilter,
  9985: THREE.LinearMipmapNearestFilter,
  9986: THREE.NearestMipmapLinearFilter,
  9987: THREE.LinearMipmapLinearFilter,
};

function toArrayBufferSlice(input) {
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new Error("GLBLoader: input must be an ArrayBuffer or TypedArray");
}

function getBufferViewBytes(gltf, binBytes, viewIndex) {
  const view = gltf.bufferViews?.[viewIndex];
  if (!view) {
    throw new Error(`GLBLoader: missing bufferView ${viewIndex}`);
  }
  if (view.buffer !== undefined && view.buffer !== 0) {
    throw new Error(`GLBLoader: unsupported external buffer index ${view.buffer}`);
  }
  if (!binBytes) {
    throw new Error("GLBLoader: missing BIN chunk for bufferView data");
  }
  const byteOffset = view.byteOffset ?? 0;
  const byteLength = view.byteLength ?? 0;
  if (byteOffset < 0 || byteLength < 0 || byteOffset + byteLength > binBytes.byteLength) {
    throw new Error(`GLBLoader: bufferView ${viewIndex} exceeds BIN chunk bounds`);
  }
  return {
    bytes: binBytes.subarray(byteOffset, byteOffset + byteLength),
    byteStride: view.byteStride ?? 0,
  };
}

function readSignedNorm(value, max) {
  return Math.max(value / max, -1);
}

function readAccessor(gltf, binBytes, accessorIndex) {
  const accessor = gltf.accessors?.[accessorIndex];
  if (!accessor) {
    throw new Error(`GLBLoader: missing accessor ${accessorIndex}`);
  }
  const componentInfo = COMPONENT_TYPES[accessor.componentType];
  if (!componentInfo) {
    throw new Error(`GLBLoader: unsupported accessor componentType ${accessor.componentType}`);
  }
  const itemSize = TYPE_COUNTS[accessor.type];
  if (!itemSize) {
    throw new Error(`GLBLoader: unsupported accessor type ${accessor.type}`);
  }
  const count = accessor.count ?? 0;
  const normalized = Boolean(accessor.normalized);
  const packedStride = itemSize * componentInfo.size;

  if (accessor.bufferView === undefined) {
    const out = normalized ? new Float32Array(count * itemSize) : new componentInfo.ctor(count * itemSize);
    return { array: out, itemSize, count, componentType: accessor.componentType, normalized };
  }

  const { bytes, byteStride } = getBufferViewBytes(gltf, binBytes, accessor.bufferView);
  const accessorOffset = accessor.byteOffset ?? 0;
  const stride = byteStride > 0 ? byteStride : packedStride;

  if (count > 0) {
    const requiredEnd = accessorOffset + (count - 1) * stride + packedStride;
    if (accessorOffset < 0 || requiredEnd > bytes.byteLength) {
      throw new Error(`GLBLoader: accessor ${accessorIndex} exceeds bufferView bounds`);
    }
  }

  // Fast path for tightly packed little-endian aligned buffers without normalization
  const absoluteOffset = bytes.byteOffset + accessorOffset;
  if (
    stride === packedStride
    && !normalized
    && absoluteOffset % componentInfo.size === 0
  ) {
    const typed = new componentInfo.ctor(bytes.buffer, absoluteOffset, count * itemSize);
    return {
      array: typed.slice(),
      itemSize,
      count,
      componentType: accessor.componentType,
      normalized: false,
    };
  }

  const dataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = normalized
    ? new Float32Array(count * itemSize)
    : new componentInfo.ctor(count * itemSize);
  const isSignedInt = accessor.componentType === 5120 || accessor.componentType === 5122;

  for (let i = 0; i < count; i++) {
    const rowOffset = accessorOffset + i * stride;
    for (let c = 0; c < itemSize; c++) {
      const off = rowOffset + c * componentInfo.size;
      let val = 0;
      switch (accessor.componentType) {
        case 5120:
          val = dataView.getInt8(off);
          break;
        case 5121:
          val = dataView.getUint8(off);
          break;
        case 5122:
          val = dataView.getInt16(off, true);
          break;
        case 5123:
          val = dataView.getUint16(off, true);
          break;
        case 5125:
          val = dataView.getUint32(off, true);
          break;
        case 5126:
          val = dataView.getFloat32(off, true);
          break;
      }
      if (normalized && accessor.componentType !== 5126) {
        val = isSignedInt
          ? readSignedNorm(val, componentInfo.max)
          : val / componentInfo.max;
      }
      out[i * itemSize + c] = val;
    }
  }

  return {
    array: out,
    itemSize,
    count,
    componentType: accessor.componentType,
    normalized,
  };
}

function readColorAccessorAsLinearFloat(gltf, binBytes, accessorIndex) {
  const accessor = gltf.accessors?.[accessorIndex];
  if (!accessor) {
    throw new Error(`GLBLoader: missing COLOR_0 accessor ${accessorIndex}`);
  }
  const raw = readAccessor(gltf, binBytes, accessorIndex);
  // Per glTF 2.0 spec, COLOR_0 is already stored in linear RGB space.
  // Convert integer normalized formats to float [0, 1] without gamma shifts.
  if (raw.array instanceof Float32Array) {
    return raw;
  }
  const info = COMPONENT_TYPES[raw.componentType];
  const scale = info && info.max > 1 ? 1 / info.max : 1;
  const out = new Float32Array(raw.array.length);
  for (let i = 0; i < raw.array.length; i++) {
    out[i] = raw.array[i] * scale;
  }
  return {
    array: out,
    itemSize: raw.itemSize,
    count: raw.count,
    componentType: 5126,
    normalized: false,
  };
}

async function decodeEmbeddedImage(gltf, binBytes, imageIndex) {
  const imageDef = gltf.images?.[imageIndex];
  if (!imageDef) return null;
  if (imageDef.bufferView === undefined) return null;
  if (typeof createImageBitmap !== "function" || typeof Blob !== "function") {
    return null;
  }
  const { bytes } = getBufferViewBytes(gltf, binBytes, imageDef.bufferView);
  const mimeType = imageDef.mimeType || "image/png";
  const blob = new Blob([bytes], { type: mimeType });
  try {
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

function applySampler(texture, sampler) {
  if (!sampler) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    return;
  }
  texture.wrapS = WRAP_MODES[sampler.wrapS] ?? THREE.RepeatWrapping;
  texture.wrapT = WRAP_MODES[sampler.wrapT] ?? THREE.RepeatWrapping;
  if (sampler.magFilter && MAG_FILTERS[sampler.magFilter]) {
    texture.magFilter = MAG_FILTERS[sampler.magFilter];
  }
  if (sampler.minFilter && MIN_FILTERS[sampler.minFilter]) {
    texture.minFilter = MIN_FILTERS[sampler.minFilter];
  }
}

async function buildTextures(gltf, binBytes) {
  const textureDefs = gltf.textures ?? [];
  if (!textureDefs.length) return [];

  const imageIndices = new Set();
  for (const def of textureDefs) {
    if (def.source !== undefined) imageIndices.add(def.source);
  }

  const decodedImages = new Map();
  await Promise.all(
    [...imageIndices].map(async (imgIdx) => {
      const bitmap = await decodeEmbeddedImage(gltf, binBytes, imgIdx);
      decodedImages.set(imgIdx, bitmap);
    }),
  );

  return textureDefs.map((def) => {
    const img = def.source !== undefined ? decodedImages.get(def.source) : null;
    if (!img) return null;
    const texture = new THREE.Texture(img);
    texture.flipY = false;
    const sampler = def.sampler !== undefined ? gltf.samplers?.[def.sampler] : null;
    applySampler(texture, sampler);
    if (def.name) texture.name = def.name;
    texture.needsUpdate = true;
    return texture;
  });
}

function cloneTextureForColorSpace(source, colorSpace) {
  if (!source) return null;
  const tex = source.colorSpace === colorSpace ? source : source.clone();
  tex.colorSpace = colorSpace;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

function buildMaterials(gltf, textures) {
  const matDefs = gltf.materials ?? [];
  return matDefs.map((def) => {
    const pbr = def.pbrMetallicRoughness ?? {};
    const baseColor = Array.isArray(pbr.baseColorFactor) ? pbr.baseColorFactor : [1, 1, 1, 1];
    const alphaMode = def.alphaMode ?? "OPAQUE";
    const isUnlit = Boolean(def.extensions?.KHR_materials_unlit);
    const side = def.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    const opacity = baseColor[3] ?? 1;

    const params = {
      name: def.name ?? "",
      side,
      transparent: alphaMode === "BLEND",
      opacity,
      depthWrite: alphaMode !== "BLEND",
    };

    if (alphaMode === "MASK") {
      params.alphaTest = def.alphaCutoff ?? 0.5;
    }

    if (pbr.baseColorTexture && textures[pbr.baseColorTexture.index]) {
      params.map = cloneTextureForColorSpace(
        textures[pbr.baseColorTexture.index],
        THREE.SRGBColorSpace,
      );
    }

    let mat;
    if (isUnlit) {
      mat = new THREE.MeshBasicMaterial(params);
      mat.color.setRGB(baseColor[0] ?? 1, baseColor[1] ?? 1, baseColor[2] ?? 1, THREE.LinearSRGBColorSpace);
    } else {
      params.metalness = pbr.metallicFactor ?? 1;
      params.roughness = pbr.roughnessFactor ?? 1;

      if (pbr.metallicRoughnessTexture && textures[pbr.metallicRoughnessTexture.index]) {
        const mrTex = cloneTextureForColorSpace(
          textures[pbr.metallicRoughnessTexture.index],
          THREE.NoColorSpace,
        );
        params.metalnessMap = mrTex;
        params.roughnessMap = mrTex;
      }

      if (def.normalTexture && textures[def.normalTexture.index]) {
        params.normalMap = cloneTextureForColorSpace(
          textures[def.normalTexture.index],
          THREE.NoColorSpace,
        );
        const scale = def.normalTexture.scale ?? 1;
        params.normalScale = new THREE.Vector2(scale, scale);
      }

      if (def.emissiveTexture && textures[def.emissiveTexture.index]) {
        params.emissiveMap = cloneTextureForColorSpace(
          textures[def.emissiveTexture.index],
          THREE.SRGBColorSpace,
        );
      }

      mat = new THREE.MeshStandardMaterial(params);
      mat.color.setRGB(baseColor[0] ?? 1, baseColor[1] ?? 1, baseColor[2] ?? 1, THREE.LinearSRGBColorSpace);

      if (Array.isArray(def.emissiveFactor)) {
        mat.emissive.setRGB(
          def.emissiveFactor[0] ?? 0,
          def.emissiveFactor[1] ?? 0,
          def.emissiveFactor[2] ?? 0,
          THREE.LinearSRGBColorSpace,
        );
      }
      const emissiveStrength = def.extensions?.KHR_materials_emissive_strength?.emissiveStrength;
      if (typeof emissiveStrength === "number") {
        mat.emissiveIntensity = emissiveStrength;
      }
    }

    if (def.extras !== undefined) {
      mat.userData.gltfExtras = def.extras;
    }
    return mat;
  });
}

function buildDefaultMaterial(hasVertexColors) {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0.78,
    vertexColors: hasVertexColors,
  });
}

function buildPrimitiveMesh(gltf, binBytes, primitive, materials, meshName) {
  const mode = primitive.mode ?? 4;
  if (mode !== 4) {
    throw new Error(`GLBLoader: unsupported primitive mode ${mode} (only TRIANGLES=4 supported)`);
  }
  const attrs = primitive.attributes ?? {};
  if (attrs.POSITION === undefined) {
    throw new Error("GLBLoader: primitive is missing required POSITION attribute");
  }

  const geometry = new THREE.BufferGeometry();
  const pos = readAccessor(gltf, binBytes, attrs.POSITION);
  geometry.setAttribute("position", new THREE.BufferAttribute(pos.array, pos.itemSize));

  if (attrs.NORMAL !== undefined) {
    const norm = readAccessor(gltf, binBytes, attrs.NORMAL);
    geometry.setAttribute("normal", new THREE.BufferAttribute(norm.array, norm.itemSize));
  }
  if (attrs.TEXCOORD_0 !== undefined) {
    const uv = readAccessor(gltf, binBytes, attrs.TEXCOORD_0);
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv.array, uv.itemSize));
  }
  let hasVertexColors = false;
  if (attrs.COLOR_0 !== undefined) {
    const col = readColorAccessorAsLinearFloat(gltf, binBytes, attrs.COLOR_0);
    geometry.setAttribute("color", new THREE.BufferAttribute(col.array, col.itemSize));
    hasVertexColors = true;
  }
  if (primitive.indices !== undefined) {
    const idx = readAccessor(gltf, binBytes, primitive.indices);
    geometry.setIndex(new THREE.BufferAttribute(idx.array, 1));
  }
  if (attrs.NORMAL === undefined) {
    geometry.computeVertexNormals();
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  let material;
  if (primitive.material !== undefined) {
    const source = materials[primitive.material];
    if (!source) {
      throw new Error(`GLBLoader: missing material ${primitive.material}`);
    }
    if (hasVertexColors && !source.vertexColors) {
      material = source.clone();
      material.vertexColors = true;
    } else {
      material = source;
    }
  } else {
    material = buildDefaultMaterial(hasVertexColors);
  }

  const mesh = new THREE.Mesh(geometry, material);
  if (meshName) mesh.name = meshName;
  return mesh;
}

function applyNodeTransform(obj, nodeDef) {
  if (Array.isArray(nodeDef.matrix) && nodeDef.matrix.length === 16) {
    const mat = new THREE.Matrix4().fromArray(nodeDef.matrix);
    mat.decompose(obj.position, obj.quaternion, obj.scale);
    return;
  }
  if (Array.isArray(nodeDef.translation) && nodeDef.translation.length === 3) {
    obj.position.set(nodeDef.translation[0], nodeDef.translation[1], nodeDef.translation[2]);
  }
  if (Array.isArray(nodeDef.rotation) && nodeDef.rotation.length === 4) {
    obj.quaternion.set(
      nodeDef.rotation[0],
      nodeDef.rotation[1],
      nodeDef.rotation[2],
      nodeDef.rotation[3],
    );
  }
  if (Array.isArray(nodeDef.scale) && nodeDef.scale.length === 3) {
    obj.scale.set(nodeDef.scale[0], nodeDef.scale[1], nodeDef.scale[2]);
  }
}

function buildNodeObject(gltf, binBytes, nodeIndex, materials) {
  const nodeDef = gltf.nodes?.[nodeIndex];
  if (!nodeDef) {
    throw new Error(`GLBLoader: missing node ${nodeIndex}`);
  }

  let obj;
  if (nodeDef.mesh !== undefined) {
    const meshDef = gltf.meshes?.[nodeDef.mesh];
    if (!meshDef) {
      throw new Error(`GLBLoader: missing mesh ${nodeDef.mesh}`);
    }
    const primitives = meshDef.primitives ?? [];
    if (primitives.length === 1 && !(nodeDef.children?.length)) {
      obj = buildPrimitiveMesh(
        gltf,
        binBytes,
        primitives[0],
        materials,
        nodeDef.name || meshDef.name || "",
      );
    } else {
      obj = new THREE.Group();
      obj.name = nodeDef.name || meshDef.name || "";
      primitives.forEach((prim, idx) => {
        const primName = primitives.length === 1
          ? (nodeDef.name || meshDef.name || "")
          : `${nodeDef.name || meshDef.name || "mesh"}_${idx}`;
        obj.add(buildPrimitiveMesh(gltf, binBytes, prim, materials, primName));
      });
    }
  } else {
    obj = new THREE.Group();
    obj.name = nodeDef.name || "";
  }

  applyNodeTransform(obj, nodeDef);
  if (nodeDef.extras !== undefined) {
    obj.userData.gltfExtras = nodeDef.extras;
  }

  for (const childIndex of nodeDef.children ?? []) {
    obj.add(buildNodeObject(gltf, binBytes, childIndex, materials));
  }
  return obj;
}

function parseGlbContainer(input) {
  const bytes = toArrayBufferSlice(input);
  if (bytes.byteLength < 12) {
    throw new Error("GLBLoader: file is too small to be a valid GLB header");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    throw new Error(`GLBLoader: invalid GLB magic 0x${magic.toString(16)}`);
  }
  const version = view.getUint32(4, true);
  if (version !== GLB_VERSION) {
    throw new Error(`GLBLoader: unsupported glTF version ${version} (expected 2)`);
  }
  const totalLength = view.getUint32(8, true);
  if (totalLength < 12 || totalLength > bytes.byteLength) {
    throw new Error(`GLBLoader: declared length ${totalLength} exceeds buffer size ${bytes.byteLength}`);
  }

  let offset = 12;
  let jsonText = null;
  let binBytes = null;
  const decoder = new TextDecoder("utf-8");

  while (offset < totalLength) {
    if (offset + 8 > totalLength) {
      throw new Error("GLBLoader: truncated chunk header");
    }
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLength > totalLength) {
      throw new Error("GLBLoader: chunk length exceeds GLB bounds");
    }
    const chunkBytes = bytes.subarray(offset, offset + chunkLength);
    if (chunkType === CHUNK_JSON) {
      jsonText = decoder.decode(chunkBytes);
    } else if (chunkType === CHUNK_BIN) {
      binBytes = chunkBytes;
    }
    offset += chunkLength;
  }

  if (jsonText === null) {
    throw new Error("GLBLoader: missing required JSON chunk");
  }

  let gltf;
  try {
    gltf = JSON.parse(jsonText);
  } catch (error) {
    throw new Error(`GLBLoader: invalid JSON chunk (${error.message})`);
  }

  if (gltf?.asset?.version && !String(gltf.asset.version).startsWith("2")) {
    throw new Error(`GLBLoader: unsupported glTF asset version ${gltf.asset.version}`);
  }
  return { gltf, binBytes };
}

/**
 * Parse a glTF 2.0 binary (.glb) buffer into Three.js scenes.
 */
export async function parseGLB(arrayBuffer) {
  const { gltf, binBytes } = parseGlbContainer(arrayBuffer);
  const textures = await buildTextures(gltf, binBytes);
  const materials = buildMaterials(gltf, textures);

  const sceneDefs = gltf.scenes ?? [];
  const scenes = sceneDefs.map((sceneDef) => {
    const root = new THREE.Group();
    if (sceneDef.name) root.name = sceneDef.name;
    if (sceneDef.extras !== undefined) root.userData.gltfExtras = sceneDef.extras;
    for (const nodeIdx of sceneDef.nodes ?? []) {
      root.add(buildNodeObject(gltf, binBytes, nodeIdx, materials));
    }
    return root;
  });

  if (!scenes.length) {
    scenes.push(new THREE.Group());
  }
  const activeIndex = gltf.scene ?? 0;
  const scene = scenes[activeIndex] ?? scenes[0];

  return {
    scene,
    scenes,
    asset: gltf.asset ?? { version: "2.0" },
    userData: gltf.extras ?? {},
  };
}

/**
 * Three.js GLTFLoader-compatible loader class for local .glb binaries.
 */
export class GLBLoader {
  parse(data, _path, onLoad, onError) {
    parseGLB(data).then(
      (result) => onLoad?.(result),
      (error) => {
        if (typeof onError === "function") onError(error);
        else console.error(error);
      },
    );
  }

  async loadAsync(url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch GLB (${response.status}): ${url}`);
    }
    const buffer = await response.arrayBuffer();
    return parseGLB(buffer);
  }

  load(url, onLoad, _onProgress, onError) {
    this.loadAsync(url).then(
      (result) => onLoad?.(result),
      (error) => {
        if (typeof onError === "function") onError(error);
        else console.error(error);
      },
    );
  }
}

export { GLBLoader as GLTFLoader };
