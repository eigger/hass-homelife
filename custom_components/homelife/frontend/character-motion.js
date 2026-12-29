import { poseRest } from "./scene/rest-motion.js";
import { poseWork, restOnStation, storeKimchi } from "./scene/work-motion.js";
import { alignMeal, poseMeal } from "./scene/meal-motion.js";
import { poseCup } from "./scene/cup-motion.js";
import { playPose, posePlay, resetPlay } from "./scene/play-motion.js";
import { companionPose, poseCompanion, resetCompanion } from "./scene/companion-motion.js";
import { choreOf, chorePropShown, poseChore, poseParcel } from "./scene/chore-motion.js";
import { animateYardLeaves, holdTool, moveTool } from "./scene/floor-care.js";
import { poseYardWeather } from "./scene/yard-weather.js";
import { POSES, beatAt, applyPoseEntry, poseKeyOf } from "./scene/pose-table.js";
import { attachProp } from "./scene/character-rig.js";
import { throwArm } from "./scene/pet-ball.js";
import { listenNod, mealTogether, poseEating, poseSocial, poseTableTalk, resetFace, socialPose, teaTogether } from "./scene/social-motion.js";
import { unplantFeet } from "./scene/foot-steps.js";
import { poseTouch } from "./scene/touch-motion.js";
import { poseSmallHands } from "./scene/small-hands.js";

// The wave of a table entry's simple motion: `rate` rad/s (3.8 by default), shifted per arm.
function simpleWave(spec, index, live, time, phase) {
  if (!live) return 0;
  return Math.sin(time * (spec.rate ?? 3.8) + (spec.phaseless ? 0 : phase) + (spec.shift?.[index] ?? 0));
}

const ZERO = [0, 0, 0];
// The step fields poseKeyOf reads, reused every frame.
const STEP = { computerMode: null, coffeeStage: null, washStep: null, mirrorStep: null, ballStep: null };

// Idle breathing: the feet stay planted while the body swells upward a little on the in-breath and
// slightly wider, in one rhythm. Only a pet answering a resident leaves the floor, in small hops.
export function idleBreath(time, phase = 0, hopping = false) {
  const breath = 0.5 - 0.5 * Math.cos(time * 1.8 + phase);
  return {
    lift: hopping ? Math.abs(Math.sin(time * 5.2 + phase * 1.4)) * 0.03 : 0,
    height: 1 + breath * 0.012,
    width: 1 + breath * 0.004,
  };
}

// How far the hips of someone with knees come down as their legs spread, so that the planted shoe
// stays on the floor. In the model's own units.
export function walkSag(rig, gaitPhase, gaitStrength) {
  if (!rig?.knees?.length || rig.pelvisY === undefined) return 0;
  return (rig.pelvisY - (rig.soles?.[0][0] ?? 0.02)) * (1 - Math.cos(Math.sin(gaitPhase) * gaitStrength * 0.55));
}

// Volume-preserving squash & stretch along a walking stride: slight squash on plant, slight stretch mid-stride.
export function walkBounceScale(gaitPhase, gaitStrength = 1, active = true) {
  if (!active || !Number.isFinite(gaitStrength) || gaitStrength <= 0) return { sx: 1, sy: 1, sz: 1 };
  const stretch = Math.cos((gaitPhase ?? 0) * 2) * -0.028 * Math.min(1, gaitStrength);
  const sy = 1 + Math.max(-0.032, Math.min(0.035, stretch));
  const radial = 1 / Math.sqrt(sy);
  return { sx: radial, sy, sz: radial };
}

