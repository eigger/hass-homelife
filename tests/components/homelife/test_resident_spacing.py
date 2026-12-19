"""Regression for neighbouring drink targets in a non-square room."""

from copy import deepcopy
from math import dist

import pytest

from custom_components.homelife.apartment import Apartment, Furniture, Space
from custom_components.homelife.resident_spacing import separate_targets


def _plan(who, kind, item, x):
    return dict(
        id=who,
        kind=kind,
        activity="drink",
        current_room_id="home",
        furniture_id=item,
        furniture_kind=item,
        seat_index=None,
        x=x,
        y=84,
    )


def _point(plan):
    return plan["x"] * 0.05, plan["y"] * 0.08


@pytest.mark.parametrize("kind", ["person_cozy", "cat", "fox", "mori"])
@pytest.mark.parametrize("rotation", [0, 90])
def test_adjacent_drinkers_keep_their_own_furniture(kind, rotation):
    space = Space("home", "bedroom", 4, -2, 5, 8)
    home = Apartment(
        spaces={"home": space},
        doors=[],
        furniture={
            "water_purifier": Furniture(
                "water_purifier", "home", "water_purifier", 95, 87
            ),
            "fridge": Furniture("fridge", "home", "fridge", 92, 80),
        },
        rotations={"fridge": rotation},
    )
    first = _plan("z", "person_casual", "water_purifier", 95)
    second = _plan("a", kind, "fridge", 92)
    original = deepcopy([first, second])
    assert dist(_point(first), _point(second)) == pytest.approx(0.15)
    separate_targets(home, [second, first], None)
    assert first == original[0]
    assert second | {"x": 92, "y": 84} == original[1]
    radius = {"person_cozy": 0.22, "cat": 0.24, "fox": 0.25, "mori": 0.20}[kind]
    assert dist(_point(first), _point(second)) >= radius + 0.22 + 0.06 - 1e-9
    x, y = _point(second)
    assert min(x, 5 - x, y, 8 - y) >= radius + 0.09
    for item in home.furniture.values():
        w, h = home._furniture_footprint(
            space, item.kind, home.rotations.get(item.id, 0)
        )
        assert (
            abs(x - item.x * 0.05) >= w / 2 + radius
            or abs(y - item.y * 0.08) >= h / 2 + radius
        )
    separate_targets(home, original, None)
    assert original == [first, second]


def test_shared_poses_and_separate_rooms_are_not_shifted():
    home = Apartment(
        spaces={
            i: Space(i, "bedroom", x, 0, 5, 8) for i, x in (("home", 0), ("away", 5))
        },
        doors=[],
    )
    plans = [
        _plan("a", "person_cozy", "sofa", 50) | {"seat_index": 0},
        _plan("b", "person_casual", "sofa", 50) | {"seat_index": 1},
        _plan("c", "person_casual", "fridge", 50) | {"current_room_id": "away"},
    ]
    original = deepcopy(plans)
    separate_targets(home, plans, None)
    assert plans == original
