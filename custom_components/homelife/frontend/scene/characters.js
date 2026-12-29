import { witnessedEvent } from "../resident-thought.js";
import { updateLeisureEffects, updateTap } from "./leisure-effects.js";
import { addDish, addSpoon } from "./kitchen.js";
import { addGuitar } from "./hobby.js";
import { addPastimeProp, PASTIME_KINDS } from "./pastimes.js";
import { addPartyProp, PARTY_KINDS, PARTY_STANDS } from "./party.js";
import { addTreatProp, TREAT_KINDS } from "./treats.js";
import { addGloves, addKimjangProp } from "./kimjang.js";
import { addPyeongsangProp } from "./pyeongsang.js";
import { addFloorTableProp } from "./floor-table.js";
import { addHolidayProp } from "./holiday.js";
import { addYutProp } from "./yutnori.js";
import { addBirthdayProp } from "./birthday.js";
import { addChristmasProp, CHRISTMAS_TREE, GIFT_BOXES } from "./christmas.js";
import { SNOWMAN } from "./snowman.js";
import { addWarmSeatProp, FIREPLACE, ONDOL_NOOK } from "./warm-seats.js";
import { addMildSeatProp, AZALEA_POT, HAMMOCK } from "./mild-seats.js";
import { addCampPhotoProp, PHOTO_FRAME, PLAY_TENT } from "./camp-photo.js";
import { addJangdokProp, JANGDOKDAE } from "./jangdok.js";
import { addUpkeepProp, UPKEEP_KINDS, WIPE_KINDS } from "./upkeep.js";
import { addPetCareProp } from "./pet-care.js";
import { HOUSEWORK_KINDS } from "./housework.js";
import { syncPlushes } from "./plush.js";
import * as THREE from "../vendor/three.module.min.js";
import { detachStep, dropStep, setStep, stepFoot, stepOff, workSpot } from "./work-stations.js";
import { addStool, equipArtist, equipPlayer, syncDisplays, syncProjects } from "./projects.js";
import { addChoreParts, STOOLS, choreProgress, resumeChore, addCrate } from "./chore-props.js";
import { mealClock, resumeMeal } from "./work-motion.js";
import { addYardLeaves, buildTool, cleaningTool, sweepFacing } from "./floor-care.js";
import { equipYardWeather } from "./yard-weather.js";
import { addBreath, addTongue } from "./social-motion.js";
import { idleStep, planResidentUpdates, residentOutfit } from "../resident-diff.js";
import { destinations, onFurniture, onLastLeg, settlesAt, yieldToResident } from "../resident-traffic.js";
import { crossesResident, finishRoute, residentRadius, residentRoute } from "../resident-routing.js";
import { residentSeatAnchor } from "../resident-seats.js";
import { floorSpot, footprint, insideWalls, overlaps } from "../resident-floor-spot.js";
import { sunNapSpot, sunNaps } from "./sun-nap.js";
import { applyCharacterMotion } from "../character-motion.js";
import { residentPace, residentPhase, smoothProgress } from "./resident-animation.js";
import { carryPoseBlend } from "./pose-blend.js";
import { carryFeet } from "./foot-steps.js";
import { buildCharacterModel } from "./character-models.js";
import { photoFingers } from "./clay-residents.js";
import { attachProp, heightIn } from "./character-rig.js";
import { disposeObjectTree, wallCellOf, withEventProps } from "./shared.js";
import { buildCup } from "./cup.js";
import { DISH_ACTIVITIES } from "./dish-motion.js";
import { CHASE_REACH, updateBallEffects } from "./pet-ball.js";
import { wandSpots } from "./cat-play.js";
import { robotBodyPose, sideSpots } from "./robot-vacuum.js";
import { ROBOT_RADIUS } from "./robot-vacuum-path.js";

// How far from a pot's centre somebody looking at it stands.
const PLANT_STAND = 0.26;
import { roomAt } from "./robot-vacuum-path.js";
import { bodyDistance, cleaningRobot, routeAway, routeBeside } from "./vacuum-pets.js";
import { addYawn } from "./companion-motion.js";
import { facesRest, hasOpenSides, hasOwnChairs, headFirst, placeOnMove, seatExits, seatMove, seatState, shiftsOf } from "./seat-moves.js";

const PET_KINDS = new Set(["cat", "dog", "dog_shiba", "dog_husky", "fox"]);
// Choose once at arrival. The camera may not have rendered its first frame yet.
function faceWork(info, scene) {
  const work = info.workingPose;
  if (!work) return;
  if (work.turn == null) {
    const { theta, phi, radius, lookTarget } = scene;
    const distance = radius * Math.sin(phi);
    const dx = lookTarget.x + distance * Math.sin(theta) - info.group.position.x;
    const dz = lookTarget.z + distance * Math.cos(theta) - info.group.position.z;
    const side = dx * Math.cos(work.yaw) - dz * Math.sin(work.yaw);
    work.turn = side < -1e-6 ? -work.angle : work.angle;
  }
  info.finalRotation = work.yaw + work.turn;
  if (info.group.userData.rig) info.group.userData.rig.workTurn = work.turn;
}

// The fridge's place beside its door (furniture.js), where there is floor to stand on.
function besideDoor(model, small, free) {
  const side = small ? model?.userData?.sideAnchor?.small : model?.userData?.sideAnchor;
  if (!side) return null;
  const spot = new THREE.Vector3(side.x, 0, side.z).multiply(model.scale).applyEuler(model.rotation).add(model.position);
  return free(spot) ? side : null;
}

// A body a little off its place (up at the fridge, at play, running after the ball) is where it
// is: it does not snap back onto the place when the plan changes. Leaving, it walks on from there;
// staying, what moved it keeps hold of it. `lowered`: the body is already copied, getting down.
function keepShift(info, shifts, start, goal, lowered, { cx, cz }) {
  const { work, play, chase, activity } = shifts ?? {};
  const x = (work?.x ?? 0) + (play?.x ?? 0) + (chase?.x ?? 0), z = (work?.z ?? 0) + (play?.z ?? 0) + (chase?.z ?? 0);
  if (!x && !z) return;
  const rig = info.group.userData.rig;
  if (!lowered && !info.seatMove) {
    info.group.position.x += x;
    info.group.position.z += z;
    // Done with what it went up for, it steps back even if it stays at the piece.
    if (!info.walk && info.activity !== activity && (work?.x || work?.z)) info.walk = { points: [goal], index: 0, goal };
  }
  const gone = Boolean(info.walk) || lowered;
  // The route begins at the place it was shifted from: there is no going back there first.
  const [first] = info.walk?.points ?? [];
  if (info.walk?.points.length > 1 && Math.hypot(first.x - start.x, first.y - start.y) < 0.001) info.walk.points = info.walk.points.slice(1);
  if (rig && (work || rig.workShift)) rig.workShift = gone ? { x: 0, z: 0 } : { ...work };
  info.playShift = gone || !play ? null : { ...play };
  info.chaseShift = gone || !chase ? null : { ...chase };
}

// The camera over the floor, for a body turning a little its way.
function eyeOnFloor({ theta, phi, radius, lookTarget }) {
  if (!lookTarget) return null;
  const distance = radius * Math.sin(phi);
  return { x: lookTarget.x + distance * Math.sin(theta), z: lookTarget.z + distance * Math.cos(theta) };
}

const HUMAN_SCALE = 1.55;
const COMPANION_SCALE = 1.25;
export const HUMAN_SLEEP_TILT = -Math.PI / 2 + 0.175;
const FADE_SECONDS = 0.25;
// How far from a step the walk ends and the climb begins.
const STEP_UP = 0.24;
// Radians a second: the fastest a walking body turns.
const WALK_TURN_RATE = 7.5;
// Seats with a back and nothing in front.
const OPEN_SEATS = new Set(["sofa", "chair", "armchair"]);
const TABLES = new Set(["dining_table", "tea_table", "board_game", "puzzle_table"]);
// Shared steps with the eyes on the camera, the strip in hand, the dartboard or the puzzle.
const LOOKS_AHEAD = new Set(["booth_pose", "booth_heart", "booth_print", "dart_throw", "dart_watch", "dart_bull", "karaoke_bow", "puzzle_sort", "puzzle_place", "puzzle_find", "kimjang_store", "pyeongsang_slice", "pyeongsang_nap", "seollal_bow", "chuseok_fill", "holiday_wipe", "yut_throw", "yut_move", "yut_point", "yut_gather", "yut_tidy", "stew_cook", "pork_grill", "pork_wait", "floor_wipe", "birthday_wipe", "dol_look", "dol_offer", "dol_pick", "dol_wipe", "cake_light", "cake_wipe", "tree_hang", "tree_star", "tree_cheer", "tree_light", "tree_admire", "snow_warm", "snow_base_a", "snow_base_b", "snow_head_a", "snow_head_b", "snow_lift_a", "snow_lift_b", "snow_trim_a", "snow_trim_b", "snow_admire", "gift_open", "ondol_tuck", "fire_light", "fire_gaze", "fire_warm", "fire_bank", "fire_drowse", "azalea_look", "azalea_smell", "azalea_water", "hammock_sway", "hammock_nap", "hammock_push", "camp_lamp", "camp_unroll", "camp_shadow", "camp_guess", "camp_dim", "frame_look", "frame_hold", "frame_return"]);
const SEAT_KINDS = new Set(["chair", "armchair", "sofa", "kimjang_mat", "pyeongsang", "holiday_table", "yut_mat", "floor_table", "dol_table", GIFT_BOXES, ONDOL_NOOK, FIREPLACE, AZALEA_POT, PLAY_TENT, SNOWMAN, ...TABLES]);
const READING_KINDS = new Set(["desk", "bookcase"]);
export function toiletVisualAllowed(step, previous, furnitureId) {
  if (step === "use") return true;
  if (step === "flush") return Boolean(previous?.toiletUsed && previous.toiletStep === "use" && previous.furnitureId === furnitureId && !previous.walk);
  // A fresh screen may open at the basin, independently of the private steps.
  if (step === "hands") return !previous || Boolean(previous?.toiletFlushed && previous.toiletStep === "flush" && !previous.walk);
  return false;
}
const DEFAULT_ACCENTS = {
  mori: "#98bd5e",
  cat: "#e5a365",
  dog: "#c98b55",
  dog_shiba: "#e2b574",
  dog_husky: "#7c8996",
  fox: "#d97343",
  robot: "#6bb7d8",
};

// Props belong to the disposable resident tree and only appear at the destination.
// A dumbbell in each hand socket, so a curl bends the elbow with the weight in the hand (MOT-04).
export function equipWeights(rig) {
  if (!rig || rig.weights) return;
  rig.weights = rig.arms.map((_, index) => {
    const weight = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: "#43536b", roughness: 0.8 });
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.09, 8), mat);
    bar.rotation.z = Math.PI / 2; weight.add(bar);
    for (const x of [-0.045, 0.045]) {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.018, 10), mat);
      plate.rotation.z = Math.PI / 2; plate.position.x = x; weight.add(plate);
    }
    attachProp(rig, weight, { hand: index, offset: [0, 0, 0.003], rotation: [0, rig.spine ? Math.PI / 2 : 0, 0] });
    return weight;
  });
}

// "Checking the kitchen" (cooking with nothing on the stove, MOT-11): into the fridge when one
// stands there, else with an empty bowl. At the counter's hob it is cooking.
export function browsingAs(member, kind) {
  if (member.activity !== "cook" || member.meal_kind || kind === "kitchen_counter" || PET_KINDS.has(member.kind)) return null;
  return kind === "fridge" ? "peek_fridge" : "browse_kitchen";
}

