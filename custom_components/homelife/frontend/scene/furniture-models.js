import { addInstances } from "./shared.js";
import { restWand } from "./cat-play.js";
import * as THREE from "../vendor/three.module.min.js";
import { buildBoardGame } from "./board-game.js";
import { buildKitchen, FOOD_KINDS } from "./kitchen.js";
import { buildHousework, HOUSEWORK_KINDS } from "./housework.js";
import { buildHobby } from "./hobby.js";
import { buildPastime, PASTIME_KINDS } from "./pastimes.js";
import { PARTY_KINDS, buildParty, buildPuzzle } from "./party.js";
import { TREAT_KINDS, buildTreat } from "./treats.js";
import { KIMJANG_KINDS, buildKimjang } from "./kimjang.js";
import { PYEONGSANG, buildPyeongsang } from "./pyeongsang.js";
import { HOLIDAY_TABLE, buildHolidayTable } from "./holiday.js";
import { YUT_MAT, buildYutMat } from "./yutnori.js";
import { FLOOR_TABLE, buildFloorTable } from "./floor-table.js";
import { PLUSH_KINDS, buildPlush } from "./plush.js";
import { PHOTO_FRAME, PLAY_TENT, buildPhotoFrame, buildPlayTent } from "./camp-photo.js";
import { DOL_TABLE, buildDolTable } from "./birthday.js";
import { CHRISTMAS_TREE, GIFT_BOXES, buildChristmasTree, buildGiftBoxes } from "./christmas.js";
import { SNOWMAN, buildSnowman } from "./snowman.js";
import { FIREPLACE, ONDOL_NOOK, buildFireplace, buildOndolNook } from "./warm-seats.js";
import { AZALEA_POT, HAMMOCK, buildAzaleaPot, buildHammock } from "./mild-seats.js";
import { JANGDOKDAE, buildJangdokdae } from "./jangdok.js";
import { UPKEEP_KINDS, buildUpkeep } from "./upkeep.js";
import { PET_CARE_KINDS, buildPetCare } from "./pet-care.js";
import { addCell } from "./chore-props.js";
import { buildCup } from "./cup.js";
import { buildRobotVacuum } from "./robot-vacuum.js";

export const PROCEDURAL_FURNITURE_KINDS = [
  "sofa",
  "chair",
  "armchair",
  "bed",
  "desk",
  "computer",
  "coffee_machine",
  "full_length_mirror",
  "washbasin",
  "thermometer",
  "humidifier",
  "fan",
  "circulator",
  "heater",
  "thermostat",
  "electric_blanket",
  "charging_station",
  "robot_vacuum",
  "dryer",
  "dishwasher",
  ...FOOD_KINDS,
  "water_purifier",
  "doorbell",
  "mailbox",
  "wall_calendar",
  "memo_board",
  "energy_meter",
  "solar_panel",
  "ev_charger",
  "alarm_clock",
  "umbrella_stand",
  "battery_box",
  "smart_panel",
  "shower_booth",
  "toilet",
  "pet_bowl",
  "pet_bed",
  "dog_cushion",
  "cat_wand",
  "scratching_post",
  "cardboard_box",
  "dumbbells",
  "exercise_mat",
  "treadmill",
  ...HOUSEWORK_KINDS,
  "shoe_cabinet",
  "trash_bin",
  "turntable", "piano", "guitar", "easel", "aquarium", "planter_box",
  ...PASTIME_KINDS,
  ...PARTY_KINDS,
  ...TREAT_KINDS,
  ...KIMJANG_KINDS,
  PYEONGSANG,
  HOLIDAY_TABLE,
  YUT_MAT,
  FLOOR_TABLE,
  ...PLUSH_KINDS,
  DOL_TABLE,
  CHRISTMAS_TREE,
  GIFT_BOXES,
  SNOWMAN,
  ONDOL_NOOK,
  FIREPLACE,
  AZALEA_POT,
  HAMMOCK,
  PLAY_TENT,
  PHOTO_FRAME,
  JANGDOKDAE,
  ...UPKEEP_KINDS,
  ...PET_CARE_KINDS,
  "cat_tree",
  "pet_ball",
  "table",
  "dining_table", "tea_table", "board_game", "game_console",
  "side_table",
  "bookcase",
  "dresser",
  "console",
  "floor_lamp",
];

const FURNITURE_KIND_SET = new Set(PROCEDURAL_FURNITURE_KINDS);

function addMesh(parent, geometry, material, x = 0, y = 0, z = 0, opts = {}) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  if (opts.rx) mesh.rotation.x = opts.rx;
  if (opts.ry) mesh.rotation.y = opts.ry;
  if (opts.rz) mesh.rotation.z = opts.rz;
  if (opts.sx !== undefined || opts.sy !== undefined || opts.sz !== undefined) {
    mesh.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
  }
  mesh.castShadow = opts.cast ?? true;
  mesh.receiveShadow = opts.receive ?? true;
  parent.add(mesh);
  return mesh;
}

function addTaperedLegs(parent, positions, topR, botR, height, material, splay = 0.08) {
  const angle = Math.max(0, splay);
  addInstances(parent, new THREE.CylinderGeometry(topR, botR, height, 10), material,
    positions.map(([x, z]) => [x, height / 2, z, 1, 1, 1, -Math.sign(z) * angle, Math.sign(x) * angle]));
}

function addCushion(ctx, g, w, h, d, x, y, z, mat, radius, quilt = false) {
  if (ctx.quality === "low" || !ctx.pool?.getCushion) {
    return ctx._addRoundedBox(g, w, h, d, x, y, z, mat, radius);
  }
  const mesh = addMesh(g, ctx.pool.getCushion(quilt), mat, x, y, z);
  mesh.scale.set(w, h, d);
  return mesh;
}

function buildSofa(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.75, targetW);
  const d = Math.max(0.45, targetD);
  const height = 0.56;
  const legH = 0.085;
  const armW = Math.min(0.11, w * 0.12);
  const backD = Math.min(0.14, d * 0.24);
  const innerW = Math.max(0.42, w - armW * 2 + 0.02);
  const seatD = Math.max(0.28, d - backD * 0.65);

  if (!ghost) ctx._addShadowBlob(g, w * 1.14, d * 1.14, 0, 0, 0.58);

  // Primary finishable upholstery surface first for applyFurnitureFinish
  const upholsteryMat = ctx._stdMat("#7b8e60", 0.88, 0, ctx.kit.texFabric);
  const cushionMat = ctx._stdMat("#879a6c", 0.9, 0, ctx.kit.texFabric);
  const woodLegMat = ctx.kit.matWoodMid;
  const creamPillowMat = ctx._stdMat("#efe6d8", 0.9, 0, ctx.kit.texFabric);
  const terracottaPillowMat = ctx._stdMat("#d9896c", 0.88, 0, ctx.kit.texFabric);
  const throwMat = ctx._stdMat("#ebe1d3", 0.92);

  // Lower deck
  ctx._addRoundedBox(g, w - 0.02, 0.13, d - 0.04, 0, legH + 0.065, 0.01, upholsteryMat, 0.03);
  // Split plush seat cushions
  const cushionW = (innerW - 0.025) / 2;
  const seatY = legH + 0.155;
  const seatZ = 0.04;
  for (const side of [-1, 1]) {
    addCushion(ctx,
      g,
      cushionW,
      0.095,
      seatD,
      side * (cushionW / 2 + 0.006),
      seatY,
      seatZ,
      cushionMat,
      0.028
    );
  }
  // Slightly reclined backrest
  const backrest = ctx._addRoundedBox(
    g,
    w - 0.02,
    0.34,
    backD,
    0,
    legH + 0.285,
    -d / 2 + backD / 2 + 0.01,
    upholsteryMat,
    0.035
  );
  backrest.rotation.x = -0.1;
  if (ctx.quality !== "low") {
    for (const side of [-1, 1]) {
      const pad = addCushion(ctx, g, cushionW, 0.27, 0.105, side * (cushionW / 2 + 0.006),
        legH + 0.34, -d / 2 + backD + 0.022, cushionMat, 0.03);
      pad.rotation.x = -0.16;
    }
  }
  // Rounded armrests
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(
      g,
      armW,
      0.24,
      d - 0.06,
      side * (w / 2 - armW / 2),
      legH + 0.21,
      0.01,
      upholsteryMat,
      0.032
    );
  }

  // 4 tapered mid-century wood legs
  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.09, -d / 2 + 0.08],
      [w / 2 - 0.09, -d / 2 + 0.08],
      [-w / 2 + 0.09, d / 2 - 0.08],
      [w / 2 - 0.09, d / 2 - 0.08],
    ],
    0.02,
    0.013,
    legH + 0.01,
    woodLegMat,
    0.1
  );

  const pillowOffset = ctx.quality === "low" ? 0 : 0.05;
  // Accent pillows
  const pLeft = addCushion(ctx,
    g,
    0.18,
    0.16,
    0.085,
    -innerW * 0.3,
    legH + 0.27,
    -d / 2 + backD + 0.045 + pillowOffset,
    creamPillowMat,
    0.028
  );
  pLeft.rotation.set(-0.22, 0.24, 0.1);
  const pRight = addCushion(ctx,
    g,
    0.16,
    0.145,
    0.08,
    -innerW * 0.15,
    legH + 0.26,
    -d / 2 + backD + 0.075 + pillowOffset,
    terracottaPillowMat,
    0.026
  );
  pRight.rotation.set(-0.26, -0.18, -0.08);

  // Folded throw blanket draped over right armrest
  ctx._addRoundedBox(g, armW + 0.03, 0.04, 0.24, w / 2 - armW / 2, legH + 0.335, 0.04, throwMat, 0.016);
  ctx._addRoundedBox(g, 0.036, 0.19, 0.23, w / 2 + 0.008, legH + 0.245, 0.04, throwMat, 0.014);

  if (ctx.quality !== "low") {
    for (const z of [-0.04, 0.12]) {
      ctx._addBox(g, armW + 0.025, 0.002, 0.014, w / 2 - armW / 2, legH + 0.356, z, terracottaPillowMat, false);
      ctx._addBox(g, 0.002, 0.18, 0.014, w / 2 + 0.027, legH + 0.245, z, terracottaPillowMat, false);
    }
  }

  // Seat 0 is the right cushion: it is the single anchor used before sofas had two seats.
  const seatX = cushionW / 2 + 0.006;
  const seatAnchor = (x) => ({ x, y: seatY + 0.095 / 2, z: seatZ, yaw: 0 });
  return { liveTarget: null, height, residentAnchor: seatAnchor(seatX), residentSeats: [seatAnchor(seatX), seatAnchor(-seatX)] };
}

function buildChair(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.42, targetW);
  const d = Math.max(0.42, targetD);
  const height = 0.54;
  const legH = 0.09;
  const armW = Math.min(0.085, w * 0.16);
  const backD = Math.min(0.12, d * 0.24);
  const innerW = Math.max(0.24, w - armW * 2 + 0.01);

  if (!ghost) ctx._addShadowBlob(g, w * 1.15, d * 1.15, 0, 0, 0.58);

  // Primary upholstery first
  const coralMat = ctx._stdMat("#d67e66", 0.86, 0, ctx.kit.texFabric);
  const seatCushionMat = ctx._stdMat("#e09079", 0.88, 0, ctx.kit.texFabric);
  const lumbarMat = ctx._stdMat("#f1e8da", 0.9, 0, ctx.kit.texFabric);
  const seatY = legH + 0.145;
  const seatZ = 0.03;

  ctx._addRoundedBox(g, w - 0.02, 0.12, d - 0.03, 0, legH + 0.06, 0.01, coralMat, 0.03);
  addCushion(ctx, g, innerW, 0.085, d - backD * 0.7, 0, seatY, seatZ, seatCushionMat, 0.026);
  const back = ctx._addRoundedBox(
    g,
    w - 0.02,
    0.34,
    backD,
    0,
    legH + 0.28,
    -d / 2 + backD / 2 + 0.01,
    coralMat,
    0.032
  );
  back.rotation.x = -0.12;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(
      g,
      armW,
      0.22,
      d - 0.05,
      side * (w / 2 - armW / 2),
      legH + 0.205,
      0.015,
      coralMat,
      0.028
    );
  }

  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.07, -d / 2 + 0.07],
      [w / 2 - 0.07, -d / 2 + 0.07],
      [-w / 2 + 0.07, d / 2 - 0.07],
      [w / 2 - 0.07, d / 2 - 0.07],
    ],
    0.018,
    0.012,
    legH + 0.01,
    ctx.kit.matWoodMid,
    0.12
  );

  const lumbar = addCushion(ctx,
    g,
    innerW * 0.72,
    0.13,
    0.075,
    0,
    legH + 0.24,
    -d / 2 + backD + 0.04,
    lumbarMat,
    0.024
  );
  lumbar.rotation.x = -0.22;

  const armrests = [-1, 1].map((side) => [side * (w / 2 - armW + 0.015), legH + 0.33, 0.07]);
  return { liveTarget: null, height, residentAnchor: { x: 0, y: seatY + 0.085 / 2, z: seatZ, yaw: 0 }, contacts: { armrests } };
}

// A deep, softly reclined armchair: thicker than the plain chair, with a tall
// back, rolled arms and a seat cushion. One seat, used from the front.
function buildArmchair(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.55, targetW);
  const d = Math.max(0.5, targetD);
  const legH = 0.08;
  const armW = Math.min(0.14, w * 0.2);
  const backD = Math.min(0.17, d * 0.26);
  const innerW = Math.max(0.28, w - armW * 2 + 0.01);
  const fabric = ctx._stdMat("#6f8f78", 0.9, 0, ctx.kit.texFabric);
  const cushion = ctx._stdMat("#86a68e", 0.92, 0, ctx.kit.texFabric);

  if (!ghost) ctx._addShadowBlob(g, w * 1.15, d * 1.15, 0, 0, 0.58);
  ctx._addRoundedBox(g, w - 0.02, 0.14, d - 0.03, 0, legH + 0.07, 0.01, fabric, 0.045);
  const seatY = legH + 0.17;
  const seatZ = 0.05;
  addCushion(ctx, g, innerW, 0.1, d - backD * 0.8, 0, seatY, seatZ, cushion, 0.035);
  const back = ctx._addRoundedBox(g, w - 0.02, 0.5, backD, 0, legH + 0.38, -d / 2 + backD / 2 + 0.05, fabric, 0.05);
  back.rotation.x = -0.22;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(g, armW, 0.27, d - 0.05, side * (w / 2 - armW / 2), legH + 0.235, 0.015, fabric, 0.05);
  }
  addCushion(ctx, g, innerW * 0.7, 0.16, 0.09, 0, legH + 0.38, -d / 2 + backD + 0.05, cushion, 0.04).rotation.x = -0.3;
  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.08, -d / 2 + 0.08],
      [w / 2 - 0.08, -d / 2 + 0.08],
      [-w / 2 + 0.08, d / 2 - 0.08],
      [w / 2 - 0.08, d / 2 - 0.08],
    ],
    0.02,
    0.013,
    legH + 0.01,
    ctx.kit.matWoodMid,
    0.1
  );

  const armrests = [-1, 1].map((side) => [side * (w / 2 - armW + 0.015), legH + 0.385, 0.1]);
  return { liveTarget: null, height: 0.7, residentAnchor: { x: 0, y: seatY + 0.05, z: seatZ, yaw: 0 }, contacts: { armrests } };
}

function buildBed(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.75, targetW);
  const d = Math.max(0.95, targetD);
  const height = 0.52;
  const legH = 0.065;

  if (!ghost) ctx._addShadowBlob(g, w * 1.12, d * 1.1, 0, 0, 0.6);

  // Primary finishable duvet/comforter added first so applyFurnitureFinish recolors the bedding
  const duvetMat = ctx._stdMat("#587385", 0.88, 0, ctx.kit.texFabric);
  const mattressMat = ctx._stdMat("#f6f2eb", 0.86, 0, ctx.kit.texFabric);
  const sheetCuffMat = ctx._stdMat("#ece4d6", 0.9, 0, ctx.kit.texFabric);
  const runnerMat = ctx._stdMat("#d79b78", 0.9, 0, ctx.kit.texFabric);
  const pillowLightMat = ctx._stdMat("#f7f3eb", 0.9, 0, ctx.kit.texFabric);
  const pillowAccentMat = ctx._stdMat("#3f5869", 0.88, 0, ctx.kit.texFabric);

  const duvetD = d * 0.68;
  const duvetZ = d * 0.14;
  const duvetY = legH + 0.165;
  addCushion(ctx, g, w * 0.98, 0.115, duvetD, 0, duvetY, duvetZ, duvetMat, 0.032, true);
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(
      g,
      0.045,
      0.085,
      duvetD * 0.96,
      side * (w * 0.49 - 0.01),
      legH + 0.135,
      duvetZ,
      duvetMat,
      0.016
    );
  }

  // Wood frame & slatted headboard
  ctx._addRoundedBox(g, w * 0.98, 0.075, d - 0.03, 0, legH + 0.035, 0.01, ctx.kit.matWoodLight, 0.018);
  const headZ = -d / 2 + 0.04;
  ctx._addRoundedBox(g, w, 0.46, 0.06, 0, legH + 0.23, headZ, ctx.kit.matWoodMid, 0.02);
  ctx._addRoundedBox(g, w + 0.02, 0.04, 0.075, 0, height - 0.02, headZ, ctx.kit.matWoodLight, 0.014);
  const slatCount = 5;
  for (let i = 0; i < slatCount; i++) {
    const sx = ((i / (slatCount - 1)) - 0.5) * (w * 0.72);
    ctx._addBox(g, 0.045, 0.24, 0.014, sx, legH + 0.32, headZ + 0.032, ctx.kit.matWoodLight);
  }

  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.07, -d / 2 + 0.07],
      [w / 2 - 0.07, -d / 2 + 0.07],
      [-w / 2 + 0.07, d / 2 - 0.07],
      [w / 2 - 0.07, d / 2 - 0.07],
    ],
    0.022,
    0.015,
    legH + 0.01,
    ctx.kit.matWoodMid,
    0.05
  );

  // Mattress & folded sheet cuff
  ctx._addRoundedBox(g, w * 0.92, 0.125, d - 0.1, 0, legH + 0.125, 0.03, mattressMat, 0.028);
  ctx._addRoundedBox(g, w * 0.99, 0.05, 0.14, 0, legH + 0.205, duvetZ - duvetD / 2 + 0.045, sheetCuffMat, 0.018);
  ctx._addRoundedBox(g, w * 1.0, 0.028, 0.2, 0, legH + 0.222, d / 2 - 0.15, runnerMat, 0.012);

  if (ctx.quality !== "low") {
    for (const offset of [-0.073, 0.073]) {
      ctx._addBox(g, w * 0.99, 0.003, 0.012, 0, legH + 0.237, d / 2 - 0.15 + offset, sheetCuffMat, false);
    }
  }

  // Two plump pillows angled slightly against headboard
  const pillowW = Math.min(0.36, w * 0.38);
  for (const idx of [-1, 1]) {
    const pMat = idx < 0 ? pillowLightMat : pillowAccentMat;
    const pillow = addCushion(ctx,
      g,
      pillowW,
      0.09,
      0.21,
      idx * (w * 0.22),
      legH + 0.23,
      headZ + 0.14,
      pMat,
      0.028
    );
    pillow.rotation.x = 0.24;
    pillow.rotation.z = idx * -0.04;
  }

  return { liveTarget: null, height, residentAnchor: { x: 0, y: duvetY + 0.115 / 2, z: 0, yaw: 0 } };
}

