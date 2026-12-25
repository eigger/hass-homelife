// Props for the chores and hobbies of clay people (ACT-24..36). Every movable piece is its own
// group in resident units, so chore-motion.js can place it from a hand socket. Contacts are points
// in the piece's own frame. Robots and Mori keep the one-piece props in characters.js.
import * as THREE from "../vendor/three.module.min.js";
import { addGuitar } from "./hobby.js";
import { CRATE } from "./dish-motion.js";

// The chore each activity acts out. Activities that share one use the same props and motion.
export const CHORES = {
  sweep: "sweep", household_take_tool: "sweep", household_clean_floor: "sweep", household_return_tool: "sweep",
  household_load: "load", laundry: "load", unload_laundry: "unload", household_hang: "hang",
  household_fold: "fold", fold_laundry: "fold",
  water_plant: "water", household_water: "water", refill_bowl: "feed", household_feed_fish: "fish",
  household_paint: "paint", household_guitar: "guitar", household_shoes: "shoes", household_bag: "bag",
  exercise_rest: "wipe", load_dishwasher: "dishes", unload_dishes: "dishes",
  check_mail: "mail", check_batteries: "battery", household_collect: "collect", household_store: "store",
  household_choose_outfit: "outfit", household_clean_tank: "scrub",
};

// The step that brings the hands up to a piece of furniture made for taller people.
export const STOOLS = { household_feed_fish: 0.2, household_clean_tank: 0.12, check_mail: 0.12, check_batteries: 0.2 };

const cylinder = (top, bottom, height, sides = 12) => new THREE.CylinderGeometry(top, bottom, height, sides);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const ball = (r) => new THREE.SphereGeometry(r, 12, 8);

function pieces(prop) {
  const parts = prop.userData.parts = {};
  return (name, contacts = {}) => {
    const group = parts[name] = new THREE.Group();
    group.name = name;
    group.userData.contacts = contacts;
    prop.add(group);
    return (geometry, color, x = 0, y = 0, z = 0, tilt = 0, parent = group) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
      mesh.position.set(x, y, z);
      mesh.rotation.x = tilt;
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
  };
}

// A few loose bits (food, seeds) that fall in one stream.
function bits(prop, color, size) {
  const group = new THREE.Group();
  const geometry = ball(size), material = new THREE.MeshStandardMaterial({ color });
  for (let i = 0; i < 8; i++) group.add(new THREE.Mesh(geometry, material));
  group.visible = false;
  prop.add(group);
  prop.userData.bits = group;
}

// A little shirt on a hanger, its middle at the origin and its front toward +z. The hands hold it by
// a shoulder. The wardrobe hangs the same one at the resident's scale.
export const OUTFITS = ["#e2788c", "#4f8fc0"];
export function addShirt(group, color, scale = 1) {
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  const trim = new THREE.MeshStandardMaterial({ color: "#fff2d8", roughness: 0.85 });
  const put = (geometry, material, x, y, z, turn = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x * scale, y * scale, z * scale);
    mesh.scale.setScalar(scale);
    mesh.rotation.z = turn;
    mesh.castShadow = true;
    group.add(mesh);
  };
  put(box(0.066, 0.076, 0.013), cloth, 0, -0.004, 0);
  for (const side of [-1, 1]) put(box(0.026, 0.044, 0.012), cloth, side * 0.04, 0.012, 0, side * 0.5);
  put(box(0.024, 0.007, 0.0145), trim, 0, 0.032, 0);
  put(box(0.067, 0.008, 0.0145), trim, 0, -0.03, 0);
  put(cylinder(0.002, 0.002, 0.014, 6), trim, 0, 0.041, 0);
}

// A battery that stands upright, its middle at the origin.
export function addCell(group, scale = 1) {
  const put = (geometry, color, y) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
    mesh.position.y = y * scale;
    mesh.scale.setScalar(scale);
    group.add(mesh);
  };
  put(cylinder(0.013, 0.013, 0.034, 12), "#45a06b", -0.007);
  put(cylinder(0.0132, 0.0132, 0.014, 12), "#e9c46a", 0.014);
  put(cylinder(0.005, 0.005, 0.006, 8), "#c9d0d4", 0.024);
}

const CLOTHES = ["#75b7cb", "#f9e2bd", "#ef9d80"];