export function addChoreProp(group, { activity, id, in_yard: inYard = false, browse = false, meal_kind: mealKind, coffee_stage: coffeeStage, mirror_step: mirrorStep, wash_step: washStep, shower_step: showerStep, furniture_kind: furnitureKind, dol_pick: dolPick, present, memory_recall: recall, seat_index, tool = "vacuum" }, ctx = null, inPlace = true) {
  const rig = group.userData.rig;
  if (!rig || rig.pet || rig.prop) return;
  const prop = new THREE.Group();
  const part = (geometry, color, x, y, z, tilt = 0) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    mesh.rotation.x = tilt;
    prop.add(mesh);
    return mesh;
  };
  if (rig.spine && ((activity === "wash" && washStep === "face") || activity === "wash_dishes") && !rig.drops) {
    const drops = new THREE.Group();
    const water = new THREE.MeshStandardMaterial({ color: "#81d9fc", roughness: 0.18 });
    const drop = new THREE.SphereGeometry(0.006, 8, 6);
    for (let i = 0; i < 6; i++) drops.add(new THREE.Mesh(drop, water));
    drops.visible = false;
    group.add(drops);
    rig.drops = drops;
  }
  // A resident keeps the same tool across snapshots, even if the route changes.
  const eating = activity === "snack" && rig.spine && rig.hands?.[0] && rig.hands[1] && rig.head?.userData?.contacts?.mouth;
  if (addChoreParts(rig, prop, activity, tool, inYard)) {
    if (STOOLS[activity] && inPlace && !rig.stool) addStool(rig, STOOLS[activity]);
  } else if (mealKind || (activity === "cook" && furnitureKind === "kitchen_counter")) {
    // At the counter's hob it is the same pan as on the induction stand.
    const dish = mealKind || "induction";
    addDish(prop, part, dish, activity === "cook", Boolean(eating));
    prop.userData.dish = dish;
    prop.userData.served = activity === "snack";
  } else if (activity === "take_memo") {
    // The note taken off the board: plain paper, no writing.
    part(new THREE.BoxGeometry(0.058, 0.062, 0.004), "#ffe27a", 0, 0, 0);
  } else if (activity === "peek_fridge") {
    part(new THREE.SphereGeometry(0.032, 12, 8), "#e66946", 0, 0, 0);
    part(new THREE.BoxGeometry(0.024, 0.012, 0.014), "#64963b", 0.007, 0.031, 0);
    prop.userData.contacts = { fruitGrip: [0, -0.018, -0.022] };
    prop.userData.browse = browse;
    prop.visible = false;
  } else if (activity === "browse_kitchen") {
    // Nowhere to cook or to look into: an empty bowl and something small to put in it.
    part(new THREE.CylinderGeometry(0.05, 0.034, 0.03, 16, 1, true), "#f4efe6", 0, 0, 0).material.side = THREE.DoubleSide;
    part(new THREE.CylinderGeometry(0.034, 0.034, 0.006, 16), "#e9e2d4", 0, -0.013, 0);
    part(new THREE.SphereGeometry(0.019, 10, 8), "#e66946", 0.008, 0.003, 0);
    part(new THREE.BoxGeometry(0.014, 0.008, 0.01), "#64963b", 0.012, 0.023, 0);
  } else if (activity === "shared_clear") {
    // The board game has its own pieces and box (board-game.js).
    if (rig.spine && furnitureKind === "board_game") return;
    const saucer = part(new THREE.CylinderGeometry(0.066, 0.06, 0.012, 16), "#b67b4e", 0, -0.042, 0);
    const cup = buildCup({ lid: false, ctx });
    prop.add(cup);
    if (rig.spine) {
      const cloth = part(new THREE.BoxGeometry(0.056, 0.012, 0.044), "#75b7cb", 0, 0, 0);
      cloth.visible = false;
      prop.userData.tea = { saucer, cup, cloth };
    }
  } else if (activity === "shared_console") {
    part(new THREE.BoxGeometry(0.14, 0.028, 0.06), "#2f3749", 0, 0, 0);
    for (const side of [-1, 1]) {
      part(new THREE.SphereGeometry(0.032, 12, 8), "#2f3749", side * 0.066, -0.01, -0.012);
      part(new THREE.CylinderGeometry(0.012, 0.012, 0.012, 8), side < 0 ? "#62d9ec" : "#ff936e", side * 0.05, 0.02, 0);
    }
    if (rig.spine) {
      // A stick on each side and the thumb that works it (play-motion.js).
      const skin = rig.hands[0].userData.skin;
      prop.userData.sticks = [-1, 1].map((side) => part(new THREE.CylinderGeometry(0.006, 0.004, 0.018, 8), "#c9d0d4", side * 0.028, 0.02, 0.006));
      prop.userData.thumbs = [-1, 1].map((side) => {
        const thumb = part(new THREE.CapsuleGeometry(0.0075, 0.018, 3, 8), skin, side * 0.05, 0.028, -0.004);
        thumb.geometry.rotateX(Math.PI / 2);
        return thumb;
      });
    }
  } else if (addPastimeProp(part, activity, rig.hands?.[0]?.userData.skin)) {
    // Built there.
  } else if (addPartyProp(part, prop, activity, rig) || addTreatProp(part, activity) || addUpkeepProp(part, prop, activity) || addPetCareProp(part, activity) || addKimjangProp(part, prop, activity) || addPyeongsangProp(part, prop, activity) || addHolidayProp(part, prop, activity) || addYutProp(part, prop, activity) || addFloorTableProp(part, prop, activity) || addBirthdayProp(part, prop, activity, dolPick) || addChristmasProp(part, prop, activity, { present, seat_index }) || addWarmSeatProp(part, prop, activity) || addMildSeatProp(part, prop, activity) || addCampPhotoProp(part, prop, activity, recall) || addJangdokProp(part, activity)) {
    // Built there.
  } else if (activity === "household_guitar") {
    addGuitar(prop);
  } else if (activity === "household_paint") {
    part(new THREE.CylinderGeometry(0.006, 0.006, 0.18, 8), "#75462b", 0.08, 0.044, 0.09, 0.98);
    part(new THREE.SphereGeometry(0.012, 8, 6), "#75b5ce", 0.08, 0.098, 0.17);
    part(new THREE.CylinderGeometry(0.057, 0.057, 0.01, 12), "#e3c695", -0.08, 0, 0);
  } else if (activity === "household_clean_tank") {
    part(new THREE.BoxGeometry(0.075, 0.05, 0.035), "#f6d865", 0.06, 0.04, 0.085);
  } else if (activity === "household_feed_fish" || activity === "household_sow") {
    part(new THREE.BoxGeometry(0.06, 0.085, 0.026), "#ffb463", 0, 0.04, 0.04, 0.8);
  } else if (activity === "household_harvest") {
    part(new THREE.SphereGeometry(0.043, 12, 8), "#eb6446", 0, 0.02, 0);
  } else if (["household_collect", "household_load", "household_hang", "household_fold", "household_choose_outfit"].includes(activity)) {
    const hanging = activity === "household_hang" || activity === "household_choose_outfit";
    part(new THREE.BoxGeometry(0.16, hanging ? 0.14 : 0.045, hanging ? 0.025 : 0.1), "#75b7cb", 0, 0, 0);
    part(new THREE.BoxGeometry(0.16, 0.016, hanging ? 0.026 : 0.1), "#fff2d8", 0, hanging ? -0.04 : 0.03, 0);
  } else if (activity === "household_bag") {
    part(new THREE.SphereGeometry(0.06, 12, 10), "#56636a", 0, 0, 0);
    part(new THREE.CylinderGeometry(0.012, 0.025, 0.035, 8), "#56636a", 0, 0.062, 0);
  } else if (activity === "household_shoes") {
    part(new THREE.BoxGeometry(0.045, 0.025, 0.11), "#8b654d", 0, 0, 0);
    part(new THREE.BoxGeometry(0.047, 0.007, 0.112), "#e6d7ba", 0, -0.015, 0);
  } else if (activity === "sweep") {
    const piece = buildTool(tool, tool === "vacuum" ? 0.54 : 0.38, inYard);
    piece.position.z = tool === "vacuum" ? 0.18 : 0.145;
    prop.userData.tool = tool;
    prop.add(piece);
  } else if (activity === "drink" || (activity === "coffee" && (coffeeStage ?? "sip") === "sip")) {
    // The cup is carried from the machine to the seat and sipped from.
    const cup = buildCup({ ctx, lid: false, liquid: activity === "drink" ? "#7ac7f2" : "#4a2c17" });
    // Turn only the carried handle towards the shoulder. Both models are 0.079 high.
    cup.rotation.y = 0.65;
    prop.add(cup);
    prop.userData.contacts = { grip: [0.038, 0, -0.029], rim: [0, 0.0395, -0.036], up: [0, 1, 0] };
  } else if (activity === "mirror" && (mirrorStep ?? "brush") === "brush") {
    prop.userData.contacts = { handle: [0, -0.026, 0], tip: [0, 0.065, 0] };
    // A hairbrush: wooden handle, a flat head with a row of bristles.
    part(new THREE.CylinderGeometry(0.0085, 0.0105, 0.075, 10), "#8a5a35", 0, 0, 0);
    part(new THREE.BoxGeometry(0.034, 0.016, 0.044), "#c98f5d", 0, 0.0475, 0);
    part(new THREE.BoxGeometry(0.028, 0.012, 0.036), "#f2e8d5", 0, 0.0605, 0);
  } else if (activity === "wash" && washStep === "teeth") {
    prop.userData.contacts = { handle: [0, -0.033, 0], tip: [0, 0.054, 0.019] };
    // A toothbrush: a slim handle with a small white-bristled head.
    part(new THREE.CylinderGeometry(0.0055, 0.0075, 0.082, 8), "#3d9ccf", 0, 0, 0);
    part(new THREE.BoxGeometry(0.016, 0.026, 0.012), "#3d9ccf", 0, 0.052, 0);
    part(new THREE.BoxGeometry(0.014, 0.022, 0.014), "#f6f9fb", 0, 0.054, 0.012);
  } else if ((activity === "wash" && washStep === "dry") || (activity === "shower" && showerStep === "dry")) {
    // A towel held to the face: a folded cloth with a darker stripe along its ends.
    part(new THREE.BoxGeometry(0.15, 0.1, 0.02), "#7fb9a3", 0, 0, 0);
    part(new THREE.BoxGeometry(0.152, 0.016, 0.022), "#f1e7d0", 0, 0.034, 0);
    part(new THREE.BoxGeometry(0.152, 0.016, 0.022), "#f1e7d0", 0, -0.034, 0);
  } else if (activity === "refill_bowl") {
    // A bag of kibble: a tan paper sack with a folded top and a pale label.
    part(new THREE.BoxGeometry(0.085, 0.12, 0.05), "#b98550", 0, 0, 0);
    part(new THREE.BoxGeometry(0.087, 0.02, 0.052), "#8f6338", 0, 0.068, 0);
    part(new THREE.BoxGeometry(0.05, 0.04, 0.004), "#f3e9d6", 0, 0.005, 0.027);
  } else if (activity === "cook" || activity === "snack") {
    // A snack, or what was cooked: browsing has its own things above.
    const cooking = activity === "cook";
    part(new THREE.CylinderGeometry(0.075, 0.049, 0.044, 16),
      cooking ? "#cf6046" : "#f8ede2", 0, 0, 0);
    part(new THREE.SphereGeometry(0.05, 12, 8), "#fff2b5", 0, 0.014, 0);
    for (const side of [-1, 1]) {
      part(new THREE.SphereGeometry(0.017, 8, 6), side < 0 ? "#68a15e" : "#f69042",
        side * 0.03, 0.051, 0.012);
      if (cooking) part(new THREE.BoxGeometry(0.04, 0.012, 0.023), "#544843", side * 0.08, 0.01, 0);
    }
  } else if (activity === "household_water" || activity === "water_plant" || activity === "check_soil" || activity === "refill_water") {
    part(new THREE.CylinderGeometry(0.043, 0.052, 0.09, 16), "#45b8ab", 0, 0, 0);
    part(new THREE.CylinderGeometry(0.012, 0.017, 0.12, 8), "#45b8ab", 0, 0.015, 0.083, 1.12);
    part(new THREE.TorusGeometry(0.036, 0.008, 6, 16), "#ffd76e", 0, 0.05, 0);
  } else if (DISH_ACTIVITIES.has(activity) && !rig.spine) {
    // Mori and the robot put plates into the machine too (dish-motion.js).
    prop.userData.parts = {};
    for (const name of ["plate", "crate"]) prop.add(prop.userData.parts[name] = new THREE.Group());
    const put = (name) => (geometry, color, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
      mesh.position.set(x, y, z);
      prop.userData.parts[name].add(mesh);
      return mesh;
    };
    put("plate")(new THREE.CylinderGeometry(0.048, 0.036, 0.008, 18), "#f4efe6");
    addCrate(put("crate"));
    prop.userData.unloading = activity === "unload_dishes";
  } else if (["wash_dishes", "unload_dishes", "load_dishwasher"].includes(activity)) {
    part(new THREE.CylinderGeometry(0.077, 0.055, 0.018, 18), "#eefaff", 0, 0, 0, 0.8);
    const sponge = part(new THREE.BoxGeometry(0.058, 0.03, 0.038), "#ffcd50", 0, 0.025, 0.02);
    if (activity === "wash_dishes") {
      prop.userData.sponge = sponge;
      prop.userData.contacts = { support: [-0.045, 0, -0.055], scrub: [0.012, 0.017, -0.009], park: [0.087, 0.158, 0.058] };
    }
  } else if (["laundry", "unload_laundry", "fold_laundry"].includes(activity)) {
    part(new THREE.BoxGeometry(0.18, 0.07, 0.1), "#c58957", 0, 0, 0);
    part(new THREE.BoxGeometry(0.155, 0.025, 0.097), "#91bfdf", 0, 0.04, 0);
    part(new THREE.BoxGeometry(0.135, 0.025, 0.09), "#f2acaa", 0, 0.065, 0);
  } else return;
  if (eating) {
    if (!mealKind || ["rice_cooker", "induction", "microwave", "kimchi_fridge"].includes(mealKind)) addSpoon(prop, Boolean(mealKind));
    if (prop.userData.spoon || prop.userData.handFood) {
      prop.userData.meal = true;
      prop.userData.contacts = {
        ...prop.userData.contacts, base: mealKind ? 0.011 : 0.022,
        support: [-0.042, 0.007, -0.064], carry: [0.042, 0.007, -0.064],
      };
    }
  }
  // Steam rises only off the pan.
  if (activity === "cook" && prop.userData.dish === "induction") {
    const steam = new THREE.Group();
    const mist = new THREE.MeshBasicMaterial({ color: "#fffaf0", transparent: true, opacity: 0.65, depthWrite: false });
    const puff = new THREE.SphereGeometry(0.015, 8, 6);
    for (let i = -1; i <= 1; i++) {
      const cloud = new THREE.Mesh(puff, mist);
      cloud.position.set(0.035 + i * 0.014, 0.096 - Math.abs(i) * 0.019, 0.018 - i * 0.022);
      cloud.scale.y = 1.4;
      steam.add(cloud);
    }
    steam.visible = false;
    prop.add(steam);
    prop.userData.steam = steam;
  }
  if (activity === "sweep" && inYard && tool === "brush") {
    const head = prop.userData.parts?.head ?? prop.children[0]?.children[0];
    if (head) rig.yardLeaves = addYardLeaves(head);
  }
  attachProp(rig, prop);
  rig.prop = prop;
}

function addPetDish(rig) {
  if (rig.dish) return;
  const dish = rig.dish = new THREE.Group();
  const add = (geometry, color, y) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
    mesh.position.y = y;
    dish.add(mesh);
  };
  add(new THREE.CylinderGeometry(0.043, 0.032, 0.018, 16), "#d9786a", 0.009);
  add(new THREE.SphereGeometry(0.028, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), "#c99a5b", 0.012);
  dish.position.set(0, 0, 0.165);
  rig.root.add(dish);
}

