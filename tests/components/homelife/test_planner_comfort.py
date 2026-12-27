"""Coping decisions see earlier moves, but only commit changes live state."""

from copy import deepcopy
from types import SimpleNamespace

import pytest

from custom_components.homelife import air, feelings
from custom_components.homelife.apartment import Furniture
from custom_components.homelife.planner import commit, decide
from custom_components.homelife.planner.rules import comfort
from custom_components.homelife.room_perception import Reading

from .test_coping import NOON, RUNNER, _person
from .test_planner_rules import NOBODY_SITS, _who


def _reading(value):
    return Reading(value, "real", 0.0, True)


def _tick():
    return SimpleNamespace(
        now=NOON,
        entry_door=None,
        decision_at=NOON,
        heat_phases={"a": 0},
        temp_readings={"home": _reading(22), "away": _reading(22)},
        humidity_readings={"home": _reading(50), "away": _reading(50)},
        air_readings={
            "co2": {"home": _reading(450), "away": _reading(2400)},
            "pm25": {},
        },
        rooms={"home", "away"},
        room_items={},
        window_rooms=set(),
        purifier_rooms=set(),
        humidifier_roles={},
        weather="sunny",
        lit_rooms={"away"},
        lux_readings={},
    )


def _prepare(tick, member, *, ended=False):
    return comfort.prepare(
        tick,
        member,
        "home",
        pinned=False,
        reaction=None,
        refuge_ended=ended,
        curled_up=False,
        air_free=True,
        air_left=None,
        air_moved=-1e12,
    )


@pytest.mark.parametrize("axis", ["cold", "humid"])
def test_sense_the_room_reached_by_the_previous_choice(axis, monkeypatch):
    tick = _tick()
    member = _person("a", RUNNER)
    before = deepcopy(member)
    if axis == "cold":
        tick.temp_readings["home"] = _reading(10)
        tick.humidity_readings["away"] = _reading(95)
        choice = "move_warmer"
    else:
        tick.humidity_readings["home"] = _reading(95)
        choice = "move_drier"
    monkeypatch.setattr(feelings, "choose_coping", lambda *args: choice)
    result = _prepare(tick, member)
    assert result.room_id == "away"
    assert result.climate_axis == result.comfort == axis
    assert result.record.discomfort["humid"]["active"]
    assert result.record.discomfort["stuffy"]["active"]
    assert result.record.refuge["axis"] == axis
    assert member == before


def test_air_flight_waits_for_commit(monkeypatch):
    tick = _tick()
    tick.air_readings["co2"] = {"home": _reading(2400), "away": _reading(450)}
    member = _person("a", RUNNER)
    home = SimpleNamespace(
        _air_holds={}, _air_moved={}, _air_left={}, _world_dirty=False
    )
    monkeypatch.setattr(feelings, "choose_coping", lambda *args: air.MOVE_FRESH)
    result = _prepare(tick, member)
    assert not member.discomfort
    assert result.room_id == "away"
    commit.comfort(home, member, result.record)
    assert home._world_dirty and member.discomfort["stuffy"]["ran"]
    assert home._air_moved == home._air_left == {"a": NOON}
    assert home._air_holds["a"]["room_id"] == "away"


def test_release_and_episode_learning_are_private_until_commit():
    tick = _tick()
    member = _person("a", RUNNER)
    member.relationship["events"] = []
    member.refuge = {"axis": "hot", "room_id": "away", "origin": "home", "at": 0}
    member.discomfort["hot"] = dict(
        active=True,
        level=95,
        since=0,
        at=0,
        coping="move_cooler",
        coping_at=0,
        refuge="away",
    )
    before = deepcopy(member)
    result = _prepare(tick, member, ended=True)
    assert member == before
    home = SimpleNamespace(_world_dirty=False)
    commit.comfort(home, member, result.record)
    assert home._world_dirty and member.refuge is None
    assert "hot" not in member.discomfort
    assert "move_cooler" in member.coping_value
    assert member.traits["independence"] > before.traits["independence"]
    assert member.relationship["events"][-1]["key"] == "moved_hot"


def test_missing_target_proposes_rest_without_learning():
    member = _person("a", RUNNER)
    member.discomfort["cold"] = {"coping": "heater"}
    before = deepcopy(member)
    who = _who(member=member, climate_axis="cold")
    proposal = comfort.climate(_tick(), who, NOBODY_SITS)
    assert proposal.activity == proposal.coping_kind == "cold_rest"
    assert proposal.climate_coped is False
    assert member == before


def test_urgent_fun_precedes_climate():
    member = _person("a", RUNNER)
    member.discomfort["cold"] = {"coping": "cold_rest"}
    for urgent, expected in ((True, "urgent_fun"), (False, "climate")):
        who = _who(member=member, climate_axis="cold", urgent_fun=urgent)
        assert decide.first(_tick(), who, NOBODY_SITS).rule == expected


def test_darkness_proposes_the_lit_desk_without_moving_the_reader(monkeypatch):
    tick = _tick()
    desk = Furniture("desk", "away", "desk", 50, 50)
    tick.room_items["away"] = [desk]
    member = _person("a", RUNNER)
    before = deepcopy(member)
    monkeypatch.setattr(feelings, "choose_coping", lambda *args: "move_lit")
    result = comfort.darkness(tick, member, "home", False, "read", None)
    assert (result.room_id, result.activity, result.target) == ("away", "read", desk)
    assert result.record.refuge["axis"] == "dark"
    assert member == before
