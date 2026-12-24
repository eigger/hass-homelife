// The nest outside a window and the chick's first flight (NEST-01). Everything here is drawing only.
//
// Where the nest sits is worked out in one place (nestPlace), from the window alone, so a yard of
// its own can take it over later. It is up on the outer sill, out of reach of the mower and the cat.

import * as THREE from "../vendor/three.module.min.js";
import { disposeObjectTree } from "./shared.js";

export const NEST_STAGES = ["building", "eggs", "chicks", "ready", "empty"];
// A visiting bird moves this far aside at the window that holds the nest.
export const BIRD_ASIDE = -0.09;
// The last seconds of the flight scene, in which the chick is in the air.
export const FLIGHT_SECONDS = 6;

/** Where the nest is in its window's own coordinates: beside the spot a visiting bird takes. */
export function nestPlace({ interiorSign, sillH }) {
  return { x: 0.12, y: sillH + 0.019, z: -interiorSign * 0.115 };
}

/**
 * The fledgling `left` seconds before the flight scene ends: flapping on the rim, a hop, then away across the window.
 * `flight` runs 0..1 over the last seconds; without motion it stays where it is until it is gone.
 */
export function fledgePose(elapsed, left, motion, out = {}) {
  const flight = motion ? Math.max(0, Math.min(1, 1 - left / FLIGHT_SECONDS)) : 0;
  const practising = motion && !flight && elapsed % 7 > 5;
  out.flight = flight;
  out.lift = flight * flight * 0.6 + (practising ? Math.abs(Math.sin(elapsed * 9)) * 0.03 : 0);
  out.away = flight * 0.8;
  out.wing = flight ? 1.1 + Math.sin(elapsed * 24) * 0.7 : practising ? 0.5 + Math.sin(elapsed * 20) * 0.4 : 0;
  return out;
}

function ball(parent, color, x, y, z, width, height = width, depth = width) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 7), new THREE.MeshStandardMaterial({ color }));
  mesh.position.set(x, y, z);
  mesh.scale.set(width, height, depth);
  parent.add(mesh);
  return mesh;
}

// A small round bird, its face towards +z.
function makeChick(parent, color, size) {
  const group = new THREE.Group();
  group.scale.setScalar(size);
  parent.add(group);
  ball(group, color, 0, 0.045, 0, 0.042, 0.045, 0.048);
  const head = new THREE.Group();
  head.position.set(0, 0.098, 0.016);
  group.add(head);
  ball(head, color, 0, 0, 0, 0.034);
  ball(head, "#ffb549", 0, -0.006, 0.036, 0.012, 0.009, 0.019);
  for (const sign of [-1, 1]) ball(head, "#182333", 0.022 * sign, 0.007, 0.026, 0.006);
  const wings = [-1, 1].map((sign) => {
    const wing = new THREE.Group();
    wing.position.set(0.036 * sign, 0.062, 0);
    group.add(wing);
    ball(wing, "#6d5846", 0.012 * sign, -0.018, -0.008, 0.012, 0.028, 0.036);
    return wing;
  });
  return { group, head, wings };
}

function makeNest(group, stage) {
  const twigs = ["#8a6436", "#a57c45", "#6f4f2c"];
  // Half woven while it is being built.
  const rings = stage === "building" ? 2 : 3;
  for (let ring = 0; ring < rings; ring++) {
    const arc = stage === "building" && ring === 1 ? Math.PI * 1.2 : Math.PI * 2;
    const twig = new THREE.Mesh(
      new THREE.TorusGeometry(0.078 - ring * 0.006, 0.017, 6, 18, arc),
      new THREE.MeshStandardMaterial({ color: twigs[ring] })
    );
    twig.rotation.set(Math.PI / 2, 0, ring * 2.1);
    twig.position.y = 0.014 + ring * 0.018;
    group.add(twig);
  }
  ball(group, "#c9a96a", 0, 0.008, 0, 0.066, 0.01, 0.066);
}

function fill(group, stage, seed) {
  makeNest(group, stage);
  const chicks = [];
  if (stage === "eggs") {
    for (const [x, z] of [[-0.028, 0], [0.026, 0.012], [0.004, -0.028]]) {
      ball(group, "#bfe3e0", x, 0.038, z, 0.022, 0.028, 0.022);
    }
  }
  if (stage === "chicks") {
    for (const [x, z] of [[-0.033, 0], [0.033, 0.006], [0, -0.028]]) {
      const chick = makeChick(group, "#c9b39a", 0.7);
      chick.group.position.set(x, 0.014, z);
      chicks.push(chick);
    }
  }
  if (stage === "ready") {
    const chick = makeChick(group, fledglingColor(seed), 1);
    chick.group.position.set(0, 0.048, 0.02);
    chicks.push(chick);
  }
  // Easier to tap than the twigs.
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.17, 0.2), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = 0.07;
  group.add(hit);
  return chicks;
}

