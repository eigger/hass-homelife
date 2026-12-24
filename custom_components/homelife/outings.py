"""The trip to the library (LIFE-10): prepare, go out, come back, read the book.

A trip is one timestamp. Its stage is read from the clock, so a restart or a long
stop needs no replay: past the due time the resident is simply home again. Only the
borrowed book has a state of its own, and it is handed over and returned once.

``at_home`` is the one place that says whether a resident is in the house. Whoever
is out is left out of the plan, so nothing in the house can reach them. That is so
for this trip and for a resident linked to a real person who is away (see
family.py); a linked resident starts no trip of their own.

No random number is drawn: which day, when and who follow from the local date.
"""

from datetime import UTC, datetime

from homeassistant.core import callback
from homeassistant.util import dt as dt_util

from . import feelings
from .const import MOVEMENT_SECONDS, PET_KINDS
from .routine import choose_activity
from .stories import finite

PREPARE_SECONDS = MOVEMENT_SECONDS
AWAY_SECONDS = 10 * 60
RETURN_SECONDS = MOVEMENT_SECONDS
# How long the borrowed book is read, in total, before it goes back.
READ_SECONDS = 5 * MOVEMENT_SECONDS
# One trip per household every third local day, between these hours.
EVERY_DAYS = 3
OPENS = 10
CLOSES = 17
# Needs a resident must still meet, so that nothing urgent waits for them.
MIN_ENERGY = 60
MIN_HUNGER = 50
MIN_FUN = 40
# Only an ordinary free moment is left for a trip.
IDLE_PLANS = frozenset(
    {
        "rest",
        "sit",
        "window",
        "read",
        "play",
        "computer",
        "tv",
        "music",
        "music_nod",
        "watch_game",
    }
)

PREPARE = "outing_prepare"
AWAY = "outing_away"
RETURN = "outing_return"
# The same walk out and in for a linked person, in words that claim no library.
FAMILY_LEAVE = "family_leave"
FAMILY_AWAY = "family_away"
FAMILY_RETURN = "family_return"
FAMILY_ACTIVITIES = (FAMILY_LEAVE, FAMILY_RETURN)
# Never written to storage: they would tell when a person left or came home.
FAMILY_PLANS = (FAMILY_LEAVE, FAMILY_AWAY, FAMILY_RETURN)
ACTIVITIES = (PREPARE, RETURN, FAMILY_LEAVE, FAMILY_RETURN)
FAMILY_STAGES = ("prepare", "away", "return")
# Where the borrowed book is read, most comfortable first.
READING_SEATS = ("armchair", "sofa", "chair", "desk", "bookcase")
# The book is "due" while the resident is on the way, "held" until it is read.
BOOKS = ("due", "held")


def can_travel(member) -> bool:
    """People and Mori make the trip; pets and robots stay in."""
    return member.kind not in PET_KINDS and member.kind != "robot"


def clean(record) -> dict:
    """Keep only a well-formed trip; anything else means no trip and no book."""
    if not isinstance(record, dict):
        return {}
    at, book = record.get("at"), record.get("book")
    if not finite(at) or at < 0 or book not in BOOKS:
        return {}
    read, seen = record.get("read"), record.get("seen")
    return {
        "at": float(at),
        "book": book,
        "read": float(read) if finite(read) and read > 0 else 0.0,
        **({"seen": float(seen)} if finite(seen) else {}),
    }


def real_stage(member, now: float) -> str | None:
    """The part of a linked person's going out or coming in; None at home."""
    presence = getattr(member, "family", None)
    return presence.stage(now) if presence and can_travel(member) else None


def stage(member, now: float) -> str | None:
    """Out, coming or going for either reason; a real absence comes first."""
    return real_stage(member, now) or trip_stage(member, now)


def trip_stage(member, now: float) -> str | None:
    """Which part of a trip the clock says this is; None once back (or never gone)."""
    if not member.outing or not can_travel(member):
        return None
    since = now - member.outing["at"]
    if since < 0:
        return None
    for name, seconds in (
        ("prepare", PREPARE_SECONDS),
        ("away", AWAY_SECONDS),
        ("return", RETURN_SECONDS),
    ):
        if since < seconds:
            return name
        since -= seconds
    return None


def at_home(member, now: float) -> bool:
    """Whether this resident is in the house."""
    return stage(member, now) != "away"


def has_book(member, now: float) -> bool:
    """Whether a borrowed book is waiting to be read by somebody who is back."""
    return member.outing.get("book") == "held" and trip_stage(member, now) is None


def deadlines(member, now: float):
    """The stage changes still ahead."""
    if presence := getattr(member, "family", None):
        yield from presence.deadlines(now)
    if member.outing:
        edge = member.outing["at"]
        for seconds in (PREPARE_SECONDS, AWAY_SECONDS, RETURN_SECONDS):
            edge += seconds
            if edge > now:
                yield edge


def entry_door(apartment):
    """The front door, or None: a home without one has no trips."""
    return next(
        (op for _, op in sorted(apartment.openings.items()) if op.kind == "entry_door"),
        None,
    )


