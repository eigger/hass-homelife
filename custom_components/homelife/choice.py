"""What a resident does with free time, chosen from the whole home (CHOICE-02).

Only free time is chosen here: leisure, looking out of a window, sweeping, resting and
dozing. Chores, hobbies, creative work, cat trees and events have their own schedules
and steps; those decide first, and this is asked only on a tick they left open.

Pure functions: nothing here reads Home Assistant, changes an argument or draws a
random number. The caller (``room_choice``) gathers what stands in the home and what is
closed to this resident, keeps the returned choice when it plans (never on a read) and
notes what was really done. See docs/RESIDENT-CHOICE-DESIGN.md §3.

A tick has one answer: ``choose`` counts in whole ticks, and a choice it has already
given on this tick is given again whatever has changed since, unless the room or the
thing itself is gone. Needs and uncomfortable rooms are still the caller's to take from
the start of the tick, for the residents not yet asked.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from functools import lru_cache
from hashlib import blake2b

from .const import MOVEMENT_SECONDS, PET_KINDS

LEISURE_ACTIVITIES = {
    "sofa": "sit",
    "chair": "sit",
    "armchair": "sit",
    "dining_table": "sit",
    "desk": "read",
    "bookcase": "read",
    "computer": "computer",
    "coffee_machine": "coffee",
    "kitchen_counter": "cook",
    "rug": "play",
    "runner_rug": "play",
    "table": "play",
}
PET_LEISURE = frozenset(("chair", "armchair", "sofa", "rug", "runner_rug"))
RUGS = ("rug", "runner_rug")
# Where one who is not a pet lies down, best first.
SLEEP_FURNITURE = ("bed", "sofa", "armchair")
# A fresh nap needs less energy than a continuing one to avoid a one-tick doze.
NAP_FROM = 60
NAP_UNTIL = 65
# With less than this a nap goes before anything that comes up soon.
NAP_FIRST = 45

# What needs no furniture, by who can be seen doing it (CHOICE-05). The planner calls it
# a rest and shows it by its own name; needs and habits count it as the rest it is.
IDLE_PERSON = ("stretch", "stroll", "muse", "floor_sit")
IDLE_PET = ("stretch", "stroll", "look_around")
IDLE_OTHER = ("stroll", "look_around", "floor_sit")
IDLE = frozenset((*IDLE_PERSON, *IDLE_PET, *IDLE_OTHER))
# It is offered only to somebody with fewer kinds of thing than this to do at a piece of
# furniture or a window: with enough of those nobody needs it.
IDLE_BELOW = 2

# Score (§3.3).
BASE = {
    "window": 0.8,
    "sweep": 0.4,
    "groom": 0.4,
    "rest": 0.4,
    **dict.fromkeys(IDLE, 0.4),
}
# Bare-floor play of a pet: something to do when nothing stands there.
FLOOR_PLAY_BASE = 0.4
# Raised by boredom, raised by tiredness; anything else counts as hardly needed.
FUN_NEEDS = frozenset(("play", "read", "computer", "window"))
ENERGY_NEEDS = frozenset(("sit", "rest", "nap", "floor_sit"))
NEUTRAL_NEED = 0.7
# How far each trait, from its middle of 0.5, moves the liking for an activity.
TASTES = {
    "read": {"activity": -1.5, "independence": 1.0, "curiosity": 0.6},
    "sit": {"activity": -1.0, "sociability": 1.0},
    "play": {"activity": 1.7, "sociability": 0.5},
    "computer": {"activity": 0.8, "independence": 0.8, "curiosity": 0.4},
    "coffee": {"activity": -0.6, "sociability": 1.2, "sensitivity": 1.0},
    "cook": {"sociability": 1.0},
    "window": {"activity": -0.5, "curiosity": 0.5},
    "sweep": {"sensitivity": 0.5},
    "groom": {"sensitivity": 0.5},
    "stretch": {"activity": 0.8},
    "stroll": {"activity": 0.8, "curiosity": 0.5},
    "muse": {"activity": -0.5, "independence": 0.8},
    "floor_sit": {"activity": -0.8},
    "look_around": {"curiosity": 0.8},
}
TASTE_BOUNDS = (0.6, 1.6)
# Two of the same personality still lean a little differently, for good.
LEANING = (0.6, 1.4)
PASTIMES = ("sit", "play", "read", "computer")
# What a resident has done most, over their whole life here, comes a little easier.
# Meals are left out: they are cooked out of hunger.
HABITS = (*PASTIMES, "coffee", "window")
HABIT = 1.2
# Quarter hours of these before a habit counts in full.
HABIT_AFTER = 20
# A friend resting quietly in a room draws, the sociable more than the independent.
COMPANY = 1.25
QUIET = frozenset(("sit", "read", "rest", "tired_rest", "drink", "window"))
# Two things a day are more tempting than usual.
INTERESTS = 2
INTEREST = 1.3
INTERESTING = (*PASTIMES, "window", "coffee", "cook")
PET_INTERESTING = ("sit", "play", "window", "groom")
ELSEWHERE = 0.9
# A room where a presence sensor finds somebody draws a little, when asked for.
OCCUPIED = 1.2
# Rain and snow are worth looking at.
WET_WINDOW = 2.0
# What somebody bored enough to be playing takes up.
FUN_ONLY = frozenset(("play", "read", "computer"))
# Minutes until half of the appetite for an activity is back.
HALF_LIFE = {
    "sit": 40,
    "play": 45,
    "window": 60,
    "groom": 60,
    "read": 90,
    "computer": 90,
    "rest": 120,
    "nap": 120,
    "coffee": 180,
    "cook": 180,
    "sweep": 480,
    "floor_sit": 40,
    "stroll": 45,
    "muse": 60,
    "look_around": 60,
    "stretch": 90,
}
JUST_DONE = 0.05
# Sweeping is an occasional chore, not what is left when there is nothing else.
SWEEP_GAP = 3 * 3600
# Minutes a choice is kept up (§3.4).
MINUTES = {
    "read": (15, 35),
    "computer": (15, 35),
    "sit": (8, 18),
    "play": (6, 18),
    "sweep": (4, 8),
    "window": (3, 7),
    # Brewing and drinking, one tick each.
    "coffee": (2 * MOVEMENT_SECONDS / 60, 2 * MOVEMENT_SECONDS / 60),
    "groom": (2, 5),
    "cook": (4, 8),
    "rest": (4, 10),
    "nap": (10, 25),
    "floor_sit": (8, 18),
    "stroll": (4, 10),
    "muse": (4, 10),
    "look_around": (4, 8),
    # One tick: held any longer it is a statue.
    "stretch": (0.9, 0.9),
}
# Not gone back to once interrupted, however much of it was left.
BRIEF = frozenset(("window", "groom", "coffee", "stretch", "stroll", "look_around"))
# An interrupted choice is taken up again with at least this much of it left.
RESUME_SECONDS = 300
NOISE_SECONDS = 600
# Things really done that count as one of the activities chosen here.
SAME_AS = {
    "snack": "cook",
    "eat_bowl": "cook",
    "shared_meal": "cook",
    "drink": "coffee",
    "potter": "cook",
    "shared_game": "play",
    "charge": "nap",
    "sleep": "nap",
    "tired_rest": "rest",
}


@dataclass(frozen=True, slots=True)
class Chooser:
    """The resident choosing, as they were when the tick began."""

    id: str
    kind: str
    room_id: str
    personality: str = ""
    energy: float = 100
    fun: float = 100
    own_bed: str | None = None
    fun_only: bool = False
    # Something with a time of its own comes up for them shortly.
    expected: bool = False
    traits: Mapping[str, float] = field(default_factory=dict)
    # Quarter hours spent on each activity so far.
    habits: Mapping[str, int] = field(default_factory=dict)
    # The rooms where a friend was resting as the tick began.
    company: frozenset[str] = frozenset()
    # The local day, for what they fancy on it.
    day: int = 0

    @property
    def pet(self) -> bool:
        return self.kind in PET_KINDS


@dataclass(frozen=True, slots=True)
class Spot:
    """One piece of furniture."""

    id: str
    kind: str
    room_id: str


@dataclass(frozen=True, slots=True)
class Home:
    """What one resident finds in the home on this tick."""

    rooms: frozenset[str]
    spots: tuple[Spot, ...] = ()
    windows: frozenset[str] = frozenset()
    # Rooms bright enough to read in (the existing reading-light judgement).
    readable: frozenset[str] = frozenset()
    # Rooms this resident stays out of: too hot, cold, dry or humid for them.
    avoid: frozenset[str] = frozenset()
    # Rooms with a safety alert: nobody lies down there.
    alarmed: frozenset[str] = frozenset()
    # Furniture with no place left for this resident, and furniture somebody else is on.
    full: frozenset[str] = frozenset()
    in_use: frozenset[str] = frozenset()
    # Furniture that cannot be used now, and electric blankets that warm.
    closed: frozenset[str] = frozenset()
    warm: frozenset[str] = frozenset()
    # Rooms somebody real is in, and whether it rains or snows.
    occupied: frozenset[str] = frozenset()
    wet: bool = False


@dataclass(frozen=True, slots=True)
class Candidate:
    activity: str
    room_id: str
    furniture_id: str | None = None
    furniture_kind: str | None = None


@dataclass(frozen=True, slots=True)
class Choice:
    """What a resident took up, to be kept between ticks."""

    activity: str
    room_id: str
    furniture_id: str | None
    furniture_kind: str | None
    started: float
    ends: float
    # The last tick it was really carried out.
    seen: float
    # The last tick ``choose`` gave it as the answer.
    decided: float
    # Nothing could be chosen: a rest, or play for the bored, for one tick.
    fallback: bool = False


@dataclass(frozen=True, slots=True)
class Scored:
    """A candidate and every factor of its score."""

    candidate: Candidate
    score: float
    base: float
    need: float
    recent: float
    taste: float
    distance: float
    noise: float
    habit: float
    company: float
    interest: float


@dataclass(frozen=True, slots=True)
class Pick:
    choice: Choice
    # Carried on from before, not chosen on this tick.
    kept: bool = False
    # The best three of a fresh choice.
    top: tuple[Scored, ...] = ()
    # Why what was being done before is over ("time" when it ran its course).
    ended: str | None = None


def activity_of(furniture_kind: str, who: Chooser) -> str | None:
    """What this resident does at such furniture in free time."""
    if who.pet and furniture_kind not in PET_LEISURE:
        return None
    if furniture_kind == "armchair" and who.personality == "calm" and not who.pet:
        return "read"
    return LEISURE_ACTIVITIES.get(furniture_kind)


def idle_of(who: Chooser) -> tuple[str, ...]:
    """What this resident can be seen doing with no furniture at all."""
    if who.pet:
        return IDLE_PET
    return IDLE_PERSON if who.kind.startswith("person_") else IDLE_OTHER


def _nap_kinds(who: Chooser) -> tuple[str, ...]:
    if who.pet:
        return ("pet_bed", "electric_blanket", *RUGS, "bed", "sofa")
    if who.kind == "robot":
        return ("charging_station", *SLEEP_FURNITURE[:2])
    # Only a person dozes in an armchair.
    return SLEEP_FURNITURE if who.kind.startswith("person_") else SLEEP_FURNITURE[:2]


def _floor_room(who: Chooser, home: Home) -> str | None:
    """Where something that needs no furniture is done."""
    rooms = home.rooms - home.avoid or home.rooms
    if who.room_id in rooms:
        return who.room_id
    return min(rooms, default=None)


def candidates(who: Chooser, home: Home) -> list[Candidate]:
    """Everything that could be taken up now, in an order of its own."""
    found = [
        Candidate(activity, item.room_id, item.id, item.kind)
        for item in home.spots
        if (activity := activity_of(item.kind, who))
    ]
    found += [Candidate("window", room) for room in home.windows]
    here = _floor_room(who, home)
    if here is not None:
        if who.pet:
            found += [Candidate("groom", here), Candidate("play", here)]
        else:
            found.append(Candidate("sweep", here))
        found.append(Candidate("rest", here))
        found += [Candidate(activity, here) for activity in idle_of(who)]
        if nap := _nap_spot(who, home, here):
            found.append(nap)
    return sorted(
        (c for c in found if blocked(c, who, home) is None),
        key=lambda c: (c.activity, c.room_id, c.furniture_id or ""),
    )


def _nap_spot(who: Chooser, home: Home, here: str) -> Candidate | None:
    """The one place this resident would doze: the best kind, then the nearest."""
    kinds = _nap_kinds(who)
    spots = [
        Candidate("nap", item.room_id, item.id, item.kind)
        for item in home.spots
        if item.kind in kinds
    ]
    free = [c for c in spots if blocked(c, who, home) is None]
    if free:
        return min(
            free,
            key=lambda c: (
                c.furniture_id != who.own_bed,
                kinds.index(c.furniture_kind),
                c.room_id != who.room_id,
                c.furniture_id,
            ),
        )
    # A pet dozes on the floor; anybody else stays up without a place to lie.
    return Candidate("nap", here) if who.pet else None


def _gone(what: Candidate | Choice, home: Home) -> str | None:
    """Whether what was chosen is no longer in the home at all."""
    if what.room_id not in home.rooms:
        return "no_room"
    if what.activity == "window" and what.room_id not in home.windows:
        return "no_window"
    if what.furniture_id is None:
        return None
    item = next((i for i in home.spots if i.id == what.furniture_id), None)
    if item is None or item.kind != what.furniture_kind or item.room_id != what.room_id:
        return "gone"
    return None


def blocked(what: Candidate | Choice, who: Chooser, home: Home) -> str | None:
    """Why this cannot be done now, or ``None``.

    The one rule for beginning and for carrying on: what is refused for one and not
    for the other is begun on one tick and dropped on the next. How worth taking up
    something is (``choose``) is a different question and never ends a run.
    """
    if reason := _gone(what, home):
        return reason
    # With nowhere comfortable to go, staying away from a room means nothing.
    if what.room_id in home.avoid and not home.rooms <= home.avoid:
        return "uncomfortable"
    if (
        isinstance(what, Candidate)
        and what.activity == "nap"
        and who.energy >= NAP_FROM
    ):
        return "not_tired"
    # Nobody lies down just before something they mean to do, unless they have to.
    if (
        isinstance(what, Candidate)
        and what.activity == "nap"
        and who.expected
        and who.energy >= NAP_FIRST
    ):
        return "expected"
    if what.activity in ("nap", "rest") and who.energy >= NAP_UNTIL:
        return "not_tired"
    if who.fun_only and what.activity not in FUN_ONLY:
        return "not_fun"
    if what.activity in IDLE and what.activity not in idle_of(who):
        return "not_able"
    # On the bare floor as well.
    if what.activity == "nap" and what.room_id in home.alarmed:
        return "alert"
    if what.furniture_id is None:
        return None
    item = next(i for i in home.spots if i.id == what.furniture_id)
    if item.id in home.full:
        return "taken"
    if item.id in home.closed:
        return "closed"
    if what.activity == "nap":
        if item.kind not in _nap_kinds(who):
            return "not_able"
        # Lying down takes the whole of it, whoever it is, and nobody lies down on
        # a rug somebody is playing on.
        if item.id in home.in_use:
            return "taken"
        # A blanket that is off warms nobody.
        if item.kind == "electric_blanket" and item.id not in home.warm:
            return "closed"
        return None
    if activity_of(item.kind, who) != what.activity:
        return "not_able"
    if what.activity == "read" and item.room_id not in home.readable:
        return "dark"
    return None


def _roll(*key) -> float:
    """A number in [0, 1) that is the same for the same key everywhere."""
    text = "\x1f".join(map(str, key)).encode()
    return int.from_bytes(blake2b(text, digest_size=8).digest()) / 2**64


def recency(activity: str, done: Mapping[str, float], now: float) -> float:
    """From 0.05 just after doing it back up to 1."""
    last = done.get(activity)
    if last is None:
        return 1.0
    minutes = max(0.0, now - last) / 60
    return 1 - (1 - JUST_DONE) * 0.5 ** (minutes / HALF_LIFE.get(activity, 90))


def _need(activity: str, who: Chooser) -> float:
    if activity in FUN_NEEDS:
        level = who.fun
    elif activity in ENERGY_NEEDS:
        level = who.energy
    else:
        return NEUTRAL_NEED
    return 0.6 + 0.8 * (1 - max(0, min(100, level)) / 100)


@lru_cache(maxsize=1024)
def _leaning(who: str, activity: str) -> float:
    """How much one resident cares for a pastime: each has favourites, for good.

    The pastimes are put in an order of their own and spread evenly over ``LEANING``,
    so nobody comes out caring the same for everything.
    """
    if activity not in PASTIMES:
        return 1.0
    order = sorted(PASTIMES, key=lambda name: _roll(who, "leaning", name))
    low, high = LEANING
    return high - (high - low) * order.index(activity) / (len(order) - 1)


def _taste(who: Chooser, activity: str) -> float:
    """What their traits and their own favourites make of an activity."""
    liking = 1 + sum(
        weight * (who.traits.get(trait, 0.5) - 0.5)
        for trait, weight in TASTES.get(activity, {}).items()
    )
    low, high = TASTE_BOUNDS
    return max(low, min(high, liking * _leaning(who.id, activity)))


def _habit(who: Chooser, activity: str) -> float:
    """Up to ``HABIT`` for what they have done most; little while there is little."""
    if activity not in HABITS:
        return 1.0
    counts = [max(0, who.habits.get(name, 0)) for name in HABITS]
    total = sum(counts)
    if not total:
        return 1.0
    share = max(0, who.habits.get(activity, 0)) / max(counts)
    return 1 + (HABIT - 1) * share * min(1, total / HABIT_AFTER)


def _company(who: Chooser, what: Candidate) -> float:
    """How much a friend resting in that room draws; nobody lies down for company."""
    if what.room_id not in who.company or what.activity == "nap":
        return 1.0
    outgoing = who.traits.get("sociability", 0.5) - who.traits.get("independence", 0.5)
    return 1 + (COMPANY - 1) * max(0.0, min(1.0, 0.5 + outgoing))


def interests(who: Chooser) -> list[str]:
    """The two things they fancy today, the same all day whatever stands in the home.

    What cannot be done is no candidate, so an interest in it merely has no effect:
    putting another in its place handed most of its time to that one.
    """
    able = PET_INTERESTING if who.pet else INTERESTING
    order = sorted(able, key=lambda name: _roll(who.id, "interest", who.day, name))
    return order[:INTERESTS]


def score(
    what: Candidate,
    who: Chooser,
    done: Mapping[str, float],
    now: float,
    seed: int = 0,
    home: Home | None = None,
) -> Scored:
    base = BASE.get(what.activity, 1.0)
    if what.activity == "play" and what.furniture_id is None:
        base = FLOOR_PLAY_BASE
    need = _need(what.activity, who)
    recent = recency(what.activity, done, now)
    taste = _taste(who, what.activity)
    habit = _habit(who, what.activity)
    company = _company(who, what)
    interest = INTEREST if what.activity in interests(who) else 1.0
    distance = 1.0 if what.room_id == who.room_id else ELSEWHERE
    if home and what.room_id in home.occupied:
        distance *= OCCUPIED
    if home and home.wet and what.activity == "window":
        base *= WET_WINDOW
    block = int(now // NOISE_SECONDS)
    noise = 0.75 + 0.5 * _roll(who.id, block, what.activity, seed)
    total = base * need * recent * taste * distance * noise
    total *= habit * company * interest
    # Two places for the same thing are not always taken in the same order.
    total *= 1 + 1e-3 * _roll(who.id, block, what.furniture_id, what.room_id, seed)
    return Scored(
        what,
        total,
        base,
        need,
        recent,
        taste,
        distance,
        noise,
        habit,
        company,
        interest,
    )


def note(done: Mapping[str, float], activity: str, now: float) -> dict[str, float]:
    """``done`` with what a resident was really shown doing on this tick."""
    return {**done, SAME_AS.get(activity, activity): now}


def _without_last_two(
    found: list[Candidate], done: Mapping[str, float]
) -> list[Candidate]:
    """Not the last thing or the one before, while a third kind of thing is left."""
    kinds = {c.activity for c in found}
    if len(kinds) < 3:
        return found
    last = sorted((a for a in done if a in kinds), key=lambda a: (-done[a], a))[:2]
    return [c for c in found if c.activity not in last]


def _worth(
    found: list[Candidate], done: Mapping[str, float], now: float
) -> list[Candidate]:
    """What is worth taking up. Unlike ``blocked``, this never ends a run by itself."""
    placed = {c.activity for c in found if c.furniture_id or c.activity == "window"}
    idle = len(placed - {"nap"}) < IDLE_BELOW
    return [
        c
        for c in found
        if (idle or c.activity not in IDLE)
        and (c.activity != "sweep" or now - done.get("sweep", -SWEEP_GAP) >= SWEEP_GAP)
    ]


def _ended(current: Choice, who: Chooser, home: Home, now: float) -> str | None:
    """Why ``current`` is not carried on with, or ``None``."""
    carried = now - current.seen < 2 * MOVEMENT_SECONDS
    if now < current.started:
        return "time"
    # A nap lasts until its sleeper is rested, however long that takes.
    if now >= current.ends and not (current.activity == "nap" and carried):
        return "time"
    if reason := blocked(current, who, home):
        return reason
    # Once up, nobody goes back to a nap they would not begin now: whoever got up
    # rested would lie down again the moment they are a little less so.
    if not carried and current.activity == "nap" and who.energy >= NAP_FROM:
        return "not_tired"
    if not carried and (
        current.activity in BRIEF or current.ends - now < RESUME_SECONDS
    ):
        return "interrupted"
    return None


def choose(
    who: Chooser,
    home: Home,
    current: Choice | None,
    done: Mapping[str, float],
    now: float,
    seed: int = 0,
) -> Pick:
    """Carry on with ``current``, or take up the best thing there is."""
    # Every look at one tick, however late, answers the same.
    now = now // MOVEMENT_SECONDS * MOVEMENT_SECONDS
    # One tick, one answer: nothing is judged again.
    if current is not None and current.decided == now and not _gone(current, home):
        return Pick(current, kept=True)
    # After the clock went back, what lies ahead was not done lately.
    done = {activity: at for activity, at in done.items() if at <= now}
    ended = _ended(current, who, home, now) if current is not None else None
    if current is not None and ended is None:
        seen = max(now, current.seen)
        return Pick(replace(current, seen=seen, decided=now), kept=True)
    found = _without_last_two(_worth(candidates(who, home), done, now), done)
    ranked = sorted(
        (score(c, who, done, now, seed, home) for c in found),
        key=lambda s: (
            -s.score,
            s.candidate.activity,
            s.candidate.room_id,
            s.candidate.furniture_id or "",
        ),
    )
    if not ranked:
        room = _floor_room(who, home) or who.room_id
        # With nothing to play with, whoever is bored amuses themselves on the spot.
        idle = "play" if who.fun_only else "rest"
        ends = now + MOVEMENT_SECONDS
        left = Choice(idle, room, None, None, now, ends, now, now, True)
        return Pick(left, ended=ended)
    best = ranked[0].candidate
    low, high = MINUTES[best.activity]
    # With two kinds of thing to do they take turns: each is then kept up its longest.
    if len({s.candidate.activity for s in ranked}) < 3:
        low = high
    seconds = 60 * (low + (high - low) * _roll(who.id, int(now), best.activity, seed))
    taken = Choice(
        best.activity,
        best.room_id,
        best.furniture_id,
        best.furniture_kind,
        now,
        now + seconds,
        now,
        now,
    )
    return Pick(taken, top=tuple(ranked[:3]), ended=ended)
