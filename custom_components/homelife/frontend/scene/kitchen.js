import * as THREE from "../vendor/three.module.min.js";

export const FOOD_KINDS = ["induction", "rice_cooker", "oven", "toaster", "microwave", "fruit_basket"];

export function buildKitchen(ctx, group, kind, w, d) {
  const cream = "#fff0ce", steel = "#394756", honey = "#e7a653", mint = "#76bfb8";
  const box = (width, height, depth, x, y, z, color) =>
    ctx._addRoundedBox(group, width, height, depth, x, y, z, ctx._stdMat(color, 0.48),
      Math.min(0.015, width / 4, height / 4, depth / 4));
  const round = (r, bottom, h, y, color) => {
    const part = new THREE.Mesh(new THREE.CylinderGeometry(r, bottom, h, 24), ctx._stdMat(color, 0.45));
    part.position.y = y;
    group.add(part);
    return part;
  };
  const radius = Math.min(w, d) * 0.41;
  let height = 0.14;
  // Where the hands work, and how far the stand under it reaches forward (work-stations.js).
  const front = Math.max(0.31, d) / 2;
  if (kind === "fruit_basket") {
    group.userData.contacts = { fruit_basket: { model: group, at: [0, 0.113, radius * 0.45], rim: radius }, front };
    round(radius, radius * 0.66, 0.075, 0.0375, honey);
    round(radius * 1.06, radius, 0.014, 0.072, "#976042");
    for (let i = 0; i < 7; i++) {
      const fruit = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.31, 12, 8),
        ctx._stdMat(["#e45842", "#a5c957", "#ffae32"][i % 3], 0.48));
      const offset = i ? radius * 0.62 : 0;
      fruit.position.set(Math.cos(i * Math.PI / 3) * offset, i ? 0.088 : 0.113, Math.sin(i * Math.PI / 3) * offset);
      group.add(fruit);
    }
  } else if (kind === "induction") {
    height = 0.026;
    group.userData.contacts = { induction: { model: group, at: [w / 4, height, Math.max(0, d / 2 - 0.2)] }, front };
    box(w, 0.024, d, 0, 0.012, 0, steel);
    // On a deep top the zones sit toward the front, within a short arm's reach.
    const zoneZ = Math.max(0, d / 2 - 0.2);
    for (const side of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(Math.min(w / 5, d / 3), 0.006, 6, 32), ctx._stdMat("#f87952", 0.4));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(side * w / 4, height, zoneZ);
      group.add(ring);
    }
  } else if (kind === "rice_cooker") {
    round(radius, radius * 0.84, 0.115, 0.0575, mint);
    round(radius, radius, 0.016, 0.118, steel);
    round(radius * 0.83, radius * 0.83, 0.008, 0.127, "#fff6dd");
    const lid = new THREE.Group();
    lid.position.set(0, 0.134, -radius);
    group.add(lid);
    const cap = round(radius * 0.94, radius * 0.94, 0.014, 0, cream);
    cap.position.z = radius;
    lid.add(cap);
    group.userData.contacts = { rice_cooker: { lid, pot: group, source: [0, 0.138, radius * 0.72] }, front };
    box(0.067, 0.031, 0.02, 0, 0.0575, radius, steel);
  } else if (kind === "toaster") {
    box(w * 0.86, 0.115, d * 0.77, 0, 0.0575, 0, "#ee8c76");
    box(w * 0.69, 0.01, 0.052, 0, 0.116, 0, steel);
    box(0.04, 0.02, 0.044, w * 0.44, 0.068, 0, steel);
    const toast = box(w * 0.61, 0.1, 0.035, 0, 0.098, 0, honey);
    toast.userData.restY = toast.position.y;
    toast.visible = false;
    group.userData.toast = toast;
    group.userData.contacts = { toaster: { model: group, at: [0, 0.12, 0], lever: [w * 0.44, 0.08, 0] }, front };
  } else {
    const oven = kind === "oven";
    height = oven ? 0.41 : 0.21;
    const h = height;
    box(w, h, d, 0, h / 2, 0, oven ? mint : cream);
    const x = oven ? 0 : -w * 0.08;
    const panelGlass = box(w * (oven ? 0.9 : 0.72), h * 0.66, 0.014, x, h * 0.43, d / 2, steel);
    const handle = box(w * 0.55, 0.02, 0.035, x, h * 0.71, d / 2 + 0.012, honey);
    if (!oven) {
      const door = new THREE.Group();
      door.position.set(x - w * 0.36, 0, d / 2);
      group.add(door);
      for (const panel of [panelGlass, handle]) {
        panel.position.sub(door.position);
        door.add(panel);
      }
      const tray = box(w * 0.62, 0.012, 0.17, x, h * 0.38 - 0.024, d / 2, steel);
      const light = box(0.028, 0.025, 0.012, w * 0.38, h * 0.66, d / 2 + 0.01, "#ff9545");
      tray.visible = light.visible = false;
      group.userData.contacts = { microwave: { door, tray, light, model: group, slot: [x, h * 0.38, d / 2 + 0.015],
        button: [w * 0.38, h * 0.36, d / 2 + 0.01] }, front };
    }
    for (const side of [-1, 1]) {
      const button = box(0.033, 0.033, 0.02, oven ? side * w * 0.31 : w * 0.38,
        h * (oven ? 0.89 : 0.51 + side * 0.15), d / 2, steel);
      if (!oven && side < 0) group.userData.contacts.microwave.key = button;
    }
  }
  return { height, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.26, yaw: Math.PI } };
}

