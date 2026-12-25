// Where a resident stands to work at a hob, a sink, a basin or a counter appliance (MOT-08). The
// server places users south of a piece whatever its turn; the model names the point the hands work
// at, and the body stands in front of it, on a step where it is too short. Nothing is saved.
import * as THREE from "../vendor/three.module.min.js";

// The body's centre stays this far before the piece's front; the chest may lean over the top.
const CLEARANCE = 0.065;
// The step is set back from under the feet by this much, so it clears the cabinet's face.
const SET_BACK = 0.025;
// The work point sits at this height of a person's body (resident units): waist to chest.
const HAND_LEVEL = 0.19;
// Mori and the robot are shorter; what they work on is level with their middle.
const SMALL_LEVEL = 0.12;
// How far the body's centre is from the work point, seen from above, and the step under the feet.
const STATIONS = {
  hob: { reach: 0.34 }, sink: { reach: 0.29 }, basin: { reach: 0.2 },
  induction: { reach: 0.32 }, rice_cooker: { reach: 0.3 }, toaster: { reach: 0.33 },
  fruit_basket: { reach: 0.3 }, microwave: { reach: 0.27 },
  // What is touched rather than cooked at (MOT-11). `level` is how high on the body (resident units)
  // the hand is, `side` how far the working shoulder is off the body's middle, and `near` how close
  // to the piece's front the body may come. `square` keeps the body facing the piece: two hands reach
  // two places, which a turned body cannot.
  brew: { reach: 0.16, level: 0.27, side: 0.1, near: 0 },
  record: { reach: 0.18, level: 0.25, side: 0.1, near: 0.045 },
  alarm: { reach: 0.14, level: 0.27, side: 0.1, near: 0.045 },
  wipe: { reach: 0.18, level: 0.19, side: 0.05 },
  shade: { reach: 0.14, step: false, near: 0.05, square: true },
  umbrella: { reach: 0.17, side: 0.1, near: 0.05, step: false },
  mist: { reach: 0.15, level: 0.27, near: 0.045 },
  refill: { reach: 0.2, level: 0.27, side: 0.08, near: 0.045 },
};
// What a resident touches at a piece: its kind, what is being done, and the station and contact.
const TOUCH = [
  ["turntable", (m) => m.household_step === "music", "record", "arm"],
  ["table", (m) => m.household_step === "wipe", "wipe", "wipe"],
  ["curtain", (m) => ["open_shade", "close_shade"].includes(m.household_step), "shade", "pull"],
  ["blinds", (m) => ["open_shade", "close_shade"].includes(m.household_step), "shade", "pull"],
  ["alarm_clock", (m) => m.activity === "wake_alarm", "alarm", "button"],
  ["umbrella_stand", (m) => m.activity === "take_umbrella", "umbrella", "umbrella"],
  ["humidifier", (m) => m.activity === "enjoy_mist", "mist", "tank"],
  ["humidifier", (m) => m.activity === "empty_tank", "mist", "tank"],
  ["humidifier", (m) => m.activity === "refill_water", "refill", "fill"],
];
// Getting down takes this long, onto the floor this far from the step's middle.
const DOWN_SECONDS = 0.55;
const STEP_OFF = 0.26;
const FLOOR = 0.02;
const smooth = (a) => { const v = Math.max(0, Math.min(1, a)); return v * v * (3 - 2 * v); };
const APPLIANCES = new Set(["induction", "rice_cooker", "toaster", "fruit_basket", "microwave"]);

function stationOf(member, kind) {
  if (member.activity === "wash_dishes") return kind === "kitchen_counter" ? ["sink", "sink"] : null;
  if (member.activity === "cook") {
    if (kind === "kitchen_counter" && !member.meal_kind) return ["hob", "induction"];
    return member.meal_kind === kind && APPLIANCES.has(kind) ? [kind, kind] : null;
  }
  if (kind === "washbasin" && (member.activity === "wash" || (member.activity === "toilet" && member.toilet_step === "hands"))) {
    return ["basin", "basin"];
  }
  if (kind === "coffee_machine" && member.activity === "coffee" && member.coffee_stage === "brew") return ["brew", "button"];
  // Only people have the hands for these.
  const touch = member.kind?.startsWith("person_") && TOUCH.find(([of, does]) => of === kind && does(member));
  return touch ? [touch[2], touch[3]] : null;
}

// The work point in the model's frame. A contact is `[x, y, z]`, `{ model, at }` for a moving
// part's own frame, or one of the appliance shapes (kitchen.js).
function workPoint(model, contact, out) {
  if (Array.isArray(contact)) return out.fromArray(contact);
  const node = contact.model ?? contact.pot;
  model.updateWorldMatrix(true, true);
  return model.worldToLocal(node.localToWorld(out.fromArray(contact.at ?? contact.slot ?? contact.source)));
}

