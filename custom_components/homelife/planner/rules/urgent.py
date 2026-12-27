"""Needs that cannot wait: sleep, then food, then fun."""

from ...choice import FUN_ONLY, LEISURE_ACTIVITIES, PET_LEISURE
from ...const import PET_KINDS, READING_KINDS
from ..checks import armchair_activity
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick


def sleep(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Worn out. Where they lie down is found later."""
    if not who.urgent_sleep:
        return None
    return Proposal(rule="urgent_sleep", activity="sleep", room_id=who.room_id)


def food(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Very hungry. The meal itself is put together later."""
    if not who.urgent_food:
        return None
    return Proposal(rule="urgent_food", activity="cook", room_id=who.room_id)


def fun(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Badly bored: what can be done at once, not a free choice."""
    if not who.urgent_fun:
        return None
    member, items = who.member, who.items
    free = [i for i in items if not seats.full(i, member.id)]
    # A computer in use is still chosen when a free desk is left to read at.
    desk_free = any(item.kind in READING_KINDS for item in free)
    choices = [
        item
        for item in items
        if (item in free or (item.kind == "computer" and desk_free))
        and LEISURE_ACTIVITIES.get(item.kind) in FUN_ONLY
        and (member.kind not in PET_KINDS or item.kind in PET_LEISURE)
    ]
    activity, target = "play", None
    if choices:
        turn = who.slot // 2
        favourites = [i for i in choices if i.kind in ("rug", "runner_rug", "table")]
        pool = favourites if favourites and turn % 5 != 3 else choices
        target = pool[turn % len(pool)]
        activity = armchair_activity(target, member)
    return Proposal(
        rule="urgent_fun",
        activity=activity,
        room_id=who.room_id,
        target_id=target.id if target else None,
        leisure=True,
    )
