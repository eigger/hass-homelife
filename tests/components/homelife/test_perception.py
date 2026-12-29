"""Exercise the perception layer and the resident authority boundary."""

import json
from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import ServiceRegistry, StateMachine
from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import (
    CeilingLight,
    Furniture,
    Opening,
    ResidentMember,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_perception import (
    MISSING,
    Reading,
    first_valid,
    normalize_humidity,
    normalize_illuminance,
    normalize_open,
    normalize_sun,
    normalize_temperature,
    normalize_weather,
    parse_number,
)

from .helpers import _advance, _command, _set_state

TEMP = {"unit_of_measurement": "°C", "device_class": "temperature"}


def _now() -> float:
    return dt_util.utcnow().timestamp()


def _runtime(hass) -> RoomRuntime:
    """A runtime with one furnished room and a resident."""
    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "cat", "home", needs_updated_at=43200)
    }
    runtime.apartment.furniture = {
        "bed": Furniture("bed", "home", "bed", 50, 50),
        "tv": Furniture("tv", "home", "tv", 20, 20),
        "cur": Furniture("cur", "home", "chair", 30, 30),
    }
    runtime.apartment.openings = {"win": Opening("win", "home", "north", 1, "window")}
    runtime.apartment.lights = {}
    return runtime


def test_reading_json_and_staleness():
    reading = Reading(21.5, "real", 12.34, True)
    assert reading.as_dict() == {
        "value": 21.5,
        "source": "real",
        "age": 12.3,
        "valid": True,
    }
    assert not reading.is_stale()
    assert Reading(1, "real", 7 * 3600, True).is_stale()
    assert not MISSING.valid
    assert not MISSING.is_stale()
    json.dumps(MISSING.as_dict())


@pytest.mark.parametrize(
    "raw", [None, True, "unknown", "unavailable", "", "abc", "nan", "inf", "-inf", [1]]
)
def test_parse_number_rejects_bad_input(raw):
    assert parse_number(raw) is None


def test_parse_number_accepts_numbers():
    assert parse_number("21.5") == 21.5
    assert parse_number(3) == 3.0


@pytest.mark.parametrize("value", ["unknown", "unavailable", "abc", "nan", "inf"])
def test_bad_temperature_is_invalid_not_an_error(hass, value):
    hass.states.async_set("sensor.t", value, TEMP)
    reading = normalize_temperature(hass.states.get("sensor.t"), _now())
    assert reading.valid is False
    assert reading.value is None
    assert reading.source == "real"


def test_temperature_units_and_climate(hass):
    hass.states.async_set("sensor.f", "68", {"unit_of_measurement": "°F"})
    assert normalize_temperature(hass.states.get("sensor.f"), _now()).value == 20.0
    hass.states.async_set("climate.c", "cool", {"current_temperature": 23.04})
    reading = normalize_temperature(hass.states.get("climate.c"), _now(), "°C")
    assert (reading.value, reading.valid) == (23.0, True)
    hass.states.async_set("climate.f", "cool", {"current_temperature": "garbage"})
    assert not normalize_temperature(hass.states.get("climate.f"), _now()).valid
    hass.states.async_set("sensor.other", "5", {})
    assert normalize_temperature(hass.states.get("sensor.other"), _now()) is MISSING
    assert normalize_temperature(None, _now()) is MISSING


def test_age_comes_from_last_updated_and_stale_is_flagged(hass):
    hass.states.async_set("sensor.t", "20", TEMP)
    now = _now() + 8 * 3600
    reading = normalize_temperature(hass.states.get("sensor.t"), now)
    assert reading.valid and reading.is_stale()
    assert reading.age == pytest.approx(8 * 3600, abs=5)
    # A clock skew never produces a negative age.
    assert normalize_temperature(hass.states.get("sensor.t"), 0).age == 0.0


def test_humidity_illuminance_weather_sun(hass):
    hass.states.async_set("sensor.h", "45", {"device_class": "humidity"})
    hass.states.async_set("sensor.l", "320", {"unit_of_measurement": "lx"})
    hass.states.async_set("sensor.neg", "-5", {"device_class": "illuminance"})
    hass.states.async_set("sensor.bat", "45", {"device_class": "battery"})
    now = _now()
    assert normalize_humidity(hass.states.get("sensor.h"), now).value == 45.0
    assert normalize_humidity(hass.states.get("sensor.bat"), now) is MISSING
    assert normalize_illuminance(hass.states.get("sensor.l"), now).value == 320.0
    assert not normalize_illuminance(hass.states.get("sensor.neg"), now).valid

    hass.states.async_set("weather.home", "rainy")
    assert normalize_weather(hass.states.get("weather.home"), now).value == "rainy"
    hass.states.async_set("weather.home", "unavailable")
    assert not normalize_weather(hass.states.get("weather.home"), now).valid
    assert normalize_weather(None, now) is MISSING

    hass.states.async_set("sun.sun", "above_horizon", {"elevation": 31.2})
    sun = normalize_sun(hass.states.get("sun.sun"), now)
    assert sun.value == {"elevation": 31.2, "above_horizon": True}
    hass.states.async_set("sun.sun", "unknown", {"elevation": "nan"})
    assert not normalize_sun(hass.states.get("sun.sun"), now).valid
    assert normalize_sun(None, now) is MISSING


