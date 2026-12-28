// Clay-toy residents: chunky soft figures whose body, head and hair are each one seamless mesh
// meshed from signed-distance shapes, with glossy bead eyes. The body is skinned to the rig's own
// joints (pelvis, spine, hips, knees, shoulders and elbows for people; leg pivots for pets), so every
// pose in character-motion.js drives it unchanged. Joint positions match the previous models so
// props, seats and gestures still line up; a hand socket at each hand ball holds props.
import { buildCuteHead } from "./cute-head.js";
import { attachHead, PET_HEAD_AT } from "./pet-neck.js";
import * as THREE from "../vendor/three.module.min.js";
import {
  chain, cone, ellipsoid, fieldOf, frontZ, grow, paintSurface,
  smax, smoothColors, sphere, squash, surfaceGeometry, surfaceOf, torus,
} from "./sdf-mesh.js";

// Grid cell per quality: about 6k / 12k / 20k triangles for a person.
const CELL = { low: 0.0135, balanced: 0.0102, high: 0.0079 };

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const hex = (color) => `#${new THREE.Color(color).getHexString()}`;
function shade(color, f) {
  const c = new THREE.Color(color);
  if (f > 1) c.lerp(new THREE.Color("#ffffff"), f - 1);
  else c.multiplyScalar(f);
  return `#${c.getHexString()}`;
}

// ------------------------------------------------------------------ caches
// Surfaces depend only on the shape; colors on the shape and palette. Both are plain typed arrays
// shared by every resident; each resident wraps them in geometries of its own.
const surfaces = new Map();
const paints = new Map();
const PAINT_LIMIT = 96;
function surfaceFor(key, make) {
  if (!surfaces.has(key)) surfaces.set(key, make());
  return surfaces.get(key);
}
function colorsFor(key, make) {
  let colors = paints.get(key);
  if (colors) {
    paints.delete(key);
  } else {
    colors = make();
    if (paints.size >= PAINT_LIMIT) paints.delete(paints.keys().next().value);
  }
  paints.set(key, colors);
  return colors;
}

// ------------------------------------------------------------------ materials
const materials = new Map();
function material(key, make, ctx) {
  if (!materials.has(key)) materials.set(key, make());
  const mat = materials.get(key);
  ctx?.sharedMaterials?.add(mat);
  return mat;
}
// Matte clay with a soft rim light and lightweight subsurface warmth that lifts the silhouette.
// Optional weave > 0 adds a bind-pose fabric micro-grain and matte roughness to clothing zones.
const CLAY_SSS_UNIFORMS = {
  uSssDir: { value: new THREE.Vector3(-0.5, 0.7, 0.4).normalize() },
  uSssStrength: { value: 1.0 },
};

export function setClaySssLight(direction, strength = 1.0) {
  if (direction && direction.lengthSq?.() > 1e-6) {
    CLAY_SSS_UNIFORMS.uSssDir.value.copy(direction).normalize();
  }
  CLAY_SSS_UNIFORMS.uSssStrength.value = Math.max(0, Math.min(1.5, Number(strength) || 0));
}

