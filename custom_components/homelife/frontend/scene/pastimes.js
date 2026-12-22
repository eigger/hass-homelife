// The comic shelf, telescope, sewing machine, camera, photo booth and home theater (O-10): models,
// what residents hold while using them, and the parts that move with each household or shared step.
// The poses are in pose-table.js.
import * as THREE from "../vendor/three.module.min.js";

export const PASTIME_KINDS = ["comic_shelf", "telescope", "sewing_machine", "camera", "photo_booth", "home_theater"];

const SPINES = ["#e4574c", "#f2b63d", "#4f9bd0", "#6cb27a", "#8d6bb5", "#f08a5d", "#3f7f8c"];
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 14) => new THREE.CylinderGeometry(top, bottom, height, sides);

function adder(ctx, parent) {
  return (geometry, color, x = 0, y = 0, z = 0, to = parent) => {
    const mesh = new THREE.Mesh(geometry, ctx._stdMat(color, 0.8));
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
}

function shelf(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  const wood = "#c08a58", dark = "#9b6a41";
  for (const side of [-1, 1]) add(box(0.024, 0.56, d), wood, side * (w / 2 - 0.012), 0.28, 0);
  add(box(w - 0.04, 0.54, 0.016), dark, 0, 0.28, -d / 2 + 0.008);
  for (const y of [0.03, 0.29, 0.548]) add(box(w - 0.04, 0.024, d - 0.01), wood, 0, y, 0);
  const slot = (w - 0.09) / 9;
  for (let row = 0; row < 2; row++) for (let i = 0; i < 9; i++) {
    const height = 0.165 + ((i * 5 + row * 3) % 4) * 0.012;
    const book = add(box(slot * 0.86, height, d * 0.62), SPINES[(i * 3 + row * 2) % SPINES.length],
      (i - 4) * slot, 0.042 + row * 0.26 + height / 2, d * 0.06);
    // The one being read leaves its place on the shelf.
    if (row === 1 && i === 5) data.book = book;
  }
  // The reader faces the room, with the shelf behind.
  return { height: 0.56, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.22, yaw: 0 } };
}

function telescope(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  const wood = "#8f5f3c", brass = "#d8a94c", navy = "#35507e";
  const hub = 0.545;
  for (let i = 0; i < 3; i++) {
    const angle = Math.PI / 2 + i * Math.PI * 2 / 3 + Math.PI;
    const foot = new THREE.Vector3(Math.cos(angle) * w * 0.42, 0, Math.sin(angle) * d * 0.42);
    const top = new THREE.Vector3(0, hub, 0);
    const leg = add(rod(0.01, 0.013, foot.distanceTo(top), 10), wood);
    leg.position.copy(foot).add(top).multiplyScalar(0.5);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.sub(foot).normalize());
  }
  add(rod(0.03, 0.036, 0.05), brass, 0, hub, 0);
  const tube = data.tube = new THREE.Group();
  tube.position.y = hub + 0.075;
  tube.rotation.x = data.pitch = 0.6;
  group.add(tube);
  const along = (geometry, color, z, y = 0) => {
    const mesh = add(geometry, color, 0, y, z, tube);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  };
  along(rod(0.044, 0.036, 0.32, 20), navy, -0.06);
  along(rod(0.049, 0.049, 0.03, 20), brass, -0.21);
  along(rod(0.04, 0.04, 0.004, 20), "#a9d8ee", -0.227);
  along(rod(0.018, 0.022, 0.06), brass, 0.125);
  along(rod(0.022, 0.018, 0.018), "#2c3440", 0.16);
  // Two handles reach down to the hands of somebody whose eye is at the eyepiece; the right one
  // ends in the focus knob.
  for (const side of [-1, 1]) {
    const end = new THREE.Vector3(side * 0.075, 0.4, 0.2), start = new THREE.Vector3(side * 0.02, hub, 0.02);
    const bar = add(rod(0.006, 0.006, start.distanceTo(end), 8), "#2c3440");
    bar.position.copy(start).add(end).multiplyScalar(0.5);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), start.sub(end).normalize());
    const grip = add(rod(0.014, 0.014, 0.03, 8), brass, end.x, end.y, end.z);
    grip.rotation.x = 0.9;
    if (side > 0) data.knob = grip;
  }
  // Stars that show over the telescope while somebody has one in sight.
  // They stay within the footprint, which is measured with hidden parts too.
  const stars = data.stars = new THREE.Group(), reach = Math.min(1, w / 0.34);
  for (const [x, y, z, r] of [[-0.13, 0, 0, 0.02], [0.02, 0.07, -0.05, 0.028], [0.15, 0.01, 0.02, 0.018]]) {
    add(new THREE.OctahedronGeometry(r), "#ffd766", x * reach, y, z, stars).scale.z = 0.5;
  }
  stars.position.set(0, 0.96, -0.12);
  stars.visible = false;
  group.add(stars);
  group.userData.contacts = { focus: [0.075, 0.41, 0.21], grip: [-0.075, 0.41, 0.21] };
  return { height: 0.84, residentAnchor: { x: 0, y: 0, z: 0.325, yaw: Math.PI } };
}

