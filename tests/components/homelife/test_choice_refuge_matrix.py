"""What a flight from a bad room must not do (guards the CHOICE-02 work).

Hour of the day, how tired the resident is, where the bed stands, who it is and what
they fled from: each combination is run tick by tick. The rules are the ones the game
keeps today; a change to where residents go or lie down has to keep them.
"""

from itertools import product

import pytest

from custom_components.homelife.apartment import ResidentMember
from custom_components.homelife.room_perception import Reading

from .test_pet_bed import TICK, _at, _home

TICKS = 50
# Long enough for the discomfort to fade and a pet to settle again, and again.
SOAK = 981
ASLEEP = ("sleep", "nap", "charge")
# Day, deep night, and just before each end of the night.
HOURS = (9.0, 13.0, 2.0, 6.75, 21.75)
ENERGY = (10, 30, 45, 55, 90)
# The bed: in the room fled to, in the room left, in a third room, nowhere, or in a
# third room that is the bad one while the resident's own is fine. "pair" is a home
# of two bare rooms, the bed in the one fled to: fewer rooms take turns differently.
BEDS = ("refuge", "left", "third", "none", "bad", "pair")
# The cat takes to a person's bed, the dog to a pet bed.
KINDS = ("person_casual", "mori", "cat", "dog", "robot")
AXES = ("dry", "cold")


# Where a plan and a read of the tick already differ today, measured on f5fbcb6:
# (kind, bed, axis) -> "hour:energy,energy ...". To be mended, never added to.
DIFFERS = {
    ("cat", "left", "cold"): "9:30,45,55 13:45,55",
    ("cat", "left", "dry"): "9:30,45,55 13:45,55",
    ("cat", "none", "cold"): "9:30,45,55 13:45,55",
    ("cat", "none", "dry"): "9:30,45,55 13:45,55",
    ("cat", "third", "cold"): "9:30,45,55 13:45,55",
    ("cat", "third", "dry"): "9:30,45,55 13:45,55",
    ("dog", "left", "cold"): "9:30,45,55 13:45,55",
    ("dog", "left", "dry"): "9:30,45,55 13:45,55",
    ("dog", "none", "cold"): "9:30,45,55 13:45,55",
    ("dog", "none", "dry"): "9:30,45,55 13:45,55",
    ("dog", "third", "cold"): "9:30,45,55",
    ("dog", "third", "dry"): "9:30,45,55",
    ("mori", "left", "cold"): "2:55 6.75:10,30,45,55 9:10 21.75:10,30,45,55",
    ("mori", "left", "dry"): "2:55 6.75:10,30,45,55 9:10 21.75:10,30,45,55",
    ("mori", "third", "cold"): "6.75:10,30,45,55 9:10 21.75:10,30,45,55",
    ("mori", "third", "dry"): "6.75:10,30,45,55 9:10 21.75:10,30,45,55",
    ("person_casual", "left", "cold"): "2:55 6.75:10,30,45,55 9:10 21.75:10,30,45,55",
    ("person_casual", "left", "dry"): "2:55 6.75:10,30,45,55 9:10 21.75:10,30,45,55",
    ("person_casual", "third", "cold"): "6.75:10,30,45,55 9:10 21.75:10,30,45,55",
    ("person_casual", "third", "dry"): "6.75:10,30,45,55 9:10 21.75:10,30,45,55",
}


def _already_so(hour, energy, bed, kind, axis):
    for part in DIFFERS.get((kind, bed, axis), "").split():
        at, levels = part.split(":")
        if float(at) == hour and str(energy) in levels.split(","):
            return True
    return False


def _house(kind, bed):
    rest = {"robot": "charging_station", "dog": "pet_bed"}.get(kind, "bed")
    if bed == "pair":
        return {"home": ("chair",), "kitchen": (rest,)}
    # Something to sit at and something to do, so that there is more to take up.
    rooms = {"home": ["chair"], "kitchen": ["sofa", "computer"], "third": ["plant"]}
    if bed != "none":
        where = {"refuge": "kitchen", "left": "home"}.get(bed, "third")
        rooms[where].append(rest)
    return {name: tuple(kinds) for name, kinds in rooms.items()}