function clay(ctx, roughness = 0.64, rim = 0.12, weave = 0) {
  return material(`clay|${roughness}|${rim}|${weave}`, () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness, metalness: 0 });
    const rimValue = new THREE.Vector2(rim, 3);
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRim = { value: rimValue };
      shader.uniforms.uWeave = { value: weave };
      shader.uniforms.uSssDir = CLAY_SSS_UNIFORMS.uSssDir;
      shader.uniforms.uSssStrength = CLAY_SSS_UNIFORMS.uSssStrength;
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", "varying vec3 vClayPos;\nvoid main() {")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvClayPos = position;");
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform vec2 uRim;\nuniform float uWeave;\nuniform vec3 uSssDir;\nuniform float uSssStrength;\nvarying vec3 vClayPos;\nvoid main() {")
        .replace("#include <color_fragment>", `#include <color_fragment>
        float clayClothMask = 0.0;
        float clayGrain = 0.0;
        if (uWeave > 0.0) {
          float yMask = smoothstep(0.048, 0.060, vClayPos.y) * (1.0 - smoothstep(0.264, 0.278, vClayPos.y));
          float handDist = length(vec2(abs(vClayPos.x) - 0.140, vClayPos.y - 0.172));
          float handMask = smoothstep(0.026, 0.036, handDist);
          clayClothMask = yMask * handMask;
          float wx = sin(vClayPos.x * 580.0 + vClayPos.z * 260.0);
          float wy = sin(vClayPos.y * 620.0);
          float rib = sin(vClayPos.x * 340.0) * 0.28;
          clayGrain = (wx * wy * 0.65 + rib) * uWeave * clayClothMask;
          diffuseColor.rgb *= (1.0 + clayGrain * 0.024);
        }`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        if (uWeave > 0.0) {
          roughnessFactor = clamp(roughnessFactor + uWeave * clayClothMask * 0.20 + clayGrain * 0.03, 0.04, 1.0);
        }`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        if (uWeave > 0.0) {
          vec3 clayDx = dFdx(vViewPosition);
          vec3 clayDy = dFdy(vViewPosition);
          float clayHx = dFdx(clayGrain);
          float clayHy = dFdy(clayGrain);
          vec3 clayGrad = cross(clayDy, normal) * clayHx + cross(normal, clayDx) * clayHy;
          float clayDet = dot(clayDx, cross(clayDy, normal));
          if (clayClothMask > 0.01 && abs(clayDet) > 1e-6) {
            normal = normalize(normal - (clayGrad / clayDet) * 0.0009);
          }
        }`)
        .replace("#include <opaque_fragment>", `{
          vec3 clayV = normalize(vViewPosition);
          float rimF = pow(1.0 - clamp(dot(normal, clayV), 0.0, 1.0), uRim.y);
          vec3 clayL = normalize((viewMatrix * vec4(uSssDir, 0.0)).xyz);
          float wrapSss = clamp(dot(normal, clayL) * -0.5 + 0.5, 0.0, 1.0);
          float edgeSss = pow(1.0 - clamp(dot(normal, clayV), 0.0, 1.0), 2.1);
          vec3 sssTint = mix(vec3(1.0, 0.64, 0.46), vec3(1.0, 0.90, 0.80), diffuseColor.rgb);
          outgoingLight += diffuseColor.rgb * sssTint * edgeSss * (0.22 + 0.28 * wrapSss) * uSssStrength;
          outgoingLight += vec3(1.0, 0.965, 0.92) * rimF * uRim.x * (0.35 + 0.65 * diffuseColor.rgb);
        }
        #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => "homelife-clay";
    return mat;
  }, ctx);
}
// Shared vertex-colored cloth material for sculpted 3D outfit accessories (scarf, apron bow).
// Kept distinct from "homelife-clay" so SDF closed-manifold checks skip UV-seamed primitives.
function accessoryMat(ctx) {
  return material("outfit-accessory", () => new THREE.MeshStandardMaterial({
    color: "#ffffff", vertexColors: true, roughness: 0.86, metalness: 0,
  }), ctx);
}
// Glossy beads; the white glints glow a little so they read in shade.
function beadMat(ctx) {
  return material("bead", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness: 0.12, metalness: 0 });
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * smoothstep(0.8, 0.95, vColor.g) * 0.6;",
      );
    };
    mat.customProgramCacheKey = () => "homelife-bead";
    return mat;
  }, ctx);
}
const plainMat = (ctx, color, roughness = 0.6) => material(`plain|${color}|${roughness}`, () => new THREE.MeshStandardMaterial({ color, roughness }), ctx);

// ------------------------------------------------------------------ small parts
function wrap(data) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(data.position, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(data.normal, 3));
  if (data.color) geo.setAttribute("color", new THREE.BufferAttribute(data.color, 3));
  geo.setIndex(new THREE.BufferAttribute(data.index, 1));
  geo.computeBoundingSphere();
  return geo;
}
function mergeData(list) {
  let vc = 0, ic = 0;
  for (const g of list) { vc += g.attributes.position.count; ic += g.index.count; }
  const out = { position: new Float32Array(vc * 3), normal: new Float32Array(vc * 3), color: null, index: new Uint16Array(ic) };
  const colored = list.some((g) => g.userData.color);
  if (colored) out.color = new Float32Array(vc * 3);
  let vo = 0, io = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    out.position.set(g.attributes.position.array, vo * 3);
    out.normal.set(g.attributes.normal.array, vo * 3);
    if (colored) {
      const c = new THREE.Color(g.userData.color ?? "#ffffff");
      for (let i = 0; i < n; i++) c.toArray(out.color, (vo + i) * 3);
    }
    for (let i = 0; i < g.index.count; i++) out.index[io + i] = g.index.array[i] + vo;
    vo += n;
    io += g.index.count;
    g.dispose();
  }
  return out;
}
// Created on receipt of the pose only. Both digits share a single mesh at the
// hand socket, and the renderer's pool owns its geometry even when detached.
export function photoFingers(ctx, rig) {
  const geometry = ctx.pool.getDetailGeometry("photo-peace", () => wrap(mergeData(
    [-1, 1].map((side) => new THREE.CapsuleGeometry(0.0055, 0.023, 3, 6)
      .rotateZ(side * 0.31).translate(side * 0.009, -0.023, 0)),
  )));
  const fingers = new THREE.Mesh(geometry, plainMat(ctx, rig.hands[1].userData.skin, 0.66));
  fingers.castShadow = true;
  return fingers;
}

const tinted = (geo, color) => {
  geo.userData.color = color;
  return geo;
};

// One bead eye centered on its own origin, so blinking squashes it in place.
const beadData = new Map();
function addBeadEye(ctx, parent, rigEyes, x, y, z, r, color, quality) {
  const key = `${r}|${color}|${quality}`;
  if (!beadData.has(key)) {
    const seg = quality === "low" ? 12 : quality === "high" ? 22 : 16;
    beadData.set(key, mergeData([
      tinted(new THREE.SphereGeometry(r, seg, Math.round(seg * 0.7)), color),
      tinted(new THREE.SphereGeometry(r * 0.32, 8, 6).translate(-r * 0.3, r * 0.4, r * 0.78), "#ffffff"),
      tinted(new THREE.SphereGeometry(r * 0.14, 6, 5).translate(r * 0.34, -r * 0.34, r * 0.82), "#ffffff"),
    ]));
  }
  const eye = new THREE.Mesh(wrap(beadData.get(key)), beadMat(ctx));
  eye.position.set(x, y, z);
  eye.scale.set(1, 1.12, 0.95);
  parent.add(eye);
  // Happy eyes: a ^ arc shown instead of the bead while greeting.
  const happy = new THREE.Mesh(new THREE.TorusGeometry(r * 0.78, r * 0.22, 6, 12, Math.PI), plainMat(ctx, "#2a1c18", 0.5));
  happy.position.set(x, y - r * 0.35, z + r * 0.5);
  happy.visible = false;
  parent.add(happy);
  rigEyes.push({ mesh: eye, x, baseScaleY: eye.scale.y, happy });
  return eye;
}

// A thin curve on the face (mouths, whiskers) as a tube.
function curveGeo(points, radius) {
  const curve = points.length === 3
    ? new THREE.QuadraticBezierCurve3(...points.map((p) => new THREE.Vector3(...p)))
    : new THREE.LineCurve3(...points.map((p) => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(curve, points.length === 3 ? 8 : 2, radius, 4, false);
}

function skinTo(ctx, geo, bones, mat) {
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, bind: () => mesh.bind(new THREE.Skeleton(bones)) };
}

// ------------------------------------------------------------------ people
const SKIN = {
  person_casual: "#fde0c8", person_cozy: "#fcdcc4", person_glasses: "#f0c8a2", person_formal: "#f9d8bd",
  person_active: "#efc39c", person_classic: "#fde0ca", person_relaxed: "#f8d9bf", person_maker: "#e8b890",
};
const HAIR = {
  person_casual: "#3b2b25", person_cozy: "#9a5c3a", person_glasses: "#2a2626", person_formal: "#4c362b",
  person_active: "#2f2522", person_classic: "#a85a37", person_relaxed: "#7a5038", person_maker: "#3a2d26",
};
const HAIR_STYLE = {
  person_casual: "spiky", person_cozy: "bob", person_glasses: "swoop", person_formal: "slick",
  person_active: "pony", person_classic: "bun", person_relaxed: "long", person_maker: "hat",
};
const PANTS = { person_cozy: "#5a4d5c", person_relaxed: "#4d4b52", person_formal: "#2a313d", person_maker: "#485c72" };
const SHOES = { person_formal: "#2b2c31", person_active: "#f4f1ea", person_cozy: "#b4644e" };
const LONG_SLEEVES = new Set(["person_cozy", "person_formal", "person_classic", "person_relaxed", "person_glasses"]);

// Joint positions shared with props, seats and character-motion.js.
const HIP_X = 0.036, HIP_Y = 0.128, SHOULDER_X = 0.074, SHOULDER_Y = 0.238, SPLAY = 0.22, HEAD_Y = 0.37;
// Joints added for bending (MOT-02): the waist, knees, elbows and a hand socket at the hand ball.
const SPINE_Y = 0.19, KNEE_Y = 0.09, ELBOW_T = 0.05, HAND_T = 0.094, HAND_Z = 0.007;
const LEG_TOP = [HIP_X, 0.14, 0], LEG_FOOT = [0.037, 0.048, 0.004];
const KNEE_U = (LEG_TOP[1] - KNEE_Y) / (LEG_TOP[1] - LEG_FOOT[1]);
const KNEE = [LEG_TOP[0] + (LEG_FOOT[0] - LEG_TOP[0]) * KNEE_U, KNEE_Y, LEG_TOP[2] + (LEG_FOOT[2] - LEG_TOP[2]) * KNEE_U];
// The arms are shaped and skinned held further out (BIND_SPLAY) and turned back to SPLAY at rest
// (MOT-03). Held out, the hand ball and forearm clear the hip, so the surface does not join them
// into a web that stretches when a hand comes forward; at rest they only overlap the hip.
const BIND_SPLAY = 0.78;
const bindPoint = (s, t, z = 0) => [s * (SHOULDER_X + Math.sin(BIND_SPLAY) * t), SHOULDER_Y - Math.cos(BIND_SPLAY) * t, z];
// Distance along the held-out arm from the shoulder, for cutting the arm at the elbow.
const armT = (x, y) => (Math.abs(x) - SHOULDER_X) * Math.sin(BIND_SPLAY) + (SHOULDER_Y - y) * Math.cos(BIND_SPLAY);
// Weight moves across a cut over 2 * JOINT_SEAM so a bent elbow or knee folds instead of creasing.
const JOINT_SEAM = 0.01;
// The torso (and everything worn on it) is slimmer than the joint layout it was first built on:
// garments are modelled at the old girth and narrowed about the spine axis.
const SLIM_X = 0.82, SLIM_Z = 0.86;
const slimmed = (f) => (x, y, z) => f(x / SLIM_X, y, z / SLIM_Z) * Math.min(SLIM_X, SLIM_Z);
// Skeleton order (bone indices in humanBodyOps).
const B = { pelvis: 1, spine: 2, hip: [3, 4], knee: [5, 6], shoulder: [7, 8], elbow: [9, 10] };
export const HUMAN_BONES = ["root", "pelvis", "spine", "hipL", "hipR", "kneeL", "kneeR", "shoulderL", "shoulderR", "elbowL", "elbowR"];

const accessoryData = new Map();
function addGeomPart(list, geo, color, { rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, tx = 0, ty = 0, tz = 0 } = {}) {
  if (rx) geo.rotateX(rx);
  if (ry) geo.rotateY(ry);
  if (rz) geo.rotateZ(rz);
  if (sx !== 1 || sy !== 1 || sz !== 1) geo.scale(sx, sy, sz);
  if (tx || ty || tz) geo.translate(tx, ty, tz);
  list.push(tinted(geo, color));
}

function addButtonPart(list, x, y, z, color, r = 0.0072, parentY = SPINE_Y) {
  addGeomPart(list, new THREE.SphereGeometry(r, 9, 7), color, { sz: 0.56, tx: x, ty: y - parentY, tz: z });
}

function addShoulderStrapArch(list, side, color, zFront, zBack, topY = 0.258, halfW = 0.011, parentY = SPINE_Y) {
  const x = side * 0.036;
  const pts = [
    new THREE.Vector3(x, 0.222 - parentY, zFront),
    new THREE.Vector3(x, 0.244 - parentY, zFront * 0.85),
    new THREE.Vector3(x, topY - parentY, 0.012),
    new THREE.Vector3(x, topY - parentY, -0.018),
    new THREE.Vector3(x, 0.240 - parentY, zBack * 0.84),
    new THREE.Vector3(x, 0.172 - parentY, zBack),
  ];
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = new THREE.TubeGeometry(curve, 14, halfW, 7, false);
  tube.scale(1.0, 1.0, 0.92);
  list.push(tinted(tube, color));
}

function torsoWidth(kind) {
  return kind === "person_glasses" ? 0.95 : kind === "person_maker" ? 1.04 : 1;
}

function coneFrontZ(y, y0, y1, r0, r1, sz, w = 1) {
  const t = Math.max(0, Math.min(1, (y - y0) / (y1 - y0)));
  return (r0 + (r1 - r0) * t) * w * sz;
}

function buildCoatAccessoryData(kind) {
  const w = torsoWidth(kind);
  const key = `coat|${kind}`;
  if (!accessoryData.has(key)) {
    const list = [];
    const cream = "#f4ead9";
    const stripe = "#c95d46";
    const deepCream = "#e6d8c3";
    const btnColor = "#241c18";

    // Chunky knit scarf ring wrapped around collar
    addGeomPart(list, new THREE.TorusGeometry(0.053 * w, 0.0155, 10, 22), cream, {
      rx: Math.PI / 2, sy: 0.94, sz: 0.92, ty: 0.255 - SPINE_Y, tz: -0.002,
    });
    addGeomPart(list, new THREE.TorusGeometry(0.0535 * w, 0.016, 8, 22, 0.9), stripe, {
      rx: Math.PI / 2, ry: 0.45, sy: 0.56, sz: 0.92, ty: 0.255 - SPINE_Y, tz: -0.002,
    });
    addGeomPart(list, new THREE.SphereGeometry(0.0185, 10, 8), deepCream, {
      sx: 1.15, sy: 0.9, sz: 0.85, tx: 0.022, ty: 0.243 - SPINE_Y, tz: 0.054 * w,
    });
    addGeomPart(list, new THREE.BoxGeometry(0.028, 0.072, 0.014), cream, {
      rz: -0.10, rx: -0.14, tx: 0.026, ty: 0.207 - SPINE_Y, tz: 0.064 * w,
    });
    addGeomPart(list, new THREE.BoxGeometry(0.0295, 0.012, 0.0155), stripe, {
      rz: -0.10, rx: -0.14, tx: 0.029, ty: 0.183 - SPINE_Y, tz: 0.068 * w,
    });
    addGeomPart(list, new THREE.BoxGeometry(0.026, 0.009, 0.012), deepCream, {
      rz: -0.10, rx: -0.14, tx: 0.030, ty: 0.171 - SPINE_Y, tz: 0.070 * w,
    });

    // Two sculpted coat lapel wings emerging under the scarf
    for (const s of [-1, 1]) {
      addGeomPart(list, new THREE.BoxGeometry(0.018, 0.040, 0.012), cream, {
        rz: s * -0.42, ry: s * 0.24, rx: -0.10,
        tx: s * 0.027 * w, ty: 0.220 - SPINE_Y, tz: coneFrontZ(0.220, 0.114, 0.248, 0.086, 0.059, 0.87, w) + 0.004,
      });
    }

    // 6 double-breasted protruding wooden buttons seated flush on flared coat front
    for (const sx of [-0.020, 0.020]) {
      for (const by of [0.198, 0.170, 0.142]) {
        const bz = coneFrontZ(by, 0.114, 0.248, 0.086, 0.059, 0.87, w) + 0.002;
        addButtonPart(list, sx * w, by, bz, btnColor, 0.0074, SPINE_Y);
      }
    }

    accessoryData.set(key, mergeData(list));
  }
  return accessoryData.get(key);
}

function buildPajamaAccessoryData(kind) {
  const w = torsoWidth(kind);
  const key = `pajamas|${kind}`;
  if (!accessoryData.has(key)) {
    const list = [];
    const cream = "#faf5ea";
    const piping = "#dfd6c5";
    const pocket = "#b8cbe6";

    // Turned-down notched pajama collar flaps hugging the neck
    for (const s of [-1, 1]) {
      addGeomPart(list, new THREE.BoxGeometry(0.029, 0.013, 0.032), cream, {
        rx: 0.42, rz: s * 0.36, ry: s * -0.35,
        tx: s * 0.025 * w, ty: 0.246 - SPINE_Y, tz: 0.034 * w,
      });
      addGeomPart(list, new THREE.BoxGeometry(0.031, 0.004, 0.033), piping, {
        rx: 0.42, rz: s * 0.36, ry: s * -0.35,
        tx: s * 0.025 * w, ty: 0.242 - SPINE_Y, tz: 0.036 * w,
      });
    }
    // 3 protruding cream buttons down the front placket
    for (const by of [0.228, 0.198, 0.168]) {
      const bz = coneFrontZ(by, 0.148, 0.246, 0.080, 0.057, 0.84, w) + 0.002;
      addButtonPart(list, 0, by, bz, cream, 0.0068, SPINE_Y);
    }
    // Raised chest pocket with cream top trim
    const pz = coneFrontZ(0.208, 0.148, 0.246, 0.080, 0.057, 0.84, w) + 0.002;
    addGeomPart(list, new THREE.BoxGeometry(0.024, 0.024, 0.009), pocket, {
      rx: -0.14, tx: 0.026 * w, ty: 0.208 - SPINE_Y, tz: pz,
    });
    addGeomPart(list, new THREE.BoxGeometry(0.025, 0.0055, 0.0105), cream, {
      rx: -0.14, tx: 0.026 * w, ty: 0.219 - SPINE_Y, tz: pz - 0.001,
    });

    accessoryData.set(key, mergeData(list));
  }
  return accessoryData.get(key);
}

function buildApronStrapsData(kind) {
  const w = torsoWidth(kind);
  const key = `apron-straps|${kind}`;
  if (!accessoryData.has(key)) {
    const list = [];
    const cream = "#f6efe2";
    const brass = "#8a5c3a";
    const zFront = 0.060 * w;
    const zBack = -0.066 * w;
    for (const s of [-1, 1]) {
      addShoulderStrapArch(list, s, cream, zFront, zBack, 0.262, 0.011, SPINE_Y);
      addButtonPart(list, s * 0.036, 0.228, zFront + 0.002, brass, 0.0066, SPINE_Y);
    }
    accessoryData.set(key, mergeData(list));
  }
  return accessoryData.get(key);
}

function buildApronBowData() {
  if (!accessoryData.has("apron-bow")) {
    const cream = "#f6efe2";
    const tieShade = "#e8dcc6";
    const zBow = -0.070;
    const list = [];
    addGeomPart(list, new THREE.SphereGeometry(0.013, 10, 8), tieShade, {
      sx: 1.15, sy: 0.95, sz: 0.82, ty: 0.163 - HIP_Y, tz: zBow,
    });
    for (const s of [-1, 1]) {
      addGeomPart(list, new THREE.CapsuleGeometry(0.0092, 0.026, 5, 8), cream, {
        rz: s * -(Math.PI / 2 - 0.22), sz: 0.74, tx: s * 0.024, ty: 0.167 - HIP_Y, tz: zBow + 0.002,
      });
      addGeomPart(list, new THREE.CapsuleGeometry(0.007, 0.030, 4, 8), tieShade, {
        rz: s * 0.28, sx: 1.15, sz: 0.58, tx: s * 0.014, ty: 0.139 - HIP_Y, tz: zBow + 0.001,
      });
    }
    accessoryData.set("apron-bow", mergeData(list));
  }
  return accessoryData.get("apron-bow");
}

// The white collar edge and the ribbon tied on the chest; a tassel hangs from the ribbon over a skirt.
function buildHanbokAccessoryData(kind, p) {
  const w = torsoWidth(kind);
  const key = `hanbok|${kind}|${p.trim}`;
  if (!accessoryData.has(key)) {
    const list = [];
    for (const s of [-1, 1]) {
      addGeomPart(list, new THREE.CapsuleGeometry(0.0055, 0.034, 4, 8), "#fffdf6", {
        rz: s * -0.62, rx: -0.2, sz: 0.7, tx: s * 0.0155 * w, ty: 0.232 - SPINE_Y, tz: 0.053 * w,
      });
    }
    const z = coneFrontZ(0.2, 0.13, 0.255, 0.074, 0.054, 0.84, w) + 0.008;
    const x = 0.012;
    addGeomPart(list, new THREE.SphereGeometry(0.0078, 10, 8), p.trim, { sz: 0.7, tx: x, ty: 0.206 - SPINE_Y, tz: z });
    addGeomPart(list, new THREE.CapsuleGeometry(0.0062, 0.022, 4, 8), p.trim, { rz: 1.25, sz: 0.55, tx: x + 0.017, ty: 0.209 - SPINE_Y, tz: z - 0.001 });
    for (const [turn, length, side] of [[0.12, 0.05, 0.004], [-0.16, 0.038, -0.006]]) {
      addGeomPart(list, new THREE.BoxGeometry(0.0095, length, 0.004), p.trim, { rz: turn, rx: -0.14, tx: x + side, ty: 0.202 - length / 2 - SPINE_Y, tz: z + 0.004 });
    }
    if (p.skirt) {
      addGeomPart(list, new THREE.SphereGeometry(0.0055, 8, 6), "#6fae8f", { tx: -0.02, ty: 0.19 - SPINE_Y, tz: z + 0.004 });
      addGeomPart(list, new THREE.CylinderGeometry(0.0025, 0.005, 0.026, 8), "#f2c14e", { tx: -0.02, ty: 0.172 - SPINE_Y, tz: z + 0.007 });
    }
    accessoryData.set(key, mergeData(list));
  }
  return accessoryData.get(key);
}

function buildDefaultTrimData(kind, p) {
  const w = torsoWidth(kind);
  const key = `trim|${kind}|${p.shirt}|${p.trim}`;
  if (!accessoryData.has(key)) {
    const list = [];
    const cream = "#f6efe2";
    const white = "#fbf7ef";
    const brass = "#e2b857";
    const dark = shade(p.shirt, 0.78);
    const shirtZ = (y) => coneFrontZ(y, 0.154, 0.246, 0.077, 0.056, 0.81, w);

    if (kind === "person_casual") {
      // Sculpted folded hood resting on the upper back below HEAD_Y
      addGeomPart(list, new THREE.TorusGeometry(0.044, 0.014, 9, 18, Math.PI * 1.18), dark, {
        rx: Math.PI / 2 + 0.34, ry: -0.28, sy: 0.85, tx: 0, ty: 0.246 - SPINE_Y, tz: -0.020,
      });
      addGeomPart(list, new THREE.SphereGeometry(0.036, 12, 9), dark, {
        sx: 1.25, sy: 0.62, sz: 0.82, tx: 0, ty: 0.236 - SPINE_Y, tz: -0.050,
      });
      // Two sculpted cream hoodie drawstrings hanging down the front chest
      for (const s of [-1, 1]) {
        const dz = shirtZ(0.226) + 0.002;
        addGeomPart(list, new THREE.CapsuleGeometry(0.0038, 0.034, 4, 6), cream, {
          rx: -0.14, tx: s * 0.015, ty: 0.225 - SPINE_Y, tz: dz,
        });
        addGeomPart(list, new THREE.SphereGeometry(0.0052, 7, 6), cream, {
          tx: s * 0.015, ty: 0.205 - SPINE_Y, tz: dz + 0.003,
        });
      }
      // Small chest patch
      addGeomPart(list, new THREE.BoxGeometry(0.015, 0.011, 0.006), cream, {
        rx: -0.14, tx: 0.026, ty: 0.214 - SPINE_Y, tz: shirtZ(0.214) + 0.001,
      });
    } else if (kind === "person_cozy") {
      // Rounded Peter Pan collar flaps around the neckline
      for (const s of [-1, 1]) {
        addGeomPart(list, new THREE.SphereGeometry(0.024, 10, 8), cream, {
          sx: 1.15, sy: 0.30, sz: 0.92, rz: s * -0.22, rx: 0.35,
          tx: s * 0.024, ty: 0.246 - SPINE_Y, tz: 0.036,
        });
      }
      // 3 protruding cardigan buttons
      for (const by of [0.228, 0.202, 0.178]) {
        addButtonPart(list, 0, by, coneFrontZ(by, 0.13, 0.255, 0.074, 0.054, 0.84, 1) + 0.005, cream, 0.0068, SPINE_Y);
      }
      // Small waist ribbon bow on front-left
      const bowZ = 0.066;
      const bowY = 0.168 - SPINE_Y;
      addGeomPart(list, new THREE.SphereGeometry(0.0075, 8, 6), "#a96b54", { tx: -0.026, ty: bowY, tz: bowZ });
      for (const s of [-1, 1]) {
        addGeomPart(list, new THREE.CapsuleGeometry(0.005, 0.013, 4, 6), "#be7b62", {
          rz: s * -1.35, sz: 0.7, tx: -0.026 + s * 0.012, ty: bowY + 0.002, tz: bowZ - 0.001,
        });
      }
    } else if (kind === "person_glasses") {
      // Pointed white collared shirt wings at the V-neck
      for (const s of [-1, 1]) {
        addGeomPart(list, new THREE.BoxGeometry(0.022, 0.014, 0.018), white, {
          rx: 0.38, rz: s * 0.42, ry: s * -0.30,
          tx: s * 0.020 * w, ty: 0.245 - SPINE_Y, tz: 0.038 * w,
        });
      }
      // Raised chest pocket rim
      addGeomPart(list, new THREE.BoxGeometry(0.023, 0.020, 0.008), dark, {
        rx: -0.14, tx: 0.026 * w, ty: 0.204 - SPINE_Y, tz: shirtZ(0.204) + 0.001,
      });
      // Brass belt buckle
      addGeomPart(list, new THREE.BoxGeometry(0.020, 0.014, 0.008), brass, {
        tx: 0, ty: 0.149 - SPINE_Y, tz: 0.064 * w,
      });
    } else if (kind === "person_formal") {
      const bz = (y) => coneFrontZ(y, 0.132, 0.248, 0.079, 0.057, 0.82, 1);
      // Crisp 3D blazer lapels
      for (const s of [-1, 1]) {
        addGeomPart(list, new THREE.BoxGeometry(0.019, 0.048, 0.012), "#1f242c", {
          rz: s * -0.40, ry: s * 0.24, rx: -0.10,
          tx: s * 0.023, ty: 0.220 - SPINE_Y, tz: bz(0.220) + 0.002,
        });
      }
      // Sculpted 3D red necktie (knot + tapered blade)
      addGeomPart(list, new THREE.SphereGeometry(0.0085, 8, 6), "#b53636", {
        sx: 1.0, sy: 0.9, sz: 0.72, tx: 0, ty: 0.238 - SPINE_Y, tz: bz(0.238) + 0.003,
      });
      addGeomPart(list, new THREE.BoxGeometry(0.012, 0.048, 0.007), "#c74646", {
        rx: -0.16, tx: 0, ty: 0.210 - SPINE_Y, tz: bz(0.210) + 0.003,
      });
      // White pocket square peak
      addGeomPart(list, new THREE.BoxGeometry(0.020, 0.011, 0.008), white, {
        rz: 0.12, tx: 0.032, ty: 0.212 - SPINE_Y, tz: bz(0.212) + 0.001,
      });
      // Two dark suit buttons
      for (const by of [0.184, 0.162]) {
        addButtonPart(list, 0, by, bz(by) + 0.002, "#1c2028", 0.0066, SPINE_Y);
      }
    } else if (kind === "person_active") {
      // Raised cream crew-neck collar ring
      addGeomPart(list, new THREE.TorusGeometry(0.042, 0.0075, 8, 18), cream, {
        rx: Math.PI / 2, sy: 0.88, ty: 0.249 - SPINE_Y, tz: 0,
      });
      // Small sporty chest emblem
      addGeomPart(list, new THREE.BoxGeometry(0.018, 0.012, 0.007), cream, {
        rx: -0.14, tx: 0.026, ty: 0.214 - SPINE_Y, tz: shirtZ(0.214) + 0.002,
      });
    } else if (kind === "person_classic") {
      // Folded cardigan shawl collar
      addGeomPart(list, new THREE.TorusGeometry(0.045, 0.010, 8, 20, Math.PI * 1.45), cream, {
        rx: Math.PI / 2, ry: -Math.PI * 0.22, sy: 0.9, ty: 0.248 - SPINE_Y, tz: -0.002,
      });
      // 3 protruding pearl buttons
      for (const by of [0.228, 0.200, 0.172]) {
        addButtonPart(list, 0, by, shirtZ(by) + 0.001, white, 0.0068, SPINE_Y);
      }
      // Brass belt buckle
      addGeomPart(list, new THREE.BoxGeometry(0.020, 0.014, 0.008), brass, {
        tx: 0, ty: 0.149 - SPINE_Y, tz: 0.068,
      });
    } else if (kind === "person_relaxed") {
      // Chunky rolled knit collar
      addGeomPart(list, new THREE.TorusGeometry(0.044, 0.011, 9, 20), "#f5ede0", {
        rx: Math.PI / 2, sy: 0.92, ty: 0.250 - SPINE_Y, tz: 0,
      });
      // Two small waist drawstring loops
      for (const s of [-1, 1]) {
        addGeomPart(list, new THREE.CapsuleGeometry(0.0036, 0.020, 4, 6), cream, {
          rz: s * -0.25, tx: s * 0.010, ty: 0.144 - SPINE_Y, tz: 0.068,
        });
      }
    } else if (kind === "person_maker") {
      const denim = "#43688d";
      const denimDark = "#345373";
      const zFront = 0.058 * w;
      const zBack = -0.065 * w;
      for (const s of [-1, 1]) {
        addShoulderStrapArch(list, s, denim, zFront, zBack, 0.261, 0.010, SPINE_Y);
        addButtonPart(list, s * 0.036, 0.214, zFront + 0.003, brass, 0.0068, SPINE_Y);
      }
      // Raised front denim tool pocket
      addGeomPart(list, new THREE.BoxGeometry(0.044, 0.028, 0.010), denimDark, {
        rx: -0.14, tx: 0, ty: 0.192 - SPINE_Y, tz: shirtZ(0.192) + 0.005,
      });
    }

    accessoryData.set(key, list.length ? mergeData(list) : null);
  }
  return accessoryData.get(key);
}

function addOutfitAccessory(ctx, kind, outfit, p, spine, pelvis) {
  const mat = accessoryMat(ctx);
  const attach = (parent, data, tag) => {
    if (!data) return;
    const mesh = new THREE.Mesh(wrap(data), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.ignoreSleepBounds = true;
    if (tag === "garmentTrim") mesh.userData.garmentTrim = true;
    else mesh.userData.outfitAccessory = tag;
    mesh.scale.set(SLIM_X, 1, SLIM_Z);
    parent.add(mesh);
  };
  if (outfit === "coat") {
    attach(spine, buildCoatAccessoryData(kind), "coat");
  } else if (outfit === "pajamas") {
    attach(spine, buildPajamaAccessoryData(kind), "pajamas");
  } else if (outfit === "apron") {
    attach(spine, buildApronStrapsData(kind), "apron");
    attach(pelvis, buildApronBowData(), "apron");
  } else if (outfit === "hanbok") {
    attach(spine, buildHanbokAccessoryData(kind, p), "hanbok");
  } else {
    attach(spine, buildDefaultTrimData(kind, p), "garmentTrim");
  }
}

// The jacket keeps the resident's color; below it a skirt or wide trousers, and a ribbon.
const HANBOK = {
  person_casual: ["#5d74a8", "#3c4f82"], person_cozy: ["#d5586f", "#f0c659"], person_glasses: ["#7b6a9e", "#4e4173"], person_formal: ["#48596f", "#b4434f"],
  person_active: ["#4f8f86", "#d9694f"], person_classic: ["#4d6fb0", "#d5586f"], person_relaxed: ["#8b7a58", "#5d74a8"], person_maker: ["#55755a", "#c98a3a"],
};
const SKIRTS = new Set(["person_cozy", "person_classic"]);

export function humanPalette(kind, accent, outfit) {
  const mode = outfit ?? null;
  if (mode === "hanbok") {
    const [lower, ribbon] = HANBOK[kind] ?? HANBOK.person_casual;
    return {
      outfit: mode, shirt: `#${new THREE.Color(accent).lerp(new THREE.Color("#fff4dc"), 0.28).getHexString()}`, pant: lower, shoe: "#f6f1e6",
      skin: SKIN[kind] ?? "#fde0c8", hair: HAIR[kind] ?? "#3b2b25", trim: ribbon, stripe: null, longSleeve: true, apron: false, plain: true, skirt: SKIRTS.has(kind),
    };
  }
  const shirt = new THREE.Color(accent);
  if (mode === "pajamas") shirt.lerp(new THREE.Color("#b8d0ff"), 0.58);
  if (mode === "coat") shirt.lerp(new THREE.Color("#2f4a69"), 0.72);
  if (mode === "raincoat") shirt.set("#f4cc3f");
  const shirtHex = `#${shirt.getHexString()}`;
  const cream = "#faf5ea";
  return {
    outfit: mode,
    shirt: shirtHex,
    pant: mode === "pajamas" ? shirtHex : mode === "coat" ? PANTS[kind] ?? "#364559" : PANTS[kind] ?? "#3e5573",
    shoe: mode === "pajamas" ? hex(accent) : mode === "coat" ? "#433128" : SHOES[kind] ?? "#8a5c42",
    skin: SKIN[kind] ?? "#fde0c8",
    hair: HAIR[kind] ?? "#3b2b25",
    trim: mode === "pajamas" || mode === "coat" ? "#f5ede0" : kind === "person_formal" || kind === "person_glasses" ? "#f8f3ea" : shade(shirtHex, 0.82),
    stripe: mode === "pajamas" ? cream : null,
    longSleeve: LONG_SLEEVES.has(kind) || mode === "coat" || mode === "raincoat" || mode === "pajamas",
    apron: mode === "apron",
    plain: mode === "coat" || mode === "raincoat" || mode === "pajamas",
  };
}

