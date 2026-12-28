"""Air and temperature objects: thermometer, humidifier, fan and what they react to."""

import pytest

from custom_components.homelife import feelings
from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Furniture,
    ResidentMember,
)
from custom_components.homelife.planner.const import (
    EMPTY_TANK,
    REFILL_WATER,
    THERMOMETER_GLANCE,
)
from custom_components.homelife.planner.device_inputs import _ambient_due
from custom_components.homelife.planner.tick import TANK_PERIOD, TANK_TURNS, _tank_due

from .test_coping import HOMEBODY, NOON, _by_id, _person, _readings, _runtime
from .test_humidity_light import _setup

TICK = 55


def _capture(monkeypatch, pick=None):
    """Record the coping options offered; choose ``pick`` when offered, else the first."""
    seen: list[list[str]] = []

    def choose(level, traits, values, options, key):
        keys = list(options)
        seen.append(keys)
        return pick if pick in keys else keys[0]

    monkeypatch.setattr(feelings, "choose_coping", choose)
    return seen


def _one(runtime, now=NOON):
    [view] = runtime._resident_members_snapshot(now, {"home"})
    return view


def _quiet_runtime(hass, monkeypatch, furniture, residents=None):
    runtime = _runtime(
        hass, furniture=furniture, residents=residents or [_person("a", HOMEBODY)]
    )
    _readings(monkeypatch, runtime, {})
    return runtime


def test_air_objects_have_sizes():
    assert FURNITURE_SIZES["thermometer"] == (6, 6)
    assert FURNITURE_SIZES["humidifier"] == (12, 12)
    assert FURNITURE_SIZES["fan"] == (14, 14)


# -- Coping options -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("temperature", "kinds", "expected", "absent"),
    [
        (34.0, [], [], ["fan", "check_thermometer"]),
        (34.0, ["fan"], ["fan"], ["check_thermometer"]),
        (34.0, ["thermometer"], ["check_thermometer"], ["fan"]),
        (14.0, ["thermometer"], ["check_thermometer"], ["fan"]),
        (14.0, ["fan"], [], ["fan", "check_thermometer"]),
        (14.0, [], [], ["check_thermometer"]),
    ],
)
def test_temperature_options_appear_only_with_their_object(
    hass, monkeypatch, temperature, kinds, expected, absent
):
    furniture = [
        Furniture(f"{kind}0", "home", kind, 30 + 10 * n, 30)
        for n, kind in enumerate(kinds)
    ]
    runtime = _runtime(hass, furniture=furniture, residents=[_person("a", HOMEBODY)])
    _readings(monkeypatch, runtime, {"home": temperature})
    seen = _capture(monkeypatch)
    _one(runtime)
    assert seen
    offered = seen[0]
    assert all(kind in offered for kind in expected)
    assert all(kind not in offered for kind in absent)


def test_humidity_options_follow_the_unit_role(hass, monkeypatch):
    """A humidifier helps with dry air; a bound dehumidifier with damp air."""
    unit = Furniture("unit", "home", "humidifier", 30, 30)

    def offered(humidity, device_class):
        runtime = _setup(
            hass,
            monkeypatch,
            {"home": humidity},
            furniture=[unit],
            residents=[_person("a", HOMEBODY)],
        )
        if device_class:
            runtime.apartment.bindings["furniture:unit"] = "humidifier.unit"
            hass.states.async_set(
                "humidifier.unit", "off", {"device_class": device_class}
            )
        seen = _capture(monkeypatch)
        _one(runtime)
        return seen[0]

    assert "humidifier" in offered(12.0, None)
    assert "dehumidifier" not in offered(90.0, None)  # an unbound unit is a humidifier
    assert "humidifier" in offered(12.0, "humidifier")
    assert "dehumidifier" not in offered(12.0, "dehumidifier")
    assert "humidifier" not in offered(12.0, "dehumidifier")
    assert "dehumidifier" in offered(90.0, "dehumidifier")
    assert "humidifier" not in offered(90.0, "humidifier")


def test_homes_without_air_objects_offer_the_old_options(hass, monkeypatch):
    runtime = _setup(
        hass, monkeypatch, {"home": 12.0}, residents=[_person("a", HOMEBODY)]
    )
    seen = _capture(monkeypatch)
    _one(runtime)
    assert seen[0] == ["dry_rest"]
    runtime = _runtime(hass, residents=[_person("a", HOMEBODY)])
    _readings(monkeypatch, runtime, {"home": 34.0})
    _one(runtime)
    assert seen[1] == ["hot_rest"]