function sewing(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  const wood = "#b98555", cream = "#f4ead6", mint = "#7fbfae";
  const top = 0.28;
  add(box(w, 0.024, d), wood, 0, top - 0.012, 0);
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    add(box(0.024, top - 0.024, 0.024), "#7f5638", x * (w / 2 - 0.03), (top - 0.024) / 2, z * (d / 2 - 0.03));
  }
  const back = -d * 0.16;
  add(box(w * 0.62, 0.03, 0.1), mint, 0.03, top + 0.015, back);
  add(box(0.06, 0.15, 0.075), cream, w * 0.27, top + 0.1, back);
  add(box(w * 0.56, 0.055, 0.07), cream, 0.02, top + 0.165, back);
  add(box(0.055, 0.075, 0.072), cream, -w * 0.2, top + 0.125, back);
  add(rod(0.013, 0.013, 0.035, 12), "#e4574c", w * 0.1, top + 0.21, back);
  data.needle = add(rod(0.004, 0.003, 0.055, 8), "#8b949c", -w * 0.2, top + 0.075, back);
  data.needleY = data.needle.position.y;
  data.wheel = add(rod(0.034, 0.034, 0.018, 8), "#4d5b66", w * 0.27 + 0.04, top + 0.15, back);
  data.wheel.rotation.z = Math.PI / 2;
  // Fabric waiting its turn, and the piece on the table while it is cut and sewn.
  add(box(0.09, 0.018, 0.07), "#f2b63d", w * 0.34, top + 0.009, d * 0.28);
  add(box(0.085, 0.016, 0.066), "#e88fa0", w * 0.34, top + 0.026, d * 0.28);
  const cloth = data.cloth = new THREE.Group();
  add(box(0.19, 0.006, 0.15), "#6aa9d6", 0, 0, 0, cloth);
  for (const x of [-0.06, 0, 0.06]) add(box(0.012, 0.007, 0.15), "#f7f0df", x, 0.0005, 0, cloth);
  cloth.position.set(-w * 0.12, top + 0.004, d * 0.24);
  data.clothZ = cloth.position.z;
  cloth.visible = false;
  group.add(cloth);
  group.userData.contacts = { cloth: [-w * 0.12, top + 0.022, d * 0.3], seam: [-w * 0.16, top + 0.022, d * 0.1] };
  return { height: 0.5, residentAnchor: { x: -w * 0.12, y: 0, z: d / 2 + 0.15, yaw: Math.PI } };
}

// Lit parts (flashes and film pictures) keep their color in a dark room.
const glow = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity });

