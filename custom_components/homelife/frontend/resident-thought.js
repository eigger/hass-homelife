// Derive a small, non-persistent impression from the current simulation snapshot.
export function residentThought(member, mori) {
  if (!member) {
    if (!mori) return null;
    if (Number.isFinite(mori.temperature) && mori.temperature < 19) return "cold";
    if (Number.isFinite(mori.temperature) && mori.temperature > 27) return "hot";
    if (mori.sleepy || mori.activity === "sleep") return "sleepy";
    if (mori.activity === "desk" || mori.activity === "chair") return "reading";
    if (mori.visit) return "visiting";
    return "resting";
  }
  if (member.comfort === "cold") return "cold";
  if (member.comfort === "hot") return "hot";
  const needs = member.needs;
  if (needs && Number.isFinite(needs.energy) && needs.energy < 30) return "sleepy";
  if (needs && Number.isFinite(needs.hunger) && needs.hunger < 40) return "hungry";
  if (needs && Number.isFinite(needs.fun) && needs.fun < 45) return "bored";
  if (member.activity === "sleep") return "sleepy";
  if (member.activity === "read") return "reading";
  if (member.activity === "cook") return "cooking";
  if (member.activity === "play") return "playing";
  if (member.activity === "window") return "window";
  if (member.activity === "tv") return "tv";
  return "resting";
}
