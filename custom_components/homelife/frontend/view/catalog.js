
export const sides = ["north", "east", "south", "west"];

export const TOGGLEABLE_DOMAINS = new Set([
  "light",
  "switch",
  "fan",
  "humidifier",
  "media_player",
  "cover",
  "lock",
]);

export const RESIDENT_COLORS = ["#6c92b8", "#d57a62", "#98bd5e", "#e5a365", "#8a72a8", "#5ea49c", "#ffffff"];

// The indoor kinds of room, as the split form lists them (room_kinds.py).
export const INDOOR_KINDS = ["kitchen", "living", "bedroom", "bathroom", "hallway", "entrance", "utility", "study"];

export function roomNameKind(space) {
  return space.id === "home" && space.kind === "bedroom" ? "living" : space.kind;
}

/** What the kind field of a room shows: a first room with a name of its own shows what it is saved as. */
export function chosenKind(space) {
  return space.name ? space.kind : roomNameKind(space);
}

export function options(select, items, preferred) {
  const desired = preferred ?? select.value;
  const sig = JSON.stringify(items);
  if (sig !== select.dataset.items) {
    select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
    select.dataset.items = sig;
    if (items.some(([value]) => value === desired)) select.value = desired;
  } else if (preferred !== undefined && select.value !== desired) {
    select.value = desired;
  }
}
