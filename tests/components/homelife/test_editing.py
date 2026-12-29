"""Exercise floor-plan, furniture, opening, finish and entity editing."""

import pytest
from homeassistant.const import STATE_ON
from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife.apartment import Furniture
from custom_components.homelife.yard import YARD_ONLY

from .helpers import LIGHT, _command, _layout, _room, _set_state


def test_room_resize_cannot_push_rotated_furniture_into_walls():
    """Keep the room and furniture intact when the rotated footprint won't fit."""
    from custom_components.homelife.apartment import Apartment

    apartment = Apartment.starter(minimal=True)
    bed = apartment.add_furniture("home", "bed", 50, 50, rotation=90)
    with pytest.raises(HomeAssistantError, match="furniture_blocks_resize"):
        apartment.resize_space("home", 1, 3)
    assert apartment.spaces["home"].width == 3
    assert apartment.rotations[bed.id] == 90
    # Where the bed stands, two cells would cut through it.
    with pytest.raises(HomeAssistantError, match="furniture_blocks_resize"):
        apartment.resize_space("home", 2, 3)
    bed.x = 30
    apartment.resize_space("home", 2, 3)
    assert apartment.spaces["home"].width == 2
    assert bed.x == 45


async def test_remove_fixture_and_end_room(hass, entry, hass_ws_client):
    """Deletes persist and connected rooms and the simulation bedroom are protected."""
    client = await hass_ws_client()
    assert (await _command(client, "remove_space", room_id="hall"))["error"][
        "message"
    ] == "room_connects_spaces"
    assert not (await _command(client, "remove_space", room_id="home"))["success"]
    fixture = await _command(client, "add_fixture", room_id="home", x=35, y=20)
    fixture_id = fixture["result"]["light_id"]
    assert (await _command(client, "remove_fixture", light_id=fixture_id))["success"]
    fixture = await _command(client, "add_fixture", room_id="kitchen", x=65, y=55)
    assert fixture["success"]
    assert (await _command(client, "remove_space", room_id="kitchen"))["success"]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["lights"] == []
    assert [space["id"] for space in apartment["spaces"]] == ["home", "hall"]
    assert [door["rooms"] for door in apartment["doors"]] == [["home", "hall"]]


async def test_connected_plan_and_movable_ceiling_light(hass, entry, hass_ws_client):
    """Room geometry and ceiling fixtures survive a config-entry reload."""
    client = await hass_ws_client()
    result = await _command(
        client, "add_space", anchor="hall", kind="living", side="north"
    )
    assert result["success"]
    living = result["result"]["room_id"]
    bathroom = await _command(
        client, "add_space", anchor=living, kind="bathroom", side="east"
    )
    assert bathroom["success"]
    collision = await _command(
        client, "add_space", anchor="hall", kind="bathroom", side="east"
    )
    assert collision["error"]["message"] == "room_overlap"

    light = await _command(client, "add_fixture", room_id=living, x=45, y=35)
    assert light["success"]
    light_id = light["result"]["light_id"]
    assert not (await _command(client, "move_fixture", light_id=light_id, x=0, y=50))[
        "success"
    ]
    assert (await _command(client, "move_fixture", light_id=light_id, x=65, y=40))[
        "success"
    ]
    assert (
        await _command(
            client, "set_fixture", light_id=light_id, entity_id=None, on=True
        )
    )["success"]

    before = await _room(client)
    await client.close()
    apartment = before["apartment"]
    assert apartment["theme"] == "korean-apartment"
    assert {space["kind"] for space in apartment["spaces"]} == {
        "bedroom",
        "hallway",
        "kitchen",
        "living",
        "bathroom",
    }
    assert apartment["doors"][-1]["rooms"] == [living, bathroom["result"]["room_id"]]
    assert apartment["lights"] == [
        {
            "id": light_id,
            "room_id": living,
            "x": 65,
            "y": 40,
            "state": STATE_ON,
            "name": None,
            "brightness": None,
            "rgb_color": None,
            "on": True,
            "entity_id": None,
        }
    ]
    assert [space["lit"] for space in apartment["spaces"] if space["id"] == living] == [
        True
    ]

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    restored = await _room(await hass_ws_client())
    assert _layout(restored["apartment"]) == _layout(apartment)


async def test_move_end_room_keeps_light_and_centers_door(hass, entry, hass_ws_client):
    """The room, fixtures and one real doorway move together across a reload."""
    client = await hass_ws_client()
    assert (await _command(client, "rename_space", room_id="kitchen", name="Galley"))[
        "success"
    ]
    created = await _command(
        client, "add_fixture", room_id="kitchen", x=65, y=35, entity_id=LIGHT
    )
    before = (await _room(await hass_ws_client()))["apartment"]
    request = {"room_id": "kitchen", "anchor": "hall", "expected_x": 4, "expected_y": 0}
    for side, offset, error in (
        ("south", 1, "invalid_room_offset"),
        ("west", 0, "room_overlap"),
    ):
        failed = await _command(
            client,
            "move_space",
            **request,
            side=side,
            offset=offset,
            target_x=2,
            target_y=3,
        )
        assert failed["error"]["message"] == error
    blocked = await _command(
        client,
        "move_space",
        room_id="hall",
        anchor="home",
        side="south",
        offset=0,
        expected_x=3,
        expected_y=0,
        target_x=0,
        target_y=3,
    )
    assert blocked["error"]["message"] == "room_connects_spaces"
    assert _layout((await _room(await hass_ws_client()))["apartment"]) == _layout(
        before
    )

    shifted_anchor = await _command(
        client, "move_space", **request, side="south", offset=-1, target_x=3, target_y=3
    )
    assert shifted_anchor["error"]["message"] == "room_moved"
    moved = await _command(
        client, "move_space", **request, side="south", offset=-1, target_x=2, target_y=3
    )
    assert moved["success"]
    after = (await _room(await hass_ws_client()))["apartment"]
    kitchen = next(room for room in after["spaces"] if room["id"] == "kitchen")
    assert (kitchen["name"], kitchen["x"], kitchen["y"]) == ("Galley", 2, 3)
    assert after["doors"][-1] == {
        "rooms": ["hall", "kitchen"],
        "x": 3.5,
        "y": 3,
        "axis": "horizontal",
    }
    assert after["lights"] == before["lights"]
    assert after["lights"][0]["id"] == created["result"]["light_id"]
    stale = await _command(
        client, "move_space", **request, side="east", offset=0, target_x=4, target_y=0
    )
    assert stale["error"]["message"] == "room_moved"

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert _layout((await _room(await hass_ws_client()))["apartment"]) == _layout(after)


async def test_chair_placement_and_removal_persist_before_light_setup(
    hass, entry, hass_ws_client
):
    """The starter chair is ordinary furniture and needs no light setup."""
    client = await hass_ws_client()

    def chairs(room):
        return [i for i in room["apartment"]["furniture"] if i["kind"] == "chair"]

    assert [i["id"] for i in chairs(await _room(await hass_ws_client()))] == [
        "starter_chair"
    ]
    assert (await _command(client, "remove_furniture", item_id="starter_chair"))[
        "success"
    ]
    assert chairs(await _room(await hass_ws_client())) == []

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client()
    assert chairs(await _room(await hass_ws_client())) == []
    added = await _command(
        client, "add_furniture", room_id="home", kind="chair", x=64, y=76
    )
    assert added["success"]
    assert [
        (i["id"], i["x"], i["y"]) for i in chairs(await _room(await hass_ws_client()))
    ] == [(added["result"]["item_id"], 64, 76)]


