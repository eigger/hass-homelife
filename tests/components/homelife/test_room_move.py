"""Moving rooms that are joined to more than one other (SPACE-08a)."""

import json
from pathlib import Path

import pytest
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife.apartment import Apartment, Door, Opening, Space
from custom_components.homelife.room_move import cut_off_by_taking_out, plan_move

from .helpers import _command, _layout, _room

CASES = json.loads(
    (Path(__file__).parents[2] / "room_move_cases.json").read_text("utf-8")
)


@pytest.mark.parametrize("name", CASES)
def test_what_a_move_cuts_off_matches_the_shared_cases(name) -> None:
    world = CASES[name]
    home = Apartment(
        spaces={item["id"]: Space(name="", **item) for item in world["spaces"]},
        doors=[
            Door(tuple(item["rooms"]), item["x"], item["y"], item["axis"])
            for item in world["doors"]
        ],
        openings={item["id"]: Opening(**item) for item in world["openings"]},
    )
    for room_id, anchor_id, cut in world["expected"]:
        assert list(cut_off_by_taking_out(home, room_id, anchor_id)) == cut, room_id


def _loop(**kwargs) -> Apartment:
    """Four 3×3 rooms around one corner, each with a door to the next."""
    return Apartment(
        spaces={
            "home": Space("home", "bedroom", 0, 0, 3, 3),
            "a": Space("a", "bedroom", 3, 0, 3, 3),
            "b": Space("b", "bedroom", 3, 3, 3, 3),
            "c": Space("c", "bedroom", 0, 3, 3, 3),
        },
        doors=[
            Door(("home", "a"), 3, 1.5, "vertical", "oak"),
            Door(("a", "b"), 4.5, 3, "horizontal", "navy"),
            Door(("c", "b"), 3, 4.5, "vertical"),
            Door(("home", "c"), 1.5, 3, "horizontal"),
        ],
        **kwargs,
    )


def _spots(home: Apartment) -> set:
    return {(frozenset(d.rooms), d.x, d.y, d.color) for d in home.doors}


def test_a_room_with_two_doors_takes_one_along_and_loses_the_other() -> None:
    home = _loop()
    old = home.doors[1].uid
    # b leaves its corner for the east wall of a: it no longer touches c.
    home.move_space("b", "a", "east", 0, (3, 3), (6, 0))
    assert _spots(home) == {
        (frozenset({"home", "a"}), 3, 1.5, "oak"),
        (frozenset({"a", "b"}), 6, 1.5, "navy"),
        (frozenset({"home", "c"}), 1.5, 3, "default"),
    }
    assert home.doors[1].uid == old
    lost = plan_move(_loop(), "b", "a", "east", 0, (3, 3), (6, 0)).lost_doors
    assert [set(door.rooms) for door in lost] == [{"c", "b"}]


def test_a_door_stays_while_its_rooms_still_touch() -> None:
    home = _loop()
    home.spaces["c"] = Space("c", "bedroom", 0, 3, 3, 6)
    # Moved to where it stands, b keeps both of its doors.
    home.move_space("b", "a", "south", 0, (3, 3), (3, 3))
    assert _spots(home) == _spots(_loop())
    # Down c's wall it leaves a, which it took a door from, and stays by c.
    plan = plan_move(home, "b", "c", "east", 2, (3, 3), (3, 5))
    assert [set(door.rooms) for door in plan.lost_doors] == [{"a", "b"}]
    home.move_space("b", "c", "east", 2, (3, 3), (3, 5))
    assert {frozenset(d.rooms) for d in home.doors} == {
        frozenset({"home", "a"}),
        frozenset({"home", "c"}),
        frozenset({"c", "b"}),
    }


def test_the_only_door_of_a_room_travels_and_is_not_told_of() -> None:
    home = _loop()
    home.doors = home.doors[:2]
    assert plan_move(home, "b", "c", "west", 0, (3, 3), (-3, 3)).lost_doors == ()


def test_the_first_room_moves_and_is_still_not_removed() -> None:
    home = _loop()
    home.move_space("home", "c", "west", 0, (0, 0), (-3, 3))
    assert (home.spaces["home"].x, home.spaces["home"].y) == (-3, 3)
    assert {frozenset(d.rooms) for d in home.doors} == {
        frozenset({"a", "b"}),
        frozenset({"c", "b"}),
        frozenset({"home", "c"}),
    }
    with pytest.raises(HomeAssistantError, match="invalid_space"):
        home.remove_space("home")


