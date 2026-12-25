import * as THREE from "../vendor/three.module.min.js";
import { leanToward, reachArm } from "./arm-ik.js";
import { attachProp } from "./character-rig.js";
import { beatAt } from "./pose-table.js";
import { stepSeconds } from "./step-clock.js";

// All positions below are in resident units unless a model contact supplies the frame.
const target = new THREE.Vector3(), point = new THREE.Vector3(), offset = new THREE.Vector3();
const cycle = { beats: [["work", 6]] };
export function workTime(time, phase) {
  return beatAt(cycle, time, phase).u * 6;
}
export function ramp(t, start, end) {
  const u = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return u * u * (3 - 2 * u);
}
export const pulse = (t, a, b, c, d) => ramp(t, a, b) - ramp(t, c, d);

function local(rig, node, at) {
  return rig.root.worldToLocal(node.localToWorld(point.fromArray(at)));
}

function reach(rig, hand, node, at) {
  reachArm(rig, hand, node.localToWorld(target.fromArray(at)));
}

// Move a tool by its tip. Never read the last frame's tool pose as an IK target.
function tipAt(tool, position) {
  offset.fromArray(tool.userData.contacts.tip).multiply(tool.scale).applyQuaternion(tool.quaternion);
  tool.position.copy(position).sub(offset);
}

function brush(rig, t, teeth) {
  const { prop, head, root } = rig;
  const use = pulse(t, 0, 0.7, 4, 4.8);
  const wave = Math.sin(t * (teeth ? 12 : 5));
  if (prop.parent !== root) attachProp(rig, prop);
  if (teeth) {
    rig.spine.rotation.x = 0.04;
    head.rotation.x = 0;
    head.rotation.y *= 0.25;
    local(rig, head, head.userData.contacts.mouth);
    point.x += 0.018 * wave;
    prop.rotation.set(-0.32, 0, 0.92, "YXZ");
  } else {
    const close = pulse(t, 0, 0.5, 1, 1.6);
    rig.spine.rotation.x = 0.26 * close;
    head.rotation.set(0.06, -0.14 * use, 0.08 * use);
    point.set(0.097, 0.35 + 0.021 * wave, 0.022);
    prop.rotation.set(-0.18, 0, 0.29);
  }
  target.set(teeth ? 0.024 : 0.066, teeth ? 0.247 : 0.266, 0.066).lerp(point, use);
  tipAt(prop, target);
  const handle = prop.userData.contacts.handle;
  reach(rig, 1, prop, handle);
  root.worldToLocal(rig.hands[1].getWorldPosition(target));
  prop.position.add(target.sub(local(rig, prop, handle)));
}

function scatter(rig, t, x, y, z) {
  if (!rig.drops) return;
  rig.drops.visible = true;
  rig.drops.position.set(x, y, z);
  for (let i = 0; i < rig.drops.children.length; i++) {
    const u = (t * 2.6 + i / 6) % 1;
    const drop = rig.drops.children[i];
    drop.position.set((i % 2 ? 1 : -1) * (0.024 + 0.065 * u), 0.044 * u - 0.124 * u * u, 0.025 * u);
    drop.scale.setScalar(1 - u * u);
  }
}

// A point of a station's contact, in the resident's frame.
function atStation(rig, furniture, contact, out) {
  if (Array.isArray(contact)) return out.copy(local(rig, furniture, contact));
  return out.copy(local(rig, contact.model, contact.at));
}
const spot = new THREE.Vector3();

function hands(rig, hand, at, maxLean) {
  rig.root.localToWorld(at);
  leanToward(rig, hand, at, maxLean);
  reachArm(rig, hand, at);
}

