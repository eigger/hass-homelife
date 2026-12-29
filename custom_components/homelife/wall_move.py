"""Plan pushing a wall, without changing the home.

The preview and the command read the same plan, so what is shown before the
wall moves is what moving it does.
"""

from __future__ import annotations

from dataclasses import replace
from typing import TYPE_CHECKING

from homeassistant.exceptions import HomeAssistantError

from .connections import OPEN_WALL
from .keep_place import rect_of, shift_offset

if TYPE_CHECKING:
    from .apartment import Apartment, Door, Furniture, Opening, ResizePlan, Space

# The wall of a room that lies on the same line, seen from the other side.
_FACING = {"north": "south", "south": "north", "east": "west", "west": "east"}


def _edge(space: Space, side: str) -> tuple[int, int, int]:
    """Where one wall of a room lies, and from where to where it runs."""
    if side in ("east", "west"):
        line = space.x + (space.width if side == "east" else 0)
        return line, space.y, space.y + space.height
    line = space.y + (space.height if side == "south" else 0)
    return line, space.x, space.x + space.width


def wall_segment(spaces: dict[str, Space], room_id: str, side: str) -> dict[str, str]:
    """The rooms whose walls move with this one, each with the wall that moves.

    It is the shortest stretch of the wall line where the rooms on both sides end
    together, so that pushing it leaves no gap. Twin of wallSegment() in
    frontend/scene/shared.js.
    """
    line, start, end = _edge(spaces[room_id], side)
    moving = {room_id: side}
    grown = True
    while grown:
        grown = False
        for key, space in spaces.items():
            if key in moving:
                continue
            for wall in (side, _FACING[side]):
                at, low, high = _edge(space, wall)
                if at == line and low < end and start < high:
                    moving[key] = wall
                    start, end = min(start, low), max(end, high)
                    grown = True
                    break
    return moving


def moved_rooms(
    spaces: dict[str, Space], room_id: str, side: str, delta: int
) -> tuple[dict[str, Space], str | None]:
    """The rooms as they would be, and why they may not be so, if they may not.

    delta counts cells to the east or south. Twin of movedRooms() in
    frontend/scene/shared.js.
    """
    from .apartment import MAX_ROOM_SIZE, MIN_ROOM_SIZE

    moved: dict[str, Space] = {}
    for key, wall in wall_segment(spaces, room_id, side).items():
        space = spaces[key]
        start, size = ("x", "width") if wall in ("east", "west") else ("y", "height")
        if wall in ("east", "south"):
            moved[key] = replace(space, **{size: getattr(space, size) + delta})
        else:
            moved[key] = replace(
                space,
                **{
                    start: getattr(space, start) + delta,
                    size: getattr(space, size) - delta,
                },
            )
    if any(
        not MIN_ROOM_SIZE <= length <= MAX_ROOM_SIZE
        for room in moved.values()
        for length in (room.width, room.height)
    ):
        return moved, "invalid_room_size"
    after = {**spaces, **moved}
    if any(
        room.overlaps(other)
        for key, room in moved.items()
        for other_id, other in after.items()
        if other_id != key
    ):
        return moved, "room_overlap"
    return moved, None


def plan_wall_move(
    home: Apartment,
    room_id: str,
    side: str,
    delta: int,
    expected: dict[str, tuple[int, int, int, int]],
    *,
    placed_lamp: Furniture | None = None,
) -> ResizePlan | None:
    """Work a pushed wall out on a copy; None when it does not move at all."""
    if room_id not in home.spaces or side not in _FACING:
        raise HomeAssistantError("invalid_space")
    now = {
        key: (room.x, room.y, room.width, room.height)
        for key in wall_segment(home.spaces, room_id, side)
        for room in (home.spaces[key],)
    }
    if {key: tuple(value) for key, value in expected.items()} != now:
        raise HomeAssistantError("wall_moved")
    if not delta:
        return None
    moved, error = moved_rooms(home.spaces, room_id, side, delta)
    if error:
        raise HomeAssistantError(error)
    spaces = {**home.spaces, **moved}
    openings = _openings_that_stay(home, spaces, moved)
    doors = _doors_after_move(home, spaces, moved, openings)
    return home._reshaped(moved, doors, placed_lamp, openings)


def _openings_that_stay(
    home: Apartment, spaces: dict[str, Space], moved: dict[str, Space]
) -> dict[str, Opening]:
    """The home's openings, without the open cells that would join other rooms."""
    shifted = shifted_openings(home, moved, home.openings)
    after = replace(home, spaces=spaces, openings=shifted)
    return {
        key: op
        for key, op in home.openings.items()
        if op.kind != OPEN_WALL or after._open_pair(shifted[key]) == home._open_pair(op)
    }


def shifted_openings(
    home: Apartment, moved: dict[str, Space], openings: dict[str, Opening]
) -> dict[str, Opening]:
    """The openings of the moved rooms, on the same spot of the plan."""
    return {
        key: replace(
            op,
            offset=shift_offset(
                rect_of(home.spaces[op.room_id]),
                rect_of(moved[op.room_id]),
                op.side,
                op.offset,
            ),
        )
        if op.room_id in moved
        else op
        for key, op in openings.items()
    }


def _doors_after_move(
    home: Apartment,
    spaces: dict[str, Space],
    moved: dict[str, Space],
    openings: dict[str, Opening],
) -> list[Door]:
    """Every door on the wall its two rooms share now."""
    yard = home.yard
    # Without the openings that fell off their wall, which have no cell.
    after = replace(
        home,
        spaces=spaces,
        openings={
            key: op
            for key, op in shifted_openings(home, moved, openings).items()
            if 0
            <= op.offset
            < (
                spaces[op.room_id].height
                if op.side in ("east", "west")
                else spaces[op.room_id].width
            )
        },
    )
    doors = list(home.doors)
    for index, door in enumerate(home.doors):
        first, second = door.rooms
        if first not in moved and second not in moved:
            continue
        stays = home._door_between(door, spaces[first], spaces[second])
        if stays is None:
            raise HomeAssistantError("door_disconnects")
        # A yard door also has windows and the patio door to keep clear of.
        if yard is not None and yard.id in door.rooms and _on_glass(after, stays):
            stays = after._yard_door(
                spaces[yard.id],
                spaces[second if first == yard.id else first],
                stays,
            ).moved_from(door)
            stays.color = door.color
        doors[index] = stays
    return doors


def _on_glass(home: Apartment, door: Door) -> bool:
    """Whether this doorway takes the cell of a window or a patio door."""
    return any(
        home._door_covers(
            door, home._wall_cell(home.spaces[op.room_id], op.side, op.offset)
        )
        for op in home.openings.values()
        if op.kind in ("window", "patio_door")
    )
