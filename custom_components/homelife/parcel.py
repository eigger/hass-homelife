"""Room-local parcel sites and idle actors. Coordinates are in plan units."""

from math import dist

from .const import PET_KINDS
from .event_sites import clear_sites, door_points, occupied_site
from .room_kinds import ROOM_KINDS


def _edges(home, space):
    doors = door_points(home, space)
    entrance = any(
        op.room_id == space.id and op.kind == "entry_door"
        for op in home.openings.values()
    )
    w, h = space.width, space.height
    row = ROOM_KINDS.get(space.kind)
    if not entrance and not (row and row.parcel):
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


def parcel_sites(home, space, lamp, origin=None):
    yield from clear_sites(home, space, lamp, _edges(home, space), origin)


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
            if occupied_site(space, plans, plan, box, stand):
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
