"""Humidity and illuminance discomfort (P9)."""

import pytest

from custom_components.homelife import feelings
from custom_components.homelife import requests_rules as rules
from custom_components.homelife.apartment import (
    Furniture,
    Opening,
    ResidentMember,
)
from custom_components.homelife.const import REQUEST_KINDS
from custom_components.homelife.room_perception import Reading

from .test_coping import (
    HOMEBODY,
    MIXER,
    NOON,
    RUNNER,
    _by_id,
    _lit,
    _person,
    _readings,
    _runtime,
)
from .test_requests import House


def _humidity(monkeypatch, runtime, values, *, source="real", age=0.0):
    """Perceive these room humidities; ``values`` may change later."""
    monkeypatch.setattr(
        runtime,
        "_room_humidity_readings",
        lambda now: {
            room: Reading(value, source, age, value is not None)
            for room, value in values.items()
        },
    )


def _lux(monkeypatch, runtime, values, *, age=0.0):
    monkeypatch.setattr(
        runtime,
        "_room_illuminance_readings",
        lambda now: {
            room: Reading(value, "real", age, value is not None)
            for room, value in values.items()
        },
    )


def _setup(hass, monkeypatch, humidity, **kwargs):
    runtime = _runtime(hass, **kwargs)
    _readings(monkeypatch, runtime, {"home": 21.0})
    _humidity(monkeypatch, runtime, humidity)
    return runtime


# -- Preferences ------------------------------------------------------------------


def test_default_humidity_bands_follow_the_kind():
    people = feelings.complete_preferences(None, "p", "person_casual", _traits())
    pet = feelings.complete_preferences(None, "c", "cat", _traits())
    robot = feelings.complete_preferences(None, "r", "robot", _traits())
    p_low, p_high = feelings.humidity_band(people)
    c_low, c_high = feelings.humidity_band(pet)
    r_low, r_high = feelings.humidity_band(robot)
    assert 32 < p_low < 38 and 62 < p_high < 68
    assert c_high - c_low > p_high - p_low  # pets are a little more tolerant
    assert r_low < 10 and r_high > 90  # robots barely notice
    # Deterministic: the same id gives the same preference.
    assert people == feelings.complete_preferences(
        None, "p", "person_casual", _traits()
    )


def _traits():
    return feelings.complete_traits(None, "x", "calm", "person_casual")


def test_old_or_broken_saved_humidity_preferences_default():
    traits = _traits()
    old = {"temperature": {"ideal": 23.0, "tolerance": 2.0}, "light": 0.7}
    filled = feelings.complete_preferences(old, "p", "person_casual", traits)
    assert filled["temperature"] == {"ideal": 23.0, "tolerance": 2.0}
    assert set(filled["humidity"]) == {"ideal", "tolerance"}
    broken = feelings.complete_preferences(
        {"humidity": {"ideal": "wet", "tolerance": float("nan")}},
        "p",
        "person_casual",
        traits,
    )
    assert broken["humidity"] == filled["humidity"]


# -- Pressure and hysteresis ----------------------------------------------------------


def test_humidity_pressure_sides_and_source_weights():
    prefs = feelings.complete_preferences(None, "p", "person_casual", _traits())
    traits = _traits()

    def pressures(value, source="real", age=0.0, valid=True):
        return feelings.humidity_pressures(
            Reading(value, source, age, valid), prefs, traits
        )

    assert pressures(50) == {"humid": 0.0, "dry": 0.0}
    humid, dry = pressures(85), pressures(15)
    assert humid["humid"] > 0 == humid["dry"]
    assert dry["dry"] > 0 == dry["humid"]
    assert pressures(85, source="estimated")["humid"] == pytest.approx(
        humid["humid"] / 2
    )
    assert pressures(85, age=10 * 3600.0)["humid"] == pytest.approx(humid["humid"] / 2)
    assert pressures(None, valid=False) == {"humid": 0.0, "dry": 0.0}
    assert feelings.humidity_pressures(None, prefs, traits) == {
        "humid": 0.0,
        "dry": 0.0,
    }


