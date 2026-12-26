"""The place a label names is the place the plan puts the resident (rug, pet bed)."""

import random
from math import dist

import pytest

from custom_components.homelife.apartment import FURNITURE_SIZES, Furniture
from custom_components.homelife.resident_spacing import separate_targets

from .test_pet_bed import TICK, _at, _evaluate, _home, _person, _pet

RUGS = ("rug", "runner_rug")
KINDS = ("pet_bed", "rug", "runner_rug", "sofa", "cat_tree", "table", "pet_bed", "bed")


def _on_rug(runtime, view):
    rug = runtime.apartment.furniture[view["furniture_id"]]
    space = runtime.apartment.spaces[view["current_room_id"]]
    width, depth = (side * 0.03 for side in FURNITURE_SIZES[rug.kind])
    return (
        abs(view["x"] - rug.x) * space.width / 100 <= width / 2 + 1e-6
        and abs(view["y"] - rug.y) * space.height / 100 <= depth / 2 + 1e-6
    )


def _walkable(runtime, view):
    """Whether the browser can put a body right there, not somewhere near it."""
    space = runtime.apartment.spaces[view["current_room_id"]]
    radius = {"mori": 0.2, "fox": 0.25, "cat": 0.24, "dog": 0.24}.get(
        view["kind"], 0.22
    )
    x, y = view["x"] * space.width / 100, view["y"] * space.height / 100
    for item in runtime.apartment.floor_items():
        if item.room_id != space.id or item.kind in RUGS:
            continue
        width, depth = (side * 0.03 for side in FURNITURE_SIZES[item.kind])
        if (
            abs(x - item.x * space.width / 100) < width / 2 + radius + 0.025 - 1e-6
            and abs(y - item.y * space.height / 100) < depth / 2 + radius + 0.025 - 1e-6
        ):
            return False
    return True


def _assert_places(runtime, views, when):
    for view in views.values():
        if view["furniture_kind"] in RUGS and not view.get("off_rug"):
            assert _on_rug(runtime, view), (when, view["id"], view["activity"])
            if view["activity"] == "play" and not view.get("pet_step"):
                assert _walkable(runtime, view), (when, view["id"], view["kind"])
        if view.get("pet_bed_step"):
            assert view["furniture_kind"] == "pet_bed", (when, view["id"])


async def test_several_playing_on_one_rug_are_all_on_it(hass):
    # A second one used to be sent anywhere in the room, still "on the rug".
    start = _at(15)
    pets = [_pet("a", energy=90), _pet("b", "dog", energy=90)]
    for pet in pets:
        pet.fun = 30
    runtime = _home(hass, pets, {"home": ("rug",)}, start)
    together = 0
    for step in range(12):
        views = _evaluate(runtime, start + TICK * step, update_plan=True)
        _assert_places(runtime, views, step)
        here = [v for v in views.values() if v["furniture_kind"] == "rug"]
        together += len(here) == 2
        if len(here) == 2:
            one, two = ((v["x"] * 0.03, v["y"] * 0.03) for v in here)
            assert dist(one, two) > 0.4, "apart from each other"
    assert together, "the two did share the rug"


@pytest.mark.parametrize("batch", range(4))
async def test_random_homes_keep_the_named_place(hass, batch):
    on_rug = in_bed = 0
    for seed in range(batch * 25, batch * 25 + 25):
        r = random.Random(seed)
        residents = []
        for index in range(r.randint(1, 3)):
            pet = _pet(
                f"p{index}",
                r.choice(["cat", "dog", "fox"]),
                energy=r.choice([20, 50, 90]),
            )
            pet.fun = r.choice([30, 90])
            residents.append(pet)
        if r.random() < 0.5:
            residents.append(_person("h", energy=r.choice([20, 90])))
        kinds = tuple(r.sample(KINDS, r.randint(1, 4)))
        start = _at(r.randint(0, 23))
        runtime = _home(hass, residents, {"home": kinds}, start)
        space = runtime.apartment.spaces["home"]
        space.width = space.height = 5
        for item in runtime.apartment.furniture.values():
            item.x, item.y = r.randint(20, 80), r.randint(20, 80)
        for step in range(12):
            views = _evaluate(runtime, start + TICK * step, update_plan=True)
            _assert_places(runtime, views, (seed, step, kinds))
            on_rug += any(v["furniture_kind"] in RUGS for v in views.values())
            in_bed += any(v.get("pet_bed_step") for v in views.values())
    assert on_rug and in_bed


async def test_a_full_rug_is_not_named_for_who_is_beside_it(hass):
    runtime = _home(hass, [_pet("a")], {"home": ("rug",)})
    rug = runtime.apartment.furniture["rug0"]
    plans = [
        dict(
            id=str(index),
            kind="cat",
            activity="play",
            current_room_id="home",
            furniture_id=rug.id,
            furniture_kind="rug",
            seat_index=None,
            x=rug.x,
            y=rug.y,
        )
        for index in range(8)
    ]
    separate_targets(runtime.apartment, plans, None)
    kept = [plan for plan in plans if not plan.get("off_rug")]
    assert 1 < len(kept) < len(plans)
    assert all(_on_rug(runtime, plan) for plan in kept)
    assert all(plan["furniture_id"] == rug.id for plan in plans), "the plan stands"


@pytest.mark.parametrize("table", ["table", "dining_table"])
@pytest.mark.parametrize("planned", ["middle", "off"])
async def test_a_table_on_a_rug_is_stood_clear_of(hass, table, planned):
    # The plan of a player on a rug is its middle, where the table stands.
    runtime = _home(hass, [_pet("a")], {"home": ("rug",)})
    space = runtime.apartment.spaces["home"]
    space.width = space.height = 5
    rug = runtime.apartment.furniture["rug0"]
    rug.x = rug.y = 50
    runtime.apartment.furniture["t"] = Furniture("t", "home", table, 50, 50)
    plan = dict(
        id="a",
        kind="cat",
        activity="play",
        current_room_id="home",
        furniture_id=rug.id,
        furniture_kind="rug",
        seat_index=None,
        x=50 if planned == "middle" else 10,
        y=50 if planned == "middle" else 10,
    )
    separate_targets(runtime.apartment, [plan], None)
    if not plan.get("off_rug"):
        assert _on_rug(runtime, plan) and _walkable(runtime, plan)
    assert plan.get("off_rug") or (plan["x"], plan["y"]) != (50, 50)
