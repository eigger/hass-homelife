// Keep equipment at rest until its user reaches it, and restore it when they leave.
export function updateLeisureEffects(renderer) {
  for (const [id, entry] of renderer.furnitureGroups ?? []) {
    const weights = entry.group?.userData?.floorWeights;
    if (!weights) continue;
    weights.visible = true;
    for (const resident of renderer.residentGroups.values()) {
      if (resident.exerciseId === id && !resident.walk) { weights.visible = false; break; }
    }
  }
}
