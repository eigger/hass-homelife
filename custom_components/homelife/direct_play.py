"""Short-lived, server-owned throws. Never move the saved furniture."""

from math import dist

from .const import PET_KINDS
from .event_sites import clear_sites, door_points, occupied_site
from .sofa_ball import point


def throw_site(home, lamp, scenes, plans, room, x, y, now, previous=None):
    """Find a free ball and companion, or revalidate the original pair."""
    space = home.spaces.get(room)
    if not space:
        return None
    landing = point(space, x, y)
    if previous and previous["offset"] != landing:
        return None
    stand = (landing[0], landing[1] - 0.25)
    if any(
        not (0.28 <= a <= space.width - 0.28 and 0.28 <= b <= space.height - 0.28)
        for a, b in (landing, stand)
    ) or any(
        dist(p, door) < 0.7
        for door in door_points(home, space)
        for p in (landing, stand)
    ):
        return None
    busy = {p["furniture_id"] for p in plans}
    pets = set()
    for scene in scenes:
        if scene.ends <= now or scene.room != room:
            continue
        if scene.kind == "ball":
            busy.add(scene.target)
            pets.add(scene.ball["pet"])
        if scene.kind in ("ball", "parcel", "paper") and any(
            dist(p, scene.offset) < 0.6 for p in (landing, stand)
        ):
            return None
    ball = next(
        (
            item
            for item in home.furniture.values()
            if item.room_id == room
            and item.kind == "pet_ball"
            and item.id not in busy
            and (not previous or (item.id, item.x, item.y) == previous["anchor"])
        ),
        None,
    )
    if not ball or not any(clear_sites(home, space, lamp, [(landing, stand)])):
        return None
    for pet in plans:
        if (
            pet["kind"] not in PET_KINDS
            or pet["current_room_id"] != room
            or pet["id"] in pets
            or (previous and pet["id"] != previous["pet"])
            or pet["activity"] not in ("rest", "play", "groom", "window")
            or pet["player"]["reaction"]
            or any(
                pet.get(key)
                for key in (
                    "furniture_id",
                    "ball_step",
                    "event_id",
                    "social_peer_id",
                    "coping",
                    "reaction",
                    "pet_step",
                    "shared_step",
                )
            )
            or occupied_site(space, plans, None, landing, stand)
        ):
            continue
        return previous or dict(
            target=ball.id,
            anchor=(ball.id, ball.x, ball.y),
            pet=pet["id"],
            room=room,
            x=x,
            y=y,
            offset=landing,
            started=now,
            ends=now + 10,
        )
    return None