def _run(
    hass, monkeypatch, hour, energy, rooms, kind, humidity, temperature, ticks=TICKS
):
    """The plan of every tick, and everything a later read at that tick showed.

    ``humidity`` and ``temperature`` give a room's value at a tick; a room not named
    is comfortable.
    """
    start = _at(int(hour), int(hour % 1 * 60))
    member = ResidentMember("a", "a", kind, "home", energy=energy, hunger=95, fun=80)
    runtime = _home(hass, [member], rooms, start)
    step = [0]
    for name, values, good in (
        ("_room_humidity_readings", humidity, 50.0),
        ("_room_temperature_readings", temperature, 22.0),
    ):
        monkeypatch.setattr(
            runtime,
            name,
            lambda now, values=values, good=good: {
                room: Reading(
                    values[room](step[0]) if room in values else good,
                    "real",
                    0.0,
                    True,
                )
                for room in rooms
            },
        )
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    monkeypatch.setattr(runtime, "_lit_rooms", lambda: set(rooms))
    plans = []
    evaluate = runtime._evaluate_residents

    def recording(now, lit, *, update_plan, **kwargs):
        views = evaluate(now, lit, update_plan=update_plan, **kwargs)
        if update_plan:
            plans.append(dict(views[0]))
        return views

    monkeypatch.setattr(runtime, "_evaluate_residents", recording)
    seen = []
    for n in range(ticks):
        step[0] = n
        now = start + n * TICK
        before = dict(member.refuge or {})
        plans.clear()
        runtime._advance_world(now)
        held = dict(member.refuge or {})
        [read] = runtime._evaluate_residents(now, set(rooms), update_plan=False)
        seen.append((before, held, plans[-1], read, dict(member.refuge or {})))
    return seen


def _still(value):
    return lambda n: value


def _place(view):
    # A dozing tick is shown as sleep by a later read, before this change too.
    activity = "sleep" if view["activity"] == "nap" else view["activity"]
    return view["current_room_id"], activity, view["furniture_id"]


def _faults(ticks):
    """Which of the rules a run broke."""
    faults = []
    previous = None
    for before, held, plan, read, after in ticks:
        ended = bool(before) and not held
        # A plan and a later read can also differ with no flight at all (discomfort
        # that changes during the tick, a nap on its first tick): not asked here.
        if (before or held or after) and (
            _place(plan) != _place(read) or held != after
        ):
            faults.append("plan_read")
        # Who lay down stays where they lie.
        if (
            ended
            and previous["activity"] in ASLEEP
            and previous["furniture_id"]
            and (
                plan["activity"] not in ASLEEP
                or plan["furniture_id"] != previous["furniture_id"]
            )
        ):
            faults.append("moved_sleeper")
        previous = plan
    return faults


def test_every_way_a_flight_goes(hass, monkeypatch):
    broken = {}
    for case in product(HOURS, ENERGY, BEDS, KINDS, AXES):
        hour, energy, bed, kind, axis = case
        worst = "third" if bed == "bad" else "home"
        bad = {worst: _still(20.0 if axis == "dry" else 12.0)}
        ticks = _run(
            hass,
            monkeypatch,
            hour,
            energy,
            _house(kind, bed),
            kind,
            bad if axis == "dry" else {},
            bad if axis == "cold" else {},
        )
        for fault in _faults(ticks):
            broken.setdefault(fault, []).append(case)
    new = {
        rule: left
        for rule, cases in broken.items()
        if (
            left := sorted(
                {c for c in cases if rule != "plan_read" or not _already_so(*c)}
            )
        )
    }
    report = {rule: (len(cases), cases[:4]) for rule, cases in new.items()}
    assert not report, report


def test_a_sleeping_pet_is_not_shuttled_after_a_flight(hass, monkeypatch):
    """A dog that got away from dry air, over the hours after it feels better."""
    rooms = {
        "home": ("chair",),
        "kitchen": ("sofa", "computer"),
        "third": ("plant", "pet_bed"),
    }
    ticks = _run(
        hass, monkeypatch, 7.0, 50, rooms, "dog", {"third": _still(20.0)}, {}, SOAK
    )
    moves, previous = 0, None
    for _, _, plan, read, _ in ticks:
        assert _place(plan) == _place(read)
        asleep = plan["activity"] in ASLEEP
        if asleep and previous:
            moves += previous != plan["current_room_id"]
        previous = plan["current_room_id"] if asleep else None
    assert moves <= 2


@pytest.mark.parametrize("then", [18.0, 12.0])
def test_a_refuge_that_turns_bad_shows_one_scene(hass, monkeypatch, then):
    """The room fled to turns as bad as the one left, ending the flight."""
    ends, wrong = 0, []
    for kind, energy, hour in product(
        ("dog", "person_casual", "mori"), (10, 30, 45, 60), (9, 13, 2, 23)
    ):
        rooms = {
            "home": ("chair",),
            "kitchen": ("pet_bed" if kind == "dog" else "bed",),
        }
        temperature = {
            "home": _still(12.0),
            "kitchen": lambda n: 22.0 if n < 25 else then,
        }
        ticks = _run(
            hass, monkeypatch, hour, energy, rooms, kind, {}, temperature, ticks=30
        )
        for before, held, plan, read, _ in ticks:
            if before and not held:
                ends += 1
                if _place(plan) != _place(read):
                    wrong.append((kind, energy, hour))
    assert ends
    assert not wrong