// Bones follow HUMAN_BONES. Each shape belongs to a body part (group: the torso as the root, a hip or
// a shoulder), weighted between parts exactly as before the bending joints; within a part the torso
// is cut at the spine joint, each leg at the knee and each arm at the elbow. The root bone itself
// keeps no weight and stays for the skeleton order.
const TORSO = 0;
const waistCut = [[B.pelvis, (x, y) => y - SPINE_Y], [B.spine]];
export function humanBodyOps(kind, p) {
  const isHanbok = p.outfit === "hanbok";
  const dress = isHanbok ? p.skirt : kind === "person_cozy";
  const w = kind === "person_glasses" ? 0.95 : kind === "person_maker" ? 1.04 : 1;
  const isPajamas = p.outfit === "pajamas";
  const isCoat = p.outfit === "coat" || p.outfit === "raincoat";
  const isApron = Boolean(p.apron);
  const cream = "#faf5ea";
  const apronCloth = "#f6efe2";
  const apronPocket = "#c96a48";
  const apronStitch = "#a85234";
  const denim = "#43688d";
  const denimDark = "#345373";
  const beltLeather = kind === "person_formal" ? "#262326" : "#5a3d2b";
  const brass = "#e2b857";
  const shirtDark = shade(p.shirt, 0.82);
  const shirtColor = (x, y, z, c) => {
    const angle = Math.atan2(x, z);
    c.set(p.shirt);
    if (isHanbok) {
      if (y < 0.182) c.set(p.pant);
      if (dress && y < 0.182 && Math.cos(angle * 16) > 0.55) c.multiplyScalar(0.93);
      if (y >= 0.182 && y < 0.189) c.set(shirtDark);
      return;
    }
    if (isPajamas) {
      if (Math.cos(angle * 10) > 0.25) c.set(p.stripe ?? cream);
      if (y > 0.244) c.set(p.trim);
      if (z > 0.02 && Math.abs(x) < 0.0085 && y > 0.144 && y < 0.252) c.set(cream);
      if (z > 0.02 && x > 0.015 && x < 0.044 && y > 0.195 && y < 0.222) {
        c.set(y > 0.217 ? cream : shirtDark);
      }
      if (!dress && y < 0.146) {
        c.set(Math.cos(angle * 10) > 0.25 ? (p.stripe ?? cream) : p.pant);
      }
      return;
    }
    if (isCoat) {
      if (z > 0.015 && y > 0.204 && Math.abs(x) < (y - 0.20) * 0.68) c.set(p.trim);
      if (z > 0.01 && Math.abs(x) < 0.006 && y > 0.118 && y < 0.206) c.set("#1f2e40");
      if (z > 0.005 && Math.abs(x) > 0.027 && Math.abs(x) < 0.059 && y > 0.135 && y < 0.152) c.set(shirtDark);
      if (y > 0.118 && y < 0.128) c.set(shirtDark);
      if (!dress && y < 0.118) c.set(p.pant);
      return;
    }

    // Default garments (also show underneath apron sleeves, shoulders, and upper back)
    if (kind === "person_casual") {
      if (y > 0.244) c.set(shirtDark);
      if (y >= 0.150 && y < 0.163) c.set(shirtDark);
      if (z > 0.012 && Math.abs(x) < 0.044 && y > 0.163 && y < 0.194) c.set(shirtDark);
      if (z > 0.02 && Math.abs(Math.abs(x) - 0.016) < 0.0058 && y > 0.205 && y < 0.248) c.set("#f6efe2");
    } else if (kind === "person_cozy") {
      if (Math.cos(angle * 18) > 0.48) c.multiplyScalar(0.92);
      if (y > 0.242) c.set("#f6efe2");
      if (y > 0.160 && y < 0.175) c.set("#a96b54");
    } else if (kind === "person_glasses") {
      if (z > 0.01 && y > 0.220 && Math.abs(x) < (y - 0.214) * 0.76) c.set("#faf5eb");
      if (y >= 0.150 && y < 0.163) c.set(shirtDark);
      if (z > 0.016 && x > 0.017 && x < 0.044 && y > 0.192 && y < 0.214) c.set(shirtDark);
    } else if (kind === "person_formal") {
      if (z > 0.005 && y > 0.205 && Math.abs(x) < (y - 0.205) * 0.64) c.set("#fbf3e6");
      else if (z > 0.01 && y > 0.20 && y < 0.248 && Math.abs(Math.abs(x) - (y - 0.20) * 0.68) < 0.0085) c.set("#1f242c");
      if (z > 0.005 && y > 0.16 && y < 0.25 && Math.abs(x) < 0.0055 + (0.25 - y) * 0.05) c.set("#c74646");
      if (z > 0.014 && x > 0.022 && x < 0.046 && y > 0.208 && y < 0.219) c.set("#fbf3e6");
      if (z > 0.014 && x > 0.028 && x < 0.040 && y > 0.219 && y < 0.225) c.set("#c74646");
    } else if (kind === "person_active") {
      if (y > 0.146 && y < 0.159) c.set(shirtDark);
    } else if (kind === "person_classic") {
      if (y > 0.242) c.set("#f6efe2");
      if (z > 0.015 && Math.abs(x) < 0.013 && y > 0.154 && y < 0.248) c.set(shirtDark);
      if (z > 0.01 && Math.abs(x) > 0.026 && Math.abs(x) < 0.052 && y > 0.166 && y < 0.174) c.set(shirtDark);
    } else if (kind === "person_relaxed") {
      if (Math.sin(y * 165) > 0.58 && y > 0.158 && y < 0.242) c.set("#f5ede0");
      if (y > 0.242) c.set("#f5ede0");
      if (y > 0.146 && y < 0.158) c.set("#d9ccb8");
    } else if (kind === "person_maker") {
      if (z > 0.008 && ((Math.abs(x) < 0.044 && y < 0.216) || (Math.abs(Math.abs(x) - 0.032) < 0.008 && y >= 0.212))) c.set(denim);
      else if (z <= 0.008 && Math.abs(Math.abs(x) - 0.032) < 0.008 && y > 0.160) c.set(denim);
      if (z > 0.014 && Math.abs(x) < 0.024 && y > 0.176 && y < 0.205) c.set(denimDark);
      if (y > 0.144 && y < 0.156) c.set(denim);
    }

    if (!dress && y < 0.152) {
      if (y >= 0.142 && kind !== "person_active" && kind !== "person_relaxed" && kind !== "person_maker") {
        c.set(z > 0.02 && Math.abs(x) < 0.011 ? brass : beltLeather);
      } else {
        c.set(p.pant);
      }
    }

    // Apron wraps over torso front, waist, lower skirt, and back straps
    if (isApron) {
      const shoulderStrap = Math.abs(Math.abs(x) - 0.035) < 0.0095 && (y >= 0.232 || (z < -0.008 && y > 0.164));
      const bib = z > 0.006 && Math.abs(x) < 0.052 && y > 0.158 && y < 0.244;
      const skirt = y > 0.115 && y <= 0.164 && z > -0.026;
      const waistband = y > 0.155 && y < 0.172;
      if (bib || skirt || waistband || shoulderStrap) c.set(apronCloth);
      if (z > 0.014 && Math.abs(x) < 0.032 && y > 0.128 && y < 0.156) {
        c.set(y > 0.151 ? apronStitch : apronPocket);
      }
    }
  };
  const ops = [
    { op: "add", f: squash(cone([0, 0.13, 0], [0, 0.255, 0], 0.074 * w, 0.054 * w), [0, 0.19, 0], 1, 1, 0.84), group: TORSO, bones: waistCut, seam: JOINT_SEAM, color: shirtColor },
    { op: "add", f: ellipsoid(0, 0.15, 0, 0.072 * w, 0.044, 0.058), k: 0.02, group: TORSO, bone: B.pelvis, color: (x, y, z, c) => {
      if (isCoat && y > 0.114) { shirtColor(x, y, z, c); return; }
      if (isApron || dress) { shirtColor(x, y, z, c); return; }
      c.set(p.pant);
    } },
    { op: "add", f: cone([0, 0.25, 0], [0, 0.285, 0], 0.027, 0.024), k: 0.012, group: TORSO, bone: B.spine, color: isApron ? p.skin : p.trim },
  ];

  // Layered 3D SDF garment silhouettes clipped flat at their bottom hem so rounded cone
  // endcaps never balloon down onto the legs or bleed colors across thighs.
  const clipBottom = (f, yMin, k = 0.006) => (x, y, z) => smax(f(x, y, z), yMin - y, k);
  const clipTopBottom = (f, yMin, yMax, k = 0.006) => (x, y, z) => smax(smax(f(x, y, z), yMin - y, k), y - yMax, k);

  if (isCoat) {
    const coatShell = clipTopBottom(squash(cone([0, 0.114, 0], [0, 0.224, 0], 0.08 * w, 0.064 * w), [0, 0.18, 0], 1, 1, 0.87), 0.114, 0.226, 0.016);
    ops.push(
      { op: "add", f: coatShell, k: 0.005, group: TORSO, bones: waistCut, seam: JOINT_SEAM, color: shirtColor },
      { op: "add", f: ellipsoid(-0.044 * w, 0.144, 0.048 * w, 0.022, 0.013, 0.012), k: 0.004, group: TORSO, bone: B.pelvis, color: shirtDark },
      { op: "add", f: ellipsoid(0.044 * w, 0.144, 0.048 * w, 0.022, 0.013, 0.012), k: 0.004, group: TORSO, bone: B.pelvis, color: shirtDark },
    );
  } else if (isHanbok) {
    // A short jacket over a full skirt that begins at the chest, or over wide trousers.
    const jacket = clipTopBottom(squash(cone([0, 0.18, 0], [0, 0.224, 0], 0.079 * w, 0.062 * w), [0, 0.2, 0], 1, 1, 0.85), 0.182, 0.226, 0.008);
    ops.push({ op: "add", f: jacket, k: 0.004, group: TORSO, bones: waistCut, seam: JOINT_SEAM, color: shirtColor });
    if (dress) {
      const skirt = squash(cone([0, 0.19, -0.002], [0, 0.076, -0.002], 0.066, 0.108), [0, 0.14, -0.002], 1, 1, 0.84);
      ops.push({ op: "add", f: (x, y, z) => smax(skirt(x, y, z), 0.07 - y, 0.01), k: 0.012, group: TORSO, bone: B.pelvis, color: shirtColor });
    }
  } else if (isPajamas) {
    const pjShell = clipTopBottom(squash(cone([0, 0.146, 0], [0, 0.224, 0], 0.074 * w, 0.061 * w), [0, 0.195, 0], 1, 1, 0.84), 0.146, 0.226, 0.016);
    ops.push(
      { op: "add", f: pjShell, k: 0.005, group: TORSO, bones: waistCut, seam: JOINT_SEAM, color: shirtColor },
    );
  } else if (dress) {
    const skirt = squash(cone([0, 0.205, -0.004], [0, 0.078, -0.004], 0.058, 0.094), [0, 0.14, -0.004], 1, 1, 0.8);
    ops.push(
      { op: "add", f: (x, y, z) => smax(skirt(x, y, z), 0.07 - y, 0.01), k: 0.014, group: TORSO, bone: B.pelvis, color: shirtColor },
      { op: "add", f: ellipsoid(0, 0.168, -0.002, 0.079, 0.011, 0.064), k: 0.005, group: TORSO, bone: B.pelvis, color: isApron ? apronCloth : "#a96b54" },
    );
  } else if (kind === "person_formal") {
    const blazerShell = clipTopBottom(squash(cone([0, 0.132, 0], [0, 0.224, 0], 0.074 * w, 0.061 * w), [0, 0.19, 0], 1, 1, 0.82), 0.132, 0.226, 0.016);
    ops.push(
      { op: "add", f: blazerShell, k: 0.005, group: TORSO, bones: waistCut, seam: JOINT_SEAM, color: shirtColor },
    );
  } else {
    const shirtShell = clipTopBottom(squash(cone([0, 0.154, 0], [0, 0.224, 0], 0.072 * w, 0.06 * w), [0, 0.20, 0], 1, 1, 0.81), 0.154, 0.226, 0.016);
    ops.push(
      { op: "add", f: shirtShell, k: 0.004, group: TORSO, bones: waistCut, seam: JOINT_SEAM, color: shirtColor },
    );
    if (kind === "person_casual" && !isApron) {
      ops.push(
        { op: "add", f: ellipsoid(0, 0.176, 0.046, 0.043, 0.019, 0.013), k: 0.003, group: TORSO, bone: B.pelvis, color: shirtDark },
        { op: "add", f: ellipsoid(0, 0.157, 0, 0.079, 0.009, 0.062), k: 0.003, group: TORSO, bone: B.pelvis, color: shirtDark },
      );
    }
    if (kind === "person_maker" && !isApron) {
      ops.push(
        { op: "add", f: ellipsoid(0, 0.184, 0.046, 0.044, 0.035, 0.014), k: 0.004, group: TORSO, bones: waistCut, seam: JOINT_SEAM, color: denim },
      );
    }
  }

  if (isApron) {
    const apronSkirt = clipTopBottom(
      squash(cone([0, 0.118, 0.006], [0, 0.168, 0.004], 0.084 * w, 0.079 * w), [0, 0.142, 0.005], 1, 1, 0.85),
      0.118, 0.170, 0.005
    );
    ops.push(
      { op: "add", f: ellipsoid(0, 0.202, 0.047, 0.051, 0.043, 0.017), k: 0.004, group: TORSO, bone: B.spine, color: apronCloth },
      { op: "add", f: apronSkirt, k: 0.004, group: TORSO, bone: B.pelvis, color: (x, y, z, c) => {
        if (z > 0.014 && Math.abs(x) < 0.032 && y > 0.128 && y < 0.156) c.set(y > 0.151 ? apronStitch : apronPocket);
        else c.set(z > -0.024 || y > 0.155 ? apronCloth : p.pant);
      } },
      { op: "add", f: ellipsoid(0, 0.164, 0, 0.083 * w, 0.010, 0.068), k: 0.004, group: TORSO, bone: B.pelvis, color: apronCloth },
      { op: "add", f: ellipsoid(0, 0.140, 0.064, 0.032, 0.016, 0.012), k: 0.004, group: TORSO, bone: B.pelvis, color: (x, y, z, c) => c.set(y > 0.150 ? apronStitch : apronPocket) },
    );
  }
  // Shoulders roll from the collar down into the sleeves instead of ending in a flat ledge.
  ops.push({ op: "add", f: ellipsoid(0, 0.206, 0, 0.068 * w, 0.056, 0.052 * w), k: 0.02, group: TORSO, bone: B.spine, color: shirtColor });
  for (const op of ops) {
    if (op.group !== TORSO || op.op !== "add") continue;
    op.f = slimmed(op.f);
    if (typeof op.color === "function") { const paint = op.color; op.color = (x, y, z, c) => paint(x / SLIM_X, y > 0.226 ? y - 0.012 * Math.min(1, (y - 0.226) / 0.008) : y, z / SLIM_Z, c); }
    // (the collar bands keep to the neck, not the rounded shoulder roll above the old flat top)
  }
  // A flat seat so a sitter rests on the hip line instead of sinking into the chair.
  ops.push({ op: "sub", f: (x, y) => y - (dress ? 0.07 : 0.112), k: 0.01 });
  const isShorts = kind === "person_active" && !p.plain;
  for (const s of [-1, 1]) {
    const side = s < 0 ? 0 : 1;
    const hip = B.hip[side], knee = B.knee[side], shoulder = B.shoulder[side], elbow = B.elbow[side];
    const kneeCut = [[hip, (x, y) => KNEE_Y - y], [knee]];
    const elbowCut = [[shoulder, (x, y) => armT(x, y) - ELBOW_T], [elbow]];
    const legColor = (x, y, z, c) => {
      if (isShorts && y < 0.095) { c.set(p.skin); return; }
      c.set(p.pant);
      if (isPajamas) {
        const legAngle = Math.atan2(x - s * HIP_X, z);
        if (Math.cos(legAngle * 8) > 0.28) c.set(p.stripe ?? cream);
        if (y > 0.049 && y < 0.063) c.set(p.trim);
      } else if (kind === "person_maker" && !p.plain && y > 0.050 && y < 0.064) {
        c.set("#f2e8d8");
      }
    };
    const armColor = (x, y, z, c) => {
      if (isPajamas) {
        const t = armT(x, y);
        if (t > 0.065) { c.set(p.trim); return; }
        c.set(Math.sin(t * 220) > 0.35 ? (p.stripe ?? cream) : p.shirt);
        return;
      }
      c.set(p.shirt);
    };
    const foreColor = (x, y, z, c) => {
      const t = armT(x, y);
      if (isPajamas) {
        c.set(t > 0.065 ? p.trim : Math.sin(t * 220) > 0.35 ? (p.stripe ?? cream) : p.shirt);
        return;
      }
      if (isCoat || isHanbok) {
        c.set(t > 0.063 ? (isHanbok ? "#fffdf6" : p.trim) : p.shirt);
        return;
      }
      if (!p.longSleeve) {
        c.set(kind === "person_active" && t > 0.044 && t < 0.052 ? "#fbf3e6" : p.skin);
        return;
      }
      c.set(t > 0.067 ? shirtDark : p.shirt);
    };

    if (isShorts) {
      ops.push(
        { op: "add", f: clipBottom(cone([s * 0.029, LEG_TOP[1], LEG_TOP[2]], [s * 0.038, 0.095, 0.002], 0.031, 0.029), 0.093, 0.004), k: 0.006, group: hip, bone: hip, color: legColor },
        { op: "add", f: cone([s * 0.039, 0.095, 0.002], [s * LEG_FOOT[0], LEG_FOOT[1], LEG_FOOT[2]], 0.019, 0.018), k: 0.004, group: hip, bones: kneeCut, seam: JOINT_SEAM, color: p.skin },
      );
    } else {
      ops.push(
        { op: "add", f: clipBottom(cone([s * 0.029, LEG_TOP[1], LEG_TOP[2]], [s * 0.036, 0.058, 0.003], 0.028, 0.0225), 0.056, 0.004), k: 0.006, group: hip, bones: kneeCut, seam: JOINT_SEAM, color: legColor },
        { op: "add", f: cone([s * 0.037, 0.058, 0.003], [s * 0.037, 0.040, LEG_FOOT[2]], 0.019, 0.0185), k: 0.003, group: hip, bone: knee, color: isPajamas ? p.pant : p.shoe },
        { op: "add", f: ellipsoid(s * 0.037, 0.064, 0.003, 0.025, 0.0065, 0.025), k: 0.003, group: hip, bone: knee, color: legColor },
      );
    }
    ops.push(
      { op: "add", f: ellipsoid(s * 0.04, 0.02, 0.014, 0.026, 0.021, 0.044), k: 0.004, group: hip, bone: knee, color: p.shoe },
      { op: "add", f: ellipsoid(s * 0.04, 0.028, -0.004, 0.023, 0.02, 0.026), k: 0.008, group: hip, bone: knee, color: p.shoe },
    );
    if (!p.longSleeve) {
      ops.push(
        { op: "add", f: cone([s * 0.058, 0.222, 0], bindPoint(s, ELBOW_T), 0.025, 0.023), k: 0.007, group: shoulder, bones: elbowCut, seam: JOINT_SEAM, color: armColor },
        { op: "add", f: cone(bindPoint(s, ELBOW_T), bindPoint(s, 0.078, 0.004), 0.0175, 0.017), k: 0.004, group: shoulder, bones: elbowCut, seam: JOINT_SEAM, color: foreColor },
      );
    } else {
      const rUp = isCoat || isHanbok ? 0.026 : 0.024;
      const rLow = isHanbok ? 0.026 : isCoat ? 0.024 : 0.022;
      ops.push(
        { op: "add", f: cone([s * 0.058, 0.222, 0], bindPoint(s, ELBOW_T), rUp, rLow), k: 0.008, group: shoulder, bones: elbowCut, seam: JOINT_SEAM, color: armColor },
        { op: "add", f: cone(bindPoint(s, ELBOW_T), bindPoint(s, 0.078, 0.004), rLow, rLow - 0.001), k: 0.004, group: shoulder, bones: elbowCut, seam: JOINT_SEAM, color: foreColor },
        { op: "add", f: sphere(...bindPoint(s, 0.072, 0.003), isHanbok ? 0.024 : isCoat ? 0.026 : 0.0235), k: 0.004, group: shoulder, bone: elbow, color: isPajamas || isCoat ? p.trim : foreColor },
      );
    }
    ops.push(
      { op: "add", f: sphere(...bindPoint(s, HAND_T - 0.002, HAND_Z), 0.0205), k: 0.006, group: shoulder, bone: elbow, color: p.skin },
      { op: "add", f: sphere(...bindPoint(s, HAND_T - 0.008, HAND_Z + 0.014), 0.0085), k: 0.006, group: shoulder, bone: elbow, color: p.skin },
    );
  }
  ops.push({ op: "paint", f: (x, y) => y - 0.007, color: kind === "person_formal" && !p.plain ? "#151619" : "#f1e7d6" });
  return ops;
}