async def test_free_furniture_placement_survives_reload(hass, entry, hass_ws_client):
    """All objects use room coordinates and old moves cannot overwrite a new one."""
    client = await hass_ws_client()
    initial = (await _room(await hass_ws_client()))["apartment"]["furniture"]
    chair = next(item for item in initial if item["id"] == "starter_chair")
    overlapping = await _command(
        client,
        "move_furniture",
        item_id=chair["id"],
        expected_x=chair["x"],
        expected_y=chair["y"],
        x=76,
        y=65,
    )
    assert overlapping["error"]["message"] == "furniture_overlaps"
    move = {
        "item_id": chair["id"],
        "expected_x": chair["x"],
        "expected_y": chair["y"],
        "x": 55,
        "y": 75,
    }
    assert (await _command(client, "move_furniture", **move))["success"]
    stale = await _command(client, "move_furniture", **(move | {"x": 67}))
    assert stale["error"]["message"] == "furniture_moved"
    stale_room = await _command(
        client,
        "move_furniture",
        item_id=chair["id"],
        expected_x=55,
        expected_y=75,
        expected_room_id="kitchen",
        x=67,
        y=65,
    )
    assert stale_room["error"]["message"] == "furniture_moved"

    invalid = await _command(
        client, "add_furniture", room_id="home", kind="bed", x=50, y=10
    )
    assert invalid["error"]["message"] == "furniture_outside_room"
    bed = await _command(
        client, "add_furniture", room_id="home", kind="bed", x=20, y=50
    )
    table = await _command(
        client, "add_furniture", room_id="kitchen", kind="table", x=45, y=35
    )
    assert bed["success"] and table["success"]
    # Move placed table across rooms into home
    assert (
        await _command(
            client,
            "move_furniture",
            item_id=table["result"]["item_id"],
            room_id="home",
            expected_x=45,
            expected_y=35,
            x=50,
            y=45,
        )
    )["success"]
    saved = await _room(await hass_ws_client())
    by_id = {item["id"]: item for item in saved["apartment"]["furniture"]}
    assert (by_id["starter_chair"]["x"], by_id["starter_chair"]["y"]) == (55, 75)
    assert by_id[bed["result"]["item_id"]] | {"kind": "bed"} == {
        "id": bed["result"]["item_id"],
        "room_id": "home",
        "kind": "bed",
        "x": 20,
        "y": 50,
    }
    assert by_id[table["result"]["item_id"]] == {
        "id": table["result"]["item_id"],
        "room_id": "home",
        "kind": "table",
        "x": 50,
        "y": 45,
    }

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    restored = await _room(await hass_ws_client())
    assert restored["apartment"]["furniture"] == saved["apartment"]["furniture"]

    client = await hass_ws_client()
    assert (
        await _command(client, "remove_furniture", item_id=bed["result"]["item_id"])
    )["success"]
    assert (await _command(client, "remove_space", room_id="kitchen"))["success"]
    after = (await _room(await hass_ws_client()))["apartment"]["furniture"]
    assert all(item["room_id"] != "kitchen" for item in after)
    assert bed["result"]["item_id"] not in {item["id"] for item in after}


async def test_starter_objects_and_openings_can_be_cleared_and_placed(
    hass, entry, hass_ws_client
):
    """Starter objects, appliances, windows and doors can all be placed or deleted."""
    client = await hass_ws_client()
    initial = (await _room(await hass_ws_client()))["apartment"]
    assert "fridge" in {item["kind"] for item in initial["furniture"]}
    assert "window" in {op["kind"] for op in initial["openings"]}

    # Delete all starter objects and openings; structural doors stay
    for item in initial["furniture"]:
        assert (await _command(client, "remove_furniture", item_id=item["id"]))[
            "success"
        ]
    for op in initial["openings"]:
        assert (await _command(client, "remove_opening", opening_id=op["id"]))[
            "success"
        ]
    # Structural doors keep the home connected, so none of the starter ones can go.
    for door in initial["doors"]:
        blocked = await _command(
            client, "remove_door", x=door["x"], y=door["y"], axis=door["axis"]
        )
        assert blocked["error"]["message"] == "door_disconnects"

    # Place an appliance + a window + an interior shared-wall door, rejecting invalid cells
    tv = await _command(client, "add_furniture", room_id="home", kind="tv", x=50, y=50)
    assert tv["success"]
    bad_win = await _command(
        client, "add_opening", room_id="home", side="east", offset=0, kind="window"
    )
    assert bad_win["error"]["message"] == "invalid_opening"
    bad_door = await _command(
        client, "add_opening", room_id="home", side="north", offset=0, kind="door"
    )
    assert bad_door["error"]["message"] == "invalid_opening"
    win = await _command(
        client, "add_opening", room_id="home", side="north", offset=0, kind="window"
    )
    assert win["success"]
    dup = await _command(
        client, "add_opening", room_id="home", side="north", offset=0, kind="patio_door"
    )
    assert dup["error"]["message"] == "opening_occupied"
    interior = await _command(
        client, "add_opening", room_id="home", side="east", offset=1, kind="door"
    )
    assert interior["success"]

    # Adding a room on top of an exterior window prunes that window cleanly
    attached = await _command(
        client, "add_space", anchor="home", kind="living", side="north"
    )
    assert attached["success"]
    snapshot = (await _room(await hass_ws_client()))["apartment"]
    assert snapshot["openings"] == [
        {
            "id": interior["result"]["opening_id"],
            "room_id": "home",
            "side": "east",
            "offset": 1,
            "kind": "door",
        }
    ]
    assert len(snapshot["doors"]) == 3

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    reloaded = (await _room(await hass_ws_client()))["apartment"]
    assert reloaded["furniture"] == [
        {
            "id": tv["result"]["item_id"],
            "room_id": "home",
            "kind": "tv",
            "x": 50,
            "y": 50,
        }
    ]
    assert reloaded["openings"] == snapshot["openings"]


async def test_custom_room_size_and_resize_survives_reload(hass, entry, hass_ws_client):
    """Custom room sizes on add and resizing existing rooms validate and persist."""
    client = await hass_ws_client()
    custom = await _command(
        client,
        "add_space",
        anchor="home",
        kind="living",
        side="south",
        width=4,
        height=2,
    )
    assert custom["success"]
    living_id = custom["result"]["room_id"]
    # Furniture in the part cut off would refuse the shrink; this is about sizes.
    entry.runtime_data.apartment.furniture.clear()

    # Expand home to 4x4 (anchors westward/southward cleanly while preserving doors)
    assert (await _command(client, "resize_space", room_id="home", width=4, height=4))[
        "success"
    ]
    # Shrink home to 2x3 while preserving its shared door with hallway
    assert (await _command(client, "resize_space", room_id="home", width=2, height=3))[
        "success"
    ]
    # Overlapping resize of hallway between home and kitchen is rejected
    overlap = await _command(client, "resize_space", room_id="hall", width=2, height=3)
    assert overlap["error"]["message"] == "room_overlap"

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    reloaded = (await _room(await hass_ws_client()))["apartment"]["spaces"]
    by_id = {space["id"]: space for space in reloaded}
    assert (by_id[living_id]["width"], by_id[living_id]["height"]) == (4, 2)
    assert (by_id["home"]["width"], by_id["home"]["height"]) == (2, 3)


async def test_room_size_allows_up_to_twenty_cells(hass, entry, hass_ws_client):
    """Rooms can be added and resized up to 20x20 cells, but not beyond."""
    client = await hass_ws_client()
    largest = await _command(
        client,
        "add_space",
        anchor="home",
        kind="living",
        side="south",
        width=20,
        height=20,
    )
    assert largest["success"]
    room_id = largest["result"]["room_id"]
    too_wide = await _command(
        client,
        "add_space",
        anchor="home",
        kind="living",
        side="north",
        width=21,
        height=2,
    )
    assert not too_wide["success"]
    assert (
        await _command(client, "resize_space", room_id=room_id, width=9, height=20)
    )["success"]
    assert not (
        await _command(client, "resize_space", room_id=room_id, width=20, height=21)
    )["success"]


async def test_room_name_persists_and_room_can_be_deleted(hass, entry, hass_ws_client):
    """Create, rename, reload, find and remove a room through the admin API."""
    client = await hass_ws_client()
    created = await _command(
        client, "add_space", anchor="hall", kind="living", side="north"
    )
    room_id = created["result"]["room_id"]
    assert (await _command(client, "rename_space", room_id=room_id, name="  Study  "))[
        "success"
    ]
    assert not (await _command(client, "rename_space", room_id=room_id, name="  "))[
        "success"
    ]
    assert not (await _command(client, "rename_space", room_id=room_id, name="x" * 61))[
        "success"
    ]
    await client.close()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client()
    spaces = (await _room(client))["apartment"]["spaces"]
    assert next(space for space in spaces if space["id"] == room_id)["name"] == "Study"
    await client.close()
    client = await hass_ws_client()
    assert (await _command(client, "remove_space", room_id=room_id))["success"]
    assert all(
        space["id"] != room_id
        for space in (await _room(await hass_ws_client()))["apartment"]["spaces"]
    )


