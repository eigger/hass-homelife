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
    # As a reload would: a preference set from outside is its own growth anchor.
    runtime.apartment.residents["a"].growth["humidity"]["anchor"] = 30.0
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
    assert (snap["activity"], snap["furniture_kind"]) == ("drink", "kitchen_counter")
    # Without anything to drink from the resident just puts up with it.
    runtime = _setup(
        hass, monkeypatch, {"home": 15.0}, residents=[_person("a", HOMEBODY)]
    )
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["coping"] == {"axis": "dry", "kind": "dry_rest"}
    assert snap["activity"] == "rest"


@pytest.mark.parametrize("ac_kind", ["air_conditioner", "wall_air_conditioner"])
def test_damp_room_with_a_window_or_air_conditioner(hass, monkeypatch, ac_kind):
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
        furniture=[Furniture("ac", "home", ac_kind, 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["coping"] == {"axis": "humid", "kind": "ac_dry"}
    assert snap["furniture_kind"] == ac_kind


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


def _dimmed(runtime, monkeypatch):
    """Take up the book under a lamp, then look again with the lamp out."""
    _lit(monkeypatch, runtime, {"home"})
    runtime._resident_members_snapshot(NOON - 55, {"home"})
    _lit(monkeypatch, runtime, set())
    return runtime._resident_members_snapshot(NOON, set())


def test_a_dim_room_is_dark_with_or_without_a_sensor(hass, monkeypatch):
    for lux in ({"home": 2.0}, None, {"home": None}):
        runtime = _reader(hass, monkeypatch, lux)
        [snap] = _dimmed(runtime, monkeypatch)
        assert snap["coping"] == {"axis": "dark", "kind": "dark_switch"}


def test_a_halfway_lit_room_is_less_dark_than_a_black_one(hass, monkeypatch):
    def level(value):
        runtime = _reader(hass, monkeypatch, {"home": value})
        _dimmed(runtime, monkeypatch)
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


# -- P10 follow-up of P9: bounded humidity, refuge and learning fixes -----------------


def _day(runtime, *, start=NOON, seconds=24 * 3600, step=55, rooms=("home",)):
    """Run a day of ticks; returns every resident snapshot of every tick."""
    seen = []
    for now in range(start, start + seconds, step):
        seen.extend(runtime._resident_members_snapshot(now, set(rooms)))
    return seen


def test_a_dry_winter_day_does_not_become_one_long_drink_of_water(hass, monkeypatch):
    """Humidity coping is bounded: the routine returns and comes back every few hours."""
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 25.0},
        furniture=[
            Furniture("counter", "home", "kitchen_counter", 70, 20),
            Furniture("sofa", "home", "sofa", 30, 60),
            Furniture("desk", "home", "desk", 40, 40),
            Furniture("bed", "home", "bed", 80, 80),
        ],
        residents=[_person("a", HOMEBODY)],
    )
    seen = _day(runtime)
    coping = [s for s in seen if s["coping"] and s["coping"]["axis"] == "dry"]
    assert coping, "the resident does react to the dry air"
    assert len(coping) < 0.25 * len(seen)
    activities = {s["activity"] for s in seen if not s["coping"]}
    assert len(activities - {"rest"}) >= 2  # ordinary life carries on
    # The discomfort itself is still felt, so comfort says so.
    assert runtime.apartment.residents["a"].discomfort["dry"]["active"]


def test_humidity_coping_returns_after_the_calm(hass, monkeypatch):
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 15.0},
        furniture=[Furniture("counter", "home", "kitchen_counter", 70, 20)],
        residents=[_person("a", HOMEBODY)],
    )
    member = runtime.apartment.residents["a"]
    runtime._resident_members_snapshot(NOON, {"home"})
    assert member.discomfort["dry"]["coping"] == "water_drink"
    runtime._resident_members_snapshot(
        NOON + feelings.HUMIDITY_COPE_SECONDS + 1, {"home"}
    )
    entry = member.discomfort["dry"]
    assert entry["coping"] is None and entry["calm_until"] > NOON
    [calm] = runtime._resident_members_snapshot(NOON + 1500, {"home"})
    assert calm["coping"] is None and calm["comfort"] == "dry"  # still felt
    after = NOON + feelings.HUMIDITY_COPE_SECONDS + feelings.HUMIDITY_CALM_SECONDS + 60
    runtime._resident_members_snapshot(after, {"home"})  # the calm ends
    [again] = runtime._resident_members_snapshot(after + 55, {"home"})
    assert again["coping"] == {"axis": "dry", "kind": "water_drink"}


