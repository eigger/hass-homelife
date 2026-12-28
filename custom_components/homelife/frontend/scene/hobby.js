import * as THREE from "../vendor/three.module.min.js";

export function addGuitar(group) {
  const wood = new THREE.MeshStandardMaterial({ color: "#df9954" });
  const dark = new THREE.MeshStandardMaterial({ color: "#614536" });
  const piece = (geometry, mat, x, z) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(x, 0, z);
    group.add(mesh);
  };
  for (const [x, radius] of [[-0.095, 0.085], [-0.01, 0.068]]) {
    const body = new THREE.SphereGeometry(radius, 16, 12);
    body.scale(1, 1, 0.4);
    piece(body, wood, x, 0);
  }
  piece(new THREE.BoxGeometry(0.22, 0.03, 0.023), dark, 0.126, 0);
  piece(new THREE.BoxGeometry(0.055, 0.047, 0.024), wood, 0.245, 0);
  piece(new THREE.CircleGeometry(0.028, 16), dark, -0.065, 0.035);
  for (const y of [-0.008, 0, 0.008]) {
    const string = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.002, 0.002),
      new THREE.MeshStandardMaterial({ color: "#f7e8ce" }));
    string.position.set(0.055, y, 0.037);
    group.add(string);
  }
}

export function buildHobby(ctx, group, kind, w, d) {
  const data = group.userData.hobby = { kind };
  const box = (width, height, depth, x, y, z, color) =>
    ctx._addRoundedBox(group, width, height, depth, x, y, z, ctx._stdMat(color, 0.8),
      Math.min(0.012, width / 4, height / 4, depth / 4));
  const wood = "#a16c48", ink = "#3d3540";
  let height = 0.6;
  if (kind === "piano") {
    box(w, 0.48, d * 0.62, 0, 0.24, -d * 0.17, ink);
    box(w, 0.04, d, 0, 0.26, 0, wood);
    for (let i = 0; i < 14; i++) {
      const x = (i - 6.5) * w / 15;
      box(w / 16, 0.02, d * 0.34, x, 0.29, d * 0.33, "#fff6e6");
      if (![2, 6].includes(i % 7)) box(w / 28, 0.02, d * 0.2, x + w / 30, 0.31, d * 0.26, ink);
    }
    group.userData.contacts = { piano: { model: group, at: [0, 0.3, d * 0.36] } };
  } else if (kind === "guitar") {
    box(w * 0.8, 0.04, d * 0.7, 0, 0.02, 0, ink);
    box(0.025, 0.36, 0.025, 0, 0.2, -0.05, ink);
    data.instrument = new THREE.Group();
    addGuitar(data.instrument);
    data.instrument.rotation.z = 1.43;
    data.instrument.position.y = 0.225;
    group.add(data.instrument);
  } else if (kind === "easel") {
    height = 0.64;
    for (const side of [-1, 1]) box(0.035, 0.6, 0.035, side * w * 0.3, 0.3, 0, wood);
    box(w, 0.39, 0.035, 0, 0.44, 0.04, "#fff8db");
    box(w * 0.9, 0.2, 0.01, 0, 0.51, 0.065, "#94cfdd");
    data.landscape = box(w * 0.9, 0.13, 0.01, 0, 0.345, 0.065, "#84b77e");
    data.sun = new THREE.Mesh(new THREE.CircleGeometry(0.052, 16), ctx._stdMat("#ffa249", 0.8));
    data.sun.position.set(w * 0.22, 0.52, 0.075);
    group.add(data.sun);
    // view: what somebody who admires the picture looks at (ACT-60).
    const canvas = data.canvas = { model: group, at: [0, 0.36, 0.075], width: w * 0.9, progress: 1, start: 0 };
    group.userData.contacts = { canvas, view: [0, 0.45, 0.075] };
  } else if (kind === "aquarium") {
    box(w, 0.23, d, 0, 0.115, 0, wood);
    box(w, 0.31, d * 0.84, 0, 0.385, -d * 0.08, "#6fb9c4");
    // An open frame, so food can fall onto the water (ACT-30).
    for (const side of [-1, 1]) {
      box(w, 0.04, d * 0.1, 0, 0.56, side * d * 0.45, ink);
      box(w * 0.05, 0.04, d * 0.82, side * w * 0.475, 0.56, 0, ink);
    }
    box(w * 0.9, 0.006, d * 0.8, 0, 0.542, 0, "#a5dfe6");
    data.fish = [0, 1, 2].map((i) => {
      const fish = new THREE.Group();
      const mat = ctx._stdMat(["#ffb444", "#fff2cc", "#ed7254"][i], 0.7);
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 8), mat);
      body.scale.set(1.6, 0.85, 0.65);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.04, 4), mat);
      tail.rotation.z = -Math.PI / 2;
      tail.position.x = -0.057;
      fish.add(body, tail);
      fish.position.set((i - 1) * w * 0.24, 0.305 + i * 0.085, d * 0.36);
      group.add(fish);
      return fish;
    });
    data.range = w * 0.32;
    group.userData.contacts = { tank: { model: group, surface: [0, 0.545, d * 0.3], fish: data.fish[1],
      school: data.fish, glass: [0, 0.375, d * 0.36 + 0.041] } };
  } else {
    height = 0.39;
    box(w, 0.18, d, 0, 0.09, 0, "#bd7458");
    const soilMat = ctx._stdMat("#674637", 0.92).clone();
    soilMat.userData.pbrKind = "soil";
    soilMat.userData.fallbackColor = "#674637";
    soilMat.userData.soilTint = "#ffffff";
    ctx.kit?.syncDynamicMaterial?.(soilMat);
    ctx._addRoundedBox(group, w * 0.93, 0.03, d * 0.88, 0, 0.18, 0, soilMat, Math.min(0.012, w * 0.23, 0.0075, d * 0.22));
    group.userData.contacts = { soil: [0, 0.2, d * 0.25], leaf: [0, 0.28, d * 0.15] };
    data.plants = new THREE.Group();
    data.plants.position.y = 0.19;
    group.add(data.plants);
    for (const x of [-w * 0.3, 0, w * 0.3]) {
      for (const side of [-1, 1]) {
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), ctx._stdMat("#65a968", 0.8));
        leaf.scale.set(0.74, 1.65, 0.7);
        leaf.position.set(x + side * 0.035, 0.07, 0);
        leaf.rotation.z = -side * 0.55;
        data.plants.add(leaf);
      }
      const fruit = new THREE.Mesh(new THREE.SphereGeometry(0.044, 12, 8), ctx._stdMat("#eb6446", 0.75));
      fruit.position.set(x, 0.119, 0.045);
      data.plants.add(fruit);
    }
  }
  if (kind === "piano" || kind === "guitar") {
    const note = data.note = new THREE.Group();
    const gold = ctx._stdMat("#ffbd42", 0.65);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), gold);
    dot.scale.y = 0.72;
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.1, 0.012), gold);
    stem.position.set(0.023, 0.047, 0);
    note.add(dot, stem);
    note.position.set(w * 0.27, 0.65, 0);
    note.visible = false;
    note.userData.preserveOnGlbSwap = true;
    group.add(note);
  }
  return { liveTarget: null, height, residentAnchor: { x: 0, y: 0, z: d / 2 + (kind === "guitar" ? 0.32 : 0.18), yaw: Math.PI } };
}

