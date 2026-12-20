import { animateHobby } from "./hobby.js";

// Restore equipment when its user leaves; animate only occupied objects.
export function updateLeisureEffects(renderer, time = 0, motion = true) {
  let musicRooms;
  for (const [id, entry] of renderer.furnitureGroups ?? []) {
    const data = entry.group?.userData;
    if (data?.toast || data?.fillCup) {
      let user;
      for (const resident of renderer.residentGroups.values()) {
        if (!resident.walk && resident.furnitureId === id && (resident.filling || resident.mealKind === "toaster")) {
          user = resident;
          break;
        }
      }
      if (data.toast) {
        data.toast.visible = Boolean(user?.group.userData.rig?.prop?.userData.cloth?.visible);
        data.toast.position.y = data.toast.userData.restY + (motion ? Math.max(0, -Math.sin(time * 2)) * 0.105 : 0.06);
      } else {
        data.fillCup.visible = Boolean(user && (!motion || Math.sin(time * 2) <= 0));
        const cup = user?.group.userData.rig?.prop;
        if (cup) cup.visible = !data.fillCup.visible;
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
    if (!data || !(data.tool || data.linen || data.towels || data.hobby || data.trashLid || data.trashLiner || data.organizedShoe || data.turntableDisc || data.floorWeights)) continue;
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
    if (data.tool) for (const part of data.tool) part.visible = !active || (active === "return_tool" && !resident.walk);
    if (data.linen) for (const part of data.linen) part.visible = active !== "collect";
    if (data.towels) for (const towel of data.towels) towel.visible = active === "hang";
    if (data.hobby) animateHobby(data.hobby, active, time, motion);
    if (data.trashLid) data.trashLid.rotation.z = active === "bag" ? -0.7 : 0;
    if (data.trashLiner) data.trashLiner.visible = active !== "bag" || !motion || Math.sin(time * 2) > 0;
    if (data.organizedShoe) data.organizedShoe.position.x = data.shoeRestX + (active === "shoes" && motion ? Math.sin(time * 2) * 0.035 : 0);
    if (data.turntableDisc && active === "music" && motion) data.turntableDisc.rotation.y = time * 3;
    if (data.floorWeights) data.floorWeights.visible = resident?.exerciseId !== id;
  }
  renderer.musicRooms = musicRooms;
}
