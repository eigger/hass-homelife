// Derive a small, non-persistent impression from the current simulation snapshot.
export function residentThought(member) {
  const reaction = member?.player?.reaction;
  if (reaction === "sleepy" || reaction === "reading") return reaction;
  if (["greet", "play", "pet_cat", "pet_dog", "pet_fox", "pet_play"].includes(reaction)) return `interaction_${reaction}`;
  if (!member) return null;
  if (member.comfort === "cold") return "cold";
  if (member.comfort === "hot") return "hot";
  const needs = member.needs;
  if (needs && Number.isFinite(needs.energy) && needs.energy < 30) return "sleepy";
  if (needs && Number.isFinite(needs.hunger) && needs.hunger < 40) return "hungry";
  if (needs && Number.isFinite(needs.fun) && needs.fun < 45) return "bored";
  if (member.activity === "sleep" || member.activity === "nap") return "sleepy";
  if (member.activity === "snack") return "snack";
  if (member.activity === "read") return "reading";
  if (member.activity === "cook") return "cooking";
  if (member.activity === "play") return "playing";
  if (member.activity === "window") return "window";
  if (member.activity === "tv") return "tv";
  if (member.activity === "music") return "music";
  if (member.activity === "vacuum") return "vacuum";
  if (member.activity === "airflow") return "airflow";
  if (member.activity === "fresh_air") return "fresh_air";
  if (member.activity === "social") return "social";
  return "resting";
}

export function localizedHabit(copy, activity) {
  return copy[`habit_${activity}`] ?? copy[`act_${activity}`] ?? copy.liveResidentUnknown;
}
