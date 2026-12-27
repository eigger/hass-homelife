"""Warmth and charging objects: heater, electric blanket, charging station, circulator."""

import pytest

from custom_components.homelife import choice, feelings
from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Furniture,
    ResidentMember,
)
from custom_components.homelife.planner.device_inputs import _ambient_due
from custom_components.homelife.routine import advance_needs

from .test_climate_objects import KOCOM, SYSTEM_AC, _capture, _one, _quiet_runtime
from .test_coping import HOMEBODY, NOON, _by_id, _person, _readings, _runtime

TICK = 55


def _pet(kind="cat", name="p", energy=10.0):
    return ResidentMember(
        name,
        name,
        kind,
        "home",
        energy=energy,
        needs_updated_at=NOON,
        traits=HOMEBODY,
    )


def _robot(name="r", energy=10.0):
    return _pet("robot", name, energy)


def test_warmth_objects_have_sizes():
    assert FURNITURE_SIZES["heater"] == (14, 12)
    assert FURNITURE_SIZES["electric_blanket"] == (26, 30)
    assert FURNITURE_SIZES["charging_station"] == (12, 12)
    assert FURNITURE_SIZES["circulator"] == (12, 12)


# -- Coping options -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("temperature", "furniture", "expected", "absent"),
    [
        (14.0, [("heater", 30, 30)], ["heater"], ["electric_blanket", "fan"]),
        (
            14.0,
            [("electric_blanket", 30, 30), ("bed", 30, 60)],
            ["electric_blanket", "bed_rest"],
            ["heater"],
        ),
        (
            14.0,
            [("electric_blanket", 30, 30), ("sofa", 30, 60)],
            ["electric_blanket"],
            ["heater", "bed_rest"],
        ),
        # A blanket with nothing to lie on is not an option; nor is a heater when hot.
        (14.0, [("electric_blanket", 30, 30)], [], ["electric_blanket", "heater"]),
        (14.0, [("charging_station", 30, 30)], [], ["heater", "electric_blanket"]),
        (34.0, [("heater", 30, 30)], [], ["heater", "electric_blanket"]),
        (34.0, [("circulator", 30, 30)], ["fan"], ["heater"]),
        (14.0, [("circulator", 30, 30)], [], ["fan", "heater"]),
    ],
)
def test_warmth_options_appear_only_with_their_object(
    hass, monkeypatch, temperature, furniture, expected, absent
):
    items = [
        Furniture(f"{kind}{n}", "home", kind, x, y)
        for n, (kind, x, y) in enumerate(furniture)
    ]
    runtime = _runtime(hass, furniture=items, residents=[_person("a", HOMEBODY)])
    _readings(monkeypatch, runtime, {"home": temperature})
    seen = _capture(monkeypatch)
    _one(runtime)
    assert seen
    assert all(kind in seen[0] for kind in expected)
    assert all(kind not in seen[0] for kind in absent)


def test_homes_without_warmth_objects_offer_the_old_options(hass, monkeypatch):
    runtime = _runtime(hass, residents=[_person("a", HOMEBODY)])
    _readings(monkeypatch, runtime, {"home": 14.0})
    seen = _capture(monkeypatch)
    _one(runtime)
    assert seen[0] == ["cold_rest"]


def test_new_coping_kinds_are_known_cold_and_restored_with_defaults():
    for kind in ("heater", "electric_blanket"):
        assert kind in feelings.COPING_WEIGHTS
        assert feelings.COPING_AXIS[kind] == "cold"
        assert kind not in feelings.PLAIN_COPING
    restored = feelings.clean_coping_value({"blanket": 0.9})
    assert restored["blanket"] == 0.9
    assert restored["heater"] == feelings.DEFAULT_COPING_VALUE
    assert restored["electric_blanket"] == feelings.DEFAULT_COPING_VALUE


