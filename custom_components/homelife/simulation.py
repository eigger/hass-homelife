"""The room's layout and its resident's deterministic rules."""

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Final

ROOM_ID: Final = "home"
RESIDENT_ID: Final = "mori"
DESK: Final = (24, 31)
DESK_SEAT: Final = (24, 43)
BED: Final = (83, 38)
REST_SPOT: Final = (47, 67)
CHAIR_SPOTS: Final = {
    "rug": (47, 47),
    "window": (59, 26),
    "corner": (70, 72),
}
SLEEPY: Final = 60
FATIGUE_PER_SECOND: Final = 0.18


class Activity(StrEnum):
    """What the resident is doing."""

    DESK = "desk"
    CHAIR = "chair"
    REST = "rest"
    SLEEP = "sleep"


class Tutorial(StrEnum):
    """State of the bidirectional light check."""

    CONNECT = "connect"
    GAME_ON = "game_on"
    EXTERNAL_OFF = "external_off"
    DONE = "done"


DURATION: Final = {
    Activity.DESK: 420,
    Activity.CHAIR: 45,
    Activity.REST: 45,
    Activity.SLEEP: 100,
}
FATIGUE_RATE: Final = {
    Activity.DESK: FATIGUE_PER_SECOND,
    Activity.CHAIR: FATIGUE_PER_SECOND,
    Activity.REST: -0.32,
    Activity.SLEEP: -1.0,
}


@dataclass
class Trace:
    """The book left behind after an observed lights-out."""

    location: str
    activity: str
    reason: str
    at: float


@dataclass
class Resident:
    """The resident and their simulation clock."""

    activity: Activity = Activity.REST
    fatigue: float = 12
    updated_at: float = 0
    due_at: float | None = None

    def fatigue_at(self, now: float) -> float:
        """Estimate fatigue without moving the stored clock."""
        elapsed = max(0, now - self.updated_at)
        value = self.fatigue + elapsed * FATIGUE_RATE[self.activity]
        return min(100, max(0, value))

    def begin(self, activity: Activity, now: float) -> None:
        """Record the fatigue and schedule the next decision."""
        self.fatigue = self.fatigue_at(now)
        self.updated_at = now
        self.activity = activity
        self.due_at = now + DURATION[activity]


@dataclass
class Room:
    """Persistent state for the room and the lamp's device binding."""

    light_id: str | None = None
    tutorial: Tutorial = Tutorial.CONNECT
    chair_spot: str | None = "rug"
    resident: Resident = field(default_factory=Resident)
    trace: Trace | None = None
    chair_position: tuple[int, int] | None = None

    def seat_position(self) -> tuple[int, int] | None:
        """Return a freely placed seat or a legacy named position."""
        return self.chair_position or CHAIR_SPOTS.get(self.chair_spot)

    def light_on(self, now: float) -> None:
        """Let an idle resident prepare for the next reading session."""
        if self.resident.activity == Activity.REST and self.resident.due_at is None:
            self.resident.begin(Activity.REST, now)

    def lights_out(self, now: float) -> None:
        """Choose a response using the fatigue at the observed event."""
        resident = self.resident
        if resident.activity != Activity.DESK:
            return
        if resident.fatigue_at(now) >= SLEEPY:
            resident.begin(Activity.SLEEP, now)
            self.trace = Trace("desk", Activity.SLEEP, "tired", now)
        elif self.seat_position() is None:
            resident.begin(Activity.REST, now)
            self.trace = Trace("desk", Activity.REST, "noChair", now)
        else:
            resident.begin(Activity.CHAIR, now)
            self.trace = Trace("chair", Activity.CHAIR, "rested", now)

    def advance(self, now: float, *, lamp_on: bool) -> None:
        """Apply all due resident decisions in chronological order."""
        resident = self.resident
        while (due := resident.due_at) is not None and due <= now:
            match resident.activity:
                case Activity.DESK:
                    action = (
                        Activity.SLEEP
                        if resident.fatigue_at(due) >= SLEEPY
                        else Activity.REST
                    )
                case Activity.CHAIR | Activity.SLEEP:
                    action = Activity.REST
                case Activity.REST:
                    action = Activity.DESK if lamp_on else Activity.SLEEP
                    if lamp_on:
                        self.trace = None
            resident.begin(action, due)

    def position(self) -> tuple[int, int]:
        """Locate the resident in the shared room coordinates."""
        return {
            Activity.DESK: DESK_SEAT,
            Activity.CHAIR: self.seat_position() or REST_SPOT,
            Activity.REST: REST_SPOT,
            Activity.SLEEP: BED,
        }[self.resident.activity]

    def book_position(self) -> tuple[int, int]:
        """Locate the single book on the desk or beside the current chair."""
        if (
            self.trace
            and self.trace.location == "chair"
            and (seat := self.seat_position())
        ):
            x, y = seat
            return x + 8, y + 3
        return DESK