function camera(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  const dark = "#2c3440", mint = "#8fc9bd";
  // The little set: a paper backdrop curving onto the floor and a plant on a plinth.
  add(box(w, 0.66, 0.014), "#f3cdbf", 0, 0.33, -d / 2 + 0.007);
  add(box(w, 0.01, d * 0.42), "#f3cdbf", 0, 0.005, -d * 0.28);
  add(rod(0.075, 0.082, 0.3, 20), "#fff7ea", 0, 0.15, -d * 0.24);
  add(rod(0.036, 0.027, 0.055, 16), "#d9805d", 0, 0.328, -d * 0.24);
  for (const [x, y, z] of [[0, 0.41, 0], [-0.032, 0.385, 0.01], [0.033, 0.39, -0.008]]) {
    add(new THREE.SphereGeometry(0.034, 14, 10), "#6cb27a", x, y, z - d * 0.24).scale.set(0.7, 1.15, 0.7);
  }
  // The camera on its tripod looks at the plant; the photographer stands behind it.
  const hub = new THREE.Vector3(0, 0.38, 0.13);
  for (let i = 0; i < 3; i++) {
    const angle = Math.PI / 2 + i * Math.PI * 2 / 3 + Math.PI;
    const foot = new THREE.Vector3(Math.cos(angle) * 0.12, 0, hub.z + Math.sin(angle) * 0.1);
    const leg = add(rod(0.008, 0.01, foot.distanceTo(hub), 8), dark);
    leg.position.copy(foot).add(hub).multiplyScalar(0.5);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), hub.clone().sub(foot).normalize());
  }
  add(rod(0.02, 0.026, 0.03), dark, 0, 0.385, hub.z);
  add(box(0.125, 0.078, 0.052), mint, 0, 0.438, hub.z);
  add(box(0.127, 0.026, 0.054), "#fff7ea", 0, 0.468, hub.z);
  add(box(0.046, 0.026, 0.04), dark, 0, 0.493, hub.z);
  add(box(0.074, 0.044, 0.004), "#a9d8ee", -0.012, 0.432, hub.z + 0.028);
  data.shutter = add(rod(0.01, 0.01, 0.012, 12), "#e4574c", 0.043, 0.487, hub.z);
  data.shutterY = data.shutter.position.y;
  const ring = data.ring = new THREE.Group();
  ring.position.set(0, 0.434, hub.z - 0.05);
  group.add(ring);
  add(rod(0.032, 0.034, 0.05, 20), dark, 0, 0, 0, ring).rotation.x = Math.PI / 2;
  add(box(0.008, 0.008, 0.03), "#f2b63d", 0, 0.035, 0, ring);
  const flash = data.flash = new THREE.Mesh(new THREE.OctahedronGeometry(0.06), glow("#fffbe0", 0.9));
  flash.position.set(0, 0.52, hub.z - 0.03);
  flash.visible = false;
  group.add(flash);
  group.userData.contacts = { focus: [0.062, 0.43, hub.z + 0.02], grip: [-0.062, 0.43, hub.z + 0.02], shutter: [0.043, 0.5, hub.z + 0.01] };
  return { height: 0.66, residentAnchor: { x: 0, y: 0, z: hub.z + 0.21, yaw: Math.PI } };
}

