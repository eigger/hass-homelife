"""What a resident does with free time, chosen from the whole home (CHOICE-02).

Two kinds of thing are chosen here and they are not weighed against each other. What
is **due** (an ``Offer``: a chore, a hobby, a cat's post, an event's room) has a
schedule of its own that says when and how often; the selector only takes the
resident there, before and in place of free time. **Free time** is what fills the
rest, and only it is scored by appetite, need and taste.

Pure functions: nothing here reads Home Assistant, changes an argument or draws a
random number. The caller gathers what stands in the home and what is closed to this
resident, keeps the returned choice when it plans (never on a read) and notes what was
really done. See docs/RESIDENT-CHOICE-DESIGN.md §3. Not wired in yet.

Everything that could change during a tick (needs, which rooms are uncomfortable,
whether chores are open to the resident) must be the value of the start of the tick,
or a later read of the tick answers differently from its plan. The time needs no care:
``choose`` counts in whole ticks.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, replace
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
# A tired resident may doze off below this energy, and sleeps no longer than to it.
NAP_UNTIL = 65

# Score (§3.3).
BASE = {"window": 0.8, "sweep": 0.4, "groom": 0.4, "rest": 0.4}
# Bare-floor play of a pet: something to do when nothing stands there.
FLOOR_PLAY_BASE = 0.4
DUE_BASE = 1.5
# Raised by boredom, raised by tiredness; anything else counts as hardly needed.
FUN_NEEDS = frozenset(("play", "read", "computer", "window"))
ENERGY_NEEDS = frozenset(("sit", "rest", "nap"))
NEUTRAL_NEED = 0.7
TASTES = {
    "calm": {
        "read": 1.6,
        "sit": 1.2,
        "coffee": 1.3,
        "window": 1.2,
        "sweep": 1.1,
        "play": 0.7,
    },
    "playful": {"play": 1.5, "computer": 1.4, "sit": 0.8, "read": 0.7},
    "social": {"sit": 1.35, "coffee": 1.4, "cook": 1.3, "play": 1.1, "computer": 0.8},
}
ELSEWHERE = 0.9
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
}
JUST_DONE = 0.05
# Sweeping is an occasional chore, not what is left when there is nothing else.
SWEEP_GAP = 3 * 3600
# Minutes a choice is kept up (§3.4).
MINUTES = {
    "read": (15, 35),
    "computer": (15, 35),
    "sit": (8, 20),
    "play": (6, 18),
    "sweep": (4, 8),
    "window": (3, 7),
    "coffee": (2, 5),
    "groom": (2, 5),
    "cook": (4, 8),
    "rest": (4, 10),
    "nap": (10, 25),
}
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
    # No discomfort, flight or urgent need: a chore may be begun or carried on.
    chores_ok: bool = True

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
class Offer:
    """Something that is due (or under way) and can be done on this tick.

    The caller's own schedule decides that it is due, and offers only what this
    resident is able to do. A ``chore`` is work: no pet does it and it waits while the
    resident is unwell. Nothing else sets the kinds apart.
    """

    activity: str
    furniture_id: str | None
    room_id: str
    seconds: float = 2 * MOVEMENT_SECONDS
    chore: bool = True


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
    # Furniture with no place left for this resident, and furniture somebody else is on.
    full: frozenset[str] = frozenset()
    in_use: frozenset[str] = frozenset()
    # Furniture that cannot be used now, and electric blankets that warm.
    closed: frozenset[str] = frozenset()
    warm: frozenset[str] = frozenset()
    offers: tuple[Offer, ...] = ()


@dataclass(frozen=True, slots=True)
class Candidate:
    activity: str
    room_id: str
    furniture_id: str | None = None
    furniture_kind: str | None = None
    # Set for an offer: it lasts as long as its own steps do.
    seconds: float | None = None
    chore: bool = False

    @property
    def offered(self) -> bool:
        return self.seconds is not None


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
    offered: bool = False
    chore: bool = False
    # Nothing could be chosen: a rest for one tick.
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


@dataclass(frozen=True, slots=True)
class Pick:
    choice: Choice
    # Carried on from before, not chosen on this tick.
    kept: bool = False
    # The best three of a fresh choice.
    top: tuple[Scored, ...] = ()


def activity_of(furniture_kind: str, who: Chooser) -> str | None:
    """What this resident does at such furniture in free time."""
    if who.pet and furniture_kind not in PET_LEISURE:
        return None
    if furniture_kind == "armchair" and who.personality == "calm" and not who.pet:
        return "read"
    return LEISURE_ACTIVITIES.get(furniture_kind)


def _nap_kinds(who: Chooser) -> tuple[str, ...]:
    if who.pet:
        return ("pet_bed", "electric_blanket", *RUGS, "bed", "sofa")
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
        if nap := _nap_spot(who, home, here):
            found.append(nap)
    found += [
        Candidate(o.activity, o.room_id, o.furniture_id, None, o.seconds, o.chore)
        for o in home.offers
    ]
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


def blocked(what: Candidate | Choice, who: Chooser, home: Home) -> str | None:
    """Why this cannot be done now, or ``None``.

    The one rule for beginning and for carrying on: what is refused for one and not
    for the other is begun on one tick and dropped on the next. How worth taking up
    something is (``choose``) is a different question and never ends a run.
    """
    if what.room_id not in home.rooms:
        return "no_room"
    # With nowhere comfortable to go, staying away from a room means nothing.
    if what.room_id in home.avoid and not home.rooms <= home.avoid:
        return "uncomfortable"
    if what.offered:
        return _blocked_offer(what, who, home)
    if what.activity in ("nap", "rest") and who.energy >= NAP_UNTIL:
        return "not_tired"
    if what.activity == "window" and what.room_id not in home.windows:
        return "no_window"
    if what.furniture_id is None:
        return None
    item = next((i for i in home.spots if i.id == what.furniture_id), None)
    if item is None or item.kind != what.furniture_kind or item.room_id != what.room_id:
        return "gone"
    if item.id in home.full:
        return "taken"
    if item.id in home.closed:
        return "closed"
    if what.activity == "nap":
        if item.kind not in _nap_kinds(who):
            return "not_able"
        # A sleeper takes a whole sofa, and a blanket that is off warms nobody.
        if not who.pet and item.kind == "sofa" and item.id in home.in_use:
            return "taken"
        if item.kind == "electric_blanket" and item.id not in home.warm:
            return "closed"
        return None
    if activity_of(item.kind, who) != what.activity:
        return "not_able"
    if what.activity == "read" and item.room_id not in home.readable:
        return "dark"
    return None


def _blocked_offer(what: Candidate | Choice, who: Chooser, home: Home) -> str | None:
    """The part of ``blocked`` for what was offered rather than found standing."""
    if what.chore:
        if who.pet:
            return "not_able"
        if not who.chores_ok:
            return "unwell"
    if not any(
        (o.activity, o.furniture_id, o.room_id, o.chore)
        == (what.activity, what.furniture_id, what.room_id, what.chore)
        for o in home.offers
    ):
        return "not_due"
    # Its object need not be among the spots of free time.
    if what.furniture_id in home.full:
        return "taken"
    return "closed" if what.furniture_id in home.closed else None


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


def score(
    what: Candidate,
    who: Chooser,
    done: Mapping[str, float],
    now: float,
    seed: int = 0,
) -> Scored:
    if what.offered:
        # How often is its schedule's business; only which of the due comes first.
        base, need, recent, taste = DUE_BASE, 1.0, 1.0, 1.0
    else:
        base = BASE.get(what.activity, 1.0)
        if what.activity == "play" and what.furniture_id is None:
            base = FLOOR_PLAY_BASE
        need = _need(what.activity, who)
        recent = recency(what.activity, done, now)
        taste = TASTES.get(who.personality, {}).get(what.activity, 1.0)
    distance = 1.0 if what.room_id == who.room_id else ELSEWHERE
    block = int(now // NOISE_SECONDS)
    noise = 0.75 + 0.5 * _roll(who.id, block, what.activity, seed)
    total = base * need * recent * taste * distance * noise
    # Two places for the same thing are not always taken in the same order.
    total *= 1 + 1e-3 * _roll(who.id, block, what.furniture_id, what.room_id, seed)
    return Scored(what, total, base, need, recent, taste, distance, noise)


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
    found = candidates(who, home)
    due = [c for c in found if c.offered]
    if (
        current is not None
        and not current.fallback
        and current.started <= now < current.ends
        and blocked(current, who, home) is None
        # Free time gives way to what is due; nobody is got up from a nap for it.
        and (current.offered or current.activity == "nap" or not due)
        and (
            # Carried out on the tick before, or enough left to go back to.
            now - current.seen < 2 * MOVEMENT_SECONDS
            or current.ends - now >= RESUME_SECONDS
        )
    ):
        return Pick(replace(current, seen=max(now, current.seen)), kept=True)
    # What is worth taking up. Unlike ``blocked``, this never ends a run by itself.
    found = due or _without_last_two(
        [
            c
            for c in found
            if c.activity != "sweep" or now - done.get("sweep", -SWEEP_GAP) >= SWEEP_GAP
        ],
        done,
    )
    ranked = sorted(
        (score(c, who, done, now, seed) for c in found),
        key=lambda s: (
            -s.score,
            s.candidate.activity,
            s.candidate.room_id,
            s.candidate.furniture_id or "",
        ),
    )
    if not ranked:
        room = _floor_room(who, home) or who.room_id
        rest = Choice(
            "rest", room, None, None, now, now + MOVEMENT_SECONDS, now, fallback=True
        )
        return Pick(rest)
    best = ranked[0].candidate
    seconds = best.seconds
    if seconds is None:
        low, high = MINUTES[best.activity]
        seconds = 60 * (
            low + (high - low) * _roll(who.id, int(now), best.activity, seed)
        )
    taken = Choice(
        best.activity,
        best.room_id,
        best.furniture_id,
        best.furniture_kind,
        now,
        now + seconds,
        now,
        offered=best.offered,
        chore=best.chore,
    )
    return Pick(taken, top=tuple(ranked[:3]))
