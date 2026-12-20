import * as THREE from "../vendor/three.module.min.js";

const SKIN_TONES = {
  person_casual: "#fde2cb",
  person_cozy: "#fce0c8",
  person_glasses: "#f2cca8",
  person_formal: "#fadcc2",
  person_active: "#f4d0ae",
  person_classic: "#fde2cc",
  person_relaxed: "#fbe0c6",
  person_maker: "#efc49e",
};

const HAIR_COLORS = {
  person_casual: "#3d2d26",
  person_cozy: "#8a563c",
  person_glasses: "#2d2828",
  person_formal: "#4f382d",
  person_active: "#3e2e2c",
  person_classic: "#965439",
  person_relaxed: "#734c37",
  person_maker: "#382c26",
};

function stdMat(color, roughness = 0.76, metalness = 0.02, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}

function addPart(parent, geometry, material, x = 0, y = 0, z = 0, opts = {}) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  if (opts.sx !== undefined || opts.sy !== undefined || opts.sz !== undefined) {
    mesh.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
  }
  if (opts.rx) mesh.rotation.x = opts.rx;
  if (opts.ry) mesh.rotation.y = opts.ry;
  if (opts.rz) mesh.rotation.z = opts.rz;
  mesh.castShadow = opts.cast ?? true;
  mesh.receiveShadow = opts.receive ?? true;
  parent.add(mesh);
  return mesh;
}

// Bake a soft face mask into the existing sphere. The local +Z side faces
// the eyes, so the shading follows the head without another render pass.
function shadeFace(mesh, strength = 1) {
  const normals = mesh.geometry.getAttribute("normal");
  const colors = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) {
    const front = THREE.MathUtils.smoothstep(normals.getZ(i), 0.38, 0.94);
    const shade = 1 - 0.62 * strength * (1 - front);
    colors.fill(shade, i * 3, i * 3 + 3);
  }
  mesh.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  mesh.material.vertexColors = true;
}

function addTube(parent, points, radius, material, radialSegments = 10, tubularSegments = 14, opts = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const geo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  return addPart(parent, geo, material, 0, 0, 0, opts);
}

function addEye(parent, rigEyes, x, y, z, opts = {}) {
  const radius = opts.radius ?? 0.0155;
  const eyeMat = opts.eyeMat ?? stdMat("#22242a", 0.14, 0.04);
  const eye = addPart(parent, new THREE.SphereGeometry(radius, 14, 12), eyeMat, x, y, z, {
    sx: opts.sx ?? 0.84,
    sy: opts.sy ?? 1.18,
    sz: opts.sz ?? 0.44,
    ry: opts.ry ?? 0,
    cast: false,
    receive: false,
  });
  if (opts.irisColor) {
    addPart(eye, new THREE.SphereGeometry(radius * 1.18, 12, 10), stdMat(opts.irisColor, 0.25), 0, 0, -radius * 0.28, {
      sx: 1.02,
      sy: 1.02,
      sz: 0.72,
      cast: false,
      receive: false,
    });
  }
  addPart(eye, new THREE.SphereGeometry(radius * 0.36, 8, 8), new THREE.MeshBasicMaterial({ color: "#ffffff" }), radius * 0.22, radius * 0.3, radius * 0.74, {
    cast: false,
    receive: false,
  });
  if (opts.doubleGlint) {
    addPart(eye, new THREE.SphereGeometry(radius * 0.18, 6, 6), new THREE.MeshBasicMaterial({ color: "#ffffff" }), -radius * 0.24, -radius * 0.28, radius * 0.76, {
      cast: false,
      receive: false,
    });
  }
  rigEyes.push({ mesh: eye, x, baseScaleY: eye.scale.y });
  return eye;
}

function addCheek(parent, x, y, z, ry = 0, radius = 0.019, color = "#f69ca0") {
  return addPart(parent, new THREE.SphereGeometry(radius, 10, 8), stdMat(color, 0.86), x, y, z, {
    sx: 1.38,
    sy: 0.68,
    sz: 0.18,
    ry,
    cast: false,
    receive: false,
  });
}

function addSmile(parent, y, z, width = 0.015, color = "#a15c53", radius = 0.0022) {
  const mat = stdMat(color, 0.7);
  return addTube(
    parent,
    [[-width, y + 0.0035, z], [0, y, z + 0.003], [width, y + 0.0035, z]],
    radius,
    mat,
    6,
    10,
    { cast: false, receive: false }
  );
}

