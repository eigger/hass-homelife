export function residentOutfit(member) {
  if (!member.kind?.startsWith("person_")) return null;
  if (member.in_yard && member.activity === "play" && member.yard_step === "rain_walk") return "raincoat";
  if (member.in_yard && member.activity === "play" && /^snow_(throw|dodge)$/.test(member.yard_step ?? "")) return "coat";
  // For the whole holiday or first birthday, also on a cold day.
  if (/^(seollal|chuseok|holiday|yut|dol)_/.test(member.shared_step ?? "")) return "hanbok";
  if (/^snow_/.test(member.shared_step ?? "")) return "coat";
  if (member.activity === "cook") return "apron";
  if (member.activity === "sleep" || member.activity === "nap") return "pajamas";
  return member.comfort === "cold" || member.discomfort?.cold?.active === true ? "coat" : null;
}

// What a resident does with no furniture (CHOICE-05), while nothing else took its place. The server
// leaves it on a talk with a friend: walking and sitting go on through one, the rest wait.
export function idleStep(member) {
  const step = member?.idle_step;
  if (!step || member.activity !== "rest" || member.furniture_id || member.opening_id || member.event_id
      || member.shared_step || member.pet_step || member.listening_to || member.sun_spot || member.coping) return null;
  return member.social_peer_id && !["stroll", "floor_sit"].includes(step) ? null : step;
}

// Compare only fields that affect the 3D character; needs and names belong to the HUD.
export function residentVisual(member) {
  return {
    pose: JSON.stringify([member.kind, member.color, residentOutfit(member), member.activity, Boolean(member.in_yard), member.in_yard && member.yard_step, member.in_yard && member.yard_peer_id, member.activity === "create" && [member.project?.goal?.kind, member.project?.goal?.stage], member.furniture_kind, member.computer_mode ?? null, member.game_screen ?? null, member.coffee_stage ?? null, member.mirror_step ?? null, member.wash_step ?? null, member.shower_step ?? null, member.toilet_step ?? null, member.pet_bed_step ?? null, member.cat_tree_step ?? null, member.cat_prop_step ?? null, member.pet_care_step ?? null, member.exercise_step ?? null, member.household_step ?? null, member.music?.step ?? null, member.music?.level ?? null, member.listening_to ?? null, member.meal_kind ?? null, member.shared_step ?? null, member.shared_id ?? null, member.tv_id ?? null, member.dance_peer_id ?? null, member.pet_step ?? null, member.pet_partner_id ?? null, member.ball_step ?? null, member.calendar_step ?? null, idleStep(member), member.coping?.kind === "blanket", Boolean(member.sun_spot)]),
    location: JSON.stringify([member.current_room_id, member.x, member.y, member.furniture_id, member.seat_index ?? null, member.opening_id ?? null, member.sun_spot?.yaw ?? null]),
  };
}

export function planResidentUpdates(previous, residents) {
  const next = new Map();
  const changes = [];
  for (const member of residents) {
    const visual = residentVisual(member);
    next.set(member.id, visual);
    const old = previous.get(member.id);
    if (!old || old.pose !== visual.pose) changes.push({ id: member.id, kind: "rebuild" });
    else if (old.location !== visual.location) changes.push({ id: member.id, kind: "move" });
  }
  for (const id of previous.keys()) if (!next.has(id)) changes.push({ id, kind: "remove" });
  return { next, changes };
}