async def test_weather_source_is_validated_saved_and_reset(hass, entry, hass_ws_client):
    """Weather preferences can be shared by panels and reset to automatic."""
    source = "weather.home"
    hass.states.async_set(
        source, "rainy", {"temperature": 13, "temperature_unit": "°C"}
    )
    client = await hass_ws_client()
    assert (await _command(client, "set_weather_source", entity_id=LIGHT))["error"][
        "message"
    ] == "invalid_weather"
    assert (await _command(client, "set_weather_source", entity_id="weather.missing"))[
        "error"
    ]["message"] == "invalid_weather"
    watcher = await hass_ws_client()
    before = await _room(watcher)
    assert before["weather_entity_id"] is None
    assert (await _command(client, "set_weather_source", entity_id=source))["success"]
    after = (await watcher.receive_json())["event"]
    assert after["weather_entity_id"] == source
    assert _layout(after["apartment"]) == _layout(before["apartment"])

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client()
    assert (await _room(await hass_ws_client()))["weather_entity_id"] == source
    assert (await _command(client, "set_weather_source", entity_id=None))["success"]
    assert (await _room(await hass_ws_client()))["weather_entity_id"] is None


async def test_fixture_appearance_updates_and_stale_move(hass, entry, hass_ws_client):
    """Reflect light attributes and reject moves based on an outdated position."""
    client = await hass_ws_client()
    result = await _command(
        client, "add_fixture", room_id="home", x=30, y=40, entity_id=LIGHT
    )
    light_id = result["result"]["light_id"]
    watcher = await hass_ws_client()
    await _room(watcher)
    hass.states.async_set(
        LIGHT, STATE_ON, {"brightness": 128, "rgb_color": (20, 90, 210)}
    )
    await hass.async_block_till_done()
    light = (await watcher.receive_json())["event"]["apartment"]["lights"][0]
    assert light["brightness"] == 128
    assert light["rgb_color"] == [20, 90, 210]
    hass.states.async_set(
        LIGHT, STATE_ON, {"brightness": 128, "color_temp_kelvin": 3200}
    )
    await hass.async_block_till_done()
    light = (await watcher.receive_json())["event"]["apartment"]["lights"][0]
    assert light["color_temp_kelvin"] == 3200
    assert light["rgb_color"] is None
    hass.states.async_set(
        LIGHT, STATE_ON, {"brightness": 40, "rgb_color": (240, 30, 10)}
    )
    await hass.async_block_till_done()
    light = (await watcher.receive_json())["event"]["apartment"]["lights"][0]
    assert (light["brightness"], light["rgb_color"]) == (40, [240, 30, 10])
    hass.states.async_set(
        LIGHT,
        STATE_ON,
        {"brightness": 999, "rgb_color": (1, 2, 999), "color_temp_kelvin": -1},
    )
    await hass.async_block_till_done()
    light = (await watcher.receive_json())["event"]["apartment"]["lights"][0]
    assert light["brightness"] is None and light["rgb_color"] is None
    assert "color_temp_kelvin" not in light
    assert (
        await _command(
            client,
            "move_fixture",
            light_id=light_id,
            x=60,
            y=70,
            expected_x=30,
            expected_y=40,
        )
    )["success"]
    stale = await _command(
        client,
        "move_fixture",
        light_id=light_id,
        x=20,
        y=20,
        expected_x=30,
        expected_y=40,
    )
    assert stale["error"]["message"] == "fixture_moved"
    fixture = entry.runtime_data.apartment.lights[light_id]
    assert (fixture.x, fixture.y) == (60, 70)


async def test_move_opening_and_door_survives_reload(hass, entry, hass_ws_client):
    """Windows, exterior doors and structural interior doors can move between valid wall cells."""
    client = await hass_ws_client()
    initial = (await _room(await hass_ws_client()))["apartment"]
    win = next(op for op in initial["openings"] if op["id"] == "starter_win_bed_n")
    assert win["side"] == "north" and win["offset"] == 1

    # Outer window cannot move onto a shared wall or an occupied cell
    invalid = await _command(
        client,
        "move_opening",
        opening_id=win["id"],
        room_id="home",
        side="east",
        offset=0,
    )
    assert invalid["error"]["message"] == "invalid_opening"
    occupied = await _command(
        client,
        "move_opening",
        opening_id=win["id"],
        room_id="home",
        side="west",
        offset=0,
    )
    assert occupied["error"]["message"] == "opening_occupied"

    # Move window to south wall of bedroom
    assert (
        await _command(
            client,
            "move_opening",
            opening_id=win["id"],
            room_id="home",
            side="south",
            offset=1,
        )
    )["success"]

    # Move structural shared door between home and hall to top shared cell
    bed_hall_door = next(
        d for d in initial["doors"] if set(d["rooms"]) == {"home", "hall"}
    )
    bad_door = await _command(
        client,
        "move_door",
        x=bed_hall_door["x"],
        y=bed_hall_door["y"],
        axis=bed_hall_door["axis"],
        room_id="home",
        side="south",
        offset=0,
    )
    assert bad_door["error"]["message"] == "invalid_opening"
    moved_door = await _command(
        client,
        "move_door",
        x=bed_hall_door["x"],
        y=bed_hall_door["y"],
        axis=bed_hall_door["axis"],
        room_id="home",
        side="east",
        offset=0,
    )
    assert moved_door["success"]
    # Beside the door itself, the record that undoes the move.
    assert moved_door["result"].pop("history_id")
    assert moved_door["result"] == {
        "rooms": ["home", "hall"],
        "x": 3.0,
        "y": 0.5,
        "axis": "vertical",
    }

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    reloaded = (await _room(await hass_ws_client()))["apartment"]
    moved_win = next(op for op in reloaded["openings"] if op["id"] == win["id"])
    assert (moved_win["room_id"], moved_win["side"], moved_win["offset"]) == (
        "home",
        "south",
        1,
    )
    assert any(
        d["axis"] == "vertical" and d["x"] == 3.0 and d["y"] == 0.5
        for d in reloaded["doors"]
    )


async def test_move_fixture_across_rooms_and_lamp_edit(hass, entry, hass_ws_client):
    """Ceiling lights and the bedroom desk lamp can move across rooms or be removed."""
    client = await hass_ws_client()
    created = await _command(
        client, "add_fixture", room_id="kitchen", x=40, y=40, entity_id=LIGHT
    )
    light_id = created["result"]["light_id"]
    # Moving into home when duplicate already exists in home is rejected
    other = await _command(
        client, "add_fixture", room_id="home", x=25, y=25, entity_id=LIGHT
    )
    assert other["success"]
    dup_move = await _command(
        client,
        "move_fixture",
        light_id=light_id,
        room_id="home",
        x=70,
        y=70,
        expected_x=40,
        expected_y=40,
    )
    assert dup_move["error"]["message"] == "duplicate_room_light"

    # Remove the duplicate in home, then move kitchen fixture into home
    assert (
        await _command(client, "remove_fixture", light_id=other["result"]["light_id"])
    )["success"]
    assert (
        await _command(
            client,
            "move_fixture",
            light_id=light_id,
            room_id="home",
            x=70,
            y=70,
            expected_x=40,
            expected_y=40,
        )
    )["success"]
    await _set_state(hass, STATE_ON)
    assert "home" in entry.runtime_data._lit_rooms()

    # Move desk lamp to hall, verify persistence, then remove it
    assert (await _command(client, "bind", entity_id=LIGHT))["success"]
    overlapping_lamp = await _command(client, "move_lamp", room_id="hall", x=35, y=36)
    assert overlapping_lamp["error"]["message"] == "furniture_overlaps"
    assert (await _command(client, "move_lamp", room_id="hall", x=55, y=45))["success"]
    overlapping_plant = await _command(
        client, "add_furniture", room_id="hall", kind="plant", x=55, y=45
    )
    assert overlapping_plant["error"]["message"] == "furniture_overlaps"
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    room = await _room(await hass_ws_client())
    assert room["lamp"]["room_id"] == "hall"
    assert room["lamp"]["position"] == [55, 45]
    assert room["lamp"]["hidden"] is False
    moved_fixture = next(
        item for item in room["apartment"]["lights"] if item["id"] == light_id
    )
    assert (moved_fixture["room_id"], moved_fixture["x"], moved_fixture["y"]) == (
        "home",
        70,
        70,
    )

    client = await hass_ws_client()
    assert (await _command(client, "remove_lamp"))["success"]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    after_remove = await _room(await hass_ws_client())
    assert after_remove["lamp"]["hidden"] is True
    assert after_remove["lamp"]["entity_id"] is None


