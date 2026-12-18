"""A loose note has its own landing point, independent of desk props."""

from .const import PET_KINDS
from .event_sites import clear_sites, occupied_site


def paper_sites(home, desk, lamp, origin=None):
    space = home.spaces[desk.room_id]
    width, depth = home._furniture_footprint(
        space, desk.kind, home.rotations.get(desk.id, 0)
    )
    x, y = desk.x * space.width / 100, desk.y * space.height / 100
    sites = []
    for dx, dy in ((0, 1), (1, 0), (-1, 0), (0, -1)):
        note = (x + dx * (width / 2 + 0.32), y + dy * (depth / 2 + 0.32))
        stand = (note[0] + dx * 0.35, note[1] + dy * 0.35)
        if (
            0.27 <= stand[0] <= space.width - 0.27
            and 0.27 <= stand[1] <= space.height - 0.27
        ):
            sites.append((note, stand))
    yield from clear_sites(home, space, lamp, sites, origin, desk=desk)


def paper_candidate(home, room, lamp, plans):
    space = home.spaces[room]
    for desk in sorted(home.furniture.values(), key=lambda item: item.id):
        if desk.kind == "desk" and desk.room_id == room:
            for note, stand in paper_sites(home, desk, lamp):
                if not occupied_site(space, plans, None, note, stand):
                    return desk.id, note
    return None


def plan_paper(home, lamp, awake, urgent, plans, scene, commit, now):
    desk = home.furniture.get(scene.target)
    if not desk or desk.room_id != scene.room or desk.kind != "desk":
        return
    space = home.spaces[scene.room]
    for member, plan in sorted(
        awake,
        key=lambda pair: (
            pair[0].id not in scene.roles.values(),
            pair[0].kind not in PET_KINDS,
            pair[0].id,
        ),
    ):
        pet = member.kind in PET_KINDS
        role = "companion" if pet else "lead"
        if (
            member.kind == "fox"
            or (
                pet
                and (
                    scene.phase != "active"
                    or (scene.approaching is not None and now >= scene.transition)
                )
            )
            or member.id in urgent
            or plan["current_room_id"] != scene.room
            or plan["player"]["reaction"]
            or plan["social_peer_id"]
            or plan["furniture_id"]
            or plan["activity"] not in ("rest", "window", "play", "groom")
            or (
                (not commit or scene.phase == "returning")
                and scene.roles.get(role) != member.id
            )
        ):
            continue
        origin = (plan["x"] * space.width / 100, plan["y"] * space.height / 100)
        for note, stand in paper_sites(home, desk, lamp, origin):
            if note != tuple(scene.offset) or occupied_site(
                space, plans, plan, note, stand
            ):
                continue
            plan.update(
                activity="rest",
                opening_id=None,
                event_id=scene.id,
                event_role=role,
                x=stand[0] * 100 / space.width,
                y=stand[1] * 100 / space.height,
            )
            return
