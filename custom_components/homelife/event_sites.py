"""Collision checks for temporary objects in room-local plan units."""

from math import dist

from .connections import connections


def door_points(home, space):
    """What in a room is kept clear for passing: its doorways and patio doors."""
    doors = [
        (link.x - space.x, link.y - space.y) for link in connections(home, space.id)
    ]
    w, h = space.width, space.height
    for op in home.openings.values():
        # A patio door is no connection, but nothing is put in front of it.
        if op.room_id != space.id or op.kind != "patio_door":
            continue
        along = op.offset + 0.5
        doors.append(
            {
                "north": (along, 0),
                "south": (along, h),
                "east": (w, along),
                "west": (0, along),
            }[op.side]
        )
    return doors


def _crosses(start, end, blocker):
    """Clip the straight approach against an expanded furniture rectangle."""
    x, y, dx, dy = blocker
    lo, hi = 0, 1
    for a, b, center, radius in zip(start, end, (x, y), (dx, dy), strict=True):
        if a == b:
            if abs(a - center) >= radius:
                return False
            continue
        first, last = sorted(
            ((center - radius - a) / (b - a), (center + radius - a) / (b - a))
        )
        lo, hi = max(lo, first), min(hi, last)
        if hi <= lo:
            return False
    return True


def clear_sites(home, space, lamp, sites, origin=None, *, desk=None, ignore=None):
    blockers = []
    for item in (*home.floor_items(), lamp):
        if (
            not item
            or item is ignore
            or item.room_id != space.id
            or home._placement_layer(item.kind) != "floor"
        ):
            continue
        w, h = home._furniture_footprint(
            space, item.kind, home.rotations.get(item.id, 0)
        )
        blockers.append(
            (
                item.x * space.width / 100,
                item.y * space.height / 100,
                w / 2 + 0.27,
                h / 2 + 0.27,
            )
        )
    if desk:
        center = (desk.x * space.width / 100, desk.y * space.height / 100)
        doors = door_points(home, space)
    for box, stand in sites:
        if desk and (
            any(dist(point, door) < 0.7 for point in (box, stand) for door in doors)
            or any(
                blocker[:2] != center and _crosses(center, box, blocker)
                for blocker in blockers
            )
        ):
            continue
        if not any(
            _crosses(box, stand, blocker)
            or (origin and _crosses(origin, stand, blocker))
            for blocker in blockers
        ):
            yield box, stand


def occupied_site(space, plans, plan, *points):
    return any(
        other is not plan
        and other["current_room_id"] == space.id
        and dist(
            point, (other["x"] * space.width / 100, other["y"] * space.height / 100)
        )
        < 0.51
        for other in plans
        for point in points
    )