// A throw over the lap of a sitter who is dozing or warming up. It belongs to
// the disposable resident tree and shows only while the resident stays seated.
export function addBlanket(group) {
  const rig = group.userData.rig;
  if (!rig || rig.pet || rig.blanket) return;
  const blanket = new THREE.Group();
  const hip = rig.legs[0] ? heightIn(rig.legs[0], group) : 0.1;
  const part = (w, h, d, color, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.95 }));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    blanket.add(mesh);
  };
  part(0.3, 0.04, 0.24, "#c4694f", 0, hip + 0.045, 0.12);
  part(0.3, 0.13, 0.034, "#c4694f", 0, hip - 0.02, 0.25);
  part(0.3, 0.012, 0.05, "#f0d9b5", 0, hip + 0.069, 0.13);
  part(0.3, 0.03, 0.012, "#f0d9b5", 0, hip - 0.02, 0.272);
  group.add(blanket);
  rig.blanket = blanket;
}

// Cross sections from the foot to the folded cuff. The two hems stay on the
// mattress while the raised part shifts with the sleeper, even on a tilted rig.
// Mori has no neck to draw the cuff up to: its cover stops below the face, high over the round body.
const PERSON_QUILT = { half: 0.18, rows: (base) => [[-0.05, base], [-0.04, 0.055], [-0.012, 0.085], [0.04, 0.087],
  [0.1, 0.1], [0.16, 0.109], [0.185, 0.11], [0.19, 0.12], [0.218, 0.123], [0.23, 0.11], [0.235, base]] };
const MORI_QUILT = { half: 0.2, rows: (base) => [[-0.13, base], [-0.09, 0.035], [-0.04, 0.09], [0.01, 0.132],
  [0.055, 0.153], [0.092, 0.162], [0.108, 0.166], [0.118, 0.152], [0.124, base]] };

