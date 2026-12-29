"""Pushing a wall together with every room that ends there (SPACE-08b)."""

import json
from itertools import product
from pathlib import Path

import pytest
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife.apartment import (
    Apartment,
    Door,
    Furniture,
    Opening,
    Space,
)
from custom_components.homelife.wall_move import (
    moved_rooms,
    plan_wall_move,
    wall_segment,
)

from .helpers import _command

CASES = json.loads(
    (Path(__file__).parents[2] / "wall_move_cases.json").read_text("utf-8")
)
SIDES = ("north", "east", "south", "west")


def _rect(space: Space) -> list[int]:
    return [space.x, space.y, space.width, space.height]


def _spaces(world) -> dict[str, Space]:
    return {item["id"]: Space(**item) for item in world["spaces"]}


@pytest.mark.parametrize("name", CASES)
def test_the_moved_rooms_match_the_shared_cases(name) -> None:
    spaces = _spaces(CASES[name])
    for room_id, side, delta, expected in CASES[name]["expected"]:
        moved, error = moved_rooms(spaces, room_id, side, delta)
        answer = {key: _rect(room) for key, room in moved.items()}
        assert (answer, error) == (expected["rooms"], expected["error"]), (
            room_id,
            side,
            delta,
        )


def _door(first: str, second: str, x: float, y: float, axis: str) -> Door:
    return Door((first, second), x, y, axis)


def _two() -> Apartment:
    return Apartment(
        spaces={
            "home": Space("home", "bedroom", 0, 0, 4, 4),
            "a": Space("a", "bedroom", 4, 0, 4, 4),
        },
        doors=[_door("home", "a", 4, 1.5, "vertical")],
        openings={"w": Opening("w", "a", "north", 2, "window")},
    )


def _three() -> Apartment:
    return Apartment(
        spaces={
            "home": Space("home", "bedroom", 0, 0, 4, 6),
            "a": Space("a", "bedroom", 4, 0, 4, 3),
            "b": Space("b", "bedroom", 4, 3, 4, 3),
        },
        doors=[
            _door("home", "a", 4, 1.5, "vertical"),
            _door("home", "b", 4, 4.5, "vertical"),
            _door("a", "b", 5.5, 3, "horizontal"),
        ],
    )


def _four() -> Apartment:
    return Apartment(
        spaces={
            "home": Space("home", "bedroom", 0, 0, 4, 4),
            "a": Space("a", "bedroom", 4, 0, 4, 4),
            "b": Space("b", "bedroom", 4, 4, 4, 4),
            "c": Space("c", "bedroom", 0, 4, 4, 4),
        },
        doors=[
            _door("home", "a", 4, 1.5, "vertical"),
            _door("a", "b", 5.5, 4, "horizontal"),
            _door("c", "b", 4, 5.5, "vertical"),
            _door("home", "c", 1.5, 4, "horizontal"),
        ],
    )


def _open() -> Apartment:
    """Two rooms joined by nothing but open cells."""
    return Apartment(
        doors=[],
        spaces={
            "home": Space("home", "bedroom", 0, 0, 4, 4),
            "a": Space("a", "bedroom", 4, 0, 4, 4),
        },
        openings={
            f"open{i}": Opening(f"open{i}", "home", "east", i, "open") for i in (2, 3)
        },
    )


def _yard() -> Apartment:
    return Apartment(
        spaces={
            "home": Space("home", "bedroom", 0, 0, 4, 4),
            "a": Space("a", "bedroom", 4, 0, 4, 4),
            "yard": Space("yard", "yard", 0, 4, 8, 4),
        },
        doors=[
            _door("home", "a", 4, 1.5, "vertical"),
            _door("home", "yard", 1.5, 4, "horizontal"),
        ],
        openings={"w": Opening("w", "home", "south", 2, "window")},
    )


LAYOUTS = {
    "two": _two,
    "three": _three,
    "four": _four,
    "open": _open,
    "yard": _yard,
}


def _cells(rooms) -> set[tuple[int, int]]:
    return {
        (x, y)
        for room in rooms
        for x in range(room.x, room.x + room.width)
        for y in range(room.y, room.y + room.height)
    }


def _expected(home: Apartment, room_id: str, side: str) -> dict:
    return {
        key: _rect(home.spaces[key]) for key in wall_segment(home.spaces, room_id, side)
    }


def _move(home: Apartment, room_id: str, side: str, delta: int) -> None:
    home.move_wall(room_id, side, delta, _expected(home, room_id, side))


@pytest.mark.parametrize("name", LAYOUTS)
def test_no_push_leaves_an_overlap_a_gap_or_a_room_cut_off(name) -> None:
    """Every wall of every room, out and back by up to three cells."""
    done = 0
    for room_id, side, delta in product(
        LAYOUTS[name]().spaces, SIDES, (-3, -2, -1, 1, 2, 3)
    ):
        home = LAYOUTS[name]()
        before = home.dump()
        walls = wall_segment(home.spaces, room_id, side)
        covered = _cells(home.spaces[key] for key in walls)
        try:
            _move(home, room_id, side, delta)
        except HomeAssistantError:
            assert home.dump() == before, (room_id, side, delta)
            continue
        done += 1
        case = (room_id, side, delta)
        rooms = list(home.spaces.values())
        assert not any(
            first.overlaps(second)
            for index, first in enumerate(rooms)
            for second in rooms[index + 1 :]
        ), case
        # Where rooms face each other across the wall, none of them leaves a hole.
        if len(set(walls.values())) == 2:
            assert _cells(home.spaces[key] for key in walls) == covered, case
        assert home._reached("home") == set(home.spaces), case
        for door in home.doors:
            first, second = (home.spaces[key] for key in door.rooms)
            assert home._door_between(door, first, second) is not None, case
    assert done


