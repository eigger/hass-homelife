"""Resizing a room leaves what is in it on the same spot of the plan."""

from itertools import permutations
from math import ceil, floor

import pytest
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    CeilingLight,
    Door,
    Furniture,
    Opening,
    Space,
)
from custom_components.homelife.keep_place import Piece, Rect, keep_place

from .helpers import _command

LENGTHS = (1, 2, 3, 4, 20)
# Fits a one-cell room either way round, and is not square.
PIECE = "piano"
CLEARANCE = 0.10
# The gap to the moving wall of a piece that should go along with it.
NEAR = 0.15


def _one_room(width: int, height: int, *pieces: Furniture) -> Apartment:
    home = Apartment({"r": Space("r", "bedroom", 0, 0, width, height)}, [])
    home.furniture = {piece.id: piece for piece in pieces}
    return home


def _extent(kind: str, rotation: int, length: int, axis: int) -> float:
    size = FURNITURE_SIZES[kind]
    if rotation == 90:
        # A turned piece takes its length along this axis from the other one (4 cells).
        return size[1 - axis] * 3 / 100
    return size[axis] * min(length, 3) / 100


@pytest.mark.parametrize("rotation", [0, 90])
@pytest.mark.parametrize("follows", [False, True])
@pytest.mark.parametrize(("old", "new"), list(permutations(LENGTHS, 2)))
@pytest.mark.parametrize("side", ["north", "east", "south", "west"])
def test_every_wall_and_size_keeps_the_place(side, old, new, follows, rotation):
    """A piece keeps its spot, or its gap to the wall it leans on, or blocks."""
    axis = 0 if side in ("east", "west") else 1
    high_wall_moves = side in ("east", "south")
    half = _extent(PIECE, rotation, old, axis) / 2
    # A spot the editor could hold: clear of the wall it stands by, to the percent.
    wall_is_high = high_wall_moves == follows
    gaps = {
        percent: (old - percent * old / 100 if wall_is_high else percent * old / 100)
        - half
        for percent in range(101)
    }
    wanted_gap = NEAR if follows else CLEARANCE
    percent = min(
        (p for p, gap in gaps.items() if gap >= CLEARANCE - 1e-9),
        key=lambda p: abs(gaps[p] - wanted_gap),
    )
    assert not follows or gaps[percent] <= 0.25 + 1e-9
    center = percent * old / 100
    gap = (old - center if high_wall_moves else center) - half

    size = (old, 4) if axis == 0 else (4, old)
    target = (new, 4) if axis == 0 else (4, new)
    position = (percent, 50) if axis == 0 else (50, percent)
    home = _one_room(*size, Furniture("bed", "r", PIECE, *position))
    if rotation:
        home.rotations["bed"] = rotation
    before = home.dump()

    new_half = _extent(PIECE, rotation, new, axis) / 2
    # Where the plan coordinate of the center belongs, and the new origin.
    origin = 0 if high_wall_moves else old - new
    if follows:
        wanted = (
            origin + new - gap - new_half
            if high_wall_moves
            else origin + gap + new_half
        )
    else:
        wanted = center
    exact = (wanted - origin) * 100 / new
    lowest = (new_half + CLEARANCE) * 100 / new
    fits = max(ceil(exact - 1 - 1e-9), ceil(lowest - 1e-9)) <= min(
        floor(exact + 1 + 1e-9), floor(100 - lowest + 1e-9)
    )

    if not fits:
        with pytest.raises(HomeAssistantError, match="furniture_blocks_resize") as err:
            home.resize_space("r", *target, sides=[side])
        assert err.value.translation_placeholders == {"items": "bed"}
        assert home.dump() == before
        return
    home.resize_space("r", *target, sides=[side])
    room, bed = home.spaces["r"], home.furniture["bed"]
    start = room.x if axis == 0 else room.y
    assert start == origin
    actual = start + (bed.x if axis == 0 else bed.y) * new / 100
    assert abs(actual - wanted) <= new / 100 + 1e-9
    assert (bed.y if axis == 0 else bed.x) == 50


@pytest.mark.parametrize("width", range(4, 21))
def test_rounding_does_not_push_touching_pieces_into_each_other(width):
    pieces = [Piece("a", 33, 50, layer="floor"), Piece("b", 66, 50, layer="floor")]
    old, new = Rect(0, 0, 3, 3), Rect(0, 0, width, 3)

    result = keep_place(old, new, pieces, lambda room, piece: (0.99, 0.5))

    assert not result.blocked
    a, b = (result.positions[key][0] * width / 100 for key in "ab")
    assert b - a >= 0.99 - 1e-9
    assert abs(a - 0.99) <= width / 100 and abs(b - 1.98) <= width / 100