function buildDesk(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.65, targetW);
  const d = Math.max(0.4, targetD);
  const height = 0.5;
  const topT = 0.036;
  const legH = height - topT;

  if (!ghost) ctx._addShadowBlob(g, w * 1.12, d * 1.12, 0, 0, 0.58);

  // Primary light-wood desktop & side drawer cabinet
  ctx._addRoundedBox(g, w, topT, d, 0, height - topT / 2, 0, ctx.kit.matWoodLight, 0.014);
  const cabW = Math.min(0.24, w * 0.28);
  const cabX = w / 2 - cabW / 2 - 0.035;
  ctx._addRoundedBox(g, cabW, 0.18, d - 0.06, cabX, height - topT - 0.09, 0, ctx.kit.matWoodLight, 0.012);

  // Slim under-apron & drawer front/pull
  ctx._addRoundedBox(g, w - 0.08, 0.035, d - 0.08, 0, height - topT - 0.018, 0, ctx.kit.matWoodMid, 0.008);
  ctx._addRoundedBox(g, cabW - 0.025, 0.075, 0.016, cabX, height - topT - 0.055, (d - 0.06) / 2 + 0.004, ctx.kit.matWoodMid, 0.006);
  ctx._addRoundedBox(g, cabW - 0.025, 0.075, 0.016, cabX, height - topT - 0.14, (d - 0.06) / 2 + 0.004, ctx.kit.matWoodMid, 0.006);
  ctx._addRoundedBox(g, 0.06, 0.012, 0.014, cabX, height - topT - 0.055, (d - 0.06) / 2 + 0.016, ctx.kit.matMetalDark, 0.004);
  ctx._addRoundedBox(g, 0.06, 0.012, 0.014, cabX, height - topT - 0.14, (d - 0.06) / 2 + 0.016, ctx.kit.matMetalDark, 0.004);

  // 4 tapered dark metal legs + rear stretcher
  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.055, -d / 2 + 0.055],
      [w / 2 - 0.055, -d / 2 + 0.055],
      [-w / 2 + 0.055, d / 2 - 0.055],
      [w / 2 - 0.055, d / 2 - 0.055],
    ],
    0.018,
    0.012,
    legH,
    ctx.kit.matMetalDark,
    0.04
  );
  ctx._addBox(g, w - 0.12, 0.02, 0.02, 0, 0.14, -d / 2 + 0.06, ctx.kit.matMetalDark);

  // Laptop + notebook + ceramic mug
  const firstItem = g.children.length;
  const lapX = Math.min(0.12, w * 0.14);
  ctx._addRoundedBox(g, 0.23, 0.014, 0.17, lapX, height + 0.007, 0.02, ctx.kit.matStainless, 0.004);
  const lid = ctx._addRoundedBox(g, 0.23, 0.155, 0.012, lapX, height + 0.076, -0.068, ctx.kit.matMetalDark, 0.004);
  lid.rotation.x = -0.22;
  const screen = ctx._addBox(g, 0.205, 0.13, 0.006, lapX, height + 0.076, -0.062, ctx._stdMat("#26384d", 0.3), false, false);
  screen.rotation.x = -0.22;

  ctx._addRoundedBox(g, 0.13, 0.016, 0.17, -w * 0.24, height + 0.008, 0.03, ctx._stdMat("#e9dfd0", 0.86), 0.004);
  addMesh(g, new THREE.CylinderGeometry(0.026, 0.022, 0.055, 12), ctx._stdMat("#d68b72", 0.7), -w * 0.28, height + 0.028, -0.09);
  addMesh(g, new THREE.CylinderGeometry(0.021, 0.021, 0.008, 10), ctx._stdMat("#382b24", 0.4), -w * 0.28, height + 0.053, -0.09, { cast: false });

  g.userData.deskItems = g.children.slice(firstItem);
  g.userData.paperZ = d / 2 - 0.12;
  // Where a framed work stands on it (syncDisplays).
  return { liveTarget: null, height, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.18, yaw: Math.PI }, contacts: { view: [-0.12, 0.579, -0.155] } };
}

// A desk with a monitor and a tucked-in stool. The screen holds one pre-built
// layer per mode; setScreenMode only toggles visibility, so nothing is
// allocated or left to dispose when a resident starts or stops using it.
export const COMPUTER_SCREEN_MODES = ["type", "game", "video"];

function buildComputer(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.65, targetW);
  const d = Math.max(0.4, targetD);
  // The desk takes the back of the footprint and the stool the front, so the
  // whole model stays inside the catalogue footprint.
  const dd = d * 0.6;
  const deskZ = -d / 2 + dd / 2;
  const height = 0.5;
  const topT = 0.036;
  const legH = height - topT;

  if (!ghost) ctx._addShadowBlob(g, w * 1.12, d * 1.12, 0, 0, 0.58);
  ctx._addRoundedBox(g, w, topT, dd, 0, height - topT / 2, deskZ, ctx.kit.matWoodLight, 0.014);
  ctx._addBox(g, w - 0.08, 0.035, dd - 0.06, 0, height - topT - 0.018, deskZ, ctx.kit.matWoodMid);
  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.055, deskZ - dd / 2 + 0.05],
      [w / 2 - 0.055, deskZ - dd / 2 + 0.05],
      [-w / 2 + 0.055, deskZ + dd / 2 - 0.05],
      [w / 2 - 0.055, deskZ + dd / 2 - 0.05],
    ],
    0.018,
    0.012,
    legH,
    ctx.kit.matMetalDark,
    0.04
  );

  // Monitor facing the front (+z), keyboard and mouse
  const screenW = Math.min(0.4, w * 0.5);
  const screenH = screenW * 0.6;
  const monZ = deskZ - dd / 2 + 0.07;
  const monY = height + 0.1 + screenH / 2;
  ctx._addBox(g, 0.14, 0.012, 0.1, 0, height + 0.006, monZ, ctx.kit.matMetalDark);
  ctx._addBox(g, 0.03, 0.1, 0.03, 0, height + 0.06, monZ - 0.005, ctx.kit.matMetalDark);
  ctx._addRoundedBox(g, screenW + 0.03, screenH + 0.03, 0.024, 0, monY, monZ, ctx.kit.matMetalDark, 0.008);
  // A slide-out shelf keeps the controls within reach even on a deep desk.
  const stoolZ = d / 2 - 0.12;
  const keysZ = stoolZ - 0.13;
  const shelfBack = Math.min(keysZ - 0.05, deskZ + dd / 2 - 0.02);
  const shelfFront = keysZ + 0.05;
  ctx._addRoundedBox(g, 0.5, 0.02, shelfFront - shelfBack, 0, height - 0.011,
    (shelfFront + shelfBack) / 2, ctx.kit.matWoodMid, 0.006);
  ctx._addRoundedBox(g, 0.32, 0.012, 0.07, 0.035, height + 0.008, keysZ, ctx._stdMat("#2f3640", 0.5), 0.004);
  ctx._addRoundedBox(g, 0.042, 0.014, 0.058, -0.165, height + 0.008, keysZ, ctx._stdMat("#2f3640", 0.5), 0.006);

  const screen = new THREE.Group();
  screen.position.set(0, monY, monZ + 0.0135);
  g.add(screen);
  const glow = (color) => new THREE.MeshBasicMaterial({ color });
  const layer = (name, base, accent) => {
    const layerGroup = new THREE.Group();
    layerGroup.name = `screen_${name}`;
    layerGroup.visible = false;
    screen.add(layerGroup);
    const face = glow(base);
    ctx._addBox(layerGroup, screenW, screenH, 0.002, 0, 0, 0, face, false, false);
    if (accent && !ghost) {
      g.userData.screenLights ??= [];
      g.userData.screenLights.push({ layer: layerGroup, face, accent });
    }
    return layerGroup;
  };
  const bar = (parent, bw, bh, x, y, color) => ctx._addBox(parent, bw, bh, 0.002, x, y, 0.002, glow(color), false, false);
  const off = layer("off", "#1b222b");
  const type = layer("type", "#e9eff6", "#5877a3");
  for (const [row, ratio] of [0.85, 0.65, 0.78, 0.4].entries()) {
    bar(type, (screenW - 0.05) * ratio, 0.011, -(screenW - 0.05) * (1 - ratio) / 2, screenH / 2 - 0.035 - row * 0.03, "#5877a3");
  }
  bar(type, 0.008, 0.016, -screenW / 2 + 0.035 + (screenW - 0.05) * 0.4, screenH / 2 - 0.035 - 3 * 0.03, "#222831");
  const game = layer("game", "#15122e", "#e0408f");
  bar(game, 0.06, 0.04, -screenW * 0.25, screenH * 0.18, "#e0408f");
  bar(game, 0.05, 0.05, screenW * 0.2, screenH * 0.1, "#37d0e0");
  bar(game, 0.08, 0.025, screenW * 0.05, -screenH * 0.2, "#f2c744");
  bar(game, 0.03, 0.03, -screenW * 0.3, -screenH * 0.18, "#5be37a");
  const video = layer("video", "#08080c", "#c9824a");
  bar(video, screenW * 0.86, screenH * 0.66, 0, 0.012, "#c9824a");
  bar(video, 0.05, 0.05, 0, 0.012, "#fff4e4");
  bar(video, screenW * 0.86, 0.007, 0, -screenH / 2 + 0.018, "#4a4a56");
  bar(video, screenW * 0.86 * 0.35, 0.007, -screenW * 0.86 * 0.325, -screenH / 2 + 0.018, "#e0463c");
  const design = layer("design", "#254367", "#80dbe8");
  for (const x of [-0.11, 0, 0.11]) {
    bar(design, 0.08, 0.09, x, 0.02, "#80dbe8");
    bar(design, 0.055, 0.01, x, -0.055, "#ffefac");
  }
  const coding = layer("coding", "#172839", "#62d9ad");
  const debug = layer("debug", "#302039", "#ff8064");
  for (const [i, width] of [0.15, 0.21, 0.09, 0.17, 0.1].entries()) {
    for (const panel of [coding, debug]) {
      bar(panel, width, 0.014, -0.15 + width / 2 + (i % 3) * 0.025, 0.076 - i * 0.038,
        panel === debug && i === 2 ? "#ff664d" : i % 2 ? "#62d9ad" : "#adacff");
    }
  }
  bar(debug, 0.028, 0.03, 0.14, 0, "#ff664d");
  const launch = layer("launch", "#175543", "#ffdc66");
  for (const [i, y] of [0, -1, 0, 1, 2].entries()) bar(launch, 0.03, 0.03, (i - 2) * 0.03, y * 0.03, "#ffdc66");
  const layers = { off, type, game, video, design, coding, debug, launch };
  const setScreenMode = (mode) => {
    if (mode === "trial") mode = "game";
    const active = layers[mode] ? mode : "off";
    for (const [name, node] of Object.entries(layers)) node.visible = name === active;
    screen.userData.mode = active;
  };
  setScreenMode(null);

  // Stool in front of the monitor
  const seatH = 0.3;
  const stoolMat = ctx._stdMat("#59708a", 0.85);
  ctx._addRoundedBox(g, 0.24, 0.04, 0.22, 0, seatH - 0.02, stoolZ, stoolMat, 0.014);
  ctx._addRoundedBox(g, 0.22, 0.14, 0.02, 0, seatH + 0.09, stoolZ + 0.1, stoolMat, 0.01);
  for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    ctx._addBox(g, 0.02, seatH - 0.04, 0.02, lx * 0.09, (seatH - 0.04) / 2, stoolZ + lz * 0.08, ctx.kit.matMetalDark);
  }

  return {
    liveTarget: null,
    height,
    setScreenMode,
    contacts: { keys: [0, height + 0.04, keysZ], mouse: [-0.165, height + 0.04, keysZ] },
    residentAnchor: { x: 0, y: seatH + 0.02, z: stoolZ, yaw: Math.PI },
  };
}

// A small stand with an espresso machine. The cup and the steam are pre-built
// and only toggled by setBrewing, so starting or ending a coffee allocates
// nothing and leaves nothing to dispose beyond the model tree itself.
function buildCoffeeMachine(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.36, targetW);
  const d = Math.max(0.3, targetD);
  // Machine body at the back, a head that overhangs the cup, a drip tray in front.
  const bodyW = w * 0.62;
  const bodyD = d * 0.5;
  const bodyZ = -d / 2 + bodyD / 2 + 0.02;
  const bodyH = 0.3;
  const body = ctx._stdMat("#8a2f2a", 0.5, 0.15);
  ctx._addRoundedBox(g, bodyW, bodyH, bodyD, 0, bodyH / 2, bodyZ, body, 0.02);
  const headD = bodyD + 0.09;
  ctx._addRoundedBox(g, bodyW + 0.01, 0.07, headD, 0, bodyH - 0.035, bodyZ + 0.045, ctx.kit.matStainless, 0.015);
  ctx._addBox(g, 0.026, 0.05, 0.026, 0, bodyH - 0.095, bodyZ + bodyD / 2 + 0.06, ctx.kit.matMetalDark);
  ctx._addRoundedBox(g, bodyW * 0.9, 0.012, 0.11, 0, 0.006, bodyZ + bodyD / 2 + 0.065, ctx.kit.matMetalDark, 0.005);
  const lampMat = new THREE.MeshBasicMaterial({ color: "#3a3030" });
  ctx._addBox(g, 0.024, 0.024, 0.006, bodyW * 0.3, bodyH - 0.12, bodyZ + bodyD / 2 + 0.003, lampMat, false, false);
  ctx._addBox(g, 0.1, 0.05, 0.004, -bodyW * 0.12, bodyH * 0.42, bodyZ + bodyD / 2 + 0.002, ctx.kit.matMetalDark, false, false);

  // The cup stands under the spout only while coffee is brewing.
  const cupZ = bodyZ + bodyD / 2 + 0.065;
  const cup = buildCup({ lid: false, ctx });
  cup.position.set(0, 0.012 + 0.04, cupZ);
  cup.visible = false;
  cup.userData.preserveOnGlbSwap = true;
  g.add(cup);

  const steam = new THREE.Group();
  steam.visible = false;
  steam.userData.preserveOnGlbSwap = true;
  g.add(steam);
  const puffs = [];
  const steamTex = ctx.kit?.texSteam ?? null;
  for (let i = 0; i < 3; i++) {
    const baseY = 0.12 + i * 0.05;
    if (steamTex) {
      const material = new THREE.SpriteMaterial({ map: steamTex, color: "#f4f7fa", transparent: true, opacity: 0.55, depthWrite: false });
      const puff = new THREE.Sprite(material);
      const baseScale = 0.068 + i * 0.016;
      puff.scale.setScalar(baseScale);
      puff.position.set((i - 1) * 0.018, baseY, cupZ);
      steam.add(puff);
      puffs.push({ mesh: puff, mat: material, baseY, baseScale, vertical: true, phase: i * 0.33 });
    } else {
      const material = new THREE.MeshBasicMaterial({ color: "#f4f7fa", transparent: true, opacity: 0.5, depthWrite: false });
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.02 + i * 0.004, 8, 6), material);
      puff.position.set((i - 1) * 0.018, baseY, cupZ);
      steam.add(puff);
      puffs.push({ mesh: puff, mat: material, baseY, vertical: true, phase: i * 0.33 });
    }
  }
  // The scene animates these like other wisps; reduced motion keeps them still.
  if (!ghost) ctx.breezeFX?.push(...puffs);

  const setBrewing = (on) => {
    g.userData.lastBrewing = Boolean(on);
    cup.visible = Boolean(on);
    steam.visible = Boolean(on);
    lampMat.color.set(on ? "#ffb347" : "#3a3030");
  };
  setBrewing(false);

  return { liveTarget: null, height: bodyH, setBrewing, contacts: { brew: [0, 0.06, cupZ], button: [-bodyW * 0.12, bodyH * 0.42, bodyZ + bodyD / 2 + 0.004], front: d / 2 } };
}

// A tall, thin standing mirror in a wooden frame. The glass is only a bright,
// glossy panel with a soft streak (no reflection pass), so it costs two meshes
// and the whole model is freed with its tree. Residents stand in front of it.
function buildFullLengthMirror(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.3, targetW);
  const d = Math.max(0.14, targetD);
  const height = 1.3;
  const frameT = 0.03;
  const legH = 0.1;
  const panelH = height - legH - frameT;

  if (!ghost) ctx._addShadowBlob(g, w * 1.2, d * 2, 0, 0, 0.45);
  // Two feet carry the frame.
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(g, 0.035, 0.03, d * 0.95, side * (w / 2 - 0.04), 0.015, 0, ctx.kit.matWoodMid, 0.008);
    ctx._addBox(g, 0.026, legH, 0.026, side * (w / 2 - 0.04), legH / 2, 0, ctx.kit.matWoodMid);
  }
  // Frame: two uprights, top and bottom rails, a rounded back board.
  const frameBottom = legH;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(g, frameT, panelH + frameT, 0.05, side * (w / 2 - frameT / 2), frameBottom + (panelH + frameT) / 2, 0, ctx.kit.matWoodLight, 0.008);
  }
  for (const y of [frameBottom + frameT / 2, height - frameT / 2]) {
    ctx._addRoundedBox(g, w, frameT, 0.05, 0, y, 0, ctx.kit.matWoodLight, 0.008);
  }
  ctx._addBox(g, w - frameT * 2, panelH - frameT, 0.012, 0, frameBottom + frameT + (panelH - frameT) / 2, -0.014, ctx.kit.matWoodMid);

  // The glass: bright and glossy, with a pale diagonal streak for the "reflection".
  const glassMat = new THREE.MeshStandardMaterial({ color: "#d9eef5", metalness: 0.85, roughness: 0.06, emissive: "#8db6c6", emissiveIntensity: 0.22 });
  const glassW = w - frameT * 2;
  const glassH = panelH - frameT;
  const glassY = frameBottom + frameT + glassH / 2;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(glassW, glassH, 0.006), glassMat);
  glass.position.set(0, glassY, 0.012);
  g.add(glass);
  const streakMat = new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.38, depthWrite: false });
  const streak = new THREE.Mesh(new THREE.BoxGeometry(glassW * 0.16, glassH * 0.7, 0.002), streakMat);
  streak.position.set(-glassW * 0.18, glassY + glassH * 0.08, 0.0165);
  streak.rotation.z = -0.28;
  g.add(streak);

  return { liveTarget: null, height, contacts: { mirror: [0, glassY, 0.012] }, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.2, yaw: Math.PI } };
}

// A shallow ceramic dish on the floor with a mound of kibble. The mound is one
// mesh that setLevel scales (and hides when the bowl is empty), so the food
// follows the saved level without a rebuild; geometry and materials go with the
// model tree. Residents stand in front of it, facing it: a pet leans in to eat
// and a person pours from a bag.
const BOWL_FOOD_MAX = 0.05;

