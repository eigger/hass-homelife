"""Deterministic daily needs for additional residents, independent of HA services."""

import math
from collections.abc import Callable

from .const import MOVEMENT_SECONDS
from .feelings import DRINK_ACTIVITY, settle_offline

STEP = 900
MAX_OFFLINE = 7 * 86400
# Plans that count as being asleep: a night sleep goes on through any of them.
# "tired_rest" is the lie-down of somebody who found no free bed.
ASLEEP_PLANS = frozenset({"sleep", "nap", "charge", "tired_rest"})
# Hunger lost per hour asleep and awake: a whole night must not wake a full stomach.
SLEEP_HUNGER_LOSS = 2
HUNGER_LOSS = 5
MEAL_BELOW = 40
# A meal that hunger woke somebody for in the night stops here, enough to last until
# morning; by day a meal goes on to 70.
NIGHT_MEAL_UNTIL = 45
# One meal (see meals.py): seven plan slots of 55 seconds that restore this much hunger.
# A day loses about 96 points, so this makes two to four meals of it.
MEAL_GAIN = 35
MEAL_SECONDS = 7 * MOVEMENT_SECONDS
# Somebody fond of cooking starts a meal by habit only when this peckish.
HABIT_MEAL_BELOW = 50
# Hunger a shared bite restores per hour.
SHARED_GAIN = 30
# Cooking picked for something to do, at a counter: no meal, but practice all the same.
POTTER = "potter"
# Activities that are not a routine and so never build a habit. Hunger needs no
# entry: only "cook" and "snack" restore it, a drink decays like any other activity.
# What a resident does because an appliance in the room is running, finished or open is a
# reaction to the home's state, not a routine of theirs.
NON_HABIT_ACTIVITIES = frozenset(
    {
        # A trip to the library (see outings.py) is not a household habit.
        "outing_prepare",
        "outing_return",
        "family_leave",
        "family_return",
        DRINK_ACTIVITY,
        "device_start",
        "safety_look",
        "check_soil",
        "plant_cheer",
        "take_memo",
        "check_meter",
        "stuffy",
        "cooking_done",
        "await_finish",
        "wait_cooking",
        "smell_coffee",
        "enjoy_mist",
        "dance_together",
        "watch_cover",
        "pet_breeze",
        "pet_bask",
        "pet_watch_tv",
        "pet_groove",
        "music_nod",
        "watch_game",
        "watch_machine",
        "peek_fridge",
        "unload_laundry",
        "unload_dishes",
        "warm_hands",
        # What the notice objects (doorbell, mailbox, calendar, alarm clock, umbrella stand,
        # battery box, smart panel) make a resident do is a reaction to the home, not a routine.
        "answer_door",
        "pet_alert",
        "check_mail",
        "look_calendar",
        "wake_alarm",
        "take_umbrella",
        "check_batteries",
        "check_panel",
        # Keeping away from, chasing or helping a robot vacuum is a reaction to the home.
        "flee_vacuum",
        "chase_vacuum",
        "vacuum_help",
    }
)


WATCH_WEATHER = ("rainy", "pouring", "snowy", "snowy-rainy")


def watch_weather(slot: int, weather: str | None) -> bool:
    """Watch from a window for two 55-second slots every eleven minutes."""
    return slot % 12 >= 10 and weather in WATCH_WEATHER


def habit_slot(day_ordinal: int, resident_id: str) -> int:
    """Give one resident a stable slot for a local calendar day."""
    return day_ordinal + sum(map(ord, resident_id))


def is_night(hour: int) -> bool:
    """Whether a local hour belongs to the night."""
    return hour >= 22 or hour < 7


def sleeps_through_night(kind: str) -> bool:
    """People, Mori and robots sleep until morning; cats and dogs nap as they please."""
    return kind.startswith("person_") or kind in ("mori", "robot")


