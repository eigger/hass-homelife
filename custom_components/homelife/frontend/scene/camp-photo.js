// Camping indoors and photos (O-12): a tent with a lantern, where two make hand shadows and drink cocoa,
// and a sideboard with a photo of a memory somebody already has. The models, what the residents hold and
// what moves. The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";
import { adder } from "./holiday.js";
import { merged } from "./yutnori.js";
import { stepSeconds } from "./step-clock.js";

export const PLAY_TENT = "play_tent";
export const PHOTO_FRAME = "photo_frame";

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 20) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const disc = (r) => new THREE.CircleGeometry(r, 24);
const FLOOR = 0.018, PILLOW = 0.02, UNIT = 1.55; // UNIT: a resident's scale
const CREAM = "#fff3df", OAK = "#b9834c", OAK_DARK = "#7b4f2c", ORANGE = "#e8954a", TEAL = "#4f9a94", NAVY = "#3d5684", GOLD = "#dcb152";
const smooth = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };

// ------------------------------------------------------------------ the tent
const TENT = { half: 0.5, high: 0.74, back: -0.46, front: 0 };
const BAGS = [TEAL, NAVY];

function flat(points, index) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// What a pair of hands throws on the wall, about its middle, in the plane facing the opening.
function shadows(material, to) {
  const animal = () => { const group = new THREE.Group(); to.add(group); return group; };
  const oval = (group, x, y, w, h, turn = 0) => {
    const mesh = new THREE.Mesh(disc(1), material);
    mesh.position.set(x, y, 0);
    mesh.scale.set(w, h, 1);
    mesh.rotation.z = turn;
    group.add(mesh);
    return mesh;
  };
  const rabbit = animal(), bird = animal(), dog = animal();
  oval(rabbit, 0, -0.03, 0.055, 0.045);
  rabbit.userData.moves = [-1, 1].map((side) => {
    const ear = new THREE.Group();
    ear.position.set(side * 0.02, 0, 0);
    oval(ear, 0, 0.055, 0.015, 0.055);
    rabbit.add(ear);
    return { part: ear, rest: -side * 0.2, swing: -side * 0.16, pace: 3.1 };
  });
  oval(bird, 0, 0, 0.018, 0.04);
  oval(bird, 0, 0.045, 0.016, 0.016);
  bird.userData.moves = [-1, 1].map((side) => {
    const wing = new THREE.Group();
    oval(wing, side * 0.06, 0, 0.06, 0.02);
    bird.add(wing);
    return { part: wing, rest: side * 0.25, swing: side * 0.35, pace: 4.4 };
  });
  oval(dog, -0.02, 0, 0.045, 0.045);
  oval(dog, 0.045, 0.004, 0.045, 0.017, 0.08);
  oval(dog, -0.045, 0.05, 0.013, 0.032, 0.35);
  const jaw = new THREE.Group();
  oval(jaw, 0.05, -0.02, 0.04, 0.012);
  dog.add(jaw);
  dog.userData.moves = [{ part: jaw, rest: -0.2, swing: 0.18, pace: 5.2 }];
  return [rabbit, bird, dog];
}

function rolledBag(add, to, color, long, r) {
  const group = new THREE.Group();
  add(rod(r, r, long, 18).rotateZ(Math.PI / 2), color, 0, 0, 0, group);
  for (const side of [-1, 1]) {
    add(rod(r * 1.05, r * 1.05, long * 0.07, 18).rotateZ(Math.PI / 2), GOLD, side * long * 0.27, 0, 0, group);
    add(rod(r * 0.6, r * 0.6, long * 1.02, 14).rotateZ(Math.PI / 2), CREAM, 0, 0, 0, group);
  }
  to.add(group);
  return group;
}

