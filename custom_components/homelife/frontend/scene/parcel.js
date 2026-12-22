import * as THREE from "../vendor/three.module.min.js";
import { disposeObjectTree } from "./shared.js";

function panel(parent, color, x, y, z, w, h, d) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function makeParcel(seed) {
  const group = new THREE.Group();
  const hinges = [];
  const accent = ["#268d89", "#c45442", "#617ab4"][seed % 3];
  panel(group, "#996337", 0, .012, 0, .44, .024, .40);
  for (const sign of [-1, 1]) {
    panel(group, "#c58a52", 0, .082, sign * .19, .44, .16, .02);
    panel(group, "#e3ad6f", sign * .21, .082, 0, .02, .16, .36);
    const hinge = new THREE.Group();
    hinge.position.set(sign * .22, .166, 0);
    group.add(hinge);
    hinges.push({ hinge, sign });
    panel(hinge, "#edbb81", -sign * .11, 0, 0, .218, .015, .40);
    panel(hinge, accent, -sign * .11, .009, 0, .218, .005, .046);
    panel(group, accent, sign * .221, .082, 0, .004, .16, .046);
  }
  // A tiny potted sprout belongs only to this scene.
  const gift = new THREE.Group();
  group.add(gift);
  panel(gift, accent, 0, 0, 0, .105, .09, .105);
  panel(gift, "#ffedbe", 0, .043, 0, .12, .02, .12);
  for (const sign of [-1, 1]) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial({ color: sign > 0 ? "#84c549" : "#479755" }));
    leaf.scale.set(.056, .027, .028);
    leaf.position.set(sign * .035, .09, 0);
    leaf.rotation.z = sign * .7;
    gift.add(leaf);
  }
  return { group, hinges, gift };
}

export function syncParcel(scene, room) {
  const data = room.events?.active?.find((event) => event.kind === "parcel");
  const space = data && scene.spacesById.get(data.room);
  if (scene.parcel && (!space || scene.parcel.data.id !== data.id)) {
    scene.parcel.group.removeFromParent();
    disposeObjectTree(scene.parcel.group, scene.sharedMaterials);
    scene.parcel = null;
  }
  if (!space) return;
  if (!scene.parcel) {
    scene.parcel = makeParcel(data.seed);
    scene.houseRoot.add(scene.parcel.group);
    scene._tagPick(scene.parcel.group, { type: "parcel", id: data.id, roomId: data.room });
  }
  scene.parcel.data = data;
  const [x, z] = data.offset;
  const { group } = scene.parcel;
  group.position.set(space.x + x - scene.worldOrigin.cx, .01, space.y + z - scene.worldOrigin.cz);
  group.rotation.y = x === .4 ? Math.PI / 2 : x === space.width - .4 ? -Math.PI / 2 : z === .4 ? 0 : Math.PI;
}

export function animateParcel(scene, now, motion) {
  if (!scene.parcel) return;
  const { data, group, gift, hinges } = scene.parcel;
  const time = scene.eventClock + now / 1000;
  const elapsed = time - data.opened;
  // The opener's hands follow the same clock (chore-motion.js).
  scene.parcel.elapsed = data.opened == null ? null : elapsed;
  group.visible = time < data.ends;
  const open = data.opened == null ? 0 : motion ? THREE.MathUtils.clamp(elapsed / 1.4, 0, 1) : 1;
  const fold = data.phase === "folding" ? motion ? THREE.MathUtils.clamp((time - data.transition) / 5, 0, 1) : 1 : 0;
  for (const { hinge, sign } of hinges) hinge.rotation.z = -sign * open * (1 - fold) * 2.05;
  group.scale.y = 1 - .88 * fold;
  gift.visible = data.phase === "opened" && elapsed >= 1 && time < data.transition;
  const rise = motion ? THREE.MathUtils.smoothstep(elapsed, 1, 3) : 1;
  gift.position.set(0, .07 + .29 * rise, .27 * (motion ? THREE.MathUtils.smoothstep(elapsed, 3, 5) : 1));
}
