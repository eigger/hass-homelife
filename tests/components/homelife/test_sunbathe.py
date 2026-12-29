"""A napping or resting pet lies down where the sun falls (SUN-01)."""

# ruff: noqa: F811 - pytest fixtures are imported and then named as arguments

import json
from math import dist
from unittest.mock import patch

from homeassistant.core import ServiceRegistry

from custom_components.homelife.requests_rules import clean_settings
from custom_components.homelife.sunbathe import (
    MOVE_GAP,
    MOVES,
    WALL_CLEAR,
    sun_direction,
    window_patches,
)

from .test_memo_board import views
from .test_pet_devices import add, clock, later, now, pet, rest  # noqa: F401


def sun(hass, azimuth=180, elevation=35, state="above_horizon"):
    hass.states.async_set(
        "sun.sun", state, {"azimuth": azimuth, "elevation": elevation}
    )


def window(runtime, side="north", offset=1):
    return runtime.apartment.add_opening("home", side, offset, "window")


def bare(runtime):
    """No window at all (the starter home has its own)."""
    runtime.apartment.openings = {
        key: op for key, op in runtime.apartment.openings.items() if op.kind == "door"
    }


def napping(runtime, who="a", activity="nap"):
    """The plan of a pet lying on the bare floor, as it is about to be shown."""
    return {
        "id": who,
        "kind": runtime.apartment.residents[who].kind,
        "activity": activity,
        "current_room_id": "home",
        "x": 50,
        "y": 70,
        "furniture_id": None,
        "seat_index": None,
        "opening_id": None,
        "comfort": None,
        "player": {"reaction": None},
    }


def shown(runtime, *plans):
    result = [dict(plan) for plan in plans] or [napping(runtime)]
    runtime._show_sun_naps(result, now())
    return result[0]


def spot(runtime, view):
    space = runtime.apartment.spaces["home"]
    return view["x"] * space.width / 100, view["y"] * space.height / 100


def ready(hass, runtime):
    pet(runtime, "a")
    bare(runtime)
    window(runtime)
    sun(hass)