// Water in cupped hands from the basin to the face, then the hands shaken off over it.
function splash(rig, furniture, basin, t) {
  const up = pulse(t, 0.8, 1.65, 2.65, 3.45) + pulse(t, 3.65, 4.3, 4.65, 5.2);
  const shake = pulse(t, 5, 5.3, 5.7, 6) * Math.sin(t * 22);
  atStation(rig, furniture, basin, spot);
  rig.spine.rotation.x = 0.5 - 0.18 * up;
  rig.head.rotation.x = 0.3 + 0.2 * up;
  local(rig, rig.head, rig.head.userData.contacts.mouth);
  const face = point.clone();
  if (up > 0.75 || t > 5.1) scatter(rig, t, spot.x, up > 0.75 ? face.y : spot.y + 0.01, spot.z);
  for (let hand = 0; hand < 2; hand++) {
    const side = hand ? 1 : -1;
    target.set(spot.x + side * (0.022 + 0.012 * shake), spot.y + 0.012 + 0.014 * shake, spot.z - 0.01);
    target.lerp(point.set(side * 0.039, face.y + 0.019, face.z + 0.034), up);
    reachArm(rig, hand, rig.root.localToWorld(target));
  }
}

// Both hands rubbed together under the running water.
function rubHands(rig, furniture, basin, t) {
  atStation(rig, furniture, basin, spot);
  rig.spine.rotation.x = 0.46;
  rig.head.rotation.x = 0.2;
  for (let hand = 0; hand < 2; hand++) {
    const side = hand ? 1 : -1;
    target.set(spot.x + side * 0.017, spot.y + 0.02 + side * 0.006 * Math.sin(t * 9),
      spot.z - 0.008 + side * 0.012 * Math.cos(t * 9));
    reachArm(rig, hand, rig.root.localToWorld(target));
  }
}

function fry(rig, furniture, hob, t) {
  const { prop } = rig;
  const { utensil, steam, bubbles, food, contacts } = prop.userData;
  const stir = pulse(t, 0, 0.25, 2.1, 2.6);
  const flip = pulse(t, 2.25, 2.95, 3, 3.7);
  const taste = pulse(t, 3.55, 4.6, 4.9, 6);
  rig.head.rotation.x = 0.19 + 0.12 * taste;
  rig.head.rotation.y *= 1 - taste;
  // The pan's bottom rests on the zone and leaves it only to be tossed: low, and away from the face.
  atStation(rig, furniture, hob, prop.position);
  prop.position.y += 0.019 + 0.02 * flip;
  prop.position.z -= 0.015 * flip;
  prop.rotation.set(-0.22 * flip, 0.34, 0);
  rig.root.updateMatrixWorld(true);
  prop.localToWorld(target.fromArray(contacts.handle));
  leanToward(rig, 0, target, 0.5);
  reachArm(rig, 0, target);
  bubbles.visible = steam.visible = stir > 0;
  bubbles.position.y = 0.01 * Math.sin(11 * t);
  steam.position.y = 0.026 * (t % 1);
  food.position.y = 0.035 * flip;
  food.rotation.x = Math.PI * 2 * ramp(t, 2.5, 3.5);
  utensil.visible = true;
  utensil.userData.bite.visible = t > 3.8 && t < 4.7;
  prop.worldToLocal(rig.head.localToWorld(point.fromArray(rig.head.userData.contacts.mouth)));
  utensil.position.set(0.027 * stir * Math.cos(6 * t) + 0.04 * flip,
    0.055 + 0.024 * flip, 0.025 * stir * Math.sin(6 * t) - 0.065 * flip).lerp(point, taste);
  utensil.rotation.set(0, 0.52 - 0.75 * taste, -0.55 * taste, "YXZ");
  reach(rig, 1, utensil, utensil.userData.contacts.grip);
}

// A fruit taken out of the basket, turned over to look at, and put back.
function pickFruit(rig, furniture, basket, t) {
  const { prop } = rig;
  const out = pulse(t, 1.2, 2.2, 3.9, 5);
  atStation(rig, furniture, basket, spot);
  prop.position.copy(spot).lerp(point.set(0.02, 0.235, 0.1), out);
  prop.position.y += 0.04 * Math.sin(Math.PI * out);
  prop.rotation.set(0, out * Math.sin(t * 2.4), 0);
  rig.head.rotation.x = 0.24 - 0.1 * out;
  rig.spine.rotation.x = 0.08;
  target.set(0.085, 0.17, 0.06).lerp(point.set(prop.position.x + 0.04, prop.position.y - 0.008, prop.position.z - 0.02),
    pulse(t, 0.3, 1.2, 5, 5.7));
  hands(rig, 1, target, 0.45);
  target.set(spot.x - 0.075, spot.y - 0.02, spot.z - 0.03);
  hands(rig, 0, target, 0.45);
}

