import * as THREE from "../vendor/three.module.min.js";
import { BIRD_ASIDE, animateBirdNest, syncBirdNest } from "./bird-nest.js";
import { disposeObjectTree } from "./shared.js";

function oval(parent, color, x, y, z, width, height, depth) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial({ color }));
  mesh.position.set(x, y, z);
  mesh.scale.set(width, height, depth);
  parent.add(mesh);
  return mesh;
}

function makeBird(group, seed) {
  const magpie = seed % 4 === 0;
  const plumage = magpie ? "#182439" : ["#446b89", "#91553e", "#49736c"][seed % 3];
  oval(group, plumage, 0, .105, 0, .077, .087, .103);
  oval(group, magpie ? "#faf9f2" : "#ffdfac", 0, magpie ? .076 : .092, .042, .071, .073, .075);
  oval(group, magpie ? "#175260" : plumage, 0, .09, magpie ? -.19 : -.12, .043, .023, magpie ? .182 : .105).rotation.x = .3;
  const head = new THREE.Group();
  group.add(head);
  head.position.set(0, .198, .038);
  oval(head, plumage, 0, 0, 0, .074, .071, .073);
  oval(head, magpie ? "#303a46" : "#ffb549", 0, -.01, .075, .021, .015, .039);
  const wings = [];
  for (const sign of [-1, 1]) {
    if (!magpie) oval(head, "#fff4de", .046 * sign, -.008, .041, .028, .031, .026);
    oval(head, "#182333", .047 * sign, 0, .061, .012, .013, .012);
    oval(head, "#ffffff", .049 * sign, .005, .071, .004, .004, .004);
    oval(group, magpie ? "#383644" : "#d78736", .03 * sign, .012, .012, .012, .015, .036);
    const wing = new THREE.Group();
    wing.position.set(.056 * sign, .15, 0);
    group.add(wing);
    oval(wing, "#273c51", .029 * sign, -.051, -.026, .028, .061, .095).rotation.x = -.46;
    if (magpie) {
      oval(wing, "#faf9f2", .04 * sign, -.024, .008, .019, .038, .055).rotation.x = -.46;
      oval(wing, "#206381", .045 * sign, -.076, -.075, .014, .029, .078).rotation.x = -.46;
    } else oval(wing, "#ebcc9a", .053 * sign, -.053, -.019, .006, .009, .055).rotation.x = -.46;
    wings.push(wing);
  }
  return { head, wings, magpie };
}

function makeFeather(group) {
  oval(group, "#417aa2", 0, .015, 0, .155, .015, .046);
  oval(group, "#c0e0ed", -.024, .021, .015, .119, .012, .025);
  oval(group, "#fff3cd", -.028, .032, 0, .181, .007, .006);
  for (let i = -2; i <= 2; i++) {
    oval(group, "#284863", .041 * i, .027, -.019, .005, .005, .022).rotation.y = -.6;
  }
  const hit = new THREE.Mesh(new THREE.BoxGeometry(.43, .18, .19), new THREE.MeshBasicMaterial({ visible: false }));
  group.add(hit);
}

// One translucent mesh with a radial spectrum and soft edges.
function makeRainbow() {
  const colors = ["#a579ef", "#8175ea", "#70afff", "#6cdca1", "#ffeb70", "#ffb563", "#ff757c"];
  const segments = 80;
  const geometry = new THREE.RingGeometry(.84, 1, segments, colors.length - 1, .13, Math.PI - .26);
  const rgba = [];
  for (const [index, hex] of colors.entries()) {
    const color = new THREE.Color(hex);
    for (let i = 0; i <= segments; i++) {
      const edge = Math.min(1, i / 12, (segments - i) / 12, index, colors.length - 1 - index);
      rgba.push(color.r, color.g, color.b, edge);
    }
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(rgba, 4));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, toneMapped: false,
  }));
}

