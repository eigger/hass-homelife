// The birthday table (O-12): a low table with a rainbow runner under a string of flags, two cushions.
// In the morning a bowl of seaweed soup is served and eaten; on the first birthday one of the things
// laid out is chosen, held up and followed by a rice cake. The model, what the two hold and what is on
// the table. The poses are in pose-table.js; dishes, spoon and cloth are those of the holiday table.
import * as THREE from "../vendor/three.module.min.js";
import { addHolidayProp, adder, bowl, buildSpoon, eatWithSpoon, plate } from "./holiday.js";
import { stepSeconds } from "./step-clock.js";
import { POSES, beatAt, poseKeyOf } from "./pose-table.js";

export const DOL_TABLE = "dol_table";

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rod = (top, bottom, height, sides = 20) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r) => new THREE.SphereGeometry(r, 14, 10);
const RAINBOW = ["#d8425a", "#f2c14e", "#4f9a6a", "#4f73a8", "#f7f1e2"];
const OAK = "#b9804a", OAK_DARK = "#8d5b30", BROTH = "#b9ad74", SEAWEED = "#2f4d37", BEEF = "#8a5a45", RICE = "#fffdf6", INK = "#2c2a30", STEEL = "#cfd6da", REDBEAN = "#7d3b34";
const FLOOR = 0.018, TOP = 0.115, UNIT = 1.55;

// One after the other, as they lie on the table. The server names the one that is chosen.
export const PICKS = ["thread", "money", "brush", "mic", "ball"];

// Every one is about its middle, lying along x, as large as a hand can hold.
function pickModel(add, to, kind) {
  const group = new THREE.Group();
  if (kind === "money") {
    for (let i = 0; i < 3; i++) add(box(0.058, 0.004, 0.028), i % 2 ? "#8fbf8a" : "#a9d3a0", 0, (i - 1) * 0.0045, 0, group).rotation.y = (i - 1) * 0.07;
    add(box(0.012, 0.015, 0.0295), RAINBOW[4], 0, 0, 0, group);
  } else if (kind === "brush") {
    add(rod(0.0036, 0.0036, 0.058, 10), "#c08a4e", 0.012, 0, 0, group).rotation.z = Math.PI / 2;
    add(rod(0.0046, 0.0046, 0.01, 10), RAINBOW[0], -0.018, 0, 0, group).rotation.z = Math.PI / 2;
    add(rod(0.0008, 0.0046, 0.018, 10), INK, -0.032, 0, 0, group).rotation.z = Math.PI / 2;
  } else if (kind === "mic") {
    add(rod(0.0075, 0.0055, 0.042, 14), INK, 0.012, 0, 0, group).rotation.z = Math.PI / 2;
    add(rod(0.0088, 0.0088, 0.005, 14), RAINBOW[1], -0.011, 0, 0, group).rotation.z = Math.PI / 2;
    add(ball(0.0125), STEEL, -0.022, 0, 0, group);
  } else if (kind === "ball") {
    add(ball(0.017), "#f7f7f2", 0, 0, 0, group);
    for (const turn of [0, Math.PI / 2]) add(new THREE.TorusGeometry(0.0171, 0.0014, 6, 28), RAINBOW[0], 0, 0, 0, group).rotation.y = turn;
  } else {
    // A skein of thread, for a long life.
    for (let i = 0; i < 4; i++) add(new THREE.TorusGeometry(0.013, 0.0032, 6, 20), i % 2 ? "#ffffff" : "#efe7d6", 0, (i - 1.5) * 0.0036, 0, group).rotation.x = Math.PI / 2;
    group.children.forEach((coil) => coil.scale.set(1.9, 0.85, 1));
    add(rod(0.0055, 0.0055, 0.024, 10), RAINBOW[0], 0, 0, 0, group).rotation.x = Math.PI / 2;
  }
  to.add(group);
  return group;
}

// A round of rice cake: white, or rolled in red beans.
function cake(add, to, red) {
  const group = new THREE.Group();
  add(ball(0.0145), red ? REDBEAN : RICE, 0, 0.0115, 0, group).scale.y = 0.8;
  if (!red) add(ball(0.0032), RAINBOW[0], 0, 0.0232, 0, group);
  to.add(group);
  return group;
}

// Where the hand of whoever chooses comes down (pose-table.js, shared_dol_pick); the others lie around it.
export const SPOT = [0.128, 0.022, 0.055];
const AROUND = [[0.085, -0.045], [0.1, 0.125], [0.09, -0.13], [0.01, -0.09]];