// The hand stays on its socket. Fit the visible length of the wooden tool
// between that socket and the food, including on a raised appliance stand.
const upAxis = new THREE.Vector3(0, 1, 0);
function span(rig, shaft, end, length) {
  const start = shaft.parent.worldToLocal(rig.hands[1].getWorldPosition(offset));
  shaft.position.copy(start);
  if (length) shaft.position.lerp(end, 0.5);
  target.subVectors(end, start);
  shaft.scale.y = target.length() / (length || 1);
  shaft.quaternion.setFromUnitVectors(upAxis, target.normalize());
}

function scoop(rig, cooker, t) {
  const { prop } = rig;
  const { paddle } = prop.userData;
  const dip = pulse(t, 0.9, 2, 2.45, 3.65);
  const { contacts } = prop.userData;
  const rest = ramp(t, 6, 6.6);
  cooker.lid.rotation.x = -1.25 * pulse(t, 0, 0.95, 4.6, 5.65);
  prop.position.set(-0.034 * (1 - rest), 0.195, 0.12);
  holdMeal(rig, t, 6);
  reach(rig, 0, prop, contacts.support);
  paddle.visible = t < 6;
  prop.worldToLocal(cooker.pot.localToWorld(point.fromArray(cooker.source)));
  target.set(0, 0.063, 0).lerp(point, dip);
  target.y += 0.06 * Math.sin(Math.PI * dip);
  paddle.rotation.set(0.5 * dip, 0, 0.83 - 0.71 * dip);
  tipAt(paddle, target);
  // The paddle is put away once the lid is shut, and the hand takes the other side of the bowl.
  paddle.localToWorld(free.fromArray(paddle.userData.contacts.grip));
  rig.root.worldToLocal(free);
  if (rest > 0) free.lerp(local(rig, prop, contacts.carry), rest);
  reachArm(rig, 1, rig.root.localToWorld(target.copy(free)));
  span(rig, paddle.userData.shaft, point.fromArray(paddle.userData.contacts.tip), 0.09);
}

// One hand on the drawer's handle: a step up to it, then back as it slides out. `open` is 0 to 1.
// Returns the handle in the resident's frame.
function pullDrawer(rig, fridge, open) {
  fridge.drawer.position.z = fridge.slide * open;
  rig.pelvis.position.z = 0.115 * (1 - open);
  rig.root.updateMatrixWorld(true);
  return target.copy(local(rig, fridge.drawer, fridge.handle));
}
const knob = new THREE.Vector3(), free = new THREE.Vector3();
// Where the tongs are tuned for the box to lie, to the right of the resident.
const BOX_ASIDE = 0.088;

// What is in the bowl or on the plate once the work is done: held in both hands, with a look at it
// and a little shake to settle it now and then. `since` is when the work ended.
function holdMeal(rig, t, since) {
  const rest = ramp(t, since, since + 0.6);
  const beat = Math.max(0, t - since) % 7;
  const look = pulse(beat, 2.6, 3.4, 4.8, 5.6);
  const shake = pulse(beat, 3.4, 3.6, 4.4, 4.6) * Math.sin(beat * 16);
  rig.prop.position.y += 0.012 * look;
  rig.prop.rotation.z = 0.05 * shake;
  rig.head.rotation.x += 0.1 * look * rest;
  return rest;
}