function booth(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  const pink = "#f3a6b4", cream = "#fff3df", dark = "#3d4657";
  add(box(w, 0.02, d), "#c98f9c", 0, 0.01, 0);
  add(box(w, 1.0, 0.02), pink, 0, 0.5, -d / 2 + 0.01);
  // Curtain folds behind the two and a valance above them.
  const folds = 9;
  for (let i = 0; i < folds; i++) {
    add(rod(w / folds * 0.46, w / folds * 0.5, 0.88, 10), i % 2 ? cream : pink, (i - (folds - 1) / 2) * w / folds, 0.46, -d / 2 + 0.035).scale.z = 0.35;
  }
  for (const x of [-1, 1]) add(box(0.03, 1.0, 0.05), cream, x * (w / 2 - 0.015), 0.5, -d / 2 + 0.045);
  add(box(w, 0.09, 0.09), cream, 0, 0.985, -d / 2 + 0.05);
  const bulbs = data.bulbs = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), glow("#ffd766"));
    bulb.position.set((i - 3) * w * 0.13, 0.985, -d / 2 + 0.1);
    bulbs.add(bulb);
  }
  bulbs.visible = false;
  group.add(bulbs);
  // The machine stands at the front corner, turned toward the people on the platform.
  const machine = new THREE.Group();
  machine.position.set(w / 2 - 0.065, 0, d / 2 - 0.065);
  machine.rotation.y = -Math.PI * 0.72;
  group.add(machine);
  add(box(0.11, 0.46, 0.09), "#7fbfae", 0, 0.25, 0, machine);
  add(box(0.13, 0.13, 0.1), cream, 0, 0.53, 0, machine);
  add(rod(0.026, 0.026, 0.02, 18), dark, 0, 0.545, 0.055, machine).rotation.x = Math.PI / 2;
  add(box(0.08, 0.06, 0.006), "#a9d8ee", 0, 0.42, 0.046, machine);
  add(box(0.05, 0.014, 0.008), dark, 0, 0.27, 0.046, machine);
  const flash = data.flash = new THREE.Mesh(new THREE.OctahedronGeometry(0.065), glow("#fffbe0", 0.9));
  flash.position.set(0, 0.62, 0.05);
  flash.visible = false;
  machine.add(flash);
  // The strip on its way out of the slot, until somebody takes it.
  data.strip = add(box(0.034, 0.075, 0.003), "#fffaf0", 0, 0.235, 0.054, machine);
  data.strip.visible = false;
  const seat = (x) => ({ x, y: 0.02, z: 0.02, yaw: 0.3 });
  const residentSeats = [seat(w * 0.17), seat(-w * 0.24)];
  return { height: 1.03, residentAnchor: residentSeats[0], residentSeats };
}

