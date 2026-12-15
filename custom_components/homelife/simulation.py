"""Shared identifiers and the pure lights-out rule for every resident."""

from typing import Final

ROOM_ID: Final = "home"
RESIDENT_ID: Final = "mori"
# A reader whose energy is below this goes to bed when the room goes dark.
SLEEPY_ENERGY: Final = 40
# How long a lights-out reaction overrides the normal routine.
LIGHTS_OUT_SECONDS: Final = {"sleep": 100, "read": 45, "rest": 45}
# Furniture a resident can keep reading in after the desk goes dark.
SEAT_KINDS: Final = ("chair", "sofa")
# Furniture the resident is reading at when the lights go out.
READING_KINDS: Final = ("desk", "bookcase")


def lights_out_reaction(energy: float, has_seat: bool) -> tuple[str, str, str]:
    """Choose (activity, book location, reason) for a reader whose room went dark."""
    if energy < SLEEPY_ENERGY:
        return "sleep", "desk", "tired"
    if has_seat:
        return "read", "chair", "rested"
    return "rest", "desk", "noChair"
