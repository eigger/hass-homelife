import * as THREE from "../vendor/three.module.min.js";
import { addShirt, OUTFITS } from "./chore-props.js";
import { buildTool } from "./floor-care.js";

export const HOUSEWORK_KINDS = ["vacuum_stand", "laundry_basket", "drying_rack", "wardrobe", "curtain", "blinds"];

const RAIL_Y = 0.405, RAIL_Z = 0.075;

export function buildHousework(ctx, group, kind, w, d) {
  const wood = "#a57a59", cream = "#f9e2bd", steel = "#526573", blue = "#75b7cb";
  const box = (width, height, depth, x, y, z, color) =>
    ctx._addRoundedBox(group, width, height, depth, x, y, z, ctx._stdMat(color, 0.8),
      Math.min(0.01, width / 4, height / 4, depth / 4));
  const data = group.userData;
  let height;
  if (kind === "vacuum_stand") {
    height = 0.48;
    box(w, 0.04, d, 0, 0.02, 0, steel);
    box(w * 0.36, 0.44, 0.04, 0, 0.26, -d * 0.35, steel);
    // The tools themselves, at a resident's size, hanging upright against the post. Which one shows
    // goes by the room the stand is in (leisure-effects.js).
    data.tool = ["vacuum", "brush"].map((tool) => {
      const piece = buildTool(tool);
      piece.scale.setScalar(1.55);
      piece.position.set(0, 0.042, 0.015);
      piece.visible = tool === "vacuum";
      group.add(piece);
      return piece;
    });
  } else if (kind === "laundry_basket") {
    height = 0.25;
    box(w * 0.92, 0.2, d * 0.92, 0, 0.1, 0, wood);
    for (let i = 0; i < 5; i++) box(w, 0.024, d, 0, 0.03 + i * 0.041, 0, cream);
    data.linen = [blue, "#ef9d80"].map((color, i) =>
      box(w * 0.7, 0.035, d * 0.72, 0, 0.21 + i * 0.029, 0, color));
    data.contacts = { laundry: { model: group, at: [0, 0.225, 0] } };
  } else if (kind === "drying_rack") {
    height = 0.38;
    for (const x of [-w * 0.45, w * 0.45]) {
      box(0.02, height, 0.02, x, height / 2, 0, steel);
      box(0.04, 0.025, d, x, 0.015, 0, steel);
    }
    box(w, 0.02, 0.02, 0, height, 0, steel);
    data.towels = [blue, cream, "#ef9d80"].map((color, i) =>
      box(w * 0.25, 0.22, 0.035, (i - 1) * w * 0.28, 0.28, 0, color));
    data.contacts = { rack: { model: group, slots: [-1, 0, 1].map((i) => [i * w * 0.28, height + 0.01, 0]), hung: 0, start: 0 } };
  } else if (kind === "wardrobe") {
    height = 0.86;
    // A hollow case. The doors swing out on its sides over a rail of clothes (ACT-65).
    const middle = -d * 0.06, deep = d * 0.87;
    box(w, height, 0.02, 0, height / 2, middle - deep / 2 + 0.01, wood);
    for (const side of [-1, 1]) box(0.022, height, deep, side * (w / 2 - 0.011), height / 2, middle, wood);
    for (const y of [0.0125, height - 0.0125]) box(w, 0.025, deep, 0, y, middle, wood);
    const part = (parent, width, tall, depth, x, y, z, color) =>
      ctx._addRoundedBox(parent, width, tall, depth, x, y, z, ctx._stdMat(color, 0.8), Math.min(0.01, width / 4, tall / 4, depth / 4));
    // Seen only while a door is open.
    const inside = new THREE.Group();
    inside.visible = false;
    group.add(inside);
    // The shelf stays back, because the head of whoever reaches for the rail comes in above it.
    part(inside, w - 0.04, 0.02, 0.13, 0, 0.55, middle - deep / 2 + 0.08, wood);
    for (const [i, color] of [cream, blue, "#ef9d80"].entries()) part(inside, 0.13, 0.05 + 0.02 * (i % 2), 0.11, (i - 1) * 0.155, 0.587 + 0.01 * (i % 2), middle - deep / 2 + 0.075, color);
    part(inside, w - 0.04, 0.012, 0.012, 0, RAIL_Y, RAIL_Z, steel);
    for (const side of [-1, 1]) part(inside, 0.17, 0.09, 0.15, side * 0.12, 0.07, middle, side < 0 ? "#c58957" : "#a9b8a0");
    const hang = (color, x, turn = 2.1) => {
      const shirt = new THREE.Group();
      shirt.position.set(x, RAIL_Y - 0.07, RAIL_Z);
      shirt.rotation.y = turn;
      addShirt(shirt, color, 1.55);
      inside.add(shirt);
      return shirt;
    };
    for (const x of [-0.2, 0, 0.2]) hang(x ? "#d9cbb4" : "#8fa79a", x);
    // The right hand of whoever faces the wardrobe is on its left.
    const outfits = OUTFITS.map((color, hand) => hang(color, hand ? -0.1 : 0.1, Math.PI + (hand ? 1.05 : -1.05)));
    const doors = [1, -1].map((side) => {
      const door = new THREE.Group();
      door.position.set(side * w * 0.485, 0.43, d * 0.39);
      door.userData.side = side;
      part(door, w * 0.475, 0.8, 0.02, -side * w * 0.2425, 0, 0, cream);
      part(door, 0.018, 0.085, 0.025, -side * w * 0.42, -0.04, d * 0.05, wood);
      group.add(door);
      return door;
    });
    data.contacts = { wardrobe: { model: group, doors, inside, outfits, rail: [0, RAIL_Y - 0.07, RAIL_Z], knobs: [1, -1].map((side) => [-side * w * 0.42, -0.04, d * 0.05 + 0.015]) } };
  } else {
    height = 0.95;
    box(w, 0.91, 0.03, 0, 0.47, -0.03, "#c6e6f2");
    box(w, 0.04, 0.08, 0, 0.93, 0, wood);
    const vertical = kind === "curtain";
    const panels = Array.from({ length: 12 }, (_, i) => vertical
      ? box(w / 12, 0.87, 0.04, 0, 0.47, 0.015, i % 2 ? "#ce806a" : "#efa88e")
      : box(w, 0.068, 0.04, 0, 0, 0.015, cream));
    // Blinds have a cord to pull them by.
    const cord = vertical ? null : box(0.012, 0.42, 0.012, w * 0.4, 0.66, 0.05, wood);
    // `open` is how far they are drawn back, 0 to 1; a resident's hands move them a little (MOT-11).
    data.shade = (open) => panels.forEach((panel, i) => {
      const scale = 1 - 0.76 * Number(open);
      if (vertical) {
        panel.scale.x = scale;
        panel.position.x = (i < 6 ? -1 : 1) * w * (0.5 - (Math.min(i, 11 - i) + 0.5) * scale / 12);
      } else {
        panel.scale.y = scale;
        panel.position.y = 0.91 - (i + 0.5) * 0.074 * scale;
      }
    });
    data.shade(false);
    data.contacts = { shade: data.shade, cord, width: w, pull: [vertical ? 0 : w * 0.4, 0.46, vertical ? 0.038 : 0.058], front: vertical ? 0.035 : 0.056 };
  }
  return { liveTarget: null, height, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.26, yaw: Math.PI } };
}
