import { POSES, applyPoseEntry, poseKeyOf } from "./scene/pose-table.js";
import { attachProp } from "./scene/character-rig.js";

// Hands on the keyboard: typing alternates quickly, gaming works both hands on a pad, video rests them.
function computerArm(index, mode, moving, time, phase) {
  const flutter = (rate, offset = 0) => (moving ? Math.sin(time * rate + phase + offset) : 0);
  if (mode === "video") return -0.2 + flutter(1.1) * 0.03;
  if (mode === "game") return -0.55 + flutter(14, index * 1.7) * 0.07;
  return -0.8 + flutter(11, index * Math.PI) * 0.09;
}

// At the mirror the right hand raises the brush, the arms hang for the head turn and rest at the waist to straighten clothes.
function mirrorArm(index, step, moving, time, phase) {
  const sway = (rate, offset = 0) => (moving ? Math.sin(time * rate + phase + offset) : 0);
  if (step === "turn") return -0.12 + sway(1.6) * 0.03;
  if (step === "straighten") return -0.78 + sway(5, index * Math.PI) * 0.1;
  return index === 1 ? -2.5 + sway(3.8) * 0.18 : -0.15;
}

// At the basin the hands rub under the tap, both rise to splash the face, the right hand brings the
// toothbrush to the mouth, and both hold the towel to the face.
function washArm(index, step, moving, time, phase) {
  const sway = (rate, offset = 0) => (moving ? Math.sin(time * rate + phase + offset) : 0);
  if (step === "face") return -2.05 + sway(5.5, index * Math.PI) * 0.16;
  if (step === "teeth") return index === 1 ? -2.35 + sway(9) * 0.14 : -0.15;
  if (step === "dry") return -1.75 + sway(2.6, index * Math.PI) * 0.1;
  return -0.95 + sway(6, index * Math.PI) * 0.12;
}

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