export function humanHeadOps(skin) {
  return [
    { op: "add", f: ellipsoid(0, 0.004, 0, 0.122, 0.108, 0.104), color: skin },
    { op: "add", f: ellipsoid(0, -0.036, 0.022, 0.084, 0.07, 0.078), k: 0.05, color: skin },
    { op: "sub", f: (x, y, z) => 0.1 - z, k: 0.06 },
    { op: "add", f: ellipsoid(-0.12, -0.014, 0, 0.018, 0.026, 0.016), k: 0.014, color: skin },
    { op: "add", f: ellipsoid(0.12, -0.014, 0, 0.018, 0.026, 0.016), k: 0.014, color: skin },
    { op: "add", f: ellipsoid(0, -0.026, 0.097, 0.0105, 0.0085, 0.0075), k: 0.01, color: skin },
  ];
}

export function buildClayHuman(ctx, g, kind, accentColor, outfit) {
  const rig = g.userData.rig;
  rig.outfit = outfit;
  const quality = CELL[ctx.quality] ? ctx.quality : "balanced";
  const cell = CELL[quality];
  const p = humanPalette(kind, accentColor, outfit);
  const style = HAIR_STYLE[kind] ?? "spiky";

  // Joints sit at the same places in the character group as before; only their parents changed,
  // so local positions subtract the parent's. New joints rest at zero rotation.
  const joint = (parent, name, x, y, z) => {
    const node = new THREE.Group();
    node.name = name;
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  };
  const bodyRoot = joint(g, "clay-body-root", 0, 0, 0);
  const pelvis = rig.pelvis = joint(g, "pelvis", 0, HIP_Y, 0);
  const spine = rig.spine = joint(pelvis, "spine", 0, SPINE_Y - HIP_Y, 0);
  rig.knees = [];
  rig.elbows = [];
  rig.hands = [];
  // Rest values the pose table and character-motion.js return to: the pelvis height, each arm's
  // outward splay, and the foot point below the hip that a crouch keeps on the floor.
  rig.pelvisY = HIP_Y;
  rig.restSplay = [-SPLAY, SPLAY];
  rig.footY = LEG_FOOT[1] - HIP_Y;
  // Points along the bottom of the shoe ([y, z] in the resident's frame) that a crouch keeps from
  // sinking into the floor.
  rig.soles = Array.from({ length: 9 }, (_, i) => {
    const a = Math.PI * (i / 8);
    return [0.02 - 0.0231 * Math.sin(a), 0.014 + 0.0462 * Math.cos(a)];
  });
  for (const s of [-1, 1]) {
    const hip = joint(pelvis, "hip", s * HIP_X, 0, 0);
    rig.legs.push(hip);
    rig.knees.push(joint(hip, "knee", s * (KNEE[0] - HIP_X), KNEE[1] - HIP_Y, KNEE[2]));
  }
  for (const s of [-1, 1]) {
    const shoulder = joint(spine, "shoulder", s * SHOULDER_X, SHOULDER_Y - SPINE_Y, 0);
    shoulder.rotation.z = s * BIND_SPLAY;
    rig.arms.push(shoulder);
    // Along the shoulder's own -y, which the splay turns outward.
    const elbow = joint(shoulder, "elbow", 0, -ELBOW_T, 0);
    rig.elbows.push(elbow);
    rig.hands.push(joint(elbow, "hand", 0, ELBOW_T - HAND_T, HAND_Z));
    rig.hands.at(-1).userData.skin = p.skin;
  }

  const headOps = humanHeadOps(p.skin);
  const headField = fieldOf(headOps);
  const bodyOps = humanBodyOps(kind, p);
  const outfitKey = outfit ?? "default";
  const bodySurface = surfaceFor(`human-body|v4|${kind}|${outfitKey}|${quality}`, () => surfaceOf(bodyOps, {
    bounds: [-0.19, -0.02, -0.095, 0.19, 0.34, 0.105], cell, boneCount: HUMAN_BONES.length, boneBlend: 0.006,
    occluder: (x, y, z) => headField(x, y - HEAD_Y, z),
  }));
  const bodyColors = colorsFor(`human-body|v4|${kind}|${outfitKey}|${quality}|${JSON.stringify(p)}`, () => smoothColors(bodySurface, paintSurface(bodySurface, bodyOps), 1, 0.4));
  const body = skinTo(ctx, surfaceGeometry(bodySurface, bodyColors), [bodyRoot, pelvis, spine, ...rig.legs, ...rig.knees, ...rig.arms, ...rig.elbows], clay(ctx, 0.66, 0.12, 1.0));
  g.add(body.mesh);
  addOutfitAccessory(ctx, kind, outfit, p, spine, pelvis);
  g.updateMatrixWorld(true);
  body.bind();
  for (const [index, arm] of rig.arms.entries()) arm.rotation.z = rig.restSplay[index];

  // The head rides the spine so a bow takes it along; it is not skinned.
  const head = joint(spine, "head", 0, HEAD_Y - SPINE_Y, 0);
  rig.head = head;

  // Face, drawn eyes, mouth and soft hair (cute-head.js), baked into the head joint's frame.
  buildCuteHead({
    head, rig, kind, style, skin: p.skin, hair: p.hair, quality, cached: surfaceFor,
    mats: {
      vc: (rough) => material(`cute-vc|${rough}`, () => new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness: rough, metalness: 0, side: THREE.DoubleSide }), ctx),
      plain: (color, rough) => plainMat(ctx, color, rough),
      hair: () => clay(ctx, 0.48, 0.12),
    },
  });
}