def test_humidity_discomfort_has_hysteresis(hass, monkeypatch):
    runtime = _setup(
        hass, monkeypatch, {"home": 85.0}, residents=[_person("a", HOMEBODY)]
    )
    member = runtime.apartment.residents["a"]
    runtime._resident_members_snapshot(NOON, {"home"})
    assert member.discomfort["humid"]["active"]
    # A slightly better room does not switch the feeling off at once.
    high = feelings.humidity_band(member.preferences)[1]
    values = {"home": high + 3.0}
    _humidity(monkeypatch, runtime, values)
    for step in range(1, 6):
        runtime._resident_members_snapshot(NOON + step * 55, {"home"})
    assert "humid" in member.discomfort
    values["home"] = 50.0
    runtime._resident_members_snapshot(NOON + 900, {"home"})
    assert "humid" not in member.discomfort


# -- Behaviour --------------------------------------------------------------------


def test_same_humidity_different_preferences(hass, monkeypatch):
    """One damp room: the resident who likes it dry suffers, the other does not."""
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 55.0},
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY)],
    )
    runtime.apartment.residents["a"].preferences["humidity"] = {
        "ideal": 30.0,
        "tolerance": 8.0,
    }
    result = _by_id(runtime._resident_members_snapshot(NOON, {"home"}))
    assert result["a"]["comfort"] == "humid"
    assert result["a"]["coping"]["axis"] == "humid"
    assert result["b"]["comfort"] == "cozy" and result["b"]["coping"] is None


def test_same_dry_room_different_ways_of_coping(hass, monkeypatch):
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 15.0},
        furniture=[Furniture("counter", "home", "kitchen_counter", 70, 20)],
        residents=[_person("a", HOMEBODY)],
    )
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["comfort"] == "dry"
    assert snap["coping"] == {"axis": "dry", "kind": "water_drink"}
    assert (snap["activity"], snap["furniture_kind"]) == ("cook", "kitchen_counter")
    # Without anything to drink from the resident just puts up with it.
    runtime = _setup(
        hass, monkeypatch, {"home": 15.0}, residents=[_person("a", HOMEBODY)]
    )
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["coping"] == {"axis": "dry", "kind": "dry_rest"}
    assert snap["activity"] == "rest"


def test_damp_room_with_a_window_or_air_conditioner(hass, monkeypatch):
    runtime = _setup(
        hass, monkeypatch, {"home": 90.0}, residents=[_person("a", HOMEBODY)]
    )
    runtime.apartment.openings["w"] = Opening("w", "home", "south", 1, "window")
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["coping"] == {"axis": "humid", "kind": "window_air"}
    assert snap["activity"] == "window"
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 90.0},
        furniture=[Furniture("ac", "home", "air_conditioner", 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["coping"] == {"axis": "humid", "kind": "ac_dry"}
    assert snap["furniture_kind"] == "air_conditioner"


def test_a_walker_moves_to_the_drier_room(hass, monkeypatch):
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 88.0, "kitchen": 50.0},
        rooms=("home", "kitchen"),
        residents=[_person("a", RUNNER)],
    )
    _readings(monkeypatch, runtime, {"home": 21.0, "kitchen": 21.0})
    [snap] = runtime._resident_members_snapshot(NOON, {"home", "kitchen"})
    assert snap["current_room_id"] == "kitchen"
    assert snap["coping"] == {"axis": "humid", "kind": "move_drier"}
    later = runtime._resident_members_snapshot(NOON + 55, {"home", "kitchen"})[0]
    assert later["current_room_id"] == "kitchen"  # the refuge holds


def test_a_walker_moves_to_the_moister_room(hass, monkeypatch):
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 12.0, "kitchen": 50.0},
        rooms=("home", "kitchen"),
        residents=[_person("a", RUNNER)],
    )
    _readings(monkeypatch, runtime, {"home": 21.0, "kitchen": 21.0})
    [snap] = runtime._resident_members_snapshot(NOON, {"home", "kitchen"})
    assert snap["current_room_id"] == "kitchen"
    assert snap["coping"] == {"axis": "dry", "kind": "move_moister"}


def test_temperature_outweighs_humidity(hass, monkeypatch):
    runtime = _setup(
        hass, monkeypatch, {"home": 95.0}, residents=[_person("a", HOMEBODY)]
    )
    _readings(monkeypatch, runtime, {"home": 12.0})
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["comfort"] == "cold"
    assert snap["coping"]["axis"] == "cold"


