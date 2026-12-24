"""The power meter, solar panel and EV charger (HA-12)."""

import json
import logging
from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from homeassistant.core import Context, ServiceRegistry, State, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife import safety
from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
)
from custom_components.homelife.const import SIGNAL_ROOM
from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.energy import (
    CHECK,
    CHECK_SECONDS,
    POWER_STALE,
    battery_percent,
    needle,
    power_watts,
    status_word,
)
from custom_components.homelife.room import PUBLISH_DEBOUNCE
from custom_components.homelife.routine import next_routine_wake

from .helpers import _advance, _set_state
from .test_memo_board import person, views

GRID = "sensor.example_grid_power"
ROOF = "sensor.example_roof_power"
NAME = "Very Private Meter Name"
NOON = datetime(2026, 6, 10, 12, 30, tzinfo=UTC)


@pytest.fixture
async def clock(hass, entry, freezer):
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(NOON)
    await _set_state(hass, "on")
    entry.runtime_data.events.offer = lambda *args, **kwargs: None
    return freezer


def now():
    return dt_util.utcnow().timestamp()


async def put(hass, value, entity=GRID, unit="W", cls="power", **extra):
    hass.states.async_set(
        entity,
        str(value),
        {
            "device_class": cls,
            "unit_of_measurement": unit,
            "friendly_name": NAME,
            **extra,
        },
    )
    await hass.async_block_till_done()


def add(runtime, kind, item_id=None, x=40, y=10):
    item_id = item_id or kind
    runtime.apartment.furniture[item_id] = Furniture(item_id, "home", kind, x, y)
    return item_id


async def link(hass, runtime, item_id, entity):
    runtime.async_bind_object("furniture", item_id, entity)
    await hass.async_block_till_done()


def data(runtime):
    return runtime._apartment_snapshot(now())


def piece(runtime, item_id):
    (found,) = [p for p in data(runtime)["furniture"] if p["id"] == item_id]
    return found["energy"]


def info(runtime, item_id):
    return data(runtime)["bindings"][f"furniture:{item_id}"]


# --------------------------------------------------------------------------- values


@pytest.mark.parametrize(
    ("value", "unit", "watts"),
    [
        ("1500", "W", 1500),
        ("1.5", "kW", 1500),
        ("0.0015", "MW", 1500),
        ("1500000", "mW", 1500),
        ("-2", "kW", -2000),
        ("1", "BTU/h", 0.29307),
        ("5", "kWh", None),
        ("5", "Wh", None),
        ("5", None, None),
        ("5", "horses", None),
        ("5", ["W"], None),
        ("nan", "W", None),
        ("inf", "W", None),
        ("-inf", "W", None),
        ("1e308", "GW", None),
        ("a lot", "W", None),
        ("unknown", "W", None),
        ("unavailable", "W", None),
    ],
)
def test_power_is_converted_or_nothing(value, unit, watts):
    attrs = {"device_class": "power"}
    if unit is not None:
        attrs["unit_of_measurement"] = unit
    found = power_watts(State(GRID, value, attrs))
    assert found is None if watts is None else found == pytest.approx(watts, rel=1e-4)


def test_only_a_power_sensor_is_read():
    attrs = {"device_class": "energy", "unit_of_measurement": "W"}
    assert power_watts(State(GRID, "5", attrs)) is None
    attrs = {"device_class": "power", "unit_of_measurement": "W"}
    assert power_watts(State("number.x", "5", attrs)) is None
    assert power_watts(None) is None


def test_needle_and_words():
    assert needle(0) == needle(9) == needle(-9) == 0
    assert needle(10_000) == needle(1e9) == 1 and needle(-1e9) == -1
    assert needle(2500) == pytest.approx(0.5) and needle(-2500) == -needle(2500)
    assert status_word(State("sensor.a", "Charging")) == "charging"
    assert status_word(State("sensor.a", "plugged_in")) == "plugged"
    assert status_word(State("sensor.a", "complete", {"device_class": "enum"}))
    for word in ("idle", "ready", "error", "starting", "unknown", "12 Elm Street"):
        assert status_word(State("sensor.a", word)) is None, word
    assert battery_percent(State("sensor.a", "55", {"device_class": "battery"})) == 55
    for value in ("-1", "101", "nan", "low"):
        state = State("sensor.a", value, {"device_class": "battery"})
        assert battery_percent(state) is None