def test_open_detection_and_first_valid(hass):
    hass.states.async_set("cover.a", "open")
    hass.states.async_set("cover.b", "unavailable")
    hass.states.async_set("binary_sensor.w", "off", {"device_class": "window"})
    now = _now()
    states = [hass.states.get(e) for e in ("cover.a", "cover.b", "binary_sensor.w")]
    assert normalize_open(states, now).value is True
    assert normalize_open([states[1]], now).valid is False
    assert normalize_open([], now) is MISSING
    assert normalize_open([None], now) is MISSING
    bad = Reading(None, "real", 1.0, False)
    good = Reading(5, "real", 1.0, True)
    assert first_valid([bad, good]) is good
    assert first_valid([bad]) is bad
    assert first_valid([]) is MISSING


async def test_perceive_rooms_house_and_virtual_light(hass):
    runtime = _runtime(hass)
    runtime.apartment.lights = {"v": CeilingLight("v", "home", 50, 50, None, True)}
    runtime.apartment.shades = {"win": "curtain"}
    runtime.apartment.bindings = {
        "furniture:bed": "sensor.t",
        "furniture:tv": "media_player.tv",
        "shade:win:curtain": "cover.curtain",
        "opening:win": "binary_sensor.win",
    }
    hass.states.async_set("sensor.t", "21.44", TEMP)
    hass.states.async_set("media_player.tv", "playing")
    hass.states.async_set("cover.curtain", "closed")
    hass.states.async_set("binary_sensor.win", "on", {"device_class": "window"})
    hass.states.async_set("weather.home", "cloudy")
    view = runtime.perceive(_now())
    room = view.rooms["home"]
    assert room.temperature.value == 21.4 and room.temperature.source == "real"
    assert room.lit.source == "virtual" and room.lit.value is True
    # A TV playing is a programme, not music (P13: one shared definition).
    assert not room.music.valid
    assert room.curtain.value is False and room.curtain.valid
    assert room.window_open.value is True
    assert not room.humidity.valid and not room.illuminance.valid
    assert view.house.weather.value == "cloudy"
    assert not view.house.sun.valid
    assert view.house.season.source == "virtual" and view.house.season.valid
    assert view.house.occupancy is MISSING
    json.dumps(view.as_dict())


async def test_real_light_reading(hass):
    runtime = _runtime(hass)
    runtime.apartment.lights = {
        "r": CeilingLight("r", "home", 50, 50, "light.r", False)
    }
    hass.states.async_set("light.r", STATE_ON)
    runtime._watch_light()
    lit = runtime.perceive(_now()).rooms["home"].lit
    assert (lit.value, lit.source, lit.valid) == (True, "real", True)
    hass.states.async_set("light.r", "unavailable")
    runtime._watch_light()
    lit = runtime.perceive(_now()).rooms["home"].lit
    assert (lit.value, lit.valid) == (False, False)


async def test_person_entities_are_never_read(hass):
    runtime = _runtime(hass)
    hass.states.async_set("person.me", "home")
    with patch.object(
        StateMachine, "get", autospec=True, side_effect=StateMachine.get
    ) as get:
        view = runtime.perceive(_now())
        runtime.snapshot(_now())
    assert not view.house.occupancy.valid
    assert all(
        not str(call.args[1]).startswith("person.") for call in get.call_args_list
    )


async def test_environment_view_in_snapshot_keeps_existing_keys(hass):
    runtime = _runtime(hass)
    runtime.apartment.bindings = {"furniture:bed": "sensor.t"}
    hass.states.async_set("sensor.t", "17.0", TEMP)
    snap = runtime.snapshot(_now())
    json.dumps(snap["environment_view"])
    assert snap["environment"]["room_temperatures"] == {"home": 17.0}
    assert snap["environment_view"]["rooms"]["home"]["temperature"]["value"] == 17.0
    assert set(snap["environment_view"]["house"]) == {
        "weather",
        "sun",
        "season",
        "occupancy",
    }


