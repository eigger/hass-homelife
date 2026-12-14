export function lightingEntityType(entityId, copy) {
  return copy[entityId.startsWith("switch.") ? "switchEntity" : "lightEntity"];
}
