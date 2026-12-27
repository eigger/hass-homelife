import * as THREE from "../vendor/three.module.min.js";
import { resetStation, workTime } from "./work-motion.js";
import { animateHobby } from "./hobby.js";
import { animatePastime, sharedPastimeStep } from "./pastimes.js";
import { animateParty, partySinging } from "./party.js";
import { animateTreat } from "./treats.js";
import { animateKimjang } from "./kimjang.js";
import { animatePyeongsang } from "./pyeongsang.js";
import { animateHolidayTable } from "./holiday.js";
import { animateYut } from "./yutnori.js";
import { animateFloorTable } from "./floor-table.js";
import { animateDolTable } from "./birthday.js";
import { animateChristmasTree, animateGiftBoxes } from "./christmas.js";
import { animateSnowman } from "./snowman.js";
import { animateFireplace, animateOndolNook } from "./warm-seats.js";
import { animateAzalea, animateHammock } from "./mild-seats.js";
import { animatePhotoFrame, animatePlayTent } from "./camp-photo.js";
import { animateJangdok } from "./jangdok.js";
import { animateUpkeep } from "./upkeep.js";
import { choreTime, feedLevel } from "./chore-motion.js";
import { cleaningTool } from "./floor-care.js";
import { tickBoard } from "./board-game.js";
import { POSES, beatAt, poseKeyOf } from "./pose-table.js";

export function updateTap(renderer, id, data, time, motion) {
  for (const resident of renderer.residentGroups.values()) {
    if (resident.walk || resident.furnitureId !== id) continue;
    const washing = resident.activity === "wash" && resident.washStep !== "dry";
    if (!washing && !(resident.activity === "toilet" && resident.toiletStep === "hands")) continue;
    if (washing && data.contacts?.basin && (resident.washStep === "teeth" || resident.washStep === "face")) {
      const t = workTime(time, resident.idlePhase);
      data.setRunning(!motion || (resident.washStep === "teeth" ? t >= 4 : t < 1 || (t > 3 && t < 3.9)));
      return;
    }
    const cycle = POSES[poseKeyOf(resident.activity, resident)]?.cycle;
    if (cycle && (!motion || beatAt(cycle, time, resident.idlePhase).name !== "hold")) {
      data.setRunning(true);
      return;
    }
  }
  data.setRunning(false);
}

// A pour or a row of towels stays complete across repeated beats until the user leaves.
function workProgress(data, resident, activity, use, time, motion) {
  const worker = resident ? resident.group?.userData?.pick?.id ?? true : null;
  if (data.worker !== worker || resident?.walk) {
    data.worker = worker;
    data.workProgress = 0;
  }
  if (!resident || resident.walk) return 0;
  if (!motion) return 1;
  // Clay people pour while the food really falls (chore-motion.js).
  if (resident.group?.userData?.rig?.prop?.userData.chore === "feed") {
    return data.workProgress = Math.max(data.workProgress, feedLevel(choreTime(time, resident.idlePhase)));
  }
  const beat = beatAt(POSES[activity].cycle, time, resident.idlePhase);
  if (beat.name === use) data.workProgress = Math.max(data.workProgress, beat.u);
  else if (beat.name === "settle" && data.workProgress > 0) data.workProgress = 1;
  return data.workProgress;
}

// Whether somebody has the object's cloth or dustbin: at another piece of furniture, or on the way back.
function lentOut(renderer, id) {
  for (const resident of renderer.residentGroups.values()) {
    if (resident.householdSource === id || (resident.householdStep === "return_cloth" && resident.householdId === id)) return true;
  }
  return false;
}

const rim = new THREE.Vector3();

