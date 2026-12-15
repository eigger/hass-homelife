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