class OutingMixin:
    """Start, settle and finish the trips of a household."""

    @callback
    def _advance_outings(self, now: float) -> None:
        """Hand over due books, drop trips that can no longer happen, maybe start one."""
        residents = self.apartment.residents
        self._sync_family()
        door = entry_door(self.apartment) is not None
        for member in residents.values():
            if member.family:
                member.family.settle(now, door and not self._onboarding_pinned(member))
            if not member.outing:
                continue
            part = trip_stage(member, now)
            if not can_travel(member) or (
                part == "prepare"
                and (
                    entry_door(self.apartment) is None
                    or self._onboarding_pinned(member)
                    # Real presence decides from here on; no book was taken yet.
                    or member.family is not None
                )
            ):
                member.outing = {}
                self._world_dirty = True
            elif member.outing["book"] == "due" and part not in ("prepare", "away"):
                member.outing["book"] = "held"
                self._log_outing(now, member, "resident_borrowed_book")
        self._start_outing(now)

    def _start_outing(self, now: float) -> None:
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        day, today = local.date().toordinal(), local.date().isoformat()
        turn = day // EVERY_DAYS
        if (
            day % EVERY_DAYS
            or self.outing_day == today
            # The library opens at a different hour from one trip day to the next.
            or not OPENS + turn % (CLOSES - OPENS - 1) <= local.hour < CLOSES
            or entry_door(self.apartment) is None
            or self._welcome.active(now)
            or self._welcome.pending is not None
            or any(trip_stage(m, now) for m in self.apartment.residents.values())
        ):
            return
        busy = self._outing_busy()
        free = [
            member
            for who, member in sorted(self.apartment.residents.items())
            if who not in busy and self._free_to_go(member, now, local)
        ]
        if not free:
            return
        free[turn % len(free)].outing = {"at": now, "book": "due", "read": 0.0}
        self.outing_day = today
        self._world_dirty = True

    def _outing_busy(self) -> set[str]:
        """Who is part of something under way that should not lose them."""
        run = getattr(self, "_event_run", None)
        talk = self.conversations.active
        lessons = getattr(self, "_lessons", None) or {}
        return {
            *(run["pair"] if run else ()),
            *getattr(self, "_cooking", {}),
            *(who for scene in self.events.active for who in scene.roles.values()),
            *((talk.fact.who, talk.listener) if talk else ()),
            *lessons,
            *(lesson["teacher"] for lesson in lessons.values()),
            *(req["resident_id"] for req in self._active_requests()),
        }

    def _free_to_go(self, member, now: float, local) -> bool:
        return bool(
            can_travel(member)
            # Somebody linked to a real person goes out when that person does.
            and member.family is None
            # One borrowed book at a time.
            and not member.outing
            and not self._onboarding_pinned(member)
            and member.planned_activity in IDLE_PLANS
            and member.energy >= MIN_ENERGY
            and member.hunger >= MIN_HUNGER
            and member.fun >= MIN_FUN
            and not (member.reaction and now < member.reaction.get("until", 0))
            and not member.refuge
            and not feelings.active_temperature_axis(member)
            and not feelings.active_humidity_axis(member)
            and not (member.creative.goal and member.creative.goal.since_us is not None)
            and choose_activity(
                member.energy,
                member.hunger,
                member.fun,
                local.hour,
                member.personality,
                member.habits,
            )
            == "rest"
        )

    def _read_borrowed(self, member, now: float, reading: bool) -> None:
        """Count a committed plan of reading; return the book once it is read."""
        record = member.outing
        if not reading:
            if record.pop("seen", None) is not None:
                self._world_dirty = True
            return
        seen = record.get("seen")
        # A longer gap (a stopped server) was not spent reading.
        if seen is not None and 0 < now - seen <= 2 * MOVEMENT_SECONDS:
            record["read"] += now - seen
        record["seen"] = now
        self._world_dirty = True
        if record["read"] >= READ_SECONDS:
            member.outing = {}
            self._log_outing(now, member, "resident_returned_book")

    def _log_outing(self, now: float, member, event: str) -> None:
        self._log_journal(
            now,
            resident_id=member.id,
            resident_name=member.name,
            room_id=member.room_id,
            event=event,
        )
        self._world_dirty = True

    def _away_view(self, member, now: float) -> dict:
        """What a screen shows of somebody who is out: a card, and no body."""
        door = entry_door(self.apartment)
        return {
            **self._member_view(member),
            "current_room_id": door.room_id if door else member.room_id,
            "activity": FAMILY_AWAY if real_stage(member, now) else AWAY,
            "away": True,
            "x": None,
            "y": None,
            "furniture_id": None,
            "furniture_kind": None,
            "opening_id": None,
            "seat_index": None,
            "social_peer_id": None,
            "comfort": None,
            "coping": None,
            "adaptation": feelings.adaptation_summary(member),
            "daily_talk": None,
            "daily_story": None,
            "memory_recall": None,
            "player": self._player_snapshot(
                member.player_last_at,
                None,
                None,
                now,
            ),
            "needs": {
                "energy": round(member.energy),
                "hunger": round(member.hunger),
                "fun": round(member.fun),
                "comfort": round(member.comfort),
            },
        }