# --------------------------------------------------------------------------- screen


async def test_meter_shows_use_export_and_no_value(hass, entry, clock):
    runtime = entry.runtime_data
    meter = add(runtime, "energy_meter")
    await put(hass, 2500)
    await link(hass, runtime, meter, GRID)
    assert piece(runtime, meter) == {"needle": 0.5}
    assert info(runtime, meter)["energy"] == {"watts": 2500, "flow": "use"}
    await put(hass, "-2.5", unit="kW")
    assert piece(runtime, meter) == {"needle": -0.5}
    assert info(runtime, meter)["energy"] == {"watts": -2500, "flow": "export"}
    await put(hass, 3)
    assert piece(runtime, meter) == {"needle": 0}
    assert info(runtime, meter)["energy"]["flow"] == "idle"
    for value, state in (
        ("unavailable", "unavailable"),
        ("unknown", "unknown"),
        ("nan", "unknown"),
    ):
        await put(hass, value)
        assert piece(runtime, meter) == {"needle": None}
        binding = info(runtime, meter)
        assert binding["state"] == state and binding["energy"]["watts"] is None
    await put(hass, 700, cls="energy", unit="kWh")
    assert piece(runtime, meter) == {"needle": None}


async def test_solar_ignores_standby_and_night_noise(hass, entry, clock):
    runtime = entry.runtime_data
    panel = add(runtime, "solar_panel")
    await put(hass, 800, entity=ROOF)
    await link(hass, runtime, panel, ROOF)
    assert piece(runtime, panel) == {"shine": True}
    assert info(runtime, panel)["energy"] == {"watts": 800, "flow": "generate"}
    for value in (-12, 0, 8, 19):
        await put(hass, value, entity=ROOF)
        assert piece(runtime, panel) == {"shine": False}, value
        assert info(runtime, panel)["energy"]["flow"] == "idle"
        assert info(runtime, panel)["energy"]["watts"] >= 0


async def test_an_old_reading_is_not_shown_as_live(hass, entry, clock):
    runtime = entry.runtime_data
    meter = add(runtime, "energy_meter")
    await put(hass, 2500)
    await link(hass, runtime, meter, GRID)
    clock.tick(POWER_STALE - 5)
    await put(hass, 2500)  # the same value reported again keeps it fresh
    clock.tick(POWER_STALE - 5)
    assert info(runtime, meter)["state"] == "ok"
    clock.tick(10)
    assert info(runtime, meter)["state"] == "stale"
    assert info(runtime, meter)["energy"]["watts"] is None
    assert piece(runtime, meter) == {"needle": None}


async def test_strange_states_and_attributes_do_not_break(hass, entry, clock):
    runtime = entry.runtime_data
    meter = add(runtime, "energy_meter")
    await put(hass, 10)
    await link(hass, runtime, meter, GRID)
    for value, unit, extra in (
        ([1, 2], "W", {}),
        ("x" * 200, {"a": 1}, {"temperature": float("nan")}),
        ("1e999", "kW", {"current_temperature": float("inf")}),
        (5, "W", {"brightness": "x", "rgb_color": "y", "supported_features": "z"}),
    ):
        await put(hass, value, unit=unit, **extra)
        json.dumps(data(runtime), allow_nan=False)
        binding = info(runtime, meter)
        assert binding["unit"] is None and "controls" not in binding


# --------------------------------------------------------------------------- roles