// ------------------------------------------------------------------ pets
// Joint positions shared with character-motion.js (leg pivots, head, tail).
const LEGS = [[-0.048, 0.046], [0.048, 0.046], [-0.048, -0.068], [0.048, -0.068]];
const LEG_Y = 0.068;
const HEAD_AT = PET_HEAD_AT;
// Where the skin of the neck passes from the body to the head.
const NECK_CUT = [[0, (x, y) => y - 0.168], [5]];
const NECK_SEAM = 0.028;
const HEAD_SCALE = 0.92;
const TAIL_AT = [0, 0.118, -0.112];

// "dog_shiba" is the saved key of the Jindo dog; it stays so existing homes keep their resident.
function petTraits(kind, accent) {
  const isCat = kind === "cat", isJindo = kind === "dog_shiba", isFox = kind === "fox", isHusky = kind === "dog_husky";
  return {
    kind, isCat, isJindo, isFox, isHusky, isDog: !isCat && !isFox, fur: hex(accent), cream: "#faf2e4",
    marked: isCat || isJindo || isFox || isHusky,
    paw: isFox ? "#3b3230" : "#faf2e4",
    collar: isCat ? "#ef7d6c" : isJindo ? "#d9534f" : isHusky ? "#529cb8" : isFox ? "#6ea67a" : "#5e8cc4",
    nose: isCat ? "#f08c98" : "#2b2523", inner: isCat ? "#f4a6b0" : "#faf2e4",
    bead: isHusky ? "#22405c" : "#1a1311",
  };
}