def choose_activity(
    energy: float,
    hunger: float,
    fun: float,
    hour: int,
    personality: str = "",
    habits: dict | None = None,
    *,
    habit_slot: int = 0,
    asleep: bool = False,
) -> str:
    """Choose a routine from satisfaction levels and local time.

    ``asleep`` says that a person, Mori or robot has already slept tonight: they stay
    asleep until morning however rested they are, unless hunger has become urgent.
    """
    if energy < (35 if personality == "calm" else 25) or (
        is_night(hour) and (energy < 75 or asleep and hunger >= 30)
    ):
        return "sleep"
    if hunger < MEAL_BELOW:
        return "cook"
    if fun < (65 if personality == "playful" else 45):
        return "play"
    if habits and hour in (16, 17):
        favourite = max(("play", "cook"), key=lambda key: habits.get(key, 0))
        count = max(0, min(10000, habits.get(favourite, 0)))
        # At most half of eligible days; urgent needs above always win.
        weight = min(4, count // 4)
        hungry_enough = favourite != "cook" or hunger < HABIT_MEAL_BELOW
        if weight and habit_slot % 8 < weight and hungry_enough:
            return favourite
    return "rest"


def advance_needs(
    member,
    now: float,
    local_hour: Callable[[float], int],
    *,
    offline: bool = False,
    local_day: Callable[[float], int] | None = None,
) -> bool:
    """Apply the last actual plan, or deterministic routine when history is unavailable.

    Returns whether the deterministic routine leaves the resident asleep for the night.
    """
    if member.planned_activity and not offline and member.needs_updated_at is not None:
        elapsed = max(0.0, min(MAX_OFFLINE, now - member.needs_updated_at))
        if not elapsed:
            return False
        # A pet eating from its bowl is a meal like any other: the same recovery
        # and the same cooking habit, counted once. A robot on its charging station
        # recovers, and builds the habit, exactly as one asleep.
        activity = {
            "eat_bowl": "cook",
            "charge": "sleep",
            "shared_meal": "snack",
            "shared_game": "play",
        }.get(member.planned_activity, member.planned_activity)
        hours = elapsed / 3600
        # What two share at a table is a bite of company, not one of their meals: it
        # recovers slowly, or friends would live on it and never sit down to eat.
        shared = member.planned_activity == "shared_meal"
        eating = activity in ("cook", "snack") and not shared
        # A meal is a few minutes long: a longer gap between updates is not all eating.
        meal = min(elapsed, MEAL_SECONDS) if eating else 0.0
        member.energy = max(
            0,
            min(
                100,
                member.energy
                + (
                    18
                    if activity in ("sleep", "nap")
                    # Quiet rest without a bed and coffee restore a little energy.
                    else 8
                    if activity in ("coffee", "tired_rest")
                    else -4
                )
                * hours,
            ),
        )
        loss = SLEEP_HUNGER_LOSS if activity in ("sleep", "nap") else HUNGER_LOSS
        member.hunger = max(
            0,
            min(
                100,
                member.hunger
                + MEAL_GAIN * meal / MEAL_SECONDS
                + (SHARED_GAIN * hours if shared else -loss * (elapsed - meal) / 3600),
            ),
        )
        fun_activities = (
            "play",
            "read",
            "create",
            "computer",
            "tv",
            "music",
            "dance_together",
            "pet_groove",
            "pet_watch_tv",
            "social",
            "window",
            "fresh_air",
        )
        member.fun = max(
            0, min(100, member.fun + (20 if activity in fun_activities else -3) * hours)
        )
        if activity not in NON_HABIT_ACTIVITIES:
            # Cooking is counted by the meal, getting ready and eating together; a
            # shared meal is nobody's cooking habit.
            unit, spent = STEP, elapsed
            if eating:
                activity, unit, spent = "cook", MEAL_SECONDS, meal
            elif activity == POTTER:
                # A quarter of an hour of it is as much practice as one meal.
                activity, unit = "cook", MEAL_SECONDS
                spent = elapsed * MEAL_SECONDS / STEP
            total = member.habit_progress.get(activity, 0.0) + spent
            complete = int(total // unit)
            member.habit_progress[activity] = total - complete * unit
            if complete:
                member.habits[activity] = min(
                    10000, member.habits.get(activity, 0) + complete
                )
        member.needs_updated_at = now
        return False
    boundary = int(now // STEP) * STEP
    # Only the offline catch-up needs the kind: a sleep under way goes on until morning.
    night_sleeper = offline and sleeps_through_night(member.kind)
    # A nap saved by day is judged by the threshold at its first night step.
    asleep = (
        night_sleeper
        and member.planned_activity in ASLEEP_PLANS
        and member.needs_updated_at is not None
        and is_night(local_hour(member.needs_updated_at))
    )
    if member.needs_updated_at is None:
        member.needs_updated_at = math.ceil(now / STEP) * STEP
        return asleep
    if offline:
        # Nothing is perceived while away: feelings fade and comfort drifts to neutral.
        settle_offline(member, min(MAX_OFFLINE, now - member.needs_updated_at), now)
    start = max(
        math.ceil(member.needs_updated_at / STEP) * STEP, boundary - MAX_OFFLINE
    )
    if boundary <= start:
        return asleep
    while start < boundary:
        hours = STEP / 3600
        hour = local_hour(start)
        activity = choose_activity(
            member.energy,
            member.hunger,
            member.fun,
            hour,
            member.personality,
            member.habits,
            habit_slot=habit_slot(
                local_day(start) if local_day else int(start // 86400) + 719163,
                member.id,
            ),
            asleep=asleep,
        )
        # A meal in the night does not end it, and fills only enough to sleep on.
        woken = asleep and is_night(hour)
        asleep = night_sleeper and is_night(hour) and (asleep or activity == "sleep")
        member.habits[activity] = min(10000, member.habits.get(activity, 0) + 1)
        member.energy = max(
            0, min(100, member.energy + (18 if activity == "sleep" else -4) * hours)
        )
        if activity == "cook":
            # One step holds a whole meal.
            gain = MEAL_GAIN
            if woken:
                gain = max(0, min(gain, NIGHT_MEAL_UNTIL - member.hunger))
        else:
            gain = -hours * (SLEEP_HUNGER_LOSS if activity == "sleep" else HUNGER_LOSS)
        member.hunger = max(0, min(100, member.hunger + gain))
        member.fun = max(
            0, min(100, member.fun + (20 if activity == "play" else -3) * hours)
        )
        start += STEP
    member.needs_updated_at = boundary
    return asleep


def resident_room(member, space_ids: list[str], now: float) -> str:
    """Match the deterministic room schedule used by the live scene."""
    if member.room_id not in space_ids or not space_ids:
        return "home"
    slot = int(now // 55) + sum(ord(ch) for ch in member.id)
    return _room_for_slot(member, space_ids, slot)


def visit_index(slot: int) -> int | None:
    """Stay home for three activity ticks before a short visit."""
    return slot // 4 if slot % 4 == 1 else None


def _room_for_slot(member, space_ids, slot):
    visit = visit_index(slot)
    if visit is None or len(space_ids) == 1:
        return member.room_id
    return space_ids[visit % len(space_ids)]


def _shared_seconds(first, second, space_ids: list[str], start: int, end: int) -> int:
    """Count shared time with one room-schedule cycle and two partial intervals."""
    cycle_slots = 4 * max(1, len(space_ids))
    seeds = [sum(map(ord, member.id)) for member in (first, second)]

    def room_at_slot(member, seed, slot):
        if member.room_id not in space_ids or not space_ids:
            return "home"
        return _room_for_slot(member, space_ids, slot + seed)

    matches = [
        room_at_slot(first, seeds[0], slot) == room_at_slot(second, seeds[1], slot)
        for slot in range(cycle_slots)
    ]
    prefix = [0]
    for match in matches:
        prefix.append(prefix[-1] + int(match) * 55)
    cycle_seconds = cycle_slots * 55

    def elapsed(timestamp):
        cycles, remainder = divmod(timestamp, cycle_seconds)
        slot, partial = divmod(remainder, 55)
        return cycles * prefix[-1] + prefix[slot] + int(matches[slot]) * partial

    return elapsed(end) - elapsed(start)


def connected(member, peer) -> bool:
    """Whether both have spent enough time together to count as friends."""
    return all(
        a.affinity.get(b.id, 0) >= (1800 if a.personality == "social" else 3600)
        for a, b in ((member, peer), (peer, member))
    )


def advance_social(members, space_ids: list[str], now: float) -> None:
    """Accumulate symmetric shared time once per aligned step, with bounded catch-up."""
    boundary = int(now // STEP) * STEP
    residents = list(members.values())
    for member in residents:
        if member.joined_at is None:
            member.joined_at = now
        if member.social_updated_at is None:
            member.social_updated_at = math.ceil(now / STEP) * STEP
    for index, first in enumerate(residents):
        for second in residents[index + 1 :]:
            start = max(
                math.ceil(first.social_updated_at / STEP) * STEP,
                math.ceil(second.social_updated_at / STEP) * STEP,
                math.ceil(first.joined_at / STEP) * STEP,
                math.ceil(second.joined_at / STEP) * STEP,
                boundary - MAX_OFFLINE,
            )
            if start >= boundary:
                continue
            shared = _shared_seconds(first, second, space_ids, start, boundary)
            if shared:
                first.affinity[second.id] = min(
                    MAX_OFFLINE, first.affinity.get(second.id, 0) + shared
                )
                second.affinity[first.id] = min(
                    MAX_OFFLINE, second.affinity.get(first.id, 0) + shared
                )
    for member in residents:
        member.social_updated_at = max(member.social_updated_at, boundary)


def next_routine_wake(now: float) -> int:
    """Merge routine-only wakes within 15s of movement; explicit deadlines win."""
    routine = (int(now // STEP) + 1) * STEP
    move = (int(now // MOVEMENT_SECONDS) + 1) * MOVEMENT_SECONDS
    offset = routine % MOVEMENT_SECONDS
    return move if min(offset, MOVEMENT_SECONDS - offset) <= 15 else min(routine, move)
