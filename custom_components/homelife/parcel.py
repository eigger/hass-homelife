"""Room-local parcel sites and idle actors. Coordinates are in plan units."""

from math import dist

from .const import PET_KINDS


def _edges(home, space):
    doors = [(d.x - space.x, d.y - space.y) for d in home.doors if space.id in d.rooms]
    entrance = False
    w, h = space.width, space.height
    for op in home.openings.values():
        if op.room_id != space.id or op.kind == "window":
            continue
        entrance |= op.kind == "entry_door"
        along = op.offset + 0.5
        doors.append(
            {
                "north": (along, 0),
                "south": (along, h),
                "east": (w, along),
                "west": (0, along),
            }[op.side]
        )
    if not entrance and space.kind != "living":
        return
    # Leave a full half-cell passage beyond the box and its approach.
    if min(w, h) < 2:
        return
    for width, depth, swap in ((w, h, False), (h, w, True)):
        for i in range(width):
            for edge, direction in ((0.4, 1), (depth - 0.4, -1)):
                box = (i + 0.5, edge)
                stand = (i + 0.5, edge + direction * 0.52)
                if swap:
                    box, stand = box[::-1], stand[::-1]
                if all(
                    dist(point, door) >= 0.95
                    for point in (box, stand)
                    for door in doors
                ):
                    yield box, stand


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


def parcel_sites(home, space, lamp, origin=None):
    blockers = []
    for item in (*home.furniture.values(), lamp):
        if (
            not item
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
    for box, stand in _edges(home, space):
        if not any(
            _crosses(box, stand, blocker)
            or (origin and _crosses(origin, stand, blocker))
            for blocker in blockers
        ):
            yield box, stand


def plan_parcel(home, lamp, awake, urgent, plans, now, *, scene=None, commit=False):
    """Return one ticket per home, or assign one actor on a confirmed scene."""
    play = scene and scene.opened is not None and now >= scene.transition
    for member, plan in sorted(
        awake,
        key=lambda pair: (
            bool(play and pair[0].kind not in PET_KINDS),
            bool(scene and pair[0].id not in scene.roles.values()),
            pair[0].kind != "cat",
            pair[0].id,
        ),
    ):
        room = plan["current_room_id"]
        pet = member.kind in PET_KINDS
        role = "companion" if pet else "lead"
        if (
            member.id in urgent
            or plan["player"]["reaction"]
            or plan["social_peer_id"]
            or plan["furniture_id"]
            or plan["activity"] not in ("rest", "window", "play", "groom")
            or (scene and scene.room != room)
            or (scene and not commit and scene.roles.get(role) != member.id)
        ):
            continue
        if pet:
            if not play or scene.phase == "folding" or member.kind == "fox":
                continue
        elif scene and (
            scene.phase == "playing"
            or (scene.opened is not None and member.id not in scene.witnesses)
        ):
            continue
        space = home.spaces[room]
        origin = (plan["x"] * space.width / 100, plan["y"] * space.height / 100)
        for box, stand in parcel_sites(home, space, lamp, origin):
            if scene and tuple(scene.offset) != box:
                continue
            if any(
                other is not plan
                and other["current_room_id"] == room
                and dist(
                    point,
                    (other["x"] * space.width / 100, other["y"] * space.height / 100),
                )
                < 0.51
                for other in plans
                for point in (box, stand)
            ):
                continue
            if not scene:
                return room, box
            x, y = box if member.kind == "cat" else stand
            plan.update(
                activity="rest",
                opening_id=None,
                event_id=scene.id,
                event_role=role,
                x=x * 100 / space.width,
                y=y * 100 / space.height,
            )
            return None
    return None
