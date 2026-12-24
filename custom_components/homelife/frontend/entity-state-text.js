// What a linked object's state reads as, for the panel and the card alike.
function petText(copy, binding) {
  const { pet, state } = binding;
  if (state !== "ok") return copy[state === "unavailable" ? "unavailable" : "petUnknown"];
  return copy[`${pet.kind}_${pet.status}`] ?? copy.petUnknown;
}

function energyText(copy, kind, binding) {
  const { energy, state } = binding;
  const fill = (key, value) => copy[key].replace("{value}", value);
  if (state !== "ok") return copy[state === "stale" ? "energyStale" : state === "unavailable" ? "unavailable" : "energyUnknown"];
  if (kind === "ev_charger") {
    const parts = [copy["charge_" + energy.charge] ?? copy.charge_unknown];
    if (energy.battery != null) parts.push(fill("energyBattery", energy.battery));
    return parts.join(" · ");
  }
  return fill("flow_" + energy.flow, Math.abs(energy.watts).toLocaleString());
}

export function entityStateText(copy, binding) {
  if (!binding) return "";
  const raw = binding.state;
  if (binding.pet) return petText(copy, binding);
  if (binding.water) {
    if (binding.state === "ok") return copy[`water_${binding.water.status}`];
    return copy[binding.state === "unavailable" ? "unavailable" : "waterUnknown"];
  }
  if (binding.energy) {
    const kind = "charge" in binding.energy ? "ev_charger" : "power";
    return energyText(copy, kind, binding);
  }
  // A to-do list is shown as the notes on the board, never as its count or items.
  if (binding.domain === "todo" && raw === "ok") return copy.memoNotes.replace("{count}", String(binding.memo_notes));
  const stateText = copy[raw] ?? raw;
  if (binding.domain === "climate" && Number.isFinite(binding.current_temperature)) {
    const unit = binding.unit || "";
    return `${stateText} · ${binding.current_temperature}${unit}`;
  }
  // A thermometer's reading that is too old to show is said to be outdated.
  if (binding.reading?.stale) return `${stateText} (${copy.readingStale ?? "outdated"})`;
  return binding.unit && !["unavailable", "unknown"].includes(raw)
    ? `${stateText} ${binding.unit}`
    : stateText;
}