def test_humidity_does_not_raise_independence(hass, monkeypatch):
    middling = {**HOMEBODY, "independence": 0.5}
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 15.0},
        furniture=[Furniture("counter", "home", "kitchen_counter", 70, 20)],
        residents=[_person("a", middling)],
    )
    member = runtime.apartment.residents["a"]
    before = member.traits["independence"]
    runtime._resident_members_snapshot(NOON, {"home"})
    _humidity(monkeypatch, runtime, {"home": 50.0})
    # The coping ran for a while, then the air improved after a long episode.
    for step in range(1, 40):
        runtime._resident_members_snapshot(NOON + step * 55, {"home"})
    assert "dry" not in member.discomfort
    assert member.traits["independence"] == before
    # The same episode on the temperature axis does teach self-reliance.
    runtime = _runtime(hass, residents=[_person("b", middling)])
    temps = {"home": 12.0}
    _readings(monkeypatch, runtime, temps)
    other = runtime.apartment.residents["b"]
    runtime._resident_members_snapshot(NOON, {"home"})
    temps["home"] = 22.0
    runtime._resident_members_snapshot(NOON + 1500, {"home"})
    runtime._resident_members_snapshot(NOON + 2500, {"home"})
    assert other.traits["independence"] > 0.5


def test_a_coping_that_never_ran_is_not_learned(hass, monkeypatch):
    """Temperature took over while humidity kept a coping chosen earlier."""
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 15.0},
        furniture=[Furniture("counter", "home", "kitchen_counter", 70, 20)],
        residents=[_person("a", HOMEBODY)],
    )
    member = runtime.apartment.residents["a"]
    member.hunger = 5.0  # urgent hunger: the coping is chosen but not carried out
    member.needs_updated_at = NOON
    runtime._resident_members_snapshot(NOON, {"home"})
    entry = member.discomfort["dry"]
    assert entry["coping"] == "water_drink" and not entry.get("ran")
    before = dict(member.coping_value)
    _readings(monkeypatch, runtime, {"home": 5.0})  # now it is cold: temperature leads
    runtime._resident_members_snapshot(NOON + 55, {"home"})
    _humidity(monkeypatch, runtime, {"home": 50.0})
    runtime._resident_members_snapshot(NOON + 1200, {"home"})
    runtime._resident_members_snapshot(NOON + 1500, {"home"})
    assert "dry" not in member.discomfort
    assert member.coping_value["water_drink"] == before["water_drink"]


def test_a_coping_that_ran_is_learned(hass, monkeypatch):
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 15.0},
        furniture=[Furniture("counter", "home", "kitchen_counter", 70, 20)],
        residents=[_person("a", HOMEBODY)],
    )
    member = runtime.apartment.residents["a"]
    runtime._resident_members_snapshot(NOON, {"home"})
    assert member.discomfort["dry"]["ran"]
    _humidity(monkeypatch, runtime, {"home": 50.0})
    for step in range(1, 30):
        runtime._resident_members_snapshot(NOON + step * 55, {"home"})
    assert member.coping_value["water_drink"] > feelings.DEFAULT_COPING_VALUE


def test_refuge_ending_clears_the_stored_refuge(hass, monkeypatch):
    """When the refuge turned bad the resident is not sent back there every tick."""
    runtime = _runtime(
        hass, rooms=("home", "kitchen"), residents=[_person("a", RUNNER)]
    )
    temps = {"home": 15.0, "kitchen": 22.0}
    _readings(monkeypatch, runtime, temps)
    member = runtime.apartment.residents["a"]
    [snap] = runtime._resident_members_snapshot(NOON, {"home", "kitchen"})
    assert snap["current_room_id"] == "kitchen"
    assert member.discomfort["cold"]["refuge"] == "kitchen"
    temps["kitchen"] = 5.0  # the refuge turns bad
    runtime._resident_members_snapshot(NOON + 55, {"home", "kitchen"})
    assert member.refuge is None
    assert member.discomfort["cold"]["refuge"] is None
    assert feelings.refuge_room(member) is None
    # Once the hold on the old choice is over a new way of coping is chosen.
    later = NOON + feelings.COPING_HOLD + 120
    runtime._resident_members_snapshot(later, {"home", "kitchen"})
    entry = member.discomfort["cold"]
    assert entry["coping_at"] >= later - 1 and entry["refuge"] != "kitchen"