def test_pieces_that_already_overlapped_do_not_block():
    home = _one_room(
        4,
        4,
        Furniture("a", "r", "bed", 30, 50),
        Furniture("b", "r", "desk", 32, 50),
    )
    home.resize_space("r", 6, 4, sides=["east"])
    assert (home.furniture["a"].x, home.furniture["b"].x) == (20, 21)


def test_a_new_overlap_from_growing_pieces_blocks_both():
    """Under three cells a piece grows with its room."""
    home = _one_room(
        2,
        4,
        Furniture("a", "r", "bed", 22, 50),
        Furniture("b", "r", "bed", 51, 50),
    )
    before = home.dump()
    with pytest.raises(HomeAssistantError) as err:
        home.resize_space("r", 3, 4, sides=["east"])
    assert err.value.translation_placeholders == {"items": "a,b"}
    assert home.dump() == before


def test_openings_keep_their_place_and_links():
    home = _one_room(4, 3)
    home.openings = {
        "north": Opening("north", "r", "north", 2, "window"),
        "south": Opening("south", "r", "south", 0, "window"),
        "east": Opening("east", "r", "east", 1, "patio_door"),
    }
    home.shades = {"north": "curtain"}
    home.labels = {"opening:north": "Bay", "opening:south": "Small"}
    before = home.dump()

    plan = home.plan_resize("r", 3, 3, sides=["west"])
    assert plan.lost_openings == ("south",)
    assert home.dump() == before

    home.resize_space("r", 3, 3, sides=["west"])
    assert home.spaces["r"].x == 1
    assert {key: op.offset for key, op in home.openings.items()} == {
        "north": 1,
        "east": 1,
    }
    assert home.shades == {"north": "curtain"}
    assert home.labels == {"opening:north": "Bay"}


def test_lights_and_lamp_move_with_the_room_and_stay_reachable():
    home = _one_room(4, 4)
    home.lights = {
        "mid": CeilingLight("mid", "r", 25, 50),
        "cut": CeilingLight("cut", "r", 80, 50),
        "edge": CeilingLight("edge", "r", 12, 50),
    }
    lamp = Furniture("lamp", "r", "lamp", 25, 75)

    home.resize_space("r", 2, 4, sides=["east"], placed_lamp=lamp)

    assert [home.lights[key].x for key in ("mid", "cut", "edge")] == [50, 90, 24]
    assert (lamp.x, lamp.y) == (50, 75)


def test_a_wall_fixture_follows_its_wall():
    home = _one_room(4, 4, Furniture("panel", "r", "smart_panel", 96, 50))
    home.rotations["panel"] = 90
    home.resize_space("r", 6, 4, sides=["east"])
    panel = home.furniture["panel"]
    assert home.rotations["panel"] == 90
    assert panel.x >= 95


@pytest.mark.parametrize("sides", [[], ["north"], ["east", "west"]])
def test_a_changed_axis_needs_exactly_one_wall(sides):
    home = _one_room(4, 4)
    with pytest.raises(HomeAssistantError, match="invalid_resize_sides"):
        home.resize_space("r", 5, 4, sides=sides)
    assert home.spaces["r"].width == 4


def test_a_wall_that_would_break_a_door_is_refused():
    home = Apartment(
        {
            "r": Space("r", "bedroom", 0, 0, 3, 3),
            "s": Space("s", "bedroom", 3, 0, 3, 3),
        },
        [Door(("r", "s"), 3, 1.5, "vertical")],
    )
    with pytest.raises(HomeAssistantError, match="door_disconnects"):
        home.resize_space("r", 2, 3, sides=["east"])
    assert home.spaces["r"].width == 3


async def test_websocket_previews_and_applies_named_walls(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    runtime = entry.runtime_data
    runtime.apartment.furniture.clear()
    sofa = runtime.apartment.add_furniture("home", "sofa", 30, 50)
    runtime.lamp_room_id, runtime.lamp_position = "home", (50, 50)
    runtime.lamp_hidden = False
    before = runtime.apartment.dump()
    shrink = {"room_id": "home", "width": 1, "height": 3, "sides": ["west"]}

    preview = await _command(client, "resize_space", dry_run=True, **shrink)
    assert sofa.id in preview["result"]["blocked"]
    refused = await _command(client, "resize_space", **shrink)
    assert refused["error"]["message"] == "furniture_blocks_resize"
    assert sofa.id in refused["error"]["translation_placeholders"]["items"]
    assert runtime.apartment.dump() == before
    assert runtime.lamp_position == (50, 50)
    # A rule that refuses the dry run is its answer.
    unsided = await _command(
        client, "resize_space", dry_run=True, **{**shrink, "sides": []}
    )
    assert unsided["result"]["error"] == "invalid_resize_sides"

    assert (
        await _command(
            client, "resize_space", room_id="home", width=4, height=3, sides=["west"]
        )
    )["success"]
    assert runtime.apartment.spaces["home"].x == -1
    assert runtime.lamp_position == (62, 50)