function theater(ctx, group, w, d, data) {
  const add = adder(ctx, group);
  const dark = "#2c3440", wood = "#8f5f3c";
  const sw = w * 0.86, sh = sw * 0.56, y = 0.27 + sh / 2, z = -d * 0.24;
  add(box(w, 0.17, d), wood, 0, 0.085, 0);
  add(box(w * 0.96, 0.012, d * 0.9), "#b98555", 0, 0.176, 0);
  add(box(sw + 0.03, sh + 0.03, 0.02), dark, 0, y, z);
  for (const x of [-1, 1]) {
    add(box(0.02, 0.1, 0.02), dark, x * sw * 0.36, 0.22, z);
    add(box(w * 0.062, 0.34, 0.09), dark, x * w * 0.465, 0.35, 0);
    for (const level of [0.28, 0.4]) add(rod(w * 0.022, w * 0.022, 0.008, 16), "#8b949c", x * w * 0.465, level, 0.048).rotation.x = Math.PI / 2;
  }
  add(box(sw, sh, 0.006), "#e9edf0", 0, y, z + 0.011);
  // The projector on the cabinet.
  add(box(0.12, 0.05, 0.08), "#fff7ea", 0, 0.207, d * 0.28);
  add(rod(0.016, 0.016, 0.014, 14), "#a9d8ee", -0.03, 0.207, d * 0.28 - 0.045).rotation.x = Math.PI / 2;
  // One picture per part of the film; only the running one is shown.
  const film = data.film = {};
  const picture = (name, back) => {
    const layer = film[name] = new THREE.Group();
    layer.position.set(0, y, z + 0.016);
    layer.visible = false;
    group.add(layer);
    const flat = (geometry, color, x = 0, py = 0, pz = 0, to = layer) => {
      const mesh = new THREE.Mesh(geometry, glow(color));
      mesh.position.set(x, py, pz);
      to.add(mesh);
      return mesh;
    };
    flat(new THREE.PlaneGeometry(sw, sh), back);
    return flat;
  };
  const disc = (r) => new THREE.CircleGeometry(r, 28);
  const plane = (pw, ph) => new THREE.PlaneGeometry(pw, ph);
  const title = picture("title", "#27304a");
  title(disc(sh * 0.34), "#f2b63d", 0, 0, 0.001);
  title(new THREE.CircleGeometry(sh * 0.2, 3), "#fff7ea", 0, 0, 0.002);
  const movie = picture("movie", "#5d7fb8");
  movie(disc(sh * 0.13), "#fff0b8", sw * 0.3, sh * 0.26, 0.001);
  movie(plane(sw, sh * 0.36), "#2f4f86", 0, -sh * 0.32, 0.003);
  const boat = data.boat = new THREE.Group();
  boat.position.set(0, -sh * 0.12, 0.002);
  film.movie.add(boat);
  movie(plane(sh * 0.4, sh * 0.12), "#a5583d", 0, 0, 0, boat);
  movie(new THREE.CircleGeometry(sh * 0.2, 3), "#fff7ea", 0, sh * 0.18, 0, boat);
  data.boatX = sw * 0.3;
  const laugh = picture("laugh", "#8fd0c0");
  const face = data.face = new THREE.Group();
  face.position.z = 0.001;
  film.laugh.add(face);
  laugh(disc(sh * 0.36), "#ffd766", 0, 0, 0, face);
  for (const x of [-1, 1]) laugh(disc(sh * 0.045), "#3b2f2a", x * sh * 0.13, sh * 0.09, 0.001, face);
  laugh(new THREE.CircleGeometry(sh * 0.2, 24, Math.PI, Math.PI), "#b8453d", 0, -sh * 0.03, 0.001, face);
  const scare = picture("scare", "#1d1b33");
  const ghost = data.ghost = new THREE.Group();
  ghost.position.z = 0.001;
  film.scare.add(ghost);
  scare(disc(sh * 0.23), "#e9edff", 0, sh * 0.08, 0, ghost);
  scare(plane(sh * 0.46, sh * 0.28), "#e9edff", 0, -sh * 0.06, 0, ghost);
  for (const x of [-1, 0, 1]) scare(disc(sh * 0.077), "#e9edff", x * sh * 0.153, -sh * 0.2, 0, ghost);
  for (const x of [-1, 1]) scare(disc(sh * 0.045), "#1d1b33", x * sh * 0.09, sh * 0.09, 0.001, ghost);
  scare(disc(sh * 0.055), "#1d1b33", 0, -sh * 0.03, 0.001, ghost);
  const end = picture("end", "#a3383f");
  for (const x of [-2, -1, 0, 1, 2]) end(plane(sw * 0.05, sh), "#87292f", x * sw * 0.2, 0, 0.001);
  const star = data.star = end(disc(sh * 0.2), "#ffd766", 0, 0, 0.002);
  star.geometry.dispose();
  star.geometry = new THREE.ShapeGeometry(new THREE.Shape(Array.from({ length: 10 }, (_, i) => {
    const r = sh * (i % 2 ? 0.12 : 0.28), a = Math.PI / 2 + i * Math.PI / 5;
    return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
  })));
  return { height: 0.29 + sh };
}

const BUILDERS = { comic_shelf: shelf, telescope, sewing_machine: sewing, camera, photo_booth: booth, home_theater: theater };

export function buildPastime(ctx, group, kind, w, d) {
  const data = group.userData.pastime = { kind };
  return { liveTarget: null, ...BUILDERS[kind](ctx, group, w, d, data) };
}

// The step to show at an object two people share: whoever has arrived at the booth or watches the
// screen. When a step has just changed for one of them, the one with the strip decides.
export function sharedPastimeStep(data, id, residents) {
  let step = null;
  for (const info of residents) {
    if (info.walk || !info.sharedStep || (data.film ? info.gameScreen : info.furnitureId) !== id) continue;
    if (!step || info.sharedStep === "booth_print") step = info.sharedStep;
  }
  return step;
}