export function buildPlayTent(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.tent = {};
  const { half, high, back, front } = TENT, deep = front - back;
  ctx._addRoundedBox(group, w, 0.014, d, 0, 0.007, 0, ctx._stdMat("#8fae86", 0.95), 0.005);
  ctx._addRoundedBox(group, w - 0.07, 0.005, d - 0.07, 0, 0.0155, 0, ctx._stdMat("#dfe6c4", 0.95), 0.002);
  for (const side of [-1, 1]) ctx._addRoundedBox(group, 0.3, PILLOW, 0.28, side * 0.27, FLOOR + PILLOW / 2, 0.27, ctx._stdMat(side < 0 ? "#d9776a" : "#e9b84f", 0.9), 0.009);
  // The cloth in five bands from back to front on either side of the ridge.
  for (const [tone, color] of [ORANGE, CREAM].entries()) {
    const points = [], index = [];
    for (let i = tone; i < 5; i += 2) for (const side of [-1, 1]) {
      const a = points.length, from = back + deep * i / 5, to = back + deep * (i + 1) / 5;
      points.push([side * half, FLOOR, from], [side * half, FLOOR, to], [0, high, to], [0, high, from]);
      index.push(a, a + 1, a + 2, a, a + 2, a + 3);
    }
    add(flat(points, index), color).material.side = THREE.DoubleSide;
  }
  // The back wall is lit by the lantern, so its cloth is its own.
  data.wall = add(flat([[-half, FLOOR, back], [half, FLOOR, back], [0, high, back]], [0, 1, 2]), CREAM);
  data.wall.material = data.wall.material.clone();
  data.wall.material.side = THREE.DoubleSide;
  data.wall.material.emissive?.set("#ffbe62");
  // The doors, tied to the poles, and the poles crossing over the ridge.
  for (const side of [-1, 1]) {
    add(flat([[side * half, FLOOR, front], [side * (half - 0.13), FLOOR, front + 0.012], [side * 0.03, high - 0.05, front], [side * 0.02, high, front]], [0, 1, 2, 0, 2, 3]), TEAL).material.side = THREE.DoubleSide;
    add(ball(0.013), GOLD, side * (half * 0.56), high * 0.42, front + 0.014);
    for (const z of [front, back]) {
      const long = Math.hypot(half, high) + 0.08, pole = add(rod(0.009, 0.009, long, 10), OAK_DARK, side * (half - 0.04) / 2, (high + 0.05) / 2, z);
      pole.rotation.z = side * Math.atan2(half, high);
    }
  }
  // Pennants along the ridge at the front.
  [ORANGE, TEAL, GOLD, NAVY].forEach((color, i) => {
    const side = i < 2 ? -1 : 1, u = 0.3 + (i % 2) * 0.28, x = side * half * u, y = high * (1 - u) + 0.012;
    add(flat([[x - 0.022, y + 0.018 * side, front + 0.018], [x + 0.022, y - 0.018 * side, front + 0.018], [x, y - 0.055, front + 0.018]], [0, 2, 1]), color).material.side = THREE.DoubleSide;
  });

  // Rolled up at the back, or spread out toward the opening.
  data.rolls = [1, -1].map((side, i) => {
    const roll = rolledBag(add, group, BAGS[i], 0.2, 0.042);
    roll.position.set(side * 0.22, FLOOR + 0.042, back + 0.09);
    return roll;
  });
  data.bags = [1, -1].map((side, i) => {
    const bag = new THREE.Group();
    bag.position.set(side * 0.22, FLOOR, back + 0.04);
    add(box(0.21, 0.02, 0.4), BAGS[i], 0, 0.01, 0.2, bag);
    add(box(0.17, 0.004, 0.3), CREAM, 0, 0.0205, 0.235, bag);
    add(box(0.15, 0.022, 0.075), "#f2d9b4", 0, 0.03, 0.05, bag);
    bag.visible = false;
    group.add(bag);
    return bag;
  });

  // The lantern and its light on the mat.
  const lamp = new THREE.Group();
  lamp.position.set(0, FLOOR, -0.06);
  group.add(lamp);
  add(rod(0.036, 0.042, 0.022), NAVY, 0, 0.011, 0, lamp);
  data.glass = add(rod(0.027, 0.03, 0.05), "#fff0c8", 0, 0.047, 0, lamp);
  data.glass.material = data.glass.material.clone();
  data.glass.material.emissive?.set("#ffb84a");
  add(rod(0.012, 0.034, 0.02), NAVY, 0, 0.082, 0, lamp);
  add(new THREE.TorusGeometry(0.026, 0.0032, 8, 20, Math.PI), GOLD, 0, 0.088, 0, lamp);
  data.light = new THREE.Mesh(disc(0.3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#ffbe5a", transparent: true, opacity: 0, depthWrite: false }));
  data.light.position.set(0, FLOOR + 0.0025, -0.06);
  group.add(data.light);
  const screen = data.screen = new THREE.Group();
  screen.position.set(0, 0.3, back + 0.006);
  screen.scale.setScalar(1.35);
  group.add(screen);
  data.dark = new THREE.MeshBasicMaterial({ color: "#5b3a24", transparent: true, opacity: 0.72, depthWrite: false });
  data.animals = shadows(data.dark, screen);
  animatePlayTent(data, [], 0, false);
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.27, y: FLOOR + PILLOW + 0.045, z: 0.27, yaw: Math.PI + side * 0.5 }));
  return { liveTarget: null, height: high + 0.05, residentAnchor: residentSeats[0], residentSeats };
}

