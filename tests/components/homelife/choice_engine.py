"""Homes run tick by tick through the real planner, and what went wrong in them.

For ``test_choice_engine_matrix.py``: the climate, who lives there, how the rooms are
laid out and the time of day are combined, and every tick is planned and then read.
"""

from dataclasses import dataclass, field

from custom_components.homelife.apartment import ResidentMember
from custom_components.homelife.room_perception import Reading

from .test_pet_bed import TICK, _at, _home

# Climate -> (humidity, temperature) of a room that has it.
CLIMATES = {
    "comfort": (50.0, 22.0),
    "dry": (25.0, 22.0),
    "humid": (80.0, 22.0),
    "hot": (50.0, 29.0),
    "cold": (50.0, 16.0),
}
# Where the climate is bad: everywhere, the living room only, or first the living
# room, then the bedroom too and at last the bedroom only, so that a room fled to
# turns bad and the one left recovers.
SCOPES = ("all", "living", "turning")
# Chores in a room nobody has another reason to go to, or beds in one. There is
# somewhere to sleep for everybody who sleeps nights.
ROOM_PLANS = {
    "utility": {
        "home": ("sofa", "bed", "bed", "tv", "dining_table", "fridge", "rug"),
        "util": ("washer", "dryer", "plant", "dishwasher"),
    },
    "bedroom": {
        "home": ("sofa", "computer", "dining_table", "fridge", "kitchen_counter"),
        "bed": ("bed", "bed", "bed", "desk", "pet_bed", "charging_station"),
        "util": ("washer", "plant", "dishwasher"),
    },
}
# Not one of the matrix: a home of hobbies, to count how often they are taken up.
HOBBY_KINDS = ("dumbbells", "piano", "camera", "storage_box")
EXTRA_PLANS = {"hobbies": {"home": ("sofa", "bed", "rug", *HOBBY_KINDS)}}
HOUSEHOLDS = {
    "solo": ("person_casual",),
    "pets": ("person_casual", "cat", "dog"),
    "many": ("person_casual", "person_cozy", "mori", "robot", "cat"),
}
# Half of the day or of the night: (first hour, ticks).
TIMES = {"day": (8, 12 * 3600 // TICK), "night": (21, 9 * 3600 // TICK)}
ASLEEP = ("sleep", "nap", "charge")
# The chores whose starts a home may only have so many of a day.
CHORE_LIMITS = {
    "laundry": 2,
    "fold_laundry": 2,
    "water_plant": 1,
    "load_dishwasher": 4,
    "wash_dishes": 4,
}
NIGHT_SLEEPERS = ("person_casual", "person_cozy", "mori", "robot")


@dataclass
class Result:
    ticks: int = 0
    # Ticks on which a resident's read differs from the plan of that tick.
    plan_read: int = 0
    # The same for a read half a minute into the tick.
    late_read: int = 0
    # Times somebody asleep was in another room than a tick before.
    moved_sleeper: int = 0
    # Times somebody asleep was up and in another room on the next tick.
    woken_away: int = 0
    # Sleeps over within two ticks: lain down only to get up again.
    short_sleep: int = 0
    # Percent of 23:00-06:00 that those who sleep nights sleep, the worst of them.
    night_asleep: float | None = None
    # Chore runs begun, and those of them that lasted a single tick.
    chore_starts: dict | None = None
    chore_finishes: dict[str, int] = field(default_factory=dict)
    cut_short: int = 0
    # Times somebody went to each thing of HOBBY_KINDS.
    hobbies: dict | None = None


def _values(climate, scope, room, step, ticks):
    """The humidity and temperature of a room on a tick."""
    bad = scope == "all" or (scope == "living" and room == "home")
    if scope == "turning":
        third = ticks // 3
        bad = (room == "home" and step < 2 * third) or (room == "bed" and step >= third)
    return CLIMATES[climate if bad else "comfort"]


def _place(view):
    # A dozing tick is shown as sleep by a later read.
    activity = "sleep" if view["activity"] == "nap" else view["activity"]
    return view["current_room_id"], activity, view["furniture_id"]


def run(hass, monkeypatch, climate, scope, rooms, household, time):
    """Play one home through half a day or a night."""
    hour, ticks = TIMES[time]
    plan_of = {**ROOM_PLANS, **EXTRA_PLANS}
    start = _at(hour)
    kinds = HOUSEHOLDS[household]
    members = [
        ResidentMember(
            f"r{n}",
            f"r{n}",
            kind,
            "home",
            energy=70 if time == "day" else 50,
            hunger=80,
            fun=80,
        )
        for n, kind in enumerate(kinds)
    ]
    runtime = _home(hass, members, plan_of[rooms], start)
    # ``_home`` lines the furniture up past the far wall in a full room: two rows.
    placed = {}
    for item in runtime.apartment.furniture.values():
        n = placed[item.room_id] = placed.get(item.room_id, -1) + 1
        item.x, item.y = 15 + 23 * (n % 4), 20 + 30 * (n // 4)
    step = [0]
    for index, name in enumerate(
        ("_room_humidity_readings", "_room_temperature_readings")
    ):
        monkeypatch.setattr(
            runtime,
            name,
            lambda now, index=index: {
                room: Reading(
                    _values(climate, scope, room, step[0], ticks)[index],
                    "real",
                    0.0,
                    True,
                )
                for room in plan_of[rooms]
            },
        )
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "cloudy")
    monkeypatch.setattr(runtime, "_lit_rooms", lambda: set(plan_of[rooms]))
    plans = []
    evaluate = runtime._evaluate_residents

    def recording(now, lit, *, update_plan, **kwargs):
        views = evaluate(now, lit, update_plan=update_plan, **kwargs)
        if update_plan:
            plans[:] = [dict(view) for view in views]
        return views

    monkeypatch.setattr(runtime, "_evaluate_residents", recording)

    result = Result(ticks, chore_starts={}, hobbies={})
    previous, doing, slept = {}, {}, {}
    night = {}
    lit = set(plan_of[rooms])
    for n in range(ticks):
        step[0] = n
        now = start + n * TICK
        runtime._advance_world(now)
        planned = {view["id"]: view for view in plans}
        for late in runtime._evaluate_residents(now + 30, lit, update_plan=False):
            result.late_read += _place(planned[late["id"]]) != _place(late)
        for read in runtime._evaluate_residents(now, lit, update_plan=False):
            who = read["id"]
            plan = planned[who]
            result.plan_read += _place(plan) != _place(read)
            asleep = plan["activity"] in ASLEEP
            last = previous.get(who)
            if asleep and last and last["activity"] in ASLEEP:
                result.moved_sleeper += (
                    plan["current_room_id"] != last["current_room_id"]
                )
            if last and last["activity"] in ASLEEP and not asleep:
                result.woken_away += plan["current_room_id"] != last["current_room_id"]
                result.short_sleep += n - slept[who] <= 2
            if asleep and not (last and last["activity"] in ASLEEP):
                slept[who] = n
            kind = members[int(who[1:])].kind
            at = (hour + n * TICK / 3600) % 24
            if kind in NIGHT_SLEEPERS and (at >= 23 or at < 6):
                night.setdefault(who, []).append(asleep)
            for hobby in HOBBY_KINDS:
                used = plan["furniture_kind"] == hobby
                if used and not (last and last["furniture_id"] == plan["furniture_id"]):
                    result.hobbies[hobby] = result.hobbies.get(hobby, 0) + 1
            previous[who] = plan
            activity = plan["activity"]
            run_of = doing.get(who)
            # Changing machines is a fresh start, even for the same activity.
            target = (activity, plan["furniture_id"])
            if run_of and run_of[0] != target:
                result.cut_short += n - run_of[1] == 1
                run_of = doing[who] = None
            if activity in CHORE_LIMITS and not run_of:
                doing[who] = (target, n)
                result.chore_starts[activity] = result.chore_starts.get(activity, 0) + 1
            elif run_of and n - run_of[1] == 1:
                result.chore_finishes[activity] = (
                    result.chore_finishes.get(activity, 0) + 1
                )
    if night:
        result.night_asleep = min(
            100 * sum(seen) / len(seen) for seen in night.values()
        )
    return result


def daily_limit_broken(result):
    """Chores begun more often than a home may in the (at most one) day of a run."""
    dishes = sum(
        result.chore_starts.get(kind, 0) for kind in ("load_dishwasher", "wash_dishes")
    )
    starts = {**result.chore_starts, "load_dishwasher": dishes, "wash_dishes": 0}
    return {kind: count for kind, count in starts.items() if count > CHORE_LIMITS[kind]}


def faults(result, known):
    """What is worse than ``known`` allows, fault name -> value."""
    found = {
        "plan_read": result.plan_read,
        "late_read": result.late_read,
        "moved_sleeper": result.moved_sleeper,
        "woken_away": result.woken_away,
        "short_sleep": result.short_sleep,
        "cut_short": result.cut_short,
        "over_limit": sum(
            count - CHORE_LIMITS[kind]
            for kind, count in daily_limit_broken(result).items()
        ),
    }
    worse = {name: value for name, value in found.items() if value > known.get(name, 0)}
    floor = known.get("night_asleep", 85)
    if result.night_asleep is not None and result.night_asleep < floor:
        worse["night_asleep"] = result.night_asleep
    return worse
