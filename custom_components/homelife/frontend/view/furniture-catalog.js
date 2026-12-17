export const OBJECT_CATEGORIES = {
  lighting: ["ceiling_light", "floor_lamp"],
  furniture: [
    "chair", "armchair", "bed", "sofa", "desk", "computer", "table", "dining_table",
    "bookcase", "dresser", "console", "side_table", "full_length_mirror",
  ],
  appliances: [
    "tv", "fridge", "kitchen_counter", "air_conditioner",
    "air_purifier", "humidifier", "fan", "circulator", "heater", "electric_blanket", "charging_station", "robot_vacuum", "thermometer", "washer", "dryer", "dishwasher", "water_purifier", "doorbell", "mailbox", "wall_calendar", "alarm_clock", "umbrella_stand", "battery_box", "smart_panel", "bathtub", "washbasin", "shower_booth", "toilet", "coffee_machine",
  ],
  props: ["plant", "rug", "runner_rug", "pet_bowl", "pet_bed", "dog_cushion", "scratching_post", "cardboard_box", "dumbbells", "exercise_mat", "cat_tree", "pet_ball"],
  openings: ["window", "patio_door", "entry_door", "door"],
};

const OBJECT_SVG = {
  ceiling_light: '<path d="M12 3v5M6.5 13a5.5 5.5 0 0 1 11 0h-11zM9 16.5l-1 2.5M12 16.5v3M15 16.5l1 2.5"/>',
  chair: '<rect x="5" y="4" width="14" height="8" rx="2"/><rect x="4" y="10" width="16" height="8" rx="2"/><path d="M6 18v2M18 18v2"/>',
  armchair: '<path d="M6 11V8a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3"/><rect x="3" y="10" width="5" height="8" rx="2"/><rect x="16" y="10" width="5" height="8" rx="2"/><rect x="7" y="13" width="10" height="5" rx="1.5"/><path d="M6 18v2M18 18v2"/>',
  bed: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="5" y="6" width="6" height="4" rx="1"/><rect x="13" y="6" width="6" height="4" rx="1"/><path d="M3 12h18"/>',
  table: '<rect x="4" y="6" width="16" height="4" rx="1"/><path d="M6 10v9M18 10v9"/>',
  desk: '<rect x="3" y="8" width="18" height="3" rx="1"/><path d="M5 11v9M19 11v9"/><rect x="12" y="4" width="6" height="4" rx="0.5"/>',
  computer: '<rect x="5" y="3" width="14" height="10" rx="1.2"/><path d="M12 13v3M8 16h8M3 20h18M7 8h6"/>',
  coffee_machine: '<rect x="6" y="3" width="12" height="13" rx="1.5"/><path d="M6 7h12M10 16v2M14 16v2M8 20h8"/><path d="M10 11h4v2h-4z"/>',
  full_length_mirror: '<rect x="7" y="2" width="10" height="17" rx="5"/><path d="M10 6l2-1M10 10l4-3M8 21h8M12 19v2"/>',
  washbasin: '<path d="M4 11h16v2a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6z"/><path d="M12 11V6a2 2 0 0 1 4 0M12 6H9M7 19l-1 2M17 19l1 2"/>',
  thermometer: '<rect x="9.5" y="2.5" width="5" height="12" rx="2.5"/><circle cx="12" cy="17.5" r="3.2"/><path d="M12 7v10M16.5 6h2M16.5 9h2"/>',
  humidifier: '<rect x="7" y="9" width="10" height="11" rx="2.5"/><path d="M9.5 9V6.5h5V9M12 12.5c-1.4 1.8-2 2.8-2 3.6a2 2 0 0 0 4 0c0-.8-.6-1.8-2-3.6zM9 3c.7.6.7 1.2 0 1.8M13 2.5c.7.6.7 1.2 0 1.8"/>',
  fan: '<circle cx="12" cy="9" r="6.5"/><path d="M12 9c0-2.2 1-3.5 2.4-3.5M12 9c2 1.1 2.4 2.6 1.7 3.8M12 9c-2 1.1-3.7.8-4.4-.4M12 15.5V20M8.5 20h7"/>',
  circulator: '<circle cx="12" cy="9" r="6.5" transform="rotate(-18 12 9)"/><path d="M12 9c0-2 .8-3.2 2-3.4M12 9c1.7 1 2.1 2.2 1.6 3.2M12 9c-1.7 1-3 .8-3.8-.2M12 15.5V19M8.5 19.5h7"/>',
  heater: '<rect x="6" y="3.5" width="12" height="15" rx="2.5"/><path d="M9 7.5h6M9 10.5h6M9 13.5h6M8 18.5v2M16 18.5v2"/>',
  electric_blanket: '<rect x="3" y="7" width="18" height="11" rx="2"/><path d="M7 7v11M11 7v11M15 7v11M18.5 4.5c0 1.3 1.5 1.3 1.5 2.5"/>',
  robot_vacuum: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="11" r="2.2"/><path d="M7 7.5l1.5 1.5M17 7.5L15.5 9M9 17h6"/>',
  charging_station: '<ellipse cx="12" cy="17" rx="8" ry="3"/><path d="M12 14V6M9.5 6h5M13 8.5l-2 3h2.5l-2 3"/>',
  doorbell: '<rect x="8" y="3" width="8" height="12" rx="2"/><circle cx="12" cy="10.5" r="1.8"/><circle cx="12" cy="6" r=".8"/><path d="M12 15v5M9 20h6"/>',
  mailbox: '<path d="M4 9a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v6H4z"/><path d="M4 15h16M12 15v6M9 21h6M18 9V4h3"/>',
  wall_calendar: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16M8 2.5v3M16 2.5v3M8 13h2M12 13h2M16 13h.01M8 16.5h2M12 16.5h2"/>',
  alarm_clock: '<circle cx="12" cy="13" r="7"/><path d="M12 9v4l2.5 1.5M4.5 6.5l3-2.5M19.5 6.5l-3-2.5M7 20l-1.5 1.5M17 20l1.5 1.5"/>',
  umbrella_stand: '<path d="M7 11h10l-1.2 9a1.5 1.5 0 0 1-1.5 1.3H9.7A1.5 1.5 0 0 1 8.2 20z"/><path d="M12 3v8M9 5.5l-1 5.5M15 5.5l1 5.5M12 3c1.5 0 2 1 2 2"/>',
  battery_box: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M4 11h16M10 3.5h4"/><rect x="8" y="13.5" width="7" height="3.5" rx=".8"/><path d="M16 14.5v1.5"/>',
  smart_panel: '<rect x="4" y="3.5" width="16" height="12" rx="2"/><path d="M8 7.5h2M12 7.5h2M8 11h8M12 15.5V20M8.5 20h7"/>',
  pet_bowl: '<path d="M4 11h16l-2 7a2 2 0 0 1-2 1.5H8A2 2 0 0 1 6 18z"/><path d="M7 11c0-2 2-3.5 5-3.5s5 1.5 5 3.5M9.5 14.5h.01M12.5 15.5h.01M14.5 13.5h.01"/>',
  scratching_post: '<path d="M6 21h12M9 20V5h6v15M8 5h8M10 8l4 2M10 12l4 2M10 16l4 2"/>',
  cardboard_box: '<path d="M3 9l3-4h12l3 4-3 3v8H6v-8zM3 9h18M6 12l6 3 6-3M12 15v5"/>',
  dumbbells: '<path d="M4 9v6M7 7v10M7 12h10M17 7v10M20 9v6"/>',
  exercise_mat: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M6 10h12"/>',
  dog_cushion: '<ellipse cx="12" cy="15" rx="9" ry="4"/><path d="M4 14c2-4 14-4 16 0M8 15h8"/>',
  pet_bed: '<ellipse cx="12" cy="15" rx="9" ry="4.5"/><path d="M5 14c0-3 3-5 7-5s7 2 7 5M9 15.5c1.5 1 4.5 1 6 0"/>',
  pet_ball: '<circle cx="12" cy="12" r="7"/><path d="M5.5 9.5c4 1.5 9 1.5 13 0M5.5 14.5c4-1.5 9-1.5 13 0M12 5v14"/>',
  cat_tree: '<path d="M12 3v18M6 21h12M7 8h10M8.5 14.5h7"/><path d="M5 6.5h14M10 6.5l-1-3M14 6.5l1-3"/>',
  dining_table: '<ellipse cx="12" cy="11" rx="7" ry="4"/><path d="M12 15v5M8 20h8M3 9v5M21 9v5"/>',
  console: '<rect x="4" y="8" width="16" height="9" rx="1"/><path d="M4 12h16M7 17v3M17 17v3"/>',
  sofa: '<rect x="3" y="7" width="18" height="5" rx="2"/><rect x="2" y="10" width="20" height="7" rx="2"/><path d="M5 17v2M19 17v2"/>',
  bookcase: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 9h16M4 15h16M9 4v5M14 10v5"/>',
  plant: '<path d="M8 14h8l-1 6H9z"/><path d="M12 14V7M12 10c-3 0-5-2-5-4 3 0 5 1 5 4M12 11c3 0 5-2 5-4-3 0-5 1-5 4"/>',
  floor_lamp: '<path d="M8 4h8l1.5 5h-11zM12 9v11M9 20h6"/>',
  dresser: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 10h16M4 15h16M11 7h2M11 12.5h2M11 17.5h2"/>',
  rug: '<rect x="3" y="6" width="18" height="12" rx="2"/><rect x="6" y="9" width="12" height="6" rx="1"/>',
  runner_rug: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><rect x="8.5" y="6" width="7" height="12" rx="1"/>',
  side_table: '<circle cx="12" cy="8" r="5"/><path d="M12 13v7M8 20h8"/>',
  fridge: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M6 10h12M15 6v2M15 13v4"/>',
  kitchen_counter: '<rect x="3" y="11" width="18" height="9" rx="1"/><path d="M3 11h18M8 5h4v3H8zM16 11V8h2"/>',
  tv: '<rect x="3" y="5" width="18" height="10" rx="1.5"/><path d="M9 18h6M12 15v3"/>',
  air_conditioner: '<rect x="7" y="3" width="10" height="18" rx="1.5"/><path d="M9 7h6M9 10h6M14 16h1"/>',
  air_purifier: '<rect x="7" y="5" width="10" height="15" rx="4"/><path d="M7 14h10M10 8h4"/>',
  dryer: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><circle cx="12" cy="13" r="4.2"/><path d="M7 7h4M10 11.5c1 1 1 2 2 2.5s2 .5 2.5 1.5"/>',
  dishwasher: '<rect x="4" y="3" width="16" height="17" rx="1.5"/><path d="M4 8h16M8 5.5h.01M16 5.5h.01M8 14h8M10 11v6M14 11v6"/>',
  water_purifier: '<rect x="7" y="3" width="10" height="17" rx="2"/><path d="M10 7h4M10 12.5h1.5M12.5 12.5H14M9 17h6M12 8.6c-.8 1-1.2 1.6-1.2 2.1a1.2 1.2 0 0 0 2.4 0c0-.5-.4-1.1-1.2-2.1z"/>',
  washer: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><circle cx="12" cy="13" r="4.2"/><path d="M7 7h10"/>',
  toilet: '<path d="M7 3h10v6H7zM6 10h12v3a6 6 0 0 1-12 0zM9 19h6v2H9z"/>',
  shower_booth: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M12 3v18M10 12h1"/>',
  bathtub: '<rect x="3" y="9" width="18" height="8" rx="2"/><path d="M5 17l-1 3M19 17l1 3M6 9V6h2"/>',
  window: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M12 5v14M4 12h16"/>',
  patio_door: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M12 3v18M9 12h1M14 12h1"/>',
  entry_door: '<rect x="6" y="3" width="12" height="18" rx="1"/><circle cx="15" cy="12" r="1"/>',
  door: '<rect x="6" y="3" width="12" height="18" rx="1"/><path d="M12 12h3"/>',
  lamp: '<path d="M8 5h8l2 6H6zM12 11v8M9 19h6"/>',
};

export function furnitureIcon(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("furniture-icon");
  svg.innerHTML = Object.hasOwn(OBJECT_SVG, kind) ? OBJECT_SVG[kind] : OBJECT_SVG.chair;
  return svg;
}