export function addSpoon(bowl, served, key = "spoon") {
  bowl.userData.contacts = { surface: [0, served ? 0.059 : 0.064, 0] };
  const spoon = new THREE.Group();
  spoon.userData.contacts = { tip: [0, 0, 0], grip: [0.094, 0, 0] };
  const silver = new THREE.MeshStandardMaterial({ color: "#bacbd6", metalness: 0.3 });
  const scoop = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), silver);
  scoop.scale.set(1.25, 0.32, 0.82);
  scoop.position.x = 0.014;
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.087, 0.006, 0.009), silver);
  handle.position.x = 0.067;
  const bite = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 6),
    new THREE.MeshStandardMaterial({ color: served ? "#fff6dd" : "#fff2b5" }));
  bite.position.set(0.014, 0.007, 0);
  bite.visible = false;
  spoon.userData.bite = bite;
  spoon.add(scoop, handle, bite);
  bowl.add(spoon);
  bowl.userData[key] = spoon;
  if (bowl.userData.side && key === "spoon") addChopsticks(bowl);
}

// Beside the spoon of a kimchi meal: a pair of chopsticks that takes a piece off the plate. Like the
// spoon it has its origin at the tips; it is longer and held farther up. The sticks turn about their far end.
function addChopsticks(bowl) {
  const chopsticks = new THREE.Group();
  chopsticks.userData.contacts = { tip: [0, 0, 0], grip: [0.119, 0, 0] };
  const wood = new THREE.MeshStandardMaterial({ color: "#7a4a30", roughness: 0.7 });
  chopsticks.userData.sticks = [-1, 1].map((side) => {
    const stick = new THREE.Group();
    stick.position.set(0.148, 0, side * 0.0045);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.148, 0.005, 0.005), wood);
    mesh.position.x = -0.074;
    stick.add(mesh);
    return stick;
  });
  const bite = chopsticks.userData.bite = kimchiPiece(0, 0);
  bite.visible = false;
  chopsticks.add(...chopsticks.userData.sticks, bite);
  chopsticks.visible = false;
  bowl.add(chopsticks);
  bowl.userData.chopsticks = chopsticks;
  // Eaten out of the hand there is no plate: the kimchi on the rice comes along on the spoon.
  const { spoon } = bowl.userData;
  spoon.userData.kimchi = kimchiPiece(0.014, 0.014);
  spoon.userData.kimchi.visible = false;
  spoon.add(spoon.userData.kimchi);
}

function kimchiPiece(x, y) {
  const piece = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 6), new THREE.MeshStandardMaterial({ color: "#d4502f" }));
  piece.scale.set(1.1, 0.7, 0.9);
  piece.position.set(x, y, 0);
  return piece;
}

// Both meshes travel together. Keep their original coordinates for simple rigs.
function handFood(prop, body, detail, fruit) {
  const food = new THREE.Group();
  food.add(body, detail);
  food.userData.contacts = fruit
    ? { grip: [0.04, -0.012, -0.027], tip: [-0.019, -0.012, -0.041], support: [-0.04, -0.012, -0.027] }
    : { grip: [0.052, 0.02, -0.038], tip: [-0.028, 0.019, -0.039] };
  prop.add(food);
  prop.userData.handFood = food;
}

