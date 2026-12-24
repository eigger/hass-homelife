// Pet supplies (O-10): the dog chew, automatic feeder, brush, litter box and leash stand. Models, the
// person's scoop, and the pieces that move while a pet or a pair uses them. The pets' poses are in
// companion-motion.js, the person's hands on the pet in social-motion.js.
import * as THREE from "../vendor/three.module.min.js";
import { handSocket } from "./character-rig.js";
import { tossAt } from "./companion-motion.js";
import { settled } from "./social-motion.js";

export const PET_CARE_KINDS = ["dog_chew", "pet_feeder", "pet_brush", "litter_box", "leash_stand"];

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 18) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const CREAM = "#fff3df", MINT = "#8fc9bd", DARK = "#3d4657", RED = "#e4574c", WOOD = "#c08a58", BONE = "#f3dfb8", KIBBLE = "#a2663a", SAND = "#e6d9bf", BLUE = "#4f9bd0";

function adder(ctx, group) {
  return (geometry, color, x = 0, y = 0, z = 0, to = group) => {
    const mesh = new THREE.Mesh(geometry, typeof color === "string" ? ctx._stdMat(color, 0.8) : color);
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
}

// A pet stands across the person, back within reach of the right hand (as at the dog cushion).
const pairSeats = (z) => [{ x: 0, y: 0, z, yaw: -Math.PI / 2 }, { x: 0.11, y: 0, z: z + 0.28, yaw: Math.PI }];

function dogChew(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  add(rod(1, 1, 0.012, 32), MINT, 0, 0.006, 0).scale.set(w * 0.5, 1, d * 0.5);
  add(rod(1, 1, 0.004, 32), CREAM, 0, 0.013, 0).scale.set(w * 0.4, 1, d * 0.4);
  const chew = data.chew = new THREE.Group();
  add(rod(0.013, 0.013, 0.1, 12), BONE, 0, 0, 0, chew).rotation.z = Math.PI / 2;
  for (const x of [-1, 1]) for (const z of [-1, 1]) add(ball(0.019), BONE, x * 0.054, 0, z * 0.014, chew);
  data.rest = [0, 0.034, 0];
  chew.position.set(...data.rest);
  group.add(chew);
  // On the mat, facing out over it.
  return { height: 0.055, residentAnchor: { x: 0, y: 0.012, z: -0.02, yaw: 0 } };
}

function petFeeder(ctx, group, w, d, data) {
  const add = adder(ctx, group), back = -d * 0.28;
  add(box(w * 0.62, 0.03, d * 0.94), CREAM, 0, 0.015, 0);
  add(box(w * 0.5, 0.2, d * 0.34), CREAM, 0, 0.13, back);
  // A clear hopper of food under a lid, a clock on the front and a spout over the bowl.
  const hopper = add(box(w * 0.46, 0.15, d * 0.31), "#d9f1fa", 0, 0.305, back);
  Object.assign(hopper.material = hopper.material.clone(), { transparent: true, opacity: 0.35, depthWrite: false });
  add(box(w * 0.42, 0.1, d * 0.27), KIBBLE, 0, 0.283, back);
  add(box(w * 0.52, 0.03, d * 0.37), MINT, 0, 0.394, back);
  add(rod(0.032, 0.032, 0.008, 24), "#ffffff", 0, 0.18, back + d * 0.17 + 0.002).rotation.x = Math.PI / 2;
  add(box(0.004, 0.02, 0.004), DARK, 0, 0.188, back + d * 0.17 + 0.007);
  add(box(0.014, 0.004, 0.004), DARK, 0.006, 0.18, back + d * 0.17 + 0.007);
  add(box(0.09, 0.045, 0.05), MINT, 0, 0.112, back + d * 0.17 + 0.02);
  data.light = add(ball(0.009), new THREE.MeshBasicMaterial({ color: "#48565e" }), w * 0.17, 0.2, back + d * 0.17);
  const bowl = d * 0.16;
  const dish = add(new THREE.CylinderGeometry(0.105, 0.08, 0.05, 28, 1, true), new THREE.MeshStandardMaterial({ color: "#4f9d94", roughness: 0.5, side: THREE.DoubleSide }), 0, 0.055, bowl);
  dish.castShadow = true;
  add(rod(0.08, 0.08, 0.004, 28), "#c9bca8", 0, 0.033, bowl);
  data.food = add(rod(0.07, 0.09, 0.03, 20), KIBBLE, 0, 0.052, bowl);
  data.food.visible = false;
  data.drops = [0, 1, 2, 3, 4].map(() => add(ball(0.008), KIBBLE, 0, 0, bowl - 0.02));
  data.drops.forEach((drop) => { drop.visible = false; });
  const side = 0.3;
  return { height: 0.41, residentAnchor: { x: 0, y: 0, z: bowl + side, yaw: Math.PI },
    residentSeats: [{ x: 0, y: 0, z: bowl + side, yaw: Math.PI },
      { x: -side, y: 0, z: bowl + 0.02, yaw: Math.PI / 2 }, { x: side, y: 0, z: bowl + 0.02, yaw: -Math.PI / 2 }] };
}

function petBrush(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  // A caddy with a comb and a bottle, and the brush standing in it.
  add(box(w * 0.9, 0.014, d * 0.7), WOOD, 0, 0.007, 0);
  for (const z of [-1, 1]) add(box(w * 0.9, 0.07, 0.012), WOOD, 0, 0.042, z * d * 0.34);
  for (const x of [-1, 1]) add(box(0.012, 0.07, d * 0.68), WOOD, x * w * 0.44, 0.042, 0);
  add(rod(0.022, 0.024, 0.1), BLUE, w * 0.26, 0.064, 0);
  add(rod(0.01, 0.013, 0.025, 12), CREAM, w * 0.26, 0.126, 0);
  add(box(0.05, 0.11, 0.008), MINT, -w * 0.27, 0.07, -d * 0.12);
  // Long side along x, bristles down.
  const brush = data.brush = new THREE.Group();
  add(box(0.085, 0.014, 0.042), RED, 0, 0, 0, brush);
  add(box(0.07, 0.016, 0.034), CREAM, 0, -0.014, 0, brush);
  add(rod(0.009, 0.011, 0.075, 12), RED, 0.077, 0, 0, brush).rotation.z = Math.PI / 2;
  data.rest = [-0.005, 0.115, d * 0.08];
  group.add(brush);
  const seats = pairSeats(d / 2 + 0.15);
  return { height: 0.17, residentAnchor: seats[0], residentSeats: seats };
}

function litterBox(ctx, group, w, d, data) {
  const add = adder(ctx, group), wall = 0.075;
  add(box(w, 0.014, d), BLUE, 0, 0.007, 0);
  // Low at the front, where the cat steps in.
  add(box(w, wall + 0.05, 0.014), BLUE, 0, (wall + 0.05) / 2, -d / 2 + 0.007);
  add(box(w, wall * 0.75, 0.014), BLUE, 0, wall * 0.375, d / 2 - 0.007);
  for (const x of [-1, 1]) add(box(0.014, wall + 0.02, d), BLUE, x * (w / 2 - 0.007), (wall + 0.02) / 2, 0);
  add(box(w - 0.03, 0.03, d - 0.03), SAND, 0, 0.026, 0);
  for (const [x, z, r] of [[-0.3, 0.2, 0.05], [0.28, -0.22, 0.06], [0.05, 0.28, 0.045]]) add(ball(1), SAND, x * w, 0.038, z * d).scale.set(r, 0.012, r * 0.8);
  data.mound = add(ball(1), SAND, 0, 0.04, d * 0.24);
  data.mound.scale.set(0.055, 0.026, 0.045);
  // The scoop hangs on the back wall.
  const scoop = data.scoop = new THREE.Group();
  buildScoop((geometry, color, x, y, z) => add(geometry, color, x, y, z, scoop));
  scoop.position.set(w * 0.36, wall + 0.05, -d / 2 + 0.02);
  scoop.rotation.x = -1.45;
  group.add(scoop);
  data.grains = Array.from({ length: 7 }, () => {
    const grain = add(ball(0.0065), "#cdbd9c");
    grain.visible = false;
    return grain;
  });
  data.floor = 0.045;
  group.userData.contacts = { sand: [w * 0.08, 0.1, d * 0.2] };
  return { height: 0.15, residentAnchor: { x: 0, y: 0.04, z: -d * 0.06, yaw: 0 },
    residentSeats: [{ x: 0, y: 0.04, z: -d * 0.06, yaw: 0 }, { x: 0, y: 0, z: d / 2 + 0.13, yaw: Math.PI }] };
}

// A slotted scoop: the handle's middle at the origin, the pan toward +z.
function buildScoop(put) {
  put(box(0.014, 0.01, 0.07), MINT, 0, 0, 0);
  put(box(0.056, 0.006, 0.056), MINT, 0, -0.006, 0.06);
  for (const x of [-1, 1]) put(box(0.005, 0.02, 0.056), MINT, x * 0.028, 0.002, 0.06);
  put(box(0.056, 0.02, 0.005), MINT, 0, 0.002, 0.034);
}

const LINKS = 15;
function leashStand(ctx, group, w, d, data) {
  const add = adder(ctx, group), top = 0.46;
  add(rod(w * 0.42, w * 0.46, 0.02, 28), WOOD, 0, 0.01, 0);
  add(rod(0.014, 0.016, top, 14), WOOD, 0, top / 2 + 0.01, 0);
  add(box(0.2, 0.035, 0.022), WOOD, 0, top, 0);
  for (const x of [-1, 1]) add(rod(0.007, 0.007, 0.04, 10), CREAM, x * 0.07, top, 0.028).rotation.x = Math.PI / 2;
  // A paw print, and a roll of bags on the post.
  add(ball(0.011), CREAM, 0, top - 0.004, 0.012).scale.z = 0.25;
  for (const x of [-0.012, 0, 0.012]) add(ball(0.005), CREAM, x, top + 0.01, 0.012).scale.z = 0.4;
  add(rod(0.022, 0.022, 0.05, 16), MINT, 0, 0.2, 0.034).rotation.z = Math.PI / 2;
  data.grip = add(new THREE.TorusGeometry(0.024, 0.006, 8, 20), RED);
  data.clip = add(ball(0.011), "#cfd6da");
  data.links = Array.from({ length: LINKS }, () => add(rod(0.0048, 0.0048, 1, 8), RED));
  data.pegs = [new THREE.Vector3(-0.07, top - 0.004, 0.04), new THREE.Vector3(0.07, top - 0.004, 0.04)];
  const seats = pairSeats(d / 2 + 0.17);
  return { height: 0.5, residentAnchor: seats[0], residentSeats: seats };
}

const BUILDERS = { dog_chew: dogChew, pet_feeder: petFeeder, pet_brush: petBrush, litter_box: litterBox, leash_stand: leashStand };
export function buildPetCare(ctx, group, kind, w, d) {
  const data = group.userData.petCare = { kind };
  const model = BUILDERS[kind](ctx, group, w, d, data);
  animate(data, group, null, null, 0, false);
  return { liveTarget: null, ...model };
}

export function addPetCareProp(part, activity) {
  if (activity !== "household_scoop_litter") return false;
  buildScoop(part);
  for (const [x, z] of [[-0.012, 0.05], [0.01, 0.066], [0.002, 0.048]]) part(ball(0.008), "#bba982", x, 0.004, z);
  return true;
}

const from = new THREE.Vector3(), to = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

// Hang the leash between two points of the stand's own frame, `sag` lower in the middle.
function hang(data, start, end, sag) {
  const at = (u, out) => { out.lerpVectors(start, end, u).y -= 4 * sag * u * (1 - u); return out; };
  data.links.forEach((link, i) => {
    at(i / LINKS, a);
    at((i + 1) / LINKS, b);
    link.position.addVectors(a, b).multiplyScalar(0.5);
    const length = b.sub(a).length();
    link.scale.y = length * 1.08;
    if (length > 1e-6) link.quaternion.setFromUnitVectors(UP, b.divideScalar(length));
  });
  data.grip.position.copy(start);
  data.clip.position.copy(end);
}

// A hand socket or a point of the pet, in the furniture's frame.
function local(group, node, x, y, z, out) {
  node.updateWorldMatrix(true, false);
  return group.worldToLocal(node.localToWorld(out.set(x, y, z)));
}
const hand = (group, person, index, out) => local(group, handSocket(person.group.userData.rig, index), 0, 0, 0.003, out);
function mouthOf(group, pet, forward, out) {
  const { head } = pet.group.userData.rig.petPose;
  const [x, y, z] = head.userData.contacts?.mouth ?? [0, 0, 0.05];
  return local(group, head, x, y - 0.004, z + forward, out);
}

// `pet` and `person` have arrived and are using the object, or are null. Everything not in use is
// put back, so an interrupted step leaves nothing behind.
function animate(data, group, pet, person, time, motion) {
  const step = pet?.careStep ?? null;
  if (data.chew) {
    data.chew.position.fromArray(data.rest);
    data.chew.rotation.set(0, 0, 0);
    if (step === "gnaw" || step === "toss") {
      const air = step === "toss" ? tossAt(motion ? time : null, pet.idlePhase ?? 0) : 0;
      data.chew.position.copy(mouthOf(group, pet, 0.012, from));
      data.chew.position.y += 0.26 * 4 * air * (1 - air);
      data.chew.rotation.z = step === "toss" ? air * Math.PI * 2 : motion ? 0.16 * Math.sin(time * 4.5) : 0;
    }
  }
  if (data.food) {
    // A real feeder that just fed (the pets gather) shows the food the same way.
    const pouring = step === "feed" || pet?.activity === "pet_gather", waiting = step === "wait_meal";
    data.food.visible = pouring;
    data.light.material.color.set(pouring ? "#7be39a" : waiting && (!motion || Math.sin(time * 6) > 0) ? "#ffb347" : "#48565e");
    data.drops.forEach((drop, i) => {
      const u = (time * 1.4 + i / 5) % 1;
      drop.visible = pouring && motion;
      drop.position.x = (i - 2) * 0.012;
      drop.position.y = 0.095 - 0.035 * u * u;
    });
  }
  if (data.brush) {
    data.brush.position.fromArray(data.rest);
    data.brush.rotation.set(0, 0, -Math.PI / 2);
    if (person?.petStep === "brush") {
      data.brush.position.copy(hand(group, person, 1, from));
      data.brush.position.y -= 0.012;
      data.brush.rotation.z = 0;
    }
  }
  if (data.grains) {
    data.scoop.visible = person?.householdStep !== "scoop_litter";
    data.mound.visible = step === "cover";
    data.grains.forEach((grain, i) => {
      const u = (time * 2.1 + i / 7) % 1, spread = ((i * 5) % 7) / 6 - 0.5;
      grain.visible = step === "dig" && motion;
      // Thrown back between the hind legs and over the sand.
      grain.position.set(spread * 0.16, data.floor + 0.09 * 4 * u * (1 - u), 0.05 - 0.2 * u);
    });
  }
  if (data.links) {
    if (person?.petStep === "show_leash") {
      hand(group, person, 1, from);
      hand(group, person, 1, to);
      to.x += 0.05 + (motion ? 0.03 * Math.sin(time * 5) : 0);
      to.y -= 0.1;
      hang(data, from, to, 0.13);
    } else if (person?.petStep === "clip_leash") {
      hand(group, person, 0, from);
      hand(group, person, 1, to);
      to.y -= 0.02;
      hang(data, from, to, 0.1);
    } else hang(data, ...data.pegs, 0.17);
  }
}

export function updatePetCare(renderer, time, motion) {
  for (const [id, entry] of renderer.furnitureGroups) {
    const data = entry.group?.userData?.petCare;
    if (!data) continue;
    let pet = null, person = null;
    for (const info of renderer.residentGroups?.values() ?? []) {
      if (info.furnitureId !== id || !settled(info)) continue;
      const rig = info.group.userData.rig;
      if ((info.careStep || info.activity === "pet_gather") && rig?.petPose) pet = pet?.careStep === "feed" || pet?.activity === "pet_gather" ? pet : info;
      else if (info.householdStep || (info.petStep && rig?.carePair)) {
        person = rig?.petPose ? person : info;
      }
    }
    if (person?.petStep === "show_leash") {
      // Held up high, and jingled.
      person.group.userData.rig.arms[1].rotation.x = -2.1 + (motion ? 0.14 * Math.sin(time * 5) : 0);
    }
    animate(data, entry.group, pet, person, time, motion);
  }
}
