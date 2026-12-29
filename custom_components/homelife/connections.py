"""The one place that says which rooms a doorway joins.

The plan's own doors, the door openings placed on a wall and the cells where a
wall was taken away are told here alike, so both rooms see them. connections() in frontend/scene/shared.js is the twin of
this one, and tests/connection_cases.json holds both to the same list.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

# The kind of an opening that is one wall cell taken away between two rooms.
OPEN_WALL = "open"
# The openings one walks through. A patio door is not among them.
_WALKED = ("door", "entry_door", OPEN_WALL)


@dataclass(frozen=True)
class Connection:
    """A doorway, in plan units."""

    x: float
    y: float
    axis: str
    # Both sides; only the room itself when nothing lies behind the doorway.
    rooms: tuple[str, ...]
    # "structural" (one of the plan's own doors), "door", "entry_door" or "open"
    # (openings). An open wall is one of these for every cell of it.
    via: str
    # "room", "yard" (one side is the yard) or "outside" (no other side).
    to: str
    # The plan's own door, when that is what this is.
    door: object | None = None


def connections(
    home,
    room_id: str | None = None,
    *,
    doors: Iterable | None = None,
    openings: Iterable | None = None,
) -> list[Connection]:
    """Every doorway of the home, or those of one room.

    ``doors`` and ``openings`` stand in for the home's own to try out a change.
    """
    yard = home.yard
    yard_id = yard.id if yard is not None else None

    def to(rooms) -> str:
        if len(rooms) < 2:
            return "outside"
        return "yard" if yard_id in rooms else "room"

    found = [
        Connection(
            door.x,
            door.y,
            door.axis,
            tuple(door.rooms),
            "structural",
            to(door.rooms),
            door,
        )
        for door in (home.doors if doors is None else doors)
    ]
    for op in home.openings.values() if openings is None else openings:
        if op.kind not in _WALKED or (space := home.spaces.get(op.room_id)) is None:
            continue
        axis, fixed, along = cell = home._wall_cell(space, op.side, op.offset)
        x, y = (along + 0.5, fixed) if axis == "horizontal" else (fixed, along + 0.5)
        rooms = (space.id,)
        if (shared := home._shared_rooms_for_cell(*cell)) is not None:
            rooms += tuple(other for other in shared if other != space.id)
        # With no room behind it, a cell without a wall leads nowhere.
        if op.kind == OPEN_WALL and (len(rooms) < 2 or to(rooms) != "room"):
            continue
        found.append(Connection(x, y, axis, rooms, op.kind, to(rooms)))
    if room_id is None:
        return found
    return [link for link in found if room_id in link.rooms]