// A low basket on the floor with a heap of laundry, held by the rim while walking.
function basket(add, heap = true) {
  const put = add("basket", { rims: [[-0.058, 0.068, -0.033], [0.058, 0.068, -0.033]] });
  put(cylinder(0.066, 0.052, 0.066, 16), "#c58957", 0, 0.033, 0);
  put(new THREE.TorusGeometry(0.066, 0.006, 6, 18), "#e0ad78", 0, 0.067, 0, Math.PI / 2);
  return heap ? CLOTHES.map((color, i) => put(ball(0.03), color, (i - 1) * 0.028, 0.068, i % 2 ? 0.016 : -0.012)) : [];
}

// The dishwasher's plates wait in a crate on a little stand at one's side. Its walls are taller than
// the plates in it, so one more or fewer is never seen to come or go (dish-motion.js).
export function addCrate(put) {
  const [x, y, z] = CRATE;
  put(cylinder(0.052, 0.052, 0.012, 16), "#cd9158", x, y - 0.056, z);
  for (const dx of [-0.03, 0.03]) for (const dz of [-0.03, 0.03]) put(cylinder(0.006, 0.008, y - 0.062, 8), "#906044", x + dx, (y - 0.062) / 2, z + dz);
  put(box(0.12, 0.008, 0.12), "#7ba7b8", x, y - 0.046, z);
  for (const side of [-1, 1]) {
    put(box(0.008, 0.05, 0.12), "#7ba7b8", x + side * 0.056, y - 0.025, z);
    put(box(0.12, 0.05, 0.008), "#7ba7b8", x, y - 0.025, z + side * 0.056);
  }
  for (let i = 0; i < 3; i++) put(cylinder(0.048, 0.036, 0.008, 18), "#f4efe6", x, y - 0.038 + i * 0.009, z);
}