def car(hass):
    """One vehicle device with far more than HomeLife may read."""
    entry = MockConfigEntry(domain="example_car")
    entry.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={("example_car", "one")}
    )

    def entity(domain, name, cls=None, options=None, key=None):
        return (
            er.async_get(hass)
            .async_get_or_create(
                domain,
                "example_car",
                name,
                suggested_object_id=name,
                translation_key=key,
                original_device_class=cls,
                capabilities={"options": options} if options else None,
                device_id=device.id,
            )
            .entity_id
        )

    return entity


async def test_a_charger_reads_its_charge_and_battery_only(hass, entry, clock):
    runtime = entry.runtime_data
    entity = car(hass)
    battery = entity("sensor", "car_level", "battery")
    charging = entity("binary_sensor", "car_charging", "battery_charging")
    plug = entity("binary_sensor", "car_plug", "plug")
    status = entity("sensor", "car_state", "enum", ["charging", "complete", "stopped"])
    low = entity("binary_sensor", "car_low", "battery")
    where = entity("device_tracker", "car_where")
    odometer = entity("sensor", "car_distance", "distance")
    speed = entity("sensor", "car_speed", "speed")
    plate = entity("sensor", "car_plate")
    hass.states.async_set(
        battery, "62", {"device_class": "battery", "unit_of_measurement": "%"}
    )
    hass.states.async_set(charging, "on", {"device_class": "battery_charging"})
    hass.states.async_set(plug, "on", {"device_class": "plug"})
    hass.states.async_set(status, "charging", {"device_class": "enum"})
    hass.states.async_set(low, "off", {"device_class": "battery"})
    hass.states.async_set(where, "home", {"latitude": 1.2345, "longitude": 6.789})
    hass.states.async_set(odometer, "43210", {"device_class": "distance"})
    hass.states.async_set(speed, "88", {"device_class": "speed"})
    hass.states.async_set(plate, "12GA3456")
    charger = add(runtime, "ev_charger", y=50)
    await link(hass, runtime, charger, plug)

    roles = runtime._roles[f"furniture:{charger}"]
    assert {role: signal.entity_id for role, signal in roles.items()} == {
        "battery": battery,
        "charging": charging,
        "plug": plug,
        "status": status,
    }
    assert runtime._bound_entities == {battery, charging, plug, status}
    assert piece(runtime, charger) == {"charge": "charging", "bars": 4}
    assert info(runtime, charger)["energy"] == {"charge": "charging", "battery": 62}
    hass.states.async_set(status, "complete", {"device_class": "enum"})
    assert info(runtime, charger)["energy"]["charge"] == "done"
    hass.states.async_set(status, "something_new", {"device_class": "enum"})
    hass.states.async_set(charging, "off", {"device_class": "battery_charging"})
    assert info(runtime, charger)["energy"]["charge"] == "plugged"
    hass.states.async_set(plug, "off", {"device_class": "plug"})
    assert info(runtime, charger)["energy"]["charge"] == "unplugged"
    hass.states.async_set(plug, "unavailable", {"device_class": "plug"})
    assert info(runtime, charger)["energy"]["charge"] == "idle"
    for gone in (charging, status, battery):
        hass.states.async_set(gone, "unavailable")
    assert info(runtime, charger)["energy"] == {"charge": None, "battery": None}

    text = json.dumps(data(runtime))
    for secret in (where, odometer, speed, plate, "1.2345", "43210", "12GA3456"):
        assert secret not in text, secret


async def test_a_switch_alone_says_nothing_and_stale_charging_ends(hass, entry, clock):
    runtime = entry.runtime_data
    entity = car(hass)
    switch = entity("switch", "wallbox")
    hass.states.async_set(switch, "on")
    charger = add(runtime, "ev_charger", y=50)
    await link(hass, runtime, charger, switch)
    assert info(runtime, charger)["energy"] == {"charge": None, "battery": None}
    assert info(runtime, charger)["state"] == "unknown"
    assert piece(runtime, charger) == {"charge": None, "bars": None}

    charging = entity("binary_sensor", "charging", "battery_charging")
    hass.states.async_set(charging, "on", {"device_class": "battery_charging"})
    runtime._watch_light()
    assert info(runtime, charger)["energy"]["charge"] == "charging"
    clock.tick(6 * 3600 + 5)
    assert info(runtime, charger)["energy"]["charge"] is None
    assert info(runtime, charger)["state"] == "stale"


