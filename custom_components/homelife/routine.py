"""Deterministic daily needs for additional residents, independent of HA services."""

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
    if member.needs_updated_at is None:
        member.needs_updated_at = now
        return
    start = max(member.needs_updated_at, now - MAX_OFFLINE)
    if now <= start:
        return
    while start < now:
        end = min(now, (int(start // STEP) + 1) * STEP)
        hours = (end - start) / 3600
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
        start = end
    member.needs_updated_at = now
