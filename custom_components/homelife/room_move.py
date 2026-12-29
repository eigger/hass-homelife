"""Plan moving a room to another wall, without changing the home.

The preview and the command read the same plan, so what is shown before the
move is what the move does.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import TYPE_CHECKING

from homeassistant.exceptions import HomeAssistantError

from .connections import OPEN_WALL
from .yard import YARD

if TYPE_CHECKING:
    from .apartment import Apartment, Door, Opening, Space


@dataclass(frozen=True)
class MovePlan:
    """What a move would leave; with ``cut_off`` it is refused."""

    spaces: dict[str, Space]
    doors: list[Door]
    openings: dict[str, Opening]
    # The rooms that would have no way to the others any more.
    cut_off: tuple[str, ...] = ()
    # What the move takes away, to be told before it is done.
    lost_doors: tuple[Door, ...] = ()
    lost_openings: tuple[str, ...] = ()


def cut_off_by_taking_out(
    home: Apartment, room_id: str, anchor_id: str
) -> tuple[str, ...]:
    """The indoor rooms that reach the anchor only through this room.

    Twin of moveCutOff() in frontend/scene/shared.js; the yard is no way to
    anywhere, so it is judged on the finished plan instead.
    """
    joined = home._reached(anchor_id)
    rest = home._reached(anchor_id, without=room_id)
    return tuple(
        key
        for key, space in home.spaces.items()
        if key != room_id and space.kind != YARD and key in joined and key not in rest
    )


def plan_move(
    home: Apartment,
    room_id: str,
    anchor_id: str,
    side: str,
    offset: int,
    expected: tuple[int, int],
    destination: tuple[int, int],
) -> MovePlan:
    """Take a room out and attach it to the anchor by a centered doorway."""
    space = home.spaces.get(room_id)
    anchor = home.spaces.get(anchor_id)
    if space is None or anchor is None or room_id == anchor_id:
        raise HomeAssistantError("invalid_space")
    if (space.x, space.y) != expected:
        raise HomeAssistantError("room_moved")
    if anchor.kind == YARD:
        raise HomeAssistantError("invalid_space")
    if cut := cut_off_by_taking_out(home, room_id, anchor_id):
        return MovePlan(home.spaces, home.doors, home.openings, cut)
    placed, door = home._placement(space, anchor, side, offset)
    if (placed.x, placed.y) != destination:
        raise HomeAssistantError("room_moved")
    if space.kind == YARD:
        door = home._yard_door(placed, anchor, door)
    spaces = {**home.spaces, room_id: placed}
    candidate = replace(home, spaces=spaces)
    doors = _doors_after_move(home, candidate, door, room_id, anchor_id)
    openings = _openings_after_move(home, candidate, room_id, anchor_id)

    moved = replace(candidate, doors=doors, openings=openings)
    moved._prune_invalid_openings()
    yard = home.yard
    if (
        yard is not None
        and yard.id != room_id
        and yard.id in home._reached(anchor_id)
        and yard.id not in moved._reached(anchor_id)
    ):
        return MovePlan(home.spaces, home.doors, home.openings, (yard.id,))
    home._validate_space_change(spaces, doors, openings)
    return MovePlan(
        spaces,
        doors,
        moved.openings,
        lost_doors=_doors_taken_away(home, doors, room_id),
        lost_openings=tuple(key for key in home.openings if key not in moved.openings),
    )


def _doors_taken_away(
    home: Apartment, doors: list[Door], room_id: str
) -> tuple[Door, ...]:
    """The doors whose two rooms are no longer joined by them.

    A room's only door indoors travels with it, so that one is not told of.
    """
    yard = home.yard
    attached = [door for door in home.doors if room_id in door.rooms]
    own = [
        door
        for door in attached
        if yard is None or yard.id == room_id or yard.id not in door.rooms
    ]
    now = {door.uid: set(door.rooms) for door in doors}
    return tuple(
        door
        for door in attached
        if now.get(door.uid) != set(door.rooms) and own != [door]
    )


def _doors_after_move(
    home: Apartment,
    candidate: Apartment,
    door: Door,
    room_id: str,
    anchor_id: str,
) -> list[Door]:
    """The new doorway to the anchor, and the old ones whose rooms still touch.

    The new one takes over the color and identity of the door to the anchor, or
    else of one that would go, so that a door is moved rather than replaced.
    """
    placed = candidate.spaces[room_id]
    yard = home.yard
    kept: dict[int, Door | None] = {}
    carried: int | None = None
    for index, old in enumerate(home.doors):
        if room_id not in old.rooms:
            continue
        other = old.rooms[1] if old.rooms[0] == room_id else old.rooms[0]
        if other == anchor_id:
            kept[index] = None
            if carried is None:
                carried = index
            continue
        stays = home._door_between(old, placed, home.spaces[other])
        # A yard door also has windows and the patio door to keep clear of.
        if (
            stays is not None
            and yard is not None
            and yard.id in old.rooms
            and (stays.x, stays.y, stays.axis) != (old.x, old.y, old.axis)
        ):
            try:
                stays = candidate._yard_door(
                    candidate.spaces[yard.id],
                    candidate.spaces[other if yard.id == room_id else room_id],
                    stays,
                ).moved_from(old)
            except HomeAssistantError:
                stays = None
            else:
                stays.color = old.color
        kept[index] = stays
    if carried is None:
        # A yard door holds nothing up, so it is the last one to give its color.
        gone = [index for index, stays in kept.items() if stays is None]
        gone.sort(key=lambda i: yard is not None and yard.id in home.doors[i].rooms)
        carried = gone[0] if gone else None
    if carried is not None:
        door.color = home.doors[carried].color
        door.moved_from(home.doors[carried])
    doors = [
        door if index == carried else kept.get(index, old)
        for index, old in enumerate(home.doors)
    ]
    if carried is None:
        doors.append(door)
    return [item for item in doors if item is not None]


def _openings_after_move(
    home: Apartment, candidate: Apartment, room_id: str, anchor_id: str
) -> dict[str, Opening]:
    """The home's openings, without the open cells that no longer join the pair.

    Windows and doors belong to their wall and stay with it. An open cell stays
    where it is in the plan while the same two rooms meet there; toward the
    anchor the new doorway takes its place.
    """
    placed = candidate.spaces[room_id]
    sides = {
        candidate._wall_cell(placed, side, offset): (side, offset)
        for side in ("north", "east", "south", "west")
        for offset in range(placed.height if side in ("east", "west") else placed.width)
    }
    openings: dict[str, Opening] = {}
    for key, op in home.openings.items():
        pair = home._open_pair(op) if op.kind == OPEN_WALL else frozenset()
        if room_id not in pair:
            openings[key] = op
            continue
        if anchor_id in pair:
            continue
        cell = home._wall_cell(home.spaces[op.room_id], op.side, op.offset)
        if op.room_id == room_id:
            if cell not in sides:
                continue
            side, offset = sides[cell]
            op = replace(op, side=side, offset=offset)
        if candidate._open_pair(op) == pair:
            openings[key] = op
    return openings