async def test_two_battery_sensors_are_not_guessed_between(hass, entry, clock):
    runtime = entry.runtime_data
    entity = car(hass)
    main = entity("sensor", "traction", "battery")
    entity("sensor", "aux", "battery")
    plug = entity("binary_sensor", "plug", "plug")
    for name in ("sensor.traction", "sensor.aux"):
        hass.states.async_set(name, "50", {"device_class": "battery"})
    hass.states.async_set(plug, "on", {"device_class": "plug"})
    charger = add(runtime, "ev_charger", y=50)
    await link(hass, runtime, charger, plug)
    assert info(runtime, charger)["energy"]["battery"] is None
    await link(hass, runtime, charger, main)
    assert info(runtime, charger)["energy"] == {"charge": "plugged", "battery": 50}


async def test_an_energy_sensor_leads_to_its_power_sibling(hass, entry, clock):
    runtime = entry.runtime_data
    entity = car(hass)
    total = entity("sensor", "total", "energy")
    power = entity("sensor", "live", "power")
    hass.states.async_set(
        total, "1234", {"device_class": "energy", "unit_of_measurement": "kWh"}
    )
    await put(hass, 400, entity=power)
    meter = add(runtime, "energy_meter")
    await link(hass, runtime, meter, total)
    assert info(runtime, meter)["energy"] == {"watts": 400, "flow": "use"}
    assert "1234" not in json.dumps(data(runtime))


# --------------------------------------------------------------------------- control


@pytest.mark.parametrize(
    ("kind", "entity"),
    [
        ("energy_meter", "switch.plug"),
        ("solar_panel", "switch.plug"),
        ("energy_meter", "binary_sensor.plug"),
        ("ev_charger", "light.hall"),
        ("ev_charger", "climate.hall"),
    ],
)
async def test_only_what_is_read_can_be_linked(hass, entry, clock, kind, entity):
    runtime = entry.runtime_data
    item = add(runtime, kind, y=50)
    hass.states.async_set(entity, "on")
    with pytest.raises(HomeAssistantError):
        runtime.async_bind_object("furniture", item, entity)
    assert f"furniture:{item}" not in runtime.apartment.bindings


async def test_nothing_is_ever_switched(hass, entry, clock):
    runtime = entry.runtime_data
    charger = add(runtime, "ev_charger", y=50)
    hass.states.async_set("switch.wallbox", "on")
    calls = []
    original = ServiceRegistry.async_call

    async def spy(self, *args, **kwargs):
        calls.append(args)
        return await original(self, *args, **kwargs)

    with patch.object(ServiceRegistry, "async_call", spy):
        await link(hass, runtime, charger, "switch.wallbox")
        with pytest.raises(HomeAssistantError):
            await runtime.async_toggle_object("furniture", charger, context=Context())
        with pytest.raises(HomeAssistantError):
            await runtime.async_control_object(
                "furniture", charger, "x", "percentage", {}, context=Context()
            )
    assert calls == []
    binding = info(runtime, charger)
    assert "controls" not in binding and "link" not in binding
    assert not safety.eligible_kinds(
        f"furniture:{charger}", "switch", None, "ev_charger"
    )
    assert runtime.apartment.requestable == {}


# --------------------------------------------------------------------------- publish


