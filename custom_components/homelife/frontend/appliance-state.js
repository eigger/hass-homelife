const DOOR_OPEN_STATES = new Set(["on", "open"]);

// What a bound vacuum is doing; mirrors vacuum_phase in appliances.py. Anything else is null.
const VACUUM_PHASES = { cleaning: "cleaning", returning: "returning", docked: "docked", idle: "idle", paused: "idle", error: "error" };
export function vacuumPhase(domain, state) {
  if (domain !== "vacuum") return null;
  return VACUUM_PHASES[String(state ?? "").trim().toLowerCase()] ?? null;
}

// Only a door sensor says the door is open; another entity of the fridge (an express-mode switch) does not.
export function doorOpen(domain, state) {
  return domain === "binary_sensor" && DOOR_OPEN_STATES.has(String(state ?? "").trim().toLowerCase());
}

const LIGHT = {
  running: { color: "#8ff2be", emissive: "#55db98", intensity: 1.1 },
  done: { color: "#ffd27a", emissive: "#ffb23e", intensity: 1.1 },
  idle: { color: "#89949e", emissive: "#000000", intensity: 0 },
};

// Status light, door glass and the load behind it follow the phase of the bound entity.
// A machine without a usable binding is idle: dark light, plain door, no load showing.
export function applyAppliancePhase(target, phase) {
  const light = LIGHT[phase] ?? LIGHT.idle;
  target.ledMat?.color.set(light.color);
  target.ledMat?.emissive.set(light.emissive);
  if (target.ledMat) target.ledMat.emissiveIntensity = light.intensity;
  if (target.glassMat) {
    const running = phase === "running";
    target.glassMat.color.set(running ? "#5d8fb3" : "#283542");
    target.glassMat.emissive.set(running ? "#3e7aa6" : "#000000");
    target.glassMat.emissiveIntensity = running ? 0.6 : 0;
  }
  if (target.load) target.load.visible = phase === "running";
}