def test_refuge_margin_fits_a_narrow_band(hass):
    """A tolerance narrower than the margin could never make the origin comfortable."""
    member = ResidentMember("a", "a", "person_casual", "home", personality="calm")
    member.preferences["humidity"] = {"ideal": 50.0, "tolerance": 2.0}
    member.preferences["temperature"] = {"ideal": 22.0, "tolerance": 0.5}
    member.refuge = {"room_id": "b", "origin": "home", "axis": "humid", "at": 0.0}
    here = Reading(50.0, "real", 0.0, True)
    # 51 % is inside the band (48..52) by 1 point: comfortable for a 2-point tolerance.
    origin = {"home": Reading(51.0, "real", 0.0, True), "b": here}
    assert feelings.sticky_refuge(member, {}, [], 10.0, origin) is None
    member.refuge = {"room_id": "b", "origin": "home", "axis": "cold", "at": 0.0}
    temps = {
        "home": Reading(21.8, "real", 0.0, True),
        "b": Reading(22.0, "real", 0.0, True),
    }
    # Band 21.5..; margin min(0.5, 0.25): 21.8 >= 21.5 + 0.25.
    assert feelings.sticky_refuge(member, temps, [], 10.0) is None
    # Roomy bands keep the full margin: 19.2 is only 0.2 inside a band that starts at 19.
    member.preferences["temperature"]["tolerance"] = 3.0
    temps["home"] = Reading(19.2, "real", 0.0, True)
    assert feelings.sticky_refuge(member, temps, [], 10.0) == "b"


def test_humidity_outside_zero_to_hundred_is_invalid(hass):
    from custom_components.homelife.room_perception import normalize_humidity

    for raw in ("101", "-3", "250.5", "nan"):
        hass.states.async_set("sensor.h", raw, {"device_class": "humidity"})
        reading = normalize_humidity(hass.states.get("sensor.h"), NOON)
        assert not reading.valid, raw
    for raw in ("0", "100", "47.5"):
        hass.states.async_set("sensor.h", raw, {"device_class": "humidity"})
        assert normalize_humidity(hass.states.get("sensor.h"), NOON).valid
    hass.states.async_set("climate.c", "heat", {"current_humidity": 140})
    assert not normalize_humidity(hass.states.get("climate.c"), NOON).valid
    hass.states.async_set("climate.c", "heat", {"current_humidity": 40})
    assert normalize_humidity(hass.states.get("climate.c"), NOON).valid


def test_no_window_air_in_the_rain(hass, monkeypatch):
    for weather, expected in (
        ("rainy", "humid_rest"),
        ("snowy", "humid_rest"),
        ("sunny", "window_air"),
    ):
        runtime = _setup(
            hass, monkeypatch, {"home": 90.0}, residents=[_person("a", HOMEBODY)]
        )
        monkeypatch.setattr(runtime, "_weather_condition", lambda w=weather: w)
        runtime.apartment.openings["w"] = Opening("w", "home", "south", 1, "window")
        member = runtime.apartment.residents["a"]
        runtime._resident_members_snapshot(NOON, {"home"})
        assert member.discomfort["humid"]["coping"] == expected, weather


def test_pinned_onboarding_mori_ignores_humidity(hass, monkeypatch):
    from custom_components.homelife.room import RoomRuntime
    from custom_components.homelife.room_onboarding import OnboardingStep

    for value in (95.0, 5.0):
        runtime = RoomRuntime(hass)
        runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
        runtime.onboarding.state = OnboardingStep.GAME_ON
        _readings(monkeypatch, runtime, {"home": 21.0})
        _humidity(monkeypatch, runtime, {"home": value})
        for offset in (0, 55, 3600):
            snap = _by_id(runtime._resident_members_snapshot(NOON + offset, {"home"}))[
                "mori"
            ]
            assert snap["comfort"] == "cozy" and snap["coping"] is None
        assert runtime.apartment.residents["mori"].discomfort == {}