const FILM = { popcorn: "title", popcorn_share: "title", popcorn_take: "title", movie: "movie", movie_laugh: "laugh", movie_scare: "scare", movie_clap: "end" };
// One short, soft flash every few seconds.
const flashing = (time) => time % 4 > 2 && time % 4 < 2.25;

// `step` is the household or shared step of whoever has arrived, or null when the object is free.
export function animatePastime(data, step, time, motion) {
  const t = motion ? time : 0;
  if (data.book) data.book.visible = step !== "comic" && step !== "comic_laugh";
  if (data.tube) {
    const focusing = step === "focus_scope" && motion;
    data.tube.rotation.x = data.pitch + (focusing ? Math.sin(t * 1.5) * 0.04 : 0);
    data.knob.rotation.y = focusing ? Math.sin(t * 3) * 0.9 : 0;
    data.stars.visible = step === "stargaze" || step === "point_star";
    data.stars.children.forEach((star, i) => star.scale.setScalar(1 + (motion ? Math.sin(t * 3 + i * 2) * 0.22 : 0)));
  }
  if (data.cloth) {
    const sewingNow = step === "sew";
    data.cloth.visible = sewingNow || step === "cut_cloth";
    // The needle runs while the cloth goes under it, back and forth with the hands.
    data.cloth.position.z = data.clothZ - (sewingNow ? 0.045 + (motion ? Math.sin(t * 2.4) * 0.018 : 0) : 0);
    data.needle.position.y = data.needleY - (sewingNow ? 0.012 + (motion ? Math.sin(t * 22) * 0.012 : 0) : 0);
    data.wheel.rotation.x = sewingNow ? t * 9 : 0;
  }
  if (data.ring) {
    data.ring.rotation.z = step === "frame_shot" && motion ? Math.sin(t * 3) * 0.6 : 0;
    const shot = step === "take_photo" && motion && flashing(t);
    data.flash.visible = shot;
    data.shutter.position.y = data.shutterY - (shot ? 0.006 : 0);
  }
  if (data.bulbs) {
    const posing = step === "booth_pose" || step === "booth_heart";
    data.bulbs.visible = Boolean(step);
    data.bulbs.children.forEach((bulb, i) => bulb.scale.setScalar(1 + (motion && step ? Math.sin(t * 3 + i * 1.2) * 0.2 : 0)));
    data.flash.visible = posing && motion && flashing(t);
    // The strip slides out while the last pictures are taken.
    data.strip.visible = step === "booth_heart";
    data.strip.position.y = 0.235 - (motion ? Math.min(1, (t % 8) / 5) : 1) * 0.03;
  }
  if (data.film) {
    const shown = FILM[step];
    for (const [name, layer] of Object.entries(data.film)) layer.visible = name === shown;
    data.boat.position.x = Math.sin(t * 0.4) * data.boatX;
    data.boat.rotation.z = Math.sin(t * 1.7) * 0.07;
    data.face.rotation.z = Math.sin(t * 5) * 0.12;
    data.ghost.scale.setScalar(1.15 + Math.sin(t * 1.4) * 0.22);
    data.star.rotation.z = Math.sin(t * 1.2) * 0.2;
  }
}

