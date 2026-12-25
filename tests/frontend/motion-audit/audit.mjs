// Play one scene from before it starts to after it was interrupted, and report what is wrong.
//
// idle -> the plan changes: the way there -> two cycles (with the house drawn again and a greeting
// on top) -> something else -> back, broken off a third and four fifths into a cycle -> reduced motion.
import * as C from "./checks.mjs";
import { createStage, FRAME } from "./stage.mjs";

// Activities whose feet travel on purpose: no slide is measured.
export const TRAVELS = new Set(["exercise_walk", "exercise_run", "dance_together"]);
// Activities that leave the ground on purpose. Every flight is at most 0.6 s and ends on the floor.
export const JUMPS = new Set(["welcome_home"]);
// Activities behind a closed booth or screen: the body is not drawn there (characters.js).
export const HIDES = new Set(["shower", "toilet"]);
// Pieces one stands on or in: the body is meant to be within their outline.
export const STOOD_ON = new Set(["treadmill", "cat_tree", "scratching_post", "cardboard_box", "pet_bed", "dog_cushion",
  "bathtub", "shower_booth", "toilet", "charging_station", "electric_blanket"]);
// Pieces with something above what one sits on: the rim of a tub, the quilt of a warm floor nook.
export const COVERED = new Set(["bathtub", "ondol_nook"]);
// Shared steps in which two bodies are meant to touch.
export const CONTACT = new Set(["gift_hug"]);
// One cycle of work, and how often the geometry is measured (every tenth frame).
export const CYCLE = 8;
const EVERY = 10;