async def test_object_entity_and_sensor_linking(hass, entry, hass_ws_client):
    """Objects and openings can link HA sensors/devices, reflect live updates, toggle and prune."""
    sensor = "sensor.living_temp"
    cover = "cover.bedroom_blind"
    hass.states.async_set(
        sensor,
        "23.4",
        {
            "friendly_name": "Living Temp",
            "unit_of_measurement": "°C",
            "device_class": "temperature",
        },
    )
    hass.states.async_set(cover, "closed", {"friendly_name": "Bedroom Blind"})
    cover_calls = []

    @callback
    def handle_cover(call):
        cover_calls.append(call.service)
        hass.states.async_set(
            cover,
            "open" if call.service == "open_cover" else "closed",
            {"friendly_name": "Bedroom Blind"},
            context=call.context,
        )

    hass.services.async_register("cover", "open_cover", handle_cover)
    hass.services.async_register("cover", "close_cover", handle_cover)

    client = await hass_ws_client()
    all_entities = (await _command(client, "entities"))["result"]
    assert {item["entity_id"] for item in all_entities} >= {LIGHT, sensor, cover}
    only_sensors = (await _command(client, "entities", domain="sensor"))["result"]
    assert [item["entity_id"] for item in only_sensors] == [sensor]

    # Bind temperature sensor to kitchen console/fridge or starter_bed, and cover to window
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_fridge",
            entity_id=sensor,
        )
    )["success"]
    assert (
        await _command(
            client,
            "bind_object",
            target_type="opening",
            target_id="starter_win_bed_n",
            entity_id=cover,
        )
    )["success"]
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_fridge",
            entity_id="person.alice",
        )
    )["error"]["message"] == "invalid_entity"

    watcher = await hass_ws_client()
    snap = (await _room(watcher))["apartment"]
    assert snap["bindings"]["furniture:starter_fridge"]["state"] == "23.4"
    assert snap["bindings"]["furniture:starter_fridge"]["unit"] == "°C"
    assert snap["bindings"]["opening:starter_win_bed_n"]["state"] == "closed"

    # Sensor state changes stream immediately without reload
    hass.states.async_set(
        sensor,
        "24.1",
        {
            "friendly_name": "Living Temp",
            "unit_of_measurement": "°C",
            "device_class": "temperature",
        },
    )
    await hass.async_block_till_done()
    pushed = (await watcher.receive_json())["event"]["apartment"]
    assert pushed["bindings"]["furniture:starter_fridge"]["state"] == "24.1"

    # Toggle cover linked to window
    assert (
        await _command(
            client,
            "toggle_object",
            target_type="opening",
            target_id="starter_win_bed_n",
        )
    )["success"]
    await hass.async_block_till_done()
    assert cover_calls == ["open_cover"]
    toggled = (await watcher.receive_json())["event"]["apartment"]
    assert toggled["bindings"]["opening:starter_win_bed_n"]["state"] == "open"

    # Persistence across reload & pruning on object delete / unlink
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    reloaded = (await _room(await hass_ws_client()))["apartment"]
    assert set(reloaded["bindings"]) == {
        "furniture:starter_fridge",
        "opening:starter_win_bed_n",
    }

    client = await hass_ws_client()
    assert (await _command(client, "remove_furniture", item_id="starter_fridge"))[
        "success"
    ]
    assert (
        await _command(
            client,
            "bind_object",
            target_type="opening",
            target_id="starter_win_bed_n",
            entity_id=None,
        )
    )["success"]
    final_bindings = (await _room(await hass_ws_client()))["apartment"]["bindings"]
    assert final_bindings == {}


async def test_rotate_and_rename_objects_persist_and_prune(hass, entry, hass_ws_client):
    """Furniture rotation and custom object names persist across reload and prune on delete."""
    client = await hass_ws_client()
    blocked = await _command(client, "rotate_furniture", item_id="starter_bed")
    assert blocked["error"]["message"] == "furniture_outside_room"
    assert (
        await _command(
            client,
            "move_furniture",
            item_id="starter_bed",
            expected_x=81,
            expected_y=42,
            x=75,
            y=42,
        )
    )["success"]
    # Incremental rotation 0 -> 90 -> 180, explicit 270, invalid rejected
    r1 = await _command(client, "rotate_furniture", item_id="starter_bed")
    assert r1["success"] and r1["result"] == {"rotation": 90}
    r2 = await _command(client, "rotate_furniture", item_id="starter_bed")
    assert r2["success"] and r2["result"] == {"rotation": 180}
    r3 = await _command(client, "rotate_furniture", item_id="starter_bed", rotation=270)
    assert r3["success"] and r3["result"] == {"rotation": 270}
    bad_rot = await _command(
        client, "rotate_furniture", item_id="starter_bed", rotation=45
    )
    assert not bad_rot["success"]

    # Rename furniture, opening, and fixture; empty clears, >40 chars rejected
    fixture = await _command(client, "add_fixture", room_id="home", x=50, y=50)
    light_id = fixture["result"]["light_id"]
    assert (
        await _command(
            client,
            "rename_object",
            target_type="furniture",
            target_id="starter_bed",
            name="  Master Bed  ",
        )
    )["success"]
    assert (
        await _command(
            client,
            "rename_object",
            target_type="opening",
            target_id="starter_win_bed_n",
            name="North Window",
        )
    )["success"]
    assert (
        await _command(
            client,
            "rename_object",
            target_type="fixture",
            target_id=light_id,
            name="Main Light",
        )
    )["success"]
    long_name = await _command(
        client,
        "rename_object",
        target_type="furniture",
        target_id="starter_bed",
        name="x" * 41,
    )
    assert long_name["error"]["message"] == "invalid_object_name"

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    reloaded = (await _room(await hass_ws_client()))["apartment"]
    assert reloaded["rotations"] == {"starter_bed": 270}
    assert reloaded["labels"] == {
        "furniture:starter_bed": "Master Bed",
        "opening:starter_win_bed_n": "North Window",
        f"fixture:{light_id}": "Main Light",
    }

    # Clearing custom label + deleting furniture prunes rotation and label
    client = await hass_ws_client()
    assert (
        await _command(
            client,
            "rename_object",
            target_type="opening",
            target_id="starter_win_bed_n",
            name="   ",
        )
    )["success"]
    assert (await _command(client, "remove_furniture", item_id="starter_bed"))[
        "success"
    ]
    after = (await _room(await hass_ws_client()))["apartment"]
    assert after["rotations"] == {}
    assert after["labels"] == {f"fixture:{light_id}": "Main Light"}


async def test_interior_finishes_persist_reset_and_follow_deletion(
    hass, entry, hass_ws_client
):
    """Room and furniture finishes validate, persist, reset, and disappear with targets."""
    client = await hass_ws_client()
    assert (
        await _command(
            client, "set_room_finishes", room_id="home", wallpaper="sage", floor="tile"
        )
    )["success"]
    assert (
        await _command(
            client,
            "set_furniture_finish",
            item_id="starter_bed",
            color="navy",
            material="satin",
        )
    )["success"]
    invalid = await _command(
        client, "set_room_finishes", room_id="home", wallpaper="bad", floor="tile"
    )
    assert not invalid["success"]
    invalid_color = await _command(
        client,
        "set_furniture_finish",
        item_id="starter_bed",
        color="invalid",
        material="matte",
    )
    assert not invalid_color["success"]
    invalid = await _command(
        client,
        "set_furniture_finish",
        item_id="missing",
        color="sage",
        material="matte",
    )
    assert not invalid["success"]
    runtime = entry.runtime_data
    await runtime.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    snap = (await _room(await hass_ws_client()))["apartment"]
    home = next(space for space in snap["spaces"] if space["id"] == "home")
    bed = next(item for item in snap["furniture"] if item["id"] == "starter_bed")
    assert (home["wallpaper"], home["floor"]) == ("sage", "tile")
    assert (bed["color"], bed["material"]) == ("navy", "satin")
    client = await hass_ws_client()
    assert (
        await _command(
            client,
            "set_room_finishes",
            room_id="home",
            wallpaper="default",
            floor="default",
        )
    )["success"]
    assert (
        await _command(
            client,
            "set_furniture_finish",
            item_id="starter_bed",
            color="default",
            material="default",
        )
    )["success"]
    assert (
        await _command(
            client,
            "set_room_finishes",
            room_id="kitchen",
            wallpaper="blue",
            floor="oak",
        )
    )["success"]
    placed = await _command(
        client, "add_furniture", room_id="kitchen", kind="chair", x=35, y=40
    )
    item_id = placed["result"]["item_id"]
    assert (
        await _command(
            client,
            "set_furniture_finish",
            item_id=item_id,
            color="clay",
            material="matte",
        )
    )["success"]
    assert (await _command(client, "remove_space", room_id="kitchen"))["success"]
    snap = (await _room(await hass_ws_client()))["apartment"]
    home = next(space for space in snap["spaces"] if space["id"] == "home")
    bed = next(item for item in snap["furniture"] if item["id"] == "starter_bed")
    assert (
        home.get("wallpaper", "default"),
        home.get("floor", "default"),
        bed.get("color", "default"),
        bed.get("material", "default"),
    ) == ("default",) * 4
    assert not any(space["id"] == "kitchen" for space in snap["spaces"])
    assert not any(item["id"] == item_id for item in snap["furniture"])


