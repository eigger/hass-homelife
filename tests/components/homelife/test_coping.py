"""Preference-based discomfort and the ways residents cope with it."""

import pytest

from custom_components.homelife.apartment import (
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.choice import Choice
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.room_perception import Reading
from custom_components.homelife.routine import advance_needs

NOON = 43200  # A multiple of the routine step; resident "a" starts in its own room.
TEMP = {"unit_of_measurement": "°C", "device_class": "temperature"}

HOMEBODY = {
    "sociability": 0.1,
    "activity": 0.1,
    "sensitivity": 0.5,
    "independence": 0.9,
    "curiosity": 0.2,
}
MIXER = {
    "sociability": 0.95,
    "activity": 0.3,
    "sensitivity": 0.5,
    "independence": 0.1,
    "curiosity": 0.9,
}
RUNNER = {
    "sociability": 0.1,
    "activity": 0.95,
    "sensitivity": 0.5,
    "independence": 0.5,
    "curiosity": 0.9,
}


def _readings(monkeypatch, runtime, temps):
    """Perceive these room temperatures (real, fresh); ``temps`` may change later."""
    monkeypatch.setattr(
        runtime,
        "_room_temperature_readings",
        lambda now: {
            room: Reading(value, "real", 0.0, True) for room, value in temps.items()
        },
    )
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")


def _lit(monkeypatch, runtime, rooms):
    """Light exactly these rooms, for the planning pass as well as the snapshot."""
    monkeypatch.setattr(runtime, "_lit_rooms", lambda: set(rooms))
    return set(rooms)


def _runtime(hass, rooms=("home",), furniture=(), residents=()):
    runtime = RoomRuntime(hass)
    runtime.apartment = Apartment(
        spaces={
            room: Space(room, "bedroom", index * 3, 0, 3, 3)
            for index, room in enumerate(rooms)
        },
        doors=[],
        furniture={item.id: item for item in furniture},
        residents={item.id: item for item in residents},
    )
    return runtime


def _person(resident_id, traits, **kwargs):
    return ResidentMember(
        resident_id,
        resident_id,
        "person_casual",
        "home",
        needs_updated_at=NOON,
        personality="calm",
        traits=traits,
        **kwargs,
    )


def _by_id(snapshots):
    return {item["id"]: item for item in snapshots}


def test_same_cold_room_different_coping(hass, monkeypatch):
    """Residents with different characters warm up in different ways."""
    runtime = _runtime(
        hass,
        furniture=[
            Furniture("sofa", "home", "sofa", 30, 60),
            Furniture("counter", "home", "kitchen_counter", 70, 20),
            Furniture("bed", "home", "bed", 80, 80),
        ],
        residents=[
            _person("a", HOMEBODY),
            _person("b", MIXER),
        ],
    )
    runtime.apartment.residents["b"].room_id = "home"
    _readings(monkeypatch, runtime, {"home": 14.0})
    result = _by_id(runtime._resident_members_snapshot(NOON, {"home"}))
    assert (result["a"]["activity"], result["a"]["coping"]) == (
        "sit",
        {"axis": "cold", "kind": "blanket"},
    )
    assert result["a"]["furniture_kind"] == "sofa"
    assert (result["b"]["activity"], result["b"]["coping"]) == (
        "drink",
        {"axis": "cold", "kind": "warm_drink"},
    )
    assert result["b"]["furniture_kind"] == "kitchen_counter"
    assert result["a"]["comfort"] == result["b"]["comfort"] == "cold"
    assert result["a"]["needs"]["comfort"] < 80
    # The choice is stable while the cold lasts, not re-rolled every tick.
    again = _by_id(runtime._resident_members_snapshot(NOON + 55, {"home"}))
    assert again["a"]["coping"] == result["a"]["coping"]
    assert again["b"]["coping"] == result["b"]["coping"]


@pytest.mark.parametrize("ac_kind", ["air_conditioner", "wall_air_conditioner"])
def test_hot_room_coping_and_the_air_conditioner(hass, monkeypatch, ac_kind):
    """A hot resident cools down with a drink, near the air conditioner, or just rests."""
    runtime = _runtime(
        hass,
        furniture=[Furniture("ac", "home", ac_kind, 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": 34.0})
    [snap] = runtime._resident_members_snapshot(NOON, {"home"})
    assert (snap["activity"], snap["furniture_kind"], snap["comfort"]) == (
        "hot_rest",
        ac_kind,
        "hot",
    )
    assert snap["coping"] == {"axis": "hot", "kind": "air_conditioner"}
    runtime.apartment.furniture.clear()
    runtime.apartment.residents["a"].discomfort.clear()
    [snap] = runtime._resident_members_snapshot(NOON + 1800, {"home"})
    assert snap["coping"] == {"axis": "hot", "kind": "hot_rest"}
    assert snap["activity"] == "hot_rest"


@pytest.mark.parametrize("temperature", [23.0, 24.0, 25.0])
def test_heat_coping_ends_when_room_cools(hass, monkeypatch, temperature):
    member = _person("a", HOMEBODY)
    runtime = _runtime(hass, residents=[member])
    temps = {"home": 34.0}
    _readings(monkeypatch, runtime, temps)
    [hot] = runtime._resident_members_snapshot(NOON, {"home"})
    assert hot["activity"] == "hot_rest"

    temps["home"] = temperature
    [cool] = runtime._resident_members_snapshot(NOON + 55, {"home"})
    assert cool["activity"] != "hot_rest"
    assert cool["comfort"] != "hot"
    assert "hot" not in member.discomfort


def test_a_walker_moves_to_the_warmer_room(hass, monkeypatch):
    """A restless resident heads for a meaningfully warmer room and stays there."""
    runtime = _runtime(
        hass,
        rooms=("home", "kitchen"),
        residents=[_person("a", RUNNER)],
    )
    temps = {"home": 15.0, "kitchen": 22.0}
    _readings(monkeypatch, runtime, temps)
    [snap] = runtime._resident_members_snapshot(NOON, {"home", "kitchen"})
    assert snap["current_room_id"] == "kitchen"
    assert snap["coping"] == {"axis": "cold", "kind": "move_warmer"}
    # In the warm room the cold fades, but the resident stays until it is gone.
    later = runtime._resident_members_snapshot(NOON + 55, {"home", "kitchen"})[0]
    assert later["current_room_id"] == "kitchen"
    done = runtime._resident_members_snapshot(NOON + 800, {"home", "kitchen"})[0]
    assert done["comfort"] == "cozy" and done["coping"] is None
    # No better room, no move: a 1 °C difference is not worth the walk.
    temps.update(home=15.0, kitchen=16.0)
    alone = _runtime(hass, rooms=("home", "kitchen"), residents=[_person("a", RUNNER)])
    _readings(monkeypatch, alone, temps)
    [snap] = alone._resident_members_snapshot(NOON, {"home", "kitchen"})
    assert snap["current_room_id"] == "home"
    assert snap["coping"] == {"axis": "cold", "kind": "cold_rest"}


def test_resolved_temperature_decays_discomfort(hass, monkeypatch):
    """Once the room is pleasant again the discomfort and the coping fade away."""
    runtime = _runtime(
        hass,
        furniture=[Furniture("sofa", "home", "sofa", 30, 60)],
        residents=[_person("a", HOMEBODY)],
    )
    temps = {"home": 12.0}
    _readings(monkeypatch, runtime, temps)
    runtime._resident_members_snapshot(NOON, {"home"})
    member = runtime.apartment.residents["a"]
    first = member.discomfort["cold"]["level"]
    assert first > 50 and member.discomfort["cold"]["active"]
    comfort_low = member.comfort
    temps["home"] = 22.0
    runtime._resident_members_snapshot(NOON + 100, {"home"})
    assert member.discomfort["cold"]["level"] < first
    [snap] = runtime._resident_members_snapshot(NOON + 600, {"home"})
    assert "cold" not in member.discomfort
    assert (snap["comfort"], snap["coping"]) == ("cozy", None)
    runtime._resident_members_snapshot(NOON + 840, {"home"})
    assert member.comfort > comfort_low


def test_noisy_sensor_does_not_flap(hass, monkeypatch):
    """A reading hovering at the edge never makes a resident uncomfortable."""
    runtime = _runtime(hass, residents=[_person("a", HOMEBODY)])
    temps = {"home": 19.2}
    _readings(monkeypatch, runtime, temps)
    for step in range(10):
        temps["home"] = 18.8 if step % 2 else 19.2
        [snap] = runtime._resident_members_snapshot(NOON + step * 55, {"home"})
        assert snap["comfort"] == "cozy" and snap["coping"] is None


def test_invalid_stale_and_virtual_readings(hass, monkeypatch):
    """Garbage means neutral; doubtful readings count for less."""
    runtime = _runtime(hass, residents=[_person("a", HOMEBODY)])
    member = runtime.apartment.residents["a"]
    for reading, expected in (
        (Reading(None, "real", 0.0, False), None),
        (Reading(5.0, "real", 10 * 3600.0, True), True),
        (Reading(5.0, "virtual", None, True), True),
        (Reading(19.5, "virtual", None, True), None),
    ):
        member.discomfort.clear()
        monkeypatch.setattr(
            runtime, "_room_temperature_readings", lambda now, r=reading: {"home": r}
        )
        monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
        [snap] = runtime._resident_members_snapshot(NOON, {"home"})
        assert (snap["comfort"] == "cold") == bool(expected)


def test_temperature_falls_back_to_area_sensors(hass):
    """Without a valid bound sensor the room uses a sensor from its area."""
    runtime = _runtime(
        hass,
        furniture=[Furniture("bed", "home", "bed", 50, 50)],
        residents=[_person("a", HOMEBODY)],
    )
    runtime._room_sensor_sources = {
        "home": {"sensor.humid": "", "sensor.cpu": "", "sensor.area_t": ""}
    }
    hass.states.async_set("sensor.humid", "40", {"device_class": "humidity"})
    hass.states.async_set("sensor.cpu", "55", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.area_t", "17.5", TEMP)
    reading = runtime.perceive(NOON).rooms["home"].temperature
    # The sensor declared as a temperature wins over one that merely uses °C.
    assert (reading.value, reading.source, reading.valid) == (17.5, "real", True)
    assert runtime._room_temperatures() == {"home": 17.5}
    # An object-bound temperature sensor keeps priority while it is valid.
    runtime.apartment.bindings = {"furniture:bed": "sensor.bound"}
    hass.states.async_set("sensor.bound", "23", TEMP)
    assert runtime.perceive(NOON).rooms["home"].temperature.value == 23.0
    hass.states.async_set("sensor.bound", "unavailable", TEMP)
    assert runtime.perceive(NOON).rooms["home"].temperature.value == 17.5
    hass.states.async_set("sensor.area_t", "unknown", TEMP)
    hass.states.async_set("sensor.cpu", "unknown", {"unit_of_measurement": "°C"})
    assert not runtime.perceive(NOON).rooms["home"].temperature.valid


def test_pinned_mori_ignores_the_cold(hass, monkeypatch):
    """During onboarding Mori keeps reading at his desk and feels nothing."""
    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.onboarding.state = OnboardingStep.GAME_ON
    _readings(monkeypatch, runtime, {"home": 2.0})
    mori = runtime.apartment.residents["mori"]
    for offset in (0, 55, 3600):
        snaps = _by_id(runtime._resident_members_snapshot(NOON + offset, {"home"}))
        assert (snaps["mori"]["activity"], snaps["mori"]["comfort"]) == (
            "read",
            "cozy",
        )
        assert snaps["mori"]["coping"] is None
    assert mori.discomfort == {} and mori.comfort == 80.0
    # Once onboarding is done he is an ordinary resident who does feel it.
    runtime.onboarding.state = OnboardingStep.DONE
    snap = _by_id(runtime._resident_members_snapshot(NOON + 7200, {"home"}))["mori"]
    assert snap["comfort"] == "cold" and snap["coping"]["axis"] == "cold"


def _take_up_reading(runtime, now):
    """Somebody well into a book at the desk of the living room."""
    runtime._choices["a"] = Choice(
        "read", "home", "desk", "desk", now - 300, now + 2100, now - 55, 0
    )


def test_wanting_light_to_read(hass, monkeypatch):
    """A reader in a dark room reads elsewhere in the light, or stops reading."""
    runtime = _runtime(
        hass,
        furniture=[Furniture("desk", "home", "desk", 40, 40)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {})
    lit = _lit(monkeypatch, runtime, {"home"})
    _take_up_reading(runtime, NOON)
    [snap] = runtime._resident_members_snapshot(NOON, lit)
    assert (snap["activity"], snap["coping"]) == ("read", None)
    dark = _lit(monkeypatch, runtime, set())
    [snap] = runtime._resident_members_snapshot(NOON, dark)
    assert (snap["activity"], snap["coping"]) == (
        "rest",
        {"axis": "dark", "kind": "dark_switch"},
    )

    # With a lit room that has somewhere to read, the resident takes the book there.
    runtime = _runtime(
        hass,
        rooms=("home", "study"),
        furniture=[
            Furniture("desk", "home", "desk", 40, 40),
            Furniture("study_desk", "study", "desk", 50, 50),
        ],
        residents=[_person("a", {**RUNNER, "curiosity": 0.5})],
    )
    _readings(monkeypatch, runtime, {})
    home = _lit(monkeypatch, runtime, {"home"})
    _take_up_reading(runtime, NOON - 55)
    runtime._resident_members_snapshot(NOON - 55, home)
    study = _lit(monkeypatch, runtime, {"study"})
    [snap] = runtime._resident_members_snapshot(NOON, study)
    assert snap["current_room_id"] == "study"
    assert (snap["activity"], snap["furniture_id"]) == ("read", "study_desk")
    assert snap["coping"] == {"axis": "dark", "kind": "move_lit"}
    # It sticks while the dark discomfort lasts, then the reader may go back.
    [snap] = runtime._resident_members_snapshot(NOON + 55, study)
    assert snap["current_room_id"] == "study"

    # Lights back on at home: the dark discomfort fades and nothing is coped with.
    runtime = _runtime(
        hass,
        furniture=[Furniture("desk", "home", "desk", 40, 40)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {})
    runtime._resident_members_snapshot(NOON, _lit(monkeypatch, runtime, set()))
    home = _lit(monkeypatch, runtime, {"home"})
    [snap] = runtime._resident_members_snapshot(NOON + 600, home)
    assert snap["coping"] is None
    assert "dark" not in runtime.apartment.residents["a"].discomfort


def test_pets_and_robots_feel_the_cold_differently(hass, monkeypatch):
    """A cat is chilly at 19 °C where a robot does not care at 12 °C."""
    cat = ResidentMember(
        "c", "C", "cat", "home", needs_updated_at=NOON, personality="calm"
    )
    robot = ResidentMember(
        "r", "R", "robot", "home", needs_updated_at=NOON, personality="calm"
    )
    person = _person("p", {**HOMEBODY, "sensitivity": 0.5})
    runtime = _runtime(hass, residents=[cat, robot, person])
    _readings(monkeypatch, runtime, {"home": 19.0})
    snaps = _by_id(runtime._resident_members_snapshot(NOON, {"home"}))
    assert snaps["c"]["comfort"] == "cold" and snaps["p"]["comfort"] == "cozy"
    _readings(monkeypatch, runtime, {"home": 12.0})
    snaps = _by_id(runtime._resident_members_snapshot(NOON + 60, {"home"}))
    assert snaps["r"]["comfort"] == "cozy" and snaps["p"]["comfort"] == "cold"


def test_offline_catch_up_settles_feelings():
    """Away from home, discomfort fades and comfort drifts back to neutral."""
    member = _person("a", HOMEBODY, comfort=20.0)
    member.discomfort = {
        "cold": {
            "level": 80.0,
            "since": 0.0,
            "at": 0.0,
            "active": True,
            "coping": "blanket",
        }
    }
    member.mood = {"valence": -0.8, "arousal": 0.5, "at": 0.0}
    advance_needs(member, NOON + 6 * 3600, lambda ts: 12, offline=True)
    assert member.discomfort == {}
    assert member.comfort == pytest.approx(80, abs=1)
    assert abs(member.mood["valence"]) < 0.05
    online = _person("b", HOMEBODY, comfort=20.0)
    advance_needs(online, NOON + 6 * 3600, lambda ts: 12)
    assert online.comfort == 20.0


def test_new_fields_have_defaults_and_round_trip():
    """Old saves without the new fields still load; new ones survive a dump."""
    data = Apartment.starter().dump()
    data["residents"] = [{"id": "a", "name": "A", "kind": "cat", "room_id": "home"}]
    member = Apartment.restore(data).residents["a"]
    assert member.comfort == 80.0 and member.discomfort == {}
    assert set(member.traits) and set(member.preferences)
    assert member.mood == {"valence": 0.0, "arousal": 0.3, "at": None}
    member.traits["sociability"] = 0.123
    member.preferences["temperature"] = {"ideal": 24.0, "tolerance": 1.5}
    member.comfort = 42.5
    member.coping_value["blanket"] = 0.9
    member.discomfort = {
        "hot": {
            "level": 55.0,
            "since": 5.0,
            "at": 6.0,
            "active": True,
            "coping": "cool_drink",
            "coping_at": 6.0,
            "refuge": None,
        }
    }
    member.mood = {"valence": -0.3, "arousal": 0.6, "at": 7.0}
    apartment = Apartment.starter()
    apartment.residents["a"] = member
    restored = Apartment.restore(apartment.dump()).residents["a"]
    assert restored == member


def test_changing_kind_rederives_the_character():
    """A cat that becomes a robot stops minding the cold."""
    apartment = Apartment.starter()
    cat = apartment.add_resident("Tom", "cat", "home")
    assert cat.preferences["temperature"]["tolerance"] < 5
    apartment.update_resident(cat.id, kind="robot")
    assert cat.preferences["temperature"]["tolerance"] > 10
    assert cat.traits["sensitivity"] <= 0.15


def test_a_refugee_stays_until_the_room_they_left_is_comfortable(hass, monkeypatch):
    """The room schedule cannot send a warmed-up resident back into the cold room."""
    runtime = _runtime(
        hass, rooms=("home", "kitchen"), residents=[_person("a", RUNNER)]
    )
    member = runtime.apartment.residents["a"]
    temps = {"home": 15.0, "kitchen": 22.0}
    _readings(monkeypatch, runtime, temps)
    lit = {"home", "kitchen"}
    rooms = []
    for step in range(0, 3600, 55):
        [snap] = runtime._resident_members_snapshot(NOON + step, lit)
        rooms.append(snap["current_room_id"])
    # The cold itself is long gone in the warm room; the resident still stays put.
    assert "cold" not in member.discomfort
    assert set(rooms) == {"kitchen"}
    assert member.refuge["origin"] == "home" and member.refuge["room_id"] == "kitchen"
    # The origin warms up: the hold ends and the normal schedule resumes.
    temps["home"] = 21.0
    later = [
        runtime._resident_members_snapshot(NOON + 3600 + step, lit)[0][
            "current_room_id"
        ]
        for step in range(0, 600, 55)
    ]
    assert "home" in later
    assert member.refuge is None


def test_the_hold_also_ends_when_the_refuge_turns_bad_or_after_hours(hass, monkeypatch):
    """A refuge that becomes uncomfortable, or a very long stay, releases the resident."""
    runtime = _runtime(
        hass, rooms=("home", "kitchen"), residents=[_person("a", RUNNER)]
    )
    member = runtime.apartment.residents["a"]
    temps = {"home": 15.0, "kitchen": 22.0}
    _readings(monkeypatch, runtime, temps)
    lit = {"home", "kitchen"}
    runtime._resident_members_snapshot(NOON, lit)
    assert member.refuge
    temps["kitchen"] = 10.0
    runtime._resident_members_snapshot(NOON + 55, lit)
    assert member.refuge is None

    member.discomfort.clear()
    temps.update(kitchen=22.0, home=15.0)
    runtime._resident_members_snapshot(NOON + 100, lit)
    assert member.refuge
    runtime._resident_members_snapshot(NOON + 100 + 3 * 3600 + 60, lit)
    assert member.refuge is None or member.refuge["at"] > NOON + 3 * 3600


def test_a_dark_room_refuge_holds_until_the_origin_is_lit(hass, monkeypatch):
    """Reading elsewhere in the light is kept up until the original room is lit."""
    runtime = _runtime(
        hass,
        rooms=("home", "study"),
        furniture=[
            Furniture("desk", "home", "desk", 40, 40),
            Furniture("study_desk", "study", "desk", 50, 50),
        ],
        residents=[_person("a", {**RUNNER, "curiosity": 0.5})],
    )
    member = runtime.apartment.residents["a"]
    _readings(monkeypatch, runtime, {})
    _take_up_reading(runtime, NOON - 55)
    runtime._resident_members_snapshot(NOON - 55, _lit(monkeypatch, runtime, {"home"}))
    study = _lit(monkeypatch, runtime, {"study"})
    rooms = [
        runtime._resident_members_snapshot(NOON + step, study)[0]["current_room_id"]
        for step in range(0, 1800, 55)
    ]
    assert set(rooms) == {"study"}
    both = _lit(monkeypatch, runtime, {"home", "study"})
    for step in range(0, 300, 55):
        [snap] = runtime._resident_members_snapshot(NOON + 1800 + step, both)
    # The hold ends. Nobody is walked back for it: they go on from where they are.
    assert member.refuge is None and snap["coping"] is None


def test_deleting_the_refuge_room_ends_the_hold_and_the_coping(hass, monkeypatch):
    """A resident does not stay held by, or keep coping towards, a room that is gone."""
    runtime = _runtime(
        hass, rooms=("home", "kitchen"), residents=[_person("a", RUNNER)]
    )
    member = runtime.apartment.residents["a"]
    _readings(monkeypatch, runtime, {"home": 15.0, "kitchen": 22.0})
    runtime._resident_members_snapshot(NOON, {"home", "kitchen"})
    assert member.refuge["room_id"] == "kitchen"
    member.discomfort["cold"] = {
        "level": 50.0,
        "since": NOON,
        "at": NOON,
        "active": True,
        "coping": "move_warm",
        "coping_at": NOON,
        "refuge": "kitchen",
    }
    runtime.apartment.remove_space("kitchen")
    assert member.refuge is None
    entry = member.discomfort["cold"]
    assert (entry["refuge"], entry["coping"], entry["coping_at"]) == (None, None, 0.0)


def test_removing_the_room_a_resident_left_also_ends_the_hold(hass):
    """The hold names the origin as well; without that room it has no purpose."""
    runtime = _runtime(
        hass, rooms=("home", "kitchen"), residents=[_person("a", RUNNER)]
    )
    member = runtime.apartment.residents["a"]
    member.refuge = {"room_id": "home", "origin": "kitchen", "axis": "cold", "at": NOON}
    member.discomfort["cold"] = {
        "level": 50.0,
        "since": NOON,
        "at": NOON,
        "active": True,
        "coping": "move_warm",
        "coping_at": NOON,
        "refuge": "home",
    }
    runtime.apartment.remove_space("kitchen")
    assert member.refuge is None
    # Without this, refuge_room would keep the resident in "home" all episode.
    assert member.discomfort["cold"]["refuge"] is None


def test_a_hold_on_a_missing_room_is_ended_by_the_planner(hass, monkeypatch):
    """A saved refuge in a room that no longer exists is released, not obeyed."""
    runtime = _runtime(hass, rooms=("home",), residents=[_person("a", RUNNER)])
    member = runtime.apartment.residents["a"]
    _readings(monkeypatch, runtime, {"home": 15.0})
    member.refuge = {"room_id": "ghost", "origin": "home", "axis": "cold", "at": NOON}
    [snap] = runtime._resident_members_snapshot(NOON + 55, {"home"})
    assert member.refuge is None
    assert snap["current_room_id"] == "home"