function buildPetBowl(ctx, g, targetW, targetD, ghost) {
  const radius = Math.max(0.07, Math.min(targetW, targetD) * 0.42);
  const wallH = 0.062;
  if (!ghost) ctx._addShadowBlob(g, radius * 2.8, radius * 2.8, 0, 0, 0.5);
  // Foot ring, the dish (wide at the rim) and a darker inner floor.
  const trim = ctx._stdMat("#4f9d94", 0.5);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.62, radius * 0.7, 0.012, 20), trim);
  foot.position.y = 0.006;
  g.add(foot);
  // An open wall, seen from inside as well, so its own material draws both faces.
  const dishMat = new THREE.MeshStandardMaterial({ color: "#e8ddcc", roughness: 0.45, side: THREE.DoubleSide });
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.66, wallH, 24, 1, true), dishMat);
  dish.position.y = 0.012 + wallH / 2;
  dish.castShadow = true;
  dish.receiveShadow = true;
  g.add(dish);
  const inside = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.66, 24), ctx._stdMat("#c9bca8", 0.7));
  inside.rotation.x = -Math.PI / 2;
  inside.position.y = 0.016;
  g.add(inside);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.007, 8, 28), trim);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.012 + wallH;
  g.add(rim);

  // The kibble: a unit-height cylinder narrowing upwards, scaled to the level.
  const foodMat = new THREE.MeshStandardMaterial({ color: "#a2663a", roughness: 0.9 });
  const food = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.72, radius * 0.86, 1, 18), foodMat);
  food.castShadow = false;
  g.add(food);
  const baseY = 0.018;
  const setLevel = (fraction) => {
    const level = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 1;
    g.userData.lastBowlLevel = level;
    food.visible = level > 0.01;
    const height = Math.max(0.006, level * BOWL_FOOD_MAX);
    food.scale.set(1, height, 1);
    food.position.y = baseY + height / 2;
  };
  setLevel(1);

  return {
    liveTarget: null,
    height: 0.012 + wallH + BOWL_FOOD_MAX * 0.5,
    setLevel,
    // Standing spot beside the bowl, turned to face it.
    residentAnchor: { x: 0, y: 0, z: targetD / 2 + 0.2, yaw: Math.PI },
    // The middle of the bowl just above the rim, where the food is poured.
    contacts: { bowl_rim: [0, 0.012 + wallH + 0.02, 0] },
  };
}

// A round pet cushion on the floor: a plump rim around a flat soft middle. The
// resident anchor is the middle of the cushion, so a pet circles and curls up
// right in it.
const PET_BED_TOP = 0.058;

function buildPetBed(ctx, g, targetW, targetD, ghost) {
  const radius = Math.max(0.15, Math.min(targetW, targetD) * 0.47);
  const rimR = Math.min(0.06, radius * 0.3);
  if (!ghost) ctx._addShadowBlob(g, radius * 2.6, radius * 2.6, 0, 0, 0.5);
  const rimMat = ctx._stdMat("#c98a6b", 0.9);
  const padMat = ctx._stdMat("#f1e3cf", 0.95);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.9, radius * 0.94, 0.03, 28), padMat);
  base.position.y = 0.015;
  base.receiveShadow = true;
  g.add(base);
  // The rim is a squashed torus, plump rather than a round tube.
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius - rimR, rimR, 12, 36), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.scale.z = 0.8;
  rim.position.y = rimR * 0.8;
  rim.castShadow = true;
  rim.receiveShadow = true;
  g.add(rim);
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(radius - rimR * 1.1, radius - rimR * 1.1, 0.03, 28), padMat);
  pad.position.y = PET_BED_TOP - 0.015;
  pad.receiveShadow = true;
  g.add(pad);
  return {
    liveTarget: null,
    height: rimR * 1.7,
    residentAnchor: { x: 0, y: PET_BED_TOP, z: 0, yaw: 0 },
  };
}

// A cat tree: a carpeted base, a sisal scratching post and two platforms. The cat climbs to
// the middle platform, perches on the top one and comes down again, so the model has an
// anchor for each platform (seat 0 the middle one, seat 1 and the single anchor the top one).
// The post stands towards the back of the footprint and the cat sits in front of it.
export const CAT_TREE_PLATFORMS = { middle: 0.44, top: 0.86 };
const CAT_TREE_PLATE = 0.03;

function buildCatTree(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.3, targetW);
  const d = Math.max(0.3, targetD);
  const postZ = -d * 0.24;
  const platW = w * 0.94;
  const platD = d * 0.9;
  if (!ghost) ctx._addShadowBlob(g, w * 1.5, d * 1.5, 0, 0, 0.5);
  const carpet = ctx._stdMat("#b9a58a", 0.95);
  const rope = ctx._stdMat("#cdb27d", 0.95);
  const felt = ctx._stdMat("#8fa3a0", 0.92);
  const wood = ctx.kit.matWoodMid;
  const base = ctx._addRoundedBox(g, w, 0.045, d, 0, 0.0225, 0, carpet, 0.012);
  base.receiveShadow = true;
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, CAT_TREE_PLATFORMS.top, 16), rope);
  post.position.set(0, CAT_TREE_PLATFORMS.top / 2, postZ);
  post.castShadow = true;
  g.add(post);
  // Rope bands round the post read as a scratching post from a distance.
  for (let y = 0.1; y < CAT_TREE_PLATFORMS.top - 0.05; y += 0.12) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.006, 6, 16), wood);
    band.rotation.x = Math.PI / 2;
    band.position.set(0, y, postZ);
    g.add(band);
  }
  const middle = ctx._addRoundedBox(g, platW, CAT_TREE_PLATE, platD, 0, CAT_TREE_PLATFORMS.middle - CAT_TREE_PLATE / 2, 0, felt, 0.012);
  const top = ctx._addRoundedBox(g, platW, CAT_TREE_PLATE, platD, 0, CAT_TREE_PLATFORMS.top - CAT_TREE_PLATE / 2, 0, felt, 0.012);
  for (const platform of [middle, top]) { platform.castShadow = true; platform.receiveShadow = true; }
  // A low rim round the top platform: the lookout.
  const rim = ctx._addRoundedBox(g, platW, 0.035, 0.03, 0, CAT_TREE_PLATFORMS.top + 0.012, -platD / 2 + 0.015, carpet, 0.01);
  rim.castShadow = true;
  // A dangling toy from the middle platform.
  const string = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.16, 6), wood);
  string.position.set(platW * 0.32, CAT_TREE_PLATFORMS.middle - CAT_TREE_PLATE - 0.08, platD * 0.32);
  g.add(string);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), ctx._stdMat("#d66857", 0.7));
  ball.position.set(platW * 0.32, CAT_TREE_PLATFORMS.middle - CAT_TREE_PLATE - 0.19, platD * 0.32);
  g.add(ball);
  // The cat sits in front of the post, on top of each platform.
  const spot = (y) => ({ x: 0, y: y + 0.004, z: d * 0.1, yaw: 0 });
  return {
    liveTarget: null,
    height: CAT_TREE_PLATFORMS.top + 0.05,
    residentAnchor: spot(CAT_TREE_PLATFORMS.top),
    residentSeats: [spot(CAT_TREE_PLATFORMS.middle), spot(CAT_TREE_PLATFORMS.top)],
  };
}

// A small rubber ball on the floor. Its mesh is the one part that moves (a throw, a fetch, a nudge),
// so it is kept on the model; the anchors are a spot at its side for a pet (seat 0) and a spot
// a short step off for a person (seat 1), both facing it.
export const PET_BALL_RADIUS = 0.055;
// The pet stands at the ball's side looking at it; the person a short step off to the front (about
// half a metre, so a wall or a sofa rarely stands in the way), looking at the ball too.
export const PET_BALL_SPOTS = {
  pet: { x: -0.2, y: 0, z: 0.3, yaw: 2.55 },
  person: { x: 0.2, y: 0, z: 0.75, yaw: Math.PI },
};

function buildPetBall(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.2, 0.2, 0, 0, 0.45);
  const ball = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.SphereGeometry(PET_BALL_RADIUS, 18, 14), ctx._stdMat("#d9573f", 0.55));
  shell.castShadow = true;
  ball.add(shell);
  const band = new THREE.Mesh(new THREE.TorusGeometry(PET_BALL_RADIUS * 0.99, 0.008, 6, 22), ctx._stdMat("#f3e6c8", 0.6));
  ball.add(band);
  ball.position.set(0, PET_BALL_RADIUS, 0);
  g.add(ball);
  g.userData.ballMesh = ball;
  return {
    liveTarget: null,
    height: PET_BALL_RADIUS * 2,
    residentAnchor: PET_BALL_SPOTS.pet,
    residentSeats: [PET_BALL_SPOTS.pet, PET_BALL_SPOTS.person],
  };
}

// Radius is normalized so a hollow ceramic profile can follow a rectangular footprint.
function addOval(g, material, width, depth, y, z, profile) {
  const points = profile.map(([radius, height]) => new THREE.Vector2(radius, height));
  return addMesh(g, new THREE.LatheGeometry(points, 36), material, 0, y, z,
    { sx: width / 2, sz: depth / 2 });
}

export function buildBathtub(ctx, g, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 1.04, 0.75, 0, 0, 0.58);
  addOval(g, ctx._stdMat("#faf9f5", 0.25), 0.97, 0.64, 0, -0.06, [
    [0, 0], [0.76, 0], [0.83, 0.025], [0.9, 0.09], [0.99, 0.34],
    [1, 0.395], [0.98, 0.41], [0.91, 0.41], [0.89, 0.395],
    [0.85, 0.28], [0.73, 0.12], [0.58, 0.075], [0, 0.075],
  ]);
  addMesh(g, new THREE.CircleGeometry(1, 36), ctx._stdMat("#91d6dd", 0.18), 0, 0.335, -0.06,
    { rx: -Math.PI / 2, sx: 0.425, sy: 0.28 });
  const steel = ctx.kit.matStainless;
  ctx._addRoundedBox(g, 0.04, 0.53, 0.04, -0.32, 0.265, -0.36, steel, 0.012);
  ctx._addRoundedBox(g, 0.04, 0.035, 0.22, -0.32, 0.52, -0.27, steel, 0.01);
  ctx._addBox(g, 0.03, 0.04, 0.03, -0.32, 0.49, -0.18, steel);
}

// Keep the existing front approach and towel spot. Characters handle privacy on arrival.
function bathroomAnchors(w, d) {
  const inside = { x: 0, y: 0, z: 0, yaw: Math.PI };
  return {
    liveTarget: null,
    residentAnchor: inside,
    residentSeats: [inside, { ...inside, z: d / 2 + 0.25 }],
    showerApproach: { x: -w * 0.245, z: d / 2 },
  };
}

function buildToilet(ctx, g, w, d) {
  const china = ctx._stdMat("#f5f6f4", 0.24);
  const tw = Math.min(w, 0.56);
  const td = Math.min(d, 0.56);
  const z = td * 0.11;
  ctx._addRoundedBox(g, tw * 0.42, 0.22, td * 0.34, 0, 0.11, -td * 0.22, china, 0.028);
  ctx._addRoundedBox(g, tw * 0.46, 0.14, td * 0.24, 0, 0.27, -td * 0.27, china, 0.026);
  ctx._addRoundedBox(g, tw * 0.58, 0.27, td * 0.22, 0, 0.465, -td * 0.30, china, 0.032);
  ctx._addRoundedBox(g, tw * 0.60, 0.028, td * 0.24, 0, 0.604, -td * 0.30, china, 0.01);
  ctx._addRoundedBox(g, 0.056, 0.009, 0.028, 0, 0.622, -td * 0.30, ctx.kit.matStainless, 0.004);
  addOval(g, china, tw * 0.58, td * 0.62, 0, z, [
    [0, 0], [0.64, 0], [0.62, 0.13], [0.90, 0.24], [1, 0.31],
    [1, 0.345], [0.76, 0.345], [0.52, 0.24], [0, 0.22],
  ]);
  addOval(g, ctx._stdMat("#ffffff", 0.30), tw * 0.57, td * 0.61, 0.346, z, [
    [0.68, 0], [0.97, 0], [1, 0.012], [0.95, 0.022], [0.70, 0.022], [0.66, 0.012], [0.68, 0],
  ]);
  const water = addMesh(g, new THREE.CircleGeometry(1, 24), ctx._stdMat("#88cadc", 0.2),
    0, 0.265, z, { rx: -Math.PI / 2, sx: tw * 0.175, sy: td * 0.195 });
  const flush = new THREE.Group();
  for (const x of [-0.055, 0, 0.055]) {
    addMesh(flush, new THREE.SphereGeometry(0.022, 10, 8), china, x, x ? 0.34 : 0.37, 0.064);
  }
  flush.visible = false;
  flush.userData.preserveOnGlbSwap = true;
  g.add(flush);
  return {
    ...bathroomAnchors(w, d), height: 0.63,
    setToiletState(state) {
      g.userData.lastToiletState = state;
      flush.visible = state === "flush";
      water.position.y = flush.visible ? 0.313 : 0.265;
    },
  };
}

function buildShower(ctx, g, w, d, ghost) {
  const steel = ctx.kit.matStainless;
  const graphite = ctx._stdMat("#425462", 0.38);
  const rear = -d * 0.42;
  ctx._addRoundedBox(g, w, 0.055, d, 0, 0.0275, 0, ctx._stdMat("#e8efed", 0.5), 0.018);
  ctx._addBox(g, w * 0.55, 0.006, 0.034, 0, 0.056, -d * 0.26, graphite);
  ctx._addRoundedBox(g, 0.034, 1.49, 0.034, 0, 0.8, rear, steel, 0.012);
  ctx._addRoundedBox(g, 0.034, 0.034, -rear + 0.034, 0, 1.53, rear / 2, steel, 0.012);
  ctx._addRoundedBox(g, w * 0.4, 0.065, 0.07, 0, 0.78, rear, graphite, 0.02);
  addMesh(g, new THREE.CylinderGeometry(0.12, 0.136, 0.038, 28), graphite, 0, 1.495, 0);
  const glass = new THREE.MeshStandardMaterial({
    color: "#91d4df", transparent: true, opacity: 0.24, roughness: 0.12, depthWrite: false,
  });
  const edge = w / 2 - 0.014;
  ctx._addBox(g, 0.016, 1.33, d * 0.86, edge, 0.72, -d * 0.06, glass, false, false);
  ctx._addBox(g, 0.02, 0.013, d * 0.86, edge, 1.39, -d * 0.06, steel);
  const spray = new THREE.Group();
  const water = new THREE.MeshBasicMaterial({ color: "#80d4fd", transparent: true, opacity: 0.65, depthWrite: false });
  for (let i = 0; i < 7; i++) {
    const angle = i * Math.PI * 2 / 7;
    addMesh(spray, new THREE.CylinderGeometry(0.003, 0.006, 1.41, 5), water,
      Math.cos(angle) * 0.088, 0.77, Math.sin(angle) * 0.088);
  }
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.45, depthWrite: false });
    const puff = addMesh(spray, new THREE.SphereGeometry(0.055, 8, 6), mat, (i - 1) * 0.12, 0.15 + i * 0.09, 0.09);
    if (!ghost) ctx.breezeFX?.push({ mesh: puff, mat, baseY: puff.position.y, vertical: true, phase: i * 0.5 });
  }
  spray.visible = false;
  g.add(spray);
  return { ...bathroomAnchors(w, d), height: 1.55, setShowering(on) { spray.visible = Boolean(on); } };
}

function buildWashbasin(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.36, targetW);
  const d = Math.max(0.28, targetD);
  const counterH = 0.58;
  const topT = 0.032;
  const bowlZ = d * 0.06;

  if (!ghost) ctx._addShadowBlob(g, w * 1.2, d * 1.2, 0, 0, 0.5);
  const ceramic = ctx._stdMat("#faf9f6", 0.26);
  const sage = ctx._stdMat("#8ba8a0", 0.68);
  const chrome = ctx.kit.matStainless;
  for (const lx of [-w * 0.40, w * 0.40]) {
    for (const lz of [-d * 0.37, d * 0.37]) {
      addMesh(g, new THREE.CylinderGeometry(0.022, 0.016, 0.12, 8), sage, lx, 0.06, lz);
    }
  }
  ctx._addRoundedBox(g, w * 0.96, 0.43, d * 0.94, 0, 0.335, 0, sage, 0.012);
  ctx._addBox(g, w * 0.90, 0.008, 0.006, 0, 0.335, d * 0.47, ctx.kit.matMetalDark);
  ctx._addBox(g, w * 0.27, 0.010, 0.012, 0, 0.435, d * 0.482, chrome, false, false);
  ctx._addBox(g, w * 0.27, 0.010, 0.012, 0, 0.225, d * 0.482, chrome, false, false);
  ctx._addRoundedBox(g, w, topT, d, 0, counterH - topT / 2, 0, ceramic, 0.008);
  addOval(g, ceramic, w * 0.78, d * 0.66, counterH, bowlZ, [
    [0, 0], [0.76, 0], [0.92, 0.03], [1, 0.085], [0.99, 0.095],
    [0.92, 0.095], [0.84, 0.048], [0.65, 0.02], [0, 0.016],
  ]);
  addMesh(g, new THREE.CylinderGeometry(0.014, 0.014, 0.004, 12), ctx.kit.matMetalDark, 0, counterH + 0.018, bowlZ);

  // The mixer tap: a base, a neck and a spout reaching over the bowl, one lever.
  const tapZ = -d * 0.39;
  const neckH = 0.15;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.03, 14), chrome);
  base.position.set(0, counterH + 0.015, tapZ);
  g.add(base);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, neckH, 10), chrome);
  neck.position.set(0, counterH + 0.03 + neckH / 2, tapZ);
  g.add(neck);
  const spoutLength = bowlZ - tapZ;
  const spoutY = counterH + 0.03 + neckH;
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, spoutLength, 10), chrome);
  spout.rotation.x = Math.PI / 2;
  spout.position.set(0, spoutY, tapZ + spoutLength / 2);
  g.add(spout);
  ctx._addBox(g, 0.05, 0.012, 0.014, 0.034, counterH + 0.06, tapZ, chrome, false, false);

  // The running water: a thin clear stream from the spout into the bowl, and two splash puffs
  // that the scene animates like other wisps (reduced motion keeps them still).
  const waterMat = new THREE.MeshBasicMaterial({ color: "#8fd3f4", transparent: true, opacity: 0.7, depthWrite: false });
  const streamH = spoutY - (counterH + 0.02);
  const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0075, streamH, 8), waterMat);
  stream.position.set(0, counterH + 0.02 + streamH / 2, bowlZ);
  const water = new THREE.Group();
  water.visible = false;
  water.userData.preserveOnGlbSwap = true;
  water.add(stream);
  const puffs = [];
  for (let i = 0; i < 2; i++) {
    const material = new THREE.MeshBasicMaterial({ color: "#d8f0fb", transparent: true, opacity: 0.5, depthWrite: false });
    const puff = new THREE.Mesh(new THREE.SphereGeometry(0.014 + i * 0.004, 8, 6), material);
    const baseY = counterH + 0.03 + i * 0.03;
    puff.position.set((i - 0.5) * 0.04, baseY, bowlZ);
    water.add(puff);
    puffs.push({ mesh: puff, mat: material, baseY, vertical: true, phase: i * 0.5 });
  }
  g.add(water);
  if (!ghost) ctx.breezeFX?.push(...puffs);

  const setRunning = (on) => {
    water.visible = Boolean(on);
  };
  setRunning(false);

  return {
    liveTarget: null,
    height: spoutY + 0.009,
    residentAnchor: { x: 0, y: 0, z: d / 2 + 0.2, yaw: Math.PI },
    contacts: { basin: [0, counterH + 0.072, bowlZ + d * 0.11], front: d / 2 },
    setRunning,
  };
}

// Thin wall fixtures share a vertical mounting plane. Resident anchors stay on the floor.
function wallFixture(parent, center, height, depth, back) {
  const face = new THREE.Group();
  face.name = "wall-fixture";
  face.position.set(0, center, -depth / 2 + back);
  parent.add(face);
  parent.userData.mount = { center, indicator: center + height / 2 + 0.06 };
  return face;
}

