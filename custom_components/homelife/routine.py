"""Deterministic daily needs for additional residents, independent of HA services."""

import math
from collections.abc import Callable

STEP = 900
MAX_OFFLINE = 7 * 86400


def choose_activity(
    energy: float,
    hunger: float,
    fun: float,
    hour: int,
    personality: str = "",
    habits: dict | None = None,
) -> str:
    """Choose a routine from satisfaction levels and local time."""
    if (
        energy < (35 if personality == "calm" else 25)
        or (hour >= 22 or hour < 7)
        and energy < 75
    ):
        return "sleep"
    if hunger < 40:
        return "cook"
    if fun < (65 if personality == "playful" else 45):
        return "play"
    if habits and hour in (16, 17):
        favourite = max(("play", "cook"), key=lambda key: habits.get(key, 0))
        if habits.get(favourite, 0) >= 4:
            return favourite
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
            member.energy,
            member.hunger,
            member.fun,
            local_hour(start),
            member.personality,
            member.habits,
        )
        member.habits[activity] = min(10000, member.habits.get(activity, 0) + 1)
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


def resident_room(member, space_ids: list[str], now: float) -> str:
    """Match the deterministic room schedule used by the live scene."""
    if member.room_id not in space_ids or not space_ids:
        return "home"
    slot = int(now // 55) + sum(ord(ch) for ch in member.id)
    if slot % 2 == 0 or len(space_ids) == 1:
        return member.room_id
    return space_ids[(slot // 2) % len(space_ids)]


def advance_social(members, space_ids: list[str], now: float) -> None:
    """Accumulate shared seconds once per aligned step, bounded during downtime."""
    boundary = int(now // STEP) * STEP
    for member in members.values():
        if member.joined_at is None:
            member.joined_at = now
        if member.social_updated_at is None:
            member.social_updated_at = math.ceil(now / STEP) * STEP
    for member in members.values():
        start = max(
            math.ceil(member.social_updated_at / STEP) * STEP, boundary - MAX_OFFLINE
        )
        while start < boundary:
            end = start + STEP
            cursor = start
            while cursor < end:
                next_slot = min(end, (int(cursor // 55) + 1) * 55)
                here = resident_room(member, space_ids, cursor)
                for other in members.values():
                    if (
                        other.id != member.id
                        and other.joined_at <= cursor
                        and resident_room(other, space_ids, cursor) == here
                    ):
                        member.affinity[other.id] = min(
                            604800,
                            member.affinity.get(other.id, 0) + int(next_slot - cursor),
                        )
                cursor = next_slot
            start = end
        member.social_updated_at = max(member.social_updated_at, boundary)