export function buildDolTable(ctx, group, w, d) {
  const add = adder(ctx, group), data = group.userData.birthday = {};
  ctx._addRoundedBox(group, w, 0.014, d, 0, 0.007, 0, ctx._stdMat("#e8d5b0", 0.95), 0.005);
  ctx._addRoundedBox(group, w - 0.08, 0.005, d - 0.08, 0, 0.0155, 0, ctx._stdMat("#f7ecd2", 0.95), 0.002);
  // Two posts with a string of flags that hangs a little.
  const reach = w / 2 - 0.09, back = -d / 2 + 0.05, high = 0.46;
  for (const side of [-1, 1]) {
    add(rod(0.007, 0.009, high, 12), OAK, side * reach, FLOOR + high / 2, back);
    add(rod(0.026, 0.03, 0.014, 18), OAK_DARK, side * reach, FLOOR + 0.007, back);
    add(ball(0.013), RAINBOW[1], side * reach, FLOOR + high, back);
  }
  const flags = 9;
  for (let i = 0; i < flags; i++) {
    const u = (i + 0.5) / flags * 2 - 1, y = FLOOR + high - 0.05 * (1 - u * u) - 0.012;
    const flag = add(new THREE.ConeGeometry(0.036, 0.062, 3), RAINBOW[i % 4], u * reach, y - 0.03, back);
    flag.rotation.set(Math.PI, 0, u * 0.12);
    flag.scale.z = 0.12;
    const cord = add(rod(0.0022, 0.0022, 2 * reach / flags * 1.03, 6), OAK_DARK, u * reach, y, back);
    cord.rotation.z = Math.PI / 2 + Math.atan(0.1 * u / reach);
  }
  const pillow = 0.02;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(group, 0.27, pillow, 0.3, side * 0.36, FLOOR + pillow / 2, 0, ctx._stdMat(side < 0 ? "#6a8fbd" : "#e07a8b", 0.9), 0.009);
    ctx._addRoundedBox(group, 0.18, 0.004, 0.2, side * 0.36, FLOOR + pillow, 0, ctx._stdMat("#fbe9b8", 0.9), 0.0015);
  }

  const table = new THREE.Group();
  table.position.y = FLOOR;
  group.add(table);
  const tw = 0.42, td = 0.38;
  ctx._addRoundedBox(table, tw, 0.016, td, 0, TOP - 0.0085, 0, ctx._stdMat(OAK, 0.6), 0.007);
  // The runner in the stripes of a child's sleeves, hanging over both ends.
  RAINBOW.forEach((color, i) => {
    const x = (i - 2) * 0.03;
    add(box(0.03, 0.0014, td + 0.004), color, x, TOP - 0.0002, 0, table);
    for (const end of [-1, 1]) add(box(0.03, 0.05, 0.0014), color, x, TOP - 0.025, end * (td / 2 + 0.0015), table);
  });
  for (const side of [-1, 1]) for (const end of [-1, 1]) add(rod(0.014, 0.01, TOP - 0.016, 12), OAK_DARK, end * (tw / 2 - 0.04), (TOP - 0.016) / 2, side * (td / 2 - 0.05), table);

  // Everything on it is only there while somebody is at it.
  const work = data.work = new THREE.Group();
  work.position.y = TOP + 0.0005;
  work.visible = false;
  table.add(work);

  // The birthday breakfast: soup and rice for each, pancakes and greens to share.
  const breakfast = data.breakfast = new THREE.Group();
  work.add(breakfast);
  data.places = [1, -1].map((side) => {
    const place = new THREE.Group();
    breakfast.add(place);
    const one = bowl(add, place);
    one.position.set(side * 0.15, 0, 0);
    const soup = new THREE.Group();
    one.add(soup);
    add(rod(0.047, 0.044, 0.004, 24), BROTH, 0, 0, 0, soup);
    for (let i = 0; i < 9; i++) {
      const strip = add(box(0.024, 0.0028, 0.008), SEAWEED, Math.cos(i * 2.4) * 0.008 * Math.sqrt(i + 1), 0.0028 + (i % 3) * 0.0008, Math.sin(i * 2.4) * 0.008 * Math.sqrt(i + 1), soup);
      strip.rotation.set(0.12 * (i % 3 - 1), i * 1.7, 0);
    }
    for (let i = 0; i < 3; i++) add(box(0.009, 0.005, 0.007), BEEF, Math.cos(i * 2.1 + 0.6) * 0.022, 0.0045, Math.sin(i * 2.1 + 0.6) * 0.022, soup).rotation.y = i;
    const steam = [0, 1, 2].map(() => {
      const puff = new THREE.Mesh(ball(0.009), new THREE.MeshBasicMaterial({ color: "#fffaf0", transparent: true, opacity: 0.4, depthWrite: false }));
      one.add(puff);
      return puff;
    });
    const rice = bowl(add, place, 0.034);
    rice.position.set(side * 0.13, 0, -side * 0.1);
    add(ball(0.029), RICE, 0, 0.022, 0, rice).scale.y = 0.62;
    return { group: place, bowl: one, soup, steam };
  });
  const pancakes = plate(add, breakfast, 0.046);
  pancakes.position.set(0, 0, 0.1);
  for (let i = 0; i < 5; i++) add(rod(0.0165, 0.0165, 0.006, 16), i % 2 ? "#e9b95a" : "#f0cd7c", Math.cos(i * 1.257) * 0.022, 0.013 + (i % 2) * 0.004, Math.sin(i * 1.257) * 0.022, pancakes);
  const greens = plate(add, breakfast, 0.04);
  greens.position.set(0, 0, -0.1);
  for (let i = 0; i < 9; i++) add(box(0.028, 0.003, 0.004), i % 3 ? "#5d8a4b" : RAINBOW[1], Math.cos(i * 2) * 0.013, 0.013 + (i % 3) * 0.003, Math.sin(i * 2) * 0.013, greens).rotation.y = i * 0.9;

  // The first birthday: five things to choose from and a tower of rice cakes.
  const feast = data.feast = new THREE.Group();
  work.add(feast);
  data.things = PICKS.map((kind) => {
    const one = pickModel(add, feast, kind);
    one.scale.setScalar(UNIT);
    one.rotation.y = Math.PI / 2;
    return one;
  });
  const stand = new THREE.Group();
  stand.position.set(-0.07, 0, 0.115);
  feast.add(stand);
  add(rod(0.016, 0.03, 0.02, 18), OAK_DARK, 0, 0.01, 0, stand);
  plate(add, stand, 0.062).position.y = 0.02;
  data.cakes = Array.from({ length: 10 }, (_, i) => {
    const level = i < 6 ? 0 : i < 9 ? 1 : 2, turn = i * (level ? 2.094 : 1.047), far = [0.036, 0.019, 0][level];
    const one = cake(add, stand, i % 2 === 1);
    one.scale.setScalar(1.2);
    one.position.set(Math.cos(turn) * far, 0.028 + level * 0.023, Math.sin(turn) * far);
    return one;
  });

  const residentSeats = [1, -1].map((side) => ({ x: side * 0.34, y: FLOOR + pillow + 0.045, z: 0, yaw: -side * Math.PI / 2 }));
  return { liveTarget: null, height: FLOOR + TOP, residentAnchor: residentSeats[0], residentSeats };
}