// The column follows a fresh reading in degrees Celsius and rests grey otherwise.
export const THERMOMETER_RANGE = { min: -10, max: 40, neutral: 21 };

function buildThermometer(ctx, parent, depth) {
  const g = wallFixture(parent, 1.06, 0.37, depth, 0.015);
  const tubeH = 0.24;
  const tubeY = -0.1;
  ctx._addRoundedBox(g, 0.125, 0.37, 0.03, 0, 0, 0, ctx.kit.matWoodMid, 0.012);
  ctx._addRoundedBox(g, 0.105, 0.35, 0.008, 0, 0, 0.015, ctx._stdMat("#fff5df", 0.55), 0.004);
  // Leave the column visible through the tube, even at the room camera's scale.
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, tubeH, 12),
    new THREE.MeshStandardMaterial({ color: "#eef6fa", roughness: 0.2, transparent: true, opacity: 0.23, depthWrite: false }));
  glass.position.set(0, tubeY + tubeH / 2, 0.033);
  g.add(glass);
  const bulbMat = new THREE.MeshStandardMaterial({ color: "#d9473f", roughness: 0.35 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 10), bulbMat);
  bulb.position.set(0, tubeY - 0.004, 0.033);
  g.add(bulb);
  // The column: a unit-height cylinder, scaled to the reading.
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 1, 10), bulbMat);
  column.castShadow = false;
  g.add(column);
  for (let tick = 0; tick < 6; tick++) {
    ctx._addBox(g, tick % 5 === 0 ? 0.028 : 0.018, 0.004, 0.004, 0.03, tubeY + 0.02 + tick * 0.04, 0.02, ctx.kit.matMetalDark, false, false);
  }
  const setReading = (celsius) => {
    const usable = Number.isFinite(celsius);
    const value = usable ? celsius : THERMOMETER_RANGE.neutral;
    const span = THERMOMETER_RANGE.max - THERMOMETER_RANGE.min;
    const fraction = Math.max(0.04, Math.min(1, (value - THERMOMETER_RANGE.min) / span));
    const height = fraction * (tubeH - 0.02);
    column.scale.set(1, height, 1);
    column.position.set(0, tubeY + height / 2, 0.033);
    bulbMat.color.set(usable ? "#d9473f" : "#9aa1a8");
  };
  setReading(null);
  return {
    liveTarget: { kind: "thermometer", setReading },
    height: 1.245,
    residentAnchor: { x: 0, y: 0, z: 0.28, yaw: Math.PI },
  };
}

// A humidifier / dehumidifier unit: a cylindrical body with a translucent tank and a status light.
// One model serves both roles; the scene colors the light by the bound entity's device class and
// shows the mist only while a real humidifier is on. Nothing here is ever switched by a resident.
function buildHumidifier(ctx, g, targetW, targetD, ghost) {
  ctx._addRoundedBox(g, 0.26, 0.36, 0.22, 0, 0.18, 0, ctx._stdMat("#f1f3f4", 0.46), 0.05);
  ctx._addBox(g, 0.24, 0.02, 0.2, 0, 0.012, 0, ctx.kit.matMetalDark, false, false);
  const tank = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.095, 0.22, 18),
    new THREE.MeshStandardMaterial({ color: "#bfe6f5", transparent: true, opacity: 0.55, roughness: 0.15 }),
  );
  tank.position.set(0, 0.47, 0);
  tank.castShadow = false;
  // The tank lifts out toward whoever empties it, with its water and its lid (MOT-11).
  const drawer = new THREE.Group();
  drawer.name = "tank";
  g.add(drawer);
  drawer.add(tank);
  const water = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.088, 0.13, 18), ctx._stdMat("#7ec8ea", 0.2));
  water.position.set(0, 0.425, 0);
  water.castShadow = false;
  drawer.add(water);
  ctx._addRoundedBox(drawer, 0.13, 0.025, 0.12, 0, 0.592, 0, ctx._stdMat("#dfe4e7", 0.5), 0.01);
  const ledMat = new THREE.MeshStandardMaterial({ color: "#89949e", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
  ctx._addBox(g, 0.05, 0.016, 0.01, 0, 0.27, 0.112, ledMat, false, false);
  const mist = new THREE.Group();
  mist.visible = false;
  const puffs = [];
  for (let i = 0; i < 3; i++) {
    const material = new THREE.MeshBasicMaterial({ color: "#eaf7fc", transparent: true, opacity: 0.5, depthWrite: false });
    const puff = new THREE.Mesh(new THREE.SphereGeometry(0.03 + i * 0.008, 8, 6), material);
    const baseY = 0.64 + i * 0.05;
    puff.position.set((i - 1) * 0.025, baseY, 0);
    mist.add(puff);
    puffs.push({ mesh: puff, mat: material, baseY, vertical: true, phase: i * 0.33 });
  }
  g.add(mist);
  if (!ghost) ctx.breezeFX?.push(...puffs);
  g.userData.contacts = {
    tank: { model: drawer, node: drawer, at: [0, 0.47, 0.092] },
    // The tank is round: the hands take it on the two sides of whoever stands there.
    sides: { at: [0, 0.44, 0.02], radius: 0.09 },
    fill: [0, 0.605, 0],
    drawer,
    // The unit stands back from the rim of its table, so a body may lean over the rim.
    front: 0.12,
  };
  return {
    liveTarget: { kind: "humidifier", ledMat, mist },
    height: 0.62,
    residentAnchor: { x: 0, y: 0, z: 0.3, yaw: Math.PI },
  };
}

// A small pedestal fan: a round foot, a pole, a motor, a guard ring with four blades and a faint breeze
// that shows while the bound entity is on. The blades are static (a fixed, slightly twisted pose).
function buildFan(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.4, 0.4, 0, 0, 0.5);
  const white = ctx._stdMat("#eceff1", 0.5);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.025, 20), ctx.kit.matMetalDark);
  foot.position.y = 0.0125;
  g.add(foot);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, 0.5, 10), white);
  pole.position.y = 0.275;
  g.add(pole);
  const head = new THREE.Group();
  head.position.set(0, 0.6, 0);
  g.add(head);
  const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.07, 14), white);
  motor.rotation.x = Math.PI / 2;
  motor.position.z = -0.03;
  head.add(motor);
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.007, 6, 28), ctx.kit.matStainless);
  guard.position.z = 0.02;
  head.add(guard);
  const bladeMat = ctx._stdMat("#9ec3d6", 0.4);
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.045, 0.006), bladeMat);
    const angle = (i * Math.PI) / 2 + 0.35;
    blade.position.set(Math.cos(angle) * 0.07, Math.sin(angle) * 0.07, 0.018);
    blade.rotation.z = angle;
    head.add(blade);
  }
  let breezeGroup = null;
  if (!ghost) {
    breezeGroup = new THREE.Group();
    breezeGroup.visible = false;
    for (let i = 0; i < 3; i++) {
      const material = new THREE.MeshBasicMaterial({ color: "#d8f1ff", transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
      const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.03), material);
      ribbon.position.set(0, 0.6 + (i - 1) * 0.07, 0.2 + i * 0.08);
      breezeGroup.add(ribbon);
      ctx.breezeFX?.push({ mesh: ribbon, mat: material, baseZ: 0.2 + i * 0.08, phase: i * 1.3 });
    }
    g.add(breezeGroup);
  }
  return {
    liveTarget: { kind: "fan", breezeGroup },
    height: 0.78,
    residentAnchor: { x: 0, y: 0, z: 0.32, yaw: Math.PI },
  };
}

// A small desktop circulator: a round foot, a short neck, and a round head tilted upward so the air
// travels across the room. Same breeze as the pedestal fan while the bound entity is on.
function buildCirculator(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.34, 0.34, 0, 0, 0.5);
  const body = ctx._stdMat("#dfe5e8", 0.5);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.115, 0.04, 20), body);
  foot.position.y = 0.02;
  g.add(foot);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.12, 12), ctx.kit.matMetalDark);
  neck.position.y = 0.1;
  g.add(neck);
  const head = new THREE.Group();
  head.position.set(0, 0.25, 0);
  head.rotation.x = -0.5;
  g.add(head);
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.1, 24), body);
  shell.rotation.x = Math.PI / 2;
  head.add(shell);
  const grille = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.008, 6, 26), ctx.kit.matStainless);
  grille.position.z = 0.055;
  head.add(grille);
  const bladeMat = ctx._stdMat("#8fb6c9", 0.4);
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.006), bladeMat);
    const angle = (i * Math.PI * 2) / 3 + 0.3;
    blade.position.set(Math.cos(angle) * 0.06, Math.sin(angle) * 0.06, 0.04);
    blade.rotation.z = angle;
    head.add(blade);
  }
  let breezeGroup = null;
  if (!ghost) {
    breezeGroup = new THREE.Group();
    breezeGroup.visible = false;
    for (let i = 0; i < 3; i++) {
      const material = new THREE.MeshBasicMaterial({ color: "#d8f1ff", transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
      const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.03), material);
      ribbon.position.set(0, 0.3 + (i - 1) * 0.06, 0.2 + i * 0.08);
      breezeGroup.add(ribbon);
      ctx.breezeFX?.push({ mesh: ribbon, mat: material, baseZ: 0.2 + i * 0.08, phase: i * 1.3 });
    }
    g.add(breezeGroup);
  }
  return {
    liveTarget: { kind: "fan", breezeGroup },
    height: 0.4,
    residentAnchor: { x: 0, y: 0, z: 0.3, yaw: Math.PI },
  };
}

// The controller displays the two temperatures in the bound climate's own unit.
function buildThermostat(ctx, parent, depth, ghost) {
  const g = wallFixture(parent, 1.04, 0.285, depth, 0.0525);
  g.position.y = 0;
  const shell = ctx._stdMat("#f6f4ef", 0.4);
  const ink = ctx.kit.matMetalDark;
  ctx._addRoundedBox(g, 0.35, 0.285, 0.065, 0, 1.04, -0.02, shell, 0.022);
  ctx._addRoundedBox(g, 0.302, 0.152, 0.018, 0, 1.078, 0.014, ink, 0.008);
  for (const x of [-0.102, 0.102]) {
    ctx._addBox(g, 0.045, 0.008, 0.006, x, 0.951, 0.015, ink);
  }
  ctx._addBox(g, 0.008, 0.044, 0.006, 0.102, 0.951, 0.015, ink);
  const lamp = new THREE.MeshBasicMaterial({ color: "#869299" });
  addMesh(g, new THREE.CylinderGeometry(0.015, 0.015, 0.008, 16), lamp, 0, 0.951, 0.015, { rx: Math.PI / 2 });
  let texture;
  if (!ghost && typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = 384;
    canvas.height = 180;
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const display = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
    display.addEventListener("dispose", () => texture.dispose());
    addMesh(g, new THREE.PlaneGeometry(0.29, 0.136), display, 0, 1.078, 0.025);
  }
  let previous;
  const degrees = value => Number.isFinite(value) ? Number(value.toFixed(1)) + "°" : "--";
  function setClimate(binding) {
    const connected = binding?.domain === "climate" && !["unknown", "unavailable"].includes(binding.state);
    const heating = connected && !["off", "cool", "fan_only", "dry"].includes(binding.state)
      && binding.hvac_action === "heating";
    lamp.color.set(heating ? "#ff7d36" : connected && binding.state !== "off" ? "#74daca" : "#869299");
    if (!texture) return;
    const current = degrees(connected ? binding.current_temperature : null);
    const target = degrees(connected ? binding.temperature : null);
    const key = current + "/" + target;
    if (previous === key) return;
    previous = key;
    const pen = texture.image.getContext("2d");
    pen.clearRect(0, 0, 384, 180);
    pen.textAlign = "center";
    pen.fillStyle = "#f4fffc";
    pen.font = "bold 100px sans-serif";
    pen.fillText(current, 192, 99);
    pen.fillStyle = "#9fdad7";
    pen.font = "bold 53px sans-serif";
    pen.fillText("→ " + target, 192, 161);
    texture.needsUpdate = true;
  }
  setClimate(null);
  return { height: 1.183, liveTarget: { kind: "thermostat", setClimate, lamp } };
}

// An electric space heater: a boxy cream body on two feet with a front grille whose bars glow orange
// while the bound switch is on (or the climate heats). Residents stand in front of it, hands out.
function buildHeater(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.42, 0.28, 0, 0, 0.5);
  const body = ctx._stdMat("#e9e3d6", 0.5);
  for (const side of [-1, 1]) ctx._addBox(g, 0.05, 0.03, 0.14, side * 0.12, 0.015, 0, ctx.kit.matMetalDark, false, false);
  ctx._addRoundedBox(g, 0.32, 0.4, 0.12, 0, 0.23, 0, body, 0.035);
  ctx._addBox(g, 0.26, 0.26, 0.012, 0, 0.26, 0.062, ctx.kit.matMetalDark, false, false);
  const elementMat = new THREE.MeshStandardMaterial({ color: "#6b6b6b", emissive: "#000000", emissiveIntensity: 0, roughness: 0.5 });
  for (let i = 0; i < 4; i++) ctx._addBox(g, 0.22, 0.022, 0.014, 0, 0.17 + i * 0.065, 0.07, elementMat, false, false);
  const knobMat = ctx._stdMat("#8a5a3a", 0.6);
  ctx._addBox(g, 0.04, 0.04, 0.02, -0.09, 0.42, 0.06, knobMat, false, false);
  let glow = null;
  if (!ghost) {
    glow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.3),
      new THREE.MeshBasicMaterial({ color: "#ff9a4d", transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
    );
    glow.position.set(0, 0.26, 0.16);
    glow.visible = false;
    g.add(glow);
  }
  const setOn = (on) => {
    elementMat.color.set(on ? "#ff8a3d" : "#6b6b6b");
    elementMat.emissive.set(on ? "#ff5a1e" : "#000000");
    elementMat.emissiveIntensity = on ? 1.1 : 0;
    if (glow) glow.visible = Boolean(on);
  };
  return {
    liveTarget: { kind: "heater", setOn },
    height: 0.45,
    residentAnchor: { x: 0, y: 0, z: 0.32, yaw: Math.PI },
  };
}

// An electric blanket: a thin quilted pad that lies on a bed or a sofa (a floor-covering layer, so it
// may overlap them), with a cable and a small controller whose light is lit while the bound switch is on.
// A pet that curls up on it lies at the pad's height.
export const BLANKET_TOP = 0.32;

function buildElectricBlanket(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.4, targetW * 0.96);
  const d = Math.max(0.4, targetD * 0.96);
  const padMat = new THREE.MeshStandardMaterial({ color: "#c9806f", emissive: "#000000", emissiveIntensity: 0, roughness: 0.92 });
  ctx._addRoundedBox(g, w, 0.025, d, 0, BLANKET_TOP - 0.0125, 0, padMat, 0.012, false, true);
  const stripeMat = ctx._stdMat("#b36b5a", 0.9);
  for (let i = -2; i <= 2; i++) ctx._addBox(g, 0.014, 0.004, d * 0.94, (i * w) / 5.5, BLANKET_TOP + 0.001, 0, stripeMat, false, false);
  const boxMat = ctx._stdMat("#f2efe8", 0.5);
  ctx._addRoundedBox(g, 0.1, 0.03, 0.06, w / 2 - 0.08, BLANKET_TOP + 0.012, d / 2 - 0.06, boxMat, 0.008, false, true);
  const ledMat = new THREE.MeshStandardMaterial({ color: "#89949e", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
  ctx._addBox(g, 0.018, 0.006, 0.018, w / 2 - 0.06, BLANKET_TOP + 0.029, d / 2 - 0.06, ledMat, false, false);
  const setOn = (on) => {
    padMat.color.set(on ? "#e0845c" : "#c9806f");
    padMat.emissive.set(on ? "#ff7a3a" : "#000000");
    padMat.emissiveIntensity = on ? 0.28 : 0;
    ledMat.color.set(on ? "#ffb35c" : "#89949e");
    ledMat.emissive.set(on ? "#ff8a2e" : "#000000");
    ledMat.emissiveIntensity = on ? 1.2 : 0;
  };
  return {
    liveTarget: { kind: "electric_blanket", setOn },
    height: BLANKET_TOP,
    residentAnchor: { x: 0, y: BLANKET_TOP, z: 0, yaw: 0 },
  };
}

// A robot charging station: a round dock with a short back post and a status light. The light pulses
// (the scene animates it) only while a robot charges there; setCharging is driven by the residents.
function buildChargingStation(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.4, 0.4, 0, 0, 0.5);
  const dock = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.035, 24), ctx._stdMat("#cfd6db", 0.5));
  dock.position.y = 0.0175;
  dock.receiveShadow = true;
  g.add(dock);
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.012, 24), ctx.kit.matMetalDark);
  pad.position.y = 0.041;
  g.add(pad);
  ctx._addRoundedBox(g, 0.1, 0.22, 0.05, 0, 0.145, -0.12, ctx._stdMat("#e8ecee", 0.5), 0.02);
  const ledMat = new THREE.MeshStandardMaterial({ color: "#89949e", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
  ctx._addBox(g, 0.05, 0.03, 0.012, 0, 0.2, -0.092, ledMat, false, false);
  const fx = { mat: ledMat, active: false };
  if (!ghost) ctx.pulseFX?.push(fx);
  const setCharging = (on) => {
    fx.active = Boolean(on);
    ledMat.color.set(on ? "#7dffb0" : "#89949e");
    ledMat.emissive.set(on ? "#2ee88a" : "#000000");
    ledMat.emissiveIntensity = on ? 0.9 : 0;
  };
  return {
    liveTarget: null,
    height: 0.26,
    residentAnchor: { x: 0, y: 0.05, z: 0.02, yaw: 0 },
    setCharging,
  };
}

// Household appliances (O-11b). Each has a status light, a door glass that tints while a cycle
// runs and a small "load" (clothes or plates) that shows behind it only then; the scene drives
// them with applyAppliancePhase() from the bound entity. Nothing here is ever switched by a
// resident; hands only open the drawn door, and never while a cycle runs (ACT-56..58). The washer keeps its inline model in furniture.js and shares addDoorLoad.
export function addDoorLoad(ctx, parent, y, z, radius) {
  const load = new THREE.Group();
  load.visible = false;
  load.position.y = y;
  const colors = ["#e9a0a6", "#8fbfe3", "#f4d98f"];
  for (const [index, color] of colors.entries()) {
    const blob = new THREE.Mesh(new THREE.SphereGeometry(radius * (0.42 - index * 0.05), 10, 8), ctx._stdMat(color, 0.9));
    const angle = index * 2.1 + 0.4;
    blob.position.set(Math.cos(angle) * radius * 0.42, Math.sin(angle) * radius * 0.42, z);
    blob.castShadow = false;
    load.add(blob);
  }
  parent.add(load);
  return load;
}

function applianceLight(ctx, g, x, y, z) {
  const ledMat = new THREE.MeshStandardMaterial({ color: "#89949e", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
  ctx._addBox(g, 0.05, 0.016, 0.01, x, y, z, ledMat, false, false);
  return ledMat;
}

function buildDryer(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.62, 0.58, 0, 0, 0.62);
  ctx._addRoundedBox(g, 0.54, 0.68, 0.52, 0, 0.34, 0, ctx._stdMat("#e9eef2", 0.45), 0.045);
  ctx._addBox(g, 0.46, 0.09, 0.02, 0, 0.6, 0.265, ctx.kit.matMetalDark);
  const ledMat = applianceLight(ctx, g, 0.17, 0.6, 0.277);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.04, 18), ctx.kit.matStainless);
  rim.rotation.x = Math.PI / 2;
  rim.position.set(0, 0.3, 0.26);
  g.add(rim);
  const glassMat = new THREE.MeshStandardMaterial({ color: "#283542", emissive: "#000000", emissiveIntensity: 0, roughness: 0.2 });
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.125, 0.05, 16), glassMat);
  glass.rotation.x = Math.PI / 2;
  glass.position.set(0, 0.3, 0.265);
  g.add(glass);
  // A row of vent slots under the door tells it from the washer.
  for (let i = -2; i <= 2; i++) ctx._addBox(g, 0.05, 0.008, 0.006, i * 0.07, 0.07, 0.262, ctx.kit.matMetalDark, false, false);
  const load = addDoorLoad(ctx, g, 0.3, 0.294, 0.12);
  return {
    contacts: { glass: [0, 0.3, 0.29] },
    liveTarget: { kind: "appliance", ledMat, glassMat, load, rotatingLoad: true },
    height: 0.68,
    residentAnchor: { x: 0, y: 0, z: 0.5, yaw: Math.PI },
  };
}