// Bones: 0 body group, 1-4 the leg pivots, 5 the top of the neck, which goes with the head.
function petBodyOps(t) {
  const fur = new THREE.Color(t.fur), cream = new THREE.Color(t.cream);
  const furColor = (x, y, z, c) => {
    c.copy(fur);
    const belly = smooth(0.085, 0.062, y) * smooth(0, 0.03, 0.074 - Math.abs(x) * 0.6);
    const bib = t.marked ? smooth(0.03, 0.07, z) * smooth(0.17, 0.115, y) : 0;
    c.lerp(cream, Math.min(1, belly + bib) * 0.95);
    if (t.isCat && y > 0.125) c.multiplyScalar(1 - 0.16 * smooth(0.3, 0.9, Math.sin(z * 150)));
  };
  const ring = torus(0, 0, 0, 0.05, 0.008);
  const ca = Math.cos(1.2), sa = Math.sin(1.2);
  const ops = [
    { op: "add", f: ellipsoid(0, 0.108, -0.012, 0.074, 0.07, 0.094), bone: 0, color: furColor },
    { op: "add", f: sphere(0, 0.12, 0.042, 0.06), k: 0.03, bone: 0, color: furColor },
    { op: "add", f: cone([0, 0.14, 0.05], [0, 0.19, 0.068], 0.05, 0.044), k: 0.02, bone: 0, bones: NECK_CUT, seam: NECK_SEAM, color: furColor },
    ...(t.stray ? [] : [
      { op: "add", f: (x, y, z) => { const py = y - 0.166, pz = z - 0.062; return ring(x, py * ca - pz * sa, py * sa + pz * ca); }, k: 0.004, bone: 0, bones: NECK_CUT, seam: NECK_SEAM, color: t.collar },
      { op: "add", f: sphere(0, 0.143, 0.108, 0.011), k: 0.002, bone: 0, color: "#f0c24b" },
    ]),
  ];
  LEGS.forEach(([lx, lz], i) => {
    const back = lz < 0;
    if (back) ops.push({ op: "add", f: ellipsoid(lx * 1.02, 0.088, lz, 0.033, 0.045, 0.046), k: 0.02, bone: 0, color: furColor });
    ops.push(
      { op: "add", f: cone([lx, LEG_Y, lz], [lx * 1.02, 0.025, lz + 0.003], 0.027, 0.025), k: 0.012, bone: i + 1, color: t.isFox ? "#3b3230" : furColor },
      { op: "add", f: ellipsoid(lx * 1.03, 0.017, lz + 0.012, 0.028, 0.019, 0.034), k: 0.008, bone: i + 1, color: t.paw },
    );
  });
  return ops;
}