def test_chosen_air_object_coping_goes_to_the_object(hass, monkeypatch):
    runtime = _runtime(
        hass,
        furniture=[Furniture("fan0", "home", "fan", 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": 34.0})
    _capture(monkeypatch, "fan")
    view = _one(runtime)
    assert (view["activity"], view["furniture_kind"]) == ("hot_rest", "fan")
    assert view["coping"] == {"axis": "hot", "kind": "fan"}

    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 12.0},
        furniture=[Furniture("h0", "home", "humidifier", 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    _capture(monkeypatch, "humidifier")
    view = _one(runtime)
    assert (view["activity"], view["furniture_kind"]) == ("rest", "humidifier")
    assert view["coping"] == {"axis": "dry", "kind": "humidifier"}

    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 92.0},
        furniture=[Furniture("h0", "home", "humidifier", 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    runtime.apartment.bindings["furniture:h0"] = "humidifier.d"
    hass.states.async_set("humidifier.d", "on", {"device_class": "dehumidifier"})
    _capture(monkeypatch, "dehumidifier")
    view = _one(runtime)
    assert (view["activity"], view["furniture_kind"]) == ("rest", "humidifier")
    assert view["coping"] == {"axis": "humid", "kind": "dehumidifier"}


@pytest.mark.parametrize("temperature", [34.0, 14.0])
def test_thermometer_glance_is_short(hass, monkeypatch, temperature):
    runtime = _runtime(
        hass,
        furniture=[Furniture("t0", "home", "thermometer", 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": temperature})
    _capture(monkeypatch, "check_thermometer")
    view = _one(runtime)
    axis = "hot" if temperature > 25 else "cold"
    assert (view["activity"], view["furniture_kind"]) == ("rest", "thermometer")
    assert view["coping"] == {"axis": axis, "kind": "check_thermometer"}
    later = _one(runtime, NOON + THERMOMETER_GLANCE + 2 * TICK)
    assert later["coping"] == {"axis": axis, "kind": f"{axis}_rest"}
    assert later["furniture_kind"] is None


def test_new_coping_kinds_are_known_and_restored_with_defaults():
    kinds = ("fan", "check_thermometer", "humidifier", "dehumidifier")
    assert all(kind in feelings.COPING_WEIGHTS for kind in kinds)
    # A save from before these kinds existed gets every one of them back at the default.
    restored = feelings.clean_coping_value({"blanket": 0.9})
    assert restored["blanket"] == 0.9
    assert all(restored[kind] == feelings.DEFAULT_COPING_VALUE for kind in kinds)
    saved = feelings.clean_discomfort(
        {"hot": {"level": 40, "active": True, "coping": "fan", "coping_at": 5}}
    )
    assert saved["hot"]["coping"] == "fan"
    # A glance never counts as something learned.
    assert "check_thermometer" in feelings.PLAIN_COPING


# -- Reactions to real states ---------------------------------------------------------------


def _ambient_now(item_id="obj", due=True):
    """A time near noon when ambient reactions of ``item_id`` show (or do not)."""
    now = NOON
    while _ambient_due(item_id, now, "fresh_air") != due:
        now += 110
    return now


def _react(hass, monkeypatch, kind, entity, state, attributes=None, now=None, **kwargs):
    runtime = _quiet_runtime(
        hass, monkeypatch, [Furniture("obj", "home", kind, 50, 50)], **kwargs
    )
    runtime.apartment.bindings["furniture:obj"] = entity
    hass.states.async_set(entity, state, attributes or {})
    return _one(runtime, _ambient_now() if now is None else now)


def test_ambient_reactions_show_only_in_a_share_of_the_time(hass, monkeypatch):
    """An always-on purifier or floor heating never pins residents all day."""
    quiet = _ambient_now(due=False)
    for kind, entity, state, attributes in (
        ("air_purifier", "switch.p", "on", None),
        ("rug", "climate.floor", "heat", KOCOM),
    ):
        view = _react(hass, monkeypatch, kind, entity, state, attributes, now=quiet)
        assert view["activity"] not in ("fresh_air", "warm_floor")
    turns = range(0, 8 * 50)
    shown = {
        act: sum(_ambient_due("obj", NOON + t * 110, act) for t in turns)
        for act in ("fresh_air", "warm_floor")
    }
    assert shown == {"fresh_air": 50, "warm_floor": 100}
    assert sum(_ambient_due("obj", NOON + t * 110, "airflow") for t in turns) == 100


@pytest.mark.parametrize(
    ("entity", "state", "expected"),
    [
        ("switch.purifier_power", "on", "fresh_air"),
        ("fan.purifier", "on", "fresh_air"),
        ("switch.purifier_power", "off", None),
        ("fan.purifier", "unavailable", None),
        ("switch.purifier_power", "unknown", None),
    ],
)
def test_air_purifier_on_gives_a_clean_air_reaction(
    hass, monkeypatch, entity, state, expected
):
    view = _react(hass, monkeypatch, "air_purifier", entity, state)
    if expected:
        assert (view["activity"], view["furniture_kind"]) == (expected, "air_purifier")
        assert view["opening_id"] is None
    else:
        assert view["activity"] not in ("fresh_air", "airflow")


def test_a_fan_on_gives_airflow_and_off_or_missing_does_not(hass, monkeypatch):
    assert _react(hass, monkeypatch, "fan", "fan.f", "on")["activity"] == "airflow"
    assert _react(hass, monkeypatch, "fan", "switch.f", "on")["activity"] == "airflow"
    for state in ("off", "unavailable", "unknown"):
        assert _react(hass, monkeypatch, "fan", "fan.f", state)["activity"] != "airflow"


KOCOM = {"hvac_modes": ["off", "heat"], "hvac_action": "heating"}
SYSTEM_AC = {
    "hvac_modes": ["off", "cool", "fan_only", "dry", "auto"],
    "fan_modes": ["low", "high"],
}


def test_heat_only_climate_warms_the_floor_and_a_cooling_ac_blows_air(
    hass, monkeypatch
):
    view = _react(hass, monkeypatch, "rug", "climate.floor", "heat", KOCOM)
    assert (view["activity"], view["furniture_kind"]) == ("warm_floor", "rug")
    cat = ResidentMember(
        "p", "p", "cat", "home", needs_updated_at=NOON, traits=HOMEBODY
    )
    view = _react(
        hass, monkeypatch, "rug", "climate.floor", "heat", KOCOM, residents=[cat]
    )
    assert view["activity"] == "pet_bask"
    assert (
        _react(hass, monkeypatch, "air_conditioner", "climate.ac", "cool", SYSTEM_AC)[
            "activity"
        ]
        == "airflow"
    )
    heating_ac = {**SYSTEM_AC, "hvac_action": "heating"}
    assert (
        _react(hass, monkeypatch, "air_conditioner", "climate.ac", "heat", heating_ac)[
            "activity"
        ]
        == "airflow"
    )
    # No capability information keeps the old reading of a climate in heat.
    assert (
        _react(hass, monkeypatch, "rug", "climate.x", "heat")["activity"] == "airflow"
    )
    # Idle floor heating and an entity that is gone react to nothing.
    idle = {**KOCOM, "hvac_action": "idle"}
    assert _react(hass, monkeypatch, "rug", "climate.floor", "heat", idle)[
        "activity"
    ] not in ("warm_floor", "airflow")
    for state in ("off", "unavailable", "unknown"):
        assert _react(hass, monkeypatch, "rug", "climate.floor", state, KOCOM)[
            "activity"
        ] not in ("warm_floor", "airflow")


def test_reactions_never_call_a_service(hass, monkeypatch):
    calls = []
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *args, **kwargs: calls.append(args)
    )
    _react(hass, monkeypatch, "air_purifier", "switch.p", "on")
    _react(hass, monkeypatch, "rug", "climate.floor", "heat", KOCOM)
    _react(hass, monkeypatch, "fan", "fan.f", "on")
    runtime = _setup(
        hass,
        monkeypatch,
        {"home": 12.0},
        furniture=[Furniture("h0", "home", "humidifier", 30, 30)],
        residents=[_person("a", HOMEBODY)],
    )
    _one(runtime)
    assert calls == []


# -- The virtual tank chore ---------------------------------------------------------------------


def _chore_runtime(hass, monkeypatch, residents):
    runtime = _quiet_runtime(
        hass, monkeypatch, [Furniture("unit", "home", "humidifier", 50, 50)], residents
    )
    for member in runtime.apartment.residents.values():
        member.energy, member.hunger, member.fun = 90, 95, 90
    return runtime


def _due_slots(unit_id="unit", start=NOON // TICK, count=2 * TANK_PERIOD * 2 + 8):
    return [
        slot for slot in range(start, start + count) if _tank_due(unit_id, slot // 2)
    ]


def test_the_chore_window_is_rare_and_fixed():
    day = 86400 // TICK
    due = _due_slots(count=day)
    assert 0 < len(due) <= 2 * TANK_TURNS * 2 + 2
    assert due == _due_slots(count=day)
    assert _due_slots("unit") != _due_slots("other-unit")


def test_unbound_humidifier_is_refilled_in_its_window_by_a_person(hass, monkeypatch):
    runtime = _chore_runtime(hass, monkeypatch, [_person("a", HOMEBODY)])
    due = _due_slots()
    assert due
    for slot in due[: TANK_TURNS * 2]:
        now = slot * TICK
        first = _one(runtime, now)
        assert (first["activity"], first["furniture_kind"]) == (
            REFILL_WATER,
            "humidifier",
        )
        assert _one(runtime, now) == first  # a read again says the same
    inside = set(due)
    for slot in range(due[0] - 6, due[0] + 6):
        if slot not in inside:
            assert _one(runtime, slot * TICK)["activity"] != REFILL_WATER


def test_pets_never_do_the_chore(hass, monkeypatch):
    cat = ResidentMember(
        "p", "p", "cat", "home", needs_updated_at=NOON, traits=HOMEBODY
    )
    runtime = _chore_runtime(hass, monkeypatch, [cat])
    for slot in _due_slots()[: TANK_TURNS * 2]:
        assert _one(runtime, slot * TICK)["activity"] not in (REFILL_WATER, EMPTY_TANK)


def test_a_real_unit_does_not_get_the_virtual_chore_but_a_missing_one_does(
    hass, monkeypatch
):
    runtime = _chore_runtime(hass, monkeypatch, [_person("a", HOMEBODY)])
    slot = _due_slots()[0]
    runtime.apartment.bindings["furniture:unit"] = "humidifier.unit"
    hass.states.async_set("humidifier.unit", "off", {"device_class": "humidifier"})
    assert _one(runtime, slot * TICK)["activity"] != REFILL_WATER
    for state in ("unavailable", "unknown"):
        hass.states.async_set("humidifier.unit", state, {"device_class": "humidifier"})
        assert _one(runtime, slot * TICK)["activity"] == REFILL_WATER
    # An unavailable dehumidifier still says what it is: its tank is emptied.
    hass.states.async_set(
        "humidifier.unit", "unavailable", {"device_class": "dehumidifier"}
    )
    assert _one(runtime, slot * TICK)["activity"] == EMPTY_TANK
    # The bound entity is gone from the registry of states: still the virtual routine.
    hass.states.async_remove("humidifier.unit")
    assert _one(runtime, slot * TICK)["activity"] == REFILL_WATER


def test_one_person_at_a_unit_and_no_service_calls(hass, monkeypatch):
    calls = []
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *args, **kwargs: calls.append(args)
    )
    runtime = _chore_runtime(
        hass, monkeypatch, [_person("a", HOMEBODY), _person("b", HOMEBODY)]
    )
    now = _due_slots()[0] * TICK
    views = _by_id(runtime._resident_members_snapshot(now, {"home"}))
    chores = [v for v in views.values() if v["activity"] == REFILL_WATER]
    assert len(chores) <= 1
    assert calls == []


@pytest.mark.parametrize(
    ("mode", "action", "expected"),
    [
        ("heat", "heating", True),
        ("heat", "idle", False),
        ("off", "heating", False),
        ("unavailable", "heating", False),
        ("heat", None, False),
    ],
)
def test_boiler_controller_only_warms_the_floor_when_heating(
    hass, monkeypatch, mode, action, expected
):
    view = _react(
        hass, monkeypatch, "thermostat", "climate.boiler", mode, {"hvac_action": action}
    )
    assert (view["activity"] == "warm_floor") is expected
    assert view["activity"] != "airflow"