// The spot, the facing and the step's height, in the floor's frame. `side` turns the body a little
// around the work point toward the camera (MOT-05), as far as the step stays clear of the front.
// `eye` is the camera on the floor, `previous` the turn already taken at this piece.
export function workSpot(member, furniture, model, { eye = null, previous = null } = {}) {
  const found = model && stationOf(member, furniture?.kind);
  const contact = found && model.userData.contacts?.[found[1]];
  if (!contact) return null;
  const station = STATIONS[found[0]];
  const point = workPoint(model, contact, new THREE.Vector3()).multiply(model.scale);
  const nearest = (model.userData.contacts.front ?? 0.2) * model.scale.z + (station.near ?? CLEARANCE);
  const radius = Math.max(station.reach, nearest - point.z);
  const limit = station.square ? 0 : Math.min(model.userData.viewYaw ?? Math.PI / 6, Math.acos(Math.min(1, (nearest - point.z) / radius)));
  const front = model.rotation.y;
  let turn = 0;
  if (limit > 0.02) {
    let sign = Math.sign(previous ?? 0);
    if (!sign && eye) {
      const dx = eye.x - model.position.x, dz = eye.z - model.position.z;
      sign = dx * Math.cos(front) - dz * Math.sin(front) < -1e-6 ? -1 : 1;
    }
    turn = (sign || 1) * limit;
  }
  const stand = new THREE.Vector3(point.x + Math.sin(turn) * radius, 0, point.z + Math.cos(turn) * radius)
    .applyEuler(model.rotation).add(model.position);
  // The body stands beside the point, so that the working shoulder is in front of it.
  const yaw = front + Math.PI + turn;
  stand.x -= Math.cos(yaw) * (station.side ?? 0);
  stand.z += Math.sin(yaw) * (station.side ?? 0);
  const person = member.kind?.startsWith("person_");
  const height = model.position.y + point.y;
  const lift = station.step === false ? 0
    : height - 0.02 - (person ? (station.level ?? HAND_LEVEL) * 1.55 : SMALL_LEVEL * 1.25);
  return { x: stand.x, z: stand.z, yaw, turn, lift: lift > 0.04 ? lift : 0 };
}

// A step of this height under the feet, apart from the ones a chore brings (projects.js).
export function setStep(rig, lift, turn = 0) {
  if (!rig) return;
  // The step stays square to the piece while the body on it turns a little.
  if (rig.step) rig.step.rotation.y = -turn;
  const old = rig.step;
  if (old && Math.abs(old.userData.height - lift) < 0.005) return;
  if (old) {
    discard(old);
    rig.step = null;
    rig.lift = 0;
  }
  if (!(lift > 0) || !rig.root || rig.stool) return;
  const step = rig.step = new THREE.Group();
  step.userData.height = lift;
  const add = (w, h, d, color, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    step.add(mesh);
  };
  // Narrow front to back, so it stands clear of the cabinet's face.
  add(0.3, 0.032, 0.16, "#cd9158", 0, -0.036, -SET_BACK);
  for (const x of [-0.12, 0.12]) add(0.026, lift - 0.032, 0.13, "#906044", x, -0.052 - (lift - 0.032) / 2, -SET_BACK);
  step.scale.setScalar(1 / rig.root.scale.y);
  step.rotation.y = -turn;
  rig.root.add(step);
  rig.lift = lift;
}

// Getting up onto the step: up first, then over its edge, the step itself staying on the floor.
// `u` runs from 0 (on the floor beside it) to 1 (standing on it).
export function climbStep(info, pose, u, origin) {
  const up = smooth(u / 0.65), over = smooth((u - 0.3) / 0.7);
  const { group } = info, step = group.userData.rig.step;
  group.position.x = pose.x + (pose.at.x - origin.cx - pose.x) * over;
  group.position.z = pose.z + (pose.at.y - origin.cz - pose.z) * over;
  group.position.y = pose.y + (info.baseY - pose.y) * up + 0.035 * Math.sin(Math.PI * u);
  const s = group.scale.y || 1;
  const dx = pose.at.x - origin.cx - group.position.x, dz = pose.at.y - origin.cz - group.position.z;
  const cos = Math.cos(group.rotation.y), sin = Math.sin(group.rotation.y);
  step.position.set((dx * cos - dz * sin) / s, (info.baseY - group.position.y) / s, (dx * sin + dz * cos) / s);
}

function discard(step) {
  step.removeFromParent();
  step.traverse((node) => { node.geometry?.dispose(); node.material?.dispose(); });
}

// The floor beside the step somebody is up on: straight back from the piece, else to a side.
export function stepFoot(info, free) {
  const { group } = info, step = group.userData.rig.step;
  const yaw = group.rotation.y + step.rotation.y, sin = Math.sin(yaw), cos = Math.cos(yaw);
  const spots = [[-sin, -cos], [cos, -sin], [-cos, sin]].map(([x, z]) =>
    ({ x: group.position.x + x * STEP_OFF, z: group.position.z + z * STEP_OFF }));
  return spots.find(free) ?? spots[0];
}

// The step is left standing where it is, apart from the body and its model, until they are down.
export function detachStep(info, root, foot) {
  const rig = info.group.userData.rig, step = rig.step;
  info.group.updateMatrixWorld(true);
  root.attach(step);
  step.userData.leftBehind = true;
  rig.step = null;
  rig.lift = 0;
  const { x, y, z } = info.group.position;
  return { step, from: { x, y, z }, to: foot, elapsed: 0, y };
}

export function dropStep(info) {
  if (info.stepDown) discard(info.stepDown.step);
  info.stepDown = null;
}

// The climb backwards: over the step's edge first, then down. True once the feet are on the floor.
export function stepOff(info, dt) {
  const down = info.stepDown, { from, to } = down;
  down.elapsed += dt;
  const u = Math.min(1, down.elapsed / DOWN_SECONDS), v = 1 - u;
  const up = smooth(v / 0.65), over = smooth((v - 0.3) / 0.7);
  down.y = FLOOR + (from.y - FLOOR) * up + 0.035 * Math.sin(Math.PI * u);
  info.group.position.set(to.x + (from.x - to.x) * over, down.y, to.z + (from.z - to.z) * over);
  if (u < 1) return false;
  dropStep(info);
  return true;
}
