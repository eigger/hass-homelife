// Small original line icons used by the diorama controls and resident portraits.
const paths = {
  drop: '<path d="M12 3C9 8 5 11 5 14a7 7 0 0 0 14 0c0-3-4-6-7-11ZM9 14q0 3 3 3"/>',
  bowl: '<path d="M3 12h18q-1 8-9 8t-9-8ZM6 12a3 3 0 0 1 3-4 3 3 0 0 1 6 0 3 3 0 0 1 3 4"/>',
  shirt: '<path d="m8 4-6 4 3 5 2-1v8h10v-8l2 1 3-5-6-4q-4 6-8 0Z"/>',
  pot: '<path d="M5 10v7q0 3 3 3h8q3 0 3-3v-7M2 10h20M9 7q-2-2 0-4m6 4q-2-2 0-4"/>',
  cup: '<path d="M4 7h12v6a6 6 0 0 1-12 0ZM16 8h2a3 3 0 0 1 0 6h-2M3 21h16"/>',
  display: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
  camera: '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/>',
  note: '<path d="M9 17V5l11-2v12M9 9l11-2"/><ellipse cx="6" cy="17" rx="3" ry="2.5"/><ellipse cx="17" cy="15" rx="3" ry="2.5"/>',
  moon: '<path d="M19 16A9 9 0 0 1 8 4a9 9 0 1 0 11 12Z"/>',
  spark: '<path d="m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z"/>',
  person: '<circle cx="12" cy="8" r="3.2"/><path d="M5.5 20c.3-4 2.7-6.2 6.5-6.2s6.2 2.2 6.5 6.2"/>',
  cat: '<path d="M5 10 6 4l4 3h4l4-3 1 6v3c0 4-3 6-7 6s-7-2-7-6z"/><path d="M9 13h.1m5.8 0h.1M11 16h2"/>',
  dog: '<path d="M7 8 4 6 3 12l3 1m11-5 3-2 1 6-3 1M6 9c0-3 2.5-5 6-5s6 2 6 5v4c0 4-2.5 6-6 6s-6-2-6-6z"/><path d="M9 12h.1m5.8 0h.1M11 15h2"/>',
  fox: '<path d="M4.5 5 9 8.5h6L19.5 5l-.5 7.5L12 19 5 12.5z"/><path d="M9.5 12h.1m4.8 0h.1M11.3 15.5h1.4"/>',
  robot: '<rect x="5" y="6" width="14" height="13" rx="3"/><path d="M12 3v3M8 11h.1m7.8 0h.1M9 15h6"/>',
  mori: '<path d="M12 9V5m0 2C9 7 8 5 8 3c3 0 4 1 4 4Zm0 0c3 0 4-2 4-4-3 0-4 1-4 4Z"/><circle cx="12" cy="15" r="6"/><path d="M9.5 14h.1m4.8 0h.1M11 17h2"/>',
  zoomIn: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5M10 7v6M7 10h6"/>',
  zoomOut: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5M7 10h6"/>',
  viewSettings: '<path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  panForward: '<path d="M12 19V5m-5 5 5-5 5 5"/>',
  panBack: '<path d="M12 5v14m-5-5 5 5 5-5"/>',
  panLeft: '<path d="M19 12H5m5-5-5 5 5 5"/>',
  panRight: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  rotateLeft: '<path d="M4 10a8 8 0 1 1 1 7m-1-12v5h5"/>',
  rotateRight: '<path d="M20 10a8 8 0 1 0-1 7m1-12v5h-5"/>',
  sensors: '<path d="M4 12h3l2-5 4 10 2-5h5"/>',
  journal: '<path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM8 4v16M11 8h5M11 12h5"/>',
  gift: '<path d="M4 10h16v10H4zM3 7h18v3H3zM12 7v13M12 7C8 7 7 3 9.5 3S12 7 12 7Zm0 0c4 0 5-4 2.5-4S12 7 12 7Z"/>',
  heart: '<path d="M12 20C5 15 3 12 3 8.5a4.5 4.5 0 0 1 9-1 4.5 4.5 0 0 1 9 1c0 3.5-2 6.5-9 11.5Z"/>',
  ball: '<circle cx="12" cy="12" r="8"/><path d="M5 8q7 3 14 0M5 16q7-3 14 0"/>',
  snow: '<path d="M12 3v18M4 7.5l16 9M20 7.5l-16 9M9 4l3 2 3-2M9 20l3-2 3 2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/>',
  rainbow: '<path d="M3 18a9 9 0 0 1 18 0M6.5 18a5.5 5.5 0 0 1 11 0M10 18a2 2 0 0 1 4 0"/>',
  paper: '<path d="M6 3h9l4 4v14H6zM15 3v4h4M9 11h7M9 15h5"/>',
  picture: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m5 17 5-6 4 4 2-2 3 4M16 9h.1"/>',
  book: '<path d="M12 7C9 4 5 4 3 5v13c2-1 6-1 9 2 3-3 7-3 9-2V5c-2-1-6-1-9 2Zm0 0v13"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};
export function hudIcon(name) {
  const icon = Object.hasOwn(paths, name) ? paths[name] : paths.person;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`;
}
export function portraitIcon(kind) {
  if (kind === "dog_shiba" || kind === "dog_husky") return hudIcon("dog");
  return hudIcon(["cat", "dog", "fox", "robot", "mori"].includes(kind) ? kind : "person");
}