// The drawer pulled out, tongs into the box of kimchi and back over the bowl, the drawer pushed shut.
// Once: after that the bowl is held in both hands.
function takeKimchi(rig, fridge, t) {
  const { prop } = rig;
  const { tongs, topping, contacts } = prop.userData;
  const open = pulse(t, 0.45, 1.25, 4.9, 5.8);
  knob.copy(pullDrawer(rig, fridge, open));
  const dip = pulse(t, 1.85, 2.4, 2.6, 3.4);
  const rest = ramp(t, 5.8, 6.4);
  // A step up to the box while the tongs are out, so that they reach it with a straight back. How
  // far to the side the box lies depends on how wide the refrigerator is drawn.
  const use = pulse(t, 1.3, 1.85, 4.35, 4.9);
  rig.pelvis.position.z += 0.052 * use;
  rig.root.updateMatrixWorld(true);
  const aside = (local(rig, fridge.drawer, fridge.source).x - BOX_ASIDE) * use;
  rig.pelvis.position.x = aside;
  rig.root.updateMatrixWorld(true);
  rig.spine.rotation.x = 0.06;
  // High enough to clear the top of the drawer's front, which it is held over.
  prop.position.set(-0.044 * (1 - rest) + aside, 0.213, 0.11 + 0.012 * use + 0.014 * rest + rig.pelvis.position.z);
  holdMeal(rig, t, 5.8);
  topping.visible = t > 3.4;
  tongs.visible = t >= 1.85 && t < 4.35;
  prop.worldToLocal(fridge.drawer.localToWorld(point.fromArray(fridge.source)));
  target.set(0.016, 0.048, -0.008).lerp(point, dip);
  target.y += 0.02 * Math.sin(Math.PI * dip);
  // The handles lean to the right hand.
  tongs.rotation.set(-1.15 - 0.05 * dip, 0, -0.6 + 0.5 * dip);
  tongs.userData.bite.visible = t > 2.45 && t < 3.4;
  tipAt(tongs, target);
  // The right hand: the handle, the tongs, the handle, then the bowl.
  tongs.localToWorld(free.fromArray(tongs.userData.contacts.grip));
  rig.root.worldToLocal(free);
  const tool = pulse(t, 1.3, 1.85, 4.35, 4.9);
  const handle = pulse(t, 0, 0.4, 5.8, 6.4);
  // The lean is what the handle or the tongs need, taken on as the hand goes to them. The place it
  // waits at is behind the shoulder, where leaning takes it farther away and would fold the spine.
  const stood = rig.spine.rotation.x;
  const leanFor = (to) => {
    leanToward(rig, 1, rig.root.localToWorld(target.copy(to)), 0.5);
    const lean = rig.spine.rotation.x - stood;
    rig.spine.rotation.x = stood;
    return lean;
  };
  const toHandle = handle > 0 && tool < 1 ? leanFor(knob) : 0;
  const toTongs = tool > 0 ? leanFor(free) : 0;
  rig.spine.rotation.x = stood + toHandle * handle * (1 - tool) + toTongs * tool;
  target.set(0.1, 0.15, 0.06).lerp(knob, handle).lerp(free, tool);
  if (rest > 0) target.lerp(local(rig, prop, contacts.carry), rest);
  reachArm(rig, 1, rig.root.localToWorld(target));
  reach(rig, 0, prop, contacts.support);
}