async def test_missing_and_broken_sources_never_break_residents(hass):
    """No sensors, no weather, no sun, garbage states: residents keep living."""
    runtime = _runtime(hass)
    now = 43200.0
    assert (
        runtime.snapshot(now)["environment_view"]["house"]["weather"]["valid"] is False
    )
    runtime.apartment.shades = {"win": "curtain"}
    runtime.apartment.bindings = {
        "furniture:bed": "sensor.gone",
        "furniture:tv": "media_player.tv",
        "shade:win:curtain": "cover.curtain",
        "opening:win": "binary_sensor.win",
    }
    for value in ("unavailable", "unknown", "abc", "nan", "inf", "-inf", ""):
        hass.states.async_set("sensor.gone", value, TEMP)
        hass.states.async_set("media_player.tv", value)
        hass.states.async_set("cover.curtain", value)
        hass.states.async_set("binary_sensor.win", value, {"device_class": "window"})
        hass.states.async_set("weather.home", value)
        hass.states.async_set("sun.sun", value, {"elevation": value})
        snap = runtime.snapshot(now)
        view = snap["environment_view"]["rooms"]["home"]
        assert view["temperature"]["valid"] is False
        assert snap["environment"]["room_temperatures"] == {}
        if value in ("unavailable", "unknown", ""):
            assert snap["environment"]["weather"] is None
            assert snap["environment_view"]["house"]["weather"]["valid"] is False
        assert snap["apartment"]["residents"]
    hass.states.async_remove("sensor.gone")
    hass.states.async_remove("weather.home")
    hass.states.async_remove("sun.sun")
    runtime._tick(dt_util.utcnow())
    assert runtime.snapshot(now)["apartment"]["residents"]


async def test_stale_readings_do_not_break_or_change_behavior(hass, freezer):
    runtime = _runtime(hass)
    runtime.apartment.bindings = {"furniture:bed": "sensor.t"}
    hass.states.async_set("sensor.t", "17.0", TEMP)
    freezer.tick(timedelta(days=3))
    snap = runtime.snapshot(_now())
    reading = snap["environment_view"]["rooms"]["home"]["temperature"]
    assert reading["valid"] is True and reading["age"] > 24 * 3600
    assert snap["environment"]["room_temperatures"] == {"home": 17.0}


async def test_authority_boundary_no_service_calls_from_resident_code(
    hass, entry, hass_ws_client, freezer
):
    """Resident decisions, ticks and snapshots never call Home Assistant services."""
    client = await hass_ws_client()
    for name, kind, room in (
        ("Ann", "person_casual", "home"),
        ("Coco", "cat", "kitchen"),
    ):
        assert (
            await _command(client, "add_resident", name=name, kind=kind, room_id=room)
        )["success"]
    runtime = entry.runtime_data
    runtime.apartment.bindings = {
        "furniture:starter_bed": "sensor.t",
        "furniture:starter_counter": "climate.ac",
        "furniture:starter_desk": "media_player.tv",
        "opening:starter_win_bed_n": "cover.win",
        "furniture:starter_fridge": "light.kitchen",
    }
    runtime._watch_light()
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as call:
        for hour in range(0, 24, 3):
            hass.states.async_set("sensor.t", str(10 + hour), TEMP)
            hass.states.async_set("climate.ac", "cool", {"current_temperature": 30})
            hass.states.async_set("media_player.tv", "playing" if hour % 2 else "off")
            hass.states.async_set("cover.win", "open" if hour % 2 else "closed")
            hass.states.async_set("light.kitchen", STATE_ON if hour % 2 else STATE_OFF)
            hass.states.async_set("weather.home", "rainy" if hour % 2 else "sunny")
            await _set_state(hass, STATE_ON if hour % 2 else STATE_OFF)
            await _advance(hass, freezer, 3600)
            now = _now()
            runtime._advance_world(now)
            runtime._plan_residents(now)
            runtime._evaluate_residents(now, runtime._lit_rooms())
            runtime.snapshot(now)
            runtime._tick(dt_util.utcnow())
        await hass.async_block_till_done()
    call.assert_not_called()


def test_binary_battery_signal():
    from homeassistant.core import State

    from custom_components.homelife.signals import low_battery

    assert low_battery(
        State("binary_sensor.battery", "on", {"device_class": "battery"})
    )
    assert not low_battery(
        State("binary_sensor.battery", "off", {"device_class": "battery"})
    )
    assert not low_battery(
        State("binary_sensor.other", "on", {"device_class": "motion"})
    )