const CAMP_ORDER = ["lamp", "shadow", "cocoa", "pack"];
const CAMP_PHASE = {
  camp_lamp: "lamp", camp_unroll: "lamp", camp_shadow: "shadow", camp_guess: "shadow",
  camp_cocoa: "cocoa", camp_dim: "pack", camp_roll: "pack",
};
const SHADOW_SECONDS = 9;

// `users` have arrived at the tent. Whoever is held at the step before does not hold the rest back.
export function animatePlayTent(data, users, time, motion) {
  let phase = null;
  for (const { sharedStep } of users) {
    const own = CAMP_PHASE[sharedStep];
    if (own && (!phase || CAMP_ORDER.indexOf(own) > CAMP_ORDER.indexOf(phase))) phase = own;
  }
  const seconds = stepSeconds(data, phase, time, motion);
  // A still picture shows the lantern lit and the bags spread, or both put away at the end.
  const spent = seconds ?? 30;
  const level = data.level = !phase ? 0 : phase === "lamp" ? smooth((spent - 2) / 3) : phase === "pack" ? 1 - smooth((spent - 6) / 5) : 1;
  data.wall.material.emissiveIntensity = 0.55 * level;
  data.glass.material.emissiveIntensity = level * (1.1 + (motion ? 0.06 * Math.sin(time * 5.3) : 0));
  data.light.visible = level > 0.02;
  data.light.material.opacity = 0.34 * level;
  const out = phase !== null && phase !== "pack";
  const spread = phase === "lamp" ? 0.2 + 0.8 * smooth(spent / 6) : 1;
  for (const bag of data.bags) { bag.visible = out; bag.scale.z = spread; }
  // In the last step one is in the hands of whoever rolls them up.
  const held = users.some(({ sharedStep }) => sharedStep === "camp_roll");
  data.rolls.forEach((roll, i) => { roll.visible = !out && !(held && i === 1); });
  data.screen.visible = phase === "shadow" && users.some(({ sharedStep }) => sharedStep === "camp_shadow");
  if (!data.screen.visible) return;
  const turn = spent / SHADOW_SECONDS, now = seconds === null ? 0 : Math.floor(turn) % data.animals.length;
  // One fades out before the next comes.
  data.dark.opacity = seconds === null ? 0.72 : 0.72 * smooth((turn % 1) * 8) * smooth((1 - turn % 1) * 8);
  data.animals.forEach((animal, i) => {
    animal.visible = i === now;
    for (const { part, rest, swing, pace } of animal.userData.moves) part.rotation.z = rest + (motion ? swing * Math.sin(time * pace) : 0);
    animal.position.set(motion ? 0.03 * Math.sin(time * 0.9) : 0, motion ? 0.008 * Math.sin(time * 1.7) : 0, 0);
  });
}

// ------------------------------------------------------------------ the photo
const PHOTO = { w: 0.17, h: 0.13, y: 0.3, z: -0.235 };

// The kinds of memory (comforts.py, PICTURED) by what is in the picture.
const SUBJECTS = {
  first_snow: "snow", rain_window: "rain", tropical_night: "night", first_music: "music",
  first_request: "heart", first_interaction: "heart", gift: "gift",
  ambition_exhibition: "star", ambition_author: "star", ambition_garden: "star", ambition_chef: "star",
};
export const subjectOf = (recall) => SUBJECTS[recall] ?? "hills";

function starShape(r) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) shape[i ? "lineTo" : "moveTo"](Math.sin(i * Math.PI / 5) * (i % 2 ? r * 0.46 : r), Math.cos(i * Math.PI / 5) * (i % 2 ? r * 0.46 : r));
  return new THREE.ShapeGeometry(shape);
}