// In the order of the day. Somebody who still shows the step before (a selected resident) does not hold
// the table back.
const PHASES = ["serve", "eat", "clear", "lay", "pick", "raise", "taste", "put_away"];
const PHASE = {
  birthday_wait: "serve", birthday_serve: "serve", birthday_soup: "eat", birthday_wipe: "clear", birthday_clear: "clear",
  dol_look: "lay", dol_offer: "lay", dol_pick: "pick", dol_cheer: "pick", dol_raise: "raise", dol_clap: "raise",
  dol_taste: "taste", dol_feed: "taste", dol_eat: "taste", dol_wipe: "put_away", dol_clear: "put_away",
};
const SOUP_SECONDS = 45, LAY_SECONDS = 4, CAKE_SECONDS = 9;

// `users` have arrived at this table.
export function animateDolTable(data, users, time, motion) {
  let phase = null, pick = null;
  for (const info of users) {
    const own = PHASE[info.sharedStep];
    if (own && (!phase || PHASES.indexOf(own) > PHASES.indexOf(phase))) phase = own;
    pick ??= info.dolPick;
  }
  const seconds = stepSeconds(data, phase, time, motion);
  data.work.visible = Boolean(phase);
  if (!phase) return;
  // A still picture shows a step half done.
  const spent = seconds ?? (phase === "lay" ? 12 : 22);
  data.breakfast.visible = phase === "serve" || phase === "eat";
  data.feast.visible = ["lay", "pick", "raise", "taste"].includes(phase);

  // What is in the hands first: it is not on the table at the same time.
  let inHand = false;
  for (const { group, sharedStep } of users) {
    const rig = group?.userData.rig, held = rig?.prop?.userData.birthday;
    if (!held) continue;
    const { name, u } = beatAt(POSES[poseKeyOf(`shared_${sharedStep}`)].cycle, time, 0);
    if (sharedStep === "birthday_soup") eatWithSpoon(rig, held, name, u, motion);
    else if (sharedStep === "dol_feed") held.bite.visible = !motion || name === "reach" || (name === "offer" && u < 0.5);
    else if (sharedStep === "dol_eat") held.bite.visible = !motion || name === "reach" || (name === "munch" && u < 0.6);
    // Tried in the hand, put down again, taken up again.
    else if (sharedStep === "dol_pick") held.thing.visible = !motion || name !== "tap";
    if (held.thing?.visible) inHand = true;
  }

  if (data.breakfast.visible) {
    const left = phase === "eat" ? 1 - Math.min(1, spent / SOUP_SECONDS) : 1;
    data.places.forEach(({ group, bowl: one, soup, steam }, seat) => {
      // Alone there is one place. The bowl for whoever has the birthday is still in somebody's hands.
      group.visible = users.some((info) => (info.seatIndex ?? 0) === seat);
      one.visible = phase === "eat" || seat === 1;
      soup.position.y = 0.014 + left * 0.018;
      soup.scale.set(0.72 + left * 0.28, 1, 0.72 + left * 0.28);
      steam.forEach((puff, i) => {
        const rise = motion ? (time * 0.35 + i / 3 + seat * 0.4) % 1 : (i + 0.5) / 3;
        puff.visible = left > 0.3;
        puff.position.set(Math.sin(rise * 5 + i) * 0.008, 0.045 + rise * 0.06, 0);
        puff.scale.setScalar(0.6 + rise);
        puff.material.opacity = 0.38 * (1 - rise);
      });
    });
  }
  if (data.feast.visible) {
    // Laid out one by one by a friend; alone it is all there.
    const laying = phase === "lay" && users.some(({ sharedStep }) => sharedStep === "dol_offer");
    const chosen = Math.max(0, PICKS.indexOf(pick));
    let next = 0;
    data.things.forEach((one, i) => {
      const mine = i === chosen, place = mine ? null : AROUND[next++];
      one.visible = mine ? !inHand : !laying || spent >= next * LAY_SECONDS;
      if (place) one.position.set(place[0], SPOT[1], place[1]);
      else one.position.set(...SPOT);
    });
    const eaten = phase === "taste" ? 1 + Math.floor(spent / CAKE_SECONDS) : 0;
    data.cakes.forEach((one, i) => { one.visible = i < 10 - eaten; });
  }
}