const RACK_IN = 0.12;
// The door hinges well up the front, so that a resident reaches its handle and the rack on straight
// legs (MOT-11).
const HINGE = 0.25;
function buildDishwasher(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.58, 0.54, 0, 0, 0.62);
  ctx._addRoundedBox(g, 0.5, 0.62, 0.46, 0, 0.31, 0, ctx.kit.matStainless, 0.035);
  ctx._addBox(g, 0.5, 0.02, 0.466, 0, 0.62, 0, ctx.kit.matMetalDark);
  const ledMat = applianceLight(ctx, g, 0.16, 0.575, 0.236);
  // The door folds down on its lower edge over a dark tub (ACT-56, ACT-57).
  ctx._addBox(g, 0.37, 0.23, 0.004, 0, HINGE + 0.12, 0.231, ctx._stdMat("#26303a", 0.9), false, false);
  const door = new THREE.Group();
  door.position.set(0, HINGE, 0.236);
  ctx._addRoundedBox(g, 0.4, HINGE - 0.05, 0.012, 0, (HINGE + 0.02) / 2, 0.232, ctx._stdMat("#dfe5e8", 0.4), 0.006);
  g.add(door);
  ctx._addRoundedBox(door, 0.4, 0.24, 0.02, 0, 0.12, 0, ctx._stdMat("#dfe5e8", 0.4), 0.008);
  ctx._addRoundedBox(door, 0.34, 0.02, 0.026, 0, 0.214, 0.018, ctx.kit.matMetalDark, 0.008);
  const glassMat = new THREE.MeshStandardMaterial({ color: "#283542", emissive: "#000000", emissiveIntensity: 0, roughness: 0.2 });
  const window = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.155, 0.012), glassMat);
  window.position.set(0, 0.105, 0.007);
  door.add(window);
  // The rack rides out over the open door. Its plates are the ones put in or taken out by hand.
  const rack = new THREE.Group();
  rack.position.set(0, HINGE + 0.025, RACK_IN);
  rack.visible = false;
  g.add(rack);
  for (const [y, z] of [[0.012, -0.07], [0.012, 0.07], [0.045, 0.075]]) ctx._addBox(rack, 0.39, 0.008, 0.008, 0, y, z, ctx.kit.matMetalDark, false, false);
  for (let i = -2; i <= 2; i++) ctx._addBox(rack, 0.006, 0.03, 0.14, i * 0.066, 0.015, 0, ctx.kit.matMetalDark, false, false);
  // On the side of the right hand; the left one keeps the pile over the other half.
  const slots = [0.188, 0.169, 0.15, 0.131].map((x) => [x, 0.085, 0]);
  const plates = slots.map((at) => {
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.056, 0.012, 18), ctx._stdMat("#f4efe6", 0.4));
    plate.rotation.z = Math.PI / 2;
    plate.position.fromArray(at);
    plate.visible = false;
    rack.add(plate);
    return plate;
  });
  // The start button at the end of the door, where a resident reaches it (MOT-11).
  ctx._addBox(door, 0.03, 0.02, 0.01, 0.18, 0.188, 0.012, ctx.kit.matMetalDark);
  // The plates behind the window: a rack of upright discs.
  const load = new THREE.Group();
  load.visible = false;
  for (let i = -2; i <= 2; i++) {
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.008, 14), ctx._stdMat("#f4efe6", 0.4));
    plate.rotation.z = Math.PI / 2;
    plate.position.set(i * 0.055, 0.105, 0.009);
    plate.castShadow = false;
    load.add(plate);
  }
  door.add(load);
  return {
    liveTarget: { kind: "appliance", ledMat, glassMat, load },
    height: 0.62,
    residentAnchor: { x: 0, y: 0, z: 0.5, yaw: Math.PI },
    // Plates are handled from beside the open door, not from where it folds down (MOT-11).
    sideAnchor: { x: 0.39, y: 0, z: 0.42, yaw: -1.25 },
    contacts: {
      glass: [0, HINGE + 0.105, 0.25],
      dishes: { model: g, door, rack, plates, slots, load, handle: [0.215, 0.214, 0.034], rim: [0.14, 0.045, 0.075], button: [0.18, HINGE + 0.188, 0.253], in: RACK_IN, out: 0.39 },
    },
  };
}

// Single-spout dispenser with a recessed cup bay.
function buildWaterPurifier(ctx, g, targetW, targetD, ghost) {
  const shell = ctx._stdMat("#f7f4ec", 0.38);
  const inset = ctx._stdMat("#344650", 0.42);
  ctx._addRoundedBox(g, 0.23, 0.44, 0.17, 0, 0.22, -0.058, shell, 0.025);
  ctx._addRoundedBox(g, 0.23, 0.145, 0.29, 0, 0.375, 0, shell, 0.023);
  ctx._addRoundedBox(g, 0.17, 0.26, 0.012, 0, 0.172, 0.028, inset, 0.005);
  ctx._addRoundedBox(g, 0.22, 0.045, 0.29, 0, 0.023, 0, shell, 0.012);
  ctx._addRoundedBox(g, 0.17, 0.009, 0.104, 0, 0.049, 0.086, inset, 0.004);
  ctx._addRoundedBox(g, 0.116, 0.045, 0.008, 0, 0.375, 0.145, inset, 0.004);
  ctx._addBox(g, 0.065, 0.008, 0.004, 0, 0.375, 0.15, ctx._stdMat("#69d6fc", 0.2));
  // The stand and projecting spout leave space for a resident-sized mug.
  ctx._addRoundedBox(g, 0.055, 0.034, 0.085, -0.022, 0.31, 0.155, inset, 0.008);
  addMesh(g, new THREE.CylinderGeometry(0.025, 0.016, 0.046, 14), inset, -0.022, 0.28, 0.17);
  const stream = new THREE.Group();
  stream.position.set(-0.022, 0.257, 0.17);
  stream.scale.y = 0.06;
  addMesh(stream, new THREE.CylinderGeometry(0.005, 0.005, 1, 8), ctx._stdMat("#7ac7f2", 0.2), 0, -0.5, 0);
  stream.visible = false;
  g.add(stream);
  g.userData.waterStream = stream;
  return {
    contacts: { spout: { node: stream, at: [0, 0, 0] } },
    height: 0.4475,
    residentAnchor: { x: 0, y: 0, z: 0.36, yaw: Math.PI },
  };
}

// Notice objects (O-11d). They only show what a bound entity says (a ring, mail, an event, an alarm
// time, a low battery) and residents react to them; nothing here is ever switched or sent anywhere.
// Video doorbell with a recessed lens and a ring that lights up on a recent press.
function buildDoorbell(ctx, parent, depth) {
  const g = wallFixture(parent, 1.02, 0.26, depth, 0.0275);
  const dark = ctx.kit.matMetalDark;
  ctx._addRoundedBox(g, 0.14, 0.26, 0.055, 0, 0, 0, ctx._stdMat("#f1f0eb", 0.45), 0.022);
  ctx._addRoundedBox(g, 0.117, 0.106, 0.014, 0, 0.056, 0.026, dark, 0.007);
  addMesh(g, new THREE.CylinderGeometry(0.031, 0.031, 0.009, 24), ctx.kit.matStainless,
    0, 0.056, 0.035, { rx: Math.PI / 2 });
  addMesh(g, new THREE.CylinderGeometry(0.023, 0.023, 0.008, 24), ctx._stdMat("#142839", 0.13),
    0, 0.056, 0.04, { rx: Math.PI / 2 });
  addMesh(g, new THREE.TorusGeometry(0.036, 0.005, 8, 24), dark, 0, -0.055, 0.028);
  const buttonMat = new THREE.MeshStandardMaterial({ color: "#c9d0d4", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
  const button = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.014, 24), buttonMat);
  button.rotation.x = Math.PI / 2;
  button.position.set(0, -0.055, 0.032);
  g.add(button);
  const setRinging = (on) => {
    buttonMat.color.set(on ? "#ffd27a" : "#c9d0d4");
    buttonMat.emissive.set(on ? "#ffb23e" : "#000000");
    buttonMat.emissiveIntensity = on ? 1.2 : 0;
  };
  return {
    liveTarget: { kind: "doorbell", setRinging },
    height: 1.15,
    residentAnchor: { x: 0, y: 0, z: 0.28, yaw: Math.PI },
  };
}

// A mailbox on a post: a red box with a door and a flag that stands up while the bound sensor says
// there is mail (setFlag).
function buildMailbox(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.34, 0.34, 0, 0, 0.45);
  ctx._addBox(g, 0.1, 0.02, 0.1, 0, 0.01, 0, ctx.kit.matMetalDark);
  ctx._addBox(g, 0.05, 0.3, 0.05, 0, 0.17, 0, ctx.kit.matWoodMid);
  const red = ctx._stdMat("#d66857", 0.72);
  ctx._addRoundedBox(g, 0.2, 0.13, 0.26, 0, 0.375, 0, red, 0.03);
  ctx._addBox(g, 0.12, 0.02, 0.012, 0, 0.385, 0.134, ctx.kit.matMetalDark, false, false);
  const flag = new THREE.Group();
  flag.position.set(0.105, 0.4, -0.03);
  ctx._addBox(flag, 0.012, 0.1, 0.012, 0, 0.05, 0, ctx.kit.matMetalDark, false, false);
  ctx._addBox(flag, 0.012, 0.045, 0.07, 0, 0.095, 0.035, ctx._stdMat("#f2c14e", 0.6), false, false);
  g.add(flag);
  const setFlag = (up) => {
    const raised = Boolean(up);
    g.userData.lastFlagUp = raised;
    flag.rotation.x = raised ? 0 : Math.PI / 2;
  };
  setFlag(false);
  // The front door swings on its right edge over a dark opening with a letter in it (ACT-62). The
  // GLB body has the same front, so the whole group moves over to it (mountMailbox).
  const front = new THREE.Group();
  front.name = "mailbox-front";
  front.userData.preserveOnGlbSwap = true;
  ctx._addBox(front, 0.14, 0.09, 0.0125, 0, 0.372, 0.1363, ctx._stdMat("#3a2622", 0.9), false, false);
  const letter = new THREE.Group();
  letter.position.set(0, 0.368, 0.1445);
  letter.visible = false;
  ctx._addBox(letter, 0.1, 0.064, 0.003, 0, 0, 0, ctx._stdMat("#fff6e2", 0.85), false, false);
  ctx._addBox(letter, 0.016, 0.018, 0.001, -0.036, 0.018, 0.002, ctx._stdMat("#4f86b5", 0.8), false, false);
  const door = new THREE.Group();
  door.position.set(0.078, 0.372, 0.149);
  ctx._addRoundedBox(door, 0.156, 0.104, 0.012, -0.078, 0, 0, ctx._stdMat("#c25745", 0.72), 0.005);
  ctx._addBox(door, 0.09, 0.012, 0.004, -0.078, 0.022, 0.007, ctx.kit.matMetalDark, false, false);
  ctx._addRoundedBox(door, 0.014, 0.03, 0.014, -0.138, -0.01, 0.011, ctx._stdMat("#f2c14e", 0.6), 0.004);
  front.add(letter, door);
  g.add(front);
  return {
    liveTarget: { kind: "mailbox", setFlag },
    height: 0.45,
    residentAnchor: { x: 0, y: 0, z: 0.36, yaw: Math.PI },
    contacts: { mailbox: { front, door, letter, knob: [-0.138, -0.01, 0.02], slot: [0, 0.368, 0.15] } },
  };
}

// A bound event highlights one day without disclosing its title or date.
function buildWallCalendar(ctx, parent, depth) {
  const g = wallFixture(parent, 1.08, 0.41, depth, 0.011);
  const paper = ctx._stdMat("#faf6ee", 0.8);
  ctx._addRoundedBox(g, 0.38, 0.38, 0.02, 0, 0, 0, paper, 0.009);
  ctx._addRoundedBox(g, 0.38, 0.08, 0.024, 0, 0.15, 0.002, ctx._stdMat("#cf5c4f", 0.7), 0.008);
  for (const x of [-0.12, -0.04, 0.04, 0.12]) {
    ctx._addRoundedBox(g, 0.015, 0.055, 0.018, x, 0.178, 0.013, ctx.kit.matMetalDark, 0.006);
  }
  const cell = ctx._stdMat("#cfd6db", 0.8);
  const markMat = new THREE.MeshStandardMaterial({ color: "#cfd6db", roughness: 0.5 });
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 7; column++) {
      const mat = row === 1 && column === 4 ? markMat : cell;
      ctx._addBox(g, 0.035, 0.044, 0.004, (column - 3) * 0.048, 0.06 - row * 0.065, 0.012, mat, false, false);
    }
  }
  const setBusy = (on) => {
    markMat.color.set(on ? "#ffd27a" : "#cfd6db");
    markMat.emissive.set(on ? "#ffb23e" : "#000000");
    markMat.emissiveIntensity = on ? 1 : 0;
  };
  return {
    liveTarget: { kind: "wall_calendar", setBusy },
    height: 1.285,
    residentAnchor: { x: 0, y: 0, z: 0.26, yaw: Math.PI },
  };
}

// A cork board low enough to reach, with up to five plain paper notes (never any writing). setNotes
// shows how many; `contacts.memo` is where a right hand takes one, on the lower row.
function buildMemoBoard(ctx, parent, depth) {
  const center = 0.55, back = 0.011;
  const g = wallFixture(parent, center, 0.34, depth, back);
  ctx._addRoundedBox(g, 0.42, 0.34, 0.02, 0, 0, 0, ctx.kit.matWoodMid, 0.009);
  ctx._addRoundedBox(g, 0.375, 0.295, 0.008, 0, 0, 0.011, ctx._stdMat("#c99a6b", 0.95), 0.003);
  const paper = ["#ffe27a", "#f8c3c9", "#bfe3f2", "#d5ecb2", "#fff6e3"].map((color) => ctx._stdMat(color, 0.85));
  const pin = ctx._stdMat("#cf5c4f", 0.5);
  const spots = [[-0.118, 0.063, 0.05], [0, 0.07, -0.06], [0.118, 0.062, 0.04], [-0.06, -0.066, -0.04], [0.062, -0.07, 0.07]];
  const notes = spots.map(([x, y, tilt], index) => {
    const note = new THREE.Group();
    note.name = "memo-note";
    note.position.set(x, y, 0.018);
    note.rotation.z = tilt;
    ctx._addBox(note, 0.092, 0.098, 0.004, 0, 0, 0, paper[index], false, false);
    ctx._addBox(note, 0.018, 0.018, 0.008, 0, 0.034, 0.004, pin, false, false);
    note.visible = false;
    g.add(note);
    return note;
  });
  const paperZ = -depth / 2 + back + 0.024;
  parent.userData.memo = (count) => notes.forEach((note, index) => { note.visible = index < count; });
  return {
    liveTarget: null,
    height: center + 0.17,
    // At arm's length from the lower notes, square to the board whichever wall it hangs on, and
    // no nearer the wall than anybody can walk (the route keeps 0.31 from a wall's centre line).
    residentAnchor: { x: 0, y: 0, z: Math.max(paperZ + 0.19, 0.25 - depth / 2), yaw: Math.PI },
    contacts: { memo: [-0.06, center - 0.068, paperZ] },
  };
}

// The needle of a meter rests upright at zero, swings right for what the house draws and left for
// what it sends out. `setEnergy({ needle })` takes -1..1, or null when there is no reading (the
// needle is then put away). `contacts.dial` is what a face comes close to.
function buildEnergyMeter(ctx, parent, depth) {
  const center = 0.5, back = 0.03;
  const g = wallFixture(parent, center, 0.3, depth, back);
  ctx._addRoundedBox(g, 0.26, 0.3, 0.06, 0, 0, 0, ctx._stdMat("#c9d0d6", 0.55), 0.02);
  addMesh(g, new THREE.CylinderGeometry(0.108, 0.108, 0.012, 32), ctx.kit.matMetalDark, 0, 0.022, 0.032, { rx: Math.PI / 2 });
  addMesh(g, new THREE.CylinderGeometry(0.097, 0.097, 0.014, 32), ctx._stdMat("#fbf7ea", 0.6), 0, 0.022, 0.034, { rx: Math.PI / 2 });
  // Plain marks, no numbers and no good or bad colours.
  const mark = ctx._stdMat("#59636d", 0.7);
  for (let i = -3; i <= 3; i++) {
    const angle = i * METER_SWING / 3;
    const tick = addMesh(g, new THREE.BoxGeometry(i === 0 ? 0.008 : 0.005, i === 0 ? 0.022 : 0.015, 0.003), mark,
      Math.sin(angle) * 0.078, 0.022 + Math.cos(angle) * 0.078, 0.042, { cast: false });
    tick.rotation.z = -angle;
  }
  const needle = new THREE.Group();
  needle.name = "meter-needle";
  needle.position.set(0, 0.022, 0.046);
  ctx._addBox(needle, 0.008, 0.074, 0.004, 0, 0.03, 0, ctx._stdMat("#d9534f", 0.5), false, false);
  needle.visible = false;
  g.add(needle);
  addMesh(g, new THREE.CylinderGeometry(0.013, 0.013, 0.012, 16), ctx.kit.matMetalDark, 0, 0.022, 0.048, { rx: Math.PI / 2 });
  ctx._addBox(g, 0.12, 0.026, 0.006, 0, -0.112, 0.032, ctx.kit.matMetalDark);
  parent.userData.energy = (energy) => {
    const value = energy?.needle;
    needle.visible = Number.isFinite(value);
    needle.rotation.z = needle.visible ? -Math.max(-1, Math.min(1, value)) * METER_SWING : 0;
  };
  const face = -depth / 2 + back + 0.048;
  return {
    liveTarget: null,
    height: center + 0.15,
    // Close enough to put a nose to the glass, but no nearer the wall than anybody can walk.
    residentAnchor: { x: 0, y: 0, z: Math.max(face + 0.195, 0.25 - depth / 2), yaw: Math.PI },
    contacts: { dial: [0, center + 0.022, face] },
  };
}

const METER_SWING = 1.3;