async def test_furniture_history_restores_identity_and_rejects_stale_changes(
    hass, entry, hass_ws_client
):
    """History atomically compares and restores furniture, finishes and bindings."""
    client = await hass_ws_client()
    assert (await _command(client, "remove_furniture", item_id="starter_chair"))[
        "success"
    ]
    added = await _command(
        client, "add_furniture", room_id="home", kind="sofa", x=45, y=50, rotation=180
    )
    item_id = added["result"]["item_id"]
    assert (
        await _command(
            client,
            "set_furniture_finish",
            item_id=item_id,
            color="sage",
            material="satin",
        )
    )["success"]
    assert (
        await _command(
            client,
            "rename_object",
            target_type="furniture",
            target_id=item_id,
            name="Sofa",
        )
    )["success"]
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id=item_id,
            entity_id=LIGHT,
        )
    )["success"]
    before = {
        "id": item_id,
        "room_id": "home",
        "kind": "sofa",
        "x": 45,
        "y": 50,
        "color": "sage",
        "material": "satin",
        "rotation": 180,
        "label": "Sofa",
        "entity_id": LIGHT,
    }
    rotated = before | {"rotation": 90}
    assert (
        await _command(
            client,
            "apply_furniture_history",
            item_id=item_id,
            expected=before,
            desired=rotated,
        )
    )["success"]
    stale = await _command(
        client,
        "apply_furniture_history",
        item_id=item_id,
        expected=before,
        desired=None,
    )
    assert stale["error"]["message"] == "furniture_moved"
    assert (
        await _command(
            client,
            "apply_furniture_history",
            item_id=item_id,
            expected=rotated,
            desired=None,
        )
    )["success"]
    assert (
        await _command(
            client,
            "apply_furniture_history",
            item_id=item_id,
            expected=None,
            desired=rotated,
        )
    )["success"]
    snapshot = (await _room(await hass_ws_client()))["apartment"]
    restored = next(item for item in snapshot["furniture"] if item["id"] == item_id)
    assert (restored["color"], restored["material"]) == ("sage", "satin")
    assert snapshot["rotations"][item_id] == 90
    assert snapshot["labels"][f"furniture:{item_id}"] == "Sofa"
    assert snapshot["bindings"][f"furniture:{item_id}"]["entity_id"] == LIGHT
    occupied = await _command(
        client,
        "apply_furniture_history",
        item_id=item_id,
        expected=None,
        desired=rotated,
    )
    assert occupied["error"]["message"] == "furniture_moved"
    colliding = before | {"id": "home"}
    denied = await _command(
        client,
        "apply_furniture_history",
        item_id="home",
        expected=None,
        desired=colliding,
    )
    assert denied["error"]["message"] == "history_unsupported"
    hass.states.async_remove(LIGHT)
    moved = rotated | {"x": 50}
    assert (
        await _command(
            client,
            "apply_furniture_history",
            item_id=item_id,
            expected=rotated,
            desired=moved,
        )
    )["success"]
    assert (
        await _command(
            client,
            "apply_furniture_history",
            item_id=item_id,
            expected=moved,
            desired=None,
        )
    )["success"]
    assert (
        await _command(
            client,
            "apply_furniture_history",
            item_id=item_id,
            expected=None,
            desired=moved,
        )
    )["success"]
    missing = moved | {"entity_id": "light.never_seen"}
    denied_binding = await _command(
        client,
        "apply_furniture_history",
        item_id=item_id,
        expected=moved,
        desired=missing,
    )
    assert denied_binding["error"]["message"] == "invalid_entity"
    unsupported = await _command(
        client,
        "apply_furniture_history",
        item_id="starter_chair",
        expected=None,
        desired=None,
    )
    assert unsupported["error"]["message"] == "history_unsupported"


async def test_room_area_link_persists_and_stale_area_can_be_cleared(
    hass, entry, hass_ws_client
):
    """Area links are explicit, validated, persisted and clearable after deletion."""
    from homeassistant.helpers import area_registry as ar

    areas = ar.async_get(hass)
    area = areas.async_create("Living area")
    client = await hass_ws_client()
    choices = (await _command(client, "areas"))["result"]
    assert {"id": area.id, "name": "Living area"} in choices
    assert (await _command(client, "set_room_area", room_id="home", area_id=area.id))[
        "success"
    ]
    await entry.runtime_data.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    snapshot = (await _room(await hass_ws_client()))["apartment"]
    assert (
        next(room for room in snapshot["spaces"] if room["id"] == "home")["area_id"]
        == area.id
    )
    areas.async_delete(area.id)
    client = await hass_ws_client()
    invalid = await _command(client, "set_room_area", room_id="home", area_id=area.id)
    assert invalid["error"]["message"] == "area_not_found"
    assert (await _command(client, "set_room_area", room_id="home", area_id=None))[
        "success"
    ]
    snapshot = (await _room(await hass_ws_client()))["apartment"]
    assert "area_id" not in next(
        room for room in snapshot["spaces"] if room["id"] == "home"
    )


async def test_startup_matches_unlinked_areas_and_preserves_existing_links(
    hass, entry, hass_ws_client
):
    """Restore saved area IDs and connect rooms with an unambiguous name match."""
    from homeassistant.helpers import area_registry as ar

    areas = ar.async_get(hass)
    manual = areas.async_create("Primary suite")
    client = await hass_ws_client()
    assert (await _command(client, "set_room_area", room_id="home", area_id=manual.id))[
        "success"
    ]
    assert await hass.config_entries.async_unload(entry.entry_id)
    areas.async_create("거실")
    areas.async_create("Hallway")
    areas.async_create("복도")
    kitchen = areas.async_create("주방")
    assert await hass.config_entries.async_setup(entry.entry_id)
    snapshot = await _room(await hass_ws_client())
    rooms = {room["id"]: room for room in snapshot["apartment"]["spaces"]}
    assert rooms["home"]["area_id"] == manual.id
    assert rooms["home"]["area_name"] == "Primary suite"
    assert "area_id" not in rooms["hall"]
    assert rooms["kitchen"]["area_id"] == kitchen.id
    await entry.runtime_data.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    areas.async_update(kitchen.id, name="Cooking area")
    assert await hass.config_entries.async_setup(entry.entry_id)
    snapshot = await _room(await hass_ws_client())
    saved = next(
        room for room in snapshot["apartment"]["spaces"] if room["id"] == "kitchen"
    )
    assert saved["area_id"] == kitchen.id
    assert saved["area_name"] == "Cooking area"


async def test_area_match_follows_room_names_and_registry_changes(
    hass, entry, hass_ws_client
):
    """Match when a room or area is renamed, then keep those links stable."""
    from homeassistant.helpers import area_registry as ar

    areas = ar.async_get(hass)
    lounge = areas.async_create("Library")
    office = areas.async_create("Office")
    client = await hass_ws_client()
    assert (await _command(client, "rename_space", room_id="hall", name="  library  "))[
        "success"
    ]
    assert (await _command(client, "rename_space", room_id="kitchen", name="Studio"))[
        "success"
    ]
    areas.async_update(office.id, name="Studio")
    await hass.async_block_till_done()
    snapshot = await _room(client)
    rooms = {room["id"]: room for room in snapshot["apartment"]["spaces"]}
    assert rooms["hall"]["area_id"] == lounge.id
    assert rooms["kitchen"]["area_id"] == office.id