// The meal travels with its owner. Cooking tools and the wiping cloth stay in the kitchen.
export function addDish(prop, part, kind, cooking, eating = false) {
  if (kind === "fruit_basket") {
    const fruit = part(new THREE.SphereGeometry(0.047, 14, 10), "#ee5843", 0, 0, 0);
    const leaf = part(new THREE.BoxGeometry(0.035, 0.012, 0.018), "#71964c", 0.013, 0.046, 0);
    if (eating) handFood(prop, fruit, leaf, true);
    return;
  }
  const pan = cooking && kind === "induction";
  part(new THREE.CylinderGeometry(0.08, 0.058, pan ? 0.035 : 0.022, 18), pan ? "#373b46" : "#f9efe3", 0, 0, 0);
  if (pan) part(new THREE.BoxGeometry(0.022, 0.016, 0.09), "#805332", 0, 0, -0.1);
  const foodStart = prop.children.length;
  if (kind === "toaster" || kind === "oven") {
    const bread = part(new THREE.BoxGeometry(0.105, 0.036, 0.078), "#c47736", 0, 0.026, 0);
    const crust = part(new THREE.BoxGeometry(0.088, 0.01, 0.064), "#ffcf77", 0, 0.045, 0);
    if (eating || (cooking && kind === "toaster" && bread?.isMesh)) handFood(prop, bread, crust, false);
    if (cooking && kind === "toaster") {
      const tongs = new THREE.Group();
      for (const side of [-1, 1]) {
        const prong = new THREE.Mesh(new THREE.BoxGeometry(0.009, 1, 0.009), new THREE.MeshStandardMaterial({ color: "#986638" }));
        prong.position.set(side * 0.009, 0.5, 0);
        tongs.add(prong);
      }
      tongs.visible = false;
      prop.add(tongs);
      prop.userData.tongs = tongs;
    }
  } else {
    part(new THREE.SphereGeometry(0.042, 12, 8), "#fff6dd", 0, 0.017, 0);
    if (kind === "kimchi_fridge") {
      // Kimchi over rice; at a table more of it on a plate of its own, behind the
      // bowl and to the right, as far as the right hand reaches with chopsticks.
      const topping = prop.userData.topping = new THREE.Group();
      topping.add(part(new THREE.SphereGeometry(0.02, 12, 8), "#e2643c", 0.014, 0.05, -0.004), part(new THREE.SphereGeometry(0.014, 10, 8), "#a8542c", 0.002, 0.054, 0.01));
      prop.add(topping);
      if (!cooking) {
        const side = prop.userData.side = new THREE.Group();
        side.add(part(new THREE.CylinderGeometry(0.05, 0.036, 0.012, 18), "#e6f0ee", 0, 0, 0));
        for (const [x, z, color] of [[-0.014, 0.006, "#e2643c"], [0.014, -0.004, "#d4502f"], [0.002, -0.016, "#a8542c"], [0.008, 0.016, "#e2643c"]]) {
          const piece = part(new THREE.SphereGeometry(0.015, 10, 8), color, x, 0.012, z);
          piece.scale.set(1.1, 0.7, 0.9);
          side.add(piece);
        }
        side.position.set(0.076, -0.005, 0.11);
        side.visible = false;
        prop.add(side);
      }
    } else if (kind !== "rice_cooker") {
      for (const side of [-1, 1]) part(new THREE.SphereGeometry(0.021, 8, 6), side < 0 ? "#73af41" : "#ed773a", side * 0.038, 0.033, 0);
    }
  }
  if (pan) {
    const food = new THREE.Group();
    food.add(...prop.children.slice(foodStart));
    prop.add(food);
    prop.userData.food = food;
    const bubbles = new THREE.Group();
    for (let i = -1; i <= 1; i++) {
      const bubble = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), new THREE.MeshStandardMaterial({ color: "#d8f2ff" }));
      bubble.position.set(i * 0.034, 0.062 + (i === 0 ? 0.025 : 0), 0);
      bubbles.add(bubble);
    }
    prop.add(bubbles);
    prop.userData.bubbles = bubbles;
    addSpoon(prop, false, "utensil");
    prop.userData.utensil.visible = false;
    prop.userData.contacts.handle = [0, 0, -0.115];
  }
  if (cooking && !pan) {
    prop.userData.contacts = { support: [-0.042, 0.007, -0.064], carry: [0.042, 0.007, -0.064] };
  }
  if (cooking && kind === "rice_cooker") {
    const paddle = new THREE.Group();
    const start = prop.children.length;
    const handle = part(new THREE.BoxGeometry(0.014, 0.09, 0.012), "#a16a43", 0.05, 0.07, 0, -0.4);
    part(new THREE.SphereGeometry(0.023, 10, 6), "#fff6dd", 0.05, 0.109, -0.02);
    paddle.add(...prop.children.slice(start));
    prop.add(paddle);
    paddle.userData.shaft = handle;
    paddle.userData.contacts = { grip: [0.05, 0.032, 0.016], tip: [0.05, 0.109, -0.02] };
    prop.userData.paddle = paddle;
  }
  if (cooking && kind === "kimchi_fridge") {
    const tongs = prop.userData.tongs = new THREE.Group();
    for (const side of [-1, 1]) tongs.add(part(new THREE.BoxGeometry(0.005, 0.1, 0.008), "#bacbd6", side * 0.006, 0.05, 0));
    const bite = tongs.userData.bite = part(new THREE.SphereGeometry(0.017, 10, 8), "#e2643c", 0, 0.002, 0);
    tongs.add(bite);
    tongs.userData.contacts = { grip: [0, 0.08, 0], tip: [0, 0, 0] };
    tongs.visible = false;
    prop.add(tongs);
  }
  if (cooking && ["toaster", "microwave"].includes(kind)) {
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.072), new THREE.MeshStandardMaterial({ color: "#7fd5cc" }));
    prop.add(cloth);
    prop.userData.cloth = cloth;
  }
}