async def test_a_nap_moves_into_the_light_and_stays_a_nap(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    view = shown(runtime)
    space = runtime.apartment.spaces["home"]
    x, y = spot(runtime, view)
    lx, ly, radius = view["sun_spot"]["light"]
    assert view["activity"] == "nap" and view["sun_spot"]["lit"]
    assert dist((x, y), (lx, ly)) <= radius + 0.15 + 1e-3
    assert WALL_CLEAR <= x <= space.width - WALL_CLEAR
    assert WALL_CLEAR <= y <= space.height - WALL_CLEAR
    # The same again, and the same after forgetting, as after a restart.
    assert shown(runtime) == view
    runtime._reset_sun_naps()
    assert shown(runtime) == view


async def test_a_rest_is_shown_basking(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    assert shown(runtime, napping(runtime, activity="rest"))["activity"] == "pet_bask"


async def test_no_sun_no_change(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    bare(runtime)
    plan = napping(runtime)
    sun(hass)
    assert shown(runtime) == plan  # no window
    window(runtime)
    for kwargs in (
        {"state": "below_horizon"},
        {"elevation": 3},
        {"azimuth": "nan"},
        {"azimuth": None},
        {"elevation": [1]},
        {"azimuth": 0},  # behind the window's wall
    ):
        sun(hass, **kwargs)
        assert shown(runtime) == plan, kwargs
    hass.states.async_remove("sun.sun")
    assert shown(runtime) == plan
    sun(hass)
    runtime.weather_entity_id = "weather.example"
    for value, lit in (
        ("cloudy", False),
        ("unavailable", False),
        ("rainy", False),
        ("sunny", True),
    ):
        hass.states.async_set("weather.example", value)
        runtime._reset_sun_naps()
        assert (shown(runtime) != plan) is lit, value


async def test_closed_curtains_and_other_places_come_first(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    plan = napping(runtime)
    for op in runtime.apartment.openings.values():
        if op.kind == "window" and op.room_id == "home":
            runtime.apartment.shades[op.id] = "curtain"
            runtime._shades[op.id] = (*_stamp(), 1)
    assert shown(runtime) == plan
    runtime.apartment.shades.clear()
    for change in (
        {"furniture_id": "bed"},
        {"activity": "warm_floor"},
        {"activity": "sleep"},
        {"comfort": "hot"},
        {"event_id": "scene"},
        {"player": {"reaction": "happy"}},
        {"kind": "person_woman"},
    ):
        other = {**plan, **change}
        assert shown(runtime, other) == other, change


def _stamp():
    from homeassistant.util import dt as dt_util

    clock_now = dt_util.now()
    return clock_now.date().toordinal(), clock_now.hour


async def test_it_walks_after_the_light_now_and_then(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    first = shown(runtime)
    # The light has gone to the other side but too little time has passed.
    sun(hass, azimuth=225)
    held = shown(runtime)
    assert (held["x"], held["y"]) == (first["x"], first["y"])
    moves = 0
    for turn in range(12):
        later(clock, MOVE_GAP + 1)
        sun(hass, azimuth=135 if turn % 2 else 225)
        view = shown(runtime)
        moves += (view["x"], view["y"]) != (held["x"], held["y"])
        held = view
    assert 1 <= moves <= MOVES


async def test_it_stays_put_when_the_sun_goes_in(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    first = shown(runtime, napping(runtime, activity="rest"))
    sun(hass, state="below_horizon")
    after = shown(runtime, napping(runtime, activity="rest"))
    assert after["activity"] == "rest" and not after["sun_spot"]["lit"]
    assert "light" not in after["sun_spot"]
    assert (after["x"], after["y"]) == (first["x"], first["y"])
    shown(runtime, napping(runtime, activity="play"))
    assert "sun_spot" not in shown(runtime, napping(runtime, activity="rest"))


async def test_the_body_keeps_clear_of_furniture_and_others(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    pet(runtime, "b", "dog")
    window(runtime, offset=2)
    plans = [napping(runtime, "a"), {**napping(runtime, "b"), "y": 80}]
    runtime._show_sun_naps(plans, now())
    assert plans[0]["sun_spot"]["lit"] and plans[1]["sun_spot"]["lit"]
    assert dist(spot(runtime, plans[0]), spot(runtime, plans[1])) >= 0.78
    # Someone standing where the pet lay: it does not stay under their feet.
    runtime._reset_sun_naps()
    first = shown(runtime)
    person = {
        **napping(runtime),
        "id": "p",
        "kind": "person_man",
        "activity": "rest",
        "x": first["x"],
        "y": first["y"],
    }
    moved = shown(runtime, napping(runtime), person)
    if "sun_spot" in moved:
        assert dist(spot(runtime, moved), spot(runtime, first)) >= 0.6
    # A sofa filling the light leaves no room for a whole body.
    runtime._reset_sun_naps()
    for index, x in enumerate((15, 40, 65, 90)):
        add(runtime, "sofa", f"s{index}", x=x, y=25)
    plan = napping(runtime)
    view = shown(runtime)
    if view != plan:
        point = spot(runtime, view)
        space = runtime.apartment.spaces["home"]
        for item in runtime.apartment.furniture.values():
            if item.kind != "sofa":
                continue
            w, h = runtime.apartment._furniture_footprint(space, "sofa", 0)
            assert (
                abs(point[0] - item.x * space.width / 100) >= w / 2 + 0.36
                or abs(point[1] - item.y * space.height / 100) >= h / 2 + 0.36
            )


async def test_only_what_is_shown_changes(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    rest(runtime)
    read = runtime._read_plan

    def nap(*args, **kwargs):
        plans = read(*args, **kwargs)
        for plan in plans:
            if plan["id"] == "a":
                plan.update(napping(runtime))
        return plans

    with (
        patch.object(ServiceRegistry, "async_call") as call,
        patch.object(runtime, "_read_plan", nap),
    ):
        runtime.snapshot(now())  # whatever time alone changes is settled first
        saved = json.dumps(runtime._storage_data(), default=str, sort_keys=True)
        view = views(runtime)["a"]
        runtime.snapshot(now())
        assert json.dumps(runtime._storage_data(), default=str, sort_keys=True) == saved
    call.assert_not_called()
    assert view["activity"] == "nap" and view["sun_spot"]["lit"]
    assert "sun_spot" not in saved


def test_the_house_direction_is_kept_only_when_chosen():
    assert "sky_heading" not in clean_settings({})
    assert "sky_heading" not in clean_settings({"sky_heading": "up"})
    assert clean_settings({"sky_heading": "east"})["sky_heading"] == "east"


async def test_the_light_follows_the_house_direction(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    bare(runtime)
    window(runtime, side="west")
    sun(hass, azimuth=270)
    plan = napping(runtime)
    assert shown(runtime) == plan  # south up: the west wall faces east
    runtime.async_set_request_settings({"sky_heading": "north"})
    assert shown(runtime)["sun_spot"]["lit"]


def test_the_patch_matches_the_drawn_one():
    """The numbers of scene/entry-lighting.js ``windowProjection``."""

    class Space:
        width = height = 4

    class Window:
        id, side, offset = "w", "north", 1

    light = sun_direction(35, 180, "south")
    ((x, y, radius, side),) = window_patches(Space, [Window], light)
    assert (round(x, 3), side) == (1.5, "north")
    assert round(y, 3) == 0.737
    assert round(radius, 3) == 0.55
    assert not window_patches(Space, [Window], sun_direction(35, 0, "south"))


def person(runtime, view, offset):
    """Someone standing ``offset`` units to the side of where a pet is shown."""
    space = runtime.apartment.spaces["home"]
    return {
        **napping(runtime),
        "id": "p",
        "kind": "person_casual",
        "activity": "window",
        "x": view["x"] + offset * 100 / space.width,
        "y": view["y"],
    }


async def test_a_newcomer_does_not_take_a_sleepers_spot(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "b")
    bare(runtime)
    window(runtime)
    sun(hass)
    first = shown(runtime, napping(runtime, "b"))
    pet(runtime, "a", "dog")  # comes first by ID
    later(clock, 55)
    plans = [napping(runtime, "a"), napping(runtime, "b")]
    # Even one planned right on the sleeper is the one to go elsewhere.
    plans[0].update(x=first["x"], y=first["y"])
    runtime._show_sun_naps(plans, now())
    assert (plans[1]["x"], plans[1]["y"]) == (first["x"], first["y"])
    assert dist(spot(runtime, plans[0]), spot(runtime, plans[1])) >= 0.45


async def test_someone_near_does_not_wake_a_sleeper(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    first = shown(runtime)
    for offset in (0.5, 0.6, 0.7):
        later(clock, 55)
        view = shown(runtime, napping(runtime), person(runtime, first, offset))
        assert (view["x"], view["y"]) == (first["x"], first["y"]), offset


async def test_one_on_a_seat_does_not_wake_a_sleeper(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    first = shown(runtime)
    seated = {
        **person(runtime, first, 0.1),
        "furniture_id": "c",
        "furniture_kind": "chair",
        "activity": "sit",
    }
    assert shown(runtime, napping(runtime), seated)["y"] == first["y"]


async def test_one_who_had_to_get_up_waits_before_moving_again(hass, entry, clock):
    runtime = entry.runtime_data
    ready(hass, runtime)
    first = shown(runtime)
    later(clock, 55)
    on_top = person(runtime, first, 0.1)
    assert shown(runtime, napping(runtime), on_top) == napping(runtime)
    for _ in range(int(MOVE_GAP // 55) - 2):
        later(clock, 55)
        assert shown(runtime) == napping(runtime)
    later(clock, 3 * 55)
    assert shown(runtime)["sun_spot"]["lit"]
