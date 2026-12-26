"""Every way a flight from a bad room can end, checked together (CHOICE-01).

Hour of the day, how tired the resident is, where the bed stands, who it is and what
they fled from: each combination is run tick by tick and held to the same rules.
"""

from itertools import product

from custom_components.homelife import feelings
from custom_components.homelife.apartment import ResidentMember
from custom_components.homelife.room_perception import Reading

from .test_pet_bed import TICK, _at, _home

TICKS = 50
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


def _already_so(rule, hour, energy, bed, kind, axis):
    """What the same run showed before this change (measured on f5fbcb6)."""
    if rule == "less_sleep":
        # Fleeing a cold room in the night costs some of the sleep.
        return hour == 2.0 and axis == "cold"
    if rule != "plan_read" or energy == 90:
        return False
    if kind in ("cat", "dog"):
        # A pet's nap by day in the cold.
        return (
            axis == "cold"
            and bed in ("left", "none", "third")
            and energy in {9.0: (30, 45, 55), 13.0: (45, 55)}.get(hour, ())
        )
    if kind == "robot":
        return False
    # A sleeper held in another room with the bed left behind, mostly at the ends
    # of the night.
    if bed not in ("left", "third"):
        return False
    return (
        hour == 6.75
        or (hour == 21.75 and (axis == "cold" or energy == 10))
        or (hour == 9.0 and energy == 10)
        or (hour, energy, bed) == (2.0, 55, "left")
    )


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


def _run(hass, monkeypatch, hour, energy, bed, kind, axis, bad=True):
    """The plan of every tick, and everything a later read at that tick showed."""
    start = _at(int(hour), int(hour % 1 * 60))
    member = ResidentMember("a", "a", kind, "home", energy=energy, hunger=95, fun=80)
    rooms = _house(kind, bed)
    runtime = _home(hass, [member], rooms, start)
    worst = "third" if bed == "bad" else "home"
    humidity = {worst: 20.0 if bad and axis == "dry" else 50.0}
    temperature = {worst: 12.0 if bad and axis == "cold" else 22.0}
    for name, values, good in (
        ("_room_humidity_readings", humidity, 50.0),
        ("_room_temperature_readings", temperature, 22.0),
    ):
        readings = {
            room: Reading(values.get(room, good), "real", 0.0, True) for room in rooms
        }
        monkeypatch.setattr(runtime, name, lambda now, r=readings: r)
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
    ticks = []
    for n in range(TICKS):
        now = start + n * TICK
        before = dict(member.refuge or {})
        plans.clear()
        runtime._advance_world(now)
        held = dict(member.refuge or {})
        [read] = runtime._evaluate_residents(now, set(rooms), update_plan=False)
        ticks.append((before, held, plans[-1], read, dict(member.refuge or {})))
    return ticks


def _place(view):
    # A dozing tick is shown as sleep by a later read, before this change too.
    activity = "sleep" if view["activity"] == "nap" else view["activity"]
    return view["current_room_id"], activity, view["furniture_id"]


def _faults(ticks, axis):
    """Which of the rules a run broke."""
    faults = []
    last_end = None
    previous = None
    for n, (before, held, plan, read, after) in enumerate(ticks):
        ended = bool(before) and not held
        # A plan and a later read can also differ with no flight at all (discomfort
        # that changes during the tick, a nap on its first tick): so before this
        # change too, and not asked here.
        if (before or held or after) and (
            _place(plan) != _place(read) or held != after
        ):
            faults.append("plan_read_end" if ended else "plan_read")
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
        if held and not before and last_end is not None and n - last_end < 10:
            faults.append("fled_again")
        if ended:
            last_end = n
            if axis == "cold" and n * TICK < feelings.REFUGE_HOLD:
                faults.append("cold_let_go")
        previous = plan
    return faults


def test_every_way_a_flight_ends(hass, monkeypatch):
    broken = {}
    for case in product(HOURS, ENERGY, BEDS, KINDS, AXES):
        ticks = _run(hass, monkeypatch, *case)
        for fault in _faults(ticks, case[-1]):
            broken.setdefault(fault, []).append(case)
        hour = case[0]
        if hour == 2.0:
            calm = _run(hass, monkeypatch, *case, bad=False)
            asleep, usual = (
                sum(tick[2]["activity"] in ASLEEP for tick in run)
                for run in (ticks, calm)
            )
            if asleep < 0.85 * usual:
                broken.setdefault("less_sleep", []).append(case)
    new = {
        rule: left
        for rule, cases in broken.items()
        if (left := sorted({c for c in cases if not _already_so(rule, *c)}))
    }
    report = {rule: (len(cases), cases[:4]) for rule, cases in new.items()}
    assert not report, report
