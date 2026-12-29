"""Floor plan records for undo and redo (SPACE-04), kept in memory only.

A record is the plan just before one structure command and just after it. Applying
it is refused unless the plan is still as the record left it.
"""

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


# A door has no ID and its spot and rooms both change when it moves. Which door is
# which is therefore settled once, from the command itself, and followed after that.


def _spot(door: Any) -> tuple:
    return door.rooms, door.x, door.y, door.axis


def _take(doors: list, spot: tuple) -> Any:
    """Remove and return the door standing there; two may share a spot."""
    index = next((i for i, door in enumerate(doors) if _spot(door) == spot), None)
    return None if index is None else doors.pop(index)


def door_links(before: list, after: list) -> list[tuple[int, int]]:
    """Which door of one side is which of the other, as (before, after) indexes.

    Doors the command left in their spot are themselves. It moves the others
    without changing their order, so those left over pair up as listed.
    """
    left = list(enumerate(after))
    links, moved = [], []
    for index, door in enumerate(before):
        found = next(
            (i for i, (_, d) in enumerate(left) if _spot(d) == _spot(door)), None
        )
        if found is None:
            moved.append(index)
        else:
            links.append((index, left.pop(found)[0]))
    links += [(index, other) for index, (other, _) in zip(moved, left, strict=False)]
    return links


def restored(
    current: dict[str, Any], target: dict[str, Any], doors: list[tuple[int, int]]
) -> dict[str, Any]:
    """The values to put back: the target's, keeping what is kept from the current.

    ``doors`` pairs an index of the current doors with one of the target's.
    """
    now_doors = {there: current["doors"][here] for here, there in doors}
    result = {}
    for name, kept in LAYOUT_VALUES.items():
        value, now = target[name], current[name]
        if kept is None:
            result[name] = deepcopy(now)
        elif name == "doors":
            result[name] = [
                _keep(door, now_doors.get(index), kept)
                for index, door in enumerate(value)
            ]
        elif isinstance(value, dict):
            result[name] = {
                key: _keep(item, now.get(key), kept) for key, item in value.items()
            }
        else:
            result[name] = deepcopy(value)
    return result


def in_order(current: dict[str, Any], recorded: dict[str, Any]) -> dict[str, Any]:
    """The current values with the doors listed as the record lists them.

    Only for values that compare equal to it, so every recorded door is there.
    """
    left = list(current["doors"])
    return {**current, "doors": [_take(left, _spot(d)) for d in recorded["doors"]]}


class LayoutHistory:
    """The newest records by ID. A restart or a new world starts empty."""

    def __init__(self) -> None:
        self._records: dict[str, dict[str, Any]] = {}

    def add(self, before: dict[str, Any], after: dict[str, Any]) -> str:
        # A new edit ends every redo, so those records make room first.
        for key in [k for k, record in self._records.items() if record["undone"]]:
            del self._records[key]
        history_id = uuid4().hex
        self._records[history_id] = {
            "before": before,
            "after": after,
            "doors": door_links(before["doors"], after["doors"]),
            "undone": False,
        }
        while len(self._records) > LIMIT:
            del self._records[next(iter(self._records))]
        return history_id

    def get(self, history_id: str) -> dict[str, Any] | None:
        return self._records.get(history_id)

    def clear(self) -> None:
        self._records.clear()