def test_humid_to_dry_flip_while_a_drier_room_is_held(hass, monkeypatch):
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 88.0, "kitchen": 50.0},
        rooms=("home", "kitchen"),
        residents=[_person("a", RUNNER)],
    )
    _readings(monkeypatch, runtime, {"home": 21.0, "kitchen": 21.0})
    member = runtime.apartment.residents["a"]
    [snap] = runtime._resident_members_snapshot(NOON, {"home", "kitchen"})
    assert snap["coping"]["kind"] == "move_drier" and member.refuge["axis"] == "humid"
    # The house dries out completely: the origin is now the dry room.
    _humidity(monkeypatch, runtime, {"home": 10.0, "kitchen": 50.0})
    for step in range(1, 12):
        [snap] = runtime._resident_members_snapshot(
            NOON + step * 55, {"home", "kitchen"}
        )
    assert "humid" not in member.discomfort
    # The old hold ended with the humid episode; any refuge now answers the dry air.
    assert member.refuge is None or member.refuge["axis"] == "dry"
    assert feelings.refuge_room(member) in (None, "kitchen")
    runtime._resident_members_snapshot(NOON + 1500, {"home", "kitchen"})
    runtime._resident_members_snapshot(NOON + 1555, {"home", "kitchen"})


def test_temperature_takes_over_during_humidity_coping_and_refuge(hass, monkeypatch):
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 88.0, "kitchen": 50.0},
        rooms=("home", "kitchen"),
        residents=[_person("a", RUNNER)],
    )
    temps = {"home": 21.0, "kitchen": 21.0}
    _readings(monkeypatch, runtime, temps)
    member = runtime.apartment.residents["a"]
    [snap] = runtime._resident_members_snapshot(NOON, {"home", "kitchen"})
    assert snap["current_room_id"] == "kitchen" and snap["coping"]["axis"] == "humid"
    temps.update(kitchen=8.0)  # the refuge is now cold
    [snap] = runtime._resident_members_snapshot(NOON + 55, {"home", "kitchen"})
    [snap] = runtime._resident_members_snapshot(NOON + 110, {"home", "kitchen"})
    assert snap["comfort"] == "cold"
    assert snap["coping"]["axis"] == "cold"
    assert member.discomfort["cold"]["active"]


def test_window_air_is_abandoned_when_the_windows_are_deleted(hass, monkeypatch):
    runtime = _setup(
        hass, monkeypatch, {"home": 90.0}, residents=[_person("a", HOMEBODY)]
    )
    runtime.apartment.openings["w"] = Opening("w", "home", "south", 1, "window")
    member = runtime.apartment.residents["a"]
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert snap["coping"]["kind"] == "window_air"
    before = member.coping_value["window_air"]
    del runtime.apartment.openings["w"]
    [snap] = runtime._resident_members_snapshot(NOON + 55, {"home"})
    assert snap["coping"] == {"axis": "humid", "kind": "humid_rest"}
    assert member.coping_value["window_air"] < before


# -- P11 follow-up of P10: abandoned coping is not learned or told ------------------


def _closed(member, entry, axis):
    entry = {"active": True, "since": NOON - 4000, "coping_at": NOON - 3900, **entry}
    feelings.close_episode(member, entry, NOON, axis)
    return [(e["key"], e["salience"]) for e in member.relationship["events"]]


def test_closing_a_humidity_episode_records_the_coping_at_salience_one():
    member = _person("a", HOMEBODY)
    ran = {"coping": "window_air", "ran": True}
    assert _closed(member, ran, "humid") == [("coped_humid", 1.0)]
    member.relationship["events"].clear()
    assert _closed(member, {"coping": "move_moister", "ran": True}, "dry") == [
        ("moved_dry", 1.0)
    ]
    member.relationship["events"].clear()
    # Humidity coping that did not really run says nothing.
    assert _closed(member, {"coping": "window_air"}, "humid") == []
    # Neither does one that was abandoned for the plain fallback.
    assert (
        _closed(
            member, {"coping": "window_air", "ran": True, "abandoned": True}, "humid"
        )
        == []
    )


