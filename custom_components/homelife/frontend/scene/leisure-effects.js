import { animateHobby } from "./hobby.js";

// Restore equipment when its user leaves; animate only occupied objects.
export function updateLeisureEffects(renderer, time = 0, motion = true) {
  let musicRooms;
  for (const [id, entry] of renderer.furnitureGroups ?? []) {
    const data = entry.group?.userData;
    if (!data || !(data.hobby || data.trashLid || data.trashLiner || data.organizedShoe || data.turntableDisc || data.floorWeights)) continue;
    let resident = null;
    for (const candidate of renderer.residentGroups.values()) {
      if (!candidate.walk && (candidate.householdId === id || candidate.exerciseId === id)) {
        resident = candidate;
        break;
      }
    }
    const active = resident?.householdId === id ? resident.householdStep : null;
    if (motion && (active === "piano" || active === "guitar") && resident.currentRoomId) {
      (musicRooms ??= new Set()).add(resident.currentRoomId);
    }
    if (data.hobby) animateHobby(data.hobby, active, time, motion);
    if (data.trashLid) data.trashLid.rotation.z = active === "bag" ? -0.7 : 0;
    if (data.trashLiner) data.trashLiner.visible = active !== "bag" || !motion || Math.sin(time * 2) > 0;
    if (data.organizedShoe) data.organizedShoe.position.x = data.shoeRestX + (active === "shoes" && motion ? Math.sin(time * 2) * 0.035 : 0);
    if (data.turntableDisc && active === "music" && motion) data.turntableDisc.rotation.y = time * 3;
    if (data.floorWeights) data.floorWeights.visible = resident?.exerciseId !== id;
  }
  renderer.musicRooms = musicRooms;
}
