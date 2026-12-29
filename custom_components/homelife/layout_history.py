"""Floor plan records for undo and redo (SPACE-04), kept in memory only.

A record is the plan just before one structure command and just after it. Applying
it is refused unless the plan is still as the record left it.
"""

from collections.abc import Callable
from copy import deepcopy
from dataclasses import asdict, is_dataclass, replace
from typing import Any
from uuid import uuid4

LIMIT = 20

# Every value a record holds. The fields listed are not compared and keep what they
# hold now when a record is applied: they are chosen again easily (names, areas,
# finishes) or change by themselves. None does the same for the whole value.
# The lamp stands outside the apartment, in the last five.
LAYOUT_VALUES: dict[str, tuple[str, ...] | None] = {
    "spaces": ("name", "wallpaper", "floor", "area_id", "area_unlinked"),
    "doors": ("color",),
    "openings": ("color",),
    "shades": (),
    "lights": ("on",),
    "furniture": ("color", "material"),
    "rotations": (),
    "labels": (),
    "bindings": (),
    "requestable": (),
    "soil_thresholds": (),
    "bowls": None,
    "lamp_room_id": (),
    "lamp_position": (),
    "lamp_hidden": (),
    "lamp_light_id": (),
    # The light check moves on by itself; see async_apply_layout_history.
    "onboarding_state": None,
}


def capture(home: Any, lamp: dict[str, Any]) -> dict[str, Any]:
    """A copy of every recorded value, from the apartment and the lamp's fields."""
    return {
        name: deepcopy(lamp[name] if name in lamp else getattr(home, name))
        for name in LAYOUT_VALUES
    }


def _plain(value: Any, kept: tuple[str, ...]) -> Any:
    if not is_dataclass(value):
        return value
    return {key: item for key, item in asdict(value).items() if key not in kept}


def comparable(snapshot: dict[str, Any]) -> dict[str, Any]:
    """What of a record has to match, without the order things happen to be in."""
    result = {}
    for name, kept in LAYOUT_VALUES.items():
        if kept is None:
            continue
        value = snapshot[name]
        if isinstance(value, dict):
            result[name] = {key: _plain(item, kept) for key, item in value.items()}
        elif isinstance(value, list):
            result[name] = sorted((_plain(item, kept) for item in value), key=repr)
        else:
            result[name] = value
    return result


def _keep(item: Any, now: Any, kept: tuple[str, ...]) -> Any:
    if now is None or not kept:
        return deepcopy(item)
    return replace(deepcopy(item), **{key: getattr(now, key) for key in kept})


def _doors_now(value: list, doors: list) -> list:
    """For each recorded door the one it is now, or None; no door is taken twice.

    A door has no ID. Those still in their spot are paired first, and only what is
    left over is paired by the rooms it joins, in the order the plan lists them.
    """
    left = list(doors)

    def take(key: Callable[[Any], Any], wanted: Any) -> Any:
        found = next((door for door in left if key(door) == wanted), None)
        if found is not None:
            left.remove(found)
        return found

    def spot(door: Any) -> tuple:
        return door.rooms, door.x, door.y, door.axis

    def rooms(door: Any) -> tuple:
        return door.rooms

    paired = [take(spot, spot(door)) for door in value]
    return [
        found or take(rooms, door.rooms)
        for door, found in zip(value, paired, strict=True)
    ]


def restored(current: dict[str, Any], target: dict[str, Any]) -> dict[str, Any]:
    """The values to put back: the target's, keeping what is kept from the current."""
    result = {}
    for name, kept in LAYOUT_VALUES.items():
        value, now = target[name], current[name]
        if kept is None:
            result[name] = deepcopy(now)
        elif name == "doors":
            result[name] = [
                _keep(door, found, kept)
                for door, found in zip(value, _doors_now(value, now), strict=True)
            ]
        elif isinstance(value, dict):
            result[name] = {
                key: _keep(item, now.get(key), kept) for key, item in value.items()
            }
        else:
            result[name] = deepcopy(value)
    return result


class LayoutHistory:
    """The newest records by ID. A restart or a new world starts empty."""

    def __init__(self) -> None:
        self._records: dict[str, dict[str, Any]] = {}

    def add(self, before: dict[str, Any], after: dict[str, Any]) -> str:
        # A new edit ends every redo, so those records make room first.
        for key in [k for k, record in self._records.items() if record["undone"]]:
            del self._records[key]
        history_id = uuid4().hex
        self._records[history_id] = {"before": before, "after": after, "undone": False}
        while len(self._records) > LIMIT:
            del self._records[next(iter(self._records))]
        return history_id

    def get(self, history_id: str) -> dict[str, Any] | None:
        return self._records.get(history_id)

    def clear(self) -> None:
        self._records.clear()