// A picture one wide and h high, about its middle, in thin layers toward +z.
function picture(add, to, subject) {
  const group = new THREE.Group(), high = 0.76;
  let layer = 0;
  const put = (geometry, color, x = 0, y = 0) => add(geometry, color, x, y, 0.006 * layer++, group);
  const plane = (w, h) => new THREE.PlaneGeometry(w, h);
  const dots = (places, r) => merged(places.map(([x, y]) => disc(r).translate(x, y, 0)));
  if (subject === "snow") {
    put(plane(1, high), "#8fb2d6");
    put(plane(1, 0.22), "#ffffff", 0, -0.27);
    put(dots([[0.12, -0.12]], 0.14), "#ffffff");
    put(dots([[0.12, 0.07]], 0.095), "#ffffff");
    put(plane(0.2, 0.04), "#c8505a", 0.12, -0.01);
    put(dots([[-0.36, 0.26], [-0.2, 0.08], [-0.08, 0.28], [0.34, 0.24], [0.4, 0.02], [-0.4, -0.04]], 0.022), "#ffffff");
  } else if (subject === "rain") {
    put(plane(1, high), "#5f7d9c");
    put(merged([-0.36, -0.2, -0.05, 0.13, 0.28, 0.4].map((x, i) => plane(0.014, 0.14).rotateZ(-0.2).translate(x, 0.2 - (i * 5 % 4) * 0.13, 0))), "#cfe4f5");
    put(merged([plane(0.04, high), plane(1, 0.04)]), CREAM);
  } else if (subject === "night") {
    put(plane(1, high), "#2d3a66");
    put(dots([[0.22, 0.17]], 0.1), "#ffe39a");
    put(dots([[-0.34, 0.24], [-0.14, 0.12], [-0.02, 0.28], [0.4, 0]], 0.014), "#ffffff");
    put(plane(1, 0.2), "#d98348", 0, -0.28);
  } else if (subject === "music") {
    put(plane(1, high), "#f3cf72");
    put(dots([[-0.14, -0.16], [0.18, -0.1]], 0.085), NAVY);
    put(merged([plane(0.03, 0.36).translate(-0.07, 0.02, 0), plane(0.03, 0.36).translate(0.25, 0.08, 0), plane(0.35, 0.07).rotateZ(0.18).translate(0.09, 0.21, 0)]), NAVY);
  } else if (subject === "heart") {
    put(plane(1, high), "#f7d3cf");
    put(merged([disc(0.13).translate(-0.095, 0.07, 0), disc(0.13).translate(0.095, 0.07, 0), plane(0.262, 0.262).rotateZ(Math.PI / 4).translate(0, -0.03, 0)]), "#d8505f");
  } else if (subject === "gift") {
    put(plane(1, high), "#cfe3d2");
    put(plane(0.4, 0.32), "#d8505f", 0, -0.12);
    put(merged([plane(0.06, 0.32).translate(0, -0.12, 0), disc(0.06).translate(-0.06, 0.08, 0), disc(0.06).translate(0.06, 0.08, 0)]), GOLD);
  } else if (subject === "star") {
    put(plane(1, high), "#7a6bb0");
    put(starShape(0.27), "#ffd35c");
  } else {
    put(plane(1, high), "#bfe0ea");
    put(dots([[0.26, 0.17]], 0.08), "#ffd35c");
    put(dots([[-0.24, -0.4], [0.24, -0.46]], 0.34), "#7fae7a");
    put(plane(1, 0.1), "#5f9160", 0, -0.33);
  }
  to.add(group);
  return group;
}

// About its middle, the picture toward +z.
function frame(add, to, w, h, color) {
  const group = new THREE.Group(), rim = w * 0.09;
  add(box(w, h, w * 0.06), color, 0, 0, 0, group);
  add(box(w - rim, h - rim, 0.002), CREAM, 0, 0, w * 0.031, group);
  const photo = new THREE.Group();
  photo.position.z = w * 0.031 + 0.002;
  photo.scale.setScalar(w - rim * 2.2);
  photo.scale.z = w * 0.1;
  group.add(photo);
  to.add(group);
  return { group, photo };
}