def test_an_abandoned_humidity_coping_is_not_marked_as_run(hass, monkeypatch):
    runtime = _setup(
        hass, monkeypatch, {"home": 90.0}, residents=[_person("a", HOMEBODY)]
    )
    runtime.apartment.openings["w"] = Opening("w", "home", "south", 1, "window")
    member = runtime.apartment.residents["a"]
    runtime._resident_members_snapshot(NOON, {"home"})
    entry = member.discomfort["humid"]
    assert entry["coping"] == "window_air" and entry["ran"]
    del runtime.apartment.openings["w"]
    [snap] = runtime._resident_members_snapshot(NOON + 55, {"home"})
    assert snap["coping"]["kind"] == "humid_rest"  # the fallback runs ...
    assert member.discomfort["humid"]["abandoned"]  # ... the chosen one did not
    # The air clears after a long episode: nothing is told about a window never opened.
    _humidity(monkeypatch, runtime, {"home": 50.0})
    for step in range(2, 60):
        runtime._resident_members_snapshot(NOON + step * 55, {"home"})
    assert "humid" not in member.discomfort
    assert member.relationship["events"] == []


def test_an_abandoned_temperature_coping_is_not_told(hass, monkeypatch):
    runtime = _runtime(
        hass, residents=[_person("a", {**HOMEBODY, "independence": 0.5})]
    )
    temps = {"home": 8.0}
    _readings(monkeypatch, runtime, temps)
    member = runtime.apartment.residents["a"]
    runtime._resident_members_snapshot(NOON, {"home"})
    entry = member.discomfort["cold"]
    entry["coping"], entry["coping_at"] = "blanket", NOON  # no sofa or chair here
    [snap] = runtime._resident_members_snapshot(NOON + 55, {"home"})
    assert snap["coping"] == {"axis": "cold", "kind": "cold_rest"}
    assert member.discomfort["cold"]["abandoned"]
    temps["home"] = 22.0
    for step in range(2, 80):
        runtime._resident_members_snapshot(NOON + step * 55, {"home"})
    assert "cold" not in member.discomfort
    assert member.relationship["events"] == []


def test_a_coping_that_runs_again_after_a_gap_is_not_abandoned(hass, monkeypatch):
    runtime = _runtime(
        hass,
        furniture=[Furniture("sofa", "home", "sofa", 30, 60)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": 8.0})
    member = runtime.apartment.residents["a"]
    runtime._resident_members_snapshot(NOON, {"home"})
    entry = member.discomfort["cold"]
    entry["coping"], entry["coping_at"] = "blanket", NOON
    runtime._resident_members_snapshot(NOON + 55, {"home"})
    assert "abandoned" not in member.discomfort["cold"]
    sofa = runtime.apartment.furniture.pop("sofa")
    runtime._resident_members_snapshot(NOON + 110, {"home"})
    assert member.discomfort["cold"]["abandoned"]
    runtime.apartment.furniture["sofa"] = sofa
    runtime._resident_members_snapshot(NOON + 165, {"home"})
    assert "abandoned" not in member.discomfort["cold"]


def test_humidity_calm_survives_a_reload_and_the_flags_round_trip():
    entry = {
        "level": 55.0,
        "since": 1.0,
        "at": 2.0,
        "active": True,
        "coping": None,
        "calm_until": 12345.0,
        "ran": True,
        "abandoned": True,
    }
    cleaned = feelings.clean_discomfort(
        {"dry": entry, "cold": {**entry, "calm_until": 9}}
    )
    assert cleaned["dry"]["calm_until"] == 12345.0
    assert cleaned["dry"]["ran"] and cleaned["dry"]["abandoned"]
    assert "calm_until" not in cleaned["cold"]  # only humidity axes are paced
    member = ResidentMember("a", "a", "cat", "home", discomfort={"dry": entry})
    again = ResidentMember(**{**member.__dict__, "discomfort": dict(member.discomfort)})
    assert again.discomfort["dry"]["calm_until"] == 12345.0
