"""Free turns, from the rooms a resident can visit to the final fallback."""

from dataclasses import dataclass, replace

from ... import choice, feelings, jangdok
from ...choice import IDLE, LEISURE_ACTIVITIES, QUIET
from ...const import MOVEMENT_SECONDS, PET_KINDS
from ...room_choice import local_midnight
from ...routine import HUNGER_LOSS, MEAL_BELOW, connected
from ..checks import armchair_activity
from ..const import RUG_KINDS
from ..proposal import Proposal

# Weather that hides the stars. Unknown weather counts as a clear sky.
STARLESS_WEATHER = (
    *feelings.WET_WEATHER,
    "cloudy",
    "windy-variant",
    "fog",
    "lightning",
)


def _stars_out(hour: int, weather: str | None) -> bool:
    """Whether somebody at the telescope would see anything."""
    return (hour >= 20 or hour < 5) and weather not in STARLESS_WEATHER


ICE_CREAM_CELSIUS = 26.0


def _ice_cream_weather(month: int, reading) -> bool:
    """Whether a room is hot enough for ice cream; the season decides without a sensor."""
    if reading is not None and reading.valid and not reading.is_stale():
        return reading.value >= ICE_CREAM_CELSIUS
    return 6 <= month <= 9


# Seconds until a meal below which nobody lies down for a nap.
NAP_WORTH = 900


def _meal_soon(member) -> bool:
    """Whether they get up to eat before a nap would be worth lying down for."""
    left = member.hunger - MEAL_BELOW
    return 0 <= left < HUNGER_LOSS * NAP_WORTH / 3600


def _comfortable_leisure_spot(
    items, seats, member, activity, target, lit, turn, *, lights=(), lux=None
):
    """Occasionally favor a quiet desk or sofa near a rug within the same activity.

    A nearby TV is a simple proxy for a potentially noisy reading corner.
    """
    if activity not in ("read", "sit") or target is None or turn % 5:
        return target
    candidates = [
        i
        for i in items
        if i.kind in LEISURE_ACTIVITIES
        and not seats.full(i, member.id)
        and armchair_activity(i, member) == activity
    ]

    def near(a, b):
        return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= 1600

    if activity == "read" and (lit or not feelings.darkness(lux)):
        spots = [
            i
            for i in candidates
            if i.kind == "desk"
            and not any(near(i, other) for other in items if other.kind == "tv")
        ]
        if lit and len(spots) > 1:
            sources = tuple(lights)
            nearby = [i for i in spots if any(near(i, light) for light in sources)]
            spots = nearby or spots
    elif activity == "sit":
        spots = [
            i
            for i in candidates
            if i.kind == "sofa"
            and any(near(i, other) for other in items if other.kind in RUG_KINDS)
        ]
    else:
        spots = []
    return sorted(spots, key=lambda i: i.id)[turn % len(spots)] if spots else target


def company_of(res, turns, present, family_links, done):
    """The rooms where a friend was resting before this tick.

    Nobody linked to a real person draws anybody: a dated choice of a room
    would say that they were at home (see family.py). Nor does whoever was
    linked until just now, of whom nothing done is known any more.
    """
    return frozenset(
        turns[who].key[1]
        for who, friend in present.items()
        if who != res.id
        and who in turns
        and who not in family_links
        and who in done
        and turns[who].activity in QUIET
        and connected(res, friend)
    )


def closed_now(items, room_id, hour, *, tick, airing, reachable, busy) -> set[str]:
    """Kinds and IDs of the things of a room that a hobby cannot use now."""
    closed = {i.id for i in items if not reachable(i)}
    if not _stars_out(hour, tick.weather):
        closed.add("telescope")
    closed |= busy(items)
    if not airing:
        closed.add(jangdok.JARS)
    if not _ice_cream_weather(tick.local_clock.month, tick.temp_readings.get(room_id)):
        closed.add("ice_cream_freezer")
    return closed


def pick(held, member, start, home, now, *, own_bed, fun_only, expected, seed):
    who = choice.Chooser(
        member.id,
        member.kind,
        start.room_id,
        member.personality,
        start.energy,
        start.fun,
        own_bed,
        fun_only,
        expected,
        member.traits,
        start.habits,
        start.company,
        local_midnight(start.tick * MOVEMENT_SECONDS)[0],
    )
    return choice.choose(who, home, held, start.done, now, seed)


def rooms_for(start, member, space_ids):
    return [
        room
        for room in dict.fromkeys((start.room_id, member.room_id, *space_ids))
        if room in space_ids and room not in start.avoid
    ] or [start.room_id]


def destination(
    member, start, rooms, current_room_id, held, *, gathering, reading_room, wanted_in
):
    errand_room = None
    errand_play = False
    errand = start.errand
    if gathering and (
        start.slept
        or start.napping
        or (
            held
            and held.room_id != current_room_id
            and held.ends > start.tick * MOVEMENT_SECONDS
        )
    ):
        # Their rounds have them there as it starts, as ever. What they
        # were at elsewhere waits for a tick.
        if not start.napping:
            errand_room = current_room_id
    elif gathering:
        # If it does not start, they do something there.
        rooms = [current_room_id]
    elif start.napping:
        pass
    elif nook := reading_room():
        errand_room = nook
    elif start.errand is not None and start.errand in ("", *rooms):
        errand_room = start.errand or None
        errand_play = member.kind in PET_KINDS and not start.slept
    elif not start.slept:
        errand_room, errand_play = wanted_in()
        errand = errand_room or ""
    if errand_room is None and start.slept and not start.napping:
        # Up, and nothing taken up yet: a stretch beside the bed.
        errand_room = start.room_id
        errand = errand_room

    return rooms, errand_room, errand_play, errand


def comfortable(pick, items, seats, member, usual, lit, slot, lights, lux):
    spot = _comfortable_leisure_spot(
        items,
        seats,
        member,
        pick.choice.activity,
        usual,
        lit,
        slot // 2,
        lights=lights,
        lux=lux,
    )
    return replace(
        pick,
        choice=replace(
            pick.choice,
            furniture_id=spot.id,
            furniture_kind=spot.kind,
        ),
    )


def room_for(start, flight, current_room_id, errand_room, pick):
    # Whoever got away on this very tick is in the refuge already, as they
    # will be shown: what they chose before that waits.
    if flight == start.flight or flight is None:
        return errand_room or (pick.choice.room_id if pick else current_room_id)

    return current_room_id


@dataclass(frozen=True, slots=True)
class Turn:
    job: Proposal | None
    pick: choice.Pick | None
    errand_play: bool


def propose(tick, who, seats):
    turn = who.leisure_turn
    if turn is None:
        return None
    job, pick = turn.job, turn.pick
    if job and tick.furniture[job.target_id] in who.items:
        return job
    if pick and pick.choice.room_id == who.room_id:
        activity = pick.choice.activity
        return Proposal(
            "keep_choice" if pick.kept else "leisure",
            "rest" if activity in IDLE else activity,
            who.room_id,
            pick.choice.furniture_id,
            leisure=True,
        )
    return Proposal(
        "leisure", "play" if turn.errand_play else "rest", who.room_id, leisure=True
    )