// A tilted panel on a small stand, indoors for now. It glints while it makes power; the glints
// twinkle in the render loop and stand still with reduced motion (see shineFX).
function buildSolarPanel(ctx, g, ghost) {
  const frame = ctx.kit.matMetalDark;
  const tilt = new THREE.Group();
  tilt.position.set(0, 0.22, 0);
  tilt.rotation.x = 0.75; // the low edge toward the room
  g.add(tilt);
  ctx._addRoundedBox(tilt, 0.66, 0.025, 0.4, 0, 0, 0, ctx._stdMat("#cfd6dc", 0.4), 0.008);
  const cell = ctx._stdMat("#1f3b66", 0.25);
  for (let column = 0; column < 5; column++) {
    for (let row = 0; row < 3; row++) {
      ctx._addBox(tilt, 0.112, 0.006, 0.11, -0.25 + column * 0.125, 0.015, -0.122 + row * 0.122, cell, false, true);
    }
  }
  for (const x of [-0.24, 0.24]) {
    ctx._addBox(g, 0.028, 0.29, 0.028, x, 0.145, -0.09, frame);
    ctx._addBox(g, 0.028, 0.1, 0.028, x, 0.05, 0.11, frame);
    ctx._addBox(g, 0.05, 0.018, 0.3, x, 0.009, 0.01, frame);
  }
  const glints = new THREE.Group();
  glints.name = "solar-glints";
  glints.visible = false;
  tilt.add(glints);
  if (!ghost) {
    const spots = [[-0.19, -0.09], [0.06, 0.07], [0.23, -0.05]];
    for (const [index, [x, z]] of spots.entries()) {
      const material = new THREE.MeshBasicMaterial({ color: "#fff6c2", transparent: true, opacity: 0.9, depthWrite: false });
      const star = new THREE.Group();
      star.position.set(x, 0.03, z);
      for (const [sx, sz] of [[1, 0.18], [0.18, 1]]) {
        const ray = new THREE.Mesh(new THREE.OctahedronGeometry(0.038), material);
        ray.scale.set(sx, 0.12, sz);
        star.add(ray);
      }
      glints.add(star);
      ctx.shineFX?.push({ mesh: star, mat: material, shown: glints, phase: index * 2.1 });
    }
  }
  g.userData.energy = (energy) => { glints.visible = energy?.shine === true; };
  return { liveTarget: null, height: 0.38 };
}

// A charging post with a five-step battery and a cable. The cable hangs on the post until a car
// is plugged in, when it reaches out to the floor in front (to a car in a yard, later). HomeLife
// never switches it: nothing here is a button.
const CHARGER_LAMPS = { charging: "#66dd8c", done: "#69b7ff", plugged: "#ffcf66", idle: "#a7b0b8", unplugged: "#a7b0b8" };

function buildEvCharger(ctx, g, ghost) {
  const shell = ctx._stdMat("#eef1f3", 0.45);
  const dark = ctx.kit.matMetalDark;
  ctx._addRoundedBox(g, 0.19, 0.03, 0.17, 0, 0.015, -0.03, dark, 0.008);
  ctx._addRoundedBox(g, 0.09, 0.3, 0.07, 0, 0.17, -0.04, shell, 0.018);
  ctx._addRoundedBox(g, 0.17, 0.22, 0.085, 0, 0.42, -0.04, shell, 0.026);
  ctx._addBox(g, 0.128, 0.09, 0.006, 0, 0.45, 0.005, dark);
  const lit = new THREE.MeshStandardMaterial({ color: "#59636d", roughness: 0.4 });
  const lamp = addMesh(g, new THREE.BoxGeometry(0.12, 0.014, 0.008), lit, 0, 0.517, 0.004, { cast: false });
  lamp.name = "charger-lamp";
  const bars = [0, 1, 2, 3, 4].map((index) => {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.055, 0.004),
      new THREE.MeshBasicMaterial({ color: "#3b4652" }));
    bar.position.set(-0.044 + index * 0.022, 0.45, 0.01);
    bar.name = "charger-bar";
    g.add(bar);
    return bar;
  });
  const cableMat = ctx._stdMat("#2f3540", 0.6);
  const cable = (name, points) => {
    const group = new THREE.Group();
    group.name = name;
    const curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
    addMesh(group, new THREE.TubeGeometry(curve, 20, 0.011, 8), cableMat);
    const end = points.at(-1);
    ctx._addRoundedBox(group, 0.038, 0.05, 0.044, end[0], end[1], end[2], dark, 0.01);
    g.add(group);
    return group;
  };
  const stowed = cable("charger-cable-stowed", [[0.07, 0.33, -0.03], [0.14, 0.2, -0.02], [0.13, 0.12, 0.01], [0.105, 0.36, 0.01]]);
  const out = cable("charger-cable-out", [[0.07, 0.33, -0.03], [0.15, 0.12, 0.0], [0.11, 0.03, 0.05], [0.03, 0.028, 0.08]]);
  out.visible = false;
  if (!ghost) ctx.shineFX?.push({ pulse: lit, shown: lamp, phase: 0 });
  g.userData.energy = (energy) => {
    const charge = energy?.charge;
    const color = CHARGER_LAMPS[charge] ?? "#59636d";
    lit.color.set(color);
    lit.emissive.set(CHARGER_LAMPS[charge] ? color : "#000000");
    lit.emissiveIntensity = charge === "idle" || charge === "unplugged" ? 0.15 : 0.8;
    lit.userData.pulsing = charge === "charging";
    const connected = charge === "charging" || charge === "done" || charge === "plugged";
    out.visible = connected;
    stowed.visible = !connected;
    const level = energy?.bars;
    for (const [index, bar] of bars.entries()) bar.material.color.set(Number.isFinite(level) && index < level ? "#66dd8c" : "#3b4652");
  };
  g.userData.energy(null);
  return { liveTarget: null, height: 0.54 };
}

// A twin-bell alarm clock on little feet: a round face, two bells and two hands. The face lights up
// for a few minutes after the bound alarm time (setRinging).
function buildAlarmClock(ctx, g, targetW, targetD, ghost) {
  const body = ctx._stdMat("#d9534f", 0.5);
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.07, 24), body);
  shell.rotation.x = Math.PI / 2;
  shell.position.set(0, 0.16, 0);
  g.add(shell);
  for (const side of [-1, 1]) {
    ctx._addBox(g, 0.02, 0.05, 0.02, side * 0.07, 0.025, 0, ctx.kit.matMetalDark, false, false);
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), ctx.kit.matStainless);
    bell.position.set(side * 0.08, 0.27, 0);
    bell.rotation.z = side * -0.5;
    g.add(bell);
  }
  const faceMat = new THREE.MeshStandardMaterial({ color: "#f6f3ea", emissive: "#000000", emissiveIntensity: 0, roughness: 0.6 });
  const face = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.098, 0.006, 24), faceMat);
  face.rotation.x = Math.PI / 2;
  face.position.set(0, 0.16, 0.037);
  g.add(face);
  ctx._addBox(g, 0.008, 0.07, 0.006, 0, 0.19, 0.044, ctx.kit.matMetalDark, false, false);
  const minute = ctx._addBox(g, 0.06, 0.008, 0.006, 0.024, 0.16, 0.044, ctx.kit.matMetalDark, false, false);
  minute.rotation.z = 0.5;
  const setRinging = (on) => {
    faceMat.color.set(on ? "#fff1b8" : "#f6f3ea");
    faceMat.emissive.set(on ? "#ffd54a" : "#000000");
    faceMat.emissiveIntensity = on ? 0.9 : 0;
  };
  g.userData.contacts = { button: [0.062, 0.11, 0.045], front: 0.09 };
  return {
    liveTarget: { kind: "alarm_clock", setRinging },
    height: 0.3,
    residentAnchor: { x: 0, y: 0, z: 0.26, yaw: Math.PI },
  };
}

// An umbrella stand: a round pot with three folded umbrellas leaning in it.
function buildUmbrellaStand(ctx, g, targetW, targetD, ghost) {
  if (!ghost) ctx._addShadowBlob(g, 0.34, 0.34, 0, 0, 0.5);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.085, 0.3, 18, 1, true), ctx._stdMat("#8a97a3", 0.6));
  pot.position.y = 0.15;
  pot.castShadow = true;
  g.add(pot);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.015, 18), ctx.kit.matMetalDark);
  base.position.y = 0.0075;
  g.add(base);
  const colors = ["#3f6fa8", "#c4604f", "#4e8a62"];
  colors.forEach((color, index) => {
    const lean = new THREE.Group();
    lean.position.set((index - 1) * 0.035, 0.1, (index % 2 ? 1 : -1) * 0.015 - 0.02);
    lean.rotation.z = (1 - index) * 0.12;
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.34, 10), ctx._stdMat(color, 0.7));
    canopy.position.y = 0.3;
    lean.add(canopy);
    ctx._addBox(lean, 0.012, 0.18, 0.012, 0, 0.09, 0, ctx.kit.matMetalDark, false, false);
    ctx._addBox(lean, 0.05, 0.012, 0.012, 0.02, 0.005, 0, ctx.kit.matWoodMid, false, false);
    g.add(lean);
  });
  // The one a resident takes out stands at the front, hook up, and moves with the hand (MOT-11).
  const spare = new THREE.Group();
  spare.name = "spare-umbrella";
  spare.position.set(-0.035, 0, 0.05);
  spare.userData.preserveOnGlbSwap = true;
  const cover = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.2, 10), ctx._stdMat("#f2b63d", 0.7));
  cover.rotation.x = Math.PI;
  cover.position.y = 0.22;
  spare.add(cover);
  ctx._addBox(spare, 0.012, 0.09, 0.012, 0, 0.36, 0, ctx.kit.matMetalDark, false, false);
  ctx._addBox(spare, 0.012, 0.012, 0.045, 0, 0.405, 0.016, ctx.kit.matWoodMid, false, false);
  g.add(spare);
  g.userData.contacts = { umbrella: { model: spare, node: spare, at: [0, 0.375, 0] }, spare, home: spare.position.clone(), front: 0.1 };
  return {
    liveTarget: null,
    height: 0.52,
    residentAnchor: { x: 0, y: 0, z: 0.28, yaw: Math.PI },
  };
}

const DRAWER_IN = 0.118;