function buildQuilt(ctx, built, shape = PERSON_QUILT) {
  const base = -built.sleepBaseY / built.baseScale;
  const positions = [], roll = [], indices = [];
  const rows = shape.rows(base);
  const segments = 20;
  for (const [row, [y, top]] of rows.entries()) {
    for (let i = 0; i <= segments; i++) {
      const u = 2 * i / segments - 1;
      const arch = Math.sqrt(1 - u ** 4);
      const lift = (top - base) * arch;
      positions.push(shape.half * u, y, base + lift * (1 + 0.018 * Math.cos(12 * u)));
      roll.push(lift * 0.11, 0, -lift * u * 0.17);
      if (!row || !i) continue;
      const b = row * (segments + 1) + i, a = b - segments - 1;
      indices.push(a - 1, a, b, a - 1, b, b - 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [new THREE.Float32BufferAttribute(roll, 3)];
  const seam = 6 * segments * 6;
  geometry.addGroup(0, seam, 0);
  geometry.addGroup(seam, indices.length - seam, 1);
  const quilt = new THREE.Mesh(geometry, [ctx._stdMat("#759fb9"), ctx._stdMat("#f7e6cf")]);
  quilt.rotation.x = -Math.PI / 2 - built.sleepTilt;
  quilt.castShadow = quilt.receiveShadow = true;
  return quilt;
}

// The existing pose each thing done without furniture is shown with (CHOICE-05); null is standing at
// rest. A pet's are steps of its bed and tree, set apart below.
function idlePose(step, kind, onFloor) {
  if (!step || PET_KINDS.has(kind)) return null;
  if (step === "floor_sit") return onFloor ? "warm_floor" : null;
  return { stretch: "exercise_stretch", muse: "muse", look_around: "window" }[step] ?? null;
}

export class SceneCharacterMethods {
  _buildCharacterGroup(kind, color, x, z, sitting = false, sleeping = false, readingBook = false, parent = this.houseRoot, outfit = null, floorSit = false) {
    const g = new THREE.Group();
    const isPet = PET_KINDS.has(kind);
    const sleepTilt = sleeping && !isPet ? (kind.startsWith("person_") ? HUMAN_SLEEP_TILT : -Math.PI / 2) : 0;
    const baseScale = isPet || kind === "mori" ? COMPANION_SCALE : HUMAN_SCALE;
    g.scale.setScalar(baseScale);
    g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: isPet };
    g.userData.rig.root = g;
    g.rotation.order = "YXZ";
    g.rotation.x = sleepTilt;
    let contactShadow;
    if (floorSit || (!sitting && !sleeping)) {
      contactShadow = this._addShadowBlob(g, isPet ? 0.28 : 0.34, isPet ? 0.28 : 0.34, 0, 0, 0.72, 0);
    }

    const accentColor = color || DEFAULT_ACCENTS[kind] || "#6c92b8";
    buildCharacterModel(this, g, kind, accentColor, { readingBook, x, z, outfit });

    // A book stays visible in the static pose when motion is reduced.
    if (readingBook && kind !== "mori" && !isPet) {
      const book = new THREE.Group();
      // Seated human legs stretch out in front, under the open cover held above the thighs.
      const seatedReader = sitting && kind.startsWith("person_");
      book.userData.seatedReader = seatedReader;
      if (seatedReader) book.position.set(0, 0.232, 0.138);
      else book.position.set(0, kind === "robot" ? 0.15 : 0.17, 0.115);
      book.rotation.x = seatedReader ? -0.4 : -0.54;
      const cover = new THREE.MeshStandardMaterial({ color: "#32618e", roughness: 0.7 });
      const paper = new THREE.MeshStandardMaterial({ color: "#fff6da", roughness: 0.9 });
      const ink = new THREE.MeshStandardMaterial({ color: "#7d8a95" });
      for (const side of [-1, 1]) {
        const page = new THREE.Group();
        page.rotation.z = side * 0.26;
        this._addBox(page, 0.103, 0.011, 0.134, side * 0.051, 0, 0, cover);
        this._addBox(page, 0.095, 0.012, 0.122, side * 0.048, 0.011, 0, paper);
        for (const line of [-0.025, 0, 0.025]) {
          this._addBox(page, 0.062, 0.002, 0.006, side * 0.047, 0.018, line, ink);
        }
        book.add(page);
      }
      if (g.userData.rig.spine) {
        if (!seatedReader) book.position.y = 0.205;
        const leaf = new THREE.Group();
        leaf.position.y = 0.02;
        this._addBox(leaf, 0.092, 0.002, 0.116, 0.046, 0, 0, paper);
        leaf.visible = false;
        book.add(leaf);
        book.userData.leaf = leaf;
      }
      g.add(book);
      g.userData.rig.book = book;
    }
    applyCharacterMotion(g.userData.rig, { sitting, sleeping, motion: false });

    // Measure the posed model before adding the invisible interaction target.
    let baseY = 0.02;
    let sleepBaseY = 0;
    let centeredSleepZ = 0;
    if (sleeping) {
      const bounds = new THREE.Box3();
      const part = new THREE.Box3();
      g.updateMatrixWorld(true);
      g.traverseVisible((node) => {
        if (node.isMesh && !node.userData.ignoreSleepBounds) bounds.union(part.setFromObject(node, true));
      });
      sleepBaseY = -bounds.min.y;
      baseY = 0.02 + sleepBaseY;
      centeredSleepZ = -(bounds.min.z + bounds.max.z) / 2;
    } else if (floorSit) {
      // Sitting on the floor itself, not on a seat: the lowest point of the legs rests on it.
      const bounds = new THREE.Box3(), part = new THREE.Box3();
      g.updateMatrixWorld(true);
      g.traverseVisible((node) => {
        if (node.isMesh && !node.userData.floorShadow) bounds.union(part.setFromObject(node, true));
      });
      baseY = 0.02 - bounds.min.y;
      contactShadow.position.y = (0.022 - baseY) / baseScale;
    } else if (sitting && !isPet) {
      const hip = g.userData.rig.legs[0];
      baseY -= (hip ? heightIn(hip, g) : 0) * baseScale;
    }
    g.position.set(x, baseY, z);

    const hitPad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.44, 10),
      this._hitMat()
    );
    hitPad.position.y = 0.2;
    g.add(hitPad);
    parent.add(g);
    const labelHeight = (sleeping ? (isPet ? 0.27 : 0.24) : isPet ? 0.34 : 0.48) * baseScale;
    return { group: g, contactShadow, baseY, baseScale, poseBaseY: baseY, sleepBaseY, centeredSleepZ, sleeping, sleepTilt, labelHeight };
  }

  setResidents(room, previousResidents = new Map()) {
    room = withEventProps(room);
    this.sunNaps = sunNaps(room);
    const world = room?.apartment;
    if (!world || !this.worldOrigin) return;
    // Whoever is out of the house has no body here; their projects stay where they are.
    const atHome = (world.residents ?? []).filter((member) => !member.away);
    for (const member of world.residents ?? []) {
      const existing = this.residentGroups.get(member.id);
      if (existing) { existing.reaction = member.player?.reaction ?? null; existing.personality = member.personality ?? ""; existing.needs = member.needs; existing.comfort = member.comfort; existing.coping = member.coping; }
    }
    if (this.viewerGreeting && !atHome.some((m) => m.id === this.viewerGreeting.id)) this.viewerGreeting = null;
    if (this.residentFocus) {
      if (atHome.some((m) => m.id === this.residentFocus.id)) this.deferredResidentRoom = room;
      else {
        clearTimeout(this.focusTimer);
        this.residentFocus = this.deferredResidentRoom = null;
      }
    }
    // Re-reading a cached snapshot must never rewind a reaction.
    if (Number.isFinite(room.event_time)) {
      const offset = room.event_time - performance.now() / 1000;
      this.expressionClock = Math.max(this.expressionClock ?? -Infinity, offset);
      if (this.photoClockAt !== room.event_time) {
        this.photoClockAt = room.event_time;
        this.photoClock = offset;
      }
    }
    for (const item of world.furniture ?? []) {
      const hung = this.furnitureGroups?.get(item.id)?.group.userData;
      if (item.energy) this.furnitureGroups?.get(item.id)?.group.userData.energy?.(item.energy);
      if (item.memo_notes != null) this.furnitureGroups?.get(item.id)?.group.userData.memo?.(item.memo_notes);
      if (item.snow && hung?.snowman) hung.snowman.state = item.snow;
      if (item.lid_open != null) {
        const jars = this.furnitureGroups?.get(item.id)?.group.userData.jangdok;
        if (jars) jars.lidOpen = item.lid_open;
      }
      if (item.trimmed != null) {
        const tree = this.furnitureGroups?.get(item.id)?.group.userData.christmasTree;
        if (tree) tree.trimmed = item.trimmed;
      }
    }
    syncDisplays(this, world.works);
    syncProjects(this, world.residents ?? []);
    const { next, changes } = planResidentUpdates(this.residentVisuals, atHome);
    // Conversation can start or stop without invalidating a seat or walking route.
    const updateGaze = () => {
      syncPlushes(this, world);
      for (const member of atHome) {
        const info = this.residentGroups.get(member.id);
        const rig = info?.group.userData.rig;
        if (!rig) continue;
        const prop = member.event_id && room.events?.active?.find((event) => event.id === member.event_id && ["parcel", "paper", "ball"].includes(event.kind));
        rig.parcelPose = !prop ? null : member.event_role === "lead" ? "open"
          : prop.kind === "ball" ? (prop.phase === "returning" ? "cheer" : "paw")
          : member.kind !== "cat" ? "sniff" : prop.kind === "paper" ? "paw" : "curl";
        info.mood = member.mood;
        info.photoPose = member.photo_pose ?? null;
        info.snack = member.snack ?? null;
        if (info.photoPose?.kind === "peace" && rig.hands?.[1]) {
          rig.peaceFingers ??= photoFingers(this, rig);
        }
        const sighting = witnessedEvent(member, room);
        info.greetingBird = sighting?.live && sighting.kind === "bird" &&
          sighting.room === member.current_room_id && sighting.room === info.currentRoomId
          ? this.windowEvents?.get("bird" + sighting.id)?.group : null;
        const bird = info.activity === "window" && member.activity === "window" && member.event_id &&
          this.windowEvents?.get("bird" + member.event_id);
        info.bird = bird && bird.data.target === member.opening_id && bird.data.room === member.current_room_id ? bird : null;
        const witnessed = info.bird?.data.witnesses?.[member.id];
        info.discovery = witnessed >= info.bird?.data.started && witnessed <= room.event_time ? witnessed : null;
        info.work = null;
        for (const work of world.works ?? []) {
          if (work.id && work.author === member.id && Number.isFinite(work.created_at) &&
              work.created_at <= room.event_time && (!info.work || work.created_at > info.work.created_at)) info.work = work;
        }
        rig.shadeEyes = member.shade_eyes ?? false;
        rig.music = member.music ?? null;
        rig.listening = Boolean(member.listening_to);
        info.dancePeer = member.dance_peer_id ?? null;
        info.socialPeer = member.social_peer_id ?? null;
        // Someone at the same table or board is company too, without being a conversation.
        info.sharedPeer = info.sharedStep ? member.shared_peer_id ?? null : null;
        info.sharedId = member.shared_id ?? null;
        const peer = this.residentGroups.get(member.social_peer_id);
        rig.talking = Boolean(peer);
        rig.lineSpeaker = member.conversation ? member.conversation.speaker === member.id : null;
        rig.speakerOffset = member.id < member.social_peer_id ? 0 : Math.PI;
        const screen = this.furnitureGroups?.get(member.game_screen ?? member.tv_id)?.group;
        rig.tvScreen = screen?.userData.tvCenter ? screen : null;
        if (member.activity === "pet_watch_tv" && screen && !info.walk) {
          info.finalRotation = Math.atan2(screen.position.x - info.group.position.x, screen.position.z - info.group.position.z);
          info.group.rotation.y = info.finalRotation;
        }
        const mate = peer ?? (screen || LOOKS_AHEAD.has(info.sharedStep) ? null : this.residentGroups.get(info.sharedPeer));
        const target = mate?.group ?? screen;
        const destination = settlesAt(info);
        const other = mate ? settlesAt(mate) : null;
        const dx = (other ? other.x - this.worldOrigin.cx : target?.position.x)
          - (destination ? destination.x - this.worldOrigin.cx : info.group.position.x);
        const dz = (other ? other.y - this.worldOrigin.cz : target?.position.z)
          - (destination ? destination.y - this.worldOrigin.cz : info.group.position.z);
        rig.lookYaw = target ? Math.atan2(dx, dz) - info.finalRotation : 0;
      }
    };
    this.routingWorld = world;
    this.routingLamp = room.lamp;
    if (!changes.length) return updateGaze();
    const members = new Map(atHome.map((member) => [member.id, member]));
    const { cx, cz } = this.worldOrigin;
    // Claim fixed anchors before flexible floor targets, regardless of snapshot order.
    const priority = ({ id }) => {
      const m = members.get(id);
      if (!m || this.residentFocus?.id === id) return 0;
      if (m.seat_index != null || m.furniture_kind === "water_purifier") return 1;
      // The two at the cat wand spread out, so they look after the other anchors have been claimed.
      if (m.furniture_kind === "cat_wand") return 2.5;
      return m.furniture_id ? 2 : 3;
    };
    changes.sort((a, b) => priority(a) - priority(b) || a.id.localeCompare(b.id));
    const pending = new Set(changes.map(change => change.id));
    for (const change of changes) {
      pending.delete(change.id);
      const existing = this.residentGroups.get(change.id);
      if (existing && this.residentFocus?.id === change.id && change.kind !== "remove") {
        next.set(change.id, this.residentVisuals.get(change.id));
        continue;
      }
      const chore = existing ? choreProgress(existing) : previousResidents.get(change.id)?.chore;
      const meal = existing ? mealClock(existing) : previousResidents.get(change.id)?.meal;
      const oldPosition = existing ? {
        // A cat at play is a little off its place (cat-play.js); it sets off from the place.
        x: existing.group.position.x - (existing.playShift?.x ?? 0) - (existing.chaseShift?.x ?? 0) - (existing.group.userData.rig?.workShift?.x ?? 0) + cx,
        y: existing.group.position.z - (existing.playShift?.z ?? 0) - (existing.chaseShift?.z ?? 0) - (existing.group.userData.rig?.workShift?.z ?? 0) + cz,
        roomId: existing.currentRoomId, furnitureId: onFurniture(existing),
      } : previousResidents.get(change.id);
      if (change.kind === "remove") {
        if (existing) this._disposeResident(existing);
        this.residentGroups.delete(change.id);
        continue;
      }
      const member = members.get(change.id);
      const space = this.spacesById.get(member.current_room_id) ?? this.spacesById.get(room.id);
      if (!space) {
        next.delete(change.id);
        continue;
      }
      const toiletVisible = member.activity !== "toilet" || toiletVisualAllowed(member.toilet_step, existing, member.furniture_id);
      const furniture = toiletVisible ? (world.furniture ?? []).find((item) => item.id === member.furniture_id && item.room_id === space.id) : null;
      // Dozing in an armchair is sitting up with eyes closed, not lying down.
      const dozing = member.activity === "nap" && furniture?.kind === "armchair";
      // The nap on the bench or in the hammock is only one to look at: the server plans it as rest.
      const benchNap = (member.shared_step === "pyeongsang_nap" && furniture?.kind === "pyeongsang")
        || (["hammock_sway", "hammock_nap"].includes(member.shared_step) && furniture?.kind === HAMMOCK);
      let sitting = !benchNap && ((Boolean(member.shared_step) && SEAT_KINDS.has(furniture?.kind)) || member.exercise_step === "rest" || dozing || ["sit", "tv", "watch_game", "pet_watch_tv", "bathe"].includes(member.activity) || (member.activity === "computer" && furniture?.kind === "computer") || (["read", "snack", "drink", "coffee", "hot_rest", "tired_rest"].includes(member.activity) && SEAT_KINDS.has(furniture?.kind)));
      // A pet at its bed circles and stretches awake, standing on the cushion; only the curl is lying down.
      const onPetBed = ["pet_bed", "dog_cushion"].includes(furniture?.kind) && PET_KINDS.has(member.kind);
      // A cat on its tree stands on a platform (the middle one climbing and coming down, the top one perched).
      const onCatTree = ["cat_tree", "scratching_post", "cardboard_box"].includes(furniture?.kind) && member.kind === "cat" && Boolean(member.cat_tree_step || member.cat_prop_step);
      // A pet and a person at a toy ball stand at their own spot beside it (seats 0 and 1).
      let onBall = furniture?.kind === "pet_ball" && Boolean(member.ball_step);
      let ballSeat = PET_KINDS.has(member.kind) ? 0 : 1;
      const treeSeat = member.cat_tree_step === "perch" ? 1 : 0;
      const sleeping = benchNap || (["sleep", "nap", "charge"].includes(member.activity) || (member.activity === "warm_floor" && PET_KINDS.has(member.kind)) || (furniture?.kind === "dog_cushion" && !member.pet_step) || (furniture?.kind === "cardboard_box" && member.cat_prop_step === "hide")) && !dozing && !(onPetBed && member.pet_bed_step === "circle");
      // The robot charges standing on its dock, which is far too small to lie on (MOT-11).
      const docked = sleeping && member.kind === "robot" && furniture?.kind === "charging_station";
      const rx = space.x + (space.width * member.x) / 100 - cx;
      const rz = space.y + (space.height * member.y) / 100 - cz;
      // Resting on a heated floor, one sits down where the whole body fits; a pet basking on it too.
      const idle = idleStep(member);
      const resting = (member.activity === "warm_floor" && !PET_KINDS.has(member.kind)) || idle === "floor_sit" ? "sit"
        : member.sun_spot || (member.activity === "pet_bask" && member.furniture_kind !== "heater") || (member.activity === "warm_floor" && sleeping) ? "bask" : null;
      // The server moves a sunbather with the light: a spot is only kept while it names the same one.
      const sunKey = member.sun_spot ? `${member.x},${member.y}` : null;
      const floorPeers = () => [...this.residentGroups].filter(([key, peer]) => key !== change.id && !pending.has(key) && peer.floorBody)
        .flatMap(([, peer]) => peer.floorBody);
      let spot = null;
      if (resting) {
        const centre = { x: space.x + space.width / 2, y: space.y + space.height / 2 };
        spot = (member.sun_spot ? sunNapSpot : floorSpot)(world, space, {
          shape: resting, kind: member.kind, lamp: room.lamp,
          preferred: { x: rx + cx, y: rz + cz },
          from: oldPosition?.roomId === space.id && !oldPosition.furnitureId ? oldPosition : null,
          keep: existing?.floorSpot?.shape === resting && existing.floorSpot.sun === sunKey ? existing.floorSpot : null,
          // Facing into the room, with the wall behind.
          yaws: (x, y) => [member.sun_spot?.yaw ?? (Math.hypot(centre.x - x, centre.y - y) > 0.3 ? Math.atan2(centre.x - x, centre.y - y) : 0)],
          peers: destinations(this, pending, change.id), bodies: floorPeers(),
        });
        if (spot) spot = { ...spot, shape: resting, sun: sunKey };
      }
      // No room to sit: stand there instead.
      const floorSit = resting === "sit" && Boolean(spot);
      sitting ||= floorSit;
      let built = change.kind === "move" && Boolean(existing.floorSit) === floorSit ? existing
        : this._buildCharacterGroup(member.kind, member.color, rx, rz, sitting, sleeping && !docked, member.activity === "read", this.residentRoot, residentOutfit(member), floorSit);
      if (!built) { next.delete(change.id); continue; }
      if (docked) built.sleeping = true;
      const model = this.furnitureGroups?.get(furniture?.id)?.group;
      if (onBall && model && !PET_KINDS.has(member.kind)) {
        // A person's spot may be blocked (a wall, a sofa): try the pet's spot, and if that is blocked
        // too the person simply plays near the ball without the throwing pose.
        const from = this.spacesById.has(oldPosition?.roomId) ? oldPosition : null;
        const spot = [1, 0].find((seat) => {
          const place = residentSeatAnchor(model.userData, seat, false);
          const point = new THREE.Vector3(place.x, 0, place.z).multiply(model.scale).applyEuler(model.rotation).add(model.position);
          const goalPoint = { x: point.x + cx, y: point.z + cz, roomId: space.id };
          // Already standing there (the step changed): nothing to route.
          if (from?.furnitureId === furniture.id && Math.hypot(from.x - goalPoint.x, from.y - goalPoint.y) < 0.02) return true;
          return residentRoute(world, from, goalPoint, { radius: 0.22, goalFurnitureId: furniture.id, lamp: room.lamp });
        });
        if (spot === undefined) onBall = false;
        else ballSeat = spot;
      }
      // A robot lies on its charging station and a pet on an electric blanket as on a bed.
      const filling = member.activity === "drink" && furniture?.kind === "water_purifier";
      const usesFurniturePose = Boolean(member.pet_step || member.pet_care_step) || filling || (member.meal_kind && furniture?.kind === member.meal_kind)
        || (sleeping && ["bed", "sofa", "charging_station", "electric_blanket", "pyeongsang", HAMMOCK].includes(furniture?.kind))
        || ((member.exercise_step || member.household_step) && ["dumbbells", "exercise_mat", "treadmill", ...HOUSEWORK_KINDS, "washer", "shoe_cabinet", "trash_bin", "turntable", "piano", "guitar", "easel", "aquarium", "planter_box", ...PASTIME_KINDS, ...PARTY_KINDS, ...TREAT_KINDS, ...UPKEEP_KINDS, "robot_vacuum", "litter_box", JANGDOKDAE].includes(furniture?.kind))
        || (member.household_step === "wipe" && WIPE_KINDS.includes(furniture?.kind))
        || (member.shared_step && ["photo_booth", "kimchi_fridge", CHRISTMAS_TREE, SNOWMAN, HAMMOCK, PHOTO_FRAME, ...PARTY_STANDS].includes(furniture?.kind))
        || onPetBed
        || onCatTree
        || onBall
        || (member.activity === "bathe" && furniture?.kind === "bathtub")
        || (member.activity === "shower" && furniture?.kind === "shower_booth")
        || (member.activity === "toilet" && ["toilet", "washbasin"].includes(furniture?.kind))
        || (sitting && SEAT_KINDS.has(furniture?.kind))
        || (member.activity === "computer" && furniture?.kind === "computer")
        || (member.activity === "mirror" && furniture?.kind === "full_length_mirror")
        || (member.activity === "wash" && furniture?.kind === "washbasin")
        || (["eat_bowl", "refill_bowl"].includes(member.activity) && furniture?.kind === "pet_bowl")
        || (["create", "admire"].includes(member.activity) && furniture?.kind === "desk")
        || (["load_dishwasher", "unload_dishes"].includes(member.activity) && furniture?.kind === "dishwasher")
        || (member.activity === "unload_laundry" && furniture?.kind === "washer")
        || (member.activity === "check_mail" && furniture?.kind === "mailbox")
        || (["check_soil", "plant_cheer"].includes(member.activity) && furniture?.kind === "planter_box")
        || (member.activity === "take_memo" && furniture?.kind === "memo_board")
        || (member.activity === "check_meter" && furniture?.kind === "energy_meter")
        || (member.activity === "pet_gather" && furniture?.kind === "pet_feeder")
        || (member.activity === "cat_inspect" && furniture?.kind === "litter_box")
        || (member.activity === "check_batteries" && furniture?.kind === "battery_box")
        || (member.activity === "read" && READING_KINDS.has(furniture?.kind));
      // The backend only knows the dock, so what depends on where the robot body is now is placed
      // here: a dog following it and a person helping it stand beside it, and a pet keeping away
      // without furniture to go to takes the corner farthest from it. All of them look at it.
      const besideRobot = (member.activity === "chase_vacuum" || member.activity === "vacuum_help") && furniture?.kind === "robot_vacuum";
      const awayFromRobot = member.activity === "flee_vacuum" && !member.furniture_id;
      let robotBody = null;
      let bodySpot = null;
      // The robot also cleans other rooms: a helper goes there, pets react only in their own room.
      let goalSpace = space;
      if (besideRobot || awayFromRobot) {
        const body = { x: 0, y: 0, yaw: 0 };
        const ctl = besideRobot ? model?.userData.robotVacuum : cleaningRobot(this, world, space.id);
        const seen = robotBodyPose(ctl, Date.now(), body) && (roomAt(world, body) ?? space);
        if (seen && (seen.id === space.id || member.activity === "vacuum_help")) {
          robotBody = body;
          goalSpace = seen;
          const from = this.spacesById.has(oldPosition?.roomId) ? oldPosition : null;
          const options = { radius: residentRadius(member.kind), lamp: room.lamp, reserved: destinations(this, pending, change.id) };
          const path = besideRobot ? routeBeside(world, goalSpace, from, body, options, member.activity === "chase_vacuum")
            : routeAway(world, space, from, body, options);
          bodySpot = path?.at(-1) ?? (besideRobot ? sideSpots(body, from, bodyDistance(options.radius))[0] : null);
        }
      }
      // A look at a pot is from within arm's reach of it, on whichever side can be walked to.
      if (["check_soil", "plant_cheer"].includes(member.activity) && furniture?.kind === "plant") {
        const pot = { x: space.x + (space.width * furniture.x) / 100, y: space.y + (space.height * furniture.y) / 100, roomId: space.id };
        const from = this.spacesById.has(oldPosition?.roomId) ? oldPosition : null;
        const turned = -(world.rotations?.[furniture.id] ?? 0) * Math.PI / 180;
        bodySpot = [0, Math.PI / 2, -Math.PI / 2, Math.PI]
          .map((side) => ({ x: pot.x + Math.sin(turned + side) * PLANT_STAND, y: pot.y + Math.cos(turned + side) * PLANT_STAND, roomId: space.id }))
          .find((point) => residentRoute(world, from, point, { radius: residentRadius(member.kind), goalFurnitureId: furniture.id, lamp: room.lamp })) ?? null;
        if (bodySpot) robotBody = pot;
      }
      const atDishes = DISH_ACTIVITIES.has(member.activity) && furniture?.kind === "dishwasher" ? model?.userData?.sideAnchor : null;
      // And the fridge is looked into past the edge of its door, which swings out in front of it.
      // With something else standing at that side one is left before it, as before.
      const atFridge = furniture?.kind === "fridge" && (member.activity === "peek_fridge" || browsingAs(member, furniture.kind) === "peek_fridge")
        ? besideDoor(model, ["mori", "robot"].includes(member.kind), (spot) => residentRoute(world, null,
          { x: spot.x + cx, y: spot.z + cz, roomId: space.id }, { radius: residentRadius(member.kind), goalFurnitureId: furniture.id, lamp: room.lamp })) : null;
      const anchor = atFridge ?? (usesFurniturePose ? atDishes ?? residentSeatAnchor(model?.userData, member.pet_step || furniture?.kind === "litter_box" ? (PET_KINDS.has(member.kind) && member.activity !== "cat_inspect" ? 0 : 1) : onCatTree ? treeSeat : onBall ? ballSeat : member.activity === "shower" ? (member.shower_step === "dry" ? 1 : 0) : member.seat_index, sleeping) : null);
      const furnitureYaw = -(world.rotations?.[furniture?.id] ?? 0) * Math.PI / 180;
      const target = new THREE.Vector3(rx, 0, rz);
      let yaw = 0;
      // At a hob, a sink or a basin the hands name the spot. A blocked front falls back to the
      // nearest free floor before it, without a step or a reach for the piece (MOT-08).
      let work = bodySpot ? null : workSpot(member, furniture, model, {
        previous: furniture && existing?.workTurn?.id === furniture.id ? existing.workTurn.turn : null,
        eye: eyeOnFloor(this),
      });
      const blocked = work && !residentRoute(world, null, { x: work.x + cx, y: work.z + cz, roomId: space.id },
        { radius: residentRadius(member.kind), goalFurnitureId: furniture.id, lamp: room.lamp });
      // What the server placed south of a turned piece stands before its front instead.
      if (furniture && (blocked || (!anchor && !bodySpot && ["cook", "wash_dishes", "peek_fridge"].includes(member.activity)))) {
        const ox = space.x + (space.width * furniture.x) / 100 - cx, oz = space.y + (space.height * furniture.y) / 100 - cz;
        const dx = rx - ox, dz = rz - oz, cos = Math.cos(furnitureYaw), sin = Math.sin(furnitureYaw);
        target.set(ox + dx * cos + dz * sin, 0, oz - dx * sin + dz * cos);
      }
      if (blocked) work = null;
      const stationAnchor = blocked ? null : anchor;
      if (work) {
        target.set(work.x, 0, work.z);
        yaw = work.yaw;
      } else if (stationAnchor) {
        target.set(anchor.x, anchor.y + (furniture?.kind === "cardboard_box" && member.cat_prop_step === "peek" ? 0.13 : 0), anchor.z).multiply(model.scale);
        // Along the length of it, not across.
        const sofaNap = sleeping && ["sofa", HAMMOCK].includes(furniture.kind);
        if (sofaNap) target.x = built.centeredSleepZ;
        else if (sleeping) target.z += built.centeredSleepZ;
        target.applyEuler(model.rotation).add(model.position);
        yaw = furnitureYaw + anchor.yaw + (sofaNap ? Math.PI / 2 : 0);
        // With the floor for it the two at the cat wand stand further apart (cat-play.js).
        const playing = furniture.kind === "cat_wand" && member.pet_step ? wandSpots(world, space, furniture, room.lamp) : null;
        const own = playing?.[PET_KINDS.has(member.kind) ? 0 : 1];
        // Someone already standing there keeps the place: this one plays from the stand's own.
        if (own && !destinations(this, pending, change.id, furniture.id)
          .some((peer) => crossesResident(own, own, peer, residentRadius(member.kind)))) {
          target.set(own.x - cx, target.y, own.y - cz);
          yaw = own.yaw;
        }
      } else if (bodySpot) {
        target.set(bodySpot.x - cx, 0, bodySpot.y - cz);
        yaw = Math.atan2(robotBody.x - bodySpot.x, robotBody.y - bodySpot.y);
      } else if (furniture) {
        const dx = space.x + (space.width * furniture.x) / 100 - cx - target.x;
        const dz = space.y + (space.height * furniture.y) / 100 - cz - target.z;
        yaw = !sleeping && Math.hypot(dx, dz) > 0.01 ? Math.atan2(dx, dz) : furnitureYaw;
      }
      // A work spot holds the piece as a fixed anchor does.
      const held = work ?? stationAnchor;
      // Lying down without a bed or a sofa, the body must not reach through a wall.
      if (sleeping && !held && !bodySpot && !PET_KINDS.has(member.kind)) {
        const at = { x: target.x + cx, y: target.z + cz };
        const body = footprint("lie", at.x, at.y, yaw);
        if (!insideWalls(space, body) || overlaps(body, floorPeers())) {
          spot = floorSpot(world, space, {
            shape: "lie", kind: member.kind, preferred: at, lamp: room.lamp,
            from: oldPosition?.roomId === space.id && !oldPosition.furnitureId ? oldPosition : null,
            keep: existing?.floorSpot?.shape === "lie" ? existing.floorSpot : null,
            yaws: () => [yaw, yaw + Math.PI / 2, yaw - Math.PI / 2, yaw + Math.PI],
            peers: destinations(this, pending, change.id), bodies: floorPeers(),
          });
          if (spot) spot = { ...spot, shape: "lie" };
        }
      }
      if (spot) target.set(spot.x - cx, 0, spot.y - cz);
      if (spot && (resting !== "bask" || member.sun_spot)) yaw = spot.yaw;
      let goal = { x: target.x + cx, y: target.z + cz, roomId: goalSpace.id };
      const radius = residentRadius(member.kind);
      let start = this.spacesById.has(oldPosition?.roomId) ? oldPosition : null;
      const wantedFurniture = held ? furniture.id : undefined;
      // A move on or off a seat that is under way.
      const moving = existing ? seatState(existing) : previousResidents.get(change.id)?.seat;
      // The body as it was: the model in place, or the one kept while the house was drawn again.
      const was = existing ?? previousResidents.get(change.id)?.rest;
      // Copied now: what follows may hand the same model on and change it.
      const shifts = existing ? shiftsOf(existing) : previousResidents.get(change.id)?.shifts;
      // On the way up to a piece, or off one, the feet are still on the free floor beside it.
      if (start?.furnitureId && was?.walk && !was.seatMove && (was.walk.finish?.mount || was.walk.off)) {
        start = { ...start, furnitureId: undefined };
      }
      // Sitting down, one is as good as there.
      const settling = was?.arrivalPose?.at ?? null;
      // Up on a step and wanted elsewhere: get down first, and walk on from the floor beside it.
      let foot = was?.stepDown?.to ?? null;
      const stays = work?.lift && start && Math.hypot((settling ?? start).x - goal.x, (settling ?? start).y - goal.y) < 0.02;
      if (!foot && !stays && was && !was.walk && was.group.userData.rig?.step?.visible && was.group.position.y > 0.05) {
        foot = stepFoot(was, (spot) => residentRoute(world, null,
          { x: spot.x + cx, y: spot.z + cz, roomId: was.currentRoomId }, { radius, lamp: room.lamp }));
      }
      if (foot && start) start = { ...start, x: foot.x + cx, y: foot.z + cz };
      const here = settling ?? start;
      const atSamePose = wantedFurniture && start?.furnitureId === wantedFurniture && !was?.walk
        // Kneeling on the bench, one lies down or sits up again right there.
        && (Math.hypot(here.x - goal.x, here.y - goal.y) < 0.02 || (furniture.kind === "pyeongsang" && (sleeping || was?.sleeping))
          // The hammock has carried whoever sleeps on in it a little to the side.
          || (furniture.kind === HAMMOCK && sleeping && was?.sleeping));
      // A booth's doorway is measured in the scaled and rotated model's coordinates.
      const boothFront = (group) => {
        const front = group?.userData.showerApproach;
        if (!front) return undefined;
        const point = new THREE.Vector3(front.x, 0, front.z).multiply(group.scale).applyEuler(group.rotation).add(group.position);
        point.add(new THREE.Vector3(0, 0, 0.34).applyEuler(group.rotation));
        return { x: point.x + cx, y: point.z + cz };
      };
      const enteringBooth = wantedFurniture && ["shower_booth", "toilet"].includes(furniture.kind);
      const approach = enteringBooth ? boothFront(model)
        : wantedFurniture && (furniture.kind === "computer" || TABLES.has(furniture.kind))
          ? { x: goal.x - Math.sin(yaw) * 0.4, y: goal.y - Math.cos(yaw) * 0.4 }
          // Up to the front of a seat, not over its back.
          : wantedFurniture && sitting && OPEN_SEATS.has(furniture.kind)
            ? { x: goal.x + Math.sin(yaw) * 0.75, y: goal.y + Math.cos(yaw) * 0.75 } : undefined;
      // Leave on the same side as the chair or computer stool.
      const startKind = (world.furniture ?? []).find((item) => item.id === start?.furnitureId)?.kind;
      const leavingBooth = ["shower_booth", "toilet"].includes(startKind);
      const leaving = TABLES.has(startKind) && was ? was.finalRotation : startKind === "computer"
        ? Math.PI - (world.rotations?.[start.furnitureId] ?? 0) * Math.PI / 180 : null;
      const rising = was?.sitting && !was.walk && OPEN_SEATS.has(startKind) ? was.finalRotation : null;
      const departure = rising !== null ? { x: start.x + Math.sin(rising) * 0.75, y: start.y + Math.cos(rising) * 0.75 } : leavingBooth ? boothFront(this.furnitureGroups?.get(start.furnitureId)?.group) : leaving === null ? undefined
        : { x: start.x - Math.sin(leaving) * 0.4, y: start.y - Math.cos(leaving) * 0.4 };
      const claims = destinations(this, pending, change.id, wantedFurniture);
      // A newly occupied fixed seat can displace a floor target even when
      // the other resident's server plan did not change.
      const displaced = held ? claims.filter(peer => !peer.fixed && crossesResident(goal, goal, peer, radius)) : [];
      // Nor does someone standing close by keep a sunbather off the place the server holds.
      const reserved = claims.filter(peer => !displaced.includes(peer) && !(member.sun_spot && crossesResident(goal, goal, peer, radius)));
      // The pot being looked at is not in one's way while walking up to it.
      const lookedAt = bodySpot && furniture?.kind === "plant" ? furniture.id : undefined;
      const routeOptions = { radius, goalFurnitureId: wantedFurniture ?? lookedAt, approach, strictApproach: Boolean(enteringBooth), lamp: room.lamp };
      const pastRobot = awayFromRobot && bodySpot ? [{ x: robotBody.x, y: robotBody.y, radius: ROBOT_RADIUS }] : null;
      // Another step or seat of the piece one is at already: straight there, not out and back in.
      const near = start ? Math.hypot(start.x - goal.x, start.y - goal.y) : Infinity;
      const sameTrip = existing?.walk && onLastLeg(existing.walk) && Math.hypot(existing.walk.goal.x - goal.x, existing.walk.goal.y - goal.y) < 0.02;
      // Two cushions that face each other have the table between them.
      const acrossTable = furniture && !hasOpenSides(furniture.kind) && sitting && was?.sitting && Math.cos(yaw - was.finalRotation) < -0.5;
      const straight = wantedFurniture && start?.furnitureId === wantedFurniture && !enteringBooth
        && (sameTrip || near < (TABLES.has(furniture.kind) || acrossTable ? 0.35 : 0.7));
      // Off a seat or a bed, and onto one: over an open side, from and to the floor beside it (MOT-09).
      const free = (spot) => {
        const end = residentRoute(world, null, spot, { radius, lamp: room.lamp })?.at(-1);
        return Boolean(end) && Math.hypot(end.x - spot.x, end.y - spot.y) < 1e-6;
      };
      const backOn = moving && moving.move.furnitureId === wantedFurniture
        && Math.hypot(moving.move.seat.x - goal.x, moving.move.seat.y - goal.y) < 0.02;
      const gait = () => {
        const sits = !PET_KINDS.has(member.kind);
        const hip = sits ? built.group.userData.rig?.legs?.[0] : null;
        return { sits, drop: hip ? heightIn(hip, built.group) * built.baseScale : 0,
          hop: member.kind === "mori" ? 0.07 : sits ? 0.03 : 0.08 };
      };
      // Pets jump on the way they are heading, and so does Mori or the robot about to lie down.
      const headsIn = PET_KINDS.has(member.kind) || (sleeping && !docked && ["mori", "robot"].includes(member.kind));
      // To the other chair of the same table one gets off and walks round.
      const leaves = (id) => id !== wantedFurniture || (hasOwnChairs(furniture?.kind) && !atSamePose && !backOn);
      let offs = [];
      if (moving && !backOn && leaves(moving.move.furnitureId) && start) {
        // Carry on from where the body is, also back the way it came.
        offs = [{ move: moving.move, t: moving.t }];
      } else if (!moving && was && !was.walk && was.surface > 0.02 && start?.furnitureId
          && leaves(start.furnitureId)) {
        const item = (world.furniture ?? []).find((entry) => entry.id === start.furnitureId);
        const itemSpace = item && this.spacesById.get(item.room_id);
        if (itemSpace && hasOpenSides(item.kind)) {
          const body = was.group;
          offs = seatExits(world, itemSpace, item, start, radius, goal).filter((exit) => free(exit.floor)).map((exit) => {
            const move = seatMove(item.id, exit, start, { surface: was.surface, ...gait() });
            move.rest = { y: body.position.y, yaw: body.rotation.y, tilt: body.rotation.x };
            move.facing = body.rotation.y;
            return { move, t: 0 };
          });
        }
      }
      const climbs = wantedFurniture && !atSamePose && !backOn && start && leaves(start.furnitureId)
        && target.y > 0.02 && hasOpenSides(furniture.kind);
      // The walk over the floor to a side of the new piece that is open and can be reached.
      let onto = null;
      const walkOnto = (from) => {
        if (!climbs) return null;
        // Someone else is on that very chair.
        if (hasOwnChairs(furniture.kind) && reserved.some((peer) => crossesResident(goal, goal, peer, radius))) return null;
        for (const exit of seatExits(world, space, furniture, goal, radius, from)) {
          if (!free(exit.floor)) continue;
          const path = residentRoute(world, from, exit.floor, { radius, lamp: room.lamp, reserved });
          const end = path?.at(-1);
          if (!end || Math.hypot(end.x - exit.floor.x, end.y - exit.floor.y) > 1e-6) continue;
          onto = exit;
          return path;
        }
        return null;
      };
      let off = null, offRoute = null;
      for (const candidate of offs) {
        const from = { ...candidate.move.floor };
        offRoute = walkOnto(from) ?? residentRoute(world, from, goal, { ...routeOptions, reserved });
        if (!offRoute) continue;
        off = candidate;
        start = from;
        break;
      }
      let route = atSamePose || backOn ? [goal]
        : off ? offRoute
        : walkOnto(start) ?? (straight ? [{ x: start.x, y: start.y, roomId: start.roomId }]
        // A pet keeping away goes round the robot, not over it, when it can.
        : (pastRobot && residentRoute(world, start, goal, { ...routeOptions, reserved, blockers: pastRobot }))
        ?? residentRoute(world, start, goal, { ...routeOptions, reserved, departure, strictDeparture: leavingBooth })
          // The preferred side is only a preference: a pocket there must not strand the resident.
          ?? ((approach || departure) && !enteringBooth && !leavingBooth ? residentRoute(world, start, goal, { radius, goalFurnitureId: wantedFurniture, lamp: room.lamp, reserved }) : null));
      if (!route && start) {
        // Nothing leads there on foot (furniture in front of the door, a spot that got boxed in).
        // Stand at the destination, as a reload would, rather than act in the wrong room.
        // A destination that is itself taken or closed off still fails here.
        route = residentRoute(world, null, goal, { ...routeOptions, reserved });
        if (route) start = null;
      }
      if (route) {
        for (const { id } of displaced) {
          pending.add(id);
          changes.push({ id, kind: "move" });
        }
      }
      let furnitureId = wantedFurniture;
      let seated = sitting;
      let steps = route;
      if (!route) {
        // The spot itself is taken or closed off. Waiting is fine in the planned room, but
        // someone still elsewhere goes there and stands on the nearest free floor.
        const elsewhere = Boolean(existing) && (existing.walk?.goal.roomId ?? existing.currentRoomId) !== goalSpace.id;
        if (built !== existing) this._disposeResident(built);
        // A blocked dispenser still allows a sip on free floor. A blocked bathroom
        // needs a visible waiting pose, without opening the fixture or running water.
        const floorAction = filling || member.activity === "toilet";
        const inside = existing?.privacyHeld || (existing?.furnitureId && !existing.walk && (
          (existing.activity === "shower" && existing.showerStep === "shower") ||
          (existing.activity === "toilet" && ["use", "flush"].includes(existing.toiletStep))
        ));
        if (existing && !elsewhere && (inside || (!floorAction && !existing.petStep && !existing.careStep && !existing.sharedStep && !existing.householdStep && !existing.mealKind && !existing.filling))) {
          if (inside) {
            existing.privacyHeld = true;
            existing.showerStep = null;
            existing.toiletStep = null;
          }
          next.set(change.id, this.residentVisuals.get(change.id) ?? {});
          continue;
        }
        next.delete(change.id);
        // The failed anchor did not displace any of its neighbours.
        const floor = { radius, lamp: room.lamp, reserved: claims };
        const away = Boolean(start) && start.roomId !== goalSpace.id;
        steps = away ? residentRoute(world, start, goal, floor) : null;
        const fallback = steps ?? residentRoute(world, null, away ? goal : start ?? goal, floor);
        if (!fallback) {
          if (existing) {
            this._disposeResident(existing);
            this.residentGroups.delete(change.id);
          }
          continue;
        }
        next.set(change.id, {});
        goal = fallback.at(-1);
        target.y = 0;
        furnitureId = undefined;
        seated = false;
        built = this._buildCharacterGroup(member.kind, member.color, goal.x - cx, goal.y - cz, false, false, false, this.residentRoot, residentOutfit(member));
        spot = null;
      } else if (!held) {
        goal = route.at(-1);
        if (robotBody) yaw = Math.atan2(robotBody.x - goal.x, robotBody.y - goal.y);
        else if (spot && resting === "sit") yaw = spot.yaw;
        else if (furniture && !sleeping) {
          yaw = Math.atan2(space.x + space.width * furniture.x / 100 - goal.x,
            space.y + space.height * furniture.y / 100 - goal.y);
        }
        const opening = member.opening_id && world.openings?.find((item) => item.id === member.opening_id && item.room_id === space.id);
        const prop = member.event_id && room.events?.active?.find((event) => event.id === member.event_id && ["parcel", "paper", "ball"].includes(event.kind));
        if (member.stray_at) {
          yaw = Math.atan2(space.x + space.width * member.stray_at[0] / 100 - goal.x,
            space.y + space.height * member.stray_at[1] / 100 - goal.y);
        } else if (prop) {
          yaw = Math.atan2(space.x + prop.offset[0] - goal.x, space.y + prop.offset[1] - goal.y);
        } else if (opening) {
          const cell = wallCellOf(space, opening.side, opening.offset);
          const horizontal = cell.axis === "horizontal";
          const windowX = horizontal ? cell.along + 0.5 : cell.fixed;
          const windowY = horizontal ? cell.fixed : cell.along + 0.5;
          yaw = Math.atan2(windowX - goal.x, windowY - goal.y);
        } else if (member.activity === "welcome_home" || member.activity === "pet_welcome") {
          const distance = d => Math.hypot(d.x - goal.x, d.y - goal.y);
          const door = world.doors?.filter(d => d.rooms.includes(space.id)).sort((a, b) => distance(a) - distance(b))[0];
          if (door) yaw = Math.atan2(door.x - goal.x, door.y - goal.y);
        }
      }
      // Cleaning on the spot, one turns to where the head has floor in front of it (MOT-13).
      const tool = cleaningTool(space.kind);
      const sweeping = member.activity === "sweep" || (held && member.household_step === "clean_floor");
      let reach = Infinity;
      if (sweeping && route && !seated) {
        const facing = sweepFacing(world, space, goal, yaw, tool, room.lamp);
        yaw = facing.yaw;
        reach = facing.clear;
      }
      const finish = route && wantedFurniture ? { furnitureId: wantedFurniture, raised: seated || sleeping || target.y > 0.05 } : null;
      // Climbing on, the walk ends on the floor beside the piece and the rest is the climb.
      if (!route) onto = off = null;
      if (finish && start && !atSamePose && !backOn && !onto) steps = finishRoute(world, steps, goal, finish);
      const walks = Boolean(start && steps && !atSamePose && !backOn && (off || onto || finish || steps.length > 1 || Math.hypot(steps[0].x - start.x, steps[0].y - start.y) > 0.02));
      // With no piece to face, one stays turned the way one came (CHOICE-05), unless that is a wall.
      if (idle && !resting && !furniture && !sleeping) {
        const last = walks ? steps.at(-2) ?? start : null;
        const came = last ? Math.atan2(goal.x - last.x, goal.y - last.y) : (existing ? existing.finalRotation : previousResidents.get(change.id)?.yaw) ?? yaw;
        if (insideWalls(goalSpace, [{ x: goal.x + Math.sin(came) * 0.4, y: goal.y + Math.cos(came) * 0.4, radius: 0.13 }])) yaw = came;
      }
      // Approach the other player through the normal arrival turn, without snapping each frame.
      const opponent = member.in_yard && members.get(member.yard_peer_id);
      const monitor = member.game_screen && this.furnitureGroups.get(member.game_screen)?.group;
      if (monitor) {
        yaw = Math.atan2(monitor.position.x + cx - goal.x, monitor.position.z + cz - goal.y);
      } else if (opponent?.yard_peer_id === member.id) {
        yaw = Math.atan2((opponent.x - member.x) * space.width, (opponent.y - member.y) * space.height);
      } else if (member.yard_step === "rain_walk") {
        const last = walks ? steps.at(-2) ?? start : null;
        yaw = last ? Math.atan2(goal.x - last.x, goal.y - last.y)
          : existing?.finalRotation ?? previousResidents.get(change.id)?.yaw ?? yaw;
      }
      // No way there on foot: the old body shrinks away while a new one grows at the destination.
      const appears = Boolean(was) && !walks && !atSamePose && !backOn && Math.hypot(oldPosition.x - goal.x, oldPosition.y - goal.y) > 0.3;
      if (appears && built === existing) {
        built = this._buildCharacterGroup(member.kind, member.color, goal.x - cx, goal.y - cz, sitting, sleeping && !docked, member.activity === "read", this.residentRoot, residentOutfit(member), floorSit);
        if (docked) built.sleeping = true;
      }
      const toiletUsed = toiletVisible && member.activity === "toilet" && member.toilet_step === "flush"
        && Boolean(existing?.toiletUsed || (existing?.activity === "toilet" && existing.toiletStep === "use" && !existing.walk && existing.furnitureId));
      const toiletFlushed = toiletVisible && member.activity === "toilet" && member.toilet_step === "hands" && Boolean(existing?.toiletFlushed);
      const down = foot && was && !appears && start ? was.stepDown ?? detachStep(was, this.residentRoot, foot) : null;
      if (down) was.stepDown = null;
      if (existing && built !== existing) {
        if (appears) {
          const oldRig = existing.group.userData.rig;
          if (oldRig?.plush) {
            oldRig.plush.visible = false;
            oldRig.plushHome = null;
          }
          (this.fadingResidents ??= []).push({ info: existing, elapsed: 0 });
        } else this._disposeResident(existing);
      }
      const validLeisure = Boolean(held && furnitureId);
      // A curtain is drawn standing at its window, with no piece of furniture to hold.
      const atWindow = Boolean(route && member.opening_id) && ["open_shade", "close_shade"].includes(member.household_step);
      const householdStep = validLeisure || atWindow ? member.household_step : null;
      const exerciseStep = validLeisure ? member.exercise_step : null;
      const browsing = browsingAs(member, member.furniture_kind === "kitchen_counter" || route ? member.furniture_kind : null);
      const choreMember = householdStep && householdStep !== "music"
        ? { ...member, activity: ["take_tool", "clean_floor", "return_tool"].includes(householdStep)
          ? "sweep" : `household_${householdStep}` } : browsing ? { ...member, activity: browsing, browse: true } : member;
      if (member.activity === "create" && validLeisure) {
        equipArtist(built.group.userData.rig, member.project?.goal, member.kind === "mori");
      }
      if (member.music && member.kind === "mori" && validLeisure) equipPlayer(built.group.userData.rig);
      const sharedStep = validLeisure ? member.shared_step : null;
      const sharedPose = sharedStep && !["meal", "tea"].includes(sharedStep) ? `shared_${sharedStep}` : null;
      const validMeal = member.meal_kind && (validLeisure || (route && !member.furniture_id && member.activity === "snack"));
      built.mealKind = validMeal ? member.meal_kind : null;
      built.filling = filling && validLeisure;
      // The tool follows the room. It is only ever changed between two places, never mid-stroke.
      const carriedOver = built.group.userData.rig;
      if (carriedOver?.prop?.userData.tool && carriedOver.prop.userData.tool !== tool) {
        carriedOver.prop.removeFromParent();
        disposeObjectTree(carriedOver.prop, this.sharedMaterials, this.sharedGeometries);
        carriedOver.prop = null;
      }
      if (carriedOver) carriedOver.sweepReach = reach / built.baseScale;
      if (member.in_yard && member.activity === "play" && !carriedOver?.yardStep) equipYardWeather(built.group, member.yard_step);
      if ((!member.shared_step || sharedStep) && (!member.meal_kind || validMeal)) {
        addChoreProp(built.group, sharedPose ? { ...member, activity: sharedPose } : { ...choreMember, tool }, this, validLeisure);
      }
      resumeMeal(built.group.userData.rig, meal);
      // Wiping off the sweat on the mat.
      if (exerciseStep === "rest") addChoreProp(built.group, { ...member, activity: "exercise_rest" }, this);
      if (exerciseStep === "lift") equipWeights(built.group.userData.rig);
      addGloves(built.group.userData.rig, sharedPose);
      if (seated && (dozing || member.coping?.kind === "blanket")) addBlanket(built.group);
      const rig = built.group.userData.rig;
      if (member.activity === "cold_rest") addBreath(rig);
      // What a pet does with its supplies has poses of its own (companion-motion.js).
      const careStep = validLeisure && rig?.petPose ? member.pet_care_step ?? null : null;
      const petCare = careStep ?? (validLeisure && rig?.petPose && ["pet_brush", "leash_stand"].includes(furniture.kind) ? member.pet_step : null);
      // A hungry pet with no bowl to go to eats from a little dish on the floor (MOT-11).
      const petMeal = rig?.pet && ["snack", "cook"].includes(member.activity);
      if (petMeal) addPetDish(rig);
      if (petMeal || petCare || ["eat_bowl", "hot_rest", "tired_rest"].includes(member.activity)) addTongue(rig);
      if (member.activity === "tired_rest") addYawn(rig);
      if (rig?.spine) {
        rig.seat = seated && validLeisure ? furniture.kind : null;
        if (member.activity === "tv" && !rig.remote) {
          const remote = rig.remote = new THREE.Group();
          this._addRoundedBox(remote, 0.034, 0.021, 0.098, 0, 0.012, 0.018, this._stdMat("#243446"), 0.006);
          this._addBox(remote, 0.013, 0.004, 0.012, 0, 0.023, 0.05, this._stdMat("#ff7755"));
          this._addBox(remote, 0.022, 0.004, 0.017, 0, 0.023, 0.024, this._stdMat("#b7cedc"));
          rig.hands[1].add(remote);
        }
        if (built.sleeping && validLeisure && ["bed", "sofa"].includes(furniture.kind) && !rig.quilt) {
          rig.quilt = buildQuilt(this, built);
          built.group.add(rig.quilt);
        }
      }
      if (member.kind === "mori" && built.sleeping && validLeisure && ["bed", "sofa"].includes(furniture?.kind)) {
        const rig = built.group.userData.rig;
        if (!rig.quilt) {
          rig.quilt = buildQuilt(this, built, MORI_QUILT);
          built.group.add(rig.quilt);
        }
      }
      // Reuse a short collision-checked path for repeated cleaning passes.
      // Constrain it to this room even if a shortcut through a door exists.
      built.cleaning = null;
      if ((member.activity === "sweep" || householdStep === "clean_floor") && route) {
        const local = { ...world, spaces: [space], doors: [] };
        const far = {
          x: space.x + space.width * (member.x < 50 ? 0.77 : 0.23),
          y: space.y + space.height * (member.y < 50 ? 0.72 : 0.28),
          roomId: space.id,
        };
        for (const end of [far, { ...far, x: goal.x }, { ...far, y: goal.y }]) {
          const path = residentRoute(local, goal, end, { radius, lamp: room.lamp, reserved });
          if (path?.length > 1) {
            built.cleaning = { path, delay: 3 };
            break;
          }
        }
      }
      const leisureActivity = householdStep ? `household_${householdStep}` : exerciseStep ? `exercise_${exerciseStep}` : null;
      built.seatIndex = member.seat_index;
      if (built.group.userData.rig?.prop?.userData.meal) {
        built.group.userData.rig.mealSeat = seated && validLeisure ? member.seat_index : null;
      }
      built.sharedStep = sharedStep;
      built.dolPick = sharedStep ? member.dol_pick ?? null : null;
      built.present = sharedStep ? member.present ?? null : null;
      built.recall = sharedStep ? member.memory_recall ?? null : null;
      built.gameScreen = sharedStep ? member.tv_id : null;
      const waiting = member.activity === "toilet" && !validLeisure;
      // A palm on the boards is for one who sits there; with no room to sit one just stands.
      const standing = member.activity === "warm_floor" && !(floorSit && route) && !PET_KINDS.has(member.kind);
      built.activity = sharedPose ?? leisureActivity ?? (petCare ? `pet_care_${petCare}` : null) ?? (waiting ? "toilet_wait" : standing ? "rest" : browsing ?? idlePose(idle, member.kind, floorSit && Boolean(route)) ?? member.activity);
      built.yardPeer = member.in_yard ? member.yard_peer_id ?? null : null;
      built.privacyHeld = false;
      built.computerMode = member.activity === "computer" ? member.computer_mode ?? "type" : null;
      if (built.computerMode && was?.computerMode === built.computerMode && was.furnitureId === furnitureId) {
        built.group.userData.rig.computerAt = was.group.userData.rig.computerAt;
      }
      built.coffeeStage = member.activity === "coffee" ? member.coffee_stage ?? "sip" : null;
      built.mirrorStep = member.activity === "mirror" ? member.mirror_step ?? "brush" : null;
      built.toiletStep = validLeisure && member.activity === "toilet" ? member.toilet_step : null;
      built.toiletUsed = toiletUsed;
      built.toiletFlushed = toiletFlushed;
      built.showerStep = member.activity === "shower" ? member.shower_step : null;
      built.washStep = validLeisure && member.activity === "toilet" && member.toilet_step === "hands" ? "hands" : member.activity === "wash" ? member.wash_step ?? "hands" : null;
      const bedStep = onPetBed ? member.pet_bed_step ?? null : idle === "stretch" && PET_KINDS.has(member.kind) ? "stretch" : null;
      if (bedStep !== "circle" || was?.petBedStep !== "circle") built.bedCircleTime = 0;
      else if (built !== was) built.bedCircleTime = was.bedCircleTime;
      built.petBedStep = bedStep;
      built.idlePhase = residentPhase(member.id);
      built.vacuumPet = !PET_KINDS.has(member.kind) || !route ? null
        : besideRobot && member.activity === "chase_vacuum" ? "chase" : awayFromRobot ? "flee" : null;
      built.vacuumRoomId = space.id;
      built.vacuumCheckAt = 0;
      built.vacuumAt = null;
      built.personality = member.personality ?? "";
      built.residentKind = member.kind;
      built.needs = member.needs;
      built.comfort = member.comfort;
      built.coping = member.coping;
      built.catTreeStep = onCatTree ? (member.cat_prop_step ?? member.cat_tree_step)
        : idle === "look_around" && PET_KINDS.has(member.kind) ? "perch" : null;
      built.petStep = validLeisure ? member.pet_step : null;
      built.careStep = careStep;
      built.petPartner = member.pet_partner_id;
      built.ballStep = onBall ? member.ball_step : null;
      built.ballId = onBall ? furniture.id : null;
      // The floor ahead of a dog that runs after the ball, up to the last clear step.
      built.chaseRoom = 0;
      if (built.ballStep === "chase" && route) {
        const radius = residentRadius(member.kind);
        for (let run = 0.05; run <= CHASE_REACH + 1e-6; run += 0.05) {
          const at = { x: goal.x + Math.sin(yaw) * run, y: goal.y + Math.cos(yaw) * run, roomId: goalSpace.id };
          const end = insideWalls(goalSpace, footprint("lie", at.x, at.y, yaw))
            && residentRoute(world, null, at, { radius, goalFurnitureId: furniture.id, lamp: room.lamp })?.at(-1);
          if (!end || Math.hypot(end.x - at.x, end.y - at.y) > 1e-6) break;
          built.chaseRoom = run;
        }
      }
      built.exerciseId = exerciseStep === "lift" ? furniture.id : null;
      built.householdId = householdStep ? furniture?.id ?? null : null;
      built.householdStep = householdStep;
      built.householdSource = householdStep ? member.household_source_id ?? null : null;
      built.reaction = member.player?.reaction ?? null;
      // A plant or a washer has no seat, but the hands still work at it. A washer that follows a
      // real machine keeps its door shut.
      built.nearbyId = !held && furniture && ((member.activity === "vacuum" && furniture.kind === "robot_vacuum") || (["water_plant", "check_soil", "plant_cheer"].includes(member.activity) && furniture.kind === "plant") ||
        (member.activity === "watch_machine" && ["washer", "dryer", "dishwasher"].includes(furniture.kind)) ||
        (member.activity === "laundry" && furniture.kind === "washer" && !world.bindings?.[`furniture:${furniture.id}`])) ? furniture.id : null;
      built.sitting = seated;
      built.floorSit = floorSit && Boolean(route);
      built.floorSpot = spot;
      // What a body settled on the floor covers, for the next one looking for a place.
      const lies = built.sleeping && !held && !PET_KINDS.has(member.kind);
      built.floorBody = spot ? footprint(spot.shape, spot.x, spot.y, spot.yaw)
        : lies && route ? footprint("lie", goal.x, goal.y, yaw) : null;
      built.reclined = seated && furniture?.kind === "armchair";
      built.furnitureId = furnitureId;
      resumeChore(built, chore);
      setStep(built.group.userData.rig, work && route ? work.lift : 0, work?.turn);
      built.workTurn = work && route ? { id: furniture.id, turn: work.turn } : null;
      const poseOffset = built.sleeping && target.y > 0 && built.sleepBaseY != null
        ? built.sleepBaseY
        : (built.poseBaseY ?? built.baseY);
      built.baseY = target.y + poseOffset + (built.group.userData.rig?.lift ?? 0);
      // A changed pose can rebuild the model mid-stride. Always validate the
      // new route, but keep the gait and forward speed for the same destination.
      const previousWalk = was?.walk;
      built.routeOptions = routeOptions;
      built.surface = route && wantedFurniture && stationAnchor && !work ? target.y : null;
      let climb = null;
      if (walks && onto) {
        const { sits, drop, hop } = gait();
        // Head first one hops up on one's feet.
        climb = seatMove(furniture.id, onto, goal, { surface: target.y, hop, sits: sits && !headsIn, drop: headsIn ? 0 : drop });
        climb.headFirst = headsIn;
      }
      built.walk = walks ? { points: steps, index: 0, goal, finish: climb ? { mount: climb } : finish,
        leaving: off ? off.move.furnitureId : start.furnitureId, off: Boolean(off), departure: off ? undefined : departure, oneDoor: leavingBooth } : null;
      built.seatMove = built.walk && off ? { move: off.move, t: off.t } : null;
      built.seatPose = null;
      built.stepDown = down;
      // Getting down is the first part of a walk, even one that goes nowhere else.
      if (down && !built.walk) built.walk = { points: [goal], index: 0, goal };
      if (built.walk && previousWalk && !previousWalk.cleaning) {
        built.gaitPhase = was.gaitPhase;
        if (previousWalk.goal.roomId === goal.roomId &&
            Math.hypot(previousWalk.goal.x - goal.x, previousWalk.goal.y - goal.y) < 0.02) {
          built.walk.speed = previousWalk.speed;
          // Re-planning the same trip does not restart the wait behind someone.
          built.walk.blocked = previousWalk.blocked;
          built.walk.passing = previousWalk.passing;
        }
      }
      const turning = atSamePose && settling && existing.arrivalTurning;
      built.arrivalTurning = Boolean(turning);
      built.arrivalPose = atSamePose && settling ? existing.arrivalPose : null;
      // Wanted back on the seat half way off it, or a model rebuilt half way on.
      if (backOn) {
        moving.move.forward = headsIn;
        built.arrivalPose = { at: goal, mount: { move: moving.move, t: moving.t } };
      }
      built.appearing = appears ? 0 : existing?.appearing ?? null;
      const initial = built.walk || (built.arrivalPose && start) ? start : goal;
      built.currentRoomId = initial.roomId;
      // Off a seat, a bed or a platform the body comes down on the first steps.
      const body = was?.group;
      if (was?.lying) {
        body.rotation.set(was.lying.tilt, was.lying.yaw, 0, "YXZ");
        was.lying = null;
      }
      built.departPose = !down && !off && !backOn && built.walk && body && (Math.abs(body.position.y - 0.02) > 0.06 || Math.abs(body.rotation.x) > 0.01)
        ? { elapsed: 0, y: body.position.y, tilt: body.rotation.x } : null;
      // The builders of a snowman kneel on the ground: how low, while they get down and while they get up.
      built.kneelY = sitting && furniture?.kind === SNOWMAN ? built.baseY : built.departPose ? was?.kneelY ?? null : null;
      built.group.position.set(initial.x - cx, built.departPose || (built.arrivalPose && body) ? body.position.y : built.walk ? 0.02 : built.baseY, initial.y - cz);
      if (down) built.group.position.copy(body.position);
      if (!appears) keepShift(built, shifts, initial, goal, Boolean(down), this.worldOrigin);
      built.danceOrigin = null;
      built.finalRotation = yaw;
      const resume = () => {
        const state = built.seatMove ?? built.arrivalPose.mount;
        const rest = built.seatMove ? state.move.rest : { y: built.baseY, yaw, tilt: built.sleepTilt };
        placeOnMove(built, state.move, state.t, rest, this.worldOrigin, !built.seatMove);
      };
      const angle = model?.userData.viewYaw;
      const working = route && angle && !seated && !work && !blocked && (
        (furniture.kind === "coffee_machine" && built.coffeeStage === "brew") ||
        (furniture.kind === "washbasin" && built.washStep) ||
        (furniture.kind === "fridge" && built.activity === "peek_fridge" && !stationAnchor) ||
        (furniture.kind === "drying_rack" && householdStep) ||
        built.activity === "cook" || built.activity === "wash_dishes"
      );
      const previousWork = existing?.workingPose;
      built.workingPose = working ? { id: furniture.id, yaw, angle,
        turn: !built.walk && previousWork?.id === furniture.id ? previousWork.turn : null } : null;
      if (built.group.userData.rig) built.group.userData.rig.workTurn = 0;
      if (!built.walk) faceWork(built, this);
      if (!built.seatMove && !built.arrivalPose?.mount) built.group.rotation.set(built.departPose || built.arrivalPose ? body.rotation.x : built.walk ? 0 : built.sleepTilt, (built.walk || turning) && was ? was.group.rotation.y : built.finalRotation, 0, "YXZ");
      if (built.playShift) built.group.rotation.y += built.playShift.yaw;
      built.group.scale.setScalar(built.baseScale);
      if (built.seatMove || built.arrivalPose?.mount) resume();
      const posed = { walk: built.walk, sitting: seated, sleeping: built.sleeping, ...built.seatPose };
      applyCharacterMotion(built.group.userData.rig, { walking: Boolean(posed.walk), sitting: posed.sitting, sleeping: posed.sleeping, activity: built.activity, computerMode: built.computerMode, coffeeStage: built.coffeeStage, filling: built.filling, mirrorStep: built.mirrorStep, washStep: built.washStep, petBedStep: built.petBedStep, catTreeStep: built.catTreeStep, ballStep: built.ballStep, reclined: built.reclined, motion: false, furniture: built.walk ? null : this._reachFurniture?.(built) ?? null });
      // A quiet wake-up has no server step. Only stretch when the next pose leaves both hands free.
      if (rig?.spine && was?.sleeping && !was.walk && !built.walk && !built.sleeping && built.activity === "rest" && !rig.prop) {
        rig.waking = true;
      }
      if (was && built !== was) {
        carryPoseBlend(was.group.userData.rig, built.group.userData.rig);
        carryFeet(was.group.userData.rig, built.group.userData.rig);
      }
      this._tagPick(built.group, { type: "resident", id: member.id, roomId: built.currentRoomId });
      this.residentGroups.set(member.id, built);
    }
    // A ball in a mouth or a hand goes there (or back home) as soon as the step changes.
    updateBallEffects(this, 0, false);
    updateLeisureEffects(this, 0, false);
    // A monitor shows what its user does; a free one is dark.
    const screens = new Map();
    for (const member of atHome) {
      if (member.activity === "computer" && member.furniture_id) screens.set(member.furniture_id, member.computer_mode ?? "type");
    }
    for (const [id, info] of this.furnitureGroups ?? []) info.group.userData.setScreenMode?.(screens.get(id) ?? null);
    // A machine brews (cup under it, steam) only while someone makes coffee at it.
    const brewing = new Set();
    for (const member of atHome) {
      if (member.activity === "coffee" && member.coffee_stage === "brew" && member.furniture_id) brewing.add(member.furniture_id);
    }
    for (const [id, info] of this.furnitureGroups ?? []) info.group.userData.setBrewing?.(brewing.has(id));
    // A station's light pulses only while a robot is charging at it.
    const charging = new Set();
    for (const member of atHome) {
      if (member.activity === "charge" && member.furniture_id) charging.add(member.furniture_id);
    }
    for (const [id, info] of this.furnitureGroups ?? []) info.group.userData.setCharging?.(charging.has(id));
    this.updateShowerEffects();
    updateGaze();
    this.residentVisuals = next;
    this.pickResidentTargets = this.residentRoot.children.filter((group) => !group.userData.leftBehind && !this.fadingResidents?.some(({ info }) => info.group === group));
    this.renderer.shadowMap.needsUpdate = true;
  }

  _disposeResident(info) {
    dropStep(info);
    this.residentRoot.remove(info.group);
    disposeObjectTree(info.group, this.sharedMaterials, this.sharedGeometries);
    this.animatedTails = this.animatedTails.filter((tail) => tail.owner !== info.group);
  }

  // The last bit of the way, while sitting down. Returns how far it is, 0..1.
  settleResident(info, dt) {
    const { group, arrivalPose: pose } = info;
    const { cx, cz } = this.worldOrigin;
    if (pose.mount) {
      const { mount } = pose;
      mount.t = Math.max(0, mount.t - dt);
      placeOnMove(info, mount.move, mount.t, { y: info.baseY, yaw: info.finalRotation, tilt: info.sleepTilt }, this.worldOrigin, true, dt);
      // Up on it, the pose is its own again.
      if (mount.t <= 0.3) info.seatPose = null;
      // A body sent back half way may still be turning when it arrives.
      if (!mount.t) return facesRest(mount.move, info.finalRotation) ? 1 : 0.99;
      return Math.max(0, 1 - mount.t / mount.move.seconds);
    }
    pose.elapsed += dt;
    const blend = smoothProgress(pose.elapsed, pose.seconds);
    group.position.x = pose.x + (pose.at.x - cx - pose.x) * blend;
    group.position.z = pose.z + (pose.at.y - cz - pose.z) * blend;
    return blend;
  }

  // Someone who could not walk to the new place leaves the old one within a moment.
  updateFadingResidents(dt, animateMotion) {
    if (!this.fadingResidents?.length) return;
    this.fadingResidents = this.fadingResidents.filter((fading) => {
      fading.elapsed += dt;
      const left = animateMotion ? 1 - smoothProgress(fading.elapsed, FADE_SECONDS) : 0;
      if (left > 0) fading.info.group.scale.setScalar(fading.info.baseScale * Math.max(0.02, left));
      else this._disposeResident(fading.info);
      return left > 0;
    });
    this.renderer.shadowMap.needsUpdate = true;
  }

  // Drive privacy and water from the visual arrival, not merely the plan.
  updateShowerEffects() {
    const occupied = new Set(), toiletStates = new Map();
    for (const info of this.residentGroups.values()) {
      const showerInside = info.activity === "shower" && info.showerStep === "shower" && info.furnitureId && !info.walk;
      const toiletInside = info.activity === "toilet" && (info.toiletStep === "use" || (info.toiletStep === "flush" && info.toiletUsed)) && info.furnitureId && !info.walk;
      info.group.visible = !showerInside && !toiletInside && !info.privacyHeld;
      if (showerInside) occupied.add(info.furnitureId);
      if (toiletInside) {
        if (info.toiletStep === "use") info.toiletUsed = true;
        if (info.toiletStep === "flush" && info.toiletUsed) info.toiletFlushed = true;
        toiletStates.set(info.furnitureId, info.toiletStep === "flush" && info.toiletUsed ? "flush" : "use");
      }
    }
    for (const [id, info] of this.furnitureGroups ?? []) {
      info.group.userData.setShowering?.(occupied.has(id));
      info.group.userData.setToiletState?.(toiletStates.get(id) ?? null);
      if (info.group.userData.setRunning) updateTap(this, id, info.group.userData, 0, false);
    }
  }

  // Getting down off a step, a seat or a bed comes before the walk, and is finished also by
  // someone who has been picked. True while it lasts.
  advanceGettingOff(info, dt, animateMotion) {
    const { cx, cz } = this.worldOrigin;
    if (info.stepDown) {
      // Reduced motion may simply switch.
      if (!animateMotion) dropStep(info);
      else if (!stepOff(info, dt)) return true;
    }
    if (info.seatMove) {
      const off = info.seatMove;
      off.t += dt;
      if (animateMotion && off.t < off.move.seconds) {
        placeOnMove(info, off.move, off.t, off.move.rest, this.worldOrigin, false, dt);
        return true;
      }
      if (animateMotion) placeOnMove(info, off.move, off.move.seconds, off.move.rest, this.worldOrigin, false, dt);
      else info.group.position.set(off.move.floor.x - cx, 0.02, off.move.floor.y - cz);
      info.seatMove = info.seatPose = null;
      info.gaitStrength = 0;
    }
    return false;
  }

  advanceResidentWalk(info, dt, animateMotion) {
    const walk = info.walk;
    if (!walk) return false;
    const { cx, cz } = this.worldOrigin;
    if (this.advanceGettingOff(info, dt, animateMotion)) return true;
    // A pet runs after the robot vacuum or away from it.
    const maxSpeed = (walk.cleaning ? 0.33 : info.vacuumPet ? 1.15 : 0.85) * residentPace(info.personality);
    if (!walk.remainingLengths) {
      walk.remainingLengths = new Array(walk.points.length).fill(0);
      for (let i = walk.points.length - 2; i >= 0; i--) {
        const a = walk.points[i], b = walk.points[i + 1];
        walk.remainingLengths[i] = walk.remainingLengths[i + 1] + Math.hypot(b.x - a.x, b.y - a.y);
      }
    }
    const next = walk.points[walk.index];
    const firstDistance = next ? Math.hypot(next.x - cx - info.group.position.x, next.y - cz - info.group.position.z) : 0;
    const distanceLeft = (firstDistance < 1e-6 ? 0 : firstDistance) + (walk.remainingLengths[walk.index] ?? 0);
    const acceleration = 2.5;
    const speed = Math.min(maxSpeed, Math.sqrt(2 * acceleration * distanceLeft), (walk.speed ?? 0) + acceleration * Math.max(0, dt));
    walk.speed = speed;
    info.gaitStrength = animateMotion ? speed / maxSpeed : 0;
    let remaining = animateMotion ? Math.min(distanceLeft, dt * speed) : Infinity;
    const initialRemaining = remaining;
    // Radians per unit travelled. Pets take shorter steps at the same speed.
    const gaitRate = (info.group.userData.rig?.pet ? 11 : 9) / 0.85;
    while (walk.index < walk.points.length) {
      // The last bit onto a step is a step up, not a walk into it.
      if (animateMotion && info.group.userData.rig?.step && walk.index === walk.points.length - 1
          && Math.hypot(walk.goal.x - cx - info.group.position.x, walk.goal.y - cz - info.group.position.z) <= STEP_UP) break;
      if (animateMotion && walk.index === walk.pauseAt) {
        walk.speed = info.gaitStrength = 0;
        if ((walk.pauseSeconds -= dt) > 0) return true;
        walk.pauseAt = null;
      }
      const point = walk.points[walk.index];
      const dx = point.x - cx - info.group.position.x;
      const dz = point.y - cz - info.group.position.z;
      const rawDistance = Math.hypot(dx, dz);
      const distance = rawDistance < 1e-6 ? 0 : rawDistance;
      if (animateMotion && distance > 0 && remaining > 0) {
        const part = Math.min(1, remaining / distance);
        const end = { x: info.group.position.x + cx + dx * part, y: info.group.position.z + cz + dz * part };
        if (yieldToResident(this, info, end, dt)) return true;
      }
      if (distance > 0.001) {
        const targetYaw = Math.atan2(dx, dz);
        if (animateMotion) {
          let diff = ((targetYaw - info.group.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          // No faster than a body turns: a held thing would jump from one side to the other.
          const step = diff * (1 - Math.exp(-10 * dt));
          info.group.rotation.y += Math.max(-WALK_TURN_RATE * dt, Math.min(WALK_TURN_RATE * dt, step));
        } else {
          info.group.rotation.y = targetYaw;
        }
      }
      if (distance > remaining) {
        info.group.position.x += dx * remaining / distance;
        info.group.position.z += dz * remaining / distance;
        info.gaitPhase = (info.gaitPhase ?? 0) + initialRemaining * gaitRate;
        return true;
      }
      info.group.position.x = point.x - cx;
      info.group.position.z = point.y - cz;
      remaining -= distance;
      if (info.currentRoomId !== point.roomId) {
        info.currentRoomId = point.roomId;
        const pick = info.group.userData.pick;
        if (pick) this._tagPick(info.group, { ...pick, roomId: point.roomId });
      }
      walk.index++;
    }
    if (animateMotion && info.furnitureId &&
        yieldToResident(this, info, walk.goal, dt)) return true;
    info.walk = null;
    if (animateMotion) info.gaitPhase = (info.gaitPhase ?? 0) + (initialRemaining - remaining) * gaitRate;
    info.privacyHeld = false;
    const rig = info.group.userData.rig;
    // The rest of the way onto a seat, a bed or a platform is part of sitting down.
    const slide = Math.hypot(walk.goal.x - cx - info.group.position.x, walk.goal.y - cz - info.group.position.z);
    info.departPose = null;
    const climb = walk.finish?.mount;
    if (climb && animateMotion) {
      climb.floorYaw = climb.facing = info.group.rotation.y;
      info.arrivalPose = { at: walk.goal, mount: { move: climb, t: climb.headFirst ? headFirst(climb) : climb.seconds } };
      info.arrivalTurning = false;
      // Still on one's feet until the climb itself says otherwise.
      info.seatPose = { walk: null, sitting: false, sleeping: false };
      this.updateShowerEffects();
      this.renderer.shadowMap.needsUpdate = true;
      return false;
    }
    info.arrivalPose = animateMotion && (info.sitting || info.sleeping || info.yardPeer || slide > 0.02) ? {
      elapsed: 0, seconds: Math.max(rig?.step ? 0.8 : 0.55, slide / 0.85), at: walk.goal, x: info.group.position.x, z: info.group.position.z, y: info.group.position.y, tilt: info.group.rotation.x,
      legs: (rig?.legs ?? []).map((leg) => leg.rotation.x),
      arms: (rig?.arms ?? []).map((arm) => arm.rotation.x),
    } : null;
    if (!info.arrivalPose) info.group.rotation.x = info.sleepTilt;
    if (!info.arrivalPose) info.group.position.set(walk.goal.x - cx, info.baseY, walk.goal.y - cz);
    faceWork(info, this);
    if (walk.cleaning) {
      // At either end of the strip, turn to the floor that is free.
      const space = this.spacesById.get(walk.goal.roomId);
      const tool = cleaningTool(space?.kind);
      const facing = space && this.routingWorld
        ? sweepFacing(this.routingWorld, space, walk.goal, info.group.rotation.y, tool, this.routingLamp) : null;
      info.finalRotation = facing?.yaw ?? info.group.rotation.y;
      if (rig) rig.sweepReach = (facing?.clear ?? Infinity) / info.baseScale;
    }
    if (animateMotion) info.arrivalTurning = true;
    else { info.group.rotation.y = info.finalRotation; info.arrivalTurning = false; }
    if (!info.arrivalPose) applyCharacterMotion(rig, { sitting: info.sitting, sleeping: info.sleeping, activity: info.activity, computerMode: info.computerMode, coffeeStage: info.coffeeStage, filling: info.filling, mirrorStep: info.mirrorStep, washStep: info.washStep, petBedStep: info.petBedStep, catTreeStep: info.catTreeStep, ballStep: info.ballStep, reclined: info.reclined, motion: false, furniture: this._reachFurniture?.(info) ?? null });
    this.updateShowerEffects();
    this.renderer.shadowMap.needsUpdate = true;
    return false;
  }
}
