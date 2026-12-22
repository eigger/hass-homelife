// The jar stand (O-12): jars of soy sauce and bean paste on stone slabs. One of them is seen to by
// day and covered again for rain and for the night. The model, the ladle and the lid that moves; the
// poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";

export const JANGDOKDAE = "jangdokdae";

const CLAY = "#a3623f", DARK = "#854a32", BAND = "#c08358", STONE = "#b9b4a8", PEBBLE = "#8f8b82";
const SAUCE = "#2b1511", PEPPER = "#cf3b32", COAL = "#26262a", WOOD = "#d3a26a";
const SLAB = 0.045, SWAP = 1.1; // seconds a lid takes from the jar to the slab

// Half outlines of a jar and its lid, as [radius, height] for a height and widest radius of 1.
const JAR = [[0, 0], [0.62, 0], [0.72, 0.06], [0.95, 0.4], [1, 0.62], [0.88, 0.84], [0.7, 0.93], [0.74, 1], [0.62, 1], [0.6, 0.9], [0.6, 0.78]];
const LID = [[0, 0.3], [0.24, 0.3], [0.26, 0.2], [0.6, 0.15], [0.84, 0.02], [0.84, -0.05], [0.74, -0.05], [0, 0.02]];
const lathe = (points, r, h) => new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x * r, y * h)), 28);

export function buildJangdokdae(ctx, group, w, d) {
  const add = (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, ctx._stdMat(color, 0.7));
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
  const jar = (x, z, r, h, color) => {
    const body = add(lathe(JAR, r, h), color, x, SLAB, z);
    body.material.side = THREE.DoubleSide;
    add(new THREE.TorusGeometry(r * 0.985, r * 0.022, 6, 28).rotateX(Math.PI / 2), BAND, x, SLAB + h * 0.66, z);
    const lid = new THREE.Group();
    add(lathe(LID, r, r * 0.75), color === CLAY ? DARK : CLAY, 0, 0, 0, lid).material.side = THREE.DoubleSide;
    lid.position.set(x, SLAB + h + r * 0.04, z);
    group.add(lid);
    return lid;
  };
  ctx._addRoundedBox(group, w, SLAB - 0.008, d, 0, (SLAB - 0.008) / 2, 0, ctx._stdMat(PEBBLE, 0.95), 0.01);
  for (const [x, wide] of [[-0.335, 0.31], [0, 0.34], [0.335, 0.31]]) {
    ctx._addRoundedBox(group, w * wide, 0.012, d * 0.94, w * x, SLAB - 0.006, 0, ctx._stdMat(STONE, 0.95), 0.004);
  }
  jar(-w * 0.31, -d * 0.2, 0.125, 0.32, CLAY);
  jar(w * 0.02, -d * 0.24, 0.115, 0.28, DARK);
  jar(w * 0.33, -d * 0.2, 0.125, 0.34, CLAY);
  jar(w * 0.38, d * 0.22, 0.07, 0.13, DARK);

  // The jar in front is the one people open.
  const r = 0.1, h = 0.2, x = 0, z = d * 0.28, rim = SLAB + h;
  const data = group.userData.jangdok = { lidOpen: false };
  data.lid = jar(x, z, r, h, CLAY);
  data.shut = data.lid.position.clone();
  data.aside = new THREE.Vector3(-w * 0.3, SLAB + r * 0.04, d * 0.26);
  // Peppers and charcoal float on the sauce, as they do to keep it.
  add(new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.004, 24), SAUCE, x, SLAB + h * 0.8, z);
  for (const [px, pz, turn] of [[-0.022, 0.012, 0.5], [0.024, -0.016, -0.7]]) {
    const pepper = add(new THREE.CapsuleGeometry(0.006, 0.026, 3, 8).rotateZ(Math.PI / 2), PEPPER, x + px, SLAB + h * 0.8 + 0.004, z + pz);
    pepper.rotation.y = turn;
  }
  add(new THREE.BoxGeometry(0.018, 0.01, 0.014), COAL, x + 0.02, SLAB + h * 0.8 + 0.004, z + 0.026).rotation.y = 0.4;

  group.userData.contacts = {
    stir: [x + 0.04, rim + 0.075, z - 0.03],
    rim: [x - r * 0.66, rim + 0.012, z + r * 0.3],
    // The hands go along with the lid while it moves.
    lid: { node: data.lid, at: [0, 0.03, r * 0.35] },
  };
  return { liveTarget: null, height: SLAB + 0.4, residentAnchor: { x, y: 0, z: d / 2 + 0.09, yaw: Math.PI } };
}

// `lidOpen` is what the server says. `user` is whoever sees to the jars, also on the way there: the lid
// waits for them to arrive. Without motion it is simply where it belongs.
export function animateJangdok(data, user, time, motion) {
  const step = user?.householdStep;
  if (!(user?.walk && (step === "check_jars" || step === "cover_jars"))) data.open = data.lidOpen;
  else data.open ??= step === "cover_jars" || data.lidOpen;
  const goal = data.open ? 1 : 0;
  data.moved ??= goal;
  if (motion) {
    const passed = time - (data.time ?? time);
    data.time = time;
    const reach = passed < 0 || passed > 1 ? 1 : passed / SWAP;
    data.moved += Math.max(-reach, Math.min(reach, goal - data.moved));
  } else if (data.time === undefined) data.moved = goal;
  // A still frame (also drawn at every update) leaves the movement under way alone.
  const at = motion ? data.moved : goal, u = at * at * (3 - 2 * at);
  data.lid.position.lerpVectors(data.shut, data.aside, u);
  data.lid.position.y += Math.sin(u * Math.PI) * 0.09;
}

export function addJangdokProp(part, activity) {
  if (activity !== "household_check_jars") return false;
  // A wooden ladle, held at the end of its handle.
  part(new THREE.CylinderGeometry(0.0042, 0.0042, 0.105, 8), WOOD, 0, -0.035, 0);
  part(new THREE.SphereGeometry(0.0165, 14, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), WOOD, 0, -0.084, 0.008).material.side = THREE.DoubleSide;
  return true;
}
