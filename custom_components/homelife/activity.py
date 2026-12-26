"""Short-lived evidence from committed plans, never browser arrival times."""

from dataclasses import dataclass

TRAVEL_SECONDS = 15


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

    @property
    def activity(self):
        return self.key[0]


def commit(turns, plans, now, decisions):
    """Remember where each resident was last planned, and since when."""
    result = {}
    for view in plans:
        who = view["id"]
        key = target(view)
        old = turns.get(who)
        same = old and old.key == key and now >= old.since
        if old and not same and 0 <= now - old.since < TRAVEL_SECONDS and decisions:
            decisions[who].record("early_change", previous_activity=old.activity)
        result[who] = Turn(key, old.since if same else now)
    return result