async def test_manual_area_save_rejects_a_stale_unlinked_row(
    hass, entry, hass_ws_client
):
    """A stale editor row cannot overwrite a newly matched Home Assistant area."""
    from homeassistant.helpers import area_registry as ar

    areas = ar.async_get(hass)
    replacement = areas.async_create("Food preparation")
    matched = areas.async_create("Kitchen")
    await hass.async_block_till_done()
    client = await hass_ws_client()
    response = await _command(
        client,
        "set_room_area",
        room_id="kitchen",
        area_id=replacement.id,
        expected_area_id=None,
    )
    assert response["error"]["message"] == "area_link_changed"
    snapshot = await _room(client)
    kitchen = next(
        room for room in snapshot["apartment"]["spaces"] if room["id"] == "kitchen"
    )
    assert kitchen["area_id"] == matched.id


async def test_area_registry_unavailable_keeps_entity_picker_usable(
    hass, entry, hass_ws_client, monkeypatch
):
    """Registry outages are reported without breaking ordinary entity discovery."""
    from custom_components.homelife import websocket

    client = await hass_ws_client()
    monkeypatch.setattr(websocket.ar, "async_get", lambda hass: None)
    areas = await _command(client, "areas")
    assert areas["error"]["message"] == "area_unavailable"
    lights = await _command(client, "lights")
    assert lights["success"]
    assert all(item.get("area_id") is None for item in lights["result"])
    entities = await _command(client, "entities", domain="light")
    assert entities["success"] and all(
        item.get("area_id") is None for item in entities["result"]
    )
    failed = await _command(client, "set_room_area", room_id="home", area_id="missing")
    assert failed["error"]["message"] == "area_unavailable"
    assert (await _command(client, "set_room_area", room_id="home", area_id=None))[
        "success"
    ]


async def test_opening_and_door_finishes_persist_reset_and_survive_move(
    hass, entry, hass_ws_client
):
    """Opening and structural door colors validate, persist, survive door moves, and reset."""
    client = await hass_ws_client()
    initial = (await _room(await hass_ws_client()))["apartment"]
    opening = next(op for op in initial["openings"] if op["kind"] == "window")
    door = initial["doors"][0]

    assert (
        await _command(
            client, "set_opening_finish", opening_id=opening["id"], color="oak"
        )
    )["success"]
    assert (
        await _command(
            client,
            "set_door_finish",
            x=door["x"],
            y=door["y"],
            axis=door["axis"],
            color="sage",
        )
    )["success"]

    bad_opening = await _command(
        client, "set_opening_finish", opening_id="missing", color="oak"
    )
    assert not bad_opening["success"]
    bad_color = await _command(
        client, "set_opening_finish", opening_id=opening["id"], color="bad"
    )
    assert not bad_color["success"]
    bad_door = await _command(
        client, "set_door_finish", x=99.0, y=99.0, axis="vertical", color="sage"
    )
    assert not bad_door["success"]

    await entry.runtime_data.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)

    client = await hass_ws_client()
    reloaded = (await _room(await hass_ws_client()))["apartment"]
    reloaded_op = next(op for op in reloaded["openings"] if op["id"] == opening["id"])
    reloaded_door = next(
        d
        for d in reloaded["doors"]
        if d["axis"] == door["axis"]
        and abs(d["x"] - door["x"]) < 0.05
        and abs(d["y"] - door["y"]) < 0.05
    )
    assert reloaded_op["color"] == "oak"
    assert reloaded_door["color"] == "sage"

    moved = await _command(
        client,
        "move_door",
        x=door["x"],
        y=door["y"],
        axis=door["axis"],
        room_id="home",
        side="east",
        offset=0,
    )
    assert moved["success"]
    assert moved["result"]["color"] == "sage"

    assert (
        await _command(
            client, "set_opening_finish", opening_id=opening["id"], color="default"
        )
    )["success"]
    assert (
        await _command(
            client,
            "set_door_finish",
            x=moved["result"]["x"],
            y=moved["result"]["y"],
            axis=moved["result"]["axis"],
            color="default",
        )
    )["success"]

    after_reset = (await _room(await hass_ws_client()))["apartment"]
    reset_op = next(op for op in after_reset["openings"] if op["id"] == opening["id"])
    reset_door = next(
        d
        for d in after_reset["doors"]
        if d["axis"] == moved["result"]["axis"]
        and abs(d["x"] - moved["result"]["x"]) < 0.05
        and abs(d["y"] - moved["result"]["y"]) < 0.05
    )
    assert "color" not in reset_op
    assert "color" not in reset_door


def _bound_sofa(runtime, entity_id="climate.ac"):
    """A sofa bound to an entity that residents may ask about."""
    from custom_components.homelife.apartment import Furniture

    runtime.apartment.furniture.pop("starter_chair", None)
    runtime.apartment.furniture["sofa1"] = Furniture("sofa1", "home", "sofa", 45, 50)
    runtime.apartment.bindings["furniture:sofa1"] = entity_id
    runtime.apartment.requestable["furniture:sofa1"] = ["heat"]


async def test_rebinding_to_another_entity_drops_request_consent(hass, entry):
    """Consent given for one device does not carry over to a different one."""
    runtime = entry.runtime_data
    hass.states.async_set("climate.ac", "off")
    hass.states.async_set("climate.other", "off")
    _bound_sofa(runtime)
    runtime.async_bind_object("furniture", "sofa1", "climate.ac")
    assert "furniture:sofa1" in runtime.apartment.requestable
    runtime.async_bind_object("furniture", "sofa1", "climate.other")
    assert "furniture:sofa1" not in runtime.apartment.requestable
    runtime.apartment.requestable["furniture:sofa1"] = ["heat"]
    runtime.async_bind_object("furniture", "sofa1", None)
    assert "furniture:sofa1" not in runtime.apartment.requestable


async def test_history_changes_to_the_entity_drop_request_consent(hass, entry):
    """Undo or redo that swaps or removes the device resets its consent."""
    runtime = entry.runtime_data
    hass.states.async_set("climate.ac", "off")
    hass.states.async_set("climate.other", "off")
    _bound_sofa(runtime)
    key = "furniture:sofa1"
    same = runtime._furniture_history_state("sofa1")
    runtime.async_apply_furniture_history("sofa1", same, same | {"rotation": 90})
    assert key in runtime.apartment.requestable
    runtime.async_apply_furniture_history(
        "sofa1",
        runtime._furniture_history_state("sofa1"),
        same | {"entity_id": "climate.other"},
    )
    assert key not in runtime.apartment.requestable
    runtime.apartment.requestable[key] = ["heat"]
    runtime.async_apply_furniture_history(
        "sofa1", runtime._furniture_history_state("sofa1"), None
    )
    assert key not in runtime.apartment.requestable
    # Bringing the item back does not bring the old consent back.
    runtime.async_apply_furniture_history("sofa1", None, same)
    assert key not in runtime.apartment.requestable


async def test_removing_furniture_or_a_fixture_drops_request_consent(hass, entry):
    """A removed object cannot leave a yes behind for a later object of that id."""
    runtime = entry.runtime_data
    hass.states.async_set("climate.ac", "off")
    _bound_sofa(runtime)
    assert "furniture:sofa1" in runtime.apartment.requestable
    runtime.async_remove_furniture("sofa1")
    assert "furniture:sofa1" not in runtime.apartment.requestable
    light_id = runtime.async_add_fixture("home", 50, 50)
    runtime.apartment.requestable[f"light:{light_id}"] = ["on"]
    assert f"light:{light_id}" in runtime.apartment.requestable
    runtime.async_remove_fixture(light_id)
    assert f"light:{light_id}" not in runtime.apartment.requestable


async def test_rebinding_a_fixture_drops_request_consent(hass, entry):
    """Binding a ceiling fixture to another light resets what residents may ask."""
    runtime = entry.runtime_data
    hass.states.async_set("light.other", "off")
    light_id = runtime.async_add_fixture("home", 50, 50)
    key = f"light:{light_id}"
    runtime.async_bind_fixture(light_id, LIGHT)
    runtime.apartment.requestable[key] = ["on"]
    runtime.async_bind_fixture(light_id, LIGHT)  # unchanged: nothing to forget
    assert key in runtime.apartment.requestable
    runtime.async_bind_fixture(light_id, "light.other")
    assert key not in runtime.apartment.requestable


