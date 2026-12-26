"""Separate standing targets in plan units before the browser routes to them."""

from itertools import product
from math import dist

from .const import PET_KINDS
from .event_sites import clear_sites, door_points

# Match resident-routing.js. Room-local percentages are not physical distances.
GAP = 0.06
_OFFSETS = sorted(product(range(-6, 7), repeat=2), key=lambda p: p[0] ** 2 + p[1] ** 2)
# A rug is named on screen ("playing on the rug"), so whoever is on one stays on it.
_RUGS = ("rug", "runner_rug")
_RUG_STEP = 0.1


def _radius(kind):
    if kind == "mori":
        return 0.20
    if kind == "fox":
        return 0.25
    return 0.24 if kind in PET_KINDS else 0.22


def _movable(plan):
    return (
        plan["furniture_id"]
        and plan["seat_index"] is None
        and not any(
            plan.get(k) for k in ("event_id", "shared_step", "pet_step", "ball_step")
        )
    )


def separate_targets(home, plans, lamp):
    """Keep fixed poses first. Never change furniture, seats or action ownership."""
    occupied = {}
    for plan in sorted(
        plans,
        key=lambda p: (
            bool(_movable(p)),
            p["furniture_kind"] != "water_purifier",
            p["id"],
        ),
    ):
        space = home.spaces[plan["current_room_id"]]
        w, h = space.width, space.height
        point = plan["x"] * w / 100, plan["y"] * h / 100
        radius = _radius(plan["kind"])
        peers = occupied.setdefault(space.id, [])
        movable = _movable(plan)
        if movable and plan["furniture_kind"] in _RUGS:
            if spot := _on_rug(home, space, lamp, plan, radius, peers):
                if spot != point:
                    point = spot
                    plan["x"], plan["y"] = point[0] * 100 / w, point[1] * 100 / h
            else:
                # Taken up by others or by what stands on it: they are beside it,
                # and the screen does not say they are on it.
                plan["off_rug"] = True
        if movable and not _free(point, radius, peers):
            doors = door_points(home, space)
            sites = _sites(point, radius, peers, doors, w, h)
            spot = next(clear_sites(home, space, lamp, sites), None)
            if spot:
                point = spot[0]
                plan["x"], plan["y"] = point[0] * 100 / w, point[1] * 100 / h
        peers.append((point, radius))


def _on_rug(home, space, lamp, plan, radius, peers):
    """The planned point if a body can be there on the rug, else the nearest such one
    to the middle of it; None when the rug has none."""
    rug = home.furniture[plan["furniture_id"]]
    width, depth = home._furniture_footprint(
        space, rug.kind, home.rotations.get(rug.id, 0)
    )
    middle = rug.x * space.width / 100, rug.y * space.height / 100
    point = plan["x"] * space.width / 100, plan["y"] * space.height / 100
    # What the browser's route keeps clear of, so that nobody is moved off the rug
    # again on screen (resident-routing.js).
    blockers = []
    for item in (*home.floor_items(), lamp):
        if (
            item
            and item.room_id == space.id
            and home._placement_layer(item.kind) == "floor"
        ):
            w, h = home._furniture_footprint(
                space, item.kind, home.rotations.get(item.id, 0)
            )
            blockers.append(
                (
                    item.x * space.width / 100,
                    item.y * space.height / 100,
                    w / 2 + radius + 0.025,
                    h / 2 + radius + 0.025,
                )
            )
    doors = door_points(home, space)

    def open_floor(spot):
        x, y = spot
        return _free(spot, radius, peers) and not any(
            abs(x - bx) < dx and abs(y - by) < dy for bx, by, dx, dy in blockers
        )

    def on(spot):
        return (
            abs(spot[0] - middle[0]) <= width / 2
            and abs(spot[1] - middle[1]) <= depth / 2
        )

    if on(point) and open_floor(point):
        return point
    across = int(width / 2 / _RUG_STEP)
    along = int(depth / 2 / _RUG_STEP)
    offsets = sorted(
        product(range(-across, across + 1), range(-along, along + 1)),
        key=lambda p: (p[0] ** 2 + p[1] ** 2, p),
    )
    for dx, dy in offsets:
        x, y = spot = middle[0] + dx * _RUG_STEP, middle[1] + dy * _RUG_STEP
        if (
            min(x, y, space.width - x, space.height - y) >= radius + 0.09
            and open_floor(spot)
            and all(dist(spot, door) >= 0.65 for door in doors)
        ):
            return spot
    return None


def _free(point, radius, peers):
    return all(
        dist(point, other) >= radius + size + GAP - 1e-9 for other, size in peers
    )


def _sites(point, radius, peers, doors, width, height):
    for dx, dy in _OFFSETS:
        x, y = point[0] + dx * 0.2, point[1] + dy * 0.2
        if min(x, y, width - x, height - y) < radius + 0.09:
            continue
        if _free((x, y), radius, peers) and all(
            dist((x, y), door) >= 0.65 for door in doors
        ):
            yield (x, y), (x, y)
