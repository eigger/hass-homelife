"""Cut one room into two along a cell border, leaving what is in it where it stands.

Everything is worked out on a copy (see Apartment.plan_split). Each thing goes to the
half that holds its center; nothing is removed and made again, so IDs, bindings and
works stay as they are.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from math import hypot
from uuid import uuid4

from homeassistant.exceptions import HomeAssistantError

from .connections import OPEN_WALL
from .keep_place import Piece, Rect, keep_place, rect_of
from .yard import YARD

# A piece the new wall runs through is pushed to one side, but no farther than this.
MAX_PUSH = 0.5
_EPSILON = 1e-6
# The half that may become the new room, per direction of the cut.
NEW_SIDES = {"vertical": ("west", "east"), "horizontal": ("north", "south")}


@dataclass
class SplitPlan:
    """What a split would leave, what it pushes, what is in the way and what is lost."""

    home: object
    room_id: str
    pushed: tuple[str, ...]
    blocked: tuple[str, ...]
    lost_openings: tuple[str, ...]
    lamp: object


def _halves(space, axis: str, at: int, new_side: str):
    """The rectangle the room keeps and the one that becomes the new room."""
    if axis not in NEW_SIDES or new_side not in NEW_SIDES[axis]:
        raise HomeAssistantError("invalid_split")
    length = space.width if axis == "vertical" else space.height
    if not 0 < at < length:
        raise HomeAssistantError("invalid_split")
    if axis == "vertical":
        low = Rect(space.x, space.y, at, space.height)
        high = Rect(space.x + at, space.y, space.width - at, space.height)
    else:
        low = Rect(space.x, space.y, space.width, at)
        high = Rect(space.x, space.y + at, space.width, space.height - at)
    return (high, low) if new_side in ("west", "north") else (low, high)


def _center(room, item) -> tuple[float, float]:
    return (
        room.x + item.x * room.width / 100,
        room.y + item.y * room.height / 100,
    )


def _move_doors(home, space, rects: dict, axis: str, cut: int) -> list:
    """Each door of the room goes to the half whose wall it stands on."""
    result = []
    for door in home.doors:
        if space.id not in door.rooms:
            result.append(door)
            continue
        other = home.spaces[door.rooms[door.rooms[0] == space.id]]
        upright = door.axis == "vertical"
        fixed, along = (door.x, door.y) if upright else (door.y, door.x)
        choices = []
        for order, (key, rect) in enumerate(rects.items()):
            edges = (
                (rect.x, rect.x + rect.width)
                if upright
                else (rect.y, rect.y + rect.height)
            )
            if not any(abs(fixed - edge) < 0.05 for edge in edges):
                continue
            start = max(rect.y if upright else rect.x, other.y if upright else other.x)
            end = min(
                rect.y + rect.height if upright else rect.x + rect.width,
                other.y + other.height if upright else other.x + other.width,
            )
            if end - start < 1:
                continue
            # The half that holds its middle; the old room when it is on the cut.
            distance = max(start - along, along - end, 0)
            choices.append((distance, order, key, start, end))
        if not choices:
            raise HomeAssistantError("door_disconnects")
        _, _, key, start, end = min(choices)
        # Only a wall the new one runs into is shared out between the halves.
        near = upright == (axis == "horizontal") and abs(along - cut) < 0.5 - _EPSILON
        if near or not start < along < end:
            along = min(max(along, start + 0.5), end - 0.5)
        rooms = tuple(key if room == space.id else room for room in door.rooms)
        result.append(
            replace(
                door,
                rooms=rooms,
                x=fixed if upright else along,
                y=along if upright else fixed,
            ).moved_from(door)
        )
    return result


def _move_openings(space, axis: str, at: int, keep, new_id: str, openings: dict):
    """Windows, doorways and open cells stay on their cell of the plan."""
    keep_low = (keep.x, keep.y) == (space.x, space.y)
    result = {}
    for key, op in openings.items():
        if op.room_id != space.id:
            result[key] = op
            continue
        # A wall that the cut runs across is shared out; the others go whole.
        across = op.side in (
            ("north", "south") if axis == "vertical" else ("east", "west")
        )
        if across:
            low = op.offset < at
            offset = op.offset if low else op.offset - at
        else:
            low = op.side == ("west" if axis == "vertical" else "north")
            offset = op.offset
        result[key] = replace(
            op, room_id=space.id if low == keep_low else new_id, offset=offset
        )
    return result


def plan_split(
    home,
    room_id: str,
    axis: str,
    at: int,
    new_side: str,
    kind: str,
    opened: bool,
    *,
    placed_lamp=None,
) -> SplitPlan:
    """Work a split out on a copy, changing nothing in the home passed in."""
    from .apartment import (
        FURNITURE_WALL_CLEARANCE,
        ROOM_SIZES,
        Door,
        Opening,
        Space,
    )
    from .wall_mount import WALL_FIXTURES, remount_fixtures

    space = home.spaces.get(room_id)
    if space is None or space.kind == YARD or kind == YARD or kind not in ROOM_SIZES:
        raise HomeAssistantError("invalid_space")
    keep, fresh = _halves(space, axis, at, new_side)
    cut = (space.x if axis == "vertical" else space.y) + at
    new_id = uuid4().hex
    rects = {room_id: keep, new_id: fresh}
    kept = replace(space, x=keep.x, y=keep.y, width=keep.width, height=keep.height)
    added = Space(
        new_id,
        kind,
        fresh.x,
        fresh.y,
        fresh.width,
        fresh.height,
        wallpaper=space.wallpaper,
        floor=space.floor,
    )
    preview = replace(
        home,
        spaces={**home.spaces, room_id: kept, new_id: added},
        doors=_move_doors(home, space, rects, axis, cut),
        openings=_move_openings(space, axis, at, keep, new_id, home.openings),
        furniture={key: replace(value) for key, value in home.furniture.items()},
        lights={key: replace(value) for key, value in home.lights.items()},
        props={key: replace(value) for key, value in home.props.items()},
        rotations=dict(home.rotations),
    )

    # The two halves are joined along the new wall.
    keep_low = (keep.x, keep.y) == (space.x, space.y)
    low_side = "east" if axis == "vertical" else "south"
    high_side = "west" if axis == "vertical" else "north"
    cells = space.height if axis == "vertical" else space.width
    if opened:
        side = low_side if keep_low else high_side
        for offset in range(cells):
            opening = Opening(uuid4().hex, room_id, side, offset, OPEN_WALL)
            preview.openings[opening.id] = opening
    else:
        middle = (cells - 1) // 2 + 0.5
        x, y = (
            (float(cut), space.y + middle)
            if axis == "vertical"
            else (space.x + middle, float(cut))
        )
        preview.doors.append(Door((room_id, new_id), x, y, axis))
    preview._prune_invalid_openings()

    lamp = None
    if placed_lamp and placed_lamp.room_id == room_id:
        lamp = replace(placed_lamp)

    def footprint(room, piece):
        if not piece.kind:
            return (0.0, 0.0)
        return home._furniture_footprint(room, piece.kind, piece.rotation)

    def half_of(item) -> str:
        along = _center(space, item)[0 if axis == "vertical" else 1]
        if abs(along - cut) < _EPSILON:
            return room_id
        return room_id if (along < cut) == keep_low else new_id

    def crosses(item, rect, rotation: int) -> bool:
        index = 0 if axis == "vertical" else 1
        extent = home._furniture_footprint(rect, item.kind, rotation)[index]
        return (
            abs(_center(space, item)[index] - cut)
            < extent / 2 + FURNITURE_WALL_CLEARANCE - _EPSILON
        )

    pieces: dict[str, list[Piece]] = {room_id: [], new_id: []}
    pushed: list[str] = []
    for item in home.furniture.values():
        if item.room_id != room_id:
            continue
        key = half_of(item)
        rotation = home.rotations.get(item.id, 0)
        over = crosses(item, rects[key], rotation)
        fixture = item.kind in WALL_FIXTURES
        if over and not fixture:
            pushed.append(item.id)
        pieces[key].append(
            Piece(
                item.id,
                item.x,
                item.y,
                item.kind,
                rotation,
                None if fixture else home._placement_layer(item.kind),
                pull=fixture or over,
            )
        )
    if lamp:
        key = half_of(lamp)
        if crosses(lamp, rects[key], 0):
            pushed.append(lamp.id)
        pieces[key].append(
            Piece(lamp.id, lamp.x, lamp.y, lamp.kind, 0, "floor", 10, 90, pull=True)
        )
        lamp.room_id = key
    for light in home.lights.values():
        if light.room_id == room_id:
            pieces[half_of(light)].append(
                Piece(f"light:{light.id}", light.x, light.y, low=10, high=90, pull=True)
            )
    for prop_key, prop in home.props.items():
        if prop.room_id == room_id:
            # A prop is put away by its own rules if it no longer fits.
            pieces[half_of(prop)].append(
                Piece(
                    f"prop:{prop_key}", prop.x, prop.y, prop.kind, 0, "prop", pull=True
                )
            )

    blocked: list[str] = []
    for key, rect in rects.items():
        placement = keep_place(
            rect_of(space),
            rect,
            pieces[key],
            footprint,
            moved=frozenset(),
            clearance=FURNITURE_WALL_CLEARANCE,
        )
        blocked.extend(k for k in placement.blocked if not k.startswith("prop:"))
        for piece_id, (x, y) in placement.positions.items():
            prefix, _, target = piece_id.partition(":")
            if prefix == "light":
                moved = preview.lights[target]
            elif prefix == "prop":
                moved = preview.props[target]
            elif lamp and piece_id == lamp.id:
                moved = lamp
            else:
                moved = preview.furniture[piece_id]
            moved.room_id, moved.x, moved.y = key, x, y

    # Compare wall fixtures with where they would hang without the split.
    untouched = replace(
        home,
        furniture={key: replace(value) for key, value in home.furniture.items()},
        rotations=dict(home.rotations),
    )
    before = set(remount_fixtures(untouched, placed_lamp))
    failed = remount_fixtures(preview, lamp or placed_lamp)
    blocked.extend(key for key in failed if key not in before)

    moved_things = [
        (untouched.furniture[k], preview.furniture[k]) for k in preview.furniture
    ]
    if lamp:
        moved_things.append((placed_lamp, lamp))
    for old, new in moved_things:
        if old.room_id != room_id:
            continue
        first = _center(space, old)
        second = _center(rects[new.room_id], new)
        if (
            hypot(first[0] - second[0], first[1] - second[1]) > MAX_PUSH + _EPSILON
            and new.id not in blocked
        ):
            blocked.append(new.id)

    home._validate_space_change(preview.spaces, preview.doors, preview.openings)
    return SplitPlan(
        preview,
        new_id,
        tuple(pushed),
        tuple(dict.fromkeys(blocked)),
        tuple(key for key in home.openings if key not in preview.openings),
        lamp,
    )
