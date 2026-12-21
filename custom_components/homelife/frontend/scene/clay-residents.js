// Clay-toy residents: chunky soft figures whose body, head and hair are each one seamless mesh
// meshed from signed-distance shapes, with glossy bead eyes. The body is skinned to the rig's own
// joints (pelvis, spine, hips, knees, shoulders and elbows for people; leg pivots for pets), so every
// pose in character-motion.js drives it unchanged. Joint positions match the previous models so
// props, seats and gestures still line up; a hand socket at each hand ball holds props.
import * as THREE from "../vendor/three.module.min.js";
import {
  chain, cone, ellipsoid, fieldOf, frontZ, grow, joinSurfaces, paintSurface,
  smax, sphere, squash, surfaceGeometry, surfaceOf, torus,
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
// Matte clay with a soft rim light that lifts the silhouette off the floor.
function clay(ctx, roughness = 0.64, rim = 0.12) {
  return material(`clay|${roughness}|${rim}`, () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness, metalness: 0 });
    const rimValue = new THREE.Vector2(rim, 3);
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRim = { value: rimValue };
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform vec2 uRim;\nvoid main() {")
        .replace("#include <opaque_fragment>", `{
          float rimF = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), uRim.y);
          outgoingLight += vec3(1.0, 0.965, 0.92) * rimF * uRim.x * (0.35 + 0.65 * diffuseColor.rgb);
        }
        #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => "homelife-clay";
    return mat;
  }, ctx);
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
// Skeleton order (bone indices in humanBodyOps).
const B = { pelvis: 1, spine: 2, hip: [3, 4], knee: [5, 6], shoulder: [7, 8], elbow: [9, 10] };
export const HUMAN_BONES = ["root", "pelvis", "spine", "hipL", "hipR", "kneeL", "kneeR", "shoulderL", "shoulderR", "elbowL", "elbowR"];
const EYE = { x: 0.044, y: -0.01, r: 0.0185 };

export function humanPalette(kind, accent, outfit) {
  const shirt = new THREE.Color(accent);
  if (outfit === "pajamas") shirt.lerp(new THREE.Color("#cedbff"), 0.55);
  if (outfit === "coat") shirt.lerp(new THREE.Color("#355272"), 0.68);
  const shirtHex = `#${shirt.getHexString()}`;
  return {
    shirt: shirtHex,
    pant: outfit === "pajamas" ? shirtHex : PANTS[kind] ?? "#3e5573",
    shoe: outfit === "pajamas" ? hex(accent) : SHOES[kind] ?? "#8a5c42",
    skin: SKIN[kind] ?? "#fde0c8",
    hair: HAIR[kind] ?? "#3b2b25",
    trim: outfit === "coat" || kind === "person_formal" || kind === "person_glasses" ? "#f8f3ea" : shade(shirtHex, 0.82),
    longSleeve: LONG_SLEEVES.has(kind) || outfit === "coat" || outfit === "pajamas",
    apron: outfit === "apron",
    plain: outfit === "coat" || outfit === "pajamas",
  };
}

// Bones follow HUMAN_BONES. Each shape belongs to a body part (group: the torso as the root, a hip or
// a shoulder), weighted between parts exactly as before the bending joints; within a part the torso
// is cut at the spine joint, each leg at the knee and each arm at the elbow. The root bone itself
// keeps no weight and stays for the skeleton order.
const TORSO = 0;
const waistCut = [[B.pelvis, (x, y) => y - SPINE_Y], [B.spine]];
export function humanBodyOps(kind, p) {
  const dress = kind === "person_cozy";
  const w = kind === "person_glasses" ? 0.95 : kind === "person_maker" ? 1.04 : 1;
  const shirtColor = (x, y, z, c) => {
    c.set(p.shirt);
    if (p.apron && z > 0.01 && Math.abs(x) < 0.046 && y > 0.13 && y < 0.245) {
      c.set("#f3eee4");
      return;
    }
    if (!p.plain) {
      if (kind === "person_formal" && z > 0 && y > 0.205 && Math.abs(x) < (y - 0.205) * 0.62) c.set("#fbf3e6");
      if (kind === "person_formal" && z > 0 && y > 0.16 && y < 0.25 && Math.abs(x) < 0.0055 + (0.25 - y) * 0.05) c.set("#c74646");
      if (kind === "person_maker" && z > 0.01 && ((Math.abs(x) < 0.04 && y < 0.215) || (Math.abs(Math.abs(x) - 0.03) < 0.007 && y >= 0.215))) c.set("#4f7398");
      if (kind === "person_active" && Math.abs(Math.abs(x) - 0.05) < 0.006) c.set("#fbf3e6");
    }
    if (!dress && y < 0.148) c.set(p.pant);
  };
  const ops = [
    { op: "add", f: squash(cone([0, 0.13, 0], [0, 0.255, 0], 0.074 * w, 0.054 * w), [0, 0.19, 0], 1, 1, 0.84), group: TORSO, bones: waistCut, seam: JOINT_SEAM, color: shirtColor },
    { op: "add", f: ellipsoid(0, 0.15, 0, 0.068 * w, 0.04, 0.056), k: 0.02, group: TORSO, bone: B.pelvis, color: dress ? p.shirt : p.pant },
    { op: "add", f: cone([0, 0.255, 0], [0, 0.292, 0], 0.036, 0.031), k: 0.012, group: TORSO, bone: B.spine, color: p.trim },
  ];
  if (dress) {
    const skirt = squash(cone([0, 0.205, -0.004], [0, 0.078, -0.004], 0.058, 0.094), [0, 0.14, -0.004], 1, 1, 0.8);
    ops.push({ op: "add", f: (x, y, z) => smax(skirt(x, y, z), 0.07 - y, 0.01), k: 0.014, group: TORSO, bone: B.pelvis, color: shirtColor });
  }
  // A flat seat so a sitter rests on the hip line instead of sinking into the chair.
  ops.push({ op: "sub", f: (x, y) => y - (dress ? 0.07 : 0.112), k: 0.01 });
  for (const s of [-1, 1]) {
    const side = s < 0 ? 0 : 1;
    const hip = B.hip[side], knee = B.knee[side], shoulder = B.shoulder[side], elbow = B.elbow[side];
    const kneeCut = [[hip, (x, y) => KNEE_Y - y], [knee]];
    const elbowCut = [[shoulder, (x, y) => armT(x, y) - ELBOW_T], [elbow]];
    const foreColor = (x, y, z, c) => c.set(!p.longSleeve ? p.skin : armT(x, y) > 0.071 ? p.trim : p.shirt);
    ops.push(
      { op: "add", f: cone([s * LEG_TOP[0], LEG_TOP[1], LEG_TOP[2]], [s * LEG_FOOT[0], LEG_FOOT[1], LEG_FOOT[2]], 0.034, 0.032), k: 0.012, group: hip, bones: kneeCut, seam: JOINT_SEAM, color: (x, y, z, c) => c.set(kind === "person_active" && y < 0.088 ? p.skin : p.pant) },
      { op: "add", f: ellipsoid(s * 0.041, 0.022, 0.018, 0.033, 0.024, 0.05), k: 0.008, group: hip, bone: knee, color: p.shoe },
      { op: "add", f: cone([s * 0.066, 0.246, 0], bindPoint(s, ELBOW_T), 0.029, 0.027), k: 0.01, group: shoulder, bones: elbowCut, seam: JOINT_SEAM, color: p.shirt },
      { op: "add", f: cone(bindPoint(s, ELBOW_T), bindPoint(s, 0.078, 0.004), 0.027, 0.026), k: 0.004, group: shoulder, bones: elbowCut, seam: JOINT_SEAM, color: foreColor },
      { op: "add", f: sphere(...bindPoint(s, HAND_T, HAND_Z), 0.028), k: 0.006, group: shoulder, bone: elbow, color: p.skin },
    );
  }
  ops.push({ op: "paint", f: (x, y) => y - 0.0055, color: kind === "person_formal" ? "#151619" : "#f1e7d6" });
  if ((kind === "person_classic" || kind === "person_cozy") && !p.plain) {
    for (const by of [0.235, 0.205, 0.175]) ops.push({ op: "paint", f: sphere(0, by, 0.0625, 0.0066), color: "#fbf3e6" });
  }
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

function hairOps(style, color) {
  const base = new THREE.Color(color);
  const hairColor = (x, y, z, c) => c.copy(base).multiplyScalar(0.9 + 0.1 * smooth(-0.06, 0.1, y));
  const add = (f, k, c = hairColor) => ({ op: "add", f, k, color: c });
  const face = (k = 0.014) => ({ op: "sub", f: ellipsoid(0, -0.052, 0.066, 0.102, 0.086, 0.09), k });
  const nape = (cut) => ({ op: "sub", f: (x, y, z) => y - cut + Math.max(0, -z) * 0.65, k: 0.02 });
  const ops = [add(ellipsoid(0, 0.016, -0.006, 0.128, 0.117, 0.113), 0)];
  if (style === "spiky") {
    ops.push(nape(-0.04), face());
    for (const [x, tilt] of [[-0.066, -0.012], [-0.034, -0.004], [0, 0.003], [0.034, 0.01], [0.064, 0.016]]) ops.push(add(cone([x * 0.9, 0.08, 0.07], [x + tilt, 0.036, 0.104], 0.02, 0.006), 0.012));
    ops.push(add(cone([0, 0.1, -0.025], [-0.022, 0.134, -0.058], 0.028, 0.006), 0.022), add(cone([0.03, 0.094, -0.05], [0.046, 0.122, -0.088], 0.024, 0.005), 0.022));
  } else if (style === "bob") {
    ops.push(nape(-0.085), face(0.012));
    ops.push(add(ellipsoid(-0.1, -0.045, -0.008, 0.044, 0.068, 0.08), 0.04), add(ellipsoid(0.1, -0.045, -0.008, 0.044, 0.068, 0.08), 0.04), add(ellipsoid(0, -0.035, -0.055, 0.11, 0.072, 0.075), 0.04));
    for (const x of [-0.064, -0.032, 0, 0.032, 0.064]) ops.push(add(cone([x * 0.92, 0.08, 0.075], [x, 0.034, 0.104], 0.019, 0.013), 0.012));
    ops.push({ op: "sub", f: (x, y) => y + 0.088, k: 0.01 });
  } else if (style === "swoop" || style === "slick") {
    ops.push(nape(-0.035), face(0.016));
    const big = style === "swoop";
    ops.push(add(cone([-0.074, 0.088, 0.055], [0.058, big ? 0.046 : 0.058, 0.1], big ? 0.04 : 0.032, big ? 0.016 : 0.012), 0.02));
    ops.push(add(cone([0.07, 0.07, 0.05], [0.094, 0.03, 0.065], 0.026, 0.012), 0.02));
  } else if (style === "bun") {
    ops.push(nape(-0.06), face(0.014));
    ops.push(add(cone([-0.07, 0.085, 0.06], [0, 0.05, 0.1], 0.034, 0.016), 0.018), add(cone([0.07, 0.085, 0.06], [0, 0.05, 0.1], 0.034, 0.016), 0.018));
    ops.push(add(sphere(0, 0.108, -0.072, 0.047), 0.02));
    ops.push({ op: "paint", f: (x, y, z) => Math.abs(Math.hypot(y - 0.09, z + 0.055) - 0.05) - 0.006 + Math.max(0, Math.abs(x) - 0.06), color: "#f6efe2" });
  } else if (style === "long") {
    ops.push(face(0.014));
    for (const s of [-1, 1]) ops.push(add(cone([s * 0.092, 0.03, -0.01], [s * 0.088, -0.17, -0.03], 0.052, 0.034), 0.04));
    ops.push(add(ellipsoid(0, -0.08, -0.06, 0.112, 0.13, 0.062), 0.04));
    for (const x of [-0.06, -0.02, 0.025, 0.065]) ops.push(add(cone([x * 0.9, 0.08, 0.075], [x * 1.05, 0.036, 0.103], 0.02, 0.012), 0.012));
    ops.push({ op: "sub", f: (x, y) => y + 0.19, k: 0.012 });
    ops.push({ op: "sub", f: ellipsoid(0, -0.17, 0.03, 0.07, 0.07, 0.07), k: 0.02 });
  } else if (style === "pony") {
    ops.push(nape(-0.05), face());
    for (const [x, tilt] of [[-0.05, -0.01], [-0.017, 0], [0.017, 0.006], [0.05, 0.012]]) ops.push(add(cone([x * 0.9, 0.082, 0.072], [x + tilt, 0.04, 0.103], 0.022, 0.008), 0.012));
    ops.push(add(cone([0, 0.06, -0.112], [0, -0.012, -0.15], 0.03, 0.011), 0.014));
    ops.push({ op: "paint", f: (x, y, z) => Math.abs(y - 0.064 - z * 0.42) - 0.0085, color: "#f26d5b" });
  } else if (style === "hat") {
    const hat = "#eec24e";
    ops.length = 0;
    ops.push(add(ellipsoid(-0.098, -0.02, -0.02, 0.032, 0.05, 0.07), 0), add(ellipsoid(0.098, -0.02, -0.02, 0.032, 0.05, 0.07), 0.01), add(ellipsoid(0, -0.02, -0.07, 0.09, 0.055, 0.045), 0.02));
    ops.push(face(0.012));
    ops.push(add(ellipsoid(0, 0.03, -0.004, 0.13, 0.116, 0.124), 0.01, hat));
    ops.push({ op: "sub", f: (x, y, z) => y - 0.012 + Math.max(0, -z) * 0.4, k: 0.006 });
    ops.push(add(squash(ellipsoid(0, 0.016, 0.062, 0.122, 0.04, 0.095), [0, 0.016, 0.062], 1, 0.28, 1), 0.006, shade(hat, 0.92)));
    ops.push(add(sphere(0, 0.146, -0.004, 0.012), 0.006, shade(hat, 0.88)));
  }
  return ops.map((o) => (o.f ? { ...o, f: grow(o.f, 1.05) } : o));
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
    return [0.022 - 0.0252 * Math.sin(a), 0.018 + 0.0525 * Math.cos(a)];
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
  }

  const headOps = humanHeadOps(p.skin);
  const headField = fieldOf(headOps);
  const hairShape = hairOps(style, p.hair);
  const bodyOps = humanBodyOps(kind, p);
  const bodySurface = surfaceFor(`human-body|v3|${kind}|${quality}`, () => surfaceOf(bodyOps, {
    bounds: [-0.19, -0.02, -0.095, 0.19, 0.34, 0.105], cell, boneCount: HUMAN_BONES.length, boneBlend: 0.006,
    occluder: (x, y, z) => headField(x, y - HEAD_Y, z),
  }));
  const bodyColors = colorsFor(`human-body|v3|${kind}|${quality}|${JSON.stringify(p)}`, () => paintSurface(bodySurface, bodyOps));
  const body = skinTo(ctx, surfaceGeometry(bodySurface, bodyColors), [bodyRoot, pelvis, spine, ...rig.legs, ...rig.knees, ...rig.arms, ...rig.elbows], clay(ctx));
  g.add(body.mesh);
  g.updateMatrixWorld(true);
  body.bind();
  for (const [index, arm] of rig.arms.entries()) arm.rotation.z = rig.restSplay[index];

  // The head rides the spine so a bow takes it along; it is not skinned.
  const head = joint(spine, "head", 0, HEAD_Y - SPINE_Y, 0);
  rig.head = head;

  // The face: cheeks and blush are painted into the head colors.
  const headPaint = [...headOps];
  for (const s of [-1, 1]) {
    const bx = s * 0.068, by = -0.03;
    headPaint.push({ op: "paint", f: sphere(bx, by, frontZ(headField, bx, by), 0.012), soft: 0.006, strength: 0.55, color: "#f39a96" });
  }
  const headSurface = surfaceFor(`human-head|${style}|${quality}`, () => surfaceOf(headOps, {
    bounds: [-0.16, -0.14, -0.13, 0.16, 0.14, 0.13], cell: cell * 1.25, occluder: fieldOf(hairShape),
  }));
  const headMesh = new THREE.Mesh(surfaceGeometry(headSurface, colorsFor(`human-head|${style}|${quality}|${p.skin}`, () => paintSurface(headSurface, headPaint))), clay(ctx));
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  head.add(headMesh);

  // Hair, with a sprout, ponytail or glasses joined into the same mesh.
  const hairKey = `human-hair|${kind}|${quality}`;
  const hairParts = surfaceFor(hairKey, () => {
    const parts = [{ ops: hairShape, surface: surfaceOf(hairShape, {
      bounds: [-0.18, style === "long" ? -0.23 : -0.13, style === "pony" ? -0.20 : -0.17, 0.18, 0.2, style === "hat" ? 0.18 : 0.15], cell: cell * 1.3, aoScale: 0.7,
    }) }];
    if (style === "spiky" || style === "bob") {
      const sprout = [
        { op: "add", f: cone([0.004, 0.118, 0], [0.006, 0.144, 0.006], 0.006, 0.0045), color: p.hair },
        { op: "add", f: cone([0.006, 0.144, 0.006], [-0.012, 0.162, 0.022], 0.0045, 0.0015), k: 0.004, color: p.hair },
      ];
      parts.push({ ops: sprout, surface: surfaceOf(sprout, { bounds: [-0.03, 0.1, -0.015, 0.025, 0.175, 0.035], cell: 0.0024 }) });
    }
    if (kind === "person_glasses") {
      const frame = "#5e4535";
      const glasses = [
        { op: "add", f: torus(-EYE.x, EYE.y - 0.002, 0.104, 0.029, 0.0028), color: frame },
        { op: "add", f: torus(EYE.x, EYE.y - 0.002, 0.104, 0.029, 0.0028), color: frame },
        { op: "add", f: cone([-0.016, EYE.y + 0.004, 0.106], [0.016, EYE.y + 0.004, 0.106], 0.0026), color: frame },
      ];
      parts.push({ ops: glasses, surface: surfaceOf(glasses, { bounds: [-0.08, -0.05, 0.094, 0.08, 0.025, 0.114], cell: 0.0026 }) });
    }
    return parts;
  });
  const hairSurface = surfaceFor(`${hairKey}|joined`, () => joinSurfaces(hairParts.map((part) => part.surface)));
  const hairColors = colorsFor(`${hairKey}|${p.hair}`, () => {
    const list = hairParts.map((part) => paintSurface(part.surface, part.ops));
    const out = new Float32Array(list.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const c of list) { out.set(c, offset); offset += c.length; }
    return out;
  });
  const hairMesh = new THREE.Mesh(surfaceGeometry(hairSurface, hairColors), clay(ctx, 0.52, 0.12));
  hairMesh.castShadow = true;
  hairMesh.receiveShadow = true;
  hairMesh.userData.ignoreSleepBounds = true;
  head.add(hairMesh);

  for (const s of [-1, 1]) {
    const x = s * EYE.x;
    addBeadEye(ctx, head, rig.eyes, x, EYE.y, frontZ(headField, x, EYE.y) - EYE.r * 0.32, EYE.r, "#1a1311", quality);
  }
  const mouthY = -0.054, mz = frontZ(headField, 0, mouthY) + 0.0012;
  const smile = new THREE.Mesh(curveGeo([[-0.013, mouthY + 0.0035, mz - 0.0015], [0, mouthY - 0.002, mz + 0.001], [0.013, mouthY + 0.0035, mz - 0.0015]], 0.0021), plainMat(ctx, "#a86157", 0.7));
  head.add(smile);
  rig.smile = smile;
}

// ------------------------------------------------------------------ pets
// Joint positions shared with character-motion.js (leg pivots, head, tail).
const LEGS = [[-0.048, 0.046], [0.048, 0.046], [-0.048, -0.068], [0.048, -0.068]];
const LEG_Y = 0.068;
const HEAD_AT = [0, 0.218, 0.072];
const HEAD_SCALE = 0.92;
const TAIL_AT = [0, 0.118, -0.112];

function petTraits(kind, accent) {
  const isCat = kind === "cat", isShiba = kind === "dog_shiba", isFox = kind === "fox", isHusky = kind === "dog_husky";
  return {
    kind, isCat, isShiba, isFox, isHusky, isDog: !isCat && !isFox, fur: hex(accent), cream: "#faf2e4",
    marked: isCat || isShiba || isFox || isHusky,
    paw: isFox ? "#3b3230" : "#faf2e4",
    collar: isCat ? "#ef7d6c" : isShiba ? "#d9534f" : isHusky ? "#529cb8" : isFox ? "#6ea67a" : "#5e8cc4",
    nose: isCat ? "#f08c98" : "#2b2523", inner: isCat ? "#f4a6b0" : "#faf2e4",
    bead: isHusky ? "#22405c" : "#1a1311",
  };
}

// Bones: 0 body group, 1-4 the leg pivots.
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
    { op: "add", f: cone([0, 0.14, 0.05], [0, 0.19, 0.068], 0.05, 0.044), k: 0.02, bone: 0, color: furColor },
    { op: "add", f: (x, y, z) => { const py = y - 0.166, pz = z - 0.062; return ring(x, py * ca - pz * sa, py * sa + pz * ca); }, k: 0.004, bone: 0, color: t.collar },
    { op: "add", f: sphere(0, 0.143, 0.108, 0.011), k: 0.002, bone: 0, color: "#f0c24b" },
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
    add(ellipsoid(0, -0.028, 0.088, t.isFox ? 0.032 : 0.038, 0.029, t.isFox ? 0.05 : 0.042), 0.026, t.cream);
    add(ellipsoid(0, -0.046, 0.07, 0.03, 0.017, 0.03), 0.02, t.cream);
    add(ellipsoid(0, -0.014, t.isFox ? 0.136 : 0.128, 0.014, 0.01, 0.009), 0.006, t.nose);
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
    if (t.marked && !t.isCat) ops.push({ op: "paint", f: ellipsoid(s * 0.05, -0.036, 0.05, 0.04, 0.03, 0.04), color: t.cream });
    if (t.isShiba) ops.push({ op: "paint", f: sphere(s * 0.029, 0.04, 0.075, 0.0085), color: t.cream });
    if (t.isHusky) ops.push({ op: "paint", f: ellipsoid(0, 0.03, 0.08, 0.016, 0.034, 0.03), color: t.cream });
    const bx = s * 0.07, by = t.isCat ? -0.004 : -0.014;
    ops.push({ op: "paint", f: sphere(bx, by, frontZ(field, bx, by), 0.011), soft: 0.006, strength: 0.5, color: "#f39a96" });
  }
  return ops;
}

