"""Short-lived evidence from committed plans, never browser arrival times."""

from dataclasses import dataclass

from .const import MOVEMENT_SECONDS

TRAVEL_SECONDS = 15
# Minimum and maximum uninterrupted ordinary leisure, in movement slots.
DURATIONS = {"sit": (1, 4), "read": (1, 12), "computer": (2, 6), "play": (1, 10)}


def target(view):
    return tuple(
        view.get(k)
        for k in (
            "activity",
            "current_room_id",
            "furniture_id",
            "opening_id",
            "seat_index",
        )
    )


@dataclass(frozen=True, slots=True)
class Turn:
    key: tuple
    since: float
    started: float
    ordinary: bool
    recent: tuple[str, ...] = ()
    pause: tuple[str, float] | None = None

    @property
    def activity(self):
        return self.key[0]

    def holds(self, now):
        return (
            self.ordinary
            and 0 <= now - self.since < MOVEMENT_SECONDS * DURATIONS[self.activity][0]
        )

    def excluded(self, now):
        if self.expired(now):
            return self.activity
        if self.pause and self.since <= now < self.pause[1]:
            return self.pause[0]
        return None

    def expired(self, now):
        return (
            self.activity in DURATIONS
            and now - self.started >= MOVEMENT_SECONDS * DURATIONS[self.activity][1]
        )


def commit(turns, plans, ordinary, now, decisions):
    """Only protect an ordinary choice that survived reservations and events."""
    result = {}
    for view in plans:
        who = view["id"]
        key = target(view)
        old = turns.get(who)
        same = old and old.key == key and now >= old.since
        if old and not same and 0 <= now - old.since < TRAVEL_SECONDS and decisions:
            decisions[who].record("early_change", previous_activity=old.activity)
        eligible = ordinary.get(who) == (key[0], key[2]) and not view.get("event_id")
        recent = old.recent if old and now >= old.since else ()
        if old and now >= old.since and key[0] != old.activity:
            recent = (old.activity, *recent[:3])
        started = (
            old.started if old and old.activity == key[0] and now >= old.since else now
        )
        pause = None
        if old and now >= old.since:
            if old.expired(now) and old.activity != key[0]:
                pause = (old.activity, now + MOVEMENT_SECONDS)
            elif old.pause and now < old.pause[1]:
                pause = old.pause
        result[who] = Turn(
            key, old.since if same else now, started, eligible, recent, pause
        )
    return result