// The head in its own frame (scaled by HEAD_SCALE under the head pivot). Bones: 0 head, 1-2 ears.
function petHeadShape(t) {
  const ops = [];
  const fur = new THREE.Color(t.fur);
  const furColor = (x, y, z, c) => {
    c.copy(fur);
    if (t.isCat && y > 0.04 && Math.abs(x) < 0.045) c.multiplyScalar(1 - 0.18 * smooth(0.35, 0.9, Math.sin(x * 260)) * smooth(0.04, 0.07, y));
  };
  const add = (f, k, color, bone = 0) => ops.push({ op: "add", f, k, color, bone });
  add(ellipsoid(0, 0, 0, t.isCat ? 0.116 : 0.11, t.isCat ? 0.102 : 0.1, 0.094), 0, furColor);
  ops.push({ op: "sub", f: (x, y, z) => (t.isCat ? 0.084 : 0.08) - z, k: 0.045 });
  if (t.isCat) {
    for (const s of [-1, 1]) add(ellipsoid(s * 0.02, -0.034, 0.066, 0.033, 0.027, 0.027), 0.02, t.cream);
    for (const s of [-1, 1]) add(cone([s * 0.096, -0.028, 0.02], [s * 0.126, -0.048, 0.012], 0.022, 0.004), 0.016, furColor);
    add(ellipsoid(0, -0.046, 0.058, 0.02, 0.015, 0.022), 0.02, t.cream);
    add(ellipsoid(0, -0.016, 0.091, 0.009, 0.0062, 0.006), 0.004, t.nose);
  } else {
    // A rounded snout that sticks out, nose at its tip.
    add(ellipsoid(0, -0.028, 0.088, t.isFox ? 0.032 : 0.038, 0.029, t.isFox ? 0.05 : t.isJindo ? 0.047 : 0.042), 0.026, t.cream);
    add(ellipsoid(0, -0.046, 0.07, 0.03, 0.017, 0.03), 0.02, t.cream);
    add(ellipsoid(0, -0.014, t.isFox ? 0.136 : t.isJindo ? 0.133 : 0.128, 0.014, 0.01, 0.009), 0.006, t.nose);
  }
  const floppy = t.kind === "dog";
  for (const s of [-1, 1]) {
    const bone = s < 0 ? 1 : 2;
    if (floppy) {
      add(squash(cone([s * 0.088, 0.04, -0.01], [s * 0.112, -0.03, 0.004], 0.03, 0.022), [s * 0.1, 0.005, -0.003], 0.6, 1, 1), 0.012, shade(t.fur, 0.7), bone);
      continue;
    }
    const base = [s * 0.054, 0.058, -0.012];
    const tip = [s * (t.isCat ? 0.082 : 0.078), t.isFox ? 0.135 : t.isCat ? 0.122 : 0.124, t.isCat ? -0.02 : -0.012];
    const center = [(base[0] + tip[0]) / 2, (base[1] + tip[1]) / 2, -0.016];
    add(squash(cone(base, tip, t.isCat ? 0.037 : 0.032, t.isCat ? 0.013 : 0.01), center, 1, 1, 0.5), 0.014, t.fur, bone);
  }
  return ops;
}