export function addChoreParts(rig, prop, activity, id) {
  const chore = CHORES[activity];
  if (!chore || !rig.spine) return false;
  prop.userData.chore = chore;
  const add = pieces(prop);
  if (chore === "sweep") {
    // The head stays flat on the floor. The handle runs up from its neck to both hands.
    if (id.charCodeAt(id.length - 1) % 2) {
      prop.userData.vacuum = true;
      const head = add("head", { neck: [0, 0.03, -0.014] });
      head(box(0.145, 0.034, 0.07), "#344655", 0, 0.017, 0);
      head(box(0.14, 0.014, 0.013), "#67e1cc", 0, 0.02, 0.035);
      const handle = add("handle", { low: 0.17, high: 0.225 });
      handle(cylinder(0.01, 0.01, 0.17, 10), "#a3b6c4", 0, 0.085, 0);
      handle(cylinder(0.026, 0.024, 0.06, 12), "#d85b47", 0, 0.115, 0);
      handle(cylinder(0.011, 0.011, 0.09, 10), "#384655", 0, 0.2, 0);
    } else {
      const head = add("head", { neck: [0, 0.045, 0] });
      head(box(0.14, 0.025, 0.035), "#408e87", 0, 0.043, 0);
      for (let i = -3; i <= 3; i++) head(box(0.017, 0.034, 0.029), "#f1c175", i * 0.019, 0.017, 0);
      const handle = add("handle", { low: 0.17, high: 0.225 });
      handle(cylinder(0.009, 0.009, 0.25, 8), "#99572b", 0, 0.125, 0);
    }
    // Where each hand is along the handle right now (it slides to stay in reach).
    prop.userData.parts.handle.userData.held = [0.225, 0.17];
  } else if (chore === "dishes") {
    prop.userData.unloading = activity === "unload_dishes";
    // A pile of plates on the left hand and the one that the right hand moves.
    const dish = (put, y) => put(cylinder(0.048, 0.036, 0.008, 18), "#f4efe6", 0, y, 0);
    const pile = add("pile", { grip: [-0.036, -0.004, -0.012] });
    prop.userData.pile = [0, 1, 2, 3].map((i) => dish(pile, i * 0.009));
    dish(add("plate", { grip: [0.046, 0, 0] }), 0);
    addCrate(add("crate"));
  } else if (chore === "load" || chore === "unload") {
    prop.userData.heap = basket(add);
    for (const [i, name] of ["first", "second"].entries()) {
      const cloth = add(name, { grip: [0, 0.03, 0] });
      cloth(ball(0.036), CLOTHES[i], 0, 0, 0).scale.set(1, 0.72, 0.72);
      cloth(box(0.03, 0.04, 0.02), CLOTHES[i], 0.02, -0.024, 0.006, 0.3);
    }
  } else if (chore === "hang") {
    basket(add);
    // Three cloths in the rack's own order, each hinged across the middle for the shake.
    CLOTHES.forEach((color, i) => {
      const put = add("cloth" + i, { corners: [[-0.044, 0, 0], [0.044, 0, 0]] });
      put(box(0.094, 0.07, 0.01), color, 0, -0.033, 0);
      const hem = new THREE.Group();
      hem.position.y = -0.066;
      prop.userData.parts["cloth" + i].add(hem);
      prop.userData.parts["cloth" + i].userData.hem = hem;
      put(box(0.094, 0.072, 0.01), color, 0, -0.035, 0, 0, hem);
    });
  } else if (chore === "fold") {
    basket(add, false);
    const cloth = add("cloth", { corners: [[-0.05, 0, -0.03], [0.05, 0, -0.03]] });
    cloth(box(0.066, 0.008, 0.1), "#75b7cb");
    const flaps = prop.userData.parts.cloth.userData.flaps = [];
    for (const side of [-1, 1]) {
      const flap = new THREE.Group();
      flap.position.set(side * 0.032, 0.004, 0);
      flap.userData.edge = [side * 0.034, 0, 0.01];
      prop.userData.parts.cloth.add(flap);
      cloth(box(0.036, 0.007, 0.1), side < 0 ? "#8fcbdc" : "#8fcbdc", side * 0.018, 0, 0, 0, flap);
      flaps.push(flap);
    }
    const stack = add("stack");
    for (let i = 0; i < 4; i++) stack(box(0.068, 0.016, 0.052), CLOTHES[i % 3], 0, i * 0.017, 0).visible = false;
  } else if (chore === "water") {
    const can = add("can", { grip: [0, 0.084, 0], tip: [0, 0.041, 0.137] });
    can(cylinder(0.043, 0.052, 0.09, 16), "#45b8ab");
    can(cylinder(0.012, 0.017, 0.12, 8), "#45b8ab", 0, 0.015, 0.083, 1.12);
    can(new THREE.TorusGeometry(0.036, 0.008, 6, 16), "#ffd76e", 0, 0.05, 0);
    // A unit parabola: it leaves the spout level and falls one unit over one unit.
    const arc = new THREE.QuadraticBezierCurve3(new THREE.Vector3(), new THREE.Vector3(0, 0, 0.5), new THREE.Vector3(0, -1, 1));
    const stream = prop.userData.stream = new THREE.Mesh(new THREE.TubeGeometry(arc, 12, 0.055, 6),
      new THREE.MeshStandardMaterial({ color: "#81d9fc", roughness: 0.18, transparent: true, opacity: 0.86 }));
    stream.visible = false;
    prop.add(stream);
  } else if (chore === "feed") {
    const bag = add("bag", { sides: [[-0.043, -0.01, 0], [0.043, -0.01, 0]], mouth: [0, 0.066, 0] });
    bag(box(0.085, 0.12, 0.05), "#b98550");
    bag(box(0.05, 0.04, 0.004), "#f3e9d6", 0, 0.005, 0.027);
    bag(box(0.07, 0.004, 0.036), "#6b431f", 0, 0.0605, 0);
    const flap = prop.userData.parts.bag.userData.flap = new THREE.Group();
    flap.position.set(0, 0.06, -0.026);
    flap.userData.edge = [0, 0.018, 0.045];
    prop.userData.parts.bag.add(flap);
    bag(box(0.087, 0.02, 0.052), "#8f6338", 0, 0.01, 0.026, 0, flap);
    bits(prop, "#a2663a", 0.0055);
  } else if (chore === "fish") {
    const can = add("can", { grip: [0, 0, -0.018], mouth: [0, 0.028, 0] });
    can(cylinder(0.022, 0.022, 0.05, 14), "#ffb463");
    can(cylinder(0.0225, 0.0225, 0.016, 14), "#fff2d8");
    can(cylinder(0.018, 0.018, 0.003, 14), "#7c4a2a", 0, 0.025, 0);
    bits(prop, "#b5562f", 0.0042);
  } else if (chore === "paint") {
    const palette = add("palette", { grip: [-0.035, -0.006, -0.03], paint: [0.02, 0.012, 0.012] });
    palette(cylinder(0.052, 0.052, 0.008, 16), "#e3c695");
    [["#75b5ce", 0.02, 0.012], ["#84b77e", -0.012, 0.028], ["#ffa249", 0.004, -0.02]].forEach(([color, x, z]) =>
      palette(cylinder(0.011, 0.011, 0.005, 10), color, x, 0.006, z));
    const brush = add("brush", { grip: [0, 0.03, 0], tip: [0, 0.142, 0] });
    brush(cylinder(0.0055, 0.0055, 0.125, 8), "#75462b", 0, 0.0625, 0);
    brush(new THREE.ConeGeometry(0.009, 0.026, 8), "#75b5ce", 0, 0.13, 0);
  } else if (chore === "guitar") {
    add("guitar", { neck: [0.12, 0, 0.018], strings: [-0.045, 0, 0.044] });
    addGuitar(prop.userData.parts.guitar);
  } else if (chore === "shoes") {
    for (const name of ["left", "right"]) {
      const shoe = add(name, { grip: [0, 0.08, 0.042] });
      shoe(ball(0.031), "#b5764c", 0, 0.012, -0.012).scale.set(0.95, 0.8, 1);
      shoe(ball(0.032), "#b5764c", 0, 0.004, 0.018).scale.set(0.95, 0.66, 1.15);
      shoe(cylinder(0.031, 0.031, 0.008, 18), "#f4ead6", 0, -0.006, 0.006).scale.z = 1.65;
      // The short arms pull it on by a long lace.
      prop.userData.parts[name].userData.lace = shoe(box(0.01, 0.066, 0.004), "#fff2d8", 0, 0.05, 0.03, 0.4);
    }
  } else if (chore === "bag") {
    const bag = add("bag", { neck: [0, 0, 0] });
    bag(ball(0.055), "#56636a", 0, -0.095, 0);
    bag(cylinder(0.009, 0.034, 0.066, 10), "#56636a", 0, -0.028, 0);
    bag(new THREE.TorusGeometry(0.011, 0.004, 6, 12), "#ffcf57", 0, -0.006, 0, Math.PI / 2);
  } else if (chore === "mail") {
    const letter = add("letter", { grips: [[-0.031, -0.012, 0], [0.031, -0.012, 0]] });
    letter(box(0.07, 0.046, 0.003), "#fff6e2");
    // The address on the side of the reader.
    letter(box(0.011, 0.013, 0.001), "#4f86b5", -0.026, 0.013, -0.002);
    for (const y of [0.002, -0.008]) letter(box(0.034, 0.003, 0.001), "#8b7355", 0.004, y, -0.002);
  } else if (chore === "battery") {
    add("cell", { grip: [0.016, -0.004, -0.006] });
    addCell(prop.userData.parts.cell, 0.9);
  } else if (chore === "collect" || chore === "store") {
    // The two folded pieces of the basket, in the arms with a corner hanging out.
    const bundle = add("bundle", { grips: [[-0.066, -0.004, -0.028], [0.066, -0.004, -0.028]] });
    bundle(box(0.13, 0.024, 0.088), "#75b7cb", 0, -0.009, 0);
    bundle(box(0.124, 0.024, 0.084), "#ef9d80", 0, 0.013, 0);
    bundle(box(0.034, 0.04, 0.012), "#ef9d80", 0.028, -0.008, 0.045, 0.12);
  } else if (chore === "outfit") {
    for (const [hand, name] of ["left", "right"].entries()) {
      add(name, { grip: [hand ? 0.03 : -0.03, 0.034, 0] });
      addShirt(prop.userData.parts[name], OUTFITS[hand]);
    }
  } else if (chore === "scrub") {
    const sponge = add("sponge", { grip: [0, 0, -0.012] });
    sponge(box(0.05, 0.036, 0.013), "#f6d865");
    sponge(box(0.05, 0.036, 0.006), "#5ba37b", 0, 0, 0.0085);
  } else if (chore === "wipe") {
    const towel = add("towel", { grip: [0.006, -0.026, 0.004] });
    towel(box(0.05, 0.074, 0.012), "#fff6e2");
    towel(box(0.052, 0.01, 0.013), "#7fb9a3", 0, 0.026, 0);
  }
  return true;
}

// How far a chore has come. A coat put on or a home built anew replaces the model and its prop, but
// the plates already in the rack stay there; the same chore at another piece starts over.
const PROGRESS = ["began", "start", "first", "doneAt", "stand"];
export function choreProgress(info) {
  const data = info?.group.userData.rig?.prop?.userData;
  if (!data?.chore) return null;
  return { activity: info.activity, furnitureId: info.furnitureId, values: PROGRESS.map((key) => data[key]) };
}
export function resumeChore(info, progress) {
  const data = info.group.userData.rig?.prop?.userData;
  if (!data?.chore || !progress) return;
  const same = progress.activity === info.activity && progress.furnitureId === info.furnitureId;
  PROGRESS.forEach((key, i) => { data[key] = same ? progress.values[i] : undefined; });
}
