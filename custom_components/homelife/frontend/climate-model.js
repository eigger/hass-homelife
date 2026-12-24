// Pure rules behind the dashboard card's room climate display: options, which reading a room
// shows, how comfortable it is and where its rug lies. Temperatures are °C inside.
import { furnitureIncludingPlacedLamp, furnitureRect, isFloorCovering, isYard, wallCellOf, withEventProps } from "./scene/shared.js";
import { isWallMounted } from "./scene/wall-mount.js";

export const CLIMATE_MODES = ["auto", "temperature", "humidity", "co2", "off"];
export const DEFAULT_COMFORT = { temperature: [20, 27], humidity: [30, 60], co2: 1000, pm25: 35 };
// How far a value must come back inside before its warning clears, and how far out counts as one step.
const MARGIN = { temperature: 0.5, humidity: 3, co2: 100, pm25: 5 };
const STEP = { temperature: 2, humidity: 10, co2: 500, pm25: 25 };
export const STALE_MS = 24 * 3600 * 1000;

export const INK = "#4a3a2c";
// Text colours are dark enough for the cream rug; borders and tints are brighter.
export const FAULTS = {
  cold: { text: "#175699", color: "#2f86e0" },
  hot: { text: "#a8330a", color: "#e8481c" },
  humid: { text: "#08645e", color: "#0f9d94" },
  dry: { text: "#7a4d00", color: "#f0c419" },
  air: { text: "#62309c", color: "#8a55c8" },
};
export const COMFORT_COLOR = "#5f9a5a";

const fail = (what) => { throw new Error(`Invalid HomeLife card configuration: ${what}`); };
const finite = (value) => typeof value === "number" && Number.isFinite(value);

export function parseClimateConfig(config) {
  const { view, climate, show_residents: residents, comfort } = config;
  if (view != null && view !== "top") fail("view must be top");
  // YAML reads a bare `off` as false.
  const mode = climate == null || climate === false ? "off" : climate;
  if (!CLIMATE_MODES.includes(mode)) fail(`climate must be one of ${CLIMATE_MODES.join(", ")}`);
  if (residents != null && typeof residents !== "boolean") fail("show_residents must be true or false");
  if (comfort != null) {
    if (typeof comfort !== "object" || Array.isArray(comfort)) fail("comfort must be a mapping");
    for (const [key, value] of Object.entries(comfort)) {
      if (key === "temperature" || key === "humidity") {
        if (!Array.isArray(value) || value.length !== 2 || !value.every(finite) || value[0] >= value[1]) fail(`comfort.${key} must be [low, high]`);
      } else if (key === "co2" || key === "pm25") {
        if (!finite(value) || value <= 0) fail(`comfort.${key} must be a positive number`);
      } else fail(`unknown comfort.${key}`);
    }
  }
  return { top: view === "top", mode, showResidents: residents !== false, comfort: comfort ?? {} };
}

const toCelsius = (value) => (value - 32) * 5 / 9;

// The configured temperature range is written in the Home Assistant unit; defaults are °C.
export function resolveComfort(comfort, fahrenheit) {
  const temperature = comfort.temperature
    ? comfort.temperature.map((value) => (fahrenheit ? toCelsius(value) : value))
    : DEFAULT_COMFORT.temperature;
  return { ...DEFAULT_COMFORT, ...comfort, temperature };
}

// The objects whose own sensors measure the room's air. A sensor bound to anything else (a fridge,
// an oven, a window) measures that thing, so it is not read at all.
const ROOM_AIR_KINDS = new Set(["thermostat", "thermometer", "air_conditioner", "wall_air_conditioner",
  "air_purifier", "humidifier", "fan", "circulator"]);

// Area-inherited sensors also report appliances, computers and the outdoors. English words are
// matched whole; Korean compounds are written without spaces, so those are matched anywhere.
const OTHER_WORDS = new Set(["fridge", "refrigerator", "freezer", "cpu", "gpu", "processor", "chip", "disk",
  "boiler", "water", "outdoor", "outdoors", "outside", "oven", "washer", "dryer", "dishwasher"]);
const OTHER_KOREAN = /냉장|냉동|수온|온수|배터리|실외|외부|오븐|세탁기|건조기|세척기|보일러/;

function measuresSomethingElse(sensor) {
  return [sensor.entity_id, sensor.name ?? ""].some((text) => {
    const words = String(text).toLowerCase().split(/[_.\s-]+/);
    // "Battery powered thermometer" is a room sensor; a "battery temperature" is not.
    return OTHER_KOREAN.test(text) || words.some((word, i) => OTHER_WORDS.has(word)
      || (word === "battery" && /^temp(erature)?$/.test(words[i + 1] ?? "")));
  });
}

