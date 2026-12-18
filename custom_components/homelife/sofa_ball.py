"""A ball stays at its edit coordinates while its mesh visits a sofa."""

from .const import PET_KINDS
from .event_sites import clear_sites, occupied_site


def point(space, x, y):
    return x * space.width / 100, y * space.height / 100


def anchor(home, ball, sofa, pet):
    return dict(
        pet=pet,
        pet_room=home.residents[pet].room_id,
        sofa=sofa.id,
        x=ball.x,
        y=ball.y,
        sx=sofa.x,
        sy=sofa.y,
        rotation=home.rotations.get(sofa.id, 0),
    )


def valid_anchor(home, scene):
    data = scene.ball
    if not isinstance(data, dict) or not all(
        isinstance(data.get(k), str) for k in ("pet", "sofa")
    ):
        return False
    pet = home.residents.get(data["pet"])
    sofa = home.furniture.get(data["sofa"])
    ball = home.furniture.get(scene.target)
    return bool(
        pet
        and pet.kind in PET_KINDS
        and sofa
        and sofa.kind == "sofa"
        and sofa.room_id == scene.room
        and ball
        and data == anchor(home, ball, sofa, pet.id)
    )


def edges(home, ball, sofa, lamp):
    space = home.spaces[ball.room_id]
    x, y = point(space, sofa.x, sofa.y)
    w, h = home._furniture_footprint(space, sofa.kind, home.rotations.get(sofa.id, 0))
    origin = point(space, ball.x, ball.y)
    for dx, dy in ((0, 1), (1, 0), (0, -1), (-1, 0)):
        edge = x + dx * (w / 2 - 0.02), y + dy * (h / 2 - 0.02)
        front = edge[0] + dx * 0.36, edge[1] + dy * 0.36
        if not (
            0.27 <= front[0] <= space.width - 0.27
            and 0.27 <= front[1] <= space.height - 0.27
        ):
            continue
        if any(
            clear_sites(
                home, space, lamp, [(front, front)], origin, desk=sofa, ignore=ball
            )
        ):
            yield edge, front, (dx, dy)


def candidate(home, ball, pet, plans, lamp):
    space = home.spaces[ball.room_id]
    for sofa in sorted(home.furniture.values(), key=lambda item: item.id):
        if sofa.kind != "sofa" or sofa.room_id != ball.room_id:
            continue
        for edge, front, _ in edges(home, ball, sofa, lamp):
            if not occupied_site(space, plans, pet, front):
                return edge, anchor(home, ball, sofa, pet["id"])
    return None


def current_edge(home, scene, lamp):
    ball = home.furniture[scene.target]
    sofa = home.furniture[scene.ball["sofa"]]
    return next(
        (
            (front, direction)
            for edge, front, direction in edges(home, ball, sofa, lamp)
            if edge == tuple(scene.offset)
        ),
        None,
    )


def plan_ball(home, lamp, awake, urgent, plans, scene, commit, event_tick):
    if not valid_anchor(home, scene) or not any(
        p["id"] == scene.ball["pet"] and p["current_room_id"] == scene.room
        for p in plans
    ):
        return
    site = current_edge(home, scene, lamp)
    if not site:
        return
    front, (dx, dy) = site
    ball = home.furniture[scene.target]
    sofa = home.furniture[scene.ball["sofa"]]
    space = home.spaces[scene.room]
    assigned = set()
    for member, plan in sorted(
        awake,
        key=lambda pair: (
            pair[0].id != scene.ball["pet"],
            pair[0].id != scene.roles.get("lead"),
            pair[0].id,
        ),
    ):
        pet = member.kind in PET_KINDS
        role = "companion" if pet else "lead"
        if (
            role in assigned
            or (pet and member.id != scene.ball["pet"])
            or member.id in urgent
            or plan["current_room_id"] != scene.room
            or plan["player"]["reaction"]
            or plan["social_peer_id"]
            or plan["furniture_id"]
            or plan.get("coping")
            or plan.get("reaction")
            or plan["activity"] not in ("rest", "window", "play", "groom")
            or (
                (not event_tick or scene.phase == "returning")
                and scene.roles.get(role) != member.id
            )
        ):
            continue
        origin = point(space, plan["x"], plan["y"])
        for side in (0,) if pet else (0.58, -0.58):
            stand = front[0] + dy * side, front[1] - dx * side
            if not (
                0.27 <= stand[0] <= space.width - 0.27
                and 0.27 <= stand[1] <= space.height - 0.27
            ):
                continue
            if occupied_site(space, plans, plan, stand) or not any(
                clear_sites(
                    home, space, lamp, [(stand, stand)], origin, desk=sofa, ignore=ball
                )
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
            if commit:
                member.planned_activity = "rest"
            assigned.add(role)
            break