// Frame-rate-independent exponential spring lag for secondary motion (ears, gentle tilts, hops).
export function secondaryLag(current, target, dt, rate = 10) {
  if (!Number.isFinite(dt) || dt <= 0) return target;
  if (!Number.isFinite(current)) return target;
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

// Update existing joints only; no allocations, timers, or independent animation loop.
export function applyCharacterMotion(rig, { focused = false, cleaning = false, focusYaw = 0, walking = false, sleeping = false, sitting = false, activity = "", computerMode = null, coffeeStage = null, filling = false, mirrorStep = null, washStep = null, petBedStep = null, catTreeStep = null, ballStep = null, reclined = false, reaction = null, personality = "", residentKind = "", motion = true, time = 0, phase = 0, gaitPhase = null, gaitStrength = 1, furniture = null, deferMeal = false, arriving = false, quiet = false } = {}) {
  if (!rig) return;
  if (rig.drops) rig.drops.visible = false;
  if (rig.dish) rig.dish.visible = !walking && !sleeping && !sitting && ["snack", "cook"].includes(activity);
  if (rig.breath) rig.breath.visible = false;
  if (rig.tongue) rig.tongue.visible = false;
  resetFace(rig);
  if (!rig.spine) resetCompanion(rig);
  if (rig.prop?.userData?.utensil) rig.prop.userData.utensil.visible = false;
  if (rig.prop?.userData?.dish === "kimchi_fridge" && rig.prop.userData.tongs) {
    rig.prop.userData.tongs.visible = false;
    // Still coming to the fridge: there is no kimchi in the bowl yet.
    if (arriving && rig.spine && !rig.prop.userData.served && rig.prop.userData.since == null) rig.prop.userData.topping.visible = false;
  }
  const carrying = ["household_load", "household_hang", "household_store", "shared_kimjang_store"].includes(activity);
  const active = !walking && !sleeping && !focused;
  const station = active && !arriving && reaction !== "greet" && reaction !== "play" ? furniture : null;
  const contacts = station?.userData?.contacts;
  const articulated = rig.spine && rig.hands?.[0] && rig.hands[1] && rig.head?.userData?.contacts?.mouth;
  const cooking = articulated && activity === "cook" && !rig.prop?.userData?.served && contacts?.[rig.prop?.userData?.dish];
  const brushing = articulated && rig.prop?.userData?.contacts?.handle && (
    (activity === "mirror" && contacts?.mirror && (mirrorStep ?? "brush") === "brush") ||
    (activity === "wash" && contacts?.basin && washStep === "teeth")
  );
  // Chores, hobbies and exercise of clay people (ACT-24..36) keep their own hands and pieces.
  const job = articulated && !sleeping ? choreOf(rig, activity) : null;
  const parcel = articulated && active && !arriving && reaction !== "greet" && reaction !== "play" && rig.parcelPose === "open" && !rig.prop ? rig.parcelBox : null;
  const steam = rig.prop?.userData?.steam;
  if (steam && !cooking) {
    const beat = motion && beatAt(POSES.cook.cycle, time, phase);
    steam.visible = active && activity === "cook" && (!motion || beat.name === "stir");
    steam.position.y = motion ? beat.u * 0.034 : 0.017;
  }
  const creating = active && activity === "create" && rig.stroke;
  if (rig.instrument) rig.instrument.visible = Boolean(creating);
  if (rig.stool) rig.stool.visible = !walking;
  if (rig.step) rig.step.visible = !walking;
  const chore = (active || (cleaning && !focused)) && motion ? Math.sin(time * 3.8 + phase) : 0;
  // Without a spoken line the two take turns, four seconds each (the length of a line). Nobody
  // talks to a friend who is still on the way.
  const talking = active && rig.talking && !rig.peerAway && motion;
  const speaking = talking && (rig.lineSpeaker ?? Math.sin(time * Math.PI / 4 + rig.speakerOffset) > 0);
  rig.speaking = talking ? speaking : null;
  const social = articulated && !ballStep ? socialPose(rig, activity, { active, quiet, arriving, reaction, sitting }) : null;
  // Pets, the robot and Mori (ACT-70..73).
  const companion = rig.spine ? null : companionPose(rig, activity, { active, walking, sleeping, cleaning, focused, quiet, arriving, reaction, sitting,
    busy: Boolean(ballStep || petBedStep || catTreeStep) });
  rig.social = social ?? companion;
  // Thinking at the board, the controller and tidying up (ACT-67..69).
  const play = articulated && active && !arriving && reaction !== "greet" && reaction !== "play" ? playPose(rig, activity, station, motion) : null;
  resetPlay(rig);
  const idleTime = ((time + phase * 2.7) % 19 + 19) % 19;
  const idle = motion && active && !sitting && rig.social !== "idle" && !rig.prop && !rig.talking && !reaction && (!activity || activity === "rest") && idleTime < 3
    ? Math.sin(idleTime * Math.PI / 3) : 0;
  const direction = focused ? focusYaw : active ? (rig.lookYaw || 0) + idle * (personality === "playful" ? 0.3 : 0.18) : 0;
  const turn = Math.max(-0.88, Math.min(0.88, Math.atan2(Math.sin(direction), Math.cos(direction))));
  const nod = speaking ? (personality === "social" ? 0.16 : 0.1) * Math.sin(time * 6) : talking ? listenNod(time) : 0;
  const computing = activity === "computer";
  // Playing with a toy ball: a dog chases it and brings it back in its mouth, a pet alone nudges it
  // along with its nose; a person throws it with a raised arm and then waits with a hand out.
  const ballPlay = !walking && !sleeping && !focused ? ballStep : null;
  // The activity's table entry (scene/pose-table.js): its `simple` part drives models without a
  // spine and clay people outside the table pose; the full pose is applied last, for clay people.
  STEP.computerMode = computerMode; STEP.coffeeStage = coffeeStage; STEP.washStep = washStep;
  STEP.mirrorStep = mirrorStep; STEP.ballStep = rig.pet ? null : ballPlay;
  const row = POSES[activity === "create" && !rig.stroke ? "" : poseKeyOf(activity, STEP)] ?? null;
  const legacy = row?.simple ?? null;
  // Opening a parcel puts a hand out to it; a bird at the window turns the head up.
  const reachOut = active && rig.parcelPose === "open";
  const watchingBird = active && rig.watchingBird;
  for (const ear of rig.ears ?? []) {
    ear.rotation.z = -Math.sign(ear.position.x) * (watchingBird ? .06 : .26);
    ear.scale.y = watchingBird ? 1.25 : 1;
  }
  const lookUp = watchingBird;
  // Static poses tell the modes apart even without motion: typing leans in, gaming tilts the head, video leans back.
  // An armchair leans back (head tipped back, arms resting) and a dozing sitter's head drops, blanket on the lap.
  const dozing = activity === "nap" && sitting && !rig.pet;
  const lounging = reclined && !computing && !dozing;
  const pitch = focused ? -0.3 : dozing ? 0.4 : creating ? 0.29
    : active && legacy?.head !== undefined ? (lounging && legacy.lounge !== undefined ? legacy.lounge : legacy.head)
    : active && lookUp ? -0.2
    : active && reachOut ? 0.08
    : active && lounging && !["coffee", "cook"].includes(activity) ? -0.14 : 0;
  const coffee = activity === "coffee";
  // At the mirror the head sweeps from side to side to check.
  const mirrorYaw = active && activity === "mirror" && mirrorStep === "turn" ? (motion ? Math.sin(time * 1.6 + phase) * 0.6 : 0.55) : 0;
  const tilt = focused ? 0.09 : dozing ? 0.14 : active && computing && computerMode === "game" ? 0.14 : 0;
  if (rig.head) rig.head.rotation.set(pitch + nod, turn + mirrorYaw, tilt, "YXZ");
  // Clay people take the full table pose; a greeting or player attention keeps the simple one.
  const entry = active && rig.spine && row?.pose && !["greet", "play"].includes(reaction) ? row : null;
  const live = (active || (cleaning && !focused)) && motion;
  if (rig.root) rig.root.rotation.z = legacy?.sway && motion && !walking && !focused ? Math.sin(time * legacy.sway[1] + phase) * legacy.sway[0] : 0;
  // Bending joints (clay people only) rest straight until poses use them.
  if (rig.spine) {
    unplantFeet(rig);
    rig.pelvis.rotation.set(0, 0, 0);
    // Work at a piece of furniture may have taken a step toward it.
    rig.pelvis.position.x = rig.pelvis.position.z = 0;
    if (rig.pelvisY !== undefined) rig.pelvis.position.y = rig.pelvisY;
    for (const [index, arm] of rig.arms.entries()) arm.rotation.z = rig.restSplay?.[index] ?? arm.rotation.z;
    rig.spine.rotation.set(0, 0, 0);
    for (const leg of rig.legs) leg.rotation.z = 0;
    for (const knee of rig.knees) knee.rotation.x = 0;
    for (const elbow of rig.elbows) elbow.rotation.x = 0;
  }
  // The clock of a meal stands still while the work is not posed: a greeting, or the way back to it.
  const begun = !cooking && !rig.prop?.userData?.served && rig.prop?.userData?.since != null;
  if (begun) rig.prop.userData.held = true;
  const cup = rig.prop?.userData?.contacts?.grip && (activity === "drink" || (coffee && (coffeeStage ?? "sip") === "sip"));
  const heldCup = cup && rig.spine && rig.head?.userData?.contacts?.mouth && rig.hands?.[1];
  const spoon = rig.prop?.userData?.spoon;
  const meal = rig.prop?.userData?.meal && activity === "snack" && !sleeping;
  if (spoon && !meal) spoon.visible = false;
  if (job && rig.prop) rig.prop.visible = chorePropShown(activity, walking, cleaning);
  else if (rig.prop && !meal && !cooking) {
    // A pose from the table may have put the prop in a hand; everything else places it on the body.
    if (!heldCup && !entry && rig.root && rig.prop.parent !== rig.root) {
      attachProp(rig, rig.prop);
      rig.prop.quaternion.identity();
    }
    // The cup is carried from the machine to the seat, so it stays visible on the way.
    rig.prop.visible = activity === "household_return_tool" ? walking
      : cup || !walking || Boolean(cleaning) || coffee || carrying || Boolean(rig.prop.userData?.served);
    const dish = rig.prop.userData?.dish;
    if (rig.prop.userData?.contacts?.fruitGrip) rig.prop.visible = false;
    if (dish) {
      const served = rig.prop.userData.served;
      const simmer = !served && dish === "induction" && (!motion || Math.sin(time * 1.3) < 0);
      const flip = !served && dish === "induction" && !simmer;
      const scoop = !served && dish === "rice_cooker";
      const cloth = rig.prop.userData.cloth;
      const wiping = Boolean(cloth && active && ((!motion && dish === "toaster") || (motion && Math.sin(time * 2) < 0)));
      if (begun) {
        // What was taken out stays as it was left; a tool and what was in it are put by.
        if (cloth) {
          cloth.visible = false;
          const { handFood, tongs } = rig.prop.userData;
          if (tongs) tongs.visible = false;
          handFood?.position.set(0, 0, 0);
          handFood?.rotation.set(0, 0, 0);
        }
      } else if (cloth) {
        cloth.scale.setScalar(1);
        cloth.position.set(0, 0, 0);
        const { handFood, tongs } = rig.prop.userData;
        for (const child of rig.prop.children) child.visible = child === cloth ? wiping : child !== tongs && !wiping;
        if (handFood) {
          handFood.position.set(0, 0, 0);
          handFood.rotation.set(0, 0, 0);
          handFood.scale.setScalar(1);
        }
      }
      const takingOut = !served && (dish === "oven" || dish === "microwave");
      const lift = served && !walking ? 0.045 * (1 + chore)
        : takingOut ? 0.03 * (1 - chore)
        : flip ? Math.max(0, chore) * 0.08 : scoop ? 0.045 + chore * 0.04 : 0;
      rig.prop.position.set(wiping ? chore * 0.09 : 0, 0.18 + lift, served ? 0.118 : 0.17 + chore * (takingOut ? 0.055 : 0.024));
      rig.prop.rotation.set(flip ? chore * 0.68 : scoop ? chore * 0.32 : 0, 0, 0);
      if (dish === "induction" && !served) {
        const { food, bubbles } = rig.prop.userData;
        food.rotation.x = 0;
        food.position.y = flip ? Math.max(0, chore) * 0.075 : 0;
        bubbles.visible = simmer;
        bubbles.position.y = 0.018 * chore;
      }
      if (scoop) {
        const paddle = rig.prop.userData.paddle;
        paddle.rotation.set(0, 0, 0.38 + chore * 0.45);
        paddle.position.set(0, 0, 0);
        const shaft = paddle.userData.shaft;
        if (shaft) {
          shaft.position.set(0.05, 0.07, 0);
          shaft.rotation.set(-0.4, 0, 0);
          shaft.scale.y = 1;
        }
      }
    } else if (legacy?.prop) {
      // The prop where the table's simple motion holds it on the body, moving with its wave.
      const { at, walking: carried = at, move = ZERO, turn: tip = ZERO, spin = ZERO } = legacy.prop;
      // A loose prop (a bag, a shoe) keeps moving while the resident walks.
      const w = simpleWave(legacy.prop, 0, legacy.prop.loose ? motion && !focused : live, time, phase);
      const base = walking ? carried : at;
      rig.prop.position.set(base[0] + move[0] * w, base[1] + move[1] * w, base[2] + move[2] * w);
      rig.prop.rotation.set(tip[0] + spin[0] * w, tip[1] + spin[1] * w, tip[2] + spin[2] * w);
    } else {
      const level = cup && (walking || filling);
      const sip = !level && (activity === "drink" || coffee) ? (chore + 1) * 0.045 : 0;
      rig.prop.position.set(0, 0.16 + chore * 0.015 + sip, 0.115 - sip * 0.28);
      rig.prop.rotation.x = activity === "water_plant" || activity === "household_water" ? 0.48 + chore * 0.25 : level ? 0 : chore * 0.16;
    }
  }
  const treadmill = !walking && !focused && !sleeping && (activity === "exercise_walk" || activity === "exercise_run");
  const running = activity === "exercise_run";
  const walkPhase = walking ? (gaitPhase ?? (time * 9 + phase)) : null;
  const swing = !motion ? 0
    : walking ? Math.sin(walkPhase) * gaitStrength
    : treadmill ? Math.sin(time * (running ? 11 : 6) + phase) * (running ? 1 : 0.55) : 0;
  const curled = rig.pet && !walking && (sleeping || (active && rig.parcelPose === "curl"));
  // At a pet bed a pet circles before lying down (awake, turning on the spot) and stretches after
  // waking (front legs reaching forward, back raised); curling up is the usual sleeping pose.
  const bedStep = rig.pet && !walking && !sleeping && !focused ? petBedStep : null;
  const circling = bedStep === "circle";
  const stretching = bedStep === "stretch" || (rig.pet && !walking && !sleeping && !focused && catTreeStep === "stretch");
  // On a cat tree a cat climbs up (stretched upward, nose up), sits upright on the top platform
  // and looks round, and comes down head first with its front paws lower than its back.
  const treeStep = rig.pet && !walking && !sleeping && !focused ? catTreeStep : null;
  const climbing = treeStep === "climb" || treeStep === "scratch";
  const perching = treeStep === "perch" || treeStep === "peek";
  const descending = treeStep === "descend";
  const chasing = rig.pet && ballPlay === "chase";
  const fetching = rig.pet && ballPlay === "fetch";
  const rolling = rig.pet && ballPlay === "roll";
  const throwing = !rig.pet && ballPlay === "throw";
  const waiting = !rig.pet && ballPlay === "wait";
  for (const [index, leg] of (rig.legs ?? []).entries()) {
    const direction = rig.pet ? ([1, -1, -1, 1][index] ?? 1) : (index === 0 ? 1 : -1);
    leg.rotation.x = walking || treadmill ? swing * (rig.pet ? 0.40 : 0.55) * direction
      : active && rig.parcelPose === "paw" && index === 0 ? -.85 + (motion ? Math.sin(time * 7) * .44 : 0)
      : curled ? (index < 2 ? 1.35 : -1.25)
      : stretching ? (index < 2 ? -1.15 : 0.12)
      : climbing ? (index < 2 ? -1.3 + (motion ? Math.sin(time * 5 + phase) * 0.2 * direction : 0) : 0.3)
      : perching ? (index < 2 ? 0 : -0.9)
      : descending ? (index < 2 ? -0.55 : 0.3)
      : chasing ? (index < 2 ? -0.9 : 0.9) * (motion ? Math.sin(time * 11 + phase) : 1)
      : fetching ? (motion ? Math.sin(time * 8 + phase) * 0.35 * direction : (index % 2 ? 0.2 : -0.2))
      : rolling ? (index < 2 ? -0.35 : 0.1)
      : circling ? (motion ? Math.sin(time * 7 + phase) * 0.4 * direction : (index % 2 ? 0.3 : -0.3))
      : active && legacy?.legs !== undefined && !rig.pet ? legacy.legs
      : sitting && !rig.pet ? -Math.PI / 2 : 0;
    const pawLift = walking && motion ? Math.max(0, -Math.cos(walkPhase) * direction) * 0.008 * gaitStrength : 0;
    if (rig.petPose) leg.position.y = curled ? 0.041 : stretching && index < 2 ? 0.05 : 0.068 + pawLift;
  }
  // Walking on jointed legs, the leg swinging forward bends at the knee to clear the floor
  // (the body comes down with the legs by walkSag).
  if (walking && motion && rig.knees?.length) {
    for (const [index, knee] of rig.knees.entries()) {
      knee.rotation.x = Math.max(0, -Math.cos(walkPhase) * (index === 0 ? 1 : -1)) * 0.5 * gaitStrength;
    }
  }
  if (rig.petPose) {
    const { body, head, tailPivot, tuckedTail, fox } = rig.petPose;
    // Climbing the tree it gathers itself low enough for its ears to pass under the top platform.
    body.position.y = curled ? -0.03 : stretching ? -0.012 : perching ? -0.035 : treeStep === "climb" ? -0.048 : 0;
    // The body twists as the pet turns round; a stretch tips it nose down, back up.
    body.rotation.set(
      stretching ? 0.34 + (motion ? Math.sin(time * 1.8 + phase) * 0.03 : 0)
        : climbing ? -0.34 : perching ? -0.28 : descending ? 0.6 : chasing ? -0.12 : rolling ? 0.22 : 0,
      circling ? (motion ? Math.sin(time * 3.2 + phase) * 0.55 : 0.55) : 0,
      walking && motion ? swing * 0.035 : 0,
    );
    head.position.set(curled ? -0.032 : 0, curled ? 0.131 : 0.218, curled ? 0.045 : 0.072);
    head.rotation.set(curled ? 0.20 : 0, curled ? -0.78 : 0, curled ? 0.16 : 0);
    if (!curled) {
      if (active && rig.parcelPose === "cheer") {
        head.rotation.set(-.36 + (motion ? Math.sin(time * 10) * .15 : 0), 0, .18);
        body.rotation.x = -.16;
      } else if (active && (rig.parcelPose === "sniff" || rig.parcelPose === "paw")) {
        head.position.set(0, .157, .12);
        head.rotation.set(.52 + (motion ? Math.sin(time * 8) * .09 : 0), 0, 0);
      } else if (active && activity === "groom") head.rotation.set(0.72 + chore * 0.22, -0.55, 0.22);
      else if (stretching) {
        head.position.set(0, 0.165, 0.105);
        head.rotation.set(0.55, 0, 0);
      } else if (chasing) {
        head.position.set(0, 0.21, 0.09);
        head.rotation.set(0.2, 0, 0);
      } else if (fetching) {
        // Head high with the ball held in the mouth.
        head.position.set(0, 0.24, 0.08);
        head.rotation.set(-0.18, 0, 0);
      } else if (rolling) {
        // The nose pushes the ball along the floor, bobbing with each shove.
        head.position.set(0, 0.17, 0.115);
        head.rotation.set(0.62 + (motion ? Math.sin(time * 4 + phase) * 0.12 : 0), 0, 0);
      } else if (climbing) {
        head.position.set(0, treeStep === "climb" ? 0.185 : 0.235, 0.075);
        head.rotation.set(-0.5, 0, 0);
      } else if (perching) {
        // Looking out over the room: the head turns slowly, held to one side with reduced motion.
        head.position.set(0, 0.226, 0.07);
        head.rotation.set(-0.08, motion ? Math.sin(time * 0.9 + phase) * 0.85 : 0.6, 0);
      } else if (descending) {
        head.position.set(0, 0.15, 0.11);
        head.rotation.set(0.95, 0, 0);
      } else if (circling) {
        // Looking back over the shoulder at the spot it is turning around.
        head.rotation.set(0.25, motion ? Math.sin(time * 3.2 + phase + 0.6) * 0.75 : 0.75, 0);
      } else if (active && ["eat_bowl", "snack", "cook"].includes(activity)) {
        // Down to the bowl for some mouthfuls, then up to lick the muzzle.
        // At a table the bowl is up in front, so the head only bows to it.
        poseEating(rig, motion, time, phase, sitting && activity !== "eat_bowl" ? 0.22 : 1);
      }
      else head.rotation.set(pitch + nod + idle * (residentKind === "cat" ? 0.1 : 0.2), turn, focused ? 0.2 : 0);
    }
    tailPivot.visible = !curled;
    tuckedTail.visible = curled;
    tuckedTail.position.y = 0;
  }
  const greeting = motion && !sleeping && ["greet", "play"].includes(reaction);
  for (const [index, arm] of (rig.arms ?? []).entries()) {
    // The entry's own arm pitch, or null to leave this arm to the fallbacks. Free arms (reading,
    // drinking) give way to a held prop; busy hands (games, hobbies, exercise) keep on through a
    // greeting.
    const own = legacy?.arms?.[index] ?? null;
    const simpleArm = own === null || legacy.free || (legacy.active && !active) ? null
      : own + (legacy.swing?.[index] ?? 0) * simpleWave(legacy, index, live, time, phase);
    arm.rotation.x = (carrying || rig.prop?.userData?.served) && walking ? -1.1
      : (walking || treadmill) && !cleaning ? -swing * 0.5 * (index === 0 ? 1 : -1)
      : creating ? (index ? -1.32 + (motion ? Math.sin(time * creating.rate + phase) * creating.range : 0) : -1.06)
      : simpleArm !== null && legacy.busy && !sleeping ? simpleArm
      : throwing ? (index === 1 ? throwArm(time, motion) : -0.3)
      : waiting ? (index === 1 ? -1.15 : -0.35)
      : greeting && index === 1 ? -1.1 + Math.sin(time * 5 + phase) * 0.3
      : simpleArm !== null && !sleeping ? simpleArm
      : reclined && dozing ? -0.4
      : reclined && !rig.prop && ["sit", "tv"].includes(activity) ? -0.3 + (motion && !focused ? Math.sin(time * 1.4 + phase + index) * 0.03 : 0)
      : (reachOut || lookUp) && index === 1 && !sleeping ? (lookUp ? -0.55 + chore * 0.06 : -1.25 + chore * 0.08)
      : rig.prop ? -0.88 + chore * 0.18 * (index ? 1 : -1)
      : activity === "read" && sitting && rig.book?.userData?.seatedReader ? -1.08
      : speaking && index === 1 && activity === "sit" ? -0.74 + nod
      : legacy?.free && own !== null ? own + legacy.swing[index] * (motion && !focused ? simpleWave(legacy, index, true, time, phase) : 0) : 0;
    if (legacy?.cheer) {
      const cheer = legacy.cheer;
      arm.rotation.z = walking ? 0 : (index ? -1 : 1) * (cheer[0] + (motion && !focused ? Math.sin(time * cheer[2]) * cheer[1] : 0));
    }
  }
  for (const [index, leaf] of (rig.leaves ?? []).entries()) {
    leaf.mesh.rotation.z = motion && !sleeping
      ? leaf.baseRotZ + Math.sin(time * 2.2 + index * 0.8 + phase) * 0.08
      : leaf.baseRotZ;
  }
  for (const weight of rig.weights ?? []) weight.visible = !walking && activity === "exercise_lift";
  if (rig.book) rig.book.visible = !walking && !(arriving && rig.spine);
  if (rig.blanket) rig.blanket.visible = !walking;
  const blink = motion && !sleeping && ((time + phase * 0.37) % 4.7 < 0.13);
  const gaze = motion && !sleeping && !walking ? Math.sin(time * 0.65 + phase) * 0.004 : 0;
  // Clay residents smile with ^^ eyes while greeting or playing.
  const happy = !sleeping && !dozing && ["greet", "play"].includes(reaction);
  for (const eye of rig.eyes ?? []) {
    if (eye.happy) {
      eye.happy.visible = happy;
      eye.mesh.visible = !happy;
    }
    const baseScaleY = eye.baseScaleY ?? 1;
    eye.mesh.scale.y = (focused && sleeping ? 0.48 : (sleeping || dozing) && !walking || blink ? 0.12 : 1) * baseScaleY;
    eye.mesh.position.x = eye.x + gaze;
  }
  if (entry && !(social && motion) && !play && !cooking && !brushing && !parcel && !(job && rig.prop?.visible)) applyPoseEntry(rig, entry, { sitting, motion: motion && !focused, time, phase: entry.together ? 0 : phase, look: turn + mirrorYaw, nod, furniture, footY: rig.footY ?? null });
  if (rig.spine) {
    rig.cupTip = rig.cupYaw = rig.cupToast = rig.mealTalk = 0;
    rig.cupFocused = Boolean(heldCup && focused);
    rig.mealLift = rig.mealDip = rig.mealCarry = rig.mealRaise = rig.mealTable = rig.mealRest = 0;
    rig.mealFocused = Boolean(meal && focused);
  }
  const ready = !arriving && !focused && !walking && reaction !== "greet" && reaction !== "play";
  // Mori has no spine for poseRest: its cover is only shown or hidden, on the same terms.
  if (!articulated && rig.quilt) rig.quilt.visible = ready && sleeping;
  if (articulated) {
    poseRest(rig, activity, station, computerMode ?? "type", ready && !sleeping, ready && sleeping, motion, time, phase);
  }
  const washing = (activity === "wash" || activity === "toilet") && (washStep === "face" || washStep === "hands") && contacts?.basin;
  if (articulated && contacts && (cooking || brushing || washing || activity === "peek_fridge" || activity === "wash_dishes")) {
    poseWork(rig, activity, washStep ?? mirrorStep, station, motion, time, phase);
  } else if (!rig.spine && contacts && rig.prop && (activity === "cook" || activity === "wash_dishes")) {
    // Mori and the robot: what they work on is on the hob or in the sink, not before them.
    restOnStation(rig, station, activity);
  }
  if (articulated && station && activity === "shared_kimjang_store") storeKimchi(rig, station, motion, time, phase);
  if (social) poseSocial(rig, social, { motion, time, phase, sitting, speaking, personality, furniture: station });
  if (companion) poseCompanion(rig, companion, { motion, time, phase, sitting, reclined, furniture: station, gait: walkPhase, strength: gaitStrength });
  if (rig.spine) rig.choreReady = play;
  if (play) posePlay(rig, play, { furniture: station, moving: motion, time, phase });
  if (job && !focused && (active || rig.prop?.visible)) {
    // Busy hands keep on through a greeting, except that a sweeper waves with the free one.
    rig.choreReady = arriving ? "arriving" : "work";
    poseChore(rig, job, { station: arriving ? null : active ? furniture : null, moving: motion, away: walking || arriving,
      carried: activity === "household_take_tool" || (walking && !cleaning), waving: greeting, time, phase });
  }
  // Mori's own playing (ACT-96): slow, small taps at first; later quicker with the whole sprout
  // swaying, wider still when the song is played for the home. Mori has no separate head.
  if (rig.music && rig.playing) {
    const { level, step } = rig.music, t = motion ? time + phase : 0.3, pace = level === 0 ? 3 : 6;
    rig.playing.forEach((arm, i) => {
      arm.visible = !walking;
      arm.rotation.x = -1.25 + 0.3 * Math.sin(t * pace + i * Math.PI);
    });
    if (rig.root && !walking) {
      rig.root.rotation.z = [0.02, 0.07, 0.14][level] * (step === "recital" ? 1.6 : 1) * Math.sin(t * 2);
    }
  }
  if (!rig.spine && !sleeping) poseSmallHands(rig, activity, { computerMode, moving: motion, walking: walking || arriving, time, phase, station });
  // Listening to a housemate's song (ACT-97): the head tilts and keeps time, eyes closed.
  if (rig.listening && !walking && !sleeping && !focused) {
    const beat = motion ? Math.sin((time + phase) * Math.PI) : 0.6;
    if (rig.head) {
      rig.head.rotation.z = 0.16;
      rig.head.rotation.x += 0.08 * beat;
    } else if (rig.root) rig.root.rotation.z = 0.06 * beat;
    for (const eye of rig.eyes ?? []) eye.mesh.scale.y = 0.2 * (eye.baseScaleY ?? 1);
  }
  // What moves under the hands (MOT-11); arriving, the hands are not on it yet.
  if (articulated && (station || activity === "check_soil") && !arriving) poseTouch(rig, activity, station, motion, time, phase);
  if (parcel) poseParcel(rig, parcel, motion, time);
  if (meal) {
    const eating = live && !greeting && !arriving;
    // Two at a table share one clock: bites for a while, then the spoons rest while they talk.
    const together = eating && rig.pairRole != null ? mealTogether(rig, time) : null;
    if (together) {
      poseMeal(rig, together.bite !== null, together.time, 0, false, sitting ? furniture : null);
      poseTableTalk(rig, together, time);
    } else poseMeal(rig, eating, time, phase, walking || arriving, sitting ? furniture : null);
    if (!deferMeal) alignMeal(rig);
  }
  if (heldCup) {
    const tea = entry && motion && !filling && activity === "drink" && !arriving && rig.pairRole != null ? teaTogether(rig, time) : null;
    if (tea) rig.cupToast = tea.toast;
    const beat = tea ?? (entry && motion ? beatAt(filling ? row.fillCycle : row.cycle, time, phase) : null);
    poseCup(rig, beat, coffee, filling, entry && filling ? furniture?.userData?.contacts?.spout?.node : null, sitting ? furniture : null);
  }
  // The robot's short arm stays on the stick of its one-piece tool; Mori has no arms.
  if (rig.toolArm) rig.toolArm.scale.y = 1;
  if (!rig.spine && rig.prop?.userData.tool && rig.prop.visible) {
    moveTool(rig, { walking, stroke: motion && !walking && !focused && !arriving && !sleeping, time: time + phase });
    if (!greeting) holdTool(rig);
  }
  if (rig.yardLeaves) animateYardLeaves(rig.yardLeaves, time + phase, motion,
    activity === "sweep" && !walking && !arriving && !sleeping && !focused && rig.prop?.visible);
  if (activity === "play") poseYardWeather(rig, motion, time);
}