async def test_unlinking_a_room_area_is_not_undone_by_name_matching(hass, entry):
    """An explicit unlink survives rename, restart and area registry changes."""
    from homeassistant.helpers import area_registry as ar

    runtime = entry.runtime_data
    area = ar.async_get(hass).async_create("Bedroom")
    runtime.async_set_room_area("home", area.id)
    runtime.async_set_room_area("home", None)
    space = runtime.apartment.spaces["home"]
    assert space.area_id is None and space.area_unlinked
    assert runtime._match_unlinked_room_areas() is False
    assert space.area_id is None
    # It persists and the panel payload does not carry the flag.
    saved = runtime._storage_data()["apartment"]
    assert [item for item in saved["spaces"] if item["id"] == "home"][0][
        "area_unlinked"
    ]
    assert "area_unlinked" not in runtime.snapshot(0)["apartment"]["spaces"][0]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    reloaded = entry.runtime_data
    assert reloaded.apartment.spaces["home"].area_id is None
    assert reloaded.apartment.spaces["home"].area_unlinked
    # Linking again clears the flag.
    reloaded.async_set_room_area("home", area.id)
    assert not reloaded.apartment.spaces["home"].area_unlinked
    assert "area_unlinked" not in reloaded._storage_data()["apartment"]["spaces"][0]


def _tree():
    from custom_components.homelife.apartment import Apartment

    return Apartment.starter()


def test_manual_door_preserves_connectivity_during_room_changes():
    """A manual doorway must remain reachable across room edits."""
    from homeassistant.exceptions import HomeAssistantError

    from custom_components.homelife.apartment import Apartment, Door, Opening, Space

    rooms = {
        "home": Space("home", "living", 0, 0, 3, 3),
        "a": Space("a", "living", 3, 0, 3, 3),
        "b": Space("b", "living", 6, 0, 3, 3),
    }
    doors = [
        Door(("home", "a"), 3, 1.5, "vertical"),
        Door(("a", "b"), 6, 1.5, "vertical"),
    ]
    apartment = Apartment(spaces=rooms, doors=doors)
    apartment.openings["manual"] = Opening("manual", "a", "east", 0, "door")
    apartment.remove_door(6, 1.5, "vertical")
    with pytest.raises(HomeAssistantError, match="door_disconnects"):
        apartment.remove_space("a")
    with pytest.raises(HomeAssistantError, match="door_disconnects"):
        apartment.move_space("a", "home", "north", 0, (3, 0), (0, -3))
    assert "a" in apartment.spaces and "manual" in apartment.openings


def test_door_removal_and_move_cannot_disconnect_the_home():
    """Doors that are the only way into a room stay, wherever they would go."""
    from homeassistant.exceptions import HomeAssistantError

    apartment = _tree()
    first, second = apartment.doors
    for door in apartment.doors:
        with pytest.raises(HomeAssistantError, match="door_disconnects"):
            apartment.remove_door(door.x, door.y, door.axis)
    assert len(apartment.doors) == 2
    # Moving the hall-kitchen door onto the bedroom's own wall would cut the kitchen off.
    with pytest.raises(HomeAssistantError, match="door_disconnects"):
        apartment.move_door(second.x, second.y, second.axis, "home", "east", 0)
    assert apartment.doors == [first, second]
    # A door that keeps the same two rooms joined may still move along its wall.
    moved = apartment.move_door(first.x, first.y, first.axis, "home", "east", 0)
    assert moved.rooms == ("home", "hall")
    # With a second route in place, one of the two doors can go.
    apartment.doors.append(type(first)(("home", "kitchen"), 3, 0.5, "vertical"))
    apartment.remove_door(moved.x, moved.y, moved.axis)
    assert len(apartment.doors) == 2


def test_resize_and_move_keep_the_door_color():
    """Door colors survive their room being resized or moved."""
    apartment = _tree()
    apartment.set_door_finish(3, 2.62, "vertical", "navy")
    apartment.set_door_finish(4, 1.62, "vertical", "sage")
    apartment.resize_space("hall", 1, 2)
    assert [door.color for door in apartment.doors] == ["navy", "sage"]
    apartment.furniture.clear()
    apartment.resize_space("home", 3, 2)
    assert [door.color for door in apartment.doors] == ["navy", "sage"]
    apartment.move_space("kitchen", "hall", "south", 0, (4, 0), (3, 2))
    assert apartment.doors[1].color == "sage"
    assert apartment.doors[1].rooms == ("hall", "kitchen")


async def test_bool_is_not_an_integer_for_websocket_commands(
    hass, entry, hass_ws_client
):
    """JSON true must not pass as the number 1 in a coordinate or size."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="sofa", x=True, y=50
    )
    assert added["error"]["code"] == "invalid_format"
    resized = await _command(
        client, "resize_space", room_id="home", width=True, height=3
    )
    assert resized["error"]["code"] == "invalid_format"
    valid = await _command(
        client, "add_furniture", room_id="home", kind="sofa", x=45, y=75
    )
    assert valid["success"]


async def test_bool_or_text_is_not_a_float_for_websocket_commands(
    hass, entry, hass_ws_client
):
    """Door positions and climate limits take real numbers, not true or "20"."""
    client = await hass_ws_client()
    door = await _command(client, "remove_door", x=True, y=2.62, axis="vertical")
    assert door["error"]["code"] == "invalid_format"
    for bad in (True, "20"):
        limits = await _command(client, "set_request_settings", climate_min=bad)
        assert limits["error"]["code"] == "invalid_format"
    assert (await _command(client, "set_request_settings", climate_min=19))["success"]


async def test_identifiers_with_a_trailing_newline_are_rejected(
    hass, entry, hass_ws_client
):
    """An id or clock time with a trailing line break is not a valid one."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="sofa", x=45, y=75
    )
    item_id = added["result"]["item_id"]
    bad = await _command(
        client,
        "apply_furniture_history",
        item_id=f"{item_id}\n",
        expected=None,
        desired=None,
    )
    assert bad["error"]["code"] == "invalid_format"
    clock = await _command(
        client, "set_request_settings", quiet_hours=["22:00\n", "07:00"]
    )
    assert clock["error"]["code"] == "invalid_format"
    assert (
        await _command(client, "set_request_settings", quiet_hours=["22:00", "07:00"])
    )["success"]


def test_resident_color_must_fully_match_a_hex_color():
    """A trailing newline does not make a color valid."""
    from custom_components.homelife.apartment import Apartment

    assert Apartment._clean_resident_color("#aabbcc") == "#aabbcc"
    assert Apartment._clean_resident_color("#aabbcc\n") == "#6c92b8"


async def test_computer_can_be_added_rotated_and_removed(hass, entry, hass_ws_client):
    """The computer follows the catalogue: placeable, rotatable and saved with a size."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="computer", x=70, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=180))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["computer"] == [30, 18]
    assert any(
        item["id"] == item_id and item["kind"] == "computer"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 180
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]


async def test_coffee_machine_can_be_added_rotated_and_removed(
    hass, entry, hass_ws_client
):
    """The coffee machine follows the catalogue: placeable, rotatable and saved with a size."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="coffee_machine", x=70, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=180))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["coffee_machine"] == [16, 14]
    assert any(
        item["id"] == item_id and item["kind"] == "coffee_machine"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 180
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]


async def test_armchair_can_be_added_rotated_and_removed(hass, entry, hass_ws_client):
    """The armchair follows the catalogue: placeable, rotatable and saved with a size."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="armchair", x=70, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=180))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["armchair"] == [26, 24]
    assert any(
        item["id"] == item_id and item["kind"] == "armchair"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 180
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]


async def test_full_length_mirror_can_be_added_rotated_and_removed(
    hass, entry, hass_ws_client
):
    """The mirror follows the catalogue: placeable, rotatable and saved with a size."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="full_length_mirror", x=70, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=90))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["full_length_mirror"] == [12, 6]
    assert any(
        item["id"] == item_id and item["kind"] == "full_length_mirror"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 90
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]