export function animateHobby(data, step, time, motion) {
  if (data.note) {
    data.note.visible = step === data.kind;
    data.note.position.y = 0.65 + (motion ? Math.sin(time * 3) * 0.045 : 0);
  }
  if (data.instrument) data.instrument.visible = step !== "guitar";
  if (data.sun) {
    if (step === "paint" && data.canvas?.worker != null) {
      // The brush leaves the land behind it from left to right; the sun comes last.
      const done = Math.max(0.001, data.canvas.progress);
      data.landscape.visible = done > 0.01;
      data.landscape.scale.x = done;
      data.landscape.position.x = -data.canvas.width * (1 - done) / 2;
      data.sun.visible = done > 0.85;
    } else {
      if (data.canvas) {
        data.landscape.scale.x = 1;
        data.landscape.position.x = 0;
      }
      data.sun.visible = step !== "paint";
      data.landscape.visible = step !== "paint" || !motion || Math.sin(time) > 0;
    }
  }
  if (data.plants) data.plants.scale.y = step === "sow" ? 0.15 : step === "water" ? 0.55 : 1;
  if (data.fish && motion) data.fish.forEach((fish, i) => {
    const angle = time * 0.8 + i * 2;
    fish.position.x = Math.sin(angle) * data.range * (step === "feed_fish" ? 0.25 : 1);
    fish.scale.x = Math.cos(angle) < 0 ? -1 : 1;
  });
}