// A box of kimchi under the left arm while the right hand pulls, then both let it down into the
// drawer and it is pushed shut; the next box follows. A still picture has it over the open drawer.
export function storeKimchi(rig, furniture, motion, time, phase) {
  const fridge = furniture.userData.contacts?.kimchi_fridge;
  const { prop } = rig;
  if (!fridge || !prop) return false;
  const t = motion ? workTime(time, phase) : 2.2;
  furniture.userData.working = true;
  if (prop.parent !== rig.root) attachProp(rig, prop);
  prop.rotation.set(0, 0, 0);
  knob.copy(pullDrawer(rig, fridge, pulse(t, 0.55, 1.35, 4, 4.9)));
  const both = pulse(t, 1.35, 1.8, 3.1, 3.5), down = ramp(t, 1.9, 2.8);
  prop.visible = t < 5 || t > 5.75;
  prop.scale.setScalar(t > 5.5 ? ramp(t, 5.75, 6) || 1e-3 : 1);
  free.set(-0.05, 0.165, 0.09 + rig.pelvis.position.z).lerp(point.set(-0.02, 0.2, 0.115), both * (1 - down));
  prop.position.copy(free).lerp(local(rig, fridge.drawer, fridge.slot), down);
  prop.position.y += 0.05 * Math.sin(Math.PI * down);
  // Once in the drawer it slides in with it, until it is out of sight.
  if (t > 5.5) prop.position.copy(free);
  rig.spine.rotation.x = 0.06 + 0.34 * down * (1 - ramp(t, 3, 3.6));
  rig.head.rotation.x = 0.16 + 0.12 * both - 0.3 * pulse(t, 4.9, 5.2, 5.6, 6);
  for (let hand = 0; hand < 2; hand++) {
    const held = hand ? both : 1 - pulse(t, 3.1, 3.5, 5.75, 6);
    target.set(hand ? 0.1 : -0.1, 0.15, 0.06 + rig.pelvis.position.z);
    if (hand) target.lerp(knob, pulse(t, 0.1, 0.5, 1.35, 1.7) + pulse(t, 3.5, 3.95, 4.9, 5.3));
    target.lerp(local(rig, prop, [hand ? 0.045 : -0.045, 0.045, 0]), held);
    rig.root.localToWorld(target);
    leanToward(rig, hand, target, 0.5);
    reachArm(rig, hand, target);
  }
  return true;
}

function heat(rig, oven, t) {
  const { prop } = rig;
  const inside = pulse(t, 0.41, 1.08, 4.55, 5.47);
  const press = pulse(t, 1.7, 2.1, 2.3, 2.7);
  oven.key.position.z = oven.button[2] - 0.01 - 0.009 * press;
  oven.door.rotation.y = -1.38 * (pulse(t, 0, 0.45, 1.15, 1.7) + pulse(t, 3.95, 4.5, 5.6, 6));
  oven.light.visible = t >= 2.1 && t < 3.95;
  oven.tray.visible = oven.door.rotation.y < -0.62;
  oven.tray.position.z = oven.slot[2] + 0.025 * (1 - inside);
  prop.position.set(0, 0.208, 0.123).lerp(local(rig, oven.model, oven.slot), inside);
  // Lift alongside the cheek before sliding the dish over the sill.
  const arc = Math.sin(Math.PI * inside);
  prop.position.x += (rig.workTurn > 0 ? -1 : 1) * 0.076 * arc;
  prop.position.y += 0.023 * arc;
  const cloth = prop.userData.cloth;
  cloth.visible = t > 4.5 && t < 6;
  cloth.position.set(0, -0.016, -0.008);
  cloth.scale.setScalar(pulse(t, 4.5, 4.8, 5.75, 6));
  prop.visible = inside < 1 || t < 1.45 || t > 4.2;
  const hold = 1 - pulse(t, 1.15, 1.7, 3.95, 4.5);
  rig.head.rotation.x = 0.12 - 0.21 * inside;
  prop.rotation.z = 0;
  holdMeal(rig, t, 6);
  for (let hand = 0; hand < 2; hand++) {
    target.set(hand ? 0.079 : -0.079, 0.16, 0.04).lerp(
      local(rig, prop, hand ? prop.userData.contacts.carry : prop.userData.contacts.support), hold);
    const button = local(rig, oven.model, oven.button);
    if (hand === Number(button.x > 0)) target.lerp(button, press);
    reachArm(rig, hand, rig.root.localToWorld(target));
  }
}