function petHeadPaint(t, shape, field) {
  const ops = [...shape];
  for (const s of [-1, 1]) {
    if (t.kind !== "dog") {
      const base = [s * 0.054, 0.058, -0.012];
      const tip = [s * (t.isCat ? 0.082 : 0.078), t.isFox ? 0.135 : t.isCat ? 0.122 : 0.124, -0.02];
      const center = [(base[0] + tip[0]) / 2, (base[1] + tip[1]) / 2, -0.016];
      ops.push({ op: "paint", f: squash(cone([base[0] * 1.04, base[1] + 0.01, -0.004], [tip[0] * 0.97, tip[1] - 0.012, -0.01], 0.02, 0.004), center, 1, 1, 0.55), color: t.inner });
    }
    if (t.isFox) ops.push({ op: "paint", f: (x, y) => (Math.sign(x) === s ? 0.105 - y : 1), color: "#2b2625" });
    // The Jindo has a plain fawn face: pale cheeks stay low, close to the muzzle.
    if (t.isJindo) ops.push({ op: "paint", f: ellipsoid(s * 0.034, -0.05, 0.056, 0.034, 0.02, 0.036), soft: 0.012, color: t.cream });
    else if (t.marked && !t.isCat) ops.push({ op: "paint", f: ellipsoid(s * 0.05, -0.036, 0.05, 0.04, 0.03, 0.04), color: t.cream });
    if (t.isHusky) ops.push({ op: "paint", f: ellipsoid(0, 0.03, 0.08, 0.016, 0.034, 0.03), color: t.cream });
    const bx = s * 0.07, by = t.isCat ? -0.004 : -0.014;
    ops.push({ op: "paint", f: sphere(bx, by, frontZ(field, bx, by), 0.011), soft: 0.006, strength: 0.5, color: "#f39a96" });
  }
  return ops;
}

const TAILS = {
  cat: { points: [[0, 0, 0], [0, 0.045, -0.05], [0, 0.1, -0.05], [0, 0.14, -0.072]], r: [0.019, 0.015] },
  dog_shiba: { points: [[0, 0, 0], [0, 0.052, -0.04], [0, 0.108, -0.034], [0, 0.138, 0.004]], r: [0.022, 0.015], tip: true },
  fox: { points: [[0, 0, 0], [0, 0.042, -0.055], [0, 0.085, -0.115]], r: [0.026, 0.036], tip: true },
  dog_husky: { points: [[0, 0, 0], [0, 0.05, -0.048], [0, 0.105, -0.032]], r: [0.021, 0.016], tip: true },
  dog: { points: [[0, 0, 0], [0, 0.05, -0.048], [0, 0.105, -0.032]], r: [0.021, 0.015] },
};
const TUCKED = [[0, 0.062, -0.112], [-0.082, 0.047, -0.09], [-0.103, 0.044, -0.01], [-0.045, 0.052, 0.065]];

function sampleCurve(points, count) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return curve.getSpacedPoints(count).map((p) => p.toArray());
}

function tailOps(t, points, r0, r1, tip) {
  const fur = new THREE.Color(t.fur);
  const end = points.at(-1);
  const ops = [{ op: "add", f: chain(points, r0, r1), color: (x, y, z, c) => {
    c.copy(fur);
    if (t.isCat) c.multiplyScalar(1 - 0.16 * smooth(0.3, 0.9, Math.sin((y + z) * 200)));
  } }];
  if (tip) ops.push({ op: "paint", f: sphere(...end, r1 * 1.7), soft: 0.008, color: t.cream });
  return ops;
}

export function buildClayPet(ctx, g, kind, accentColor, x, z, { stray = false } = {}) {
  const rig = g.userData.rig;
  const quality = CELL[ctx.quality] ? ctx.quality : "balanced";
  const cell = CELL[quality];
  const t = petTraits(kind, accentColor);
  t.stray = stray; // no collar or bell
  const tag = stray ? "|stray" : "";

  const body = new THREE.Group();
  g.add(body);
  for (const [lx, lz] of LEGS) {
    const joint = new THREE.Group();
    joint.position.set(lx, LEG_Y, lz);
    g.add(joint);
    rig.legs.push(joint);
  }
  const headShape = petHeadShape(t);
  const headField = fieldOf(headShape);
  const bodyOps = petBodyOps(t);
  const bodySurface = surfaceFor(`pet-body|${kind}|${quality}${tag}`, () => surfaceOf(bodyOps, {
    bounds: [-0.115, -0.02, -0.17, 0.115, 0.255, 0.16], cell, boneCount: 6, boneBlend: 0.008,
    occluder: (px, py, pz) => headField((px - HEAD_AT[0]) / HEAD_SCALE, (py - HEAD_AT[1]) / HEAD_SCALE, (pz - HEAD_AT[2]) / HEAD_SCALE) * HEAD_SCALE,
  }));
  const head = new THREE.Group();
  head.position.set(...HEAD_AT);
  // At rest the neck bone lies on the pet's own frame; from there it moves rigidly with the head.
  const neck = new THREE.Group();
  neck.position.set(...HEAD_AT).negate();
  head.add(neck);
  const bodyMesh = skinTo(ctx, surfaceGeometry(bodySurface, colorsFor(`pet-body|${kind}|${quality}|${t.fur}${tag}`, () => paintSurface(bodySurface, bodyOps))), [body, ...rig.legs, neck], clay(ctx, 0.68, 0.14));
  g.add(bodyMesh.mesh);
  g.add(head);
  attachHead(body, head);
  const face = new THREE.Group();
  face.scale.setScalar(HEAD_SCALE);
  head.add(face);
  const headRoot = new THREE.Group();
  face.add(headRoot);
  const ears = [-1, 1].map((s) => {
    const ear = new THREE.Group();
    ear.position.set(s * 0.054, 0.058, -0.012);
    // Matches the rest angle character-motion.js gives a cat's ears.
    ear.rotation.z = -s * 0.26;
    face.add(ear);
    return ear;
  });
  const headSurface = surfaceFor(`pet-head|${kind}|${quality}`, () => surfaceOf(headShape, {
    bounds: [-0.16, -0.13, -0.13, 0.16, 0.17, 0.17], cell: cell * 1.05 / HEAD_SCALE, boneCount: 3, boneBlend: 0.006,
  }));
  const headColors = colorsFor(`pet-head|${kind}|${quality}|${t.fur}`, () => paintSurface(headSurface, petHeadPaint(t, headShape, headField)));
  const headMesh = skinTo(ctx, surfaceGeometry(headSurface, headColors), [headRoot, ...ears], clay(ctx, 0.68, 0.14));
  face.add(headMesh.mesh);
  g.updateMatrixWorld(true);
  bodyMesh.bind();
  headMesh.bind();
  if (t.isCat) rig.ears = ears;

  const bead = t.isCat ? { x: 0.05, y: 0.01, r: 0.025 } : { x: 0.048, y: 0.022, r: 0.02 };
  for (const s of [-1, 1]) {
    const ex = s * bead.x;
    addBeadEye(ctx, face, rig.eyes, ex, bead.y, frontZ(headField, ex, bead.y) - bead.r * 0.32, bead.r, t.bead, quality);
  }

  // Mouth and whiskers as one thin mesh.
  const lines = [];
  const on = (px, py, lift = 0.0012) => [px, py, frontZ(headField, px, py) + lift];
  const my = t.isCat ? -0.03 : -0.036;
  lines.push(curveGeo([on(0, my + 0.009), on(0, my)], 0.0013));
  for (const s of [-1, 1]) lines.push(curveGeo([on(0, my), on(s * 0.006, my - 0.006), on(s * 0.012, my - 0.001)], 0.0013));
  const whisker = t.isCat ? { len: 0.062, r: 0.0011, rows: [[0.004, 0.2], [-0.002, 0], [-0.008, -0.2]] } : { len: 0.032, r: 0.001, rows: [[0, 0.12], [-0.007, -0.12]] };
  for (const s of [-1, 1]) {
    for (const [dy, fan] of whisker.rows) {
      const ox = s * 0.03, oy = -0.03 + dy;
      const a = on(ox, oy, -0.002);
      const c = [ox + s * whisker.len * 0.55, oy + fan * whisker.len * 0.6 + 0.003, a[2] + 0.004];
      const b = [ox + s * whisker.len, oy + fan * whisker.len - 0.004, a[2] - 0.006];
      lines.push(curveGeo([a, c, b], whisker.r));
    }
  }
  // Where a tongue comes out (social-motion.js), in the head's frame.
  head.userData.contacts = { mouth: on(0, my - 0.004).map((v) => v * HEAD_SCALE) };
  face.add(new THREE.Mesh(wrap(mergeData(lines)), plainMat(ctx, "#4a3330", 0.6)));

  const tailPivot = new THREE.Group();
  tailPivot.position.set(...TAIL_AT);
  const spec = TAILS[kind] ?? TAILS.dog;
  const tailPoints = sampleCurve(spec.points, 10);
  const tailShape = tailOps(t, tailPoints, spec.r[0], spec.r[1], spec.tip);
  const tailSurface = surfaceFor(`pet-tail|${kind}|${quality}`, () => surfaceOf(tailShape, {
    bounds: [-0.06, -0.04, -0.17, 0.07, 0.19, 0.09], cell: cell * 0.85,
  }));
  const tailMesh = new THREE.Mesh(surfaceGeometry(tailSurface, colorsFor(`pet-tail|${kind}|${quality}|${t.fur}`, () => paintSurface(tailSurface, tailShape))), clay(ctx, 0.68, 0.14));
  tailMesh.castShadow = true;
  tailPivot.add(tailMesh);
  body.add(tailPivot);

  const tuckedTail = new THREE.Group();
  const tuckedPoints = sampleCurve(TUCKED, 10);
  const tuckedShape = tailOps(t, tuckedPoints, t.isFox ? 0.03 : 0.018, t.isFox ? 0.03 : 0.016, t.isFox);
  const tuckedSurface = surfaceFor(`pet-tucked|${kind}|${quality}`, () => surfaceOf(tuckedShape, {
    bounds: [-0.16, -0.01, -0.17, 0.05, 0.11, 0.12], cell: cell * 0.9,
  }));
  const tuckedMesh = new THREE.Mesh(surfaceGeometry(tuckedSurface, colorsFor(`pet-tucked|${kind}|${quality}|${t.fur}`, () => paintSurface(tuckedSurface, tuckedShape))), clay(ctx, 0.68, 0.14));
  tuckedMesh.castShadow = true;
  tuckedTail.add(tuckedMesh);
  tuckedTail.visible = false;
  g.add(tuckedTail);

  rig.petPose = { body, head, tailPivot, tuckedTail, ears, fox: t.isFox };
  ctx.animatedTails.push({ pivot: tailPivot, phase: x * 1.7 + z, owner: g });
}

