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
# The lamp and the residents' rooms are read from the runtime, not the apartment.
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
    # Event props come and go by themselves; see async_apply_layout_history.
    "props": None,
    "lamp_room_id": (),
    "lamp_position": (),
    "lamp_hidden": (),
    "lamp_light_id": (),
    # The light check moves on by itself; see async_apply_layout_history.
    "onboarding_state": None,
    # Outside the apartment too; only whoever an edit moved is put back.
    "resident_rooms": None,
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


def _keep_door(door: Any, now: Any) -> Any:
    """Like _keep, without making another door of it."""
    result = deepcopy(door)
    if now is not None:
        result.color = now.color
    return result


def renamed(before: dict[str, Any], after: dict[str, Any]) -> bool:
    """Whether a command named a room, which alone does not count as a change."""
    return any(
        key in before["spaces"] and before["spaces"][key].name != space.name
        for key, space in after["spaces"].items()
    )


def put_back_kind_edit(
    values: dict[str, Any],
    current: dict[str, Any],
    expected: dict[str, Any],
    target: dict[str, Any],
) -> None:
    """Names and areas are kept, unless changing the kind is what set them.

    Changing a room's kind may name it or link it to an area (set_space_kind);
    those go back with the kind unless somebody has changed them since.
    """
    for key, space in values.items():
        was, now = expected.get(key), current.get(key)
        to = target["spaces"].get(key)
        if not (was and now and to) or (was.kind, was.name) == (to.kind, to.name):
            continue
        for field in ("name", "area_id"):
            if getattr(now, field) == getattr(was, field):
                setattr(space, field, getattr(to, field))


def restored(current: dict[str, Any], target: dict[str, Any]) -> dict[str, Any]:
    """The values to put back: the target's, keeping what is kept from the current."""
    result = {}
    for name, kept in LAYOUT_VALUES.items():
        value, now = target[name], current[name]
        if kept is None:
            result[name] = deepcopy(now)
        elif name == "doors":
            # A door's color is its own, wherever the record has it standing.
            now_doors = {door.uid: door for door in now}
            result[name] = [_keep_door(door, now_doors.get(door.uid)) for door in value]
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