def test_a_move_that_cuts_rooms_off_changes_nothing_and_names_them() -> None:
    home = _loop()
    home.doors = home.doors[:2]  # home - a - b in a line, c apart
    before = home.dump()
    with pytest.raises(HomeAssistantError) as err:
        home.move_space("a", "home", "west", 0, (3, 0), (-3, 0))
    assert err.value.translation_key == "room_move_cuts_off"
    assert err.value.translation_placeholders == {"rooms": "b"}
    assert home.dump() == before


def test_the_only_way_into_the_yard_is_not_taken_away() -> None:
    home = _loop()
    home.spaces["out"] = Space("out", "yard", 6, 0, 3, 3)
    home.doors.append(Door(("a", "out"), 6, 1.5, "vertical"))
    plan = plan_move(home, "a", "home", "west", 0, (3, 0), (-3, 0))
    assert plan.cut_off == ("out",)
    # Still against the yard, the door there goes along.
    home.doors.append(Door(("b", "out"), 6, 4, "vertical"))
    home.spaces["out"] = Space("out", "yard", 6, 0, 3, 6)
    plan = plan_move(home, "b", "c", "south", 0, (3, 3), (0, 6))
    assert not plan.cut_off


def test_windows_and_doors_that_no_longer_fit_are_told_first() -> None:
    home = _loop()
    home.openings = {
        "covered": Opening("covered", "c", "west", 0, "window"),
        "inner": Opening("inner", "c", "east", 0, "door"),
        "travels": Opening("travels", "b", "south", 1, "window"),
    }
    home.labels["opening:covered"] = "Big window"
    plan = plan_move(home, "b", "c", "west", 0, (3, 3), (-3, 3))
    assert set(plan.lost_openings) == {"covered", "inner"}
    assert list(home.openings) == ["covered", "inner", "travels"]
    assert home.labels == {"opening:covered": "Big window"}
    home.move_space("b", "c", "west", 0, (3, 3), (-3, 3))
    assert list(home.openings) == ["travels"] and not home.labels


@pytest.mark.parametrize("stored", ["b", "c"])
def test_an_open_wall_stays_where_its_two_rooms_still_meet(stored) -> None:
    home = _loop()
    home.spaces["b"] = Space("b", "bedroom", 3, 3, 3, 3)
    home.spaces["c"] = Space("c", "bedroom", 0, 3, 3, 6)
    home.spaces["a"] = Space("a", "bedroom", 3, 0, 6, 3)
    side = "west" if stored == "b" else "east"
    home.set_wall_open(stored, side, [1, 2], True)
    # One cell further along a's wall: b leaves c, so the open cells go.
    home.move_space("b", "a", "south", 1, (3, 3), (4, 3))
    assert not home.openings
    home.move_space("b", "a", "south", 0, (4, 3), (3, 3))
    home.set_wall_open("c", "east", [1, 2], True)
    # Moved to where it stands, the cells toward c stay on their spot.
    home.move_space("b", "a", "south", 0, (3, 3), (3, 3))
    assert sorted(offset for _, _, offset in home.open_cells("c")) == [1, 2]


async def test_the_preview_says_what_a_move_takes_and_changes_nothing(
    hass, entry, hass_ws_client
):
    """A dry run answers refusals too, and the first room moves and reloads."""
    client = await hass_ws_client()
    before = (await _room(await hass_ws_client()))["apartment"]

    async def preview(**request):
        answer = await _command(client, "move_space", dry_run=True, **request)
        return answer["result"]

    hall = {"room_id": "hall", "expected_x": 3, "expected_y": 0}
    cut = await preview(
        **hall, anchor="home", side="south", offset=0, target_x=0, target_y=3
    )
    assert (cut["error"], cut["cut_off"]) == ("room_move_cuts_off", ["kitchen"])
    home = {"room_id": "home", "anchor": "kitchen", "offset": 0, "side": "east"}
    stale = await preview(**home, expected_x=1, expected_y=0, target_x=7, target_y=0)
    assert stale["error"] == "room_moved"
    kitchen = next(room for room in before["spaces"] if room["id"] == "kitchen")
    east = kitchen["x"] + kitchen["width"]
    move = {**home, "expected_x": 0, "expected_y": 0, "target_x": east, "target_y": 0}
    told = await preview(**move)
    assert "error" not in told
    assert told["lost_doors"] == []
    assert _layout((await _room(await hass_ws_client()))["apartment"]) == _layout(
        before
    )

    assert (await _command(client, "move_space", **move))["success"]
    after = (await _room(await hass_ws_client()))["apartment"]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert _layout((await _room(await hass_ws_client()))["apartment"]) == _layout(after)
