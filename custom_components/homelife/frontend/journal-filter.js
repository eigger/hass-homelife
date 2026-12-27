// Include former residents and both participants from retained memories.
export function journalParticipants(journal, memories, moriName) {
  const participants = new Map();
  for (const entry of [...journal, ...memories]) {
    if (entry.resident_id) {
      participants.set(
        entry.resident_id,
        entry.resident_id === "mori" && (!entry.resident_name || entry.resident_name === "Mori") ? moriName : entry.resident_name,
      );
    }
    if (entry.peer_id) {
      const peerName = entry.peer_name || entry.detail;
      participants.set(
        entry.peer_id,
        entry.peer_id === "mori" && (!peerName || peerName === "Mori") ? moriName : peerName,
      );
    }
  }
  return [...participants].filter(([, name]) => Boolean(name)).sort((a, b) => a[1].localeCompare(b[1]));
}

export function matchesParticipant(entry, residentId) {
  return !residentId || entry.resident_id === residentId || entry.peer_id === residentId;
}

// Only recorded moments qualify. Never infer a sighting from a live prop.
const priorities = new Map([
  ["resident_work_learned", 0], ["habit_memory", 0],
  ["memory_first_snow", 0], ["memory_first_music", 0],
  ["memory_first_request", 0], ["memory_first_interaction", 0],
  ["friend_memory", 1], ["memory_stray_friend", 1], ["memory_first_flight", 1], ["memory_ball_help", 1], ["resident_picked_paper", 1],
  ["resident_saw_rainbow", 2], ["resident_saw_bird", 2],
  ["resident_saw_stray", 2], ["resident_saw_fledge", 2], ["resident_saw_parcel", 2], ["resident_saw_paper", 2], ["resident_saw_ball", 2],
  ["resident_work_finished", 3], ["resident_harvested", 3], ["resident_dish_finished", 3],
  ["resident_dish_homegrown", 3], ["resident_dish_own_crop", 3], ["resident_ate_homegrown", 2],
  ["resident_ambition", 0], ["resident_gift", 1], ["memory_gift", 1], ["resident_picture_book", 1],
  ["resident_lesson", 2], ["resident_recital", 2], ["resident_kimjang", 0], ["resident_kimjang_homegrown", 0], ["resident_ate_kimchi", 2], ["resident_pyeongsang", 2],
  ["resident_seollal", 0], ["resident_chuseok", 0], ["resident_yutnori", 1],
  ["resident_dol", 0], ["resident_dol_alone", 0], ["resident_birthday_soup", 0], ["resident_birthday_soup_alone", 0],
  ["resident_birthday_cake", 0], ["resident_birthday_cake_alone", 0], ["resident_tree_trim", 0], ["resident_tree_trim_alone", 0], ["resident_gifts", 0], ["resident_snowman", 0], ["resident_snowman_alone", 0],
  ...["ondol", "fireplace", "fireplace_alone", "azalea", "azalea_alone", "hammock", "hammock_alone", "tent", "tent_alone", "frame", "frame_alone"].map((name) => ["resident_" + name, 2]),
  ...["exhibition", "author", "garden", "chef"].map((name) => ["memory_ambition_" + name, 0]),
]);

function causeKey(entry) {
  if (entry.work_id) return "work:" + entry.work_id;
  if (entry.detail && (entry.event.startsWith("resident_saw_") ||
      entry.event === "resident_picked_paper" || entry.event === "memory_ball_help" ||
      entry.event === "memory_stray_friend" || entry.event === "memory_first_flight")) {
    return "event:" + entry.detail;
  }
  return entry.id ?? JSON.stringify([entry.event, entry.resident_id, entry.peer_id, entry.detail]);
}

export function todayHighlights(room, timeZone) {
  if (!room?.local_date) return [];
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short" });
  const works = new Map((room.apartment?.works ?? []).map(work => [work.id, work]));
  const moments = new Map();
  // Milestones copied to memories must not revive expired journal entries.
  const episodes = (room.memories ?? []).filter(row => row.kind);
  for (const entry of [...(room.journal ?? []), ...episodes]) {
    const at = entry.last_at ?? entry.at;
    const rank = priorities.get(entry.event);
    // Journal timestamps are rounded to tenths of a second.
    if (rank == null || !Number.isFinite(at) || Math.abs(at) > 8.64e12 || at > room.event_time + 0.05 ||
        date.format(at * 1000) !== room.local_date) continue;
    const work = works.get(entry.work_id);
    const priority = work?.first && entry.event === "resident_work_finished" ? -1 : rank;
    const key = causeKey(entry);
    const prev = moments.get(key);
    if (!prev || priority < prev.priority || (priority === prev.priority && at > prev.entry.at)) {
      moments.set(key, { entry: { ...entry, at }, priority });
    }
  }
  return [...moments.values()].sort((a, b) => a.priority - b.priority || b.entry.at - a.entry.at)
    .slice(0, 3).map(item => item.entry);
}
