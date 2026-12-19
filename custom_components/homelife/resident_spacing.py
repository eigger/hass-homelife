"""Separate standing targets in plan units before the browser routes to them."""

from itertools import product
from math import dist

from .const import PET_KINDS
from .event_sites import clear_sites, door_points

# Match resident-routing.js. Room-local percentages are not physical distances.
GAP = 0.06
_OFFSETS = sorted(product(range(-6, 7), repeat=2), key=lambda p: p[0] ** 2 + p[1] ** 2)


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
        if _movable(plan) and not _free(point, radius, peers):
            doors = door_points(home, space)
            sites = _sites(point, radius, peers, doors, w, h)
            spot = next(clear_sites(home, space, lamp, sites), None)
            if spot:
                point = spot[0]
                plan["x"], plan["y"] = point[0] * 100 / w, point[1] * 100 / h
        peers.append((point, radius))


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
