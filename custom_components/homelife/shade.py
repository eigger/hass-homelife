"""Curtains and blinds of a window (SHADE-01).

A window's treatment is its type (``Apartment.shades``) and, for each layer of that
type, an optional cover bound under the key ``shade:<opening id>:<layer>``. A window
with no entry keeps the plain tied-back drapes it has always had. A layer with no
cover is drawn open by day and closed at night; only a linked one is ever a device.
"""

from __future__ import annotations

from collections.abc import Mapping

from homeassistant.core import State

# The sheer hangs next to the glass, the blackout on the room side.
LAYERS: dict[str, tuple[str, ...]] = {
    "none": (),
    "curtain": ("curtain",),
    "blinds": ("blinds",),
    "double": ("sheer", "blackout"),
}
TYPES = tuple(LAYERS)
# The layer that lets light through when it is closed.
SHEER = "sheer"

# Covers that hang in a window and are never its glass.
SHADE_CLASSES = frozenset({"curtain", "blind", "shade", "shutter", "awning"})
# Covers that can never be a shade.
NOT_SHADE_CLASSES = frozenset({"garage", "gate", "door", "window"})

# Light through a window: all of it, only scattered light, or none.
DIRECT, DIFFUSE, DARK = "direct", "diffuse", "dark"

# The hours a layer with no cover opens and shuts.
OPEN_HOUR, CLOSE_HOUR = 7, 19


def key(opening_id: str, layer: str) -> str:
    """The binding key of one layer."""
    return f"shade:{opening_id}:{layer}"


def split_target(target_id: str) -> tuple[str, str]:
    """(opening id, layer) of a shade binding's target ID."""
    opening_id, _, layer = target_id.rpartition(":")
    return opening_id, layer


def is_glass_cover(state: State) -> bool:
    """Whether a cover linked to a window may stand for its glass."""
    device_class = state.attributes.get("device_class")
    return not (isinstance(device_class, str) and device_class in SHADE_CLASSES)


def accepts(state: State) -> bool:
    """Whether an entity may be linked to a shade layer."""
    if state.domain != "cover":
        return False
    device_class = state.attributes.get("device_class")
    return device_class is None or (
        isinstance(device_class, str) and device_class not in NOT_SHADE_CLASSES
    )


def position(state: State | None) -> int | None:
    """How far a linked cover is open, 0 to 100, or None while it cannot say."""
    if state is None or state.state not in ("open", "closed", "opening", "closing"):
        return None
    value = state.attributes.get("current_position")
    if type(value) in (int, float) and 0 <= value <= 100:
        return round(value)
    if state.state == "closed":
        return 0
    return 100


def scheduled_open(hour: int) -> bool:
    """Whether an unlinked layer stands open at a local hour, unless a resident moved it."""
    return OPEN_HOUR < hour <= CLOSE_HOUR


def light(positions: Mapping[str, int | None]) -> str | None:
    """What comes through a window with these layer positions; None if unknown.

    A shut opaque layer settles it whatever the others say.
    """
    if any(value == 0 for layer, value in positions.items() if layer != SHEER):
        return DARK
    if any(value is None for value in positions.values()):
        return None
    return DIFFUSE if positions.get(SHEER) == 0 else DIRECT