async def test_a_busy_power_sensor_does_not_republish(
    hass, entry, clock, hass_ws_client
):
    runtime = entry.runtime_data
    meter = add(runtime, "energy_meter")
    await put(hass, 2000)
    await link(hass, runtime, meter, GRID)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "homelife/subscribe"})
    assert (await client.receive_json())["success"]
    await client.receive_json()
    seen = []
    unsubscribe = async_dispatcher_connect(
        hass, SIGNAL_ROOM, callback(lambda data: seen.append(data))
    )
    await _advance(hass, clock, next_routine_wake(now()) - now() + 1)
    seen.clear()
    for step in range(20):
        clock.tick(1)
        await put(hass, 2000 + step % 3)
    await _advance(hass, clock, PUBLISH_DEBOUNCE)
    assert seen == []
    await put(hass, 6000)
    await _advance(hass, clock, PUBLISH_DEBOUNCE)
    assert seen[-1]["apartment"]["bindings"][f"furniture:{meter}"]["energy"] == {
        "watts": 6000,
        "flow": "use",
    }
    unsubscribe()


# --------------------------------------------------------------------------- unlinked


async def test_unlinked_objects_pretend_from_the_clock(hass, entry, clock):
    runtime = entry.runtime_data
    ids = [add(runtime, kind, y=50) for kind in ("solar_panel", "ev_charger")]
    meter = add(runtime, "energy_meter")
    assert piece(runtime, ids[0]) == {"shine": True}
    assert piece(runtime, ids[1]) == {"charge": "unplugged", "bars": None}
    assert 0 < piece(runtime, meter)["needle"] <= 0.3
    assert piece(runtime, meter) == piece(runtime, meter)
    hass.states.async_set("weather.home", "rainy")
    await hass.async_block_till_done()
    assert piece(runtime, ids[0]) == {"shine": False}
    clock.move_to(NOON.replace(hour=23))
    assert piece(runtime, ids[0]) == {"shine": False}
    assert piece(runtime, ids[1]) == {"charge": "charging", "bars": 1}
    text = json.dumps(data(runtime))
    assert '"watts"' not in text
    assert "energy" not in json.dumps(runtime._storage_data()["apartment"]["bindings"])


# --------------------------------------------------------------------------- the look


def looking(runtime):
    return [who for who, view in views(runtime).items() if view["activity"] == CHECK]