function toastBread(rig, furniture, toaster, toast, t) {
  const { prop } = rig;
  const { handFood, cloth, contacts, tongs } = prop.userData;
  const pop = pulse(t, 1.35, 1.95, 5.5, 6);
  const pick = pulse(t, 2, 2.65, 3.45, 4.3);
  toast.visible = t < 2.8;
  toast.position.y = toast.userData.restY + 0.087 * pop;
  const rest = ramp(t, 6, 6.6);
  prop.position.set(-0.024 * (1 - rest), 0.185, 0.125);
  holdMeal(rig, t, 6);
  reach(rig, 0, prop, contacts.support);
  cloth.visible = t >= 4.45 && t < 6;
  cloth.position.set(0, -0.016, -0.008);
  cloth.scale.setScalar(pulse(t, 4.45, 4.75, 5.75, 6));
  handFood.visible = t >= 2.8;
  const transfer = ramp(t, 2.8, 4.35);
  prop.worldToLocal(toast.getWorldPosition(point));
  handFood.position.set(0, 0, 0).lerp(point, 1 - transfer);
  handFood.rotation.x = 1.57 * (1 - transfer);
  handFood.scale.setScalar(1);
  target.set(0.084, 0.173, 0.075).lerp(local(rig, handFood, handFood.userData.contacts.grip), pick);
  // The lever pressed down, and the toast comes up.
  target.lerp(local(rig, toaster.model, toaster.lever), pulse(t, 0.2, 0.8, 1.25, 1.7));
  if (rest > 0) target.lerp(local(rig, prop, contacts.carry), rest);
  hands(rig, 1, target, 0.4);
  tongs.visible = t > 2 && t < 4.45;
  if (tongs.visible) {
    prop.worldToLocal(handFood.localToWorld(point.fromArray(handFood.userData.contacts.grip)));
    target.set(0.11, 0.075, -0.043).lerp(point, pulse(t, 2, 2.65, 4.25, 4.45));
    span(rig, tongs, point.copy(target));
  }
}

function peek(rig, fridge, t, beside) {
  const open = pulse(t, 0.3, 1.45, 4.5, 5.7);
  // Only looking (MOT-11): what was taken out goes back before the door shuts.
  const browse = rig.prop.userData.browse;
  const take = browse ? pulse(t, 2.55, 3.45, 3.6, 4.5) : ramp(t, 2.55, 3.65);
  fridge.door.rotation.y = -0.81 * open;
  // From beside the door the face turns in to what is on the shelf.
  const { x, z } = local(rig, fridge.door, fridge.inside);
  const toShelf = beside ? Math.max(-0.7, Math.min(0.7, Math.atan2(x, z))) : 0;
  rig.head.rotation.set(0.09 + 0.2 * open, (toShelf - (rig.workTurn ?? 0)) * open, 0);
  const handle = local(rig, fridge.door, fridge.handle);
  target.set(-0.14, 0.225, 0.036).lerp(handle,
    pulse(t, 0, 0.3, 5.7, 6) - pulse(t, 1.45, 1.95, 4, 4.5));
  rig.root.localToWorld(target);
  rig.spine.rotation.x = 0.1 + 0.19 * pulse(t, 1, 1.6, 2.6, 3.6);
  leanToward(rig, 0, target, 0.19);
  reachArm(rig, 0, target);
  const fruit = rig.prop;
  // On its shelf it is there until the door has all but shut.
  fruit.visible = t > 1.35 && t < (browse ? 5.4 : 5.96);
  fruit.scale.setScalar(browse ? 1 : pulse(t, 1.35, 1.65, 5.7, 5.96));
  fruit.position.set(0.088, 0.196, 0.094).lerp(local(rig, fridge.door, fridge.inside), 1 - take);
  fruit.position.y += 0.035 * Math.sin(Math.PI * take);
  target.set(0.08, 0.157, 0.036).lerp(local(rig, fruit, fruit.userData.contacts.fruitGrip),
    browse ? pulse(t, 1.65, 2.55, 4.5, 5.1) : pulse(t, 1.65, 2.55, 5.72, 6));
  reachArm(rig, 1, rig.root.localToWorld(target));
}

