"""Replay one resident's routine without a runtime, HA clock or device bindings."""

import asyncio
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from .routine import (
    STEP,
    advance_needs,
    choose_activity,
    habit_slot,
    is_night,
    sleeps_through_night,
    watch_weather,
)

DAY_STEPS = 86400 // STEP


@dataclass(slots=True)
class _Resident:
    energy: float
    hunger: float
    fun: float
    comfort: float
    habits: dict[str, int]
    needs_updated_at: float
    habit_progress: dict[str, float] = field(default_factory=dict)
    planned_activity: str = ""


async def replay(observed_at: str, needs: dict, profile: dict, args: dict) -> dict:
    """Sample the routine at quarter-hour boundaries on the observation's UTC date."""
    start = datetime.fromisoformat(observed_at).replace(
        hour=args["start_hour"], minute=0, second=0, microsecond=0
    )
    member = _Resident(
        **needs, habits=profile["habits"].copy(), needs_updated_at=start.timestamp()
    )
    who, seed, weather = args["resident_id"], args["seed"], args["weather"]
    counts = Counter()
    now = start
    night_sleeper = sleeps_through_night(profile["kind"])
    asleep = False
    for step in range(args["steps"]):
        if step % 8 == 0:
            await asyncio.sleep(0)
        activity = choose_activity(
            member.energy,
            member.hunger,
            member.fun,
            now.hour,
            profile["personality"],
            member.habits,
            habit_slot=habit_slot(now.toordinal(), who) + seed,
            asleep=asleep,
        )
        asleep = (
            night_sleeper and is_night(now.hour) and (asleep or activity == "sleep")
        )
        slot = int(now.timestamp() // 55) + habit_slot(0, who) + seed
        if activity == "rest" and profile["window"] and watch_weather(slot, weather):
            activity = "window"
        counts[activity] += 1
        member.planned_activity = activity
        now += timedelta(seconds=STEP)
        advance_needs(
            member,
            now.timestamp(),
            lambda ts: datetime.fromtimestamp(ts, start.tzinfo).hour,
        )
    return {
        "resident_id": who,
        "seed": seed,
        "weather": weather,
        "start": start.isoformat(),
        "end": now.isoformat(),
        "step_seconds": STEP,
        "steps": args["steps"],
        "activity_counts": dict(counts),
        "final_needs": {key: round(getattr(member, key), 2) for key in needs},
    }