// Restore equipment when its user leaves; animate only occupied objects.
export function updateLeisureEffects(renderer, time = 0, motion = true, still = false) {
  let musicRooms;
  for (const [id, entry] of renderer.furnitureGroups ?? []) {
    const data = entry.group?.userData;
    const working = data?.working;
    if (working) data.working = false;
    else if (data?.contacts) resetStation(data);
    if (data?.setRunning) updateTap(renderer, id, data, time, motion);
    if (data?.setLevel) {
      let feeder = null;
      for (const candidate of renderer.residentGroups.values()) {
        if (candidate.furnitureId === id && candidate.activity === "refill_bowl") {
          feeder = candidate;
          break;
        }
      }
      if (feeder || data.worker) {
        const progress = workProgress(data, feeder, "refill_bowl", "pour", time, motion);
        data.setLevel((data.bowlLevel ?? 1) * (feeder ? progress : 1));
      }
    }
    if ((!working && data?.toast) || data?.waterStream) {
      let user;
      for (const resident of renderer.residentGroups.values()) {
        if (!resident.walk && resident.furnitureId === id && (resident.filling || resident.mealKind === "toaster")) {
          user = resident;
          break;
        }
      }
      if (data.toast) {
        // Begun and not yet on the plate, the bread is still in the toaster.
        const bowl = user?.group.userData.rig?.prop?.userData;
        data.toast.visible = Boolean(bowl?.cloth?.visible || (bowl?.since != null && !bowl.served && !bowl.handFood.visible));
        data.toast.position.y = data.toast.userData.restY + (motion ? Math.max(0, -Math.sin(time * 2)) * 0.105 : 0.06);
      } else {
        const stream = data.waterStream;
        const cup = user?.group.userData.rig?.prop;
        stream.visible = false;
        if (cup?.visible && cup.userData.receiving) {
          cup.localToWorld(rim.set(0, cup.userData.contacts.rim[1], 0));
          stream.parent.worldToLocal(rim).sub(stream.position);
          stream.visible = Math.hypot(rim.x, rim.z) < 0.035 && rim.y < 0 && rim.y > -0.15;
          if (stream.visible) stream.scale.y = -rim.y + 0.005;
        }
      }
    }
    if (data?.game || data?.pawns) {
      const players = [...renderer.residentGroups.values()].filter(r => !r.walk && r.sharedStep &&
        (data.game ? r.gameScreen === id : r.furnitureId === id));
      if (data.game) {
        data.game.visible = players.length > 0;
        const ball = data.game.children.at(-1);
        ball.position.x = motion ? Math.sin(time * 3) * 0.3 : 0;
        ball.position.y = 0.64 + (motion ? Math.sin(time * 5) * 0.14 : 0);
      } else {
        const board = data.contacts?.board;
        if (board) {
          // Whoever packs the game here, also on the way to the seat, and the partner even if that one
          // still shows the step before (a selected resident). Only clay people have the hands.
          let seats = 0;
          const seat = (r) => r?.furnitureId === id && r.group?.userData.rig?.spine ? 1 << (r.seatIndex ? 1 : 0) : 0;
          for (const r of renderer.residentGroups.values()) {
            if (r.sharedStep === "clear" && seat(r)) seats |= seat(r) | seat(renderer.residentGroups.get(r.sharedPeer));
          }
          tickBoard(board, seats, time, motion);
          if (board.packing) continue;
        }
        const turn = players.length === 2 ? players.find(r => r.sharedStep === "move")?.seatIndex : null;
        const finished = players.length === 2 && players.some(r => r.sharedStep === "win");
        data.pawns.forEach((pawn, index) => {
          const moving = turn === index;
          const progress = moving && motion ? (1 - Math.cos(time * 2)) / 2
            : finished || moving || turn > index ? 1 : 0;
          pawn.position.x = pawn.position.z * (2 - 2 * progress);
        });
      }
    }
    if (data?.kimjang) {
      const users = data.kimjang.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && (info.sharedStep || info.mealKind)) users.push(info);
      }
      animateKimjang(data.kimjang, id, users, renderer.residentGroups.values(), time, motion);
      continue;
    }
    if (data?.pyeongsang) {
      const users = data.pyeongsang.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      animatePyeongsang(data.pyeongsang, users, time, motion);
      continue;
    }
    if (data?.holiday) {
      const users = data.holiday.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      animateHolidayTable(data.holiday, users, time, motion);
      continue;
    }
    if (data?.yut) {
      const users = data.yut.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      animateYut(data.yut, users, time, motion);
      continue;
    }
    if (data?.floorTable) {
      const users = data.floorTable.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      animateFloorTable(data.floorTable, users, time, motion);
      continue;
    }
    if (data?.birthday) {
      const users = data.birthday.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      animateDolTable(data.birthday, users, time, motion);
      continue;
    }
    if (data?.christmasTree) {
      const users = data.christmasTree.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      animateChristmasTree(data.christmasTree, users, time, motion);
      continue;
    }
    if (data?.snowman) {
      const users = data.snowman.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      animateSnowman(entry.group, users, time, motion, still);
      continue;
    }
    if (data?.gifts) {
      const users = data.gifts.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      animateGiftBoxes(data.gifts, users, time, motion);
      continue;
    }
    const comfort = data?.ondol ?? data?.fire ?? data?.azalea ?? data?.hammock ?? data?.tent ?? data?.frame;
    if (comfort) {
      const users = comfort.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && info.furnitureId === id && info.sharedStep) users.push(info);
      }
      if (data.ondol) animateOndolNook(comfort, users, time, motion);
      else if (data.fire) animateFireplace(comfort, users, time, motion);
      else if (data.azalea) animateAzalea(comfort, users, time, motion);
      else if (data.tent) animatePlayTent(comfort, users, time, motion);
      else if (data.frame) animatePhotoFrame(comfort, users);
      else animateHammock(comfort, entry.group, users, time, motion, still);
      continue;
    }
    if (data?.jangdok) {
      let user = null;
      for (const info of renderer.residentGroups.values()) if (info.householdId === id) { user = info; break; }
      animateJangdok(data.jangdok, user, time, motion);
      continue;
    }
    if (data?.party) {
      const users = data.party.users ??= [];
      users.length = 0;
      for (const info of renderer.residentGroups.values()) {
        if (!info.walk && (info.householdId === id || (info.sharedStep && info.furnitureId === id))) users.push(info);
      }
      animateParty(data.party, users, time, motion);
      if (motion && partySinging(data.party, users)) (musicRooms ??= new Set()).add(users[0].currentRoomId);
      continue;
    }
    if (!data || !(data.tool || data.linen || data.towels || data.hobby || data.pastime || data.treat || data.upkeep || data.robotVacuum?.flap || data.trashLid || data.trashLiner || data.organizedShoe || data.turntableDisc || data.floorWeights)) continue;
    let resident = null;
    for (const candidate of renderer.residentGroups.values()) {
      if ((!candidate.walk || (data.tool && candidate.householdStep !== "take_tool")) && (candidate.householdId === id || candidate.exerciseId === id)) {
        resident = candidate;
        break;
      }
    }
    const active = resident?.householdId === id ? resident.householdStep : null;
    if (motion && (active === "piano" || active === "guitar") && resident.currentRoomId) {
      (musicRooms ??= new Set()).add(resident.currentRoomId);
    }
    if (data.tool) {
      const tool = cleaningTool(renderer.spacesById?.get(entry.roomId)?.kind);
      const hung = !active || (active === "return_tool" && !resident.walk);
      for (const part of data.tool) part.visible = hung && part.name === tool;
    }
    if (data.linen) {
      // Clay people lift it out by hand; then it is in their arms.
      const lifted = active === "collect" ? resident.group?.userData.rig?.prop?.userData : null;
      const left = active !== "collect" || (lifted?.chore === "collect" && !lifted.taken);
      for (const part of data.linen) part.visible = left;
    }
    if (data.towels) {
      const progress = workProgress(data, active === "hang" ? resident : null, "household_hang", "hang", time, motion);
      const rack = data.contacts?.rack;
      const count = active === "hang" && rack?.worker != null ? rack.hung : Math.round(progress * data.towels.length);
      for (let i = 0; i < data.towels.length; i++) data.towels[i].visible = i < count;
    }
    if (data.hobby) animateHobby(data.hobby, active, time, motion);
    if (data.pastime) animatePastime(data.pastime, active ?? sharedPastimeStep(data.pastime, id, renderer.residentGroups.values()), time, motion);
    if (data.treat) animateTreat(data.treat, active, time, motion);
    if (data.upkeep) animateUpkeep(data.upkeep, active, Boolean(data.upkeep.cloth) && lentOut(renderer, id), time, motion);
    // The flap stays up while the dustbin is out.
    if (data.robotVacuum?.flap) data.robotVacuum.flap.rotation.x = ["take_dustbin", "empty_dustbin"].includes(active) || lentOut(renderer, id) ? -1.9 : 0;
    if (data.trashLid) data.trashLid.rotation.z = active === "bag" || active === "empty_dustbin" ? -0.7 : 0;
    if (data.trashLiner) data.trashLiner.visible = active !== "bag" || !motion || Math.sin(time * 2) > 0;
    // The pair on the floor is the one being put on.
    if (data.organizedShoe) {
      const worn = active === "shoes" && resident.group?.userData.rig?.prop?.userData.chore === "shoes";
      data.organizedShoe.visible = !worn;
      if (data.pairedShoe) data.pairedShoe.visible = !worn;
    }
    if (data.organizedShoe) data.organizedShoe.position.x = data.shoeRestX + (active === "shoes" && motion ? Math.sin(time * 2) * 0.035 : 0);
    if (data.turntableDisc && active === "music" && motion) data.turntableDisc.rotation.y = time * 3;
    if (data.floorWeights) data.floorWeights.visible = resident?.exerciseId !== id;
  }
  renderer.musicRooms = musicRooms;
}