// Update existing joints only; no allocations, timers, or independent animation loop.
export function applyCharacterMotion(rig, { focused = false, cleaning = false, focusYaw = 0, walking = false, sleeping = false, sitting = false, activity = "", computerMode = null, coffeeStage = null, mirrorStep = null, washStep = null, petBedStep = null, catTreeStep = null, ballStep = null, reclined = false, reaction = null, personality = "", residentKind = "", motion = true, time = 0, phase = 0, gaitPhase = null, gaitStrength = 1, furniture = null } = {}) {
  if (!rig) return;
  const tool = ["household_take_tool", "household_clean_floor", "household_return_tool"].includes(activity);
  const carrying = ["household_load", "household_hang", "household_store"].includes(activity);
  const laundry = carrying || ["household_collect", "household_fold", "household_choose_outfit"].includes(activity);
  const active = !walking && !sleeping && !focused;
  const creating = active && activity === "create" && rig.stroke;
  if (rig.instrument) rig.instrument.visible = Boolean(creating);
  if (rig.stool) rig.stool.visible = !walking;
  const chore = (active || (cleaning && !focused)) && motion ? Math.sin(time * 3.8 + phase) : 0;
  const speaking = active && rig.talking && motion && (rig.lineSpeaker ?? Math.sin(time * 1.7 + rig.speakerOffset) > 0);
  const idleTime = ((time + phase * 2.7) % 19 + 19) % 19;
  const idle = motion && active && !sitting && !rig.prop && !rig.talking && !reaction && (!activity || activity === "rest") && idleTime < 3
    ? Math.sin(idleTime * Math.PI / 3) : 0;
  const direction = focused ? focusYaw : active ? (rig.lookYaw || 0) + idle * (personality === "playful" ? 0.3 : 0.18) : 0;
  const turn = Math.max(-0.88, Math.min(0.88, Math.atan2(Math.sin(direction), Math.cos(direction))));
  const nod = speaking ? (personality === "social" ? 0.16 : 0.1) * Math.sin(time * 6) : 0;
  const computing = activity === "computer";
  // Refilling a humidifier or emptying a dehumidifier tank: leaning over the unit, hands out in front.
  const tankChore = activity === "refill_water" || activity === "empty_tank";
  // Watching a machine run or looking into the fridge: leaning in toward it, a hand reaching out for the door.
  const machineLook = activity === "watch_machine" || activity === "peek_fridge";
  // Warming hands at a heater: leaning in a little toward it, both hands held out in front.
  const warmHands = activity === "warm_hands";
  // Notice reactions: a hand out toward the door, the mailbox flap or the umbrellas, a head turned up
  // toward the calendar or the panel, a stretch on waking, a lean over the battery box.
  const reachOut = (active && rig.parcelPose === "open") || activity === "answer_door" || activity === "check_mail" || activity === "take_umbrella";
  const watchingBird = active && rig.watchingBird;
  for (const ear of rig.ears ?? []) {
    ear.rotation.z = -Math.sign(ear.position.x) * (watchingBird ? .06 : .26);
    ear.scale.y = watchingBird ? 1.25 : 1;
  }
  const lookUp = watchingBird || activity === "look_calendar" || activity === "check_panel";
  const waking = activity === "wake_alarm";
  const batteryLook = activity === "check_batteries";
  // A robot vacuum in error: a person crouches beside it, bent over and reaching down to it.
  const helping = activity === "vacuum_help";
  const cooling = active && activity === "hot_rest";
  // Static poses tell the modes apart even without motion: typing leans in, gaming tilts the head, video leans back.
  // An armchair leans back (head tipped back, arms resting) and a dozing sitter's head drops, blanket on the lap.
  const dozing = activity === "nap" && sitting && !rig.pet;
  const lounging = reclined && !computing && !dozing;
  const pitch = focused ? -0.3 : dozing ? 0.4 : creating ? 0.29 : active && activity === "read" ? (lounging ? 0.1 : 0.24)
    : active && activity === "shared_lose" ? 0.48
    : active && ["shared_move", "shared_think", "shared_clear"].includes(activity) ? 0.28
    : active && (activity === "refill_bowl" || tankChore) ? 0.34
    : active && (machineLook || helping) ? 0.3
    : active && warmHands ? 0.18
    : active && (batteryLook || activity === "check_mail") ? 0.26
    : active && (lookUp || waking || activity === "pet_alert") ? -0.2
    : active && reachOut ? 0.08
    : active && lounging && !["coffee", "cook"].includes(activity) ? -0.14
    : active && computing ? (computerMode === "video" ? -0.06 : computerMode === "game" ? 0.12 : 0.26) : 0;
  const coffee = activity === "coffee";
  // Coffee: looking down at the machine while it brews, head back a little for the sip.
  const headPitch = active && coffee ? (coffeeStage === "brew" ? 0.2 : -0.1) : pitch;
  // Grooming: brushing looks up into the mirror, the head sweeps from side to side, straightening looks down at the clothes.
  const mirror = activity === "mirror";
  const step = mirror ? mirrorStep ?? "brush" : null;
  const mirrorPitch = step === "brush" ? -0.05 : step === "straighten" ? 0.22 : 0;
  const mirrorYaw = active && step === "turn" ? (motion ? Math.sin(time * 1.6 + phase) * 0.6 : 0.55) : 0;
  // Washing up: hands look down at the water, the face is bent over the bowl, brushing teeth looks
  // straight ahead and drying looks up a little into the towel.
  const washing = activity === "wash" || activity === "shower" || activity === "toilet";
  const wash = washing ? (activity === "shower" ? "dry" : washStep ?? "hands") : null;
  const washPitch = wash === "hands" ? 0.3 : wash === "face" ? 0.62 : wash === "teeth" ? 0.04 : -0.1;
  const tilt = focused ? 0.09 : dozing ? 0.14 : active && computing && computerMode === "game" ? 0.14 : 0;
  if (rig.head) rig.head.rotation.set((active && mirror ? mirrorPitch : active && washing ? washPitch : headPitch) + nod, turn + mirrorYaw, tilt, "YXZ");
  // Clay people take poses from the table when it has their activity (MOT-03); it is applied last,
  // over the older branches below, which still run for everything else.
  const entry = active && rig.spine && !["greet", "play"].includes(reaction)
    ? POSES[poseKeyOf(activity, { computerMode, coffeeStage, washStep })] ?? null : null;
  if (rig.root) rig.root.rotation.z = activity === "household_music" && motion && !walking && !focused ? Math.sin(time * 2.8 + phase) * 0.09 : 0;
  // Bending joints (clay people only) rest straight until poses use them.
  if (rig.spine) {
    rig.pelvis.rotation.set(0, 0, 0);
    if (rig.pelvisY !== undefined) rig.pelvis.position.y = rig.pelvisY;
    for (const [index, arm] of rig.arms.entries()) arm.rotation.z = rig.restSplay?.[index] ?? arm.rotation.z;
    rig.spine.rotation.set(0, 0, 0);
    for (const knee of rig.knees) knee.rotation.x = 0;
    for (const elbow of rig.elbows) elbow.rotation.x = 0;
  }
  if (rig.prop) {
    // A pose from the table may have put the prop in a hand; everything else places it on the body.
    if (!entry && rig.root && rig.prop.parent !== rig.root) {
      attachProp(rig, rig.prop);
      rig.prop.quaternion.identity();
    }
    // The cup is carried from the machine to the seat, so it stays visible on the way.
    rig.prop.visible = activity === "household_return_tool" ? walking
      : !walking || Boolean(cleaning) || coffee || carrying || Boolean(rig.prop.userData?.served);
    const dish = rig.prop.userData?.dish;
    if (dish) {
      const served = rig.prop.userData.served;
      const simmer = !served && dish === "induction" && (!motion || Math.sin(time * 1.3) < 0);
      const flip = !served && dish === "induction" && !simmer;
      const scoop = !served && dish === "rice_cooker";
      const cloth = rig.prop.userData.cloth;
      const wiping = Boolean(cloth && active && ((!motion && dish === "toaster") || (motion && Math.sin(time * 2) < 0)));
      if (cloth) {
        for (const child of rig.prop.children) child.visible = child === cloth ? wiping : !wiping;
      }
      const takingOut = !served && (dish === "oven" || dish === "microwave");
      const lift = served && !walking ? 0.045 * (1 + chore)
        : takingOut ? 0.03 * (1 - chore)
        : flip ? Math.max(0, chore) * 0.08 : scoop ? 0.045 + chore * 0.04 : 0;
      rig.prop.position.set(wiping ? chore * 0.09 : 0, 0.18 + lift, served ? 0.118 : 0.17 + chore * (takingOut ? 0.055 : 0.024));
      rig.prop.rotation.set(flip ? chore * 0.68 : scoop ? chore * 0.32 : 0, 0, 0);
      if (dish === "induction" && !served) {
        const { food, bubbles } = rig.prop.userData;
        food.position.y = flip ? Math.max(0, chore) * 0.075 : 0;
        bubbles.visible = simmer;
        bubbles.position.y = 0.018 * chore;
      }
      if (scoop) rig.prop.userData.paddle.rotation.z = 0.38 + chore * 0.45;
    } else if (activity === "shared_clear") {
      rig.prop.position.set(0, 0.23, 0.145 + chore * 0.035);
    } else if (activity === "shared_console") {
      rig.prop.position.set(0, 0.16 + chore * 0.006, 0.12);
      rig.prop.rotation.z = chore * 0.09;
    } else if (activity === "household_guitar") {
      rig.prop.position.set(0, 0.19, 0.122);
      rig.prop.rotation.z = 0.38;
    } else if (activity === "household_paint" || activity === "household_clean_tank") {
      rig.prop.position.set(chore * 0.04, 0.23 + chore * 0.035, 0.15);
    } else if (activity === "household_bag" || activity === "household_shoes") {
      const shift = motion && !focused ? (1 + Math.sin(time * 2 + phase)) / 2 : 0.5;
      rig.prop.position.set(0, 0.13 + shift * 0.09, 0.09 + shift * 0.09);
    } else if (laundry) {
      const lift = activity === "household_hang" || activity === "household_choose_outfit";
      rig.prop.position.set(0, (lift && !walking ? 0.31 : 0.17) + chore * 0.04, 0.145);
      rig.prop.rotation.x = activity === "household_fold" ? chore * 0.7 : 0;
    } else if (tool || activity === "sweep") {
      rig.prop.position.set(0.09 - chore * 0.024, 0, 0);
      rig.prop.rotation.y = chore * 0.36;
    } else if (activity === "refill_bowl" || activity === "refill_water") {
      // The food bag is held out over the bowl and tipped to pour.
      rig.prop.position.set(0, 0.2, 0.135);
      rig.prop.rotation.set(0.85 + chore * 0.08, 0, 0);
    } else if (washing) {
      // The toothbrush is at the mouth and scrubs; the towel is held across the face.
      if (wash === "dry") {
        rig.prop.position.set(0, 0.285, 0.105);
        rig.prop.rotation.set(0.15, 0, chore * 0.05);
      } else {
        rig.prop.position.set(0.03, 0.26 - chore * 0.006, 0.1);
        rig.prop.rotation.set(1.3, 0, -0.35 + chore * 0.18);
      }
    } else if (mirror) {
      // The brush is held beside the head and strokes down the hair.
      rig.prop.position.set(0.07, 0.31 - chore * 0.012, 0.075);
      rig.prop.rotation.set(-0.3, 0, -0.5 + chore * 0.12);
    } else {
      const sip = activity === "drink" || coffee ? (chore + 1) * 0.045 : 0;
      rig.prop.position.set(0, 0.16 + chore * 0.015 + sip, 0.115 - sip * 0.28);
      rig.prop.rotation.x = activity === "water_plant" || activity === "household_water" ? 0.48 + chore * 0.25 : chore * 0.16;
    }
  }
  const treadmill = !walking && !focused && !sleeping && (activity === "exercise_walk" || activity === "exercise_run");
  const running = activity === "exercise_run";
  const swing = !motion ? 0
    : walking ? Math.sin(gaitPhase ?? (time * 9 + phase)) * gaitStrength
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
  // Playing with a toy ball: a dog chases it and brings it back in its mouth, a pet alone nudges it
  // along with its nose; a person throws it with a raised arm and then waits with a hand out.
  const ballPlay = !walking && !sleeping && !focused ? ballStep : null;
  // A pet keeping away from a cleaning robot vacuum crouches low and shivers; a dog following it
  // runs after it like it does after a ball.
  const fleeing = rig.pet && active && activity === "flee_vacuum" && !perching;
  const chasing = rig.pet && (ballPlay === "chase" || (active && activity === "chase_vacuum"));
  const fetching = rig.pet && ballPlay === "fetch";
  const rolling = rig.pet && ballPlay === "roll";
  const throwing = !rig.pet && ballPlay === "throw";
  const waiting = !rig.pet && ballPlay === "wait";
  for (const [index, leg] of (rig.legs ?? []).entries()) {
    const direction = rig.pet ? ([1, -1, -1, 1][index] ?? 1) : (index === 0 ? 1 : -1);
    leg.rotation.x = walking || treadmill ? swing * 0.55 * direction
      : active && rig.parcelPose === "paw" && index === 0 ? -.85 + (motion ? Math.sin(time * 7) * .44 : 0)
      : curled ? (index < 2 ? 1.35 : -1.25)
      : stretching ? (index < 2 ? -1.15 : 0.12)
      : climbing ? (index < 2 ? -1.3 + (motion ? Math.sin(time * 5 + phase) * 0.2 * direction : 0) : 0.3)
      : perching ? (index < 2 ? 0 : -0.9)
      : descending ? (index < 2 ? -0.55 : 0.3)
      : fleeing ? (index < 2 ? 0.45 : -0.4)
      : chasing ? (index < 2 ? -0.9 : 0.9) * (motion ? Math.sin(time * 11 + phase) : 1)
      : fetching ? (motion ? Math.sin(time * 8 + phase) * 0.35 * direction : (index % 2 ? 0.2 : -0.2))
      : rolling ? (index < 2 ? -0.35 : 0.1)
      : circling ? (motion ? Math.sin(time * 7 + phase) * 0.4 * direction : (index % 2 ? 0.3 : -0.3))
      : helping && active && !rig.pet ? -0.75
      : sitting && !rig.pet ? -Math.PI / 2 : 0;
    if (rig.petPose) leg.position.y = curled ? 0.041 : stretching && index < 2 ? 0.05 : 0.068;
  }
  if (rig.petPose) {
    const { body, head, tailPivot, tuckedTail, fox } = rig.petPose;
    body.position.y = curled ? -0.03 : fleeing ? -0.03 : stretching ? -0.012 : perching ? -0.035 : 0;
    // The body twists as the pet turns round; a stretch tips it nose down, back up.
    body.rotation.set(
      stretching ? 0.34 + (motion ? Math.sin(time * 1.8 + phase) * 0.03 : 0)
        : climbing ? -0.5 : perching ? -0.28 : descending ? 0.6 : chasing ? -0.12 : rolling ? 0.22 : 0,
      circling ? (motion ? Math.sin(time * 3.2 + phase) * 0.55 : 0.55)
        : fleeing && motion ? Math.sin(time * 30 + phase) * 0.05 : 0,
      0,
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
      } else if (fleeing) {
        // Head low and pulled in, ears back.
        head.position.set(0, 0.17, 0.05);
        head.rotation.set(0.45, 0, 0);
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
        head.position.set(0, 0.235, 0.075);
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
      } else if (active && activity === "eat_bowl") {
        // The head goes down to the bowl and bobs a little with each mouthful.
        head.position.set(0, 0.125, 0.118);
        head.rotation.set(0.95 + chore * 0.08, 0, 0);
      }
      else head.rotation.set(pitch + nod + idle * (residentKind === "cat" ? 0.1 : 0.2), turn, focused ? 0.2 : 0);
    }
    tailPivot.visible = !curled && !(fox && walking);
    tuckedTail.visible = !tailPivot.visible;
    tuckedTail.position.y = fox && walking ? 0.036 : 0;
  }
  for (const [index, arm] of (rig.arms ?? []).entries()) {
    arm.rotation.x = (carrying || rig.prop?.userData?.served) && walking ? -1.1
      : (walking || treadmill) && !cleaning ? -swing * 0.5 * (index === 0 ? 1 : -1)
      : creating ? (index ? -1.32 + (motion ? Math.sin(time * creating.rate + phase) * creating.range : 0) : -1.06)
      : activity === "shared_console" ? -1.12 + chore * (index ? 0.09 : -0.09)
      : activity === "shared_move" ? (index ? -1.52 + chore * 0.23 : -0.72)
      : activity === "shared_think" ? (index ? -2.1 : -0.5)
      : activity === "shared_clear" ? -1.22 + chore * 0.18
      : activity === "shared_win" ? -1.3
      : activity === "shared_lose" ? -0.18
      : activity === "household_piano" ? -1.48 + (motion && !focused ? Math.sin(time * 8 + index * 3) * 0.13 : 0)
      : activity === "household_guitar" ? (index ? -1.42 : -0.9 + chore * 0.42)
      : ["household_paint", "household_clean_tank", "household_feed_fish", "household_sow", "household_water", "household_harvest"].includes(activity) ? -1.12 + chore * 0.24
      : activity === "household_music" && !sleeping ? -0.5 + (motion && !focused ? Math.sin(time * 2.8 + phase + index) * 0.35 : 0)
      : ["household_shoes", "household_bag"].includes(activity) && !sleeping ? -0.9 + (motion && !focused ? Math.sin(time * 3 + phase + index) * 0.2 : 0)
      : activity === "exercise_lift" && !sleeping ? -0.4 - (motion && !focused ? (1 + Math.sin(time * 3 + phase)) * 0.65 : 0.65)
      : activity === "exercise_stretch" && !sleeping ? -2.5
      : activity === "exercise_yoga" && !sleeping ? -1.8 + (index ? 0.3 : -0.3)
      : throwing ? (index === 1 ? (motion ? -2.3 + Math.sin(time * 4 + phase) * 0.55 : -2.2) : -0.3)
      : waiting ? (index === 1 ? -1.15 : -0.35)
      : motion && !sleeping && ["greet", "play"].includes(reaction) && index === 1 ? -1.1 + Math.sin(time * 5 + phase) * 0.3
      : cooling && index === 1 ? -1.9 + chore * 0.22
      : activity === "household_open_shade" || activity === "household_close_shade" ? -2 + chore * 0.32
      : laundry ? (activity === "household_hang" || activity === "household_choose_outfit" ? -1.85 : -1.05) + chore * 0.28
      : tool || activity === "sweep" ? (index === 1 ? -0.97 + chore * 0.22 : -0.18)
      : computing && !sleeping ? computerArm(index, computerMode, motion && !focused, time, phase)
      : mirror && !sleeping ? mirrorArm(index, step, motion && !focused, time, phase)
      : washing && !sleeping ? washArm(index, wash, motion && !focused, time, phase)
      : coffee && coffeeStage === "brew" ? -1 + (motion && !focused ? Math.sin(time * 1.6 + phase + index) * 0.03 : 0)
      : reclined && dozing ? -0.4
      : reclined && !rig.prop && ["sit", "tv"].includes(activity) ? -0.3 + (motion && !focused ? Math.sin(time * 1.4 + phase + index) * 0.03 : 0)
      : helping && !sleeping ? -1.05 + chore * 0.06 * (index ? 1 : -1)
      : (activity === "refill_bowl" || tankChore) && !sleeping ? -1.05 + chore * 0.06 * (index ? 1 : -1)
      : activity === "peek_fridge" && index === 1 && !sleeping ? -1.2 + chore * 0.08
      : warmHands && !sleeping ? -1.1 + chore * 0.04 * (index ? 1 : -1)
      : waking && !sleeping ? -2.4 + chore * 0.12 * (index ? 1 : -1)
      : batteryLook && !sleeping ? -0.95 + chore * 0.05 * (index ? 1 : -1)
      : (reachOut || lookUp) && index === 1 && !sleeping ? (lookUp ? -0.55 + chore * 0.06 : -1.25 + chore * 0.08)
      : rig.prop || activity === "bathe" ? -0.88 + chore * 0.18 * (index ? 1 : -1)
      : activity === "read" && sitting && rig.book?.userData?.seatedReader ? -1.08
      : speaking && index === 1 && activity === "sit" ? -0.74 + nod : ["read", "cook", "play", "drink"].includes(activity) ? -0.65 + (motion && !focused ? Math.sin(time * 2.8 + phase + index) * 0.16 : 0) : 0;
    if (activity === "shared_win") {
      arm.rotation.z = walking ? 0 : (index ? -1 : 1) * (0.48 + (motion && !focused ? Math.sin(time * 12) * 0.31 : 0));
    }
  }
  for (const [index, leaf] of (rig.leaves ?? []).entries()) {
    leaf.mesh.rotation.z = motion && !sleeping
      ? leaf.baseRotZ + Math.sin(time * 2.2 + index * 0.8 + phase) * 0.08
      : leaf.baseRotZ;
  }
  for (const weight of rig.weights ?? []) weight.visible = !walking && activity === "exercise_lift";
  if (rig.book) rig.book.visible = !walking;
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
  if (entry) applyPoseEntry(rig, entry, { sitting, motion: motion && !focused, time, phase, look: turn, nod, furniture, footY: rig.footY ?? null });
}