function syncRainbow(scene, data) {
  if (!data) {
    if (scene.rainbow) {
      scene.rainbow.removeFromParent();
      disposeObjectTree(scene.rainbow, scene.sharedMaterials);
      scene.rainbow = null;
    }
    return;
  }
  const arc = scene.rainbow ??= makeRainbow();
  if (!arc.parent) scene.skyFxGroup.add(arc);
  arc.userData.event = data;
  const { width, depth, baseZ } = scene.bounds;
  const radius = Math.max(2, Math.min(3.5, width * .39));
  arc.position.set(0, 0, baseZ - depth / 2 - 1.15);
  arc.scale.set(radius, radius * .58, 1);
}

// Each model lives in the window's local coordinates, including its cutaway.
export function syncWindowEvents(scene, room) {
  const events = room.events;
  syncRainbow(scene, events?.active?.find(event => event.kind === "rainbow"));
  scene.windowEvents ??= new Map();
  scene.eventClock = (room.event_time ?? Date.now() / 1000) - performance.now() / 1000;
  const keep = new Set();
  syncBirdNest(scene, room);
  for (const data of [...(events?.active ?? []), ...(events?.traces ?? [])]) {
    if (data.kind !== "bird" && data.kind !== "feather") continue;
    const window = scene.openingGroups.get(data.target);
    if (!window?.interiorSign) continue;
    const key = data.kind + data.id;
    keep.add(key);
    // It moves aside for a nest at the same window.
    const aside = data.kind === "bird" && events.nest?.target === data.target ? BIRD_ASIDE : 0;
    const existing = scene.windowEvents.get(key);
    if (existing) {
      existing.data = data;
      existing.group.position.x = (data.offset?.[0] ?? 0) + aside;
      continue;
    }
    const group = new THREE.Group();
    window.group.add(group);
    const { interiorSign: sign, sillH } = window;
    const feather = data.kind === "feather";
    group.position.set((data.offset?.[0] ?? 0) + aside, sillH + .019, sign * (feather ? .091 : -.096));
    group.rotation.y = sign < 0 ? Math.PI : 0;
    const model = feather ? makeFeather(group) : makeBird(group, data.seed);
    scene._tagPick(group, { type: data.kind, id: data.id, roomId: data.room, openingId: data.target });
    scene.windowEvents.set(key, { data, group, sign, sillH, ...model });
  }
  for (const [key, item] of scene.windowEvents) {
    if (keep.has(key)) continue;
    item.group.removeFromParent();
    disposeObjectTree(item.group, scene.sharedMaterials);
    scene.windowEvents.delete(key);
  }
}

export function animateWindowEvents(scene, now, motion) {
  animateBirdNest(scene, now, motion);
  if (scene.rainbow) {
    const arc = scene.rainbow;
    const { started, ends } = arc.userData.event;
    const time = scene.eventClock + now / 1000;
    const fade = Math.min(1, (time - started) / 5, (ends - time) / 5);
    arc.visible = time >= started && time < ends && Math.cos(scene.theta) > .35;
    arc.material.opacity = .43 * (motion ? Math.max(0, fade) : 1);
  }
  for (const { data, group, sign, sillH, head, wings } of scene.windowEvents?.values() ?? []) {
    const time = scene.eventClock + now / 1000;
    group.visible = group.parent.scale.y > .95 && time < (head ? data.ends : data.expires);
    if (!head || !group.visible) continue;
    const elapsed = time - data.started;
    const departure = Math.max(0, 1 - (data.ends - time) / 3);
    const flight = motion ? Math.min(1, Math.max(0, (data.transition - time) / 5, departure)) : 0;
    const phase = motion ? elapsed + data.seed % 17 : 0;
    group.position.y = sillH + .019 + flight * flight * .92;
    group.position.z = -sign * (.096 + flight * 1.25);
    group.rotation.y = (sign < 0 ? Math.PI : 0) + (motion && departure ? .6 + (Math.PI - .6) * Math.min(1, departure * 6) : .6);
    head.rotation.y = Math.sin(phase * 1.7) * .65;
    head.rotation.x = .12 + Math.sin(phase * 2.8) * .16;
    wings[0].rotation.z = -Math.min(1, flight * 8) * (1.4 + Math.sin(phase * 24));
    wings[1].rotation.z = -wings[0].rotation.z;
  }
}
