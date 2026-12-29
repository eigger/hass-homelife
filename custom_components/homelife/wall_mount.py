"""Keep existing wall fixtures on usable walls after loading or changing rooms."""

from math import ceil, floor

from .apartment import FURNITURE_WALL_CLEARANCE, Apartment, Furniture, Space

WALL_FIXTURES = frozenset(
    {
        "doorbell",
        "energy_meter",
        "memo_board",
        "wall_calendar",
        "smart_panel",
        "thermometer",
        "thermostat",
        "wall_air_conditioner",
    }
)


def _full_wall(home: Apartment, axis: str, fixed: int, along: int, side: str) -> bool:
    """Match the full-height edges drawn by edgesFor, including shared partitions."""
    rooms = home.indoor_spaces().values()
    if home._is_shared_cell(axis, fixed, along, indoor=True):
        return True
    if side == "south":
        return False
    if axis == "horizontal":
        return not any(
            room.y < fixed
            and room.x + room.width > along - 0.5
            and room.x < along + 1.5
            for room in rooms
        )
    return not any(
        (room.x < fixed if side == "west" else room.x >= fixed)
        and room.y + room.height > along - 0.5
        and room.y < along + 1.5
        for room in rooms
    )


def _runs(home: Apartment, room: Space, openings: set):
    """Yield continuous usable runs in clockwise order from north."""
    for index, side in enumerate(("north", "east", "south", "west")):
        length = room.height if index % 2 else room.width
        start = 0
        for offset in range(length):
            cell = home._wall_cell(room, side, offset)
            axis, fixed, along = cell
            horizontal = axis == "horizontal"
            if (
                cell not in openings
                and _full_wall(home, *cell, side)
                and not any(
                    door.axis == axis
                    and abs((door.y if horizontal else door.x) - fixed) < 0.05
                    and abs((door.x if horizontal else door.y) - along - 0.5) < 0.84
                    for door in home.doors
                )
            ):
                continue
            if start < offset:
                yield index * 90, start, offset
            start = offset + 1
        if start < length:
            yield index * 90, start, length


def remount_fixtures(home: Apartment, lamp: Furniture | None) -> list[str]:
    """Use the editor's integer positions. Never discard an item if all walls are full.

    Returns the items no wall of their room has a place for; those stay as they are.
    """
    unplaced: list[str] = []
    fixtures = [item for item in home.furniture.values() if item.kind in WALL_FIXTURES]
    if not fixtures:
        return unplaced
    openings = {
        home._wall_cell(home.spaces[op.room_id], op.side, op.offset)
        for op in home.openings.values()
        if op.room_id in home.spaces
    }
    for item in fixtures:
        room = home.spaces.get(item.room_id)
        if not room:
            continue
        width, depth = home._furniture_footprint(room, item.kind, 0)
        margin = width / 2 + 0.01  # The separate room bounds check handles corners.
        candidates = []
        for rotation, start, end in _runs(home, room, openings):
            vertical = rotation % 180 == 90
            length, cross = (
                (room.height, room.width) if vertical else (room.width, room.height)
            )
            inset = ceil((depth / 2 + FURNITURE_WALL_CLEARANCE) * 100 / cross - 1e-9)
            fixed = inset if rotation in (0, 270) else 100 - inset
            low = ceil((start + margin) * 100 / length - 1e-9)
            high = floor((end - margin) * 100 / length + 1e-9)
            for along in range(low, high + 1):
                x, y = (fixed, along) if vertical else (along, fixed)
                distance = ((x - item.x) * room.width) ** 2 + (
                    (y - item.y) * room.height
                ) ** 2
                if distance == 0 and rotation == home.rotations.get(item.id, 0):
                    distance = -1  # Preserve the chosen wall at an exact corner.
                candidates.append((distance, rotation, x, y))
        for _, rotation, x, y in sorted(candidates):
            if home._furniture_position_error(
                room, item.kind, x, y, rotation, item.id, lamp
            ):
                continue
            item.x, item.y = x, y
            if rotation:
                home.rotations[item.id] = rotation
            else:
                home.rotations.pop(item.id, None)
            break
        else:
            unplaced.append(item.id)
    return unplaced
