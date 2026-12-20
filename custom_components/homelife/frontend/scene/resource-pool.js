import * as THREE from "../vendor/three.module.min.js";

function buildRoundedBoxGeometry(w, h, d, radius, segments = 2) {
  const bevel = Math.min(radius, w * 0.22, h * 0.22, d * 0.22);
  if (bevel < 0.002) return new THREE.BoxGeometry(w, h, d);
  const innerW = Math.max(0.002, w - 2 * bevel);
  const innerD = Math.max(0.002, d - 2 * bevel);
  const innerH = Math.max(0.002, h - 2 * bevel);
  const r = Math.min(bevel * 0.65, innerW * 0.45, innerD * 0.45);
  const hw = innerW / 2;
  const hd = innerD / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerH,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: segments,
    curveSegments: Math.max(3, segments + 2),
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

// Project a subdivided cube onto a superellipsoid. Matching normals along
// duplicated UV edges keep the upholstery smooth without welding the seams.
function buildCushionGeometry(quilt) {
  const geo = new THREE.BoxGeometry(2, 2, 2, quilt ? 40 : 10, 6, quilt ? 12 : 10);
  const { position, normal, uv } = geo.attributes;
  const power = quilt ? 12 : 4;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const scale = Math.pow(x ** power + y ** power + z ** power, -1 / power);
    const u = x * scale, v = y * scale, w = z * scale;
    let top = v;
    if (quilt && v > 0) {
      // Leave the centre at full height for the sleeping anchor.
      top -= 0.18 * v ** 4 * Math.sin(2.5 * Math.PI * u) ** 8;
    }
    position.setXYZ(i, u / 2, top / 2, w / 2);
    if (!quilt) {
      normal.setXYZ(i, u ** 3, v ** 3, w ** 3);
      uv.setXY(i, uv.getX(i) * 0.4, uv.getY(i) * 0.4);
    }
  }
  if (quilt) geo.computeVertexNormals();
  else geo.normalizeNormals();
  return geo;
}

export function createResourcePool() {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitPlane = new THREE.PlaneGeometry(1, 1);
  const unitSphere = new THREE.SphereGeometry(1, 12, 10);
  const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 14);
  const unitEdgesPlane = new THREE.EdgesGeometry(unitPlane);
  const unitEdgesBox = new THREE.EdgesGeometry(unitBox);

  const sharedGeometries = new Set([
    unitBox,
    unitPlane,
    unitSphere,
    unitCylinder,
    unitEdgesPlane,
    unitEdgesBox,
  ]);

  const matInvisibleHit = new THREE.MeshBasicMaterial({ visible: false });
  const sharedMaterials = new Set([matInvisibleHit]);
  const ownedMaterials = new Set([matInvisibleHit]);

  const roundedBoxes = new Map();
  const details = new Map();
  const cushions = new Map();
  const standardMats = new Map();
  const shadowBlobMats = new Map();

  function getDetailGeometry(key, build) {
    if (!details.has(key)) {
      const geometry = build();
      details.set(key, geometry);
      sharedGeometries.add(geometry);
    }
    return details.get(key);
  }

  function getCushion(quilt = false) {
    if (!cushions.has(quilt)) {
      const geometry = buildCushionGeometry(quilt);
      cushions.set(quilt, geometry);
      sharedGeometries.add(geometry);
    }
    return cushions.get(quilt);
  }

  function getRoundedBox(w, h, d, radius = 0.025, segments = 2) {
    const key = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}|${radius.toFixed(3)}|${segments}`;
    let geo = roundedBoxes.get(key);
    if (!geo) {
      geo = buildRoundedBoxGeometry(w, h, d, radius, segments);
      roundedBoxes.set(key, geo);
      sharedGeometries.add(geo);
    }
    return geo;
  }

  function getStandardMat(color, roughness = 0.85, metalness = 0, map = null) {
    const key = `${color}|${roughness.toFixed(2)}|${metalness.toFixed(2)}|${map?.id ?? ""}`;
    let mat = standardMats.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color, roughness, metalness, map });
      standardMats.set(key, mat);
      sharedMaterials.add(mat);
      ownedMaterials.add(mat);
    }
    return mat;
  }

  function getShadowBlobMat(texBlob, opacity = 0.65) {
    const key = `${texBlob?.id}|${opacity}`;
    let mat = shadowBlobMats.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        map: texBlob,
        transparent: true,
        opacity,
        depthWrite: false,
      });
      shadowBlobMats.set(key, mat);
      sharedMaterials.add(mat);
      ownedMaterials.add(mat);
    }
    return mat;
  }

  function dispose() {
    for (const geo of sharedGeometries) geo.dispose();
    for (const mat of ownedMaterials) {
      sharedMaterials.delete(mat);
      mat.dispose();
    }
    roundedBoxes.clear();
    details.clear();
    cushions.clear();
    standardMats.clear();
    shadowBlobMats.clear();
    sharedGeometries.clear();
    ownedMaterials.clear();
    sharedMaterials.clear();
  }

  return {
    unitBox,
    unitPlane,
    unitSphere,
    unitCylinder,
    unitEdgesPlane,
    unitEdgesBox,
    matInvisibleHit,
    sharedGeometries,
    sharedMaterials,
    getRoundedBox,
    getDetailGeometry,
    getCushion,
    getStandardMat,
    getShadowBlobMat,
    dispose,
  };
}