function addCollarBell(parent, y, z, radius, collarColor, bellYOffset = -0.02, bellZOffset = 0.014) {
  const collarMat = stdMat(collarColor, 0.72);
  addPart(parent, new THREE.TorusGeometry(radius, 0.011, 8, 20), collarMat, 0, y, z, {
    rx: Math.PI / 2 - 0.18,
  });
  const goldMat = stdMat("#f0c24b", 0.35, 0.45);
  addPart(parent, new THREE.SphereGeometry(0.016, 10, 8), goldMat, 0, y + bellYOffset, z + radius + bellZOffset);
}

// Smooth vertex-sculpted hair shell with clean forehead hairline and optional bob/long drape.
function createSculptedHairGeometry(headR, style) {
  const r = headR + 0.0075;
  const geo = new THREE.SphereGeometry(r, 36, 26);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const horiz = Math.hypot(x, z);
    const angle = Math.atan2(x, z); // 0 = front center, +-PI = back
    const absA = Math.abs(angle);

    // Hairline y threshold: high across forehead, sweeping smoothly down behind ears
    const earStart = 1.05;
    const earBlend = Math.max(0, Math.min(1, (absA - earStart) / 0.55));
    const smoothEar = earBlend * earBlend * (3 - 2 * earBlend);

    let frontCut = r * 0.22;
    if (style === "parted") {
      // Gentle side-swept part curve
      frontCut = r * (0.28 + 0.12 * Math.sin(angle * 2.2 + 0.5));
    } else if (style === "bangs") {
      // Soft curved fringe with subtle wispy scalloping
      frontCut = r * (0.19 + 0.035 * Math.cos(angle * 4.5));
    } else if (style === "hat") {
      frontCut = r * 0.3;
    }

    const backCut = -r * 0.62;
    const cutY = frontCut * (1 - smoothEar) + backCut * smoothEar;

    if (y < cutY) {
      // Fold lower front vertices cleanly up to the hairline and tuck slightly inward
      const t = Math.min(1, (cutY - y) / (r * 0.8));
      y = cutY;
      const tuck = 1 - t * 0.075;
      x *= tuck;
      z *= tuck;
    }

    // Optional bob / long hair drape along the sides and back
    if (style === "bob" && absA > 1.0 && y < r * 0.05) {
      const sideFactor = Math.min(1, (absA - 1.0) / 0.65);
      const drop = Math.max(0, (r * 0.05 - y) / r);
      y -= sideFactor * drop * r * 0.42;
      const flare = 1 + sideFactor * drop * 0.12;
      x *= flare;
      z -= sideFactor * 0.004;
    } else if (style === "long" && absA > 1.05 && y < r * 0.08) {
      const sideFactor = Math.min(1, (absA - 1.05) / 0.55);
      const drop = Math.max(0, (r * 0.08 - y) / r);
      y -= sideFactor * drop * r * 0.85;
      const flare = 1 + sideFactor * drop * 0.14;
      x *= flare;
      z -= sideFactor * 0.008;
    }

    if (horiz > 0.001) {
      pos.setXYZ(i, x * 1.05, y * 0.99, z * 1.03);
    } else {
      pos.setXYZ(i, x, y * 0.99, z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

// Paint each lathe panel directly so the garment shares the original silhouette.
// Columns wrap from the front seam, rows run from hem to neckline.
function patternedTorso(profile, outfit, fabricColor) {
  const segments = 24;
  const geometry = new THREE.LatheGeometry(profile, segments).toNonIndexed();
  const colors = new Float32Array(geometry.attributes.position.count * 3);
  const cream = new THREE.Color("#fff2d6");
  const denim = new THREE.Color("#355272");
  const trim = new THREE.Color("#c45b38");
  let offset = 0;
  for (let column = 0; column < segments; column++) {
    const side = Math.min(column, segments - column - 1);
    for (let row = 0; row < profile.length - 1; row++) {
      let color = fabricColor;
      if (outfit === "apron") {
        if (row === 1 || (row === 2 && side < 4) || (row === 3 && side < 3) || (row === 4 && side === 2)) color = cream;
        if (row === 2 && side < 2) color = trim;
      } else if (outfit === "pajamas") {
        color = column % 3 === 1 ? cream : fabricColor;
      } else {
        color = side === 0 || row === 4 ? cream : fabricColor;
        if (row === 1) color = denim;
      }
      // Two triangles per panel, with independent colors across seams.
      for (let i = 0; i < 6; i++) {
        color.toArray(colors, offset);
        offset += 3;
      }
    }
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function buildHuman(g, kind, accentColor, outfit, detailed) {
  const rig = g.userData.rig;
  const skinMat = stdMat(SKIN_TONES[kind] ?? "#fde2cb", 0.74, 0.01);
  const hairMat = stdMat(HAIR_COLORS[kind] ?? "#3d2d26", 0.78, 0.02, { side: THREE.DoubleSide });
  rig.outfit = outfit;
  const outfitMat = stdMat(accentColor, 0.82);
  if (outfit === "pajamas") outfitMat.color.lerp(new THREE.Color("#cedbff"), 0.55);
  if (outfit === "coat") outfitMat.color.lerp(new THREE.Color("#355272"), 0.68);
  const creamMat = stdMat("#f8f3ea", 0.84);
  const pantColor = kind === "person_cozy" || kind === "person_relaxed"
    ? "#4d4b52"
    : kind === "person_formal"
      ? "#2a313d"
      : kind === "person_maker"
        ? "#485c72"
        : "#3e5573";
  const pantMat = stdMat(outfit === "pajamas" ? outfitMat.color : pantColor, 0.84);
  const shoeMat = stdMat(outfit === "pajamas" ? accentColor : kind === "person_formal" ? "#26282e" : "#7a533e", 0.78);

  // Cute tapered chibi legs (first child is a disposable Mesh for resource tests)
  const legH = 0.128;
  for (const lx of [-0.036, 0.036]) {
    const hip = new THREE.Group();
    hip.position.set(lx, legH, 0);
    addPart(hip, new THREE.CapsuleGeometry(0.024, 0.048, 6, 12), pantMat, 0, -0.048, 0);
    addPart(hip, new THREE.SphereGeometry(0.031, 12, 10), shoeMat, 0, -legH + 0.02, 0.012, {
      sx: 0.94,
      sy: 0.62,
      sz: 1.28,
    });
    if (kind !== "person_formal") {
      addPart(hip, new THREE.SphereGeometry(0.029, 10, 8), creamMat, 0, -legH + 0.011, 0.012, {
        sx: 0.96,
        sy: 0.32,
        sz: 1.3,
        cast: false,
      });
    }
    g.add(hip);
    rig.legs.push(hip);
  }

  // Sleek oval chibi torso (not a wide barrel)
  const torsoW = kind === "person_cozy" ? 1.04 : 0.96;
  const torsoProfile = [
    new THREE.Vector2(0.0, 0.118),
    new THREE.Vector2(0.058 * torsoW, 0.122),
    new THREE.Vector2(0.072 * torsoW, 0.148),
    new THREE.Vector2(0.068 * torsoW, 0.192),
    new THREE.Vector2(0.056, 0.236),
    new THREE.Vector2(0.036, 0.264),
    new THREE.Vector2(0.0, 0.268),
  ];
  const torso = outfit ? patternedTorso(torsoProfile, outfit, outfitMat.color) : new THREE.LatheGeometry(torsoProfile, 22);
  const fabric = outfit ? stdMat("#ffffff", 0.82, 0.02, { vertexColors: true }) : outfitMat;
  addPart(g, torso, fabric, 0, 0, 0, { sz: 0.78 });

  // Short clean neck & collar
  addPart(g, new THREE.CylinderGeometry(0.022, 0.025, 0.034, 14), skinMat, 0, 0.272, 0.002, { cast: false, receive: false });
  addPart(g, new THREE.TorusGeometry(0.034, 0.009, 8, 18), creamMat, 0, 0.262, 0.002, { rx: Math.PI / 2, sy: 0.8 });

  if (outfit === "coat") {
    addPart(g, new THREE.TorusGeometry(0.046, 0.014, 8, 20), creamMat, 0, 0.247, 0, { rx: Math.PI / 2, sy: 0.8 });
  } else if (outfit === "pajamas" || outfit === "apron") {
    for (const side of [-1, 1]) {
      addPart(g, new THREE.SphereGeometry(0.006, 8, 6), outfitMat, side * 0.032, 0.213, 0.042);
    }
  } else if (kind === "person_casual" || kind === "person_active") {
    addPart(g, new THREE.TorusGeometry(0.068 * torsoW, 0.0065, 8, 20), creamMat, 0, 0.142, 0, { rx: Math.PI / 2, sy: 0.78 });
  } else if (kind === "person_formal") {
    addPart(g, new THREE.ConeGeometry(0.022, 0.082, 10), creamMat, 0, 0.214, 0.044, { rx: Math.PI, sz: 0.42 });
    addPart(g, new THREE.CapsuleGeometry(0.007, 0.046, 4, 8), stdMat("#cf5252", 0.68), 0, 0.212, 0.055);
  } else if (kind === "person_classic") {
    for (const by of [0.224, 0.192, 0.16]) {
      addPart(g, new THREE.SphereGeometry(0.0075, 8, 8), creamMat, 0, by, 0.055 + (0.224 - by) * 0.12, { sz: 0.55 });
    }
  } else if (kind === "person_maker") {
    addPart(g, new THREE.CylinderGeometry(0.059, 0.071, 0.078, 18), creamMat, 0, 0.214, 0, { sz: 0.79, sx: 0.99 });
    for (const sx of [-0.028, 0.028]) {
      addPart(g, new THREE.CapsuleGeometry(0.009, 0.072, 4, 8), outfitMat, sx, 0.218, 0.041, { rx: -0.2 });
    }
    addPart(g, new THREE.SphereGeometry(0.01, 8, 8), stdMat("#ebbd52", 0.4, 0.25), 0, 0.168, 0.064, { sz: 0.55 });
  }

  // Slender cute arms + little round hands
  for (const ax of [-0.074, 0.074]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(ax, 0.238, 0);
    shoulder.rotation.z = ax < 0 ? -0.22 : 0.22;
    const armMat = !outfit && kind === "person_maker" ? creamMat : outfitMat;
    addPart(shoulder, new THREE.CapsuleGeometry(0.019, 0.06, 6, 12), armMat, 0, -0.042, 0);
    addPart(shoulder, new THREE.SphereGeometry(0.019, 12, 10), skinMat, 0, -0.084, 0.003);
    g.add(shoulder);
    rig.arms.push(shoulder);
  }

  // Soft Nendoroid/Animal-Crossing rounded head (no harsh self-shadowing across the face)
  const firstHeadPart = g.children.length;
  const headY = 0.37;
  const headR = 0.106;
  addPart(g, new THREE.SphereGeometry(headR, 26, 22), skinMat, 0, headY, 0, {
    sx: 1.04,
    sy: 0.95,
    sz: 0.97,
    cast: true,
    receive: false,
  });
  for (const ex of [-0.106, 0.106]) {
    addPart(g, new THREE.SphereGeometry(0.02, 12, 10), skinMat, ex, headY - 0.01, -0.004, {
      sx: 0.66,
      sy: 0.9,
      sz: 0.68,
      cast: false,
      receive: false,
    });
  }

  // Kawaii face: large lower-set glossy eyes with dual highlights, selective subtle blush, tiny sweet smile
  const eyeY = headY - 0.012;
  const hasBlush = kind === "person_cozy" || kind === "person_classic" || kind === "person_relaxed";
  for (const ex of [-0.036, 0.036]) {
    addEye(g, rig.eyes, ex, eyeY, 0.094, {
      radius: detailed ? 0.0185 : 0.0165,
      sx: 0.82,
      sy: 1.15,
      sz: 0.34,
      ry: ex < 0 ? -0.18 : 0.18,
      doubleGlint: true,
    });
    if (hasBlush) {
      addCheek(g, ex * 1.56, eyeY - 0.023, 0.084, ex < 0 ? -0.36 : 0.36, 0.0145, "#f6b0ae");
    }
    addPart(g, new THREE.CapsuleGeometry(0.0026, 0.016, 4, 6), hairMat, ex, eyeY + 0.026, 0.097, {
      rz: Math.PI / 2 + (ex < 0 ? 0.12 : -0.12),
      cast: false,
      receive: false,
    });
  }
  rig.smile = addSmile(g, eyeY - 0.028, 0.092, 0.013, "#a86157", 0.0021);

  // Smooth continuous vertex-sculpted hairstyle
  const hairStyle = kind === "person_cozy"
    ? "bob"
    : kind === "person_relaxed"
      ? "long"
      : kind === "person_formal" || kind === "person_classic"
        ? "parted"
        : kind === "person_maker"
          ? "hat"
          : "bangs";
  const hairGeo = createSculptedHairGeometry(headR, hairStyle);
  addPart(g, hairGeo, hairMat, 0, headY + 0.004, -0.004, { cast: true, receive: false });

  // Distinct cute accessories per human kind
  if (kind === "person_glasses") {
    const glassMat = stdMat("#5c4738", 0.35, 0.45);
    for (const gx of [-0.036, 0.036]) {
      addPart(g, new THREE.TorusGeometry(0.024, 0.0028, 8, 20), glassMat, gx, eyeY, 0.104, {
        ry: gx < 0 ? -0.14 : 0.14,
        cast: false,
        receive: false,
      });
    }
    addPart(g, new THREE.CapsuleGeometry(0.0024, 0.02, 4, 6), glassMat, 0, eyeY + 0.002, 0.106, {
      rz: Math.PI / 2,
      cast: false,
      receive: false,
    });
  } else if (kind === "person_active") {
    addPart(g, new THREE.TorusGeometry(0.095, 0.012, 8, 22), stdMat("#f26d5b", 0.68), 0, headY + 0.044, 0.004, {
      rx: Math.PI / 2 - 0.34,
      cast: false,
    });
    addPart(g, new THREE.CapsuleGeometry(0.031, 0.068, 6, 12), hairMat, 0, headY + 0.068, -0.112, { rx: -0.78 });
    addPart(g, new THREE.TorusGeometry(0.023, 0.007, 6, 12), creamMat, 0, headY + 0.084, -0.084, { rx: 0.72 });
  } else if (kind === "person_classic") {
    addPart(g, new THREE.SphereGeometry(0.044, 14, 12), hairMat, 0, headY + 0.118, -0.036);
    addPart(g, new THREE.TorusGeometry(0.034, 0.007, 6, 16), creamMat, 0, headY + 0.098, -0.028, { rx: Math.PI / 2 - 0.35 });
    for (const ex of [-0.106, 0.106]) {
      addPart(g, new THREE.SphereGeometry(0.0085, 8, 8), creamMat, ex, headY - 0.022, 0.002, { cast: false });
    }
  } else if (kind === "person_maker") {
    const hatMat = stdMat("#edc14c", 0.5, 0.1);
    addPart(g, new THREE.SphereGeometry(headR + 0.014, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.48), hatMat, 0, headY + 0.034, -0.002, {
      sx: 1.07,
      sy: 0.86,
      sz: 1.06,
      cast: false,
      receive: false,
    });
    addPart(g, new THREE.CylinderGeometry(0.114, 0.12, 0.012, 18, 1, false, -0.85, 1.7), hatMat, 0, headY + 0.04, 0.036, {
      rx: 0.12,
      cast: false,
      receive: false,
    });
    addPart(g, new THREE.CapsuleGeometry(0.013, 0.082, 4, 8), hatMat, 0, headY + 0.116, -0.002, {
      rx: Math.PI / 2,
      cast: false,
    });
  }
  pivotHead(g, rig, firstHeadPart, headY);
}

// The face, hair and accessories share one pivot for nods and attention.
function pivotHead(group, rig, first, y) {
  const head = new THREE.Group();
  head.position.y = y;
  for (const part of group.children.slice(first)) {
    part.position.y -= y;
    head.add(part);
  }
  group.add(head);
  rig.head = head;
}

function buildPet(ctx, g, kind, accentColor, x, z) {
  const rig = g.userData.rig;
  const detailed = ctx.quality !== "low";
  const furMat = stdMat(accentColor, 0.8);
  // Fade the extra contrast towards white so the head and ears match the coat.
  const { r, g: green, b } = furMat.color;
  const contrast = detailed ? 1 - THREE.MathUtils.smoothstep(Math.min(r, green, b), 0.4, 0.9) : 0;
  const creamMat = stdMat("#f7f0e4", 0.84);
  const darkMat = stdMat("#2b2625", 0.55);
  const isFox = kind === "fox";
  const isHusky = kind === "dog_husky";
  const isShiba = kind === "dog_shiba";
  const isCat = kind === "cat";

  // Plump rounded plush body
  const body = new THREE.Group();
  g.add(body);
  addPart(body, new THREE.SphereGeometry(0.084, 20, 16), furMat, 0, 0.105, -0.018, {
    sx: isFox ? 0.88 : 0.98,
    sy: 0.9,
    sz: 1.24,
  });
  addPart(body, new THREE.SphereGeometry(0.056, 14, 12), creamMat, 0, 0.098, 0.034, {
    sx: 0.95,
    sy: 0.88,
    sz: 0.72,
    cast: false,
  });

  // 4 soft capsule legs with cute paws
  const pawMat = isFox ? darkMat : creamMat;
  for (const [lx, lz] of [[-0.048, 0.046], [0.048, 0.046], [-0.048, -0.068], [0.048, -0.068]]) {
    const joint = new THREE.Group();
    joint.position.set(lx, 0.068, lz);
    addPart(joint, new THREE.CapsuleGeometry(0.021, 0.032, 6, 10), isFox ? darkMat : furMat, 0, -0.028, 0);
    addPart(joint, new THREE.SphereGeometry(0.023, 10, 8), pawMat, 0, -0.052, 0.008, { sy: 0.72, sz: 1.18 });
    g.add(joint);
    rig.legs.push(joint);
  }

  // Cute collar & bell
  const collarColor = isCat ? "#ef7d6c" : isShiba ? "#d9534f" : isHusky ? "#529cb8" : isFox ? "#6ea67a" : "#5e8cc4";
  addCollarBell(body, 0.15, 0.048, 0.054, collarColor);

  // Big charming head
  const head = new THREE.Group();
  head.position.set(0, 0.218, 0.072);
  g.add(head);
  const face = addPart(head, new THREE.SphereGeometry(0.088, 22, 18), contrast ? furMat.clone() : furMat, 0, 0, 0, {
    sx: 1.07,
    sy: 0.95,
    sz: isFox ? 1.02 : 0.96,
  });

  if (contrast) shadeFace(face, contrast);

  if (isCat) {
    const earMat = contrast ? stdMat(furMat.color.clone().multiplyScalar(1 - 0.68 * contrast), 0.8) : furMat;
    rig.ears = [];
    for (const sx of [-0.042, 0.042]) {
      addPart(head, new THREE.SphereGeometry(0.036, 12, 10), creamMat, sx * 0.56, -0.026, 0.064, { sx: 1.05, sy: 0.82, sz: 0.75 });
      rig.ears.push(addPart(head, new THREE.ConeGeometry(detailed ? 0.036 : 0.03, 0.058, 12), earMat, sx * 1.15, 0.088, -0.005, { sz: 0.52, rz: sx < 0 ? 0.26 : -0.26 }));
      rig.ears.push(addPart(head, new THREE.ConeGeometry(0.017, 0.036, 10), stdMat("#f4a6b0", 0.78), sx * 1.15, 0.083, 0.007, { sz: 0.4, rz: sx < 0 ? 0.26 : -0.26, cast: false }));
      for (const wy of [-0.016, -0.028]) {
        addPart(head, new THREE.CapsuleGeometry(0.0022, 0.042, 4, 6), darkMat, sx * 1.85, wy, 0.058, {
          rz: Math.PI / 2 + (sx < 0 ? -0.15 : 0.15),
          cast: false,
        });
      }
    }
    addPart(head, new THREE.SphereGeometry(0.013, 10, 8), stdMat("#f18c98", 0.6), 0, -0.014, 0.09, { sx: 1.2, sy: 0.85 });
    for (const ex of [-0.034, 0.034]) {
      addEye(head, rig.eyes, ex, detailed ? 0.016 : 0.008, 0.075, { radius: detailed ? 0.019 : 0.0155, ry: ex < 0 ? -0.22 : 0.22, sz: 0.68 });
      addCheek(head, ex * 1.65, -0.018, 0.062, ex < 0 ? -0.45 : 0.45, 0.0135, "#f5aba9");
    }
  } else {
    // Muzzle & facial markings for dogs / fox
    addPart(head, new THREE.SphereGeometry(isFox ? 0.036 : 0.042, 14, 12), creamMat, 0, -0.024, isFox ? 0.078 : 0.068, {
      sx: isFox ? 0.95 : 1.12,
      sy: 0.82,
      sz: isFox ? 1.28 : 1.0,
    });
    if (isShiba || isHusky || isFox) {
      for (const cx of [-0.046, 0.046]) {
        addPart(head, new THREE.SphereGeometry(0.044, 12, 10), creamMat, cx, -0.024, 0.042, { sx: 1.05, sy: 0.82, sz: 0.82, cast: false });
      }
    }
    if (isHusky) {
      addPart(head, new THREE.SphereGeometry(0.024, 12, 10), creamMat, 0, 0.026, 0.074, { sx: 0.72, sy: 1.45, sz: 0.55, cast: false });
    }
    if (isShiba) {
      for (const bx of [-0.03, 0.03]) {
        addPart(head, new THREE.SphereGeometry(0.011, 8, 8), creamMat, bx, 0.034, 0.074, { sx: 1.1, sy: 0.8, sz: 0.55, cast: false });
      }
    }
    addPart(head, new THREE.SphereGeometry(0.014, 10, 8), darkMat, 0, -0.01, isFox ? 0.122 : 0.108, { sx: 1.25, sy: 0.88 });

    if (kind === "dog") {
      // Soft floppy ears
      const earMat = stdMat("#7d5239", 0.82);
      for (const ex of [-0.088, 0.088]) {
        addPart(head, new THREE.CapsuleGeometry(0.024, 0.056, 6, 10), earMat, ex, -0.008, -0.008, {
          sx: 0.75,
          rz: ex < 0 ? 0.28 : -0.28,
        });
      }
    } else {
      // Pointed ears (Shiba, Husky, Fox)
      const earScale = isFox ? 1.22 : 1.0;
      for (const ex of [-0.05, 0.05]) {
        addPart(head, new THREE.ConeGeometry(0.029 * earScale, 0.064 * earScale, 12), furMat, ex * 1.08, 0.088 * earScale, -0.006, {
          sz: 0.52,
          rz: ex < 0 ? 0.25 : -0.25,
        });
        addPart(head, new THREE.ConeGeometry(0.017 * earScale, 0.04 * earScale, 10), creamMat, ex * 1.08, 0.082 * earScale, 0.006, {
          sz: 0.36,
          rz: ex < 0 ? 0.25 : -0.25,
          cast: false,
        });
        if (isFox) {
          addPart(head, new THREE.ConeGeometry(0.022, 0.036, 12), darkMat, ex * 1.18, 0.122, -0.006, {
            sz: 0.56,
            rz: ex < 0 ? 0.25 : -0.25,
          });
        }
      }
    }

    for (const ex of [-0.033, 0.033]) {
      addEye(head, rig.eyes, ex, 0.012, 0.073, {
        radius: (isFox ? 0.016 : 0.0145) * (detailed ? 1.16 : 1),
        ry: ex < 0 ? -0.2 : 0.2,
        sz: 0.68,
        irisColor: isHusky ? "#68b5e8" : null,
      });
    }
  }

  // Curved wagging tail
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.118, -0.112);
  if (isShiba) {
    addTube(tailPivot, [[0, 0, 0], [0, 0.055, -0.028], [0.022, 0.095, 0.012], [0, 0.072, 0.042]], 0.019, furMat, 8, 16);
    addPart(tailPivot, new THREE.SphereGeometry(0.02, 10, 8), creamMat, 0, 0.072, 0.042);
  } else if (isFox) {
    addTube(tailPivot, [[0, 0, 0], [0, 0.042, -0.055], [0, 0.085, -0.115]], 0.032, furMat, 10, 14);
    addPart(tailPivot, new THREE.SphereGeometry(0.034, 12, 10), creamMat, 0, 0.092, -0.128, { sx: 0.9, sy: 0.9, sz: 1.25 });
  } else if (isCat) {
    addTube(tailPivot, [[0, 0, 0], [0, 0.045, -0.055], [0, 0.11, -0.048], [0, 0.145, -0.07]], 0.014, furMat, 8, 16);
  } else {
    addTube(tailPivot, [[0, 0, 0], [0, 0.05, -0.048], [0, 0.105, -0.032]], 0.019, furMat, 8, 12);
    if (isHusky) addPart(tailPivot, new THREE.SphereGeometry(0.02, 10, 8), creamMat, 0, 0.108, -0.032);
  }
  g.add(tailPivot);
  const tuckedTail = new THREE.Group();
  const tip = [-0.045, 0.052, 0.065];
  addTube(tuckedTail, [[0, 0.062, -0.112], [-0.082, 0.047, -0.09], [-0.103, 0.044, -0.01], tip], isFox ? 0.029 : 0.017, furMat);
  if (isFox) addPart(tuckedTail, new THREE.SphereGeometry(0.03, 10, 8), creamMat, ...tip);
  tuckedTail.visible = false;
  g.add(tuckedTail);
  rig.petPose = { body, head, tailPivot, tuckedTail, fox: isFox };
  ctx.animatedTails.push({ pivot: tailPivot, phase: x * 1.7 + z, owner: g });
}

function buildRobot(g, accentColor, detailed) {
  const rig = g.userData.rig;
  const shellMat = stdMat("#f1f5f8", 0.36, 0.12);
  const accentMat = stdMat(accentColor, 0.48, 0.15);
  const visorMat = stdMat("#1c2734", 0.2, 0.25);
  const darkMat = stdMat("#3a4552", 0.55, 0.2);

  for (const lx of [-0.046, 0.046]) {
    const hip = new THREE.Group();
    hip.position.set(lx, 0.105, 0);
    addPart(hip, new THREE.CapsuleGeometry(0.028, 0.038, 6, 12), shellMat, 0, -0.042, 0);
    addPart(hip, new THREE.SphereGeometry(0.034, 12, 10), accentMat, 0, -0.082, 0.012, { sx: 0.98, sy: 0.65, sz: 1.26 });
    g.add(hip);
    rig.legs.push(hip);
  }

  const bodyProfile = [
    new THREE.Vector2(0.0, 0.092),
    new THREE.Vector2(0.072, 0.1),
    new THREE.Vector2(0.09, 0.145),
    new THREE.Vector2(0.076, 0.205),
    new THREE.Vector2(0.052, 0.235),
    new THREE.Vector2(0.0, 0.24),
  ];
  addPart(g, new THREE.LatheGeometry(bodyProfile, 22), shellMat);
  addPart(g, new THREE.TorusGeometry(0.05, 0.009, 8, 18), accentMat, 0, 0.232, 0, { rx: Math.PI / 2 });
  addPart(g, new THREE.SphereGeometry(0.03, 12, 10), accentMat, 0, 0.162, 0.078, { sz: 0.45 });
  addPart(g, new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: "#8ff2be" }), 0, 0.162, 0.088, { sz: 0.45, cast: false });

  for (const ax of [-0.094, 0.094]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(ax, 0.208, 0);
    shoulder.rotation.z = ax < 0 ? -0.34 : 0.34;
    addPart(shoulder, new THREE.CapsuleGeometry(0.022, 0.052, 6, 10), shellMat, 0, -0.036, 0);
    addPart(shoulder, new THREE.SphereGeometry(0.023, 10, 8), accentMat, 0, -0.075, 0);
    g.add(shoulder);
    rig.arms.push(shoulder);
  }

  const firstHeadPart = g.children.length;
  const headY = 0.312;
  addPart(g, new THREE.SphereGeometry(0.104, 24, 18), shellMat, 0, headY, 0, { sx: 1.12, sy: 0.88, sz: 0.94 });
  addPart(g, new THREE.SphereGeometry(0.084, 20, 14), visorMat, 0, headY - 0.004, 0.036, { sx: 1.08, sy: 0.72, sz: 0.78, cast: false });
  const glowEyeMat = new THREE.MeshBasicMaterial({ color: "#6ef0ff" });
  for (const ex of [-0.038, 0.038]) {
    addEye(g, rig.eyes, ex, headY, 0.095, { radius: detailed ? 0.018 : 0.015, eyeMat: glowEyeMat, sx: 0.95, sy: 1.15, sz: 0.65 });
    addCheek(g, ex * 1.48, headY - 0.022, 0.086, ex < 0 ? -0.35 : 0.35, 0.012, "#ff9db0");
    addPart(g, new THREE.SphereGeometry(0.028, 12, 10), accentMat, ex * 2.95, headY, 0, { sx: 0.55, sy: 1.05, sz: 0.95 });
  }
  addPart(g, new THREE.CapsuleGeometry(0.008, 0.052, 4, 8), darkMat, 0, headY + 0.11, 0);
  addPart(g, new THREE.SphereGeometry(0.022, 12, 10), new THREE.MeshBasicMaterial({ color: "#8ff2be" }), 0, headY + 0.15, 0, { cast: false });
  pivotHead(g, rig, firstHeadPart, headY);
}

function buildMori(g, accentColor, readingBook, detailed) {
  const rig = g.userData.rig;
  const moriMat = stdMat(accentColor, 0.76);
  const darkMat = stdMat("#253022", 0.2);

  const face = addPart(g, new THREE.SphereGeometry(0.145, 24, 18), moriMat, 0, 0.14, 0, { sx: 1.0, sy: 1.08, sz: 0.95 });
  if (detailed) shadeFace(face);
  for (const ex of [-0.045, 0.045]) {
    addEye(g, rig.eyes, ex, detailed ? 0.176 : 0.16, 0.132, { radius: detailed ? 0.019 : 0.015, eyeMat: darkMat, sx: 0.95, sy: 1.1, sz: 0.7 });
    addCheek(g, ex * 1.6, 0.13, 0.128, ex < 0 ? -0.25 : 0.25, 0.02, "#f39d89");
  }
  rig.smile = addSmile(g, 0.127, 0.138, 0.018, "#594636", 0.003);
  rig.smile.visible = false;
  addPart(g, new THREE.CylinderGeometry(0.01, 0.013, 0.085, 10), stdMat("#5e8744", 0.7), 0, 0.31, 0);
  const leafMat = detailed ? stdMat(moriMat.color.clone().multiplyScalar(0.23)) : moriMat;
  for (const [lx, rot] of [[-0.042, 0.45], [0.042, -0.45]]) {
    const leaf = addPart(g, new THREE.SphereGeometry(0.04, 12, 10), leafMat, lx, 0.35, 0, { sx: 1.3, sy: detailed ? 0.52 : 0.38, sz: 0.75, rz: rot });
    rig.leaves.push({ mesh: leaf, baseRotZ: rot });
  }
  if (readingBook) {
    addPart(g, new THREE.BoxGeometry(0.17, 0.018, 0.12), stdMat("#4e779a", 0.7), 0, 0.1, 0.155, { rx: 0.48 });
    addPart(g, new THREE.BoxGeometry(0.15, 0.016, 0.1), stdMat("#f7f1e3", 0.9), 0, 0.11, 0.16, { rx: 0.48 });
  }
}

export const PROCEDURAL_CHARACTER_KINDS = [
  "mori",
  "person_casual",
  "person_cozy",
  "person_glasses",
  "person_formal",
  "person_active",
  "person_classic",
  "person_relaxed",
  "person_maker",
  "robot",
  "cat",
  "dog",
  "dog_shiba",
  "dog_husky",
  "fox",
];

export function buildCharacterModel(ctx, g, kind, accentColor, { readingBook = false, x = 0, z = 0, outfit = null } = {}) {
  const detailed = ctx.quality !== "low";
  if (kind === "mori") {
    buildMori(g, accentColor, readingBook, detailed);
  } else if (kind.startsWith("person_")) {
    buildHuman(g, kind, accentColor, outfit, detailed);
  } else if (kind === "robot") {
    buildRobot(g, accentColor, detailed);
  } else {
    buildPet(ctx, g, kind, accentColor, x, z);
  }
}