function washPlate(rig, furniture, contacts, t) {
  const { prop } = rig;
  const { sponge } = prop.userData;
  const marks = prop.userData.contacts;
  const scrub = pulse(t, 0, 0.4, 2.4, 2.85);
  const rinse = pulse(t, 2.8, 3.35, 3.9, 4.5);
  const put = pulse(t, 4.15, 5, 5.55, 6);
  // In the sink, lifted under the tap to rinse, then onto the drainer.
  atStation(rig, furniture, contacts.sink, spot);
  if (rinse > 0.5) scatter(rig, t, spot.x, spot.y + 0.05, spot.z);
  prop.position.copy(spot);
  prop.position.y += 0.014 + 0.032 * rinse;
  prop.position.lerp(local(rig, furniture, contacts.drainer), put);
  prop.position.y += 0.05 * Math.sin(Math.PI * put);
  prop.rotation.x = (0.12 + 0.6 * rinse) * (1 - put);
  sponge.position.set(0.02 + 0.017 * Math.cos(t * 10) * scrub, 0.025,
    -0.055 + 0.012 * Math.sin(t * 10) * scrub);
  // Left on the counter beside the sink while the plate is rinsed.
  const release = pulse(t, 2.5, 2.95, 5.7, 6);
  prop.worldToLocal(rig.root.localToWorld(point.set(spot.x + 0.1, spot.y + 0.012, spot.z - 0.035)));
  sponge.position.lerp(point, release);
  rig.spine.rotation.x = 0.22;
  rig.head.rotation.x = 0.24;
  rig.root.updateMatrixWorld(true);
  sponge.localToWorld(target.fromArray(marks.scrub));
  leanToward(rig, 1, target, 0.55);
  reachArm(rig, 1, target);
  target.set(-0.08, 0.168, 0.06).lerp(local(rig, prop, marks.support), 1 - pulse(t, 4.8, 5.25, 5.45, 5.95));
  hands(rig, 0, target, 0.55);
}

// Mori and the robot have no arms for the tool; it still goes where the work is (MOT-11).
export function restOnStation(rig, furniture, activity) {
  const contacts = furniture.userData.contacts;
  const contact = activity === "wash_dishes" ? contacts.sink : contacts[rig.prop.userData.dish];
  const at = contact?.at ?? (Array.isArray(contact) ? contact : null);
  if (!at) return;
  rig.root.updateMatrixWorld(true);
  atStation(rig, furniture, contact, rig.prop.position);
  rig.prop.position.y += 0.019;
}

// Furniture owns its moving parts. Clear the previous frame even if the resident left.
export function resetStation(data) {
  const contacts = data?.contacts;
  if (contacts?.fridge) contacts.fridge.door.rotation.y = 0;
  if (contacts?.washer) {
    contacts.washer.door.rotation.y = 0;
    contacts.washer.pile.visible = false;
    for (const cloth of contacts.washer.pile.children) cloth.visible = true;
  }
  if (contacts?.dishes) {
    const { door, rack, plates } = contacts.dishes;
    door.rotation.x = 0;
    rack.visible = false;
    rack.position.z = contacts.dishes.in;
    for (const plate of plates) plate.visible = false;
  }
  if (contacts?.mailbox) {
    contacts.mailbox.door.rotation.y = 0;
    contacts.mailbox.letter.visible = false;
  }
  if (contacts?.battery) {
    contacts.battery.drawer.position.z = contacts.battery.in;
    contacts.battery.inside.visible = false;
    for (const cell of contacts.battery.cells) cell.visible = true;
  }
  if (contacts?.wardrobe) {
    for (const door of contacts.wardrobe.doors) door.rotation.y = 0;
    contacts.wardrobe.inside.visible = false;
    for (const shirt of contacts.wardrobe.outfits) shirt.visible = true;
  }
  contacts?.shade?.(data.shadeOpen ?? 0);
  if (contacts?.spare) contacts.spare.position.copy(contacts.home);
  if (contacts?.drawer) contacts.drawer.position.z = 0;
  // The next user of a rack or a canvas starts over.
  if (contacts?.rack) contacts.rack.worker = null;
  if (contacts?.canvas) contacts.canvas.worker = null;
  if (contacts?.rice_cooker) contacts.rice_cooker.lid.rotation.x = 0;
  if (contacts?.kimchi_fridge) contacts.kimchi_fridge.drawer.position.z = 0;
  if (contacts?.microwave) {
    contacts.microwave.door.rotation.y = 0;
    contacts.microwave.light.visible = contacts.microwave.tray.visible = false;
    contacts.microwave.key.position.z = contacts.microwave.button[2] - 0.01;
  }
}