def test_chosen_heater_coping_warms_hands_at_the_heater(hass, monkeypatch):
    runtime = _runtime(
        hass,
        furniture=[Furniture("h0", "home", "heater", 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": 14.0})
    _capture(monkeypatch, "heater")
    view = _one(runtime)
    assert (view["activity"], view["furniture_kind"]) == ("warm_hands", "heater")
    assert view["coping"] == {"axis": "cold", "kind": "heater"}


def test_chosen_electric_blanket_coping_lies_on_the_bed_or_sofa_it_covers(
    hass, monkeypatch
):
    runtime = _runtime(
        hass,
        furniture=[
            Furniture("blanket", "home", "electric_blanket", 20, 20),
            Furniture("bed0", "home", "bed", 80, 80),
            Furniture("sofa0", "home", "sofa", 22, 24),
        ],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": 14.0})
    _capture(monkeypatch, "electric_blanket")
    view = _one(runtime)
    assert view["coping"] == {"axis": "cold", "kind": "electric_blanket"}
    # The nearest piece is the sofa: a nap there, not sleep in the far bed.
    assert (view["activity"], view["furniture_kind"]) == ("nap", "sofa")

    runtime.apartment.furniture["blanket"] = Furniture(
        "blanket", "home", "electric_blanket", 78, 78
    )
    for member in runtime.apartment.residents.values():
        member.discomfort = {}
    view = _one(runtime, NOON + 40 * TICK)
    assert view["coping"] == {"axis": "cold", "kind": "electric_blanket"}
    assert (view["activity"], view["furniture_kind"]) == ("sleep", "bed")


# -- Heater reactions ---------------------------------------------------------------------


def _warm_now(item_id="obj", due=True):
    """A time near noon when a warm-hands reaction of ``item_id`` shows (or does not)."""
    now = NOON
    while _ambient_due(item_id, now, "warm_hands") != due:
        now += 110
    return now


def _heat(hass, monkeypatch, entity, state, attributes=None, now=None, **kwargs):
    runtime = _quiet_runtime(
        hass, monkeypatch, [Furniture("obj", "home", "heater", 50, 50)], **kwargs
    )
    runtime.apartment.bindings["furniture:obj"] = entity
    hass.states.async_set(entity, state, attributes or {})
    return _one(runtime, _warm_now() if now is None else now)


def test_heater_reaction_is_throttled(hass, monkeypatch):
    """A heater that stays on all day never pins residents."""
    quiet = _warm_now(due=False)
    view = _heat(hass, monkeypatch, "switch.heater", "on", now=quiet)
    assert view["activity"] != "warm_hands"
    turns = range(0, 8 * 50)
    shown = sum(_ambient_due("obj", NOON + t * 110, "warm_hands") for t in turns)
    assert shown == 100
    assert 0 < shown < len(turns)


@pytest.mark.parametrize(
    ("entity", "state", "attributes", "expected"),
    [
        ("switch.heater", "on", None, True),
        ("climate.heater", "heat", {"hvac_action": "heating"}, True),
        ("climate.heater", "heat", None, True),
        ("climate.heater", "heat", {"hvac_action": "idle"}, False),
        ("climate.heater", "heat", {"hvac_action": "off"}, False),
        ("climate.heater", "off", {"hvac_action": "heating"}, False),
        ("climate.heater", "cool", {"hvac_action": "cooling"}, False),
        ("switch.heater", "off", None, False),
        ("switch.heater", "unavailable", None, False),
        ("switch.heater", "unknown", None, False),
        ("climate.heater", "unavailable", None, False),
        ("climate.heater", "unknown", None, False),
        # Another entity of the same device says nothing about the heating.
        ("binary_sensor.heater_fault", "on", None, False),
        ("sensor.heater_state", "on", None, False),
        ("fan.heater", "on", None, False),
    ],
)
def test_heater_reacts_only_to_real_heating(
    hass, monkeypatch, entity, state, attributes, expected
):
    view = _heat(hass, monkeypatch, entity, state, attributes)
    if expected:
        assert (view["activity"], view["furniture_kind"]) == ("warm_hands", "heater")
    else:
        assert view["activity"] not in ("warm_hands", "warm_floor", "airflow")


def test_a_heat_only_climate_on_a_heater_is_hands_not_floor(hass, monkeypatch):
    view = _heat(hass, monkeypatch, "climate.floor", "heat", KOCOM)
    assert view["activity"] == "warm_hands"
    # An air conditioner heating still blows air, as before.
    runtime = _quiet_runtime(
        hass, monkeypatch, [Furniture("obj", "home", "air_conditioner", 50, 50)]
    )
    runtime.apartment.bindings["furniture:obj"] = "climate.ac"
    hass.states.async_set("climate.ac", "heat", {**SYSTEM_AC, "hvac_action": "heating"})
    assert _one(runtime, _warm_now())["activity"] == "airflow"


def test_an_unbound_heater_gives_no_reaction(hass, monkeypatch):
    runtime = _quiet_runtime(
        hass, monkeypatch, [Furniture("obj", "home", "heater", 50, 50)]
    )
    assert _one(runtime, _warm_now())["activity"] != "warm_hands"


# -- Circulator ---------------------------------------------------------------------------


def _fan_react(hass, monkeypatch, kind, entity, state):
    runtime = _quiet_runtime(
        hass, monkeypatch, [Furniture("obj", "home", kind, 50, 50)]
    )
    runtime.apartment.bindings["furniture:obj"] = entity
    hass.states.async_set(entity, state)
    return _one(runtime, _warm_now())


@pytest.mark.parametrize("entity", ["fan.c", "switch.c"])
def test_a_circulator_reacts_like_a_fan(hass, monkeypatch, entity):
    view = _fan_react(hass, monkeypatch, "circulator", entity, "on")
    assert (view["activity"], view["furniture_kind"]) == ("airflow", "circulator")
    for state in ("off", "unavailable", "unknown"):
        assert (
            _fan_react(hass, monkeypatch, "circulator", entity, state)["activity"]
            != "airflow"
        )


def test_a_circulator_is_chosen_like_a_fan_when_hot(hass, monkeypatch):
    runtime = _runtime(
        hass,
        furniture=[Furniture("c0", "home", "circulator", 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": 34.0})
    _capture(monkeypatch, "fan")
    view = _one(runtime)
    assert (view["activity"], view["furniture_kind"]) == ("hot_rest", "circulator")
    assert view["coping"] == {"axis": "hot", "kind": "fan"}


def test_circulator_is_not_a_leisure_destination(hass, monkeypatch):
    runtime = _quiet_runtime(
        hass,
        monkeypatch,
        [
            Furniture("c0", "home", "circulator", 30, 30),
            Furniture("h0", "home", "heater", 60, 30),
            Furniture("b0", "home", "electric_blanket", 30, 60),
            Furniture("s0", "home", "charging_station", 60, 60),
        ],
    )
    for turn in range(0, 60):
        view = _one(runtime, NOON + turn * 2 * TICK)
        assert view["furniture_kind"] not in (
            "circulator",
            "heater",
            "electric_blanket",
            "charging_station",
        ) or view["activity"] in ("warm_hands",)


# -- Electric blanket as a pet spot -----------------------------------------------------------


def _sleeping_cat(hass, monkeypatch, furniture, blanket_state=None, cats=1):
    runtime = _quiet_runtime(
        hass,
        monkeypatch,
        furniture,
        [_pet(name=f"cat{n}") for n in range(cats)],
    )
    if blanket_state is not None:
        runtime.apartment.bindings["furniture:blanket"] = "switch.blanket"
        hass.states.async_set("switch.blanket", blanket_state)
    return runtime


def _kinds(runtime):
    return {
        view["id"]: view["furniture_kind"]
        for view in runtime._resident_members_snapshot(NOON, {"home"})
    }


@pytest.mark.parametrize(
    ("state", "uses_blanket"),
    [(None, True), ("on", True), ("off", False), ("unavailable", False)],
)
def test_a_pet_curls_up_on_a_blanket_that_is_on_or_not_connected(
    hass, monkeypatch, state, uses_blanket
):
    runtime = _sleeping_cat(
        hass,
        monkeypatch,
        [Furniture("blanket", "home", "electric_blanket", 30, 30)],
        state,
    )
    view = _one(runtime)
    if uses_blanket:
        assert view["furniture_kind"] == "electric_blanket"
        assert view["activity"] in ("sleep", "nap")
    else:
        assert view["furniture_kind"] != "electric_blanket"


def test_pet_spot_order_is_pet_bed_then_blanket_then_rug(hass, monkeypatch):
    runtime = _sleeping_cat(
        hass,
        monkeypatch,
        [
            Furniture("rug0", "home", "rug", 30, 70),
            Furniture("blanket", "home", "electric_blanket", 50, 30),
            Furniture("bed0", "home", "pet_bed", 70, 70),
        ],
        cats=3,
    )
    assert sorted(_kinds(runtime).values(), key=str) == [
        "electric_blanket",
        "pet_bed",
        "rug",
    ]
    # With a blanket that is off, the rug is the second choice after the pet bed.
    runtime.apartment.bindings["furniture:blanket"] = "switch.blanket"
    hass.states.async_set("switch.blanket", "off")
    kinds = list(_kinds(runtime).values())
    assert "electric_blanket" not in kinds
    assert kinds.count("pet_bed") == 1


def test_a_rug_alone_or_with_an_off_blanket_changes_nothing(hass, monkeypatch):
    base = _sleeping_cat(hass, monkeypatch, [Furniture("rug0", "home", "rug", 30, 70)])
    before = _one(base)
    assert before["furniture_kind"] != "rug"
    runtime = _sleeping_cat(
        hass,
        monkeypatch,
        [
            Furniture("rug0", "home", "rug", 30, 70),
            Furniture("blanket", "home", "electric_blanket", 50, 30),
        ],
        "off",
    )
    after = _one(runtime)
    assert (after["activity"], after["furniture_kind"]) == (
        before["activity"],
        before["furniture_kind"],
    )


# -- Charging station -------------------------------------------------------------------------


def _station_runtime(hass, monkeypatch, residents, stations=1):
    furniture = [
        Furniture(f"station{n}", "home", "charging_station", 30 + 20 * n, 30)
        for n in range(stations)
    ]
    return _quiet_runtime(hass, monkeypatch, furniture, residents)


def test_a_tired_robot_charges_at_a_free_station(hass, monkeypatch):
    runtime = _station_runtime(hass, monkeypatch, [_robot()])
    view = _one(runtime)
    assert (view["activity"], view["furniture_kind"]) == (
        "charge",
        "charging_station",
    )
    assert _one(runtime) == view  # a read again says the same


def test_a_rested_robot_does_not_charge(hass, monkeypatch):
    runtime = _station_runtime(hass, monkeypatch, [_robot(energy=95.0)])
    assert _one(runtime)["activity"] != "charge"


def test_one_robot_per_station_the_other_carries_on_unchanged(hass, monkeypatch):
    runtime = _station_runtime(hass, monkeypatch, [_robot("r1"), _robot("r2")])
    views = _by_id(runtime._resident_members_snapshot(NOON, {"home"}))
    charging = [view for view in views.values() if view["activity"] == "charge"]
    assert len(charging) == 1
    other = next(view for view in views.values() if view["activity"] != "charge")
    # It does what a robot without any station does.
    plain = _quiet_runtime(hass, monkeypatch, [], [_robot(other["id"])])
    assert _one(plain)["activity"] == other["activity"]
    assert other["furniture_kind"] != "charging_station"
    # A second station takes it in.
    runtime = _station_runtime(
        hass, monkeypatch, [_robot("r1"), _robot("r2")], stations=2
    )
    views = runtime._resident_members_snapshot(NOON, {"home"})
    assert sorted(view["activity"] for view in views) == ["charge", "charge"]
    assert len({view["furniture_id"] for view in views}) == 2


@pytest.mark.parametrize("kind", ["person_casual", "cat", "dog", "mori"])
def test_only_robots_charge(hass, monkeypatch, kind):
    runtime = _station_runtime(hass, monkeypatch, [_pet(kind, "x")])
    view = _one(runtime)
    assert view["activity"] != "charge"
    assert view["furniture_kind"] != "charging_station"


def test_a_robot_without_a_station_behaves_as_before(hass, monkeypatch):
    runtime = _quiet_runtime(hass, monkeypatch, [], [_robot()])
    view = _one(runtime)
    assert view["activity"] in ("sleep", "nap", "tired_rest", "sweep")
    assert view["activity"] != "charge"
    bed = _quiet_runtime(
        hass, monkeypatch, [Furniture("bed0", "home", "bed", 50, 50)], [_robot()]
    )
    assert _one(bed)["furniture_kind"] == "bed"


def test_a_station_beats_a_bed_for_a_tired_robot(hass, monkeypatch):
    runtime = _quiet_runtime(
        hass,
        monkeypatch,
        [
            Furniture("bed0", "home", "bed", 50, 50),
            Furniture("station0", "home", "charging_station", 30, 30),
        ],
        [_robot()],
    )
    view = _one(runtime)
    assert (view["activity"], view["furniture_kind"]) == (
        "charge",
        "charging_station",
    )


def test_charging_recovers_energy_and_habit_exactly_like_sleep():
    def after(activity):
        member = _robot(energy=20.0)
        member.planned_activity = activity
        advance_needs(member, NOON + 2 * 3600, lambda ts: 12)
        return member.energy, member.hunger, member.fun, dict(member.habits)

    charge = after("charge")
    assert charge == after("sleep")
    assert charge[0] > 20.0 + 30


def test_a_charging_robot_counts_as_asleep_for_the_card(hass, monkeypatch):
    runtime = _station_runtime(hass, monkeypatch, [_robot()])
    runtime.snapshot(NOON)
    awake = runtime._awake_residents(NOON)
    assert awake == []


# -- Nothing is ever controlled ---------------------------------------------------------------


def test_warmth_reactions_never_call_a_service(hass, monkeypatch):
    calls = []
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *args, **kwargs: calls.append(args)
    )
    _heat(hass, monkeypatch, "switch.heater", "on")
    _heat(hass, monkeypatch, "climate.heater", "heat", KOCOM)
    _fan_react(hass, monkeypatch, "circulator", "fan.c", "on")
    runtime = _sleeping_cat(
        hass,
        monkeypatch,
        [Furniture("blanket", "home", "electric_blanket", 30, 30)],
        "on",
    )
    _one(runtime)
    _one(_station_runtime(hass, monkeypatch, [_robot()]))
    runtime = _runtime(
        hass,
        furniture=[
            Furniture("h0", "home", "heater", 30, 30),
            Furniture("b0", "home", "electric_blanket", 30, 60),
            Furniture("bed0", "home", "bed", 30, 60),
        ],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": 14.0})
    _capture(monkeypatch, "heater")
    _one(runtime)
    assert calls == []


def test_robots_prefer_local_then_remote_station_over_bed(hass, monkeypatch):
    runtime = _runtime(
        hass,
        rooms=("home", "away"),
        furniture=[
            Furniture("a", "away", "charging_station", 20, 20),
            Furniture("z", "home", "charging_station", 20, 20),
            Furniture("bed", "home", "bed", 60, 60),
        ],
        residents=[_robot("r1"), _robot("r2"), _robot("r3")],
    )
    _readings(monkeypatch, runtime, {})
    views = _by_id(runtime._resident_members_snapshot(NOON, {"home", "away"}))
    assert {
        rid: (v["activity"], v["current_room_id"], v["furniture_id"])
        for rid, v in views.items()
    } == {
        "r1": ("charge", "home", "z"),
        "r2": ("charge", "away", "a"),
        "r3": ("sleep", "home", "bed"),
    }


def test_mori_reserves_remote_bed_then_whole_sofa(hass, monkeypatch):
    runtime = _runtime(
        hass,
        rooms=("home", "away"),
        furniture=[
            Furniture("bed", "away", "bed", 20, 20),
            Furniture("sofa", "away", "sofa", 65, 60),
        ],
        residents=[_pet("mori", name) for name in ("m1", "m2", "m3")],
    )
    _readings(monkeypatch, runtime, {})
    views = _by_id(runtime._resident_members_snapshot(NOON, {"home", "away"}))
    assert {
        rid: (v["activity"], v["current_room_id"], v["furniture_id"])
        for rid, v in views.items()
    } == {
        "m1": ("sleep", "away", "bed"),
        "m2": ("nap", "away", "sofa"),
        "m3": ("nap", "home", None),
    }


def test_night_sleep_uses_free_station_and_bed_in_another_room(hass, monkeypatch):
    monkeypatch.setattr("homeassistant.util.dt.as_local", lambda value: value)
    runtime = _runtime(
        hass,
        rooms=("home", "away"),
        furniture=[
            Furniture("station", "away", "charging_station", 20, 20),
            Furniture("bed", "away", "bed", 65, 60),
            Furniture("sofa", "home", "sofa", 50, 50),
        ],
        residents=[_robot(energy=60), _pet("mori", "s", energy=60)],
    )
    _readings(monkeypatch, runtime, {})
    views = _by_id(runtime._resident_members_snapshot(23 * 3600, {"home", "away"}))
    assert (views["r"]["activity"], views["r"]["furniture_id"]) == ("charge", "station")
    assert (views["s"]["activity"], views["s"]["furniture_id"]) == ("sleep", "bed")


def test_charging_robot_leaves_its_planned_nap_spot_free(hass, monkeypatch):
    monkeypatch.setattr("homeassistant.util.dt.as_local", lambda value: value)
    bed = Furniture("bed", "home", "bed", 65, 60)
    runtime = _runtime(
        hass,
        rooms=("home", "away"),
        furniture=[Furniture("station", "away", "charging_station", 20, 20), bed],
        residents=[_robot(energy=55), _pet("mori", "s")],
    )
    _readings(monkeypatch, runtime, {})

    planned = []

    def nap(self, member, start, home, now, **kwargs):
        planned.append(member.id)
        return choice.Pick(
            choice.Choice("nap", "home", "bed", "bed", now, now + 900, now, now)
        )

    monkeypatch.setattr("custom_components.homelife.room_choice.ChoiceMixin._pick", nap)
    views = _by_id(runtime._resident_members_snapshot(NOON, {"home", "away"}))
    assert "r" in planned
    assert views["r"]["activity"] == "charge"
    assert views["s"]["furniture_id"] == "bed"