def day_of_looks(runtime, clock, day=10, step=55):
    """How often somebody goes to the meter over one day."""
    starts = []
    clock.move_to(NOON.replace(day=day, hour=0, minute=0))
    busy = False
    for _ in range(86400 // step):
        for member in runtime.apartment.residents.values():
            member.energy = member.hunger = member.fun = 100
            member.needs_updated_at = now()
            member.planned_activity = None
        found = looking(runtime)
        if found and not busy:
            starts.append(dt_util.utcnow())
        busy = bool(found)
        clock.tick(step)
    return starts


async def test_twice_a_day_at_most(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    person(runtime, "Bo")
    add(runtime, "energy_meter")
    add(runtime, "energy_meter", "second", x=70)
    for day in (11, 12, 13):
        starts = day_of_looks(runtime, clock, day)
        assert len(starts) == 2, starts
        assert 9 <= starts[0].hour <= 11 and 15 <= starts[1].hour <= 18


async def test_a_restart_never_adds_a_look(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    add(runtime, "energy_meter")
    starts = day_of_looks(runtime, clock, 11)
    runtime = entry.runtime_data
    clock.move_to(starts[0])
    runtime._reset_energy()  # as a restart inside the window just used
    runtime._index_energy(now())
    assert looking(runtime) == []
    clock.tick(300)
    assert looking(runtime) == []


@pytest.mark.parametrize("kind", ["cat", "dog", "robot", "mori"])
async def test_only_people_look(hass, entry, clock, kind):
    runtime = entry.runtime_data
    person(runtime, "Pip", kind)
    add(runtime, "energy_meter")
    assert day_of_looks(runtime, clock, 11, step=600) == []


async def test_no_meter_no_look(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    add(runtime, "solar_panel", y=50)
    add(runtime, "ev_charger", y=60, x=70)
    # Set up at the real time of the run, which may lie in a window already.
    started = set(runtime._meter_used)
    assert day_of_looks(runtime, clock, 11, step=300) == []
    assert runtime._meter_used == started


async def due(runtime, clock, day=11):
    """A moment when somebody has just gone to the meter."""
    clock.move_to(NOON.replace(day=day, hour=9, minute=0))
    for _ in range(200):
        for member in runtime.apartment.residents.values():
            member.energy = member.hunger = member.fun = 100
            member.needs_updated_at = now()
            member.planned_activity = None
        if found := looking(runtime):
            return found[0]
        clock.tick(60)
    raise AssertionError("nobody looked")


@pytest.mark.parametrize(
    ("rotation", "dx", "dy"), [(0, 0, 14), (90, -14, 0), (180, 0, -14), (270, 14, 0)]
)
async def test_stands_in_front_of_any_wall(hass, entry, clock, rotation, dx, dy):
    runtime = entry.runtime_data
    person(runtime)
    meter = add(runtime, "energy_meter", x=50, y=50)
    runtime.apartment.rotations[meter] = rotation
    who = await due(runtime, clock)
    view = views(runtime)[who]
    assert (view["x"], view["y"]) == (50 + dx, 50 + dy)
    assert view["furniture_kind"] == "energy_meter"


async def test_the_look_ends_on_time(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    add(runtime, "energy_meter")
    who = await due(runtime, clock)
    assert runtime._meter_looks[who]["until"] == pytest.approx(now() + CHECK_SECONDS)
    assert runtime._wake_at <= runtime._meter_looks[who]["until"]


async def test_quiet_private_and_no_service_call(hass, entry, clock, caplog):
    caplog.set_level(logging.DEBUG)
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = True
    person(runtime)
    meter = add(runtime, "energy_meter")
    await put(hass, 4321)
    await link(hass, runtime, meter, GRID)
    plans = runtime._evaluate_residents(now(), runtime._lit_rooms(), update_plan=False)
    calls = []
    original = ServiceRegistry.async_call

    async def spy(self, *args, **kwargs):
        calls.append(args)
        return await original(self, *args, **kwargs)

    with patch.object(ServiceRegistry, "async_call", spy):
        await due(runtime, clock)
        await put(hass, 8765)
        runtime._tick(dt_util.utcnow())
        await hass.async_block_till_done()
        observe(runtime, now(), plans, {})
    assert calls == []
    stored = runtime._storage_data()
    bindings = stored["apartment"].pop("bindings")
    assert bindings[f"furniture:{meter}"] == GRID
    for text in (
        json.dumps(stored),
        json.dumps(runtime.decision_history),
        json.dumps(runtime.memories),
        json.dumps(runtime.journal),
    ):
        for secret in (CHECK, NAME, GRID, "4321", "8765"):
            assert secret not in text, secret
    for member in runtime.apartment.residents.values():
        assert member.planned_activity != CHECK
    ours = [r.getMessage() for r in caplog.records if "homelife" in r.name]
    for secret in (NAME, GRID, "4321", "8765"):
        assert not any(secret in message for message in ours), secret


async def test_objects_are_saved_and_removed(hass, entry, clock):
    runtime = entry.runtime_data
    assert FURNITURE_SIZES["energy_meter"] == (12, 6)
    meter = add(runtime, "energy_meter")
    panel = add(runtime, "solar_panel", y=50)
    charger = add(runtime, "ev_charger", y=80)
    runtime.apartment.rotations[meter] = 90
    runtime.apartment.labels[f"furniture:{charger}"] = "Garage"
    await put(hass, 100, entity=ROOF)
    await link(hass, runtime, panel, ROOF)
    restored = Apartment.restore(runtime.apartment.dump())
    assert {restored.furniture[i].kind for i in (meter, panel, charger)} == {
        "energy_meter",
        "solar_panel",
        "ev_charger",
    }
    assert restored.rotations[meter] == 90
    assert restored.labels[f"furniture:{charger}"] == "Garage"
    assert restored.bindings[f"furniture:{panel}"] == ROOF
    runtime.async_remove_furniture(panel)
    assert f"furniture:{panel}" not in runtime.apartment.bindings
    assert ROOF not in runtime._energy_only
