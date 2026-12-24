import assert from "node:assert/strict";
import { test } from "node:test";
import { climateView, evaluateComfort, parseClimateConfig, placeRug, placementKey, resolveComfort, roomReadings, DEFAULT_COMFORT, STALE_MS } from "../../custom_components/homelife/frontend/climate-model.js";

const NOW = Date.parse("2026-12-25T00:00:00Z");
const comfort = resolveComfort({}, false);

test("climate options validate and default", () => {
  assert.deepEqual(parseClimateConfig({}), { top: false, mode: "off", showResidents: true, comfort: {} });
  assert.equal(parseClimateConfig({ climate: false }).mode, "off");
  const full = parseClimateConfig({ view: "top", climate: "auto", show_residents: false, comfort: { co2: 900, temperature: [18, 24] } });
  assert.deepEqual([full.top, full.mode, full.showResidents], [true, "auto", false]);
  for (const bad of [{ view: "side" }, { climate: "pm25" }, { climate: true }, { show_residents: "no" }, { comfort: 3 },
    { comfort: [] }, { comfort: { temperature: [27, 20] } }, { comfort: { temperature: [20] } }, { comfort: { humidity: [30, Infinity] } },
    { comfort: { humidity: ["30", "60"] } }, { comfort: { co2: -1 } }, { comfort: { pm25: NaN } }, { comfort: { voc: 1 } }]) {
    assert.throws(() => parseClimateConfig(bad), /Invalid HomeLife card configuration/, JSON.stringify(bad));
  }
});

test("comfort temperatures follow the Home Assistant unit, defaults stay Celsius", () => {
  assert.deepEqual(resolveComfort({}, true).temperature, DEFAULT_COMFORT.temperature);
  assert.deepEqual(resolveComfort({ temperature: [68, 77] }, true).temperature, [20, 25]);
  assert.deepEqual(resolveComfort({ temperature: [18, 24] }, false).temperature, [18, 24]);
});

const sensor = (entity_id, device_class, state, unit, age = 0) => ({ entity_id, name: entity_id, device_class, state: String(state), unit, updated_at: new Date(NOW - age).toISOString() });
const home = (sensors, extra = {}) => ({
  apartment: { spaces: [{ id: "a", kind: "living" }, { id: "y", kind: "yard" }], furniture: [{ id: "ac", room_id: "a" }], openings: [], bindings: {}, ...extra },
  room_sensors: { a: sensors, y: sensors },
});

test("a room reads the median of plausible fresh sensors and skips the yard", () => {
  const readings = roomReadings(home([
    sensor("sensor.t1", "temperature", 21, "°C"), sensor("sensor.t2", "temperature", 75.2, "°F"), sensor("sensor.t3", "temperature", 23, "°C"),
    sensor("sensor.old", "temperature", 30, "°C", STALE_MS + 1), sensor("sensor.freezer", "temperature", -18, "°C"),
    sensor("sensor.fridge_t", "temperature", 4, "°C"), sensor("sensor.hot_pipe", "temperature", 60, "°C"),
    sensor("sensor.gone", "temperature", "unavailable", "°C"), sensor("sensor.h0", "humidity", 0, "%"), sensor("sensor.h", "humidity", 44, "%"),
    sensor("sensor.co2bad", "carbon_dioxide", 5000, "ppm"), sensor("sensor.pm", "pm25", 12, "\u00b5g/m\u00b3"), sensor("sensor.pmbad", "pm25", 999, "\u03bcg/m\u00b3"),
  ]), NOW);
  assert.deepEqual([...readings.keys()], ["a"]);
  assert.deepEqual(readings.get("a"), { temperature: 23, humidity: 44, pm25: 12 });
});

test("sensors bound to the room's own objects win over area sensors, and the outdoor one never counts", () => {
  const room = home([sensor("sensor.area", "temperature", 30, "°C"), sensor("sensor.own", "temperature", 21, "°C"), sensor("sensor.outside", "pm25", 80, "\u00b5g/m\u00b3")],
    { furniture: [{ id: "ac", room_id: "a", kind: "air_conditioner" }], bindings: { "furniture:ac": { entity_id: "sensor.own" } } });
  room.request_settings = { outdoor_pm25_entity: "sensor.outside" };
  assert.deepEqual(roomReadings(room, NOW).get("a"), { temperature: 21 });
  assert.equal(roomReadings(home([sensor("sensor.none", "temperature", "x", "°C")]), NOW).size, 0);
});