function readValue(sensor) {
  const raw = typeof sensor.state === "string" ? sensor.state.trim() : sensor.state;
  if (raw === "" || raw == null || typeof raw === "boolean") return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  const unit = sensor.unit;
  switch (sensor.device_class) {
    case "temperature": {
      const celsius = unit === "°F" ? toCelsius(value) : unit === "K" ? value - 273.15 : unit === "°C" || !unit ? value : null;
      return celsius != null && celsius >= -10 && celsius <= 45 ? ["temperature", celsius] : null;
    }
    case "humidity":
      return (!unit || unit === "%") && value > 0 && value <= 100 ? ["humidity", value] : null;
    case "carbon_dioxide":
      return unit === "ppm" && value > 0 && value < 5000 ? ["co2", value] : null;
    case "pm25":
      return (unit === "\u03bcg/m\u00b3" || unit === "\u00b5g/m\u00b3") && value >= 0 && value < 999 ? ["pm25", value] : null;
    default:
      return null;
  }
}

// How far apart the two middle readings of an even count may be and still be averaged.
const SPREAD = { temperature: 5, humidity: 20, co2: 500, pm25: 25 };

// The median, or null when it would be an average nobody measured.
function median(values, metric) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[middle];
  const [low, high] = [sorted[middle - 1], sorted[middle]];
  return high - low > SPREAD[metric] ? null : (low + high) / 2;
}

// What each indoor room measures. Sensors bound to the room's air devices win; otherwise the
// median of the area's plausible readings, so one odd sensor does not speak for the room.
export function roomReadings(room, now = Date.now()) {
  const world = room?.apartment;
  const result = new Map();
  if (!world) return result;
  const own = new Map();
  const elsewhere = new Set();
  for (const [key, binding] of Object.entries(world.bindings ?? {})) {
    const [type, id] = key.split(":");
    const list = type === "furniture" ? world.furniture : type === "opening" ? world.openings : null;
    const item = list?.find((entry) => entry.id === id);
    if (!item || !binding?.entity_id) continue;
    if (type !== "furniture" || !ROOM_AIR_KINDS.has(item.kind)) { elsewhere.add(binding.entity_id); continue; }
    if (!own.has(item.room_id)) own.set(item.room_id, new Set());
    own.get(item.room_id).add(binding.entity_id);
  }
  const outdoor = room.request_settings?.outdoor_pm25_entity;
  for (const space of world.spaces ?? []) {
    if (isYard(space)) continue;
    const found = {};
    for (const sensor of room.room_sensors?.[space.id] ?? []) {
      // A sensor on one of the room's air devices is trusted whatever it is called.
      const trusted = own.get(space.id)?.has(sensor.entity_id);
      if (sensor.entity_id === outdoor || (!trusted && (elsewhere.has(sensor.entity_id) || measuresSomethingElse(sensor)))) continue;
      const updated = Date.parse(sensor.updated_at);
      if (!(now - updated <= STALE_MS)) continue;
      const read = readValue(sensor);
      if (!read) continue;
      const [metric, value] = read;
      found[metric] ??= { own: [], area: [] };
      found[metric][trusted ? "own" : "area"].push(value);
    }
    const values = Object.fromEntries(Object.entries(found)
      .map(([metric, { own: bound, area }]) => [metric, median(bound.length ? bound : area, metric)])
      .filter(([, value]) => value != null));
    if (Object.keys(values).length) result.set(space.id, values);
  }
  return result;
}

// Which values are out of comfort. `active` holds the warnings of the last reading, which stay
// until the value is inside by a margin, so colours do not flicker at the border.
export function evaluateComfort(values, comfort, active = new Set()) {
  const faults = [];
  const next = new Set();
  const check = (key, metric, excess) => {
    if (excess > (active.has(key) ? -MARGIN[metric] : 0)) {
      next.add(key);
      faults.push({ key, metric, severity: Math.max(0, excess) / STEP[metric] });
    }
  };
  if (values.temperature != null) {
    // Compare what the rug shows; both sides are rounded so a converted °F limit still matches itself.
    const tenth = (value) => Math.round(value * 10) / 10;
    check("cold", "temperature", tenth(tenth(comfort.temperature[0]) - tenth(values.temperature)));
    check("hot", "temperature", tenth(tenth(values.temperature) - tenth(comfort.temperature[1])));
  }
  if (values.humidity != null) {
    check("dry", "humidity", comfort.humidity[0] - values.humidity);
    check("humid", "humidity", values.humidity - comfort.humidity[1]);
  }
  for (const metric of ["co2", "pm25"]) {
    if (values[metric] != null) check(`air:${metric}`, metric, values[metric] - comfort[metric]);
  }
  // Furthest out first.
  faults.sort((a, b) => b.severity - a.severity);
  return { faults: faults.map((fault) => ({ ...fault, kind: fault.key.split(":")[0] })), active: next };
}