export function audit(scene, kind, { tamper = null, cycle = CYCLE } = {}) {
  const stage = createStage(scene, kind), rest = createStage(scene, kind);
  const found = new Map(), where = new Map();
  const note = (check, value, role = 0) => {
    const key = `${check}${role ? "@partner" : ""}`;
    const rounded = Math.round(value * 1000) / 1000;
    if (!(rounded <= found.get(key))) where.set(key, `${phase}, ${(frame * FRAME).toFixed(2)} s`);
    found.set(key, Math.max(found.get(key) ?? 0, rounded));
  };
  stage.plan(false);
  rest.plan(false);
  const pieces = C.scenery(stage.ctx);
  const tracks = scene.actors.map(() => ({ before: null, air: 0, slide: C.slideTracker(), rest: null }));
  let frame = 0, phase = "idle";

  // The layer on top of the action: what the gestures turn after the pose is made.
  const express = stage.ctx._express.bind(stage.ctx);
  stage.ctx._express = (id, info, now, motion) => {
    const rig = info.group.userData.rig;
    const role = id === "p" ? 0 : 1, track = tracks[role];
    const action = C.joints(rig);
    express(id, info, now, motion);
    tamper?.(info, { phase, frame, stage, layer: true });
    if (track.rest && motion && stage.busy && !info.walk && !info.arrivalPose && !info.seatMove) {
      for (const { by } of C.stackedJoints(rig, track.rest, action, C.joints(rig))) note("stacked", by, role);
    }
  };

  const measure = (motion) => {
    const geometry = frame % EVERY === 0 || !motion;
    stage.infos().forEach((info, role) => {
      const track = tracks[role];
      if (!info) { track.before = null; return; }
      tamper?.(info, { phase, frame, stage });
      // A body that is gone, or placed by a number that is none, passes every other check.
      if (!info.group.visible) { if (!HIDES.has(scene.keys[0])) note("hidden", 1, role); track.before = null; return; }
      if (!C.finite(info)) { note("broken", 1, role); track.before = null; return; }
      info.group.updateMatrixWorld(true);
      const { rig } = C.anatomy(info);
      const stool = Boolean(rig.stool && C.shown(rig.stool));
      // A person stands on a footstool; Mori and the robot sit on what is put under them.
      const lying = info.sleeping && !info.walk, seated = (info.sitting || (stool && !rig.knees?.length)) && !info.walk;
      // Getting on or off something, as against walking across the room.
      const climbing = Boolean(info.arrivalPose || info.seatMove || info.stepDown || info.departPose || info.appearing != null);
      const onTheWay = Boolean(info.walk) || climbing;
      const tag = motion ? "" : "-still";
      // One frame's jump, and the feet, are looked at every frame.
      const now = C.trace(info);
      if (motion && track.before) {
        const pop = C.popOf(track.before, now);
        if (pop > C.LIMITS.pop) note("pop", pop, role);
      }
      track.before = motion ? now : null;
      // What carries the body stands itself, whatever the body does on it.
      if (!info.walk && geometry) {
        const gap = C.standGap(info, pieces);
        if (gap > C.LIMITS.float) note(`float-stand${tag}`, gap, role);
        if (gap < -C.LIMITS.sink) note(`sink-stand${tag}`, -gap, role);
      }
      // Walking, the lower foot is down. Getting on or off, a foot or the seat carries the body,
      // and no foot goes into what it stands on.
      if (onTheWay && info.appearing == null && !JUMPS.has(scene.keys[0]) && (C.quickFeet(info) || geometry)) {
        const feet = C.footGap(info, pieces);
        const off = climbing ? Math.min(feet, C.seatGap(info, pieces, false)) : feet;
        const way = climbing ? "move" : "walk";
        // Mori and the robot, without knees, hop along by design.
        const hops = !climbing && !info.group.userData.rig?.knees?.length && !info.group.userData.rig?.pet;
        if (off > (hops ? C.LIMITS.hop : C.LIMITS.float)) note(`float-${way}${tag}`, off, role);
        if (feet < -C.LIMITS.sink) note(`sink-${way}${tag}`, -feet, role);
      }
      const upright = !onTheWay && !lying && !seated;
      if (upright && (C.quickFeet(info) || geometry)) {
        const gap = C.footGap(info, pieces);
        if (gap > C.LIMITS.float) {
          track.air += FRAME * (C.quickFeet(info) ? 1 : EVERY);
          const jumps = JUMPS.has(scene.keys[0]);
          if (!jumps || !motion) note(`float${tag}`, gap, role);
          else if (track.air > C.LIMITS.airtime) note("airtime", track.air, role);
        } else track.air = 0;
        if (gap < -C.LIMITS.sink) note(`sink${tag}`, -gap, role);
      }
      if (upright) {
        if (motion && stage.busy && !TRAVELS.has(scene.keys[0])) {
          const slid = track.slide.step(info, pieces);
          if (slid > C.LIMITS.slide) note("slide", slid, role);
        }
      } else {
        track.slide.reset();
        track.air = 0;
      }
      if (!geometry) return;
      if (!onTheWay && (lying || seated)) {
        const at = stage.world.furniture.find((item) => item.id === (info.furnitureId ?? info.nearbyId));
        const gap = C.seatGap(info, pieces, lying, COVERED.has(at?.kind));
        if (gap > C.LIMITS.float) note(`float${tag}`, gap, role);
        if (gap < -C.LIMITS.sink) note(`sink${tag}`, -gap, role);
      }
      const loose = C.propGap(info, pieces);
      if (loose > 0) note(`prop${tag}`, loose, role);
      const inside = C.selfDepth(info);
      if (inside > 0) note(`self${tag}`, inside, role);
      // The piece one is on, or getting onto, is judged by seat-clearance.test.mjs.
      // Getting off, the plan already names another place: the piece is the one still being left.
      if (info.furnitureId && !info.walk) track.piece = info.furnitureId;
      const own = info.furnitureId ?? info.nearbyId;
      const kindOf = stage.world.furniture.find((item) => item.id === own)?.kind;
      // Walking goes round every piece; only one that is stood on may be walked into.
      const onIt = lying || seated || climbing || STOOD_ON.has(kindOf)
        ? stage.ctx.furnitureGroups.get(climbing ? track.piece ?? own : own)?.group : null;
      const deep = C.solidDepth(info, pieces, onIt);
      if (deep > C.LIMITS.solid) note(`solid${info.walk ? "-walk" : ""}${tag}`, deep, role);
    });
    const [one, two] = stage.infos();
    if (geometry && one?.group.visible && two?.group.visible && !scene.keys.some((key) => CONTACT.has(key.replace("shared_", "")))) {
      const deep = C.overlapDepth(one, two);
      if (deep > 0) note("overlap", deep);
    }
  };

  const run = (seconds, motion = true) => {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) {
      frame++;
      stage.step(motion);
      rest.step(motion);
      measure(motion);
    }
  };
  // Until everybody has arrived, at least a moment.
  const arrive = () => {
    let frames = 0;
    do { run(0.5); frames += 30; } while (stage.moving() && frames < 900);
    if (stage.moving()) note("stuck", 1);
  };

  run(1);
  tracks.forEach((track, role) => { track.rest = stage.infos()[role] && C.joints(stage.infos()[role].group.userData.rig); });
  const home = C.arrangement(pieces, C.scenery(rest.ctx));

  phase = "approach";
  stage.plan(true);
  arrive();

  phase = "work";
  run(cycle);
  stage.redraw();
  run(cycle / 2);
  // The same moment drawn twice stands still.
  stage.infos().forEach((info, role) => {
    if (!info) return;
    stage.again();
    const first = C.joints(info.group.userData.rig);
    stage.again();
    const moved = C.jointDiff(first, C.joints(info.group.userData.rig));
    if (moved > C.LIMITS.accumulate) note("accumulate", moved, role);
  });
  // A greeting on top of the work.
  phase = "greet";
  stage.plan(true, { player: { reaction: "greet" } });
  run(1.5);
  stage.plan(true);
  run(cycle / 2);

  const leave = (moment) => {
    phase = `leave-${moment}`;
    stage.plan(false);
    arrive();
    run(2);
    stage.infos().forEach((info, role) => {
      const clean = rest.infos()[role];
      if (!info || !clean) return;
      const off = C.jointDiff(C.joints(info.group.userData.rig), C.joints(clean.group.userData.rig));
      if (off > C.LIMITS.leftover) note("leftover-pose", off, role);
      const a = C.traits(info), b = C.traits(clean);
      if (a.parts !== b.parts) note("leftover-thing", Math.abs(a.parts - b.parts), role);
      const lean = Math.max(Math.abs(a.lean - b.lean), Math.abs(a.sway - b.sway), Math.abs(a.size - b.size));
      if (lean > C.LIMITS.leftover) note("leftover-pose", lean, role);
    });
    const moved = C.displaced(home);
    if (moved > C.LIMITS.leftover) note("leftover-piece", moved);
    const more = Math.abs(C.houseDrawn(stage.ctx) - C.houseDrawn(rest.ctx));
    if (more) note("leftover-effect", more);
  };
  leave(1);
  for (const [i, part] of [0.35, 0.8].entries()) {
    phase = "approach";
    stage.plan(true);
    arrive();
    phase = "work";
    run(cycle * part);
    leave(i + 2);
  }

  phase = "still";
  stage.plan(true);
  arrive();
  run(FRAME, false);
  stage.dispose();
  rest.dispose();
  return { found, where };
}