test("the furthest problem leads and only values at fault are coloured", () => {
  const view = climateView({ temperature: 17, humidity: 80 }, "auto", comfort, false);
  assert.equal(view.effect, "humid");
  assert.deepEqual(view.states, ["humid", "cold"]);
  assert.notEqual(view.lines[0].color, view.lines[1].color);
  const air = climateView({ temperature: 23, humidity: 45, co2: 1480 }, "auto", comfort, false);
  assert.deepEqual(air.lines.map((line) => line.text), ["23.0°", "CO₂ 1480"]);
  assert.equal(air.lines[0].color, climateView({ temperature: 23 }, "auto", comfort, false).lines[0].color);
  assert.equal(climateView({ humidity: 90, co2: 1100, temperature: 22 }, "auto", comfort, false).lines[1].text, "90%");
  const dusty = climateView({ temperature: 22, pm25: 70 }, "auto", comfort, false);
  assert.deepEqual(dusty.lines.map((line) => line.text), ["22.0°", "PM2.5 70"]);
  const fine = climateView({ temperature: 22, humidity: 45 }, "auto", comfort, true);
  assert.deepEqual([fine.effect, fine.tint, fine.states, fine.lines[0].text], [null, null, [], "71.6°"]);
});

test("a warning clears only after coming back inside by a margin", () => {
  let active = evaluateComfort({ temperature: 19.9, co2: 1010 }, comfort).active;
  assert.deepEqual([...active].sort(), ["air:co2", "cold"]);
  active = evaluateComfort({ temperature: 20.3, co2: 950 }, comfort, active).active;
  assert.equal(active.size, 2);
  active = evaluateComfort({ temperature: 20.6, co2: 890 }, comfort, active).active;
  assert.equal(active.size, 0);
  assert.equal(evaluateComfort({ temperature: 20.3 }, comfort, active).active.size, 0);
  assert.deepEqual([...evaluateComfort({ humidity: 61 }, comfort, new Set(["humid"])).active], ["humid"]);
});

test("single value modes show one value on a scale and skip rooms without it", () => {
  assert.equal(climateView({ temperature: 22 }, "co2", comfort, false), null);
  const cold = climateView({ temperature: 17, humidity: 45 }, "temperature", comfort, false);
  const ok = climateView({ temperature: 23 }, "temperature", comfort, false);
  assert.equal(cold.lines.length, 1);
  assert.equal(cold.effect, null);
  assert.ok(ok.tint);
  assert.notEqual(cold.border, ok.border);
  assert.deepEqual(climateView({ humidity: 80 }, "humidity", comfort, false).states, ["humid"]);
});

const sizes = { dining_table: [42, 34], rug: [40, 33], bed: [33, 66], wall_air_conditioner: [30, 8] };
const world = (space, furniture = [], extra = {}) => ({ apartment: { spaces: [space], furniture, doors: [], openings: [], furniture_sizes: sizes, rotations: {}, ...extra } });
const space = { id: "k", kind: "kitchen", x: 0, y: 0, width: 3, height: 3 };
const rect = (spot) => ({ left: spot.x - 0.86 * spot.scale, right: spot.x + 0.86 * spot.scale, top: spot.y - 0.41 * spot.scale, bottom: spot.y + 0.41 * spot.scale });
const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const piece = (id, kind, x, y) => ({ id, kind, room_id: "k", x, y });

test("a rug takes the front middle of an empty room, clear of the front wall", () => {
  const spot = placeRug(world(space), space);
  assert.deepEqual([spot.scale, spot.raised], [1, false]);
  assert.ok(Math.abs(spot.x - 1.5) < 1e-6);
  assert.ok(rect(spot).bottom <= 3 - 0.25 + 1e-6);
});

test("a rug moves off a dining table and ignores wall pieces", () => {
  const table = { left: 1.5 - 0.63, right: 1.5 + 0.63, top: 2.2 - 0.51, bottom: 2.2 + 0.51 };
  const spot = placeRug(world(space, [piece("t", "dining_table", 50, 73.33), piece("w", "wall_air_conditioner", 50, 95)]), space);
  assert.equal(spot.raised, false);
  assert.ok(!overlap(rect(spot), table), JSON.stringify(spot));
});

test("a narrow room shrinks the rug; a full room draws it raised at full size; doors are avoided", () => {
  const hall = { id: "k", kind: "hallway", x: 0, y: 0, width: 1, height: 3 };
  const small = placeRug(world(hall), hall);
  assert.ok(small.scale < 0.5 && rect(small).left >= 0.1 && rect(small).right <= 0.9);
  const beds = [15, 50, 85].flatMap((x) => [25, 75].map((y) => piece(`b${x}${y}`, "bed", x, y)));
  const full = placeRug(world(space, beds), space);
  assert.deepEqual([full.raised, full.scale], [true, 1]);
  const door = { rooms: ["k"], x: 1.5, y: 3, axis: "horizontal" };
  const spot = placeRug(world(space, [], { doors: [door] }), space);
  assert.ok(!overlap(rect(spot), { left: 1.14, right: 1.86, top: 2.6, bottom: 3.4 }), JSON.stringify(spot));
  const entry = placeRug(world(space, [], { openings: [{ kind: "entry_door", room_id: "k", side: "south", offset: 1 }] }), space);
  assert.ok(!overlap(rect(entry), { left: 1.14, right: 1.86, top: 2.6, bottom: 3.4 }));
});