const TAILS = {
  cat: { points: [[0, 0, 0], [0, 0.045, -0.05], [0, 0.1, -0.05], [0, 0.14, -0.072]], r: [0.019, 0.015] },
  dog_shiba: { points: [[0, 0, 0], [0, 0.055, -0.028], [0.022, 0.095, 0.012], [0, 0.072, 0.042]], r: [0.022, 0.017], tip: true },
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

export function buildClayPet(ctx, g, kind, accentColor, x, z) {
  const rig = g.userData.rig;
  const quality = CELL[ctx.quality] ? ctx.quality : "balanced";
  const cell = CELL[quality];
  const t = petTraits(kind, accentColor);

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
  const bodySurface = surfaceFor(`pet-body|${kind}|${quality}`, () => surfaceOf(bodyOps, {
    bounds: [-0.115, -0.02, -0.17, 0.115, 0.255, 0.16], cell, boneCount: 5, boneBlend: 0.008,
    occluder: (px, py, pz) => headField((px - HEAD_AT[0]) / HEAD_SCALE, (py - HEAD_AT[1]) / HEAD_SCALE, (pz - HEAD_AT[2]) / HEAD_SCALE) * HEAD_SCALE,
  }));
  const bodyMesh = skinTo(ctx, surfaceGeometry(bodySurface, colorsFor(`pet-body|${kind}|${quality}|${t.fur}`, () => paintSurface(bodySurface, bodyOps))), [body, ...rig.legs], clay(ctx, 0.68, 0.14));
  g.add(bodyMesh.mesh);

  const head = new THREE.Group();
  head.position.set(...HEAD_AT);
  g.add(head);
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

  rig.petPose = { body, head, tailPivot, tuckedTail, fox: t.isFox };
  ctx.animatedTails.push({ pivot: tailPivot, phase: x * 1.7 + z, owner: g });
}