export function buildPhotoFrame(ctx, group, w, d) {
  const add = adder(ctx, group), top = PHOTO.y, back = -d / 2, deep = 0.21, wide = w - 0.04;
  ctx._addRoundedBox(group, wide, 0.024, deep, 0, top - 0.012, back + deep / 2, ctx._stdMat(OAK, 0.6), 0.006);
  ctx._addRoundedBox(group, wide - 0.05, 0.13, deep - 0.03, 0, top - 0.089, back + deep / 2, ctx._stdMat("#c99359", 0.65), 0.006);
  for (const side of [-1, 1]) {
    add(box(wide / 2 - 0.05, 0.1, 0.005), OAK, side * (wide - 0.05) / 4, top - 0.089, back + deep - 0.013);
    add(ball(0.009), GOLD, side * (wide - 0.05) / 4, top - 0.089, back + deep - 0.007);
    for (const z of [0.035, deep - 0.035]) add(rod(0.012, 0.008, top - 0.15, 10), OAK_DARK, side * (wide / 2 - 0.06), (top - 0.15) / 2, back + z);
  }
  // A doily under the photo that is taken up, two small ones beside it and a vase.
  add(rod(0.095, 0.095, 0.002, 28), CREAM, 0, top + 0.001, PHOTO.z).scale.z = 0.62;
  const main = frame(add, group, PHOTO.w, PHOTO.h, OAK_DARK);
  main.group.position.set(0, top + PHOTO.h / 2, PHOTO.z);
  main.group.rotation.x = -0.14;
  for (const [x, subject, color, turn] of [[-0.21, "heart", GOLD, 0.35], [0.2, "hills", "#8fb7a4", -0.3]]) {
    const small = frame(add, group, 0.1, 0.08, color);
    small.group.position.set(x, top + 0.04, back + 0.1);
    small.group.rotation.set(-0.12, turn, 0, "YXZ");
    picture(add, small.photo, subject);
  }
  add(rod(0.014, 0.02, 0.055, 16), TEAL, wide / 2 - 0.045, top + 0.0275, back + 0.055);
  for (const [x, y] of [[-0.012, 0.075], [0.014, 0.085], [0.002, 0.1]]) add(ball(0.013), "#e889a0", wide / 2 - 0.045 + x, top + y, back + 0.055);
  const data = group.userData.frame = { main: main.group, pictures: {}, make: (subject) => picture(add, main.photo, subject) };
  animatePhotoFrame(data, []);
  const residentSeats = [1, -1].map((side) => ({ x: side * 0.24, y: 0, z: 0.03, yaw: Math.PI + side * 0.68 }));
  return { liveTarget: null, height: top + 0.14, residentAnchor: residentSeats[0], residentSeats };
}

// It is of the memory of whoever tells it, in the first place; the friend may be thinking of another.
// Meanwhile it is in their hands.
export function animatePhotoFrame(data, users) {
  const subject = subjectOf(users.find(({ seatIndex }) => seatIndex === 0)?.recall);
  data.pictures[subject] ??= data.make(subject);
  for (const [name, one] of Object.entries(data.pictures)) one.visible = name === subject;
  data.main.visible = !users.some(({ sharedStep }) => sharedStep === "frame_hold");
}

// ------------------------------------------------------------------ in the hands
// What the resident holds. Returns false for a step done with empty hands.
export function addCampPhotoProp(part, prop, activity, recall) {
  const step = activity?.startsWith("shared_") ? activity.slice("shared_".length) : null;
  const add = (geometry, color, x = 0, y = 0, z = 0, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    target.add(mesh);
    return mesh;
  };
  if (step === "camp_cocoa") {
    add(rod(0.023, 0.0205, 0.038), ORANGE);
    add(rod(0.0233, 0.0227, 0.006), CREAM, 0, 0.006, 0);
    add(rod(0.0205, 0.0205, 0.002), "#6a4430", 0, 0.0185, 0);
    for (const [x, z] of [[-0.007, 0.004], [0.007, -0.002]]) add(box(0.008, 0.005, 0.008), "#ffffff", x, 0.0205, z);
  } else if (step === "camp_roll") {
    rolledBag(add, prop, BAGS[1], 0.2 / UNIT, 0.042 / UNIT);
  } else if (step === "frame_hold") {
    // Its picture is for the one who holds it.
    const { group, photo } = frame(add, prop, PHOTO.w / UNIT, PHOTO.h / UNIT, OAK_DARK);
    group.rotation.set(-0.5, Math.PI, 0, "YXZ");
    picture(add, photo, subjectOf(recall));
  } else if (step === "frame_return") {
    add(box(0.034, 0.006, 0.026), "#8fc3d6");
    add(box(0.035, 0.0062, 0.006), CREAM, 0, 0, 0.004);
  } else return false;
  return true;
}