// What the resident holds. Returns false for a step done with empty hands or another activity.
export function addPastimeProp(part, activity, skin = "#f0c3a0") {
  if (activity === "household_check_photo") {
    part(box(0.078, 0.092, 0.004), "#fffaf0", 0, 0, 0);
    for (const side of [-1, 1]) part(box(0.06, 0.056, 0.002), side < 0 ? "#f3cdbf" : "#7b8791", 0, 0.01, side * -0.0028);
    part(new THREE.SphereGeometry(0.013, 10, 8), "#6cb27a", 0, 0.016, -0.003).scale.z = 0.25;
    return true;
  }
  if (activity === "shared_booth_pose") {
    // Two fingers up for the picture.
    for (const side of [-1, 1]) part(new THREE.CapsuleGeometry(0.0065, 0.026, 3, 8), skin, side * 0.009, 0.034, 0).rotation.z = side * -0.3;
    return true;
  }
  if (activity === "shared_booth_heart") {
    // A paper heart from the booth's box of props.
    for (const side of [-1, 1]) {
      part(rod(0.031, 0.031, 0.008, 20), "#ee5d78", side * 0.0215, 0.013, 0, Math.PI / 2);
      part(rod(0.031, 0.031, 0.006, 20), "#fff7ea", side * 0.0215, 0.013, -0.003, Math.PI / 2);
    }
    for (const [size, color, z] of [[0.06, "#ee5d78", 0], [0.058, "#fff7ea", -0.003]]) {
      part(box(size, size, 0.008), color, 0, -0.0085, z).rotation.z = Math.PI / 4;
    }
    return true;
  }
  if (activity === "shared_booth_print") {
    part(box(0.036, 0.118, 0.003), "#fffaf0", 0, 0, 0);
    for (let i = 0; i < 4; i++) for (const side of [-1, 1]) {
      part(box(0.028, 0.023, 0.002), ["#f3a6b4", "#7fbfae", "#f2b63d", "#4f9bd0"][i], 0, 0.041 - i * 0.027, side * 0.002);
    }
    return true;
  }
  if (activity === "shared_popcorn" || activity === "shared_popcorn_share") {
    part(rod(0.042, 0.031, 0.068, 16), "#fff7ea", 0, 0, 0);
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      const stripe = part(box(0.013, 0.068, 0.003), "#e4574c", Math.sin(angle) * 0.0365, 0, Math.cos(angle) * 0.0365);
      stripe.rotation.set(0.16, angle, 0, "YXZ");
    }
    for (let i = 0; i < 9; i++) {
      const angle = i * 2.4, r = Math.sqrt(i / 9) * 0.036;
      part(new THREE.SphereGeometry(0.0125, 8, 6), i % 3 ? "#fff3c9" : "#ffe08a", Math.cos(angle) * r, 0.037 + (0.036 - r) * 0.3, Math.sin(angle) * r);
    }
    return true;
  }
  if (activity === "shared_popcorn_take") {
    part(new THREE.SphereGeometry(0.0125, 8, 6), "#fff3c9", 0, 0, 0);
    part(new THREE.SphereGeometry(0.009, 8, 6), "#ffe08a", 0.009, 0.006, 0);
    return true;
  }
  if (activity === "household_comic" || activity === "household_comic_laugh") {
    // Open toward the reader, so the bright cover faces the room.
    for (const side of [-1, 1]) {
      part(box(0.066, 0.092, 0.006), "#e4574c", side * 0.034, 0, 0.004).rotation.y = side * 0.22;
      part(box(0.06, 0.084, 0.005), "#fff8e6", side * 0.033, 0, -0.002).rotation.y = side * 0.22;
      part(box(0.038, 0.034, 0.003), side < 0 ? "#f2b63d" : "#4f9bd0", side * 0.034, 0.008, 0.0085).rotation.y = side * 0.22;
    }
    return true;
  }
  if (activity === "household_cut_cloth") {
    for (const side of [-1, 1]) {
      part(box(0.007, 0.004, 0.062), "#c3ccd2", side * 0.004, 0, 0.034).rotation.y = side * 0.16;
      part(new THREE.TorusGeometry(0.012, 0.004, 8, 14), "#e4574c", side * 0.014, 0, -0.006, Math.PI / 2);
    }
    return true;
  }
  if (activity === "household_show_sewing") {
    part(box(0.115, 0.075, 0.03), "#6aa9d6", 0, 0, 0);
    part(box(0.119, 0.022, 0.034), "#f7f0df", 0, 0.03, 0);
    part(new THREE.SphereGeometry(0.01, 10, 8), "#e4574c", 0, 0.018, 0.018);
    return true;
  }
  return false;
}
