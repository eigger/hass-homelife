"""Sleep rules in isolation, without a Home Assistant runtime."""

from dataclasses import replace
from types import SimpleNamespace

import pytest

from custom_components.homelife.planner import decide
from custom_components.homelife.planner.rules import sleep
from custom_components.homelife.planner.seats import _Seats
from custom_components.homelife.planner.sleep_places import Places

from .test_planner_rules import _who


def _item(kind, room="home"):
    return SimpleNamespace(kind=kind, id=kind, room_id=room)


def _rest(kind, activity, *items):
    tick = SimpleNamespace(
        entry_door=None,
        notices=None,
        lit_rooms=set(),
        warm_blankets=set(),
        slot_base=5,
        pet_beds={},
    )
    home = SimpleNamespace(
        furniture={i.id: i for i in items},
        spaces={"home", "away"},
        indoor_spaces=lambda: {"home", "away"},
    )
    who = _who(items)
    who.member.kind = kind
    who.member.energy = 30
    who.member.refuge = None
    who.member.planned_activity = activity
    start = SimpleNamespace(rose=None, slept=False, room_id="home")
    return tick, sleep.Rest(
        who, Places(tick, home, {}, {}), None, False, start, None, activity, None
    )


def test_priority_and_lazy_vacuum_query():
    tick, rest = _rest("person_casual", "sleep", _item("bed"))
    who = replace(rest.who, routine="sleep", dark_bedtime=True, dark_sleep_below=65)
    seats = _Seats()

    def fail(_who):
        pytest.fail("vacuum queried ahead of bedtime")

    assert decide.first(tick, who, seats, vacuum=fail).rule == "dark_bedtime"
    who = replace(who, washing=True)
    assert (
        decide.first(tick, who, seats, vacuum=lambda _: _item("vacuum")).rule
        == "vacuum_help"
    )
    assert decide.first(tick, who, seats).rule == "routine"
    who = replace(who, urgent_sleep=True, urgent_fun=True, nap_held=True)
    assert sleep.urgent(tick, who, seats) is None
    assert decide.first(tick, who, seats, vacuum=fail).rule == "urgent_sleep"


@pytest.mark.parametrize(("kind", "target"), [("cat", "bed"), ("robot", "armchair")])
def test_occupied_nap_target(kind, target):
    """The defensive fallback listed in compare_plans.UNREACHED."""
    sofa, chair, bed = _item("sofa"), _item("armchair"), _item("bed")
    tick, rest = _rest(kind, "nap", sofa, chair, bed)
    seats = _Seats()
    seats.take(sofa, "other")
    rest = replace(rest, target=sofa)
    found = sleep.furniture(tick, rest, seats)
    assert (found.activity, found.target_id) == ("nap", target)
    assert seats.empty(bed) and seats.empty(chair)
    seats.take(chair, "other")
    seats.take(bed, "other")
    assert sleep.furniture(tick, rest, seats).target_id is None


@pytest.mark.parametrize(
    ("kind", "activity", "expected"),
    [
        ("person_casual", "sleep", "tired_rest"),
        ("person_casual", "nap", "sweep"),
        ("mori", "sleep", "nap"),
        ("robot", "sleep", "nap"),
    ],
)
def test_no_place(kind, activity, expected):
    tick, rest = _rest(kind, activity)
    found = sleep.settle(tick, rest, _Seats())
    assert (found.activity, found.target_id) == (expected, None)
    assert found.rule == ("reservation" if kind == "robot" else "sleep_or_alarm")


def test_wake_alarm_keeps_the_bed_without_taking_it():
    bed = _item("bed", "away")
    tick, rest = _rest("person_casual", "sleep", bed)
    tick.notices = {"alarms": {"away": _item("alarm_clock", "away")}}
    seats = _Seats()
    found = sleep.settle(tick, rest, seats)
    assert (found.activity, found.target_id, found.room_id) == (
        "wake_alarm",
        "alarm_clock",
        "away",
    )
    assert found.record.whole == bed and found.record.slept_on == bed.id
    assert seats.empty(bed)
    rest.start.slept = True
    rise = sleep.settle(tick, rest, seats)
    assert (rise.activity, rise.record.rose) == ("rest", "away")
    assert rest.start.rose is None


def test_sleepers_rank_by_place_before_this_slot():
    tick, rest = _rest("person_casual", "sleep", _item("bed"), _item("sofa"))
    places, member = rest.places, rest.who.member
    entry = {"slot": tick.slot_base, "item": "sofa", "prev": "bed"}
    places.sleep_log[member.id] = entry
    assert places.sleeper_rank(member) == 0
    entry["prev"] = "sofa"
    assert places.sleeper_rank(member) == 1
    member.kind = "mori"
    assert places.sleeper_rank(member) == 2


def test_robot_charges_before_reserving_a_nap():
    station, sofa = _item("charging_station", "away"), _item("sofa")
    tick, rest = _rest("robot", "nap", sofa, station)
    rest = replace(rest, target=sofa)
    seats = _Seats()
    assert sleep.furniture(tick, rest, seats).record.whole is None
    found = sleep.settle(tick, rest, seats)
    assert found.rule == "meal_or_charge"
    assert (found.activity, found.room_id, found.record.whole) == (
        "charge",
        "away",
        station,
    )
    assert seats.empty(station) and seats.empty(sofa)
