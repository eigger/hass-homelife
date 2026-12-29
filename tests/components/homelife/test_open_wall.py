"""Walls taken away between two rooms (SPACE-05b)."""

import pytest
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife.apartment import (
    Apartment,
    Door,
    Furniture,
    Opening,
    Space,
)
from custom_components.homelife.connections import connections
from custom_components.homelife.event_sites import door_points

from .helpers import _command, _layout, _room


def _home(**kwargs) -> Apartment:
    """Two 5×5 rooms side by side with a door between them."""
    return Apartment(
        spaces={
            "home": Space("home", "bedroom", 0, 0, 5, 5),
            "b": Space("b", "bedroom", 5, 0, 5, 5),
        },
        doors=[Door(("home", "b"), 5, 2.5, "vertical", "oak")],
        **kwargs,
    )


def _open(home: Apartment) -> list[int]:
    return sorted(offset for _, _, offset in home.open_cells("home"))


@pytest.mark.parametrize("offsets", [[0], [2], [1, 2, 3], [0, 1, 2, 3, 4]])
@pytest.mark.parametrize("stored", ["home", "b"])
def test_both_rooms_see_every_open_cell(offsets, stored) -> None:
    home = _home()
    side = "east" if stored == "home" else "west"
    assert home.set_wall_open(stored, side, offsets, True)
    assert _open(home) == offsets
    assert [offset for _, _, offset in home.open_cells("b")] == offsets
    expected = {(5, offset + 0.5) for offset in offsets}
    for room_id in ("home", "b"):
        links = [link for link in connections(home, room_id) if link.via == "open"]
        assert {(link.x, link.y) for link in links} == expected
        # Nothing is put down in an open cell, on either side of it.
        space = home.spaces[room_id]
        clear = {(x + space.x, y + space.y) for x, y in door_points(home, space)}
        assert expected <= clear
    # A door gives way only where the wall under it goes.
    assert bool(home.doors) == (2 not in offsets)
    # Opening again, or from the other side, changes nothing.
    other = "west" if side == "east" else "east"
    assert not home.set_wall_open(
        "b" if stored == "home" else "home", other, offsets, True
    )
    assert len(home.openings) == len(offsets)