// A door, a lid or a lever is worked once, counted from when the resident got there, unlike the six
// seconds that the other work repeats. Each value is the moment a still picture shows.
const ONCE = { rice_cooker: 1.9, kimchi_fridge: 2.4, microwave: 0, toaster: 1.9 };

// The clock of a meal being prepared, so that a redrawn house or a rebuilt resident goes on with it
// instead of opening the lid, the door or the drawer again.
export function mealClock(info) {
  const data = info?.group.userData.rig?.prop?.userData;
  return data?.since != null && !data.served
    ? { dish: data.dish, step: data.step, since: data.since, last: data.last, held: data.held } : null;
}
export function resumeMeal(rig, clock) {
  const data = rig?.prop?.userData;
  if (clock && data?.dish === clock.dish && !data.served) {
    const { step, since, last, held } = clock;
    // `resumed`: the one still picture drawn before the next moving frame shows the meal as it was.
    Object.assign(data, { step, since, last, held, resumed: true });
  }
}

export function poseWork(rig, activity, step, furniture, motion, time, phase) {
  const { prop } = rig;
  const data = prop?.userData;
  const contacts = furniture.userData.contacts;
  const once = activity === "cook" && !data?.served ? ONCE[data?.dish] : undefined;
  // The clock is the bowl's own: it lasts as long as the resident keeps the bowl, one meal.
  if (once !== undefined && motion) {
    if (data.held && data.since != null) data.since += time - data.last;
    data.held = false;
    data.last = time;
  }
  // A rebuilt resident is first drawn as the meal was left, not as the still picture: a greeting that
  // starts then keeps what that draw shows.
  const kept = once !== undefined && (data.held || data.resumed);
  if (once !== undefined) data.resumed = false;
  const t = once !== undefined ? stepSeconds(data, "cook", time, motion) ?? (kept ? data.last - data.since : once)
    : motion ? workTime(time, phase) : activity === "peek_fridge" ? 4 : 1.9;
  if ((activity === "wash" || activity === "toilet") && contacts.basin) {
    if (step === "face") splash(rig, furniture, contacts.basin, t);
    if (step === "hands") rubHands(rig, furniture, contacts.basin, t);
    if (step === "teeth" && data?.contacts?.handle) brush(rig, t, true);
  } else if (activity === "mirror" && contacts.mirror && (step ?? "brush") === "brush" && data?.contacts?.handle) {
    brush(rig, t, false);
  } else if (activity === "peek_fridge" && contacts.fridge && data?.contacts?.fruitGrip) {
    prop.rotation.set(0, 0, 0);
    furniture.userData.working = true;
    peek(rig, contacts.fridge, t, furniture.worldToLocal(rig.root.getWorldPosition(target)).x > 0.2);
  } else if (activity === "wash_dishes" && contacts.sink && data?.sponge) {
    prop.rotation.set(0, 0, 0);
    washPlate(rig, furniture, contacts, t);
  } else if (activity === "cook" && data?.dish && contacts[data.dish] && !data.served) {
    rig.spine.rotation.x = 0.04;
    rig.head.rotation.y -= (rig.workTurn ?? 0) * 0.55;
    prop.visible = true;
    prop.rotation.set(0, 0, 0);
    furniture.userData.working = true;
    for (const child of prop.children) child.visible = true;
    if (data.dish === "induction") fry(rig, furniture, contacts.induction, t);
    if (data.dish === "fruit_basket") pickFruit(rig, furniture, contacts.fruit_basket, t);
    if (data.dish === "rice_cooker") scoop(rig, contacts.rice_cooker, t);
    if (data.dish === "kimchi_fridge") takeKimchi(rig, contacts.kimchi_fridge, t);
    if (data.dish === "microwave") heat(rig, contacts.microwave, t);
    if (data.dish === "toaster") toastBread(rig, furniture, contacts.toaster, furniture.userData.toast, t);
  }
}