async def test_pet_bowl_can_be_added_rotated_and_removed(hass, entry, hass_ws_client):
    """The bowl follows the catalogue and drops its food level with the bowl."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="pet_bowl", x=70, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=90))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["pet_bowl"] == [10, 8]
    assert any(
        item["id"] == item_id and item["kind"] == "pet_bowl"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 90
    # A new bowl is full: no level is stored until someone eats from it.
    assert item_id not in apartment["bowls"]
    runtime = entry.runtime_data
    # Nobody who could fill it again if a plan tick falls in here.
    runtime.apartment.residents.clear()
    runtime.apartment.set_bowl_level(item_id, 12)
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["bowls"][item_id] == 12
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert item_id not in apartment["bowls"]


async def test_pet_bed_can_be_added_rotated_and_removed(hass, entry, hass_ws_client):
    """The pet bed follows the catalogue like any small floor piece."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="pet_bed", x=30, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=90))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["pet_bed"] == [14, 14]
    assert any(
        item["id"] == item_id and item["kind"] == "pet_bed"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 90
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert all(item["id"] != item_id for item in apartment["furniture"])
    assert item_id not in apartment["rotations"]


async def test_cat_tree_can_be_added_rotated_and_removed(hass, entry, hass_ws_client):
    """The cat tree follows the catalogue like any small floor piece."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="cat_tree", x=30, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=90))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["cat_tree"] == [12, 12]
    assert any(
        item["id"] == item_id and item["kind"] == "cat_tree"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 90
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert all(item["id"] != item_id for item in apartment["furniture"])
    assert item_id not in apartment["rotations"]


async def test_pet_ball_can_be_added_rotated_and_removed(hass, entry, hass_ws_client):
    """The pet ball follows the catalogue like any tiny floor toy."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="pet_ball", x=30, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=90))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["pet_ball"] == [6, 6]
    assert any(
        item["id"] == item_id and item["kind"] == "pet_ball"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 90
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert all(item["id"] != item_id for item in apartment["furniture"])
    assert item_id not in apartment["rotations"]


async def test_washbasin_can_be_added_rotated_and_removed(hass, entry, hass_ws_client):
    """The washbasin follows the catalogue: placeable, rotatable and saved with a size."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind="washbasin", x=70, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=90))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["washbasin"] == [16, 12]
    assert any(
        item["id"] == item_id and item["kind"] == "washbasin"
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 90
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]


@pytest.mark.parametrize(
    ("kind", "size"),
    [
        ("thermometer", [6, 6]),
        ("humidifier", [12, 12]),
        ("fan", [14, 14]),
        ("dryer", [22, 22]),
        ("dishwasher", [20, 20]),
        ("water_purifier", [10, 10]),
        ("circulator", [12, 12]),
        ("heater", [14, 12]),
        ("electric_blanket", [26, 30]),
        ("charging_station", [12, 12]),
        ("doorbell", [8, 8]),
        ("mailbox", [10, 10]),
        ("wall_calendar", [16, 6]),
        ("alarm_clock", [8, 8]),
        ("umbrella_stand", [10, 10]),
        ("battery_box", [12, 10]),
        ("smart_panel", [14, 6]),
    ],
)
async def test_air_objects_can_be_added_rotated_and_removed(
    hass, entry, hass_ws_client, kind, size
):
    """The air objects follow the catalogue: placeable, rotatable and saved with a size."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_furniture", room_id="home", kind=kind, x=70, y=75
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=90))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"][kind] == size
    assert any(
        item["id"] == item_id and item["kind"] == kind
        for item in apartment["furniture"]
    )
    assert apartment["rotations"][item_id] == 90
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]


async def test_an_electric_blanket_may_lie_on_a_bed_but_not_on_another_blanket(
    hass, entry, hass_ws_client
):
    """On the starter bed, a blanket is its own layer: it overlaps beds and sofas, and only other blankets."""
    client = await hass_ws_client()
    first = await _command(
        client, "add_furniture", room_id="home", kind="electric_blanket", x=81, y=42
    )
    assert first["success"]
    second = await _command(
        client, "add_furniture", room_id="home", kind="electric_blanket", x=81, y=42
    )
    assert not second["success"]
    assert second["error"]["message"] == "furniture_overlaps"


async def test_robot_vacuum_can_be_added_bound_rotated_and_removed(
    hass, entry, hass_ws_client
):
    """The robot vacuum dock follows the catalogue and can be bound to a vacuum."""
    hass.states.async_set("vacuum.robot", "docked")
    client = await hass_ws_client()
    added = await _command(
        client,
        "add_furniture",
        room_id="home",
        kind="robot_vacuum",
        x=30,
        y=75,
    )
    assert added["success"]
    item_id = added["result"]["item_id"]
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id=item_id,
            entity_id="vacuum.robot",
        )
    )["success"]
    assert (await _command(client, "rotate_furniture", item_id=item_id, rotation=90))[
        "success"
    ]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert apartment["furniture_sizes"]["robot_vacuum"] == [14, 14]
    assert apartment["bindings"][f"furniture:{item_id}"]["vacuum_phase"] == "docked"
    assert apartment["rotations"][item_id] == 90
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]
    apartment = (await _room(await hass_ws_client()))["apartment"]
    assert all(item["id"] != item_id for item in apartment["furniture"])
    assert f"furniture:{item_id}" not in apartment["bindings"]


@pytest.mark.parametrize(
    "kind",
    [
        "dog_cushion",
        "cat_wand",
        "scratching_post",
        "cardboard_box",
        "dumbbells",
        "exercise_mat",
        "treadmill",
        "vacuum_stand",
        "laundry_basket",
        "drying_rack",
        "wardrobe",
        "shoe_cabinet",
        "trash_bin",
        "turntable",
        "tea_table",
        "board_game",
        "game_console",
        "piano",
        "guitar",
        "easel",
        "aquarium",
        "planter_box",
        "comic_shelf",
        "telescope",
        "sewing_machine",
        "camera",
        "photo_booth",
        "home_theater",
        "dartboard",
        "puzzle_table",
        "karaoke",
        "headphone_stand",
        "ice_cream_freezer",
        "blender",
        "food_waste_bin",
        "ironing_board",
        "cleaning_cabinet",
        "storage_box",
        "dog_chew",
        "pet_feeder",
        "pet_brush",
        "litter_box",
        "leash_stand",
        "kimjang_mat",
        "pyeongsang",
        "holiday_table",
        "yut_mat",
        "tiger_plush",
        "dol_table",
        "christmas_tree",
        "gift_boxes",
        "ondol_nook",
        "fireplace",
        "azalea_pot",
        "hammock",
        "play_tent",
        "photo_frame",
        "teddy_bear",
        "floor_table",
        "jangdokdae",
        "kimchi_fridge",
    ],
)
async def test_leisure_object_round_trip(hass, entry, hass_ws_client, kind):
    """Move and rotate each object, reload the entry, then remove it."""
    client = await hass_ws_client()
    x, start_y, y = 25, 75, 79
    if kind in (
        "pyeongsang",
        "holiday_table",
        "yut_mat",
        "floor_table",
        "dol_table",
        "christmas_tree",
        "gift_boxes",
        "ondol_nook",
        "fireplace",
        "azalea_pot",
        "hammock",
        "play_tent",
        "photo_frame",
    ):
        # Wider than the free corner of the starter room, also when turned.
        y = 74
        if kind == "hammock":
            x, start_y, y = 27, 73, 73
        for item in ("starter_chair", "starter_bed"):
            await _command(client, "remove_furniture", item_id=item)
    if kind in YARD_ONLY:
        # No longer put indoors, but one already there goes on as before (YARD-02).
        refused = await _command(
            client, "add_furniture", room_id="home", kind=kind, x=x, y=start_y
        )
        assert refused["error"]["message"] == "furniture_yard_only", refused
        item_id = "kept"
        home = entry.runtime_data.apartment
        home.furniture[item_id] = Furniture(item_id, "home", kind, x, start_y)
    else:
        added = await _command(
            client, "add_furniture", room_id="home", kind=kind, x=x, y=start_y
        )
        assert added["success"], added
        item_id = added["result"]["item_id"]
    moved = await _command(
        client,
        "move_furniture",
        item_id=item_id,
        expected_x=x,
        expected_y=start_y,
        x=50,
        y=y,
    )
    assert moved["success"], moved
    rotated = await _command(client, "rotate_furniture", item_id=item_id, rotation=90)
    assert rotated["success"], rotated

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    apartment = (await _room(await hass_ws_client()))["apartment"]
    piece = next(item for item in apartment["furniture"] if item["id"] == item_id)
    assert (piece["kind"], piece["x"], piece["y"]) == (kind, 50, y)
    assert apartment["rotations"][item_id] == 90
    assert kind in apartment["furniture_sizes"]
    client = await hass_ws_client()
    assert (await _command(client, "remove_furniture", item_id=item_id))["success"]
    after = (await _room(await hass_ws_client()))["apartment"]
    assert all(item["id"] != item_id for item in after["furniture"])
    assert item_id not in after["rotations"]
