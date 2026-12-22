import * as THREE from "../vendor/three.module.min.js";
import { buildClayHuman, buildClayPet } from "./clay-residents.js";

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
  // The chest light and the antenna change color with what the robot feels (companion-motion.js).
  rig.lamps = [addPart(g, new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: "#8ff2be" }), 0, 0.162, 0.088, { sz: 0.45, cast: false })];

  for (const ax of [-0.094, 0.094]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(ax, 0.208, 0);
    shoulder.rotation.z = ax < 0 ? -0.34 : 0.34;
    addPart(shoulder, new THREE.CapsuleGeometry(0.022, 0.052, 6, 10), shellMat, 0, -0.036, 0);
    addPart(shoulder, new THREE.SphereGeometry(0.023, 10, 8), accentMat, 0, -0.075, 0);
    g.add(shoulder);
    rig.arms.push(shoulder);
  }
  rig.handReach = 0.075;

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
  rig.lamps.push(addPart(g, new THREE.SphereGeometry(0.022, 12, 10), new THREE.MeshBasicMaterial({ color: "#8ff2be" }), 0, headY + 0.15, 0, { cast: false }));
  pivotHead(g, rig, firstHeadPart, headY);
}

function buildMori(g, accentColor, readingBook, detailed) {
  const rig = g.userData.rig;
  const moriMat = stdMat(accentColor, 0.76);
  const darkMat = stdMat("#253022", 0.2);

  // Body, face and leaves lean together from the ground; a book, a tool or a prop stays on the group.
  const trunk = rig.trunk = new THREE.Group();
  g.add(trunk);
  const face = addPart(trunk, new THREE.SphereGeometry(0.145, 24, 18), moriMat, 0, 0.14, 0, { sx: 1.0, sy: 1.08, sz: 0.95 });
  if (detailed) shadeFace(face);
  for (const ex of [-0.045, 0.045]) {
    addEye(trunk, rig.eyes, ex, detailed ? 0.176 : 0.16, 0.132, { radius: detailed ? 0.019 : 0.015, eyeMat: darkMat, sx: 0.95, sy: 1.1, sz: 0.7 });
    addCheek(trunk, ex * 1.6, 0.13, 0.128, ex < 0 ? -0.25 : 0.25, 0.02, "#f39d89");
  }
  rig.smile = addSmile(trunk, 0.127, 0.138, 0.018, "#594636", 0.003);
  rig.smile.visible = false;
  addPart(trunk, new THREE.CylinderGeometry(0.01, 0.013, 0.085, 10), stdMat("#5e8744", 0.7), 0, 0.31, 0);
  const leafMat = detailed ? stdMat(moriMat.color.clone().multiplyScalar(0.23)) : moriMat;
  for (const [lx, rot] of [[-0.042, 0.45], [0.042, -0.45]]) {
    const leaf = addPart(trunk, new THREE.SphereGeometry(0.04, 12, 10), leafMat, lx, 0.35, 0, { sx: 1.3, sy: detailed ? 0.52 : 0.38, sz: 0.75, rz: rot });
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
    buildClayHuman(ctx, g, kind, accentColor, outfit);
  } else if (kind === "robot") {
    buildRobot(g, accentColor, detailed);
  } else {
    buildClayPet(ctx, g, kind, accentColor, x, z);
  }
}
