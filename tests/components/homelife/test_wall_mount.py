"""Existing wall fixtures retain identity and align with the editor's wall slots."""

import pytest

from custom_components.homelife.apartment import Apartment, Furniture, Opening, Space
from custom_components.homelife.wall_mount import WALL_FIXTURES, remount_fixtures


@pytest.mark.parametrize("kind", sorted(WALL_FIXTURES))
def test_existing_fixture_uses_clear_wall_in_starter_room(kind):
    home = Apartment.starter()
    item = home.furniture["unit"] = Furniture("unit", "home", kind, 50, 50)
    home.bindings["furniture:unit"] = "sensor.test"
    remount_fixtures(home, None)
    assert (item.y, home.rotations[item.id]) == (50, 270)
    assert item.x in (6, 7, 8)
    assert home.bindings["furniture:unit"] == "sensor.test"
    position = item.x, item.y
    remount_fixtures(home, None)
    assert (item.x, item.y) == position


def test_recompute_on_obstruction_and_preserve_a_unit_when_no_wall_remains():
    home = Apartment({"r": Space("r", "bedroom", 0, 0, 1, 1)}, [])
    item = home.furniture["unit"] = Furniture("unit", "r", "doorbell", 50, 0)
    remount_fixtures(home, None)
    assert (item.x, item.y) == (50, 14)
    home.openings["n"] = Opening("n", "r", "north", 0, "window")
    remount_fixtures(home, None)
    assert (item.x, item.y, home.rotations["unit"]) == (86, 14, 90)
    for side in ("west", "east"):
        home.openings[side] = Opening(side, "r", side, 0, "window")
    remount_fixtures(home, None)
    assert (item.x, item.y, home.rotations["unit"]) == (86, 14, 90)


def test_wall_fixtures_avoid_each_other_and_lamp():
    home = Apartment.starter(minimal=True)
    for name in ("a", "b"):
        home.furniture[name] = Furniture(name, "home", "smart_panel", 50, 10)
    lamp = Furniture("lamp", "home", "lamp", 50, 10)
    remount_fixtures(home, lamp)
    for item in home.furniture.values():
        assert item.y == 7
        assert abs(item.x - 50) >= 11
    assert abs(home.furniture["a"].x - home.furniture["b"].x) >= 14


def test_shrinking_a_room_remounts_before_checking_wall_clearance():
    home = Apartment({"r": Space("r", "bedroom", 0, 0, 4, 4)}, [])
    item = home.furniture["ac"] = Furniture("ac", "r", "wall_air_conditioner", 50, 6)
    home.resize_space("r", 4, 3)
    assert (item.x, item.y) == (50, 8)


async def test_restore_mounts_an_existing_thermometer_and_keeps_its_link(hass, entry):
    runtime = entry.runtime_data
    saved = runtime._storage_data()
    saved["apartment"]["furniture"].append(
        {"id": "gauge", "room_id": "home", "kind": "thermometer", "x": 50, "y": 50}
    )
    saved["apartment"]["bindings"]["furniture:gauge"] = "sensor.room_temperature"
    runtime._restore_world(saved, 100.0)
    gauge = runtime.apartment.furniture["gauge"]
    assert (gauge.x, gauge.y, runtime.apartment.rotations["gauge"]) == (7, 50, 270)
    assert runtime.apartment.bindings["furniture:gauge"] == "sensor.room_temperature"