export function formatValue(metric, value, fahrenheit, unit = false) {
  if (metric === "temperature") {
    const shown = fahrenheit ? value * 9 / 5 + 32 : value;
    return `${shown.toFixed(1)}°${unit ? (fahrenheit ? "F" : "C") : ""}`;
  }
  if (metric === "humidity") return `${Math.round(value)}%`;
  return `${metric === "co2" ? "CO₂" : "PM2.5"} ${Math.round(value)}`;
}

function mixHex(a, b, t) {
  const channel = (hex, i) => parseInt(hex.slice(i, i + 2), 16);
  return "#" + [1, 3, 5].map((i) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t)
    .toString(16).padStart(2, "0")).join("");
}

function scaleColor(stops, value) {
  if (value <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (value <= stops[i][0]) return mixHex(stops[i - 1][1], stops[i][1], (value - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  }
  return stops.at(-1)[1];
}

// The continuous colour scales of the single value modes, built around the comfort range.
export function modeColor(mode, value, comfort) {
  if (mode === "co2") {
    const limit = comfort.co2;
    return scaleColor([[limit * 0.6, COMFORT_COLOR], [limit, "#e0b21f"], [limit * 1.5, "#e8481c"], [limit * 2, "#8a55c8"]], value);
  }
  const [low, high] = comfort[mode];
  const reach = mode === "temperature" ? 3 : 15;
  const [under, over] = mode === "temperature" ? ["#2f86e0", "#e8481c"] : ["#f0c419", "#1479c9"];
  const edge = (high - low) / 4;
  return scaleColor([[low - reach, under], [low, mixHex(COMFORT_COLOR, under, 0.6)], [low + edge, COMFORT_COLOR],
    [high - edge, COMFORT_COLOR], [high, mixHex(COMFORT_COLOR, over, 0.6)], [high + reach, over]], value);
}

// What one room's rug shows, or null when this mode has nothing to show for it.
export function climateView(values, mode, comfort, fahrenheit, active) {
  const evaluation = evaluateComfort(values, comfort, active);
  const line = (metric, color = INK) => ({ text: formatValue(metric, values[metric], fahrenheit), color });
  if (mode !== "auto") {
    if (values[mode] == null) return null;
    const color = modeColor(mode, values[mode], comfort);
    return {
      lines: [line(mode)], border: color, tint: { color, strength: 0.6 }, effect: null,
      states: evaluation.faults.filter((fault) => fault.metric === mode).map((fault) => fault.kind),
      metrics: [mode], active: evaluation.active,
    };
  }
  const { faults } = evaluation;
  const byMetric = new Map(faults.map((fault) => [fault.metric, fault.kind]));
  const paint = (metric) => line(metric, byMetric.has(metric) ? FAULTS[byMetric.get(metric)].text : INK);
  const air = faults.find((fault) => fault.kind === "air");
  const main = faults[0];
  // The second line shows the worse of humidity and air. Without a temperature both have a line.
  const second = values.temperature != null
    ? [faults.find((fault) => fault.metric !== "temperature")?.metric ?? (values.humidity != null ? "humidity" : null)]
    : [values.humidity != null ? "humidity" : null, air?.metric];
  const shown = [values.temperature != null ? "temperature" : null, ...second].filter(Boolean);
  if (!shown.length) shown.push(values.co2 != null ? "co2" : "pm25");
  return {
    lines: shown.map(paint),
    border: main ? FAULTS[main.kind].color : COMFORT_COLOR,
    tint: main ? { color: FAULTS[main.kind].color, strength: 0.45 + 0.55 * Math.min(1, main.severity / 1.5) } : null,
    effect: main?.kind ?? null,
    states: [...new Set(faults.map((fault) => fault.kind))],
    metrics: ["temperature", "humidity", "co2", "pm25"].filter((metric) => values[metric] != null),
    active: evaluation.active,
  };
}

export const RUG_WIDTH = 1.72;
export const RUG_DEPTH = 0.82;
const SIDE_CLEARANCE = 0.13;
const FRONT_CLEARANCE = 0.25;
// The top view still leans a little, so a piece hides some of the floor just behind it.
const SHADE = 0.15;
const OVERHEAD = new Set(["ceiling_light"]);

const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const box = (x, y, halfWidth, halfDepth) => ({ left: x - halfWidth, right: x + halfWidth, top: y - halfDepth, bottom: y + halfDepth });

// Everything that changes where a rug may lie; positions are only worked out again when it does.
export function placementKey(room) {
  const world = room?.apartment;
  if (!world) return "";
  return JSON.stringify([
    (world.spaces ?? []).map((s) => [s.id, s.kind, s.x, s.y, s.width, s.height]),
    world.doors, world.openings,
    (world.furniture ?? []).map((item) => [item.id, item.kind, item.room_id, item.x, item.y]),
    world.event_props ?? null, world.furniture_sizes, world.rotations,
    [room.lamp?.hidden, room.lamp?.room_id, room.lamp?.position],
  ]);
}

// The free floor for one room's rug: clear of furniture and doorways, towards the front and
// middle. `raised` means no spot is free of furniture, so the rug must be drawn on top.
export function placeRug(room, space) {
  const world = withEventProps(room).apartment;
  const scale = Math.min(1, (space.width - 2 * SIDE_CLEARANCE) / RUG_WIDTH,
    (space.height - SIDE_CLEARANCE - FRONT_CLEARANCE) / RUG_DEPTH);
  const halfWidth = RUG_WIDTH * scale / 2, halfDepth = RUG_DEPTH * scale / 2;
  const solid = [], soft = [];
  for (const item of furnitureIncludingPlacedLamp(world, room.lamp)) {
    const size = world.furniture_sizes?.[item.kind];
    if (item.room_id !== space.id || (!size && item.kind !== "lamp") || OVERHEAD.has(item.kind) || isWallMounted(item.kind)) continue;
    const rect = furnitureRect(space, size, item.x, item.y, world.rotations?.[item.id]);
    const covering = isFloorCovering(item.kind);
    const shade = covering ? 0 : SHADE;
    (covering ? soft : solid).push({ left: rect.x - rect.halfWidth, right: rect.x + rect.halfWidth,
      top: rect.y - rect.halfDepth - shade, bottom: rect.y + rect.halfDepth });
  }
  const doors = (world.doors ?? []).filter((door) => door.rooms?.includes(space.id))
    .map((door) => ({ x: door.x, y: door.y, axis: door.axis }));
  for (const opening of world.openings ?? []) {
    if (opening.room_id !== space.id || !["door", "entry_door", "patio_door"].includes(opening.kind)) continue;
    const cell = wallCellOf(space, opening.side, opening.offset);
    const horizontal = cell.axis === "horizontal";
    doors.push({ x: horizontal ? cell.along + 0.5 : cell.fixed, y: horizontal ? cell.fixed : cell.along + 0.5, axis: cell.axis });
  }
  const doorways = doors.map((door) => (door.axis === "horizontal"
    ? box(door.x, door.y, 0.36, 0.4) : box(door.x, door.y, 0.4, 0.36)));

  const range = (from, to) => {
    if (to <= from + 1e-9) return [from];
    const steps = Math.ceil((to - from) / 0.08);
    return Array.from({ length: steps + 1 }, (_, i) => from + (to - from) * i / steps);
  };
  const centre = space.x + space.width / 2;
  const front = space.y + space.height - FRONT_CLEARANCE - halfDepth;
  const xs = range(space.x + SIDE_CLEARANCE + halfWidth, space.x + space.width - SIDE_CLEARANCE - halfWidth);
  if (xs.length > 1) xs.push(centre);
  let best = null;
  for (const y of range(space.y + SIDE_CLEARANCE + halfDepth, front)) {
    for (const x of xs) {
      const rug = box(x, y, halfWidth, halfDepth);
      const hidden = solid.reduce((sum, item) => sum + area(rug, item), 0);
      const blocking = doorways.reduce((sum, door) => sum + area(rug, door), 0);
      const covering = soft.reduce((sum, item) => sum + area(rug, item), 0);
      const cost = hidden * 1000 + blocking * 100 + covering + (front - y) + Math.abs(x - centre) * 0.8;
      if (!best || cost < best.cost - 1e-9) best = { x, y, scale, raised: hidden > 0.01, cost };
    }
  }
  delete best.cost;
  return best;
}