@pytest.mark.parametrize("offsets", [[0], [1, 2, 3], [0, 1, 2, 3, 4]])
def test_standing_the_wall_up_again_keeps_the_rooms_joined(offsets) -> None:
    home = _home()
    home.doors = []
    home.set_wall_open("home", "east", offsets, True)
    plan = home.plan_wall_open("b", "west", offsets, False)
    assert len(plan.added_doors) == 1
    assert home.doors == []  # The preview changed nothing.
    home.set_wall_open("b", "west", offsets, False)
    middle = offsets[(len(offsets) - 1) // 2]
    assert [(d.x, d.y, d.axis) for d in home.doors] == [(5, middle + 0.5, "vertical")]
    assert not home.openings


def test_no_door_is_added_while_another_way_remains() -> None:
    home = _home()
    home.set_wall_open("home", "east", [0, 1], True)
    home.set_wall_open("home", "east", [0], False)
    assert len(home.doors) == 1
    assert _open(home) == [1]
    # The last open cell gone, the door at offset 2 still joins the rooms.
    home.set_wall_open("home", "east", [1], False)
    assert len(home.doors) == 1 and not home.openings


def test_outer_walls_and_the_yard_are_refused_without_a_change() -> None:
    home = _home()
    home.spaces["yard"] = Space("yard", "yard", 0, 5, 5, 3)
    before = home.dump()
    for room_id, side, offsets in (
        ("home", "north", [0]),
        ("home", "south", [0]),
        ("yard", "north", [0]),
        ("home", "east", [0, 7]),
        ("home", "east", []),
    ):
        with pytest.raises(HomeAssistantError):
            home.set_wall_open(room_id, side, offsets, True)
    assert home.dump() == before


def test_an_open_cell_is_not_an_opening_to_handle() -> None:
    home = _home()
    home.set_wall_open("home", "east", [0], True)
    (opening_id,) = home.openings
    for act in (
        lambda: home.remove_opening(opening_id),
        lambda: home.move_opening(opening_id, "home", "east", 1),
        lambda: home.set_opening_finish(opening_id, "oak"),
        lambda: home.set_binding("opening", opening_id, "binary_sensor.door"),
        lambda: home.rename_object("opening", opening_id, "Arch"),
        lambda: home.add_opening("home", "east", 1, "open"),
        lambda: home.add_opening("home", "east", 0, "door"),
    ):
        with pytest.raises(HomeAssistantError):
            act()


def test_a_wall_fixture_moves_to_a_wall_that_stands() -> None:
    home = _home()
    home.furniture["t"] = Furniture("t", "home", "thermostat", 97, 50)
    home.rotations["t"] = 90
    home.set_wall_open("home", "east", [1, 2, 3], True)
    item = home.furniture["t"]
    assert home.rotations.get("t", 0) != 90 or not 20 <= item.y <= 80


def test_a_wall_fixture_with_nowhere_to_go_stops_the_opening() -> None:
    home = Apartment(
        spaces={
            "home": Space("home", "hallway", 0, 0, 1, 1),
            "b": Space("b", "bedroom", 1, 0, 3, 3),
            "c": Space("c", "bedroom", 0, 1, 3, 3),
        },
        doors=[Door(("home", "c"), 0.5, 1, "horizontal")],
    )
    # West is the one wall left once the east side is gone, and a door takes it.
    home.openings["w"] = Opening("w", "home", "west", 0, "window")
    home.openings["n"] = Opening("n", "home", "north", 0, "window")
    home.furniture["t"] = Furniture("t", "home", "thermometer", 80, 50)
    home.rotations["t"] = 90
    before = home.dump()
    assert home.plan_wall_open("home", "east", [0], True).blocked == ("t",)
    with pytest.raises(HomeAssistantError, match="fixtures_block_wall"):
        home.set_wall_open("home", "east", [0], True)
    assert home.dump() == before


def test_resizing_keeps_only_the_cells_that_still_touch() -> None:
    home = _home()
    home.set_wall_open("home", "east", [0, 1, 2, 3, 4], True)
    home.resize_space("b", 5, 3, sides=["south"])
    assert _open(home) == [0, 1, 2]
    # Grown back, the wall that came back stays a wall.
    home.resize_space("b", 5, 5, sides=["south"])
    assert _open(home) == [0, 1, 2]


def test_resizing_an_open_room_moves_cells_with_the_plan() -> None:
    home = _home()
    home.set_wall_open("b", "west", [3, 4], True)
    home.resize_space("b", 5, 7, sides=["north"])
    assert _open(home) == [3, 4]
    with pytest.raises(HomeAssistantError, match="door_disconnects"):
        home.doors = []
        home.resize_space("b", 5, 2, sides=["south"])


@pytest.mark.parametrize("stored", ["home", "b"])
def test_a_room_joined_only_by_an_open_wall_moves_and_goes(stored) -> None:
    home = _home()
    side = "east" if stored == "home" else "west"
    home.set_wall_open(stored, side, [0, 1, 2, 3, 4], True)
    assert home.doors == []
    home.move_space("b", "home", "south", 0, (5, 0), (0, 5))
    # The open wall stays behind and a door joins them again.
    assert not home.openings
    assert [(d.rooms, d.axis) for d in home.doors] == [(("home", "b"), "horizontal")]
    home.set_wall_open("home", "south", [0, 1, 2, 3, 4], True)
    home.remove_space("b")
    assert list(home.spaces) == ["home"] and not home.openings


def test_moving_a_room_along_its_wall_leaves_no_cell_open() -> None:
    home = _home()
    home.spaces["c"] = Space("c", "bedroom", 0, 5, 5, 3)
    home.doors.append(Door(("home", "c"), 2.5, 5, "horizontal"))
    home.set_wall_open("b", "west", [0, 1, 2, 3, 4], True)
    home.set_wall_open("home", "south", [0], True)
    home.doors = [door for door in home.doors if "c" not in door.rooms]
    home.move_space("b", "home", "east", 2, (5, 0), (5, 2))
    # The other room's open cell is left as it is.
    assert [(o.room_id, o.side) for o in home.openings.values()] == [("home", "south")]


def test_a_room_between_two_rooms_is_not_moved_or_removed() -> None:
    home = _home()
    home.spaces["c"] = Space("c", "bedroom", 10, 0, 3, 3)
    home.doors = []
    home.openings["o"] = Opening("o", "home", "east", 0, "open")
    home.openings["p"] = Opening("p", "b", "east", 0, "open")
    with pytest.raises(HomeAssistantError, match="room_connects_spaces"):
        home.remove_space("b")
    with pytest.raises(HomeAssistantError, match="room_connects_spaces"):
        home.move_space("b", "home", "south", 0, (5, 0), (0, 5))
    home.remove_space("c")


def test_restore_keeps_open_cells_in_the_records_there_already_are() -> None:
    home = _home()
    home.set_wall_open("home", "east", [0, 1], True)
    data = home.dump()
    assert Apartment.restore(data).dump() == data
    # A home without open cells is saved as before: nothing new in any record.
    assert {key for item in data["openings"] for key in item} == {
        "id",
        "room_id",
        "side",
        "offset",
        "kind",
    }


async def test_the_command_previews_applies_and_is_undone(
    hass, entry, hass_ws_client
) -> None:
    client = await hass_ws_client(hass)
    await _room(client)
    apartment = entry.runtime_data.apartment
    for item_id in list(apartment.furniture):
        del apartment.furniture[item_id]
    before = _layout(apartment.dump())
    args = {"room_id": "home", "side": "east", "offsets": [1, 2], "open": True}

    result = (await _command(client, "set_wall_open", **args, dry_run=True))["result"]
    assert result["error"] is None and result["removed_doors"]
    assert _layout(apartment.dump()) == before

    done = await _command(client, "set_wall_open", **args)
    assert done["success"]
    after = _layout(apartment.dump())
    assert [o.kind for o in apartment.openings.values()].count("open") == 2
    again = await _command(client, "set_wall_open", **args)
    assert again["success"] and not again["result"]

    history_id = done["result"]["history_id"]
    for direction, expected in (("undo", before), ("redo", after)):
        assert (
            await _command(
                client,
                "apply_layout_history",
                history_id=history_id,
                direction=direction,
            )
        )["success"]
        assert _layout(apartment.dump()) == expected

    listed = entry.runtime_data.snapshot(0)
    assert "open" not in listed["apartment"]["opening_kinds"]
    refused = await _command(
        client, "add_opening", room_id="home", side="east", offset=0, kind="open"
    )
    assert not refused["success"]