// What the resident holds. Returns false for a step done with empty hands.
export function addBirthdayProp(part, prop, activity, pick) {
  const step = activity?.startsWith("shared_") ? activity.slice("shared_".length) : null;
  if (step === "birthday_clear" || step === "dol_clear") return addHolidayProp(part, prop, "shared_holiday_clear");
  if (step === "birthday_wipe" || step === "dol_wipe") return addHolidayProp(part, prop, "shared_holiday_wipe");
  const add = (geometry, color, x = 0, y = 0, z = 0, target = prop) => {
    const mesh = part(geometry, "#ffffff", x, y, z);
    mesh.material.color.set(color);
    target.add(mesh);
    return mesh;
  };
  const held = {};
  if (step === "birthday_serve") {
    const one = bowl(add, prop, 0.036);
    add(rod(0.032, 0.03, 0.003, 22), BROTH, 0, 0.0215, 0, one);
    for (let i = 0; i < 6; i++) add(box(0.016, 0.002, 0.006), SEAWEED, Math.cos(i * 2.4) * 0.016, 0.0235, Math.sin(i * 2.4) * 0.016, one).rotation.y = i * 1.7;
  } else if (step === "birthday_soup") {
    held.spoon = buildSpoon(add, prop);
    held.slice = add(box(0.016, 0.003, 0.009), SEAWEED, 0, 0.0055, 0.07, held.spoon);
  } else if (step === "dol_pick" || step === "dol_raise") {
    held.thing = pickModel(add, prop, pick);
  } else if (step === "dol_feed" || step === "dol_eat") {
    held.bite = cake(add, prop, true);
    // Held in both hands it is a little larger and nearer to the mouth.
    if (step === "dol_eat") { held.bite.scale.setScalar(1.35); held.bite.position.set(0, 0.006, -0.012); }
  } else return false;
  prop.userData.birthday = held;
  return true;
}