def test_open_cells_and_windows_go_with_the_wall() -> None:
    home = _open()
    _move(home, "home", "east", 1)
    assert sorted((op.side, op.offset) for op in home.openings.values()) == [
        ("east", 2),
        ("east", 3),
    ]
    assert home.open_cells("a")

    home = _two()
    _move(home, "home", "east", 1)
    # The window is on a wall that got shorter, and keeps its place in the plan.
    assert (home.openings["w"].offset, home.spaces["a"].x) == (1, 5)
    assert (home.doors[0].x, home.doors[0].y) == (5, 1.5)


def test_an_open_wall_cut_away_refuses_and_changes_nothing() -> None:
    home = _open()
    before = home.dump()
    with pytest.raises(HomeAssistantError, match="door_disconnects"):
        _move(home, "a", "south", -3)
    assert home.dump() == before


def test_a_window_pushed_against_a_room_is_told_of() -> None:
    home = _two()
    home.spaces["b"] = Space("b", "bedroom", 9, 0, 3, 4)
    home.openings["e"] = Opening("e", "a", "east", 1, "window")
    plan = plan_wall_move(home, "a", "east", 1, _expected(home, "a", "east"))
    assert plan.lost_openings == ("e",)
    assert "e" in home.openings


def test_a_yard_door_keeps_off_a_window() -> None:
    home = _yard()
    _move(home, "home", "west", 2)
    door = next(d for d in home.doors if "yard" in d.rooms)
    assert (door.x, door.y) == (3.5, 4)
    assert "w" in home.openings


def test_the_yard_wall_takes_the_house_wall_and_its_window_along() -> None:
    home = _yard()
    _move(home, "yard", "north", 1)
    assert (home.spaces["home"].height, home.spaces["a"].height) == (5, 5)
    assert home.openings["w"].offset == 2
    assert next(d for d in home.doors if "yard" in d.rooms).y == 5


def test_furniture_stays_and_one_piece_in_the_way_refuses_the_whole_push() -> None:
    home = _two()
    home.furniture = {
        "rug": Furniture("rug", "home", "rug", 30, 50),
        "shelf": Furniture("shelf", "a", "desk", 85, 50),
    }
    _move(home, "home", "east", 1)
    rug, shelf = home.furniture["rug"], home.furniture["shelf"]
    assert abs(rug.x * 5 / 100 - 1.2) <= 0.05
    assert abs((5 + shelf.x * 3 / 100) - 7.4) <= 0.05

    home = _two()
    home.furniture = {"sofa": Furniture("sofa", "a", "sofa", 50, 50)}
    before = home.dump()
    with pytest.raises(HomeAssistantError, match="furniture_blocks_resize"):
        _move(home, "home", "east", 3)
    assert home.dump() == before


def test_rooms_that_changed_elsewhere_are_refused() -> None:
    home = _two()
    expected = _expected(home, "home", "east")
    for stale in (
        {"home": expected["home"]},
        {**expected, "a": [4, 0, 4, 5]},
        {**expected, "b": [0, 4, 4, 4]},
    ):
        before = home.dump()
        with pytest.raises(HomeAssistantError, match="wall_moved"):
            home.move_wall("home", "east", 1, stale)
        assert home.dump() == before


async def test_the_command_previews_applies_and_undoes(hass, entry, hass_ws_client):
    client = await hass_ws_client(hass)
    entry.runtime_data.apartment.furniture.clear()
    spaces = entry.runtime_data.apartment.spaces
    data = {
        "room_id": "home",
        "side": "east",
        "delta": -1,
        "expected": {
            key: _rect(spaces[key]) for key in wall_segment(spaces, "home", "east")
        },
    }
    assert len(data["expected"]) > 1
    before = entry.runtime_data.apartment.dump()
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    preview = await _command(client, "move_wall", **data, dry_run=True)
    assert preview["success"], preview
    assert entry.runtime_data.apartment.dump() == before
    refused = await _command(
        client, "move_wall", **{**data, "delta": -19}, dry_run=True
    )
    assert refused["result"]["error"] == "invalid_room_size"

    moved = await _command(client, "move_wall", **data)
    assert moved["success"], moved
    assert (
        entry.runtime_data.apartment.spaces["home"].width
        == data["expected"]["home"][2] - 1
    )
    stale = await _command(client, "move_wall", **data)
    assert stale["error"]["message"] == "wall_moved"
    await _command(
        client,
        "apply_layout_history",
        history_id=moved["result"]["history_id"],
        direction="undo",
    )
    assert entry.runtime_data.apartment.dump() == before
    assert not calls
