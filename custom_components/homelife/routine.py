"""Deterministic daily needs for additional residents, independent of HA services."""

import math
from collections.abc import Callable

STEP = 900
MAX_OFFLINE = 7 * 86400


def choose_activity(energy: float, hunger: float, fun: float, hour: int) -> str:
    """Choose a routine from satisfaction levels and local time."""
    if energy < 25 or (hour >= 22 or hour < 7) and energy < 75:
        return "sleep"
    if hunger < 40:
        return "cook"
    if fun < 45:
        return "play"
    return "rest"


def advance_needs(member, now: float, local_hour: Callable[[float], int]) -> None:
    """Advance needs in bounded steps; retain at most a week of offline time."""
    boundary = int(now // STEP) * STEP
    if member.needs_updated_at is None:
        member.needs_updated_at = math.ceil(now / STEP) * STEP
        return
    start = max(
        math.ceil(member.needs_updated_at / STEP) * STEP, boundary - MAX_OFFLINE
    )
    if boundary <= start:
        return
    while start < boundary:
        hours = STEP / 3600
        activity = choose_activity(
            member.energy, member.hunger, member.fun, local_hour(start)
        )
        member.energy = max(
            0, min(100, member.energy + (18 if activity == "sleep" else -4) * hours)
        )
        member.hunger = max(
            0, min(100, member.hunger + (30 if activity == "cook" else -5) * hours)
        )
        member.fun = max(
            0, min(100, member.fun + (20 if activity == "play" else -3) * hours)
        )
        start += STEP
    member.needs_updated_at = boundary