const fledglingColor = (seed) => ["#5d86a3", "#a8694d", "#5d8c82"][seed % 3];

function remove(renderer, item) {
  if (!item) return;
  item.group.removeFromParent();
  disposeObjectTree(item.group, renderer.sharedMaterials);
}

function mount(renderer, data, roomId, targetId) {
  const window = renderer.openingGroups.get(targetId);
  if (!window?.interiorSign) return null;
  const group = new THREE.Group();
  const place = nestPlace(window);
  group.position.set(place.x, place.y, place.z);
  // Small enough to stay clear of the curtain's tie.
  group.scale.setScalar(0.85);
  // Facing out of the window, turned a little towards the room's view of it.
  group.rotation.y = window.interiorSign < 0 ? Math.PI : 0;
  window.group.add(group);
  renderer._tagPick(group, { type: "nest", id: data.id, roomId, openingId: targetId });
  return { group, window, place };
}

// Match the window to the snapshot: after the house is built and whenever the live state changes.
export function syncBirdNest(renderer, room) {
  const events = room?.events;
  const data = events?.nest;
  let nest = renderer.birdNest;
  const key = data ? `${data.target}/${data.stage}/${data.seed}` : "";
  if (nest && (nest.key !== key || nest.group.parent !== renderer.openingGroups.get(data.target)?.group)) {
    remove(renderer, nest);
    nest = renderer.birdNest = null;
  }
  if (data && !nest && NEST_STAGES.includes(data.stage)) {
    const mounted = mount(renderer, { id: "nest" }, data.room, data.target);
    if (mounted) {
      renderer.birdNest = { ...mounted, key, stage: data.stage, chicks: fill(mounted.group, data.stage, data.seed) };
    }
  }

  // The chick that is leaving; its nest is already drawn empty.
  const scene = events?.active?.find((event) => event.kind === "fledge");
  let flyer = renderer.fledgling;
  if (flyer && (!scene || flyer.id !== scene.id || flyer.group.parent !== renderer.openingGroups.get(scene.target)?.group)) {
    remove(renderer, flyer);
    flyer = renderer.fledgling = null;
  }
  if (!scene) return;
  if (!flyer) {
    const mounted = mount(renderer, scene, scene.room, scene.target);
    if (!mounted) return;
    const chick = makeChick(mounted.group, fledglingColor(data?.seed ?? 0), 1);
    chick.group.position.set(0, 0.048, 0.02);
    flyer = renderer.fledgling = { id: scene.id, ...mounted, ...chick, chick: chick.group, group: mounted.group, pose: {} };
  }
  flyer.data = scene;
}

// Called from the render loop in both the animated and the still branch.
export function animateBirdNest(renderer, nowMs, motion) {
  const time = renderer.eventClock + nowMs / 1000;
  const nest = renderer.birdNest;
  if (nest) {
    nest.group.visible = nest.group.parent.scale.y > 0.95;
    for (const [i, chick] of nest.chicks.entries()) {
      // Chicks bob for food; a ready one looks about and tries its wings.
      const beat = time * (nest.stage === "chicks" ? 5 : 1.3) + i * 2.1;
      chick.head.rotation.x = motion && nest.stage === "chicks" ? -0.35 + Math.sin(beat) * 0.3 : 0;
      chick.head.rotation.y = motion && nest.stage === "ready" ? Math.sin(beat) * 0.7 : 0;
      const flap = motion && nest.stage === "ready" && time % 11 > 9.5 ? 0.6 + Math.sin(time * 20) * 0.4 : 0;
      chick.wings[0].rotation.z = -flap;
      chick.wings[1].rotation.z = flap;
    }
  }
  const flyer = renderer.fledgling;
  if (!flyer) return;
  const { data, window, place } = flyer;
  flyer.group.visible = flyer.group.parent.scale.y > 0.95 && time < data.ends;
  if (!flyer.group.visible) return;
  const { flight, lift, away, wing } = fledgePose(time - data.started, data.ends - time, motion, flyer.pose);
  flyer.group.position.set(place.x - flight * 0.34, place.y + lift, place.z - window.interiorSign * away);
  flyer.chick.rotation.y = -flight * 0.5;
  flyer.head.rotation.y = motion && !flight ? Math.sin(time * 1.8) * 0.6 : 0;
  flyer.wings[0].rotation.z = -wing;
  flyer.wings[1].rotation.z = wing;
}