def test_robots_barely_notice_humidity(hass, monkeypatch):
    runtime = _setup(
        hass, monkeypatch, {"home": 97.0}, residents=[_person("a", HOMEBODY)]
    )
    robot = ResidentMember(
        "r", "r", "robot", "home", needs_updated_at=NOON, personality="calm"
    )
    runtime.apartment.residents["r"] = robot
    result = _by_id(runtime._resident_members_snapshot(NOON, {"home"}))
    assert result["a"]["comfort"] == "humid"
    assert result["r"]["comfort"] == "cozy"
    assert not robot.discomfort.get("humid", {}).get("active")


@pytest.mark.parametrize(
    ("reading", "expected"),
    [
        (Reading(None, "real", 0.0, False), False),  # unavailable / unknown
        (Reading(None, "estimated", None, False), False),  # nothing known
        (Reading(97.0, "real", 0.0, True), True),
        (Reading(97.0, "real", 10 * 3600.0, True), True),  # stale: half as strong
        (Reading(97.0, "virtual", None, True), True),  # virtual: half as strong
        (Reading(60.0, "virtual", None, True), False),
    ],
)
def test_invalid_stale_and_virtual_humidity(hass, monkeypatch, reading, expected):
    runtime = _runtime(hass, residents=[_person("a", HOMEBODY)])
    _readings(monkeypatch, runtime, {"home": 21.0})
    monkeypatch.setattr(
        runtime, "_room_humidity_readings", lambda now: {"home": reading}
    )
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert (snap["comfort"] == "humid") is expected
    assert snap["coping"] is None or snap["coping"]["axis"] == "humid"


def test_no_humidity_sensor_means_no_humidity_discomfort(hass, monkeypatch):
    runtime = _runtime(hass, residents=[_person("a", HOMEBODY)])
    _readings(monkeypatch, runtime, {"home": 21.0})
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["comfort"] == "cozy"


def test_real_sensor_states_reach_the_residents(hass):
    """Humidity and lux come from bound or area sensors of the room, end to end."""
    runtime = _runtime(hass, residents=[_person("a", HOMEBODY)])
    runtime._room_sensor_sources = {"home": {"sensor.h": "", "sensor.l": ""}}
    hass.states.async_set("sensor.h", "90", {"device_class": "humidity"})
    hass.states.async_set(
        "sensor.l", "300", {"device_class": "illuminance", "unit_of_measurement": "lx"}
    )
    assert runtime._room_humidity_readings(NOON)["home"].value == 90.0
    assert runtime._room_illuminance_readings(NOON)["home"].value == 300.0
    hass.states.async_set("sensor.h", "unavailable", {"device_class": "humidity"})
    reading = runtime._room_humidity_readings(NOON)["home"]
    assert not reading.valid
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["comfort"] != "humid"


def test_humidity_never_creates_a_request(hass, monkeypatch, freezer):
    """The request rules know no humidity axis, however damp or dry the room is."""
    assert not set(rules.AXIS_FOR_KIND.values()) & set(feelings.HUMIDITY_AXES)
    assert not [kind for kind in REQUEST_KINDS if "humid" in kind or "dry" in kind]
    for value in (97.0, 5.0):
        house = House(hass, monkeypatch, freezer, traits=MIXER)
        house.temps["home"] = 21.0
        _humidity(monkeypatch, house.runtime, {"home": value})
        house.run(3 * 3600)
        member = house.runtime.apartment.residents["a"]
        assert member.discomfort.get("humid") or member.discomfort.get("dry")
        assert house.runtime.requests == []


# -- Illuminance --------------------------------------------------------------------