// A battery box: a small cabinet with a drawer and a battery sign. Its light turns red while any
// battery in the home is low (setLow); which one is never shown.
function buildBatteryBox(ctx, g, targetW, targetD, ghost) {
  ctx._addRoundedBox(g, 0.28, 0.3, 0.22, 0, 0.17, 0, ctx.kit.matWoodLight, 0.02);
  for (const side of [-1, 1]) ctx._addBox(g, 0.03, 0.02, 0.03, side * 0.11, 0.01, 0.07, ctx.kit.matMetalDark, false, false);
  // The drawer rides out of a dark recess with three batteries standing in it (ACT-63).
  ctx._addBox(g, 0.2, 0.09, 0.004, 0, 0.15, 0.11, ctx._stdMat("#3b2a20", 0.9), false, false);
  const drawer = new THREE.Group();
  drawer.position.set(0, 0.15, DRAWER_IN);
  g.add(drawer);
  ctx._addBox(drawer, 0.22, 0.1, 0.012, 0, 0, 0, ctx.kit.matWoodMid, false, false);
  const sign = ctx._stdMat("#3a4048", 0.5);
  ctx._addBox(drawer, 0.09, 0.04, 0.008, -0.01, -0.012, 0.009, sign, false, false);
  ctx._addBox(drawer, 0.012, 0.02, 0.008, 0.042, -0.012, 0.009, sign, false, false);
  ctx._addBox(drawer, 0.045, 0.011, 0.008, -0.01, -0.012, 0.014, ctx._stdMat("#7dd69b", 0.5), false, false);
  ctx._addRoundedBox(drawer, 0.07, 0.013, 0.016, 0, 0.032, 0.013, ctx.kit.matMetalDark, 0.005);
  const inside = new THREE.Group();
  inside.visible = false;
  drawer.add(inside);
  ctx._addBox(inside, 0.186, 0.006, 0.084, 0, -0.036, -0.048, ctx.kit.matWoodLight, false, false);
  for (const side of [-1, 1]) ctx._addBox(inside, 0.006, 0.05, 0.084, side * 0.09, -0.014, -0.048, ctx.kit.matWoodLight, false, false);
  const slots = [-0.055, 0, 0.055].map((x) => [x, 0.003, -0.048]);
  const cells = slots.map((at) => {
    const cell = new THREE.Group();
    cell.position.fromArray(at);
    addCell(cell, 1.5);
    inside.add(cell);
    return cell;
  });
  const ledMat = new THREE.MeshStandardMaterial({ color: "#89949e", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
  ctx._addBox(g, 0.026, 0.026, 0.01, 0.09, 0.28, 0.114, ledMat, false, false);
  const setLow = (low) => {
    ledMat.color.set(low ? "#ff8a80" : "#89949e");
    ledMat.emissive.set(low ? "#ff3b30" : "#000000");
    ledMat.emissiveIntensity = low ? 1.2 : 0;
  };
  return {
    liveTarget: { kind: "battery_box", setLow },
    height: 0.32,
    residentAnchor: { x: 0, y: 0, z: 0.36, yaw: Math.PI },
    contacts: { battery: { drawer, inside, cells, slots, in: DRAWER_IN, out: DRAWER_IN + 0.075, handle: [0, 0.032, 0.022] } },
  };
}

// The flush-mounted display shows the room temperature and four status tiles.
function buildSmartPanel(ctx, parent, depth, ghost) {
  const tablet = wallFixture(parent, 1.04, 0.27, depth, 0.014);
  ctx._addRoundedBox(tablet, 0.37, 0.27, 0.028, 0, 0, 0, ctx._stdMat("#2b2f35", 0.4), 0.012);
  const screen = new THREE.MeshStandardMaterial({ color: "#25374a", emissive: "#1d4d73", emissiveIntensity: 0.55, roughness: 0.3 });
  ctx._addBox(tablet, 0.33, 0.22, 0.004, 0, 0, 0.015, screen, false, false);
  const tiles = ["#ffd27a", "#7dd69b", "#74c7ec", "#f2a1b3"];
  tiles.forEach((color, index) => {
    const tile = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.4 });
    ctx._addBox(tablet, 0.058, 0.058, 0.004, -0.095 + index * 0.0635, 0.045, 0.0185, tile, false, false);
  });
  ctx._addBox(tablet, 0.26, 0.05, 0.004, 0, -0.05, 0.0185, ctx._stdMat("#5b7a99", 0.4), false, false);
  if (ghost || typeof document === "undefined") return { liveTarget: null, height: 1.175, residentAnchor: { x: 0, y: 0, z: 0.26, yaw: Math.PI } };
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 64;
  const context = canvas.getContext("2d");
  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
  material.addEventListener("dispose", () => texture.dispose());
  const label = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.05), material);
  label.position.set(0, -0.05, 0.021);
  tablet.add(label);
  let lastTemperature;
  const setTemperature = (value) => {
    const display = typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(1)}°C` : "-- °C";
    if (display === lastTemperature) return;
    lastTemperature = display;
    context.clearRect(0, 0, 256, 64);
    context.fillStyle = "#ffffff"; context.font = "bold 42px sans-serif"; context.textAlign = "center";
    context.fillText(display, 128, 47);
    texture.needsUpdate = true;
  };
  setTemperature(null);
  return {
    liveTarget: { kind: "smart_panel", setTemperature },
    height: 1.175,
    residentAnchor: { x: 0, y: 0, z: 0.26, yaw: Math.PI },
  };
}

// Where somebody with a cloth stands, and the point the hand rubs.
const wipeSpot = (depth, wipe) => ({ residentAnchor: { x: 0, y: 0, z: depth / 2 + 0.13, yaw: Math.PI }, contacts: { wipe, front: depth / 2 } });

function buildLowTable(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.55, targetW);
  const d = Math.max(0.4, targetD);
  const height = 0.42;
  const topT = 0.036;
  const legH = height - topT;

  if (!ghost) ctx._addShadowBlob(g, w * 1.14, d * 1.14, 0, 0, 0.56);

  // Primary wood top first
  ctx._addRoundedBox(g, w, topT, d, 0, height - topT / 2, 0, ctx.kit.matWoodLight, 0.018);

  // Recessed lower shelf & splayed tapered legs
  ctx._addRoundedBox(g, w * 0.82, 0.022, d * 0.74, 0, 0.14, 0, ctx.kit.matWoodMid, 0.01);
  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.08, -d / 2 + 0.07],
      [w / 2 - 0.08, -d / 2 + 0.07],
      [-w / 2 + 0.08, d / 2 - 0.07],
      [w / 2 - 0.08, d / 2 - 0.07],
    ],
    0.019,
    0.012,
    legH,
    ctx.kit.matWoodMid,
    0.09
  );

  // Tabletop tray & stacked art book
  ctx._addRoundedBox(g, 0.24, 0.016, 0.18, -w * 0.14, height + 0.008, 0.02, ctx._stdMat("#ece3d4", 0.82), 0.006);
  const book = ctx._addRoundedBox(g, 0.17, 0.022, 0.13, w * 0.16, height + 0.011, -0.02, ctx._stdMat("#698796", 0.82), 0.006);
  book.rotation.y = 0.18;
  addMesh(g, new THREE.CylinderGeometry(0.028, 0.024, 0.05, 12), ctx._stdMat("#d9896c", 0.72), -w * 0.14, height + 0.038, 0.02);

  return { liveTarget: null, height, ...wipeSpot(d, [0.02, height + 0.008, d / 2 - 0.09]) };
}

function buildDiningTable(ctx, g, targetW, targetD, ghost, kind) {
  const w = Math.max(0.7, targetW);
  const d = Math.max(0.5, targetD);
  const height = 0.48;
  const topT = 0.036;
  const legH = height - topT;
  const tableW = w * 0.66;
  const tableD = d * 0.82;

  if (!ghost) ctx._addShadowBlob(g, w * 1.12, d * 1.12, 0, 0, 0.56);

  // Primary tabletop surface first
  ctx._addRoundedBox(g, tableW, topT, tableD, 0, height - topT / 2, 0, ctx.kit.matWoodLight, 0.016);

  // Apron & 4 sturdy tapered legs
  ctx._addRoundedBox(g, tableW - 0.08, 0.035, tableD - 0.08, 0, height - topT - 0.018, 0, ctx.kit.matWoodMid, 0.008);
  addTaperedLegs(
    g,
    [
      [-tableW / 2 + 0.06, -tableD / 2 + 0.06],
      [tableW / 2 - 0.06, -tableD / 2 + 0.06],
      [-tableW / 2 + 0.06, tableD / 2 - 0.06],
      [tableW / 2 - 0.06, tableD / 2 - 0.06],
    ],
    0.022,
    0.014,
    legH,
    ctx.kit.matWoodMid,
    0.04
  );

  // Coordinated dining chairs tucked at opposite ends
  const chairBackMat = ctx._stdMat("#5e8392", 0.84);
  const chairSeatH = 0.25;
  const chairOffset = tableW / 2 + 0.095;
  for (const side of [-1, 1]) {
    const cx = side * chairOffset;
    ctx._addRoundedBox(g, 0.22, 0.04, 0.24, cx, chairSeatH, 0, ctx.kit.matWoodMid, 0.012);
    addCushion(ctx,
      g,
      0.042,
      0.22,
      0.22,
      cx + side * 0.09,
      chairSeatH + 0.12,
      0,
      chairBackMat,
      0.014
    );
    for (const [lx, lz] of [[-0.08, -0.09], [0.08, -0.09], [-0.08, 0.09], [0.08, 0.09]]) {
      ctx._addBox(g, 0.026, chairSeatH, 0.026, cx + lx, chairSeatH / 2, lz, ctx.kit.matMetalDark);
    }
  }

  let board = null;
  if (kind === "board_game") {
    const tile = Math.min(tableW, tableD) * 0.19;
    board = buildBoardGame(ctx, g, height, tile, chairOffset);
  } else if (kind === "puzzle_table") {
    buildPuzzle(ctx, g, height, tableW, tableD);
  } else {
    const ceramic = ctx._stdMat("#f3ede2", 0.65);
    if (ctx.quality === "low") {
      addMesh(g, new THREE.CylinderGeometry(0.085, 0.052, 0.045, 16), ceramic, 0, height + 0.022, 0);
    } else {
      const profile = [[0, 0], [0.05, 0], [0.078, 0.025], [0.085, 0.045], [0.078, 0.045], [0.064, 0.025], [0.043, 0.011], [0, 0.011]];
      addMesh(g, new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 24), ceramic, 0, height, 0);
      const linen = ctx._stdMat("#b2b596", 0.94, 0, ctx.kit.texFabric);
      for (const side of [-1, 1]) {
        ctx._addRoundedBox(g, tableW * 0.23, 0.006, tableD * 0.56, side * tableW * 0.32, height + 0.003, 0, linen, 0.008, false);
      }
    }
    if (kind === "tea_table") {
      for (const x of [-0.04, 0, 0.04]) {
        addMesh(g, new THREE.CylinderGeometry(0.03, 0.03, 0.014, 12), ctx._stdMat("#d69450", 0.8), x, height + 0.05, 0).rotation.z = 0.6;
      }
      const pot = addMesh(g, new THREE.SphereGeometry(0.066, 16, 12), ctx._stdMat("#84d2d7", 0.4), 0, height + 0.052, -0.17);
      pot.scale.y = 0.82;
      addMesh(g, new THREE.CylinderGeometry(0.013, 0.024, 0.08, 12), pot.material, 0.067, height + 0.077, -0.17).rotation.z = -0.95;
      addMesh(g, new THREE.TorusGeometry(0.033, 0.008, 6, 16), pot.material, -0.064, height + 0.065, -0.17);
    }
  }
  const residentSeats = [1, -1].map(side => ({ x: side * chairOffset, y: chairSeatH + 0.02, z: 0, yaw: -side * Math.PI / 2 }));
  // Place dishes just inside each edge, clear of the shared centre bowl.
  const contacts = {
    // Where a sitter's hands rest on the top.
    edges: [1, -1].map(side => [side * (tableW / 2 - 0.03), height + 0.018, 0]),
  };
  if (board) contacts.board = board;
  if (kind === "dining_table" && tableW >= 0.59) {
    contacts.meals = [1, -1].map(side => [side * (tableW / 2 - 0.105), height + (ctx.quality === "low" ? 0 : 0.006), 0]);
  }
  return { liveTarget: null, height, residentAnchor: residentSeats[0], residentSeats, contacts };
}

function buildSideTable(ctx, g, targetW, targetD, lit, ghost) {
  const radius = Math.max(0.18, Math.min(targetW, targetD) * 0.48);
  const height = 0.38;
  const topT = 0.03;

  if (!ghost) ctx._addShadowBlob(g, targetW * 1.15, targetD * 1.15, 0, 0, 0.56);

  // Primary round beveled tabletop first
  addMesh(g, new THREE.CylinderGeometry(radius, radius * 0.96, topT, 20), ctx.kit.matWoodLight, 0, height - topT / 2, 0);

  // Lower shelf & 3 splayed tripod legs
  addMesh(g, new THREE.CylinderGeometry(radius * 0.7, radius * 0.7, 0.02, 18), ctx.kit.matWoodMid, 0, 0.13, 0);
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + 0.4;
    const lx = Math.cos(angle) * (radius * 0.62);
    const lz = Math.sin(angle) * (radius * 0.62);
    const leg = addMesh(
      g,
      new THREE.CylinderGeometry(0.016, 0.011, height - topT, 10),
      ctx.kit.matWoodMid,
      lx,
      (height - topT) / 2,
      lz
    );
    leg.rotation.z = -Math.cos(angle) * 0.1;
    leg.rotation.x = Math.sin(angle) * 0.1;
  }

  // Small brass/wood table lamp stem + practical shade
  addMesh(g, new THREE.CylinderGeometry(0.045, 0.055, 0.022, 14), ctx.kit.matWoodMid, 0, height + 0.011, 0);
  addMesh(g, new THREE.CylinderGeometry(0.014, 0.016, 0.06, 10), ctx._stdMat("#d7aa64", 0.38, 0.4), 0, height + 0.045, 0);

  let liveTarget = null;
  if (!ghost) {
    const lamp = ctx._addPracticalLamp(g, 0, height + 0.07, 0, "#ffba6b", 1.1, 3.0, 0.08, lit, 1);
    liveTarget = { kind: "practical_lamp", ...lamp, defaultColor: "#ffba6b" };
  }
  return { liveTarget, height, ...wipeSpot(targetD, [0.02, height + 0.008, radius - 0.07]) };
}

function buildBookcase(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.65, targetW);
  const d = Math.max(0.28, targetD);
  const height = 1.08;
  const sideT = 0.032;

  if (!ghost) ctx._addShadowBlob(g, w * 1.12, d * 1.15, 0, 0, 0.58);

  // Primary wood frame (crown, side panels, plinth, shelves) added first
  ctx._addRoundedBox(g, w + 0.02, 0.035, d + 0.015, 0, height - 0.018, 0, ctx.kit.matWoodLight, 0.01);
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(g, sideT, height - 0.04, d - 0.02, side * (w / 2 - sideT / 2), height / 2 - 0.01, 0, ctx.kit.matWoodLight, 0.006);
  }
  ctx._addRoundedBox(g, w - sideT * 2, 0.06, d - 0.04, 0, 0.03, 0, ctx.kit.matWoodLight, 0.006);
  const shelfYs = [0.08, 0.36, 0.64, 0.88];
  for (const sy of shelfYs) {
    ctx._addRoundedBox(g, w - sideT * 2, 0.026, d - 0.03, 0, sy, 0.005, ctx.kit.matWoodLight, 0.005);
  }

  // Recessed back panel & slim dark metal vertical accents
  ctx._addBox(g, w - sideT * 2, height - 0.08, 0.022, 0, height / 2, -d / 2 + 0.016, ctx.kit.matWoodMid);
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(g, 0.018, height, 0.022, side * (w / 2 + 0.002), height / 2, d / 2 - 0.015, ctx.kit.matMetalDark, 0.004);
  }

  // Rich shelf decorations
  const bookColors = ["#d68b72", "#698796", "#e4c98c", "#749272", "#c97b84"];
  const innerW = w - sideT * 2 - 0.06;

  // Bottom shelf: woven basket + horizontal books
  ctx._addRoundedBox(g, innerW * 0.38, 0.16, d * 0.72, -innerW * 0.26, shelfYs[0] + 0.093, 0.01, ctx._stdMat("#c8a87e", 0.9), 0.016);
  ctx._addRoundedBox(g, 0.19, 0.032, 0.14, innerW * 0.22, shelfYs[0] + 0.03, 0.01, ctx._stdMat("#698796", 0.82), 0.006);
  ctx._addRoundedBox(g, 0.16, 0.028, 0.12, innerW * 0.22, shelfYs[0] + 0.06, 0.01, ctx._stdMat("#e4c98c", 0.82), 0.006);

  // Second shelf: vertical + leaning book stack and framed photo
  for (let b = 0; b < 4; b++) {
    const bh = 0.16 + (b % 2) * 0.035;
    ctx._addRoundedBox(
      g,
      0.048,
      bh,
      d * 0.62,
      -innerW * 0.34 + b * 0.056,
      shelfYs[1] + 0.013 + bh / 2,
      0.01,
      ctx._stdMat(bookColors[b], 0.82),
      0.006
    );
  }
  const leanBook = ctx._addRoundedBox(
    g,
    0.044,
    0.17,
    d * 0.62,
    -innerW * 0.34 + 4 * 0.056 + 0.025,
    shelfYs[1] + 0.092,
    0.01,
    ctx._stdMat(bookColors[4], 0.82),
    0.006
  );
  leanBook.rotation.z = 0.28;
  ctx._addBox(g, 0.12, 0.15, 0.018, innerW * 0.26, shelfYs[1] + 0.088, -0.02, ctx._stdMat("#5a4738", 0.78));
  ctx._addBox(g, 0.09, 0.115, 0.022, innerW * 0.26, shelfYs[1] + 0.088, -0.016, ctx._stdMat("#f4ede0", 0.88), false, false);

  // Third shelf: tiny potted succulent + round ceramic vase + 3 books
  addMesh(g, new THREE.CylinderGeometry(0.044, 0.034, 0.068, 12), ctx._stdMat("#d98b6c", 0.78), -innerW * 0.3, shelfYs[2] + 0.047, 0.01);
  addMesh(g, new THREE.SphereGeometry(0.046, 10, 8), ctx._stdMat("#6e9d59", 0.82), -innerW * 0.3, shelfYs[2] + 0.098, 0.01, { sy: 0.72 });
  addMesh(g, new THREE.CylinderGeometry(0.032, 0.048, 0.12, 12), ctx._stdMat("#efe8dc", 0.52), -innerW * 0.04, shelfYs[2] + 0.073, 0.01);
  for (let b = 0; b < 3; b++) {
    const bh = 0.15 + ((b + 1) % 2) * 0.035;
    ctx._addRoundedBox(
      g,
      0.048,
      bh,
      d * 0.62,
      innerW * 0.18 + b * 0.056,
      shelfYs[2] + 0.013 + bh / 2,
      0.01,
      ctx._stdMat(bookColors[(b + 2) % bookColors.length], 0.82),
      0.006
    );
  }

  // Top shelf: bookends & small sculptural accent
  for (let b = 0; b < 4; b++) {
    const bh = 0.13 + (b % 2) * 0.025;
    ctx._addRoundedBox(
      g,
      0.046,
      bh,
      d * 0.58,
      -innerW * 0.26 + b * 0.054,
      shelfYs[3] + 0.013 + bh / 2,
      0.01,
      ctx._stdMat(bookColors[(b + 1) % bookColors.length], 0.82),
      0.006
    );
  }
  addMesh(g, new THREE.SphereGeometry(0.048, 12, 10), ctx._stdMat("#7ea49b", 0.55), innerW * 0.26, shelfYs[3] + 0.058, 0.01);

  return { liveTarget: null, height, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.18, yaw: Math.PI } };
}

function buildDresser(ctx, g, targetW, targetD, ghost) {
  const w = Math.max(0.58, targetW);
  const d = Math.max(0.36, targetD);
  const height = 0.56;
  const legH = 0.075;
  const topT = 0.032;
  const caseH = height - legH - topT;

  if (!ghost) ctx._addShadowBlob(g, w * 1.14, d * 1.14, 0, 0, 0.58);

  // Primary light-wood chest + 3 beveled drawer fronts added first
  ctx._addRoundedBox(g, w - 0.03, caseH, d - 0.03, 0, legH + caseH / 2, 0, ctx.kit.matWoodLight, 0.014);
  const drawerH = (caseH - 0.06) / 3;
  const pullXs = [];
  for (let i = 0; i < 3; i++) {
    const dy = legH + 0.035 + drawerH * (i + 0.5) + (i - 1) * 0.006;
    ctx._addRoundedBox(g, w - 0.08, drawerH - 0.012, 0.022, 0, dy, (d - 0.03) / 2 + 0.008, ctx.kit.matWoodLight, 0.007);
    pullXs.push(dy);
  }

  // Overhanging mid-wood top slab, short tapered legs, and dark metal bar pulls
  ctx._addRoundedBox(g, w + 0.015, topT, d + 0.015, 0, height - topT / 2, 0.005, ctx.kit.matWoodMid, 0.012);
  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.065, -d / 2 + 0.06],
      [w / 2 - 0.065, -d / 2 + 0.06],
      [-w / 2 + 0.065, d / 2 - 0.06],
      [w / 2 - 0.065, d / 2 - 0.06],
    ],
    0.02,
    0.014,
    legH + 0.01,
    ctx.kit.matWoodMid,
    0.08
  );
  for (const dy of pullXs) {
    ctx._addRoundedBox(g, Math.min(0.14, w * 0.22), 0.014, 0.016, 0, dy, (d - 0.03) / 2 + 0.024, ctx.kit.matMetalDark, 0.004);
  }

  // Taller than somebody's reach over the top, so the front is wiped, as on the console.
  return { liveTarget: null, height, ...wipeSpot(d, [0.03, 0.4, d / 2 + 0.012]) };
}

function buildConsole(ctx, g, targetW, targetD, lit, ghost) {
  const w = Math.max(0.42, targetW);
  const d = Math.max(0.32, targetD);
  const height = 0.51;
  const legH = 0.095;
  const topT = 0.03;
  const bodyH = height - legH - topT;
  const cubbyH = bodyH * 0.34;
  const doorH = bodyH - cubbyH - 0.02;

  if (!ghost) ctx._addShadowBlob(g, w * 1.14, d * 1.14, 0, 0, 0.55);

  // Primary light-wood console body + twin paneled cabinet doors first
  ctx._addRoundedBox(g, w - 0.03, bodyH, d - 0.03, 0, legH + bodyH / 2, 0, ctx.kit.matWoodLight, 0.012);
  const doorW = (w - 0.09) / 2;
  const doorY = legH + cubbyH + doorH / 2 + 0.01;
  for (const side of [-1, 1]) {
    ctx._addRoundedBox(
      g,
      doorW,
      doorH,
      0.02,
      side * (doorW / 2 + 0.008),
      doorY,
      (d - 0.03) / 2 + 0.008,
      ctx.kit.matWoodLight,
      0.006
    );
  }

  // Overhanging top, tapered legs, dark knobs, open lower cubby recess & linens/books
  ctx._addRoundedBox(g, w + 0.015, topT, d + 0.015, 0, height - topT / 2, 0, ctx.kit.matWoodMid, 0.012);
  addTaperedLegs(
    g,
    [
      [-w / 2 + 0.06, -d / 2 + 0.06],
      [w / 2 - 0.06, -d / 2 + 0.06],
      [-w / 2 + 0.06, d / 2 - 0.06],
      [w / 2 - 0.06, d / 2 - 0.06],
    ],
    0.018,
    0.012,
    legH + 0.01,
    ctx.kit.matWoodMid,
    0.08
  );
  for (const side of [-1, 1]) {
    addMesh(g, new THREE.SphereGeometry(0.011, 8, 8), ctx.kit.matMetalDark, side * 0.032, doorY, (d - 0.03) / 2 + 0.024);
  }
  ctx._addBox(g, w - 0.08, cubbyH - 0.02, 0.025, 0, legH + cubbyH / 2, (d - 0.03) / 2 - 0.004, ctx.kit.matWoodMid);
  ctx._addRoundedBox(g, w * 0.34, 0.038, d * 0.55, -w * 0.18, legH + 0.032, 0.04, ctx._stdMat("#efe7da", 0.9), 0.01);
  ctx._addRoundedBox(g, w * 0.28, 0.026, d * 0.45, w * 0.16, legH + 0.025, 0.04, ctx._stdMat("#698796", 0.84), 0.006);

  // Small tabletop lamp base & practical shade
  addMesh(g, new THREE.CylinderGeometry(0.044, 0.052, 0.024, 14), ctx.kit.matMetalDark, 0, height + 0.012, d * 0.22);
  addMesh(g, new THREE.CylinderGeometry(0.014, 0.016, 0.048, 10), ctx._stdMat("#d7aa64", 0.38, 0.4), 0, height + 0.04, d * 0.22);

  let liveTarget = null;
  if (!ghost) {
    const lamp = ctx._addPracticalLamp(g, 0, height + 0.06, d * 0.22, "#ffc175", 1.25, 3.4, 0.075, lit, 1);
    liveTarget = { kind: "practical_lamp", ...lamp, defaultColor: "#ffc175" };
  }
  return { liveTarget, height, ...wipeSpot(d, [0.03, 0.38, d / 2 + 0.012]) };
}

function buildFloorLamp(ctx, g, targetW, targetD, lit, ghost, lightColor) {
  const height = 1.12;
  if (!ghost) ctx._addShadowBlob(g, Math.max(0.36, targetW * 1.15), Math.max(0.36, targetD * 1.15), 0, 0, 0.5);

  // Primary finishable pole & collar added first (non-emissive)
  addMesh(g, new THREE.CylinderGeometry(0.017, 0.021, 0.95, 12), ctx.kit.matWoodMid, 0, 0.505, 0);
  addMesh(g, new THREE.CylinderGeometry(0.036, 0.048, 0.03, 14), ctx.kit.matWoodMid, 0, 0.04, 0);

  // Weighted dark metal base + upper brass collar
  addMesh(g, new THREE.CylinderGeometry(0.12, 0.135, 0.028, 18), ctx.kit.matMetalDark, 0, 0.014, 0);
  addMesh(g, new THREE.CylinderGeometry(0.022, 0.022, 0.04, 12), ctx._stdMat("#d7aa64", 0.35, 0.45), 0, 0.96, 0);

  // Open-ended tapered linen drum shade
  const shadeMat = new THREE.MeshStandardMaterial({
    color: lit ? "#fff3db" : "#d9d2c5",
    emissive: lightColor,
    emissiveIntensity: lit ? 0.65 : 0,
    roughness: 0.62,
    side: THREE.DoubleSide,
  });
  addMesh(g, new THREE.CylinderGeometry(0.105, 0.155, 0.24, 18, 1, true), shadeMat, 0, 1.0, 0);

  let liveTarget = null;
  if (!ghost) {
    const lamp = ctx._addPracticalLamp(g, 0, 0.99, 0, lightColor, 1.35, 3.6, 0.055, lit, 2);
    if (lamp.shade) lamp.shade.userData.preserveOnGlbSwap = true;
    liveTarget = { kind: "floor_lamp", outerShadeMat: shadeMat, ...lamp, defaultColor: "#ffbe6f" };
  }
  return { liveTarget, height };
}

// A surface and its item share one placement footprint. Keep animation coordinates
// local to the item, and keep the approach anchor on the floor.
const TABLETOP_HEIGHTS = new Map([
  ["water_purifier", 0.301], ["turntable", 0.46], ["game_console", 0.39],
  ["alarm_clock", 0.42], ["coffee_machine", 0.46],
  ["humidifier", 0.1], ["battery_box", 0.37],
  ...FOOD_KINDS.filter(kind => kind !== "oven").map(kind => [kind, 0.52]),
]);

// Worked by hand, so it stands toward the front of its table: the part touched no farther in than an
// arm gets from the edge (MOT-11).
const HAND_WORKED = { coffee_machine: "button", turntable: "arm", alarm_clock: "button" };
const HAND_DEPTH = 0.08;

function addStand(ctx, g, w, d, h, ghost) {
  if (!ghost) ctx._addShadowBlob(g, w * 1.2, d * 1.2, 0, 0, 0.5);
  const top = 0.023;
  const leg = 0.019;
  const frame = ctx._stdMat("#565b5c", 0.52, 0.16);
  ctx._addRoundedBox(g, w, top, d, 0, h - top / 2, 0, ctx.kit.matWoodLight, 0.008);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      ctx._addBox(g, leg, h - top, leg, x * (w / 2 - 0.032), (h - top) / 2, z * (d / 2 - 0.032), frame);
    }
  }
}

export function buildFurnitureModel(ctx, g, kind, targetW, targetD, options = {}) {
  const height = TABLETOP_HEIGHTS.get(kind);
  if (!height) return buildItem(ctx, g, kind, targetW, targetD, options);
  const item = new THREE.Group();
  item.position.y = height;
  item.name = "tabletop";
  // Leave a slim rim around the appliance without enlarging its saved footprint.
  const width = Math.max(0.3, targetW);
  const depth = Math.max(0.31, targetD);
  const built = buildItem(ctx, item, kind, targetW, targetD, options);
  item.scale.set(0.93, 1, 0.93);
  // A contact given as a point is in the item's frame, which stands on top of the table.
  const contacts = item.userData.contacts ?? built.contacts;
  if (contacts) {
    const placed = Object.fromEntries(Object.entries(contacts).map(([key, value]) =>
      [key, typeof value?.[0] === "number" ? { model: item, node: item, at: value } : value]));
    // What is not a cook's station is approached up to the stand's front (MOT-11).
    placed.front ??= depth / 2;
    item.userData.contacts = placed;
    built.contacts &&= placed;
    const worked = placed[HAND_WORKED[kind]]?.at;
    if (worked) {
      // As far as that, without any of it overhanging the table.
      const room = depth / 2 - new THREE.Box3().setFromObject(item).max.z;
      item.position.z = Math.max(0, Math.min(room, depth / 2 - worked[2] * item.scale.z - HAND_DEPTH));
    }
  }
  Object.assign(g.userData, item.userData);
  g.add(item);
  addStand(ctx, g, width, depth, height, options.ghost);
  return { ...built, height: built.height + height };
}

function buildItem(ctx, g, kind, targetW, targetD, { lit = true, ghost = false, lightColor = "#ffbe6f" }) {
  if (!FURNITURE_KIND_SET.has(kind)) return null;
  if (kind === "sofa") return buildSofa(ctx, g, targetW, targetD, ghost);
  if (kind === "chair") return buildChair(ctx, g, targetW, targetD, ghost);
  if (kind === "armchair") return buildArmchair(ctx, g, targetW, targetD, ghost);
  if (kind === "bed") return buildBed(ctx, g, targetW, targetD, ghost);
  if (kind === "desk") return buildDesk(ctx, g, targetW, targetD, ghost);
  if (kind === "computer") return buildComputer(ctx, g, targetW, targetD, ghost);
  if (kind === "coffee_machine") return buildCoffeeMachine(ctx, g, targetW, targetD, ghost);
  if (kind === "full_length_mirror") return buildFullLengthMirror(ctx, g, targetW, targetD, ghost);
  if (kind === "toilet") return buildToilet(ctx, g, targetW, targetD);
  if (kind === "shower_booth") return buildShower(ctx, g, targetW, targetD, ghost);
  if (kind === "washbasin") return buildWashbasin(ctx, g, targetW, targetD, ghost);
  if (kind === "thermometer") return buildThermometer(ctx, g, targetD);
  if (kind === "humidifier") return buildHumidifier(ctx, g, targetW, targetD, ghost);
  if (kind === "fan") return buildFan(ctx, g, targetW, targetD, ghost);
  if (kind === "circulator") return buildCirculator(ctx, g, targetW, targetD, ghost);
  if (kind === "thermostat") return buildThermostat(ctx, g, targetD, ghost);
  if (kind === "heater") return buildHeater(ctx, g, targetW, targetD, ghost);
  if (kind === "electric_blanket") return buildElectricBlanket(ctx, g, targetW, targetD, ghost);
  if (kind === "charging_station") return buildChargingStation(ctx, g, targetW, targetD, ghost);
  if (kind === "robot_vacuum") return buildRobotVacuum(ctx, g, ghost);
  if (kind === "dryer") return buildDryer(ctx, g, targetW, targetD, ghost);
  if (kind === "dishwasher") return buildDishwasher(ctx, g, targetW, targetD, ghost);
  if (FOOD_KINDS.includes(kind)) return buildKitchen(ctx, g, kind, targetW, targetD);
  if (kind === "water_purifier") return buildWaterPurifier(ctx, g, targetW, targetD, ghost);
  if (kind === "doorbell") return buildDoorbell(ctx, g, targetD);
  if (kind === "mailbox") return buildMailbox(ctx, g, targetW, targetD, ghost);
  if (kind === "wall_calendar") return buildWallCalendar(ctx, g, targetD);
  if (kind === "memo_board") return buildMemoBoard(ctx, g, targetD);
  if (kind === "energy_meter") return buildEnergyMeter(ctx, g, targetD);
  if (kind === "solar_panel") return buildSolarPanel(ctx, g, ghost);
  if (kind === "ev_charger") return buildEvCharger(ctx, g, ghost);
  if (kind === "alarm_clock") return buildAlarmClock(ctx, g, targetW, targetD, ghost);
  if (kind === "umbrella_stand") return buildUmbrellaStand(ctx, g, targetW, targetD, ghost);
  if (kind === "battery_box") return buildBatteryBox(ctx, g, targetW, targetD, ghost);
  if (kind === "smart_panel") return buildSmartPanel(ctx, g, targetD, ghost);
  if (kind === "pet_bowl") return buildPetBowl(ctx, g, targetW, targetD, ghost);
  if (kind === "pet_bed") return buildPetBed(ctx, g, targetW, targetD, ghost);
  if (["piano", "guitar", "easel", "aquarium", "planter_box"].includes(kind)) return buildHobby(ctx, g, kind, targetW, targetD);
  if (PASTIME_KINDS.includes(kind)) return buildPastime(ctx, g, kind, targetW, targetD);
  if (KIMJANG_KINDS.includes(kind)) return buildKimjang(ctx, g, kind, targetW, targetD);
  if (kind === PYEONGSANG) return buildPyeongsang(ctx, g, targetW, targetD);
  if (kind === HOLIDAY_TABLE) return buildHolidayTable(ctx, g, targetW, targetD);
  if (kind === YUT_MAT) return buildYutMat(ctx, g, targetW, targetD);
  if (kind === FLOOR_TABLE) return buildFloorTable(ctx, g, targetW, targetD);
  if (PLUSH_KINDS.includes(kind)) return buildPlush(ctx, g, kind, targetW, targetD);
  if (kind === DOL_TABLE) return buildDolTable(ctx, g, targetW, targetD);
  if (kind === CHRISTMAS_TREE) return buildChristmasTree(ctx, g, targetW, targetD);
  if (kind === GIFT_BOXES) return buildGiftBoxes(ctx, g, targetW, targetD);
  if (kind === SNOWMAN) return buildSnowman(ctx, g);
  if (kind === ONDOL_NOOK) return buildOndolNook(ctx, g, targetW, targetD);
  if (kind === FIREPLACE) return buildFireplace(ctx, g, targetW, targetD);
  if (kind === AZALEA_POT) return buildAzaleaPot(ctx, g, targetW, targetD);
  if (kind === HAMMOCK) return buildHammock(ctx, g, targetW, targetD);
  if (kind === PLAY_TENT) return buildPlayTent(ctx, g, targetW, targetD);
  if (kind === PHOTO_FRAME) return buildPhotoFrame(ctx, g, targetW, targetD);
  if (kind === JANGDOKDAE) return buildJangdokdae(ctx, g, targetW, targetD);
  if (TREAT_KINDS.includes(kind)) return buildTreat(ctx, g, kind, targetW, targetD);
  if (UPKEEP_KINDS.includes(kind)) return buildUpkeep(ctx, g, kind, targetW, targetD);
  if (PET_CARE_KINDS.includes(kind)) return buildPetCare(ctx, g, kind, targetW, targetD);
  if (PARTY_KINDS.includes(kind) && kind !== "puzzle_table") return buildParty(ctx, g, kind, targetW, targetD);
  if (kind === "turntable") {
    const w = Math.max(0.3, targetW), d = Math.max(0.28, targetD);
    const cabinet = ctx._stdMat("#a47752", 0.9), black = ctx._stdMat("#263138", 0.7);
    ctx._addRoundedBox(g, w, 0.065, d, 0, 0.0325, 0, cabinet, 0.01);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.012, 32), black);
    disc.position.set(-w * 0.12, 0.072, 0); g.add(disc); g.userData.turntableDisc = disc;
    const label = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.014, 16), ctx._stdMat("#dc9571", 0.8));
    disc.add(label);
    const mark = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), ctx._stdMat("#eee3c8", 0.8));
    mark.position.set(0.075, 0.008, 0); disc.add(mark);
    ctx._addRoundedBox(g, 0.015, 0.012, 0.17, w * 0.3, 0.084, 0, ctx._stdMat("#c7c4b7", 0.7), 0.003);
    g.userData.contacts = { arm: [w * 0.3, 0.092, 0.075] };
    return { liveTarget: null, height: 0.09, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.24, yaw: Math.PI } };
  }
  if (HOUSEWORK_KINDS.includes(kind)) return buildHousework(ctx, g, kind, targetW, targetD);
  if (kind === "shoe_cabinet") {
    const w = Math.max(0.3, targetW), d = Math.max(0.2, targetD), h = 0.55;
    const wood = ctx._stdMat("#b59b7d", 0.9), door = ctx._stdMat("#e5d4ba", 0.9);
    ctx._addRoundedBox(g, w, h, d, 0, h / 2, 0, wood, 0.01);
    for (const x of [-w * 0.25, w * 0.25]) {
      ctx._addRoundedBox(g, w * 0.47, h * 0.9, 0.015, x, h * 0.5, d / 2 + 0.008, door, 0.006);
      ctx._addRoundedBox(g, 0.015, 0.045, 0.015, x * 0.25, h * 0.52, d / 2 + 0.02, wood, 0.004);
    }
    const shoe = ctx._addRoundedBox(g, 0.055, 0.03, 0.09, -w * 0.2, 0.04, d / 2 + 0.07, ctx._stdMat("#805c46", 0.9), 0.008);
    g.userData.organizedShoe = shoe; g.userData.shoeRestX = shoe.position.x;
    g.userData.pairedShoe = ctx._addRoundedBox(g, 0.055, 0.03, 0.09, w * 0.2, 0.04, d / 2 + 0.07, ctx._stdMat("#805c46", 0.9), 0.008);
    return { liveTarget: null, height: h, residentAnchor: { x: 0, y: 0, z: d / 2 + 0.28, yaw: Math.PI } };
  }
  if (kind === "trash_bin") {
    const mat = ctx._stdMat("#9aa8a4", 0.85);
    const bin = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.08, 0.3, 16), mat);
    bin.position.y = 0.15; g.add(bin);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.025, 16), ctx._stdMat("#657b78", 0.85));
    lid.position.y = 0.31; g.add(lid); g.userData.trashLid = lid;
    const liner = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.009, 6, 20), ctx._stdMat("#e7e5d9", 0.9));
    liner.rotation.x = Math.PI / 2; liner.position.y = 0.295; g.add(liner); g.userData.trashLiner = liner;
    g.userData.contacts = { bin: { model: g, at: [0, 0.32, 0.03] } };
    return { liveTarget: null, height: 0.325, residentAnchor: { x: 0, y: 0, z: 0.28, yaw: Math.PI } };
  }
  if (kind === "treadmill") {
    const w = targetW, d = targetD;
    const frame = ctx._stdMat("#46546a", 0.55);
    const trim = ctx._stdMat("#94beba", 0.65);
    ctx._addRoundedBox(g, w, 0.08, d, 0, 0.04, 0, frame, 0.035);
    ctx._addRoundedBox(g, w * 0.78, 0.02, d * 0.94, 0, 0.09, 0, ctx._stdMat("#242f40", 0.9), 0.009);
    for (const x of [-w * 0.44, w * 0.44]) {
      ctx._addRoundedBox(g, 0.045, 0.48, 0.05, x, 0.32, d * 0.37, frame, 0.018);
      ctx._addRoundedBox(g, 0.055, 0.05, d * 0.34, x, 0.54, d * 0.22, trim, 0.02);
    }
    ctx._addRoundedBox(g, w * 0.98, 0.085, 0.13, 0, 0.56, d * 0.37, frame, 0.03);
    ctx._addRoundedBox(g, w * 0.44, 0.012, 0.08, 0, 0.606, d * 0.37, trim, 0.005);
    return { liveTarget: null, height: 0.61, residentAnchor: { x: 0, y: 0.1, z: -d * 0.08, yaw: 0 } };
  }
  if (kind === "exercise_mat") {
    const w = Math.max(0.3, targetW), d = Math.max(0.3, targetD);
    ctx._addRoundedBox(g, w, 0.055, d, 0, 0.028, 0, ctx._stdMat("#6ca9a1", 0.95), 0.025);
    const stripe = ctx._stdMat("#badad0", 0.95);
    for (const x of [-w * 0.35, w * 0.35]) ctx._addRoundedBox(g, 0.012, 0.003, d * 0.8, x, 0.057, 0, stripe, 0.002);
    return { liveTarget: null, height: 0.055, residentAnchor: { x: 0, y: 0.055, z: 0, yaw: 0 } };
  }
  if (kind === "dumbbells") {
    const mat = ctx._stdMat("#43536b", 0.8);
    const weights = new THREE.Group(); g.add(weights); g.userData.floorWeights = weights;
    for (const z of [-0.09, 0.09]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 10), mat);
      bar.rotation.z = Math.PI / 2; bar.position.set(0, 0.06, z); weights.add(bar);
      for (const x of [-0.1, 0.1]) {
        const weight = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 12), mat);
        weight.rotation.z = Math.PI / 2; weight.position.set(x, 0.06, z); weights.add(weight);
      }
    }
    return { liveTarget: null, height: 0.12, residentAnchor: { x: 0, y: 0, z: 0.22, yaw: 0 } };
  }
  if (kind === "cat_wand") {
    const wand = new THREE.Group();
    g.add(wand);
    g.userData.wand = wand;
    const wood = ctx._stdMat("#975f42", .8), cord = ctx._stdMat("#51405a", .9);
    ctx._addRoundedBox(wand, .018, .018, .48, 0, 0, .22, wood, .006);
    ctx._addRoundedBox(wand, .034, .034, .13, 0, 0, .035, cord, .01);
    // The string and the feather hang from the tip on their own (cat-play.js).
    const string = g.userData.cord = new THREE.Mesh(new THREE.BoxGeometry(.004, 1, .004), cord);
    const lure = g.userData.lure = new THREE.Group();
    for (const side of [-1, 1]) {
      const feather = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), ctx._stdMat(side < 0 ? "#eb6379" : "#39b9bb", .7));
      feather.scale.set(.025, .064, .016);
      feather.position.set(side * .025, -.018, 0);
      feather.rotation.z = side * .5;
      lure.add(feather);
    }
    g.add(string, lure);
    restWand(g);
    // The stand's size, whatever the wand and the feather are doing: the cat and the person sit by it.
    g.userData.footprint = new THREE.Box3(new THREE.Vector3(-.056, .004, -.103), new THREE.Vector3(.056, .474, .326));
    const cat = { x: 0, y: 0, z: .36, yaw: Math.PI };
    return { liveTarget: null, height: .5, residentAnchor: cat, residentSeats: [cat, { x: -.11, y: 0, z: -.36, yaw: 0 }] };
  }
  if (kind === "scratching_post") {
    const w = Math.max(0.3, targetW), d = Math.max(0.3, targetD);
    const rope = ctx._stdMat("#c8ad78", 0.95), base = ctx._stdMat("#a18b73", 0.95);
    ctx._addRoundedBox(g, w, 0.04, d, 0, 0.02, 0, base, 0.01);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 16), rope);
    post.position.set(0, 0.29, -d * 0.26); g.add(post);
    for (let y = 0.1; y < 0.52; y += 0.08) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.004, 6, 16), base);
      ring.rotation.x = Math.PI / 2; ring.position.set(0, y, -d * 0.26); g.add(ring);
    }
    return { liveTarget: null, height: 0.54, residentAnchor: { x: 0, y: 0.04, z: d * 0.22, yaw: Math.PI } };
  }
  if (kind === "cardboard_box") {
    const w = Math.max(0.3, targetW), d = Math.max(0.3, targetD), h = 0.28;
    const mat = ctx._stdMat("#b98e5d", 0.95);
    ctx._addRoundedBox(g, w, 0.02, d, 0, 0.01, 0, mat, 0.005);
    ctx._addRoundedBox(g, w, h, 0.02, 0, h / 2, -d / 2, mat, 0.005);
    ctx._addRoundedBox(g, w, h, 0.02, 0, h / 2, d / 2, mat, 0.005);
    for (const x of [-w / 2, w / 2]) ctx._addRoundedBox(g, 0.02, h, d, x, h / 2, 0, mat, 0.005);
    const tape = ctx._stdMat("#ddbd85", 0.95);
    ctx._addRoundedBox(g, w * 0.16, h * 0.35, 0.004, 0, h * 0.8, d / 2 + 0.012, tape, 0.002);
    return { liveTarget: null, height: h, residentAnchor: { x: 0, y: 0.02, z: 0, yaw: 0 } };
  }
  if (kind === "dog_cushion") {
    const radius = Math.max(0.15, Math.min(targetW, targetD) * 0.46);
    if (!ghost) ctx._addShadowBlob(g, radius * 2.4, radius * 2.4, 0, 0, 0.5);
    const pad = new THREE.Mesh(new THREE.SphereGeometry(radius, 24, 12), ctx._stdMat("#8b9eae", 0.95));
    pad.scale.set(1, 0.22, 0.85);
    pad.position.y = radius * 0.2;
    pad.castShadow = true;
    pad.receiveShadow = true;
    g.add(pad);
    const seam = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.82, 0.006, 6, 32), ctx._stdMat("#637b8d", 0.95));
    seam.rotation.x = Math.PI / 2;
    seam.scale.y = 0.85;
    seam.position.y = radius * 0.32;
    g.add(seam);
    const dog = { x: 0, y: radius * 0.4, z: 0, yaw: 0 };
    return { liveTarget: null, height: radius * 0.42, residentAnchor: dog,
      // Being stroked it stands across the person, back within reach of the right hand.
      residentSeats: [{ ...dog, yaw: -Math.PI / 2 }, { x: .11, y: 0, z: .28, yaw: Math.PI }] };
  }
  if (kind === "cat_tree") return buildCatTree(ctx, g, targetW, targetD, ghost);
  if (kind === "pet_ball") return buildPetBall(ctx, g, targetW, targetD, ghost);
  if (kind === "table") return buildLowTable(ctx, g, targetW, targetD, ghost);
  if (["dining_table", "tea_table", "board_game", "puzzle_table"].includes(kind)) return buildDiningTable(ctx, g, targetW, targetD, ghost, kind);
  if (kind === "game_console") {
    ctx._addRoundedBox(g, targetW, 0.14, targetD, 0, 0.07, 0, ctx.kit.matMetalDark, 0.023);
    ctx._addRoundedBox(g, targetW, 0.034, targetD, 0, 0.15, 0, ctx._stdMat("#ece5df", 0.6), 0.012);
    ctx._addBox(g, targetW * 0.5, 0.012, 0.01, 0, 0.09, targetD / 2, ctx._stdMat("#64dee5", 0.4));
    return { liveTarget: null, height: 0.17 };
  }
  if (kind === "side_table") return buildSideTable(ctx, g, targetW, targetD, lit, ghost);
  if (kind === "bookcase") return buildBookcase(ctx, g, targetW, targetD, ghost);
  if (kind === "dresser") return buildDresser(ctx, g, targetW, targetD, ghost);
  if (kind === "console") return buildConsole(ctx, g, targetW, targetD, lit, ghost);
  if (kind === "floor_lamp") return buildFloorLamp(ctx, g, targetW, targetD, lit, ghost, lightColor);
  return null;
}
