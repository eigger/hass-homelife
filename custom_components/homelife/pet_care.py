"""Pet supplies (O-10): a dog chew, feeder, brush, litter box and leash stand.

Every step follows from the plan slot, the pet's ID and what stands in the room, so the same
time gives the same result and nothing is stored. What a pet does alone is its
``pet_care_step``; what it does with a person is a pair's ``pet_step``, like the cat wand.
"""

from datetime import datetime

from .const import MOVEMENT_SECONDS

DOGS = ("dog", "dog_shiba", "dog_husky")
PET_FEEDER = "pet_feeder"
SUPPLIES = ("dog_chew", PET_FEEDER, "pet_brush", "litter_box", "leash_stand")

# A pet's own 23-tick cycle, the one of the cat props (``room_snapshot``: 6, 7, 14, 15 for
# those and 2, 3, 10, 18 for the wand).
CYCLE = 23
_SOLO = {
    "dog": {6: ("dog_chew", "gnaw"), 7: ("dog_chew", "toss")},
    "cat": {20: ("litter_box", "dig"), 21: ("litter_box", "cover")},
}
# With a person: the object, the person's step and the pet's.
_BRUSH = ("pet_brush", "brush", "brushed")
_PAIRS = {
    "dog": {
        10: _BRUSH,
        18: ("leash_stand", "show_leash", "leash_wag"),
        19: ("leash_stand", "clip_leash", "leash_sit"),
    },
    "cat": {10: _BRUSH, 18: _BRUSH},
    "fox": {10: _BRUSH},
}
# The feeder pours at these local hours; ticks since the start of the hour.
FEEDING_HOURS = (8, 18)
FEEDING_STEPS = ("wait_meal", "feed", "feed")


def phase_of(slot: int, member_id: str) -> int:
    """The tick of the pet's own cycle."""
    return (slot + sum(ord(ch) for ch in member_id)) % CYCLE


def solo_step(kind: str, phase: int) -> tuple[str, str] | None:
    """The supply a pet uses alone on this tick and what it does there."""
    return _SOLO.get("dog" if kind in DOGS else kind, {}).get(phase)


def pair_step(kind: str, phase: int) -> tuple[str, str, str] | None:
    """The supply a person uses on the pet this tick, with both of their steps."""
    return _PAIRS.get("dog" if kind in DOGS else kind, {}).get(phase)


def feeding_step(clock: datetime) -> str | None:
    """What pets do at a feeder in the tick that starts at this local time."""
    if clock.hour not in FEEDING_HOURS:
        return None
    tick = (clock.minute * 60 + clock.second) // MOVEMENT_SECONDS
    return FEEDING_STEPS[tick] if tick < len(FEEDING_STEPS) else None
