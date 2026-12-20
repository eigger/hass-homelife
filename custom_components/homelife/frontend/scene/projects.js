import * as THREE from "../vendor/three.module.min.js";
import { workArt } from "../work-art.js";
import { disposeObjectTree } from "./shared.js";
import { attachProp } from "./character-rig.js";

const tools = {
  memo: ["#db913c", 8, 0.09], diary: ["#257072", 6, 0.12], story: ["#47427c", 9, 0.1],
  sketch: ["#56505a", 5, 0.19], colored_pencil: ["#df5144", 11, 0.14], watercolor: ["#347bab", 3, 0.26],
};

function part(group, geometry, color, x, y, z) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color }));
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}

export function equipArtist(rig, goal, mori) {
  if (!tools[goal?.kind] || rig.instrument) return;
  const [color, rate, range] = tools[goal.kind];
  const finishing = ["proofread", "detail"].includes(goal.stage);
  rig.stroke = { rate: finishing ? rate * 0.6 : rate, range: finishing ? range * 0.5 : range };
  // A low step for people and a taller stool for Mori put the tool at desk height.
  const height = mori ? 0.41 : 0.245;
  const scale = rig.root.scale.y;
  const stool = rig.stool = new THREE.Group();
  rig.root.add(stool);
  const top = -0.02;
  part(stool, new THREE.CylinderGeometry(0.157, 0.15, 0.034, 20), "#cd9158", 0, top - 0.017, 0);
  for (const x of [-0.089, 0.089]) for (const z of [-0.089, 0.089]) {
    part(stool, new THREE.CylinderGeometry(0.016, 0.021, height - 0.034, 8), "#906044", x, top - height / 2 - 0.017, z);
  }
  stool.scale.setScalar(1 / scale);
  rig.lift = height;
  if (mori) {
    for (const x of [-0.09, 0.09]) {
      const arm = new THREE.Group();
      arm.position.set(x, 0.157, 0.092);
      rig.root.add(arm);
      part(arm, new THREE.SphereGeometry(0.032, 12, 8), "#dae891", 0, -0.084, 0);
      rig.arms.push(arm);
    }
  }
  // The pen sits in the right hand socket, so it follows the elbow and the hand (MOT-04).
  const pen = rig.instrument = new THREE.Group();
  attachProp(rig, pen, { hand: 1, rotation: [0.98, 0, -0.46] });
  const brush = goal.kind === "watercolor";
  part(pen, new THREE.CylinderGeometry(0.007, 0.005, 0.14, 8), color, 0, 0.012, 0);
  part(pen, new THREE.ConeGeometry(brush ? 0.013 : 0.006, 0.032, 8),
    brush ? "#347bab" : "#312839", 0, -0.074, 0).rotation.z = Math.PI;
}

function manuscript(goal) {
  const group = new THREE.Group();
  const box = (w, d, color, x, z, y = 0.009) =>
    part(group, new THREE.BoxGeometry(w, 0.003, d), color, x, y, z);
  const [color] = tools[goal.kind];
  const level = ["proofread", "detail"].includes(goal.stage) ? 3 : ["draft", "shade"].includes(goal.stage) ? 2 : 1;
  box(0.31, 0.224, color, 0, 0, 0.002);
  box(0.294, 0.21, "#fff6df", 0, 0, 0.006);
  if (["memo", "diary", "story"].includes(goal.kind)) {
    const pages = goal.kind === "memo" ? [0] : [-0.071, 0.071];
    if (pages.length > 1) box(0.005, 0.21, "#d7c5a2", 0, 0);
    for (const x of pages) {
      for (let i = 0; i < level * 2; i++) {
        box((i % 3 === 2 ? 0.066 : 0.108) * (pages.length === 1 ? 2 : 1), 0.009,
          i ? "#374056" : color, x, i * 0.029 - 0.073);
      }
    }
    if (level === 3) box(0.057, 0.007, "#bf4333", 0.07, 0.09).rotation.y = 0.18;
  } else {
    const pencil = goal.kind === "sketch";
    for (const side of [-1, 1]) {
      box(0.134, 0.009, "#544c4c", side * 0.047, -0.012).rotation.y = -side * 0.77;
    }
    if (level >= 2) {
      box(0.24, 0.052, pencil ? "#afa397" : "#6cb8ab", 0, 0.06);
      box(0.112, 0.035, pencil ? "#746f71" : "#3a7888", -0.04, 0.031, 0.013);
    }
    if (level === 3) part(group, new THREE.CylinderGeometry(0.028, 0.028, 0.004, 16),
      pencil ? "#7a7478" : "#f39755", 0.094, 0.01, -0.059);
    if (!pencil) ["#da5254", "#ffbe45", "#3678ae"].forEach((ink, i) => {
      if (goal.kind === "watercolor") part(group, new THREE.CylinderGeometry(0.022, 0.022, 0.016, 12), ink, 0.2, 0.009, i * 0.057 - 0.06);
      else box(0.012, 0.165, ink, 0.18 + i * 0.024, 0);
    });
  }
  return group;
}

export function syncProjects(scene, residents) {
  const occupied = new Set(residents.map((r) => r.furniture_id));
  const visible = new Map();
  for (const r of residents) {
    const goal = r.project?.goal;
    if (!goal?.desk || !tools[goal.kind]) continue;
    if (occupied.has(goal.desk) && !(r.activity === "create" && r.furniture_id === goal.desk)) continue;
    visible.set(goal.desk, goal);
  }
  for (const [id, { group }] of scene.furnitureGroups ?? []) {
    const data = group.userData;
    if (!data.deskItems) continue;
    const goal = visible.get(id);
    const key = goal ? goal.kind + "/" + goal.stage : null;
    if (key === (data.paper?.name ?? null)) continue;
    if (data.paper) {
      group.remove(data.paper);
      disposeObjectTree(data.paper);
      data.paper = null;
    }
    for (const item of data.deskItems) item.visible = !goal;
    if (goal) {
      const paper = data.paper = manuscript(goal);
      paper.name = key;
      paper.position.set(0, 0.501, data.paperZ);
      group.add(paper);
    }
  }
}

export function syncDisplays(scene, works = []) {
  const displays = new Map(works.filter(w => w.display).map(w => [w.display, w]));
  for (const [id, { group, roomId }] of scene.furnitureGroups ?? []) {
    const data = group.userData;
    if (!data.deskItems) continue;
    const work = displays.get(id);
    const key = work && JSON.stringify([work.id, work.seed, work.topic, work.kind, work.version]);
    if (data.display?.name === key) continue;
    if (data.display) {
      group.remove(data.display);
      disposeObjectTree(data.display);
      data.display = null;
    }
    if (!work) continue;
    const map = new THREE.CanvasTexture(workArt(work));
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide });
    material.addEventListener("dispose", () => map.dispose());
    const frame = data.display = new THREE.Mesh(new THREE.PlaneGeometry(0.224, 0.168), material);
    frame.name = key;
    frame.rotation.x = -0.38;
    frame.position.set(-0.12, 0.579, -0.155);
    scene._tagPick(frame, { type: "work", id: work.id, roomId });
    group.add(frame);
  }
}