test("placement only changes with the room's structure", () => {
  const room = world(space, [piece("t", "dining_table", 50, 50)]);
  const key = placementKey(room);
  room.room_sensors = { k: [] };
  room.apartment.residents = [{ x: 1 }];
  assert.equal(placementKey(room), key);
  room.apartment.furniture[0].x = 60;
  assert.notEqual(placementKey(room), key);
});

test("only sensors on the room's air devices are trusted; other bound sensors are never read", () => {
  const room = home([sensor("sensor.fridge_inside", "temperature", 4, "°C"), sensor("sensor.cooler", "temperature", 6, "°C"),
    sensor("sensor.window", "temperature", 9, "°C"), sensor("climate.boiler_living", "temperature", 23, "°C"), sensor("sensor.area", "temperature", 30, "°C")], {
    furniture: [{ id: "f", room_id: "a", kind: "fridge" }, { id: "t", room_id: "a", kind: "thermostat" }],
    openings: [{ id: "w", room_id: "a", kind: "window" }],
    bindings: { "furniture:f": { entity_id: "sensor.cooler" }, "opening:w": { entity_id: "sensor.window" }, "furniture:t": { entity_id: "climate.boiler_living" } } });
  assert.deepEqual(roomReadings(room, NOW).get("a"), { temperature: 23 });
  delete room.apartment.bindings["furniture:t"];
  assert.deepEqual(roomReadings(room, NOW).get("a"), { temperature: 30 });
});

test("the name filter matches whole words, and Korean words anywhere", () => {
  const read = (id, name = id) => roomReadings(home([{ ...sensor(id, "temperature", 22, "°C"), name }]), NOW).size;
  for (const [id, name] of [["sensor.a", "Battery powered thermometer"], ["sensor.waterbury_room"], ["sensor.chipo"], ["sensor.diskstation_room"]]) {
    assert.equal(read(id, name), 1, `${id} ${name ?? ""}`);
  }
  for (const [id, name] of [["sensor.outdoor_temperature"], ["sensor.x", "Oven"], ["sensor.dryer-exhaust"], ["sensor.phone_battery_temperature"],
    ["sensor.x", "Water temp"], ["sensor.x", "실외온도"], ["sensor.x", "김치냉장고 온도"], ["sensor.x", "외부 온도"]]) {
    assert.equal(read(id, name), 0, `${id} ${name ?? ""}`);
  }
});

test("two readings that disagree widely are not averaged, and blank states are not zero", () => {
  const two = (kind, unit, a, b) => roomReadings(home([sensor("sensor.one", kind, a, unit), sensor("sensor.two", kind, b, unit)]), NOW).get("a");
  assert.equal(two("temperature", "°C", 22, -5), undefined);
  assert.deepEqual(two("temperature", "°C", 22, 24), { temperature: 23 });
  assert.equal(two("humidity", "%", 20, 60), undefined);
  assert.equal(two("carbon_dioxide", "ppm", 400, 1400), undefined);
  assert.equal(two("temperature", "°C", " ", "  "), undefined);
  assert.deepEqual(two("temperature", "°C", " 22 ", ""), { temperature: 22 });
});

test("the second line shows the worse of humidity and air, and humidity keeps a free line", () => {
  const lines = (values) => climateView(values, "auto", comfort, false).lines.map((line) => line.text);
  assert.deepEqual(lines({ temperature: 10, humidity: 62, co2: 2500 }), ["10.0°", "CO₂ 2500"]);
  assert.deepEqual(lines({ temperature: 10, humidity: 90, co2: 1100 }), ["10.0°", "90%"]);
  assert.deepEqual(lines({ humidity: 45, co2: 2500 }), ["45%", "CO₂ 2500"]);
  assert.deepEqual(lines({ co2: 600 }), ["CO₂ 600"]);
});

test("temperature is compared as it is shown", () => {
  assert.equal(evaluateComfort({ temperature: 27.04 }, comfort).active.size, 0);
  assert.equal(evaluateComfort({ temperature: 19.96 }, comfort).active.size, 0);
  assert.equal(evaluateComfort({ temperature: 27.06 }, comfort).active.size, 1);
  const fahrenheit = resolveComfort({ temperature: [70, 78] }, true);
  assert.equal(evaluateComfort({ temperature: (70 - 32) * 5 / 9 }, fahrenheit).active.size, 0);
});