def _reader(hass, monkeypatch, lux):
    runtime = _runtime(
        hass,
        furniture=[Furniture("desk", "home", "desk", 40, 40)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {})
    _lit(monkeypatch, runtime, set())
    if lux is not None:
        _lux(monkeypatch, runtime, lux)
    return runtime


def test_darkness_from_lux():
    def darkness(value, age=0.0, valid=True):
        return feelings.darkness(Reading(value, "real", age, valid))

    assert feelings.darkness(None) == 1.0
    assert darkness(None, valid=False) == 1.0
    assert darkness(0) == 1.0
    assert darkness(50) == pytest.approx(0.5)
    assert darkness(feelings.LUX_ENOUGH) == 0.0
    assert darkness(5000) == 0.0
    # A stale reading is believed half as much.
    assert darkness(5000, age=10 * 3600.0) == pytest.approx(0.5)


def test_lux_refines_the_dark_axis():
    prefs = feelings.complete_preferences(None, "p", "person_casual", _traits())
    traits = _traits()

    def pressure(lit, lux):
        return feelings.dark_pressure(lit, True, prefs, traits, lux)

    boolean = pressure(False, None)
    assert boolean > 0
    assert pressure(False, Reading(0.0, "real", 0.0, True)) == pytest.approx(boolean)
    assert 0 < pressure(False, Reading(40.0, "real", 0.0, True)) < boolean
    assert pressure(False, Reading(800.0, "real", 0.0, True)) == 0.0
    # An unusable reading falls back to the plain lit / unlit behaviour.
    assert pressure(False, Reading(None, "real", 0.0, False)) == boolean
    # A lamp that is on still means light, whatever the sensor says.
    assert pressure(True, Reading(0.0, "real", 0.0, True)) == 0.0


def test_a_daylit_room_is_no_dark_discomfort(hass, monkeypatch):
    runtime = _reader(hass, monkeypatch, {"home": 800.0})
    [snap] = runtime._resident_members_snapshot(NOON, set())
    assert (snap["activity"], snap["coping"]) == ("read", None)
    assert "dark" not in runtime.apartment.residents["a"].discomfort


def test_a_dim_room_is_dark_with_or_without_a_sensor(hass, monkeypatch):
    for lux in ({"home": 2.0}, None, {"home": None}):
        runtime = _reader(hass, monkeypatch, lux)
        [snap] = runtime._resident_members_snapshot(NOON, set())
        assert snap["coping"] == {"axis": "dark", "kind": "dark_switch"}


def test_a_halfway_lit_room_is_less_dark_than_a_black_one(hass, monkeypatch):
    def level(value):
        runtime = _reader(hass, monkeypatch, {"home": value})
        runtime._resident_members_snapshot(NOON, set())
        entry = runtime.apartment.residents["a"].discomfort.get("dark")
        return entry["level"] if entry else 0.0

    assert level(0.0) > level(45.0) > level(95.0)
    assert level(95.0) == 0.0 or level(95.0) < feelings.ACTIVE_ON


# -- Saves from before P9 -------------------------------------------------------------


async def test_a_p8_era_save_loads_with_defaults(hass, entry):
    runtime = entry.runtime_data
    saved = runtime._storage_data()
    for resident in saved["apartment"]["residents"]:
        resident["preferences"].pop("humidity", None)
        for kind in feelings.COPING_AXIS:
            if feelings.COPING_AXIS[kind] in feelings.HUMIDITY_AXES:
                resident["coping_value"].pop(kind, None)
        resident["discomfort"] = {
            "cold": {"level": 40.0, "since": 1.0, "at": 2.0, "active": True}
        }
    runtime._restore_world(saved, 100.0)
    member = runtime.apartment.residents["mori"]
    assert set(member.preferences["humidity"]) == {"ideal", "tolerance"}
    assert member.coping_value["water_drink"] == feelings.DEFAULT_COPING_VALUE
    assert member.coping_value["window_air"] == feelings.DEFAULT_COPING_VALUE
    assert member.discomfort["cold"]["level"] == 40.0
    # The restored world runs, and saving it again keeps the new fields.
    runtime._resident_members_snapshot(200.0, set())
    again = runtime._storage_data()["apartment"]["residents"][0]
    assert "humidity" in again["preferences"]


def test_saved_humidity_discomfort_round_trips_and_bad_entries_are_dropped():
    entry = {
        "level": 55.0,
        "since": 1.0,
        "at": 2.0,
        "active": True,
        "coping": "water_drink",
    }
    cleaned = feelings.clean_discomfort(
        {"dry": entry, "humid": {"level": "x"}, "foggy": entry}
    )
    assert cleaned["dry"]["coping"] == "water_drink" and cleaned["dry"]["active"]
    assert set(cleaned) == {"dry"}
