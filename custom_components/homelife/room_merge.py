"""Join adjacent indoor rooms without deleting their contents (SPACE-10)."""

from dataclasses import replace

from homeassistant.exceptions import HomeAssistantError

from .apartment import FURNITURE_WALL_CLEARANCE, MAX_ROOM_SIZE
from .const import ROOM_ID
from .keep_place import Piece, keep_place, rect_of, shift_offset
from .wall_mount import WALL_FIXTURES, remount_fixtures
from .yard import YARD


def _joined(first, second):
    """Return the rectangular union and the two sides that disappear."""
    if (
        not first
        or not second
        or YARD in (first.kind, second.kind)
        or second.id == ROOM_ID
    ):
        raise HomeAssistantError("invalid_merge")
    if first.y == second.y and first.height == second.height:
        left, right = sorted((first, second), key=lambda s: s.x)
        width = left.width + right.width
        if left.x + left.width == right.x and width <= MAX_ROOM_SIZE:
            return replace(first, x=left.x, width=width), {
                left.id: "east",
                right.id: "west",
            }
    if first.x == second.x and first.width == second.width:
        top, bottom = sorted((first, second), key=lambda s: s.y)
        height = top.height + bottom.height
        if top.y + top.height == bottom.y and height <= MAX_ROOM_SIZE:
            return replace(first, y=top.y, height=height), {
                top.id: "south",
                bottom.id: "north",
            }
    raise HomeAssistantError("invalid_merge")


def merge_spaces(home, room_id: str, other_id: str, lamp=None) -> None:
    """Validate the entire plan on copies before committing any part."""
    joined, seam = _joined(home.spaces.get(room_id), home.spaces.get(other_id))
    lights = [
        light.entity_id
        for light in home.lights.values()
        if light.room_id in seam and light.entity_id
    ]
    if len(lights) != len(set(lights)):
        raise HomeAssistantError("duplicate_room_light")
    spaces = {**home.spaces, room_id: joined}
    del spaces[other_id]
    doors = []
    for door in home.doors:
        if other_id not in door.rooms:
            doors.append(door)
        elif room_id not in door.rooms:
            rooms = tuple(room_id if key == other_id else key for key in door.rooms)
            doors.append(replace(door, rooms=rooms).moved_from(door))
    openings = {}
    for key, op in home.openings.items():
        if op.room_id not in seam:
            openings[key] = op
        elif op.side != seam[op.room_id]:
            offset = shift_offset(home.spaces[op.room_id], joined, op.side, op.offset)
            openings[key] = replace(op, room_id=room_id, offset=offset)
        elif f"opening:{key}" in home.bindings:
            raise HomeAssistantError("merge_bound_door")
        elif op.kind == "window":
            raise HomeAssistantError("invalid_merge")
    preview = replace(
        home,
        spaces=spaces,
        doors=doors,
        openings=openings,
        furniture={k: replace(v) for k, v in home.furniture.items()},
        lights={k: replace(v) for k, v in home.lights.items()},
        props={k: replace(v) for k, v in home.props.items()},
        rotations=dict(home.rotations),
    )
    preview._prune_invalid_openings()
    if preview.openings.keys() != openings.keys():
        raise HomeAssistantError("invalid_merge")
    home._validate_space_change(spaces, doors, openings)
    moved_lamp = replace(lamp) if lamp else None
    _place(preview, home, joined, seam, moved_lamp)
    home.apply_partition(preview, lamp, moved_lamp)


def _place(preview, home, joined, seam, lamp):
    pieces = []
    targets = {}
    for key, item in preview.furniture.items():
        if item.room_id in seam:
            fixture = item.kind in WALL_FIXTURES
            pieces.append(
                Piece(
                    key,
                    item.x,
                    item.y,
                    item.kind,
                    home.rotations.get(key, 0),
                    None if fixture else home._placement_layer(item.kind),
                    pull=fixture,
                )
            )
            targets[key] = item
    for key, item in preview.lights.items():
        if item.room_id in seam:
            pieces.append(
                Piece(f"light:{key}", item.x, item.y, low=10, high=90, pull=True)
            )
            targets[f"light:{key}"] = item
    for key, item in preview.props.items():
        if item.room_id in seam:
            pieces.append(
                Piece(f"prop:{key}", item.x, item.y, item.kind, 0, "prop", pull=True)
            )
            targets[f"prop:{key}"] = item
    if lamp:
        pieces.append(
            Piece("lamp", lamp.x, lamp.y, lamp.kind, 0, "floor", 10, 90, pull=True)
        )
        targets["lamp"] = lamp

    def footprint(room, piece):
        return (
            home._furniture_footprint(room, piece.kind, piece.rotation)
            if piece.kind
            else (0, 0)
        )

    rect = rect_of(joined)
    placement = keep_place(
        rect,
        rect,
        pieces,
        footprint,
        moved=frozenset(),
        clearance=FURNITURE_WALL_CLEARANCE,
        origins={k: rect_of(home.spaces[v.room_id]) for k, v in targets.items()},
    )
    if placement.blocked:
        raise HomeAssistantError("furniture_blocks_merge")
    for key, (x, y) in placement.positions.items():
        item = targets[key]
        item.room_id, item.x, item.y = joined.id, x, y
    # Never remount fixtures in rooms outside the edit.
    local = replace(
        preview,
        furniture={
            k: v for k, v in preview.furniture.items() if v.room_id == joined.id
        },
    )
    if remount_fixtures(local, lamp):
        raise HomeAssistantError("furniture_blocks_merge")
