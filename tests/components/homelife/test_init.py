"""Exercise the panel lifecycle and room through actual Home Assistant APIs."""

from datetime import timedelta
from unittest.mock import patch

import pytest
from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import Context, callback
from homeassistant.loader import async_get_integration
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.homelife.apartment import Apartment
from custom_components.homelife.const import DOMAIN
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.simulation import DURATION, Activity, Tutorial

LIGHT = "light.study"


async def _command(client, action, **data):
    await client.send_json_auto_id({"type": f"{DOMAIN}/{action}", **data})
    return await client.receive_json()


async def _room(client):
    assert (await _command(client, "subscribe"))["success"]
    return (await client.receive_json())["event"]


async def _set_state(hass, state):
    hass.states.async_set(LIGHT, state, {"friendly_name": "Study"})
    await hass.async_block_till_done()


async def _advance(hass, freezer, seconds):
    freezer.tick(timedelta(seconds=seconds))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()


@pytest.fixture
async def entry(hass):
    """Load the config entry with a mocked physical light boundary."""
    config_entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    config_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    await _set_state(hass, STATE_OFF)
    return config_entry


async def test_static_path_uses_cache_headers(hass):
    """The versioned frontend path is registered with cache headers enabled."""
    config_entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    config_entry.add_to_hass(hass)
    with patch(
        "custom_components.homelife.StaticPathConfig", wraps=StaticPathConfig
    ) as config:
        assert await hass.config_entries.async_setup(config_entry.entry_id)
        await hass.async_block_till_done()
    version = str((await async_get_integration(hass, DOMAIN)).version)
    config.assert_called_once()
    assert config.call_args.args[0] == f"/homelife_frontend/{version}"
    assert config.call_args.kwargs["cache_headers"] is True


async def test_panel_lifecycle(hass, entry, hass_client):
    """The versioned module is served and the admin panel survives a reload."""
    panel = hass.data[frontend.DATA_PANELS][DOMAIN]
    assert panel.require_admin
    assert panel.sidebar_title == "HomeLife"
    version = str((await async_get_integration(hass, DOMAIN)).version)
    frontend_path = f"/homelife_frontend/{version}"
    module_url = panel.config["_panel_custom"]["module_url"]
    assert module_url == f"{frontend_path}/panel.js"
    assert panel.config["version"] == version

    client = await hass_client()
    response = await client.get(module_url)
    assert response.status == 200
    assert "homelife-panel" in await response.text()
    for asset in (
        "lovelace-card.js",
        "ambient-sound.js",
        "lighting.js",
        "diorama.js",
        "diorama-scene.js",
        "diorama-materials.js",
        "diorama.css",
        "room.css",
        "strings.js",
        "floor-plan-geometry.js",
        "resident-thought.js",
        "camera-walls.js",
        "memory-album.js",
        "journal-filter.js",
        "render-policy.js",
        "resident-diff.js",
        "resident-routing.js",
        "character-motion.js",
        "hud-icons.js",
        "interior-finishes.js",
        "editor-gestures.js",
        "ha-area.js",
        "vendor/three.module.min.js",
    ):
        assert (await client.get(f"{frontend_path}/{asset}")).status == 200

    scene = await client.get(f"{frontend_path}/diorama-scene.js")
    assert "setQuality" in await scene.text()
    card = await client.get(f"{frontend_path}/lovelace-card.js")
    assert "webglcontextrestored" in await card.text()
    finishes = await client.get(f"{frontend_path}/interior-finishes.js")
    assert "lavender" in await finishes.text()

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert DOMAIN not in hass.data[frontend.DATA_PANELS]
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert list(hass.data[frontend.DATA_PANELS]).count(DOMAIN) == 1


async def test_panel_visibility(entry, hass_ws_client, hass_read_only_access_token):
    """Home Assistant publishes the sidebar entry exclusively to admins."""
    for token in ({}, {"access_token": hass_read_only_access_token}):
        client = await hass_ws_client(**token)
        await client.send_json_auto_id({"type": "get_panels"})
        assert (DOMAIN in (await client.receive_json())["result"]) == (not token)
        await client.close()


@pytest.mark.parametrize(
    ("action", "data"),
    [
        ("subscribe", {}),
        ("interact_resident", {"resident_id": "mori", "interaction": "greet"}),
        ("lights", {}),
        ("areas", {}),
        ("set_room_area", {"room_id": "home", "area_id": None}),
        ("set_weather_source", {"entity_id": None}),
        ("bind", {"entity_id": LIGHT}),
        ("light", {"entity_id": LIGHT, "on": True}),
        ("chair", {"spot": "window"}),
        ("add_furniture", {"room_id": "home", "kind": "bed", "x": 50, "y": 50}),
        (
            "move_furniture",
            {"item_id": "chair", "x": 50, "y": 50, "expected_x": 42, "expected_y": 51},
        ),
        ("remove_furniture", {"item_id": "chair"}),
        (
            "apply_furniture_history",
            {"item_id": "chair", "expected": None, "desired": None},
        ),
        ("add_space", {"anchor": "hall", "kind": "living", "side": "north"}),
        ("rename_space", {"room_id": "home", "name": "Study"}),
        ("set_room_finishes", {"room_id": "home", "wallpaper": "sage", "floor": "oak"}),
        (
            "set_furniture_finish",
            {"item_id": "chair", "color": "sage", "material": "matte"},
        ),
        (
            "move_space",
            {
                "room_id": "kitchen",
                "anchor": "hall",
                "side": "south",
                "offset": 0,
                "expected_x": 4,
                "expected_y": 0,
                "target_x": 3,
                "target_y": 3,
            },
        ),
        ("add_fixture", {"room_id": "home", "x": 50, "y": 50}),
        (
            "add_opening",
            {"room_id": "home", "side": "south", "offset": 0, "kind": "window"},
        ),
        ("resize_space", {"room_id": "home", "width": 4, "height": 3}),
        (
            "move_opening",
            {
                "opening_id": "starter_win_kit",
                "room_id": "home",
                "side": "south",
                "offset": 0,
            },
        ),
        ("remove_opening", {"opening_id": "starter_win_kit"}),
        (
            "move_door",
            {
                "x": 3,
                "y": 2.62,
                "axis": "vertical",
                "room_id": "home",
                "side": "east",
                "offset": 0,
            },
        ),
        ("remove_door", {"x": 3, "y": 2.62, "axis": "vertical"}),
        ("move_lamp", {"room_id": "home", "x": 50, "y": 50}),
        ("remove_lamp", {}),
        ("entities", {}),
        (
            "bind_object",
            {"target_type": "furniture", "target_id": "chair", "entity_id": LIGHT},
        ),
        ("toggle_object", {"target_type": "furniture", "target_id": "chair"}),
        ("rotate_furniture", {"item_id": "chair"}),
        (
            "rename_object",
            {"target_type": "furniture", "target_id": "chair", "name": "Cozy Chair"},
        ),
        (
            "add_resident",
            {"name": "Mimi", "kind": "cat", "room_id": "home"},
        ),
        (
            "update_resident",
            {"resident_id": "missing", "name": "Mimi"},
        ),
        ("remove_resident", {"resident_id": "missing"}),
        ("remove_space", {"room_id": "kitchen"}),
        ("remove_fixture", {"light_id": "test"}),
        ("move_fixture", {"light_id": "test", "x": 60, "y": 60}),
        ("bind_fixture", {"light_id": "test", "entity_id": LIGHT}),
        ("set_fixture", {"light_id": "test", "entity_id": None, "on": True}),
    ],
)
async def test_regular_user_cannot_access_room(
    entry, hass_ws_client, hass_read_only_access_token, action, data
):
    """Every room operation checks administrator permissions in the API."""
    client = await hass_ws_client(access_token=hass_read_only_access_token)
    result = await _command(client, action, **data)
    assert not result["success"]
    assert result["error"]["code"] == "unauthorized"
    assert entry.runtime_data.room.light_id is None


@pytest.mark.parametrize(
    ("read_seconds", "activity", "location", "reason"),
    [
        (8, Activity.CHAIR, "chair", "rested"),
        (365, Activity.SLEEP, "desk", "tired"),
    ],
)
async def test_book_after_offline_lights_out(
    hass, entry, hass_ws_client, freezer, read_seconds, activity, location, reason
):
    """Pair a light, move the chair, close the panel, and discover the book."""
    calls = []

    @callback
    def turn_on(call):
        calls.append(call.data["entity_id"])
        hass.states.async_set(LIGHT, STATE_ON, context=call.context)

    hass.services.async_register("light", "turn_on", turn_on)
    client = await hass_ws_client()
    result = await _command(client, "lights")
    assert result["result"] == [
        {"entity_id": LIGHT, "name": "Study", "state": "off", "area": None}
    ]
    assert (await _command(client, "bind", entity_id=LIGHT))["success"]

    # Flicking the real light before the game sends an ON request does not qualify.
    await _set_state(hass, STATE_ON)
    await _set_state(hass, STATE_OFF)
    assert entry.runtime_data.room.tutorial == "game_on"
    assert not (await _command(client, "light", entity_id="light.other", on=True))[
        "success"
    ]
    assert (await _command(client, "light", entity_id=LIGHT, on=True))["success"]
    assert calls == [LIGHT]
    assert entry.runtime_data.room.tutorial == "external_off"
    await _set_state(hass, STATE_OFF)
    assert entry.runtime_data.room.tutorial == "done"
    assert (await _command(client, "chair", spot="window"))["success"]
    assert not (await _command(client, "chair", spot="desk"))["success"]

    await _set_state(hass, STATE_ON)
    await _advance(hass, freezer, DURATION[Activity.REST] + 1)
    assert (await _room(client))["resident"]["activity"] == Activity.DESK
    await client.close()
    await _advance(hass, freezer, read_seconds)
    await _set_state(hass, STATE_OFF)

    # Reconnecting is an observation. It cannot generate another OFF event.
    client = await hass_ws_client()
    room = await _room(client)
    assert room["resident"]["activity"] == activity
    assert room["book"]["trace"]["location"] == location
    assert room["book"]["trace"]["reason"] == reason
    if activity == Activity.CHAIR:
        assert room["resident"]["position"] == room["chair"]["spots"]["window"]
        assert room["book"]["position"] == [67, 29]
    assert room["lamp"]["state"] == STATE_OFF
    assert calls == [LIGHT]
    await client.close()

    # A reload reads the real off state and restores the original trace.
    assert await hass.config_entries.async_unload(entry.entry_id)
    await _advance(hass, freezer, 900)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client()
    restored = await _room(client)
    assert restored == room
    await client.close()

    # Let the next reading begin before observing another physical lights-out.
    await _set_state(hass, STATE_ON)
    await _advance(hass, freezer, DURATION[activity] + DURATION[Activity.REST] + 2)
    assert entry.runtime_data.room.trace is None
    await _set_state(hass, STATE_OFF)
    assert entry.runtime_data.room.trace.at > room["book"]["trace"]["at"]


async def test_unknown_to_off_does_not_create_trace(hass, entry, freezer):
    """The previous light state must be known ON to count as lights-out."""
    runtime = entry.runtime_data
    runtime.async_bind(LIGHT)
    runtime.room.tutorial = Tutorial.DONE
    await _set_state(hass, STATE_ON)
    await _advance(hass, freezer, DURATION[Activity.REST] + 1)
    assert runtime.room.resident.activity == Activity.DESK
    await _set_state(hass, "unavailable")
    await _set_state(hass, STATE_OFF)
    assert runtime.room.trace is None
    assert runtime.room.resident.activity == Activity.DESK


async def test_room_updates_in_an_open_panel(hass, entry, hass_ws_client):
    """Observers receive real state changes without commands back to the light."""
    runtime = entry.runtime_data
    runtime.async_bind(LIGHT)
    connection = await hass_ws_client()
    assert (await _room(connection))["lamp"]["state"] == STATE_OFF
    hass.states.async_set(LIGHT, STATE_ON, context=Context())
    await hass.async_block_till_done()
    event = await connection.receive_json()
    assert event["event"]["lamp"]["state"] == STATE_ON


async def test_subscribe_during_reload(hass, entry, hass_ws_client):
    """A reconnect during reload receives the room as soon as it is ready."""
    assert await hass.config_entries.async_unload(entry.entry_id)
    client = await hass_ws_client()
    assert await _room(client) is None
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert (await client.receive_json())["event"]["id"] == "home"


async def test_tutorial_restarts_confirmation_if_light_is_already_off(hass, entry):
    """Mirroring an off lamp at startup keeps the unfinished tutorial usable."""
    entry.runtime_data.async_bind(LIGHT)
    entry.runtime_data.room.tutorial = Tutorial.EXTERNAL_OFF
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert entry.runtime_data.room.tutorial == Tutorial.GAME_ON
    assert entry.runtime_data.room.trace is None


async def test_tutorial_waits_for_delayed_state_without_sending_again(
    hass, entry, hass_ws_client
):
    """Cloud light acknowledgements do not substitute for real state feedback."""
    calls = []

    @callback
    def turn_on(call):
        calls.append(call)

    hass.services.async_register("light", "turn_on", turn_on)
    entry.runtime_data.async_bind(LIGHT)
    client = await hass_ws_client()
    assert (await _command(client, "light", entity_id=LIGHT, on=True))["success"]
    assert entry.runtime_data.room.tutorial == Tutorial.GAME_ON
    repeated = await _command(client, "light", entity_id=LIGHT, on=True)
    assert repeated["error"]["message"] == "light_busy"
    assert len(calls) == 1
    await _set_state(hass, STATE_ON)
    assert entry.runtime_data.room.tutorial == Tutorial.EXTERNAL_OFF


async def test_linked_lamp_and_fixture_follow_repeated_changes(
    hass, entry, hass_ws_client
):
    """HomeLife and external changes update both representations of a light."""
    calls = []

    @callback
    def set_light(call):
        state = STATE_ON if call.service == "turn_on" else STATE_OFF
        calls.append(state)
        hass.states.async_set(LIGHT, state, context=call.context)

    hass.services.async_register("light", "turn_on", set_light)
    hass.services.async_register("light", "turn_off", set_light)
    controller = await hass_ws_client()
    observer = await hass_ws_client()
    assert (await _command(controller, "bind", entity_id=LIGHT))["success"]
    fixture = await _command(controller, "add_fixture", room_id="home", x=55, y=35)
    fixture_id = fixture["result"]["light_id"]
    assert (
        await _command(controller, "bind_fixture", light_id=fixture_id, entity_id=LIGHT)
    )["success"]
    await _room(observer)
    for output, state in (
        ("light", STATE_ON),
        ("light", STATE_OFF),
        ("set_fixture", STATE_ON),
    ):
        data = {"light_id": fixture_id} if output == "set_fixture" else {}
        assert (
            await _command(
                controller, output, entity_id=LIGHT, on=state == STATE_ON, **data
            )
        )["success"]
        snapshot = (await observer.receive_json())["event"]
        assert (
            snapshot["lamp"]["state"]
            == snapshot["apartment"]["lights"][0]["state"]
            == state
        )
    await _set_state(hass, STATE_OFF)
    snapshot = (await observer.receive_json())["event"]
    assert (
        snapshot["lamp"]["state"]
        == snapshot["apartment"]["lights"][0]["state"]
        == STATE_OFF
    )
    assert calls == [STATE_ON, STATE_OFF, STATE_ON]
    assert snapshot["tutorial"] == "done"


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
    assert restored["apartment"] == apartment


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
    assert (await _room(await hass_ws_client()))["apartment"] == before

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
    assert (await _room(await hass_ws_client()))["apartment"] == after


async def test_chair_placement_and_removal_persist_before_light_setup(
    hass, entry, hass_ws_client
):
    """Furniture placement can be used independently of the light tutorial."""
    client = await hass_ws_client()
    assert (await _command(client, "chair", spot="window"))["success"]
    assert (await _command(client, "chair", spot=None))["success"]
    chair = (await _room(await hass_ws_client()))["chair"]
    assert chair["spot"] is None
    assert chair["position"] is None

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert (await _room(await hass_ws_client()))["chair"] == chair
    client = await hass_ws_client()
    assert (await _command(client, "chair", spot="corner"))["success"]
    assert (await _room(await hass_ws_client()))["chair"]["position"] == chair["spots"][
        "corner"
    ]


async def test_free_furniture_placement_survives_reload(hass, entry, hass_ws_client):
    """All objects use room coordinates and old moves cannot overwrite a new one."""
    client = await hass_ws_client()
    initial = (await _room(await hass_ws_client()))["apartment"]["furniture"]
    chair = next(item for item in initial if item["id"] == "chair")
    move = {
        "item_id": chair["id"],
        "expected_x": chair["x"],
        "expected_y": chair["y"],
        "x": 76,
        "y": 65,
    }
    assert (await _command(client, "move_furniture", **move))["success"]
    stale = await _command(client, "move_furniture", **(move | {"x": 67}))
    assert stale["error"]["message"] == "furniture_moved"
    stale_room = await _command(
        client,
        "move_furniture",
        item_id=chair["id"],
        expected_x=76,
        expected_y=65,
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
        client, "add_furniture", room_id="home", kind="bed", x=58, y=31
    )
    table = await _command(
        client, "add_furniture", room_id="kitchen", kind="table", x=45, y=69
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
            expected_y=69,
            x=60,
            y=60,
        )
    )["success"]
    saved = await _room(await hass_ws_client())
    assert saved["chair"]["spot"] is None
    assert saved["chair"]["position"] == [76, 65]
    by_id = {item["id"]: item for item in saved["apartment"]["furniture"]}
    assert by_id[bed["result"]["item_id"]] | {"kind": "bed"} == {
        "id": bed["result"]["item_id"],
        "room_id": "home",
        "kind": "bed",
        "x": 58,
        "y": 31,
    }
    assert by_id[table["result"]["item_id"]] == {
        "id": table["result"]["item_id"],
        "room_id": "home",
        "kind": "table",
        "x": 60,
        "y": 60,
    }

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    restored = await _room(await hass_ws_client())
    assert restored["chair"] == saved["chair"]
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

    # Delete all starter objects and all starter openings & structural doors
    for item in initial["furniture"]:
        assert (await _command(client, "remove_furniture", item_id=item["id"]))[
            "success"
        ]
    for op in initial["openings"]:
        assert (await _command(client, "remove_opening", opening_id=op["id"]))[
            "success"
        ]
    for door in initial["doors"]:
        assert (
            await _command(
                client, "remove_door", x=door["x"], y=door["y"], axis=door["axis"]
            )
        )["success"]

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
    assert snapshot["doors"] and len(snapshot["doors"]) == 1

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


async def test_mori_visits_the_room_beyond_the_shared_door(
    hass, entry, hass_ws_client, freezer
):
    """The plan receives outbound, visiting and return phases during a rest."""
    client = await hass_ws_client()
    created = await _command(client, "add_fixture", room_id="home", x=50, y=50)
    assert (
        await _command(
            client,
            "set_fixture",
            light_id=created["result"]["light_id"],
            entity_id=None,
            on=True,
        )
    )["success"]
    watcher = await hass_ws_client()
    assert (await _room(watcher))["resident"]["visit"] is None
    for seconds, phase in ((7, "out"), (3, "visit"), (12, "back")):
        await _advance(hass, freezer, seconds)
        resident = (await watcher.receive_json())["event"]["resident"]
        assert resident["activity"] == Activity.REST
        assert resident["visit"]["phase"] == phase
        assert resident["visit"]["room_id"] == "hall"
        assert resident["visit"]["door"] == [3, 2.62]

    await _advance(hass, freezer, 3)
    assert (await watcher.receive_json())["event"]["resident"]["visit"] is None
    await _advance(hass, freezer, DURATION[Activity.REST] - 25)
    assert (await watcher.receive_json())["event"]["resident"][
        "activity"
    ] == Activity.DESK


async def test_shared_real_ceiling_light(hass, entry, hass_ws_client):
    """One Home Assistant light can update multiple rooms with a single call."""
    calls = []

    @callback
    def turn_on(call):
        calls.append(call.data["entity_id"])
        hass.states.async_set(LIGHT, STATE_ON, context=call.context)

    hass.services.async_register("light", "turn_on", turn_on)
    client = await hass_ws_client()
    fixtures = []
    for room_id in ("kitchen", "hall"):
        result = await _command(client, "add_fixture", room_id=room_id, x=50, y=50)
        light_id = result["result"]["light_id"]
        fixtures.append(light_id)
        assert (
            await _command(client, "bind_fixture", light_id=light_id, entity_id=LIGHT)
        )["success"]
    assert not (
        await _command(
            client, "set_fixture", light_id=fixtures[0], entity_id=None, on=True
        )
    )["success"]
    assert (
        await _command(
            client, "set_fixture", light_id=fixtures[0], entity_id=LIGHT, on=True
        )
    )["success"]
    assert calls == [LIGHT]
    await _set_state(hass, STATE_OFF)
    watcher = await hass_ws_client()
    assert [
        item["state"] for item in (await _room(watcher))["apartment"]["lights"]
    ] == [STATE_OFF, STATE_OFF]
    await _set_state(hass, STATE_ON)
    updated = (await watcher.receive_json())["event"]["apartment"]
    assert {space["id"] for space in updated["spaces"] if space["lit"]} == {
        "kitchen",
        "hall",
    }
    assert [item["state"] for item in updated["lights"]] == [STATE_ON, STATE_ON]
    assert calls == [LIGHT]


async def test_mori_reads_by_a_ceiling_light_without_pairing_a_lamp(
    hass, entry, hass_ws_client, freezer
):
    """A room-wide fixture alone can light up the bedroom and trigger a trace."""
    client = await hass_ws_client()
    created = await _command(client, "add_fixture", room_id="home", x=50, y=35)
    request = {"light_id": created["result"]["light_id"], "entity_id": None}
    assert (await _command(client, "set_fixture", on=True, **request))["success"]
    await _advance(hass, freezer, DURATION[Activity.REST] + 1)
    assert entry.runtime_data.room.resident.activity == Activity.DESK
    assert (await _command(client, "set_fixture", on=False, **request))["success"]
    assert entry.runtime_data.room.trace is not None
    assert entry.runtime_data.room.trace.location == "chair"


@pytest.mark.parametrize("spot", [None, "window"])
async def test_v2_chair_migrates_to_furniture(hass, hass_storage, hass_ws_client, spot):
    """A missing or previously moved chair retains its placement across the upgrade."""
    apartment = Apartment.starter().dump()
    del apartment["furniture"]
    now = dt_util.utcnow().timestamp()
    hass_storage["homelife.room"] = {
        "key": "homelife.room",
        "version": 2,
        "minor_version": 1,
        "data": {
            "saved_at": now,
            "apartment": apartment,
            "light_id": None,
            "tutorial": "connect",
            "chair_spot": spot,
            "resident": {"activity": "rest", "updated_at": now},
            "trace": None,
        },
    }
    entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    room = await _room(await hass_ws_client())
    assert room["chair"]["spot"] == spot
    assert room["apartment"]["furniture"] == (
        [{"id": "chair", "room_id": "home", "kind": "chair", "x": 52, "y": 34}]
        if spot
        else []
    )


async def test_legacy_bedroom_storage_migrates(hass, hass_storage, hass_ws_client):
    """The V1 chair, trace and light survive insertion into the floor plan."""
    now = dt_util.utcnow().timestamp()
    hass_storage["homelife.room"] = {
        "key": "homelife.room",
        "version": 1,
        "minor_version": 1,
        "data": {
            "saved_at": now - 2,
            "light_id": LIGHT,
            "tutorial": "done",
            "chair_spot": "corner",
            "resident": {
                "activity": "sleep",
                "fatigue": 62,
                "updated_at": now - 10,
                "due_at": now + 80,
            },
            "trace": {
                "location": "desk",
                "activity": "sleep",
                "reason": "tired",
                "at": now - 10,
            },
        },
    }
    await _set_state(hass, STATE_OFF)
    entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    room = await _room(await hass_ws_client())
    assert room["lamp"]["entity_id"] == LIGHT
    assert room["chair"]["spot"] == "corner"
    assert {
        "id": "chair",
        "room_id": "home",
        "kind": "chair",
        "x": 64,
        "y": 76,
    } in room["apartment"]["furniture"]
    assert room["book"]["trace"]["reason"] == "tired"
    assert [space["kind"] for space in room["apartment"]["spaces"]] == [
        "bedroom",
        "hallway",
        "kitchen",
    ]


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


async def test_direct_real_fixture_creation_and_validation(hass, entry, hass_ws_client):
    """Creation is atomic, requires no lamp and never calls the light service."""
    calls = []

    @callback
    def turn_on(call):
        calls.append(call.data["entity_id"])
        hass.states.async_set(LIGHT, STATE_ON, context=call.context)

    hass.services.async_register("light", "turn_on", turn_on)
    client = await hass_ws_client()
    command = {"room_id": "home", "x": 50, "y": 50, "entity_id": LIGHT}
    invalid = await _command(
        client, "add_fixture", **{**command, "entity_id": "light.missing"}
    )
    assert not invalid["success"]
    assert not entry.runtime_data.apartment.lights
    created = await _command(client, "add_fixture", **command)
    assert created["success"]
    fixture_id = created["result"]["light_id"]
    duplicate = await _command(client, "add_fixture", **command)
    assert duplicate["error"]["message"] == "duplicate_room_light"
    assert len(entry.runtime_data.apartment.lights) == 1
    virtual = await _command(client, "add_fixture", room_id="home", x=20, y=20)
    virtual_id = virtual["result"]["light_id"]
    duplicate_bind = await _command(
        client, "bind_fixture", light_id=virtual_id, entity_id=LIGHT
    )
    assert duplicate_bind["error"]["message"] == "duplicate_room_light"
    assert entry.runtime_data.apartment.lights[virtual_id].entity_id is None
    assert not (
        await _command(
            client, "set_fixture", light_id=fixture_id, entity_id="light.other", on=True
        )
    )["success"]
    assert (await _command(client, "add_fixture", **{**command, "room_id": "hall"}))[
        "success"
    ]
    assert calls == []
    assert entry.runtime_data.room.light_id is None
    assert (
        await _command(
            client, "set_fixture", light_id=fixture_id, entity_id=LIGHT, on=True
        )
    )["success"]
    assert calls == [LIGHT]
    assert (
        await _command(client, "bind_fixture", light_id=fixture_id, entity_id=None)
    )["success"]
    assert calls == [LIGHT]
    await client.close()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    fixtures = entry.runtime_data.apartment.lights
    assert fixtures[fixture_id].entity_id is None
    assert (
        next(light for light in fixtures.values() if light.room_id == "hall").entity_id
        == LIGHT
    )


async def test_light_picker_area_and_state(hass, entry, hass_ws_client):
    """Picker data includes entity area over device area and observed state."""
    from homeassistant.helpers import area_registry as ar
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er

    areas = ar.async_get(hass)
    device_area = areas.async_create("Device room")
    entity_area = areas.async_create("Entity room")
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={(DOMAIN, "device")},
    )
    dr.async_get(hass).async_update_device(device.id, area_id=device_area.id)
    registry = er.async_get(hass)
    registered = registry.async_get_or_create(
        "light", DOMAIN, "picker", suggested_object_id="picker", device_id=device.id
    )
    hass.states.async_set(
        registered.entity_id, "unavailable", {"friendly_name": "Picker"}
    )
    client = await hass_ws_client()
    result = (await _command(client, "lights"))["result"]
    assert (
        next(light for light in result if light["entity_id"] == registered.entity_id)[
            "area"
        ]
        == "Device room"
    )
    inherited = next(
        light for light in result if light["entity_id"] == registered.entity_id
    )
    assert inherited["area_id"] == device_area.id
    entity_items = (await _command(client, "entities", domain="light"))["result"]
    assert (
        next(
            item for item in entity_items if item["entity_id"] == registered.entity_id
        )["area_id"]
        == device_area.id
    )
    registry.async_update_entity(
        registered.entity_id, name="Picker", area_id=entity_area.id
    )
    result = (await _command(client, "lights"))["result"]
    item = next(light for light in result if light["entity_id"] == registered.entity_id)
    assert item["area"] == "Entity room"
    assert item["area_id"] == entity_area.id
    entities = (await _command(client, "entities", domain="light"))["result"]
    assert (
        next(item for item in entities if item["entity_id"] == registered.entity_id)[
            "area_id"
        ]
        == entity_area.id
    )
    assert item["state"] == "unavailable"


async def test_switch_binding_controls_lamp_and_ceiling_fixture(
    hass, entry, hass_ws_client
):
    """A linked switch uses switch services, mirrors external changes and survives reload."""
    switch = "switch.bedroom_relay"
    unsupported = "input_boolean.other"
    attributes = {
        "friendly_name": "Bedroom relay",
        "brightness": 82,
        "rgb_color": (1, 2, 3),
    }
    hass.states.async_set(switch, STATE_OFF, attributes)
    hass.states.async_set(unsupported, STATE_ON)
    calls = []

    @callback
    def set_switch(call):
        calls.append((call.service, call.data["entity_id"]))
        hass.states.async_set(
            switch,
            STATE_ON if call.service == "turn_on" else STATE_OFF,
            attributes,
            context=call.context,
        )

    hass.services.async_register("switch", "turn_on", set_switch)
    hass.services.async_register("switch", "turn_off", set_switch)
    client = await hass_ws_client()
    candidates = (await _command(client, "lights"))["result"]
    assert {item["entity_id"] for item in candidates} == {LIGHT, switch}
    assert (await _command(client, "bind", entity_id=unsupported))["error"][
        "message"
    ] == "invalid_light"
    assert (await _command(client, "bind", entity_id=switch))["success"]
    added = await _command(
        client, "add_fixture", room_id="kitchen", x=55, y=35, entity_id=switch
    )
    assert added["success"]
    fixture_id = added["result"]["light_id"]
    assert (await _command(client, "light", entity_id=switch, on=True))["success"]
    await hass.async_block_till_done()
    room = await _room(await hass_ws_client())
    assert room["tutorial"] == "external_off"
    assert room["lamp"]["state"] == room["apartment"]["lights"][0]["state"] == STATE_ON
    assert room["apartment"]["lights"][0]["brightness"] is None
    assert room["apartment"]["lights"][0]["rgb_color"] is None

    hass.states.async_set(switch, STATE_OFF, attributes)
    await hass.async_block_till_done()
    room = await _room(await hass_ws_client())
    assert room["tutorial"] == "done"
    assert room["lamp"]["state"] == room["apartment"]["lights"][0]["state"] == STATE_OFF
    assert calls == [("turn_on", switch)]
    for on in (True, False):
        assert (
            await _command(
                client, "set_fixture", light_id=fixture_id, entity_id=switch, on=on
            )
        )["success"]
        await hass.async_block_till_done()
    assert calls == [("turn_on", switch), ("turn_on", switch), ("turn_off", switch)]

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    room = await _room(await hass_ws_client())
    assert (
        room["lamp"]["entity_id"]
        == room["apartment"]["lights"][0]["entity_id"]
        == switch
    )
    assert room["lamp"]["state"] == room["apartment"]["lights"][0]["state"] == STATE_OFF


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
    assert after["apartment"] == before["apartment"]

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
        LIGHT, STATE_ON, {"brightness": 40, "rgb_color": (240, 30, 10)}
    )
    await hass.async_block_till_done()
    light = (await watcher.receive_json())["event"]["apartment"]["lights"][0]
    assert (light["brightness"], light["rgb_color"]) == (40, [240, 30, 10])
    hass.states.async_set(
        LIGHT, STATE_ON, {"brightness": 999, "rgb_color": (1, 2, 999)}
    )
    await hass.async_block_till_done()
    light = (await watcher.receive_json())["event"]["apartment"]["lights"][0]
    assert light["brightness"] is None and light["rgb_color"] is None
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
    assert entry.runtime_data._bedroom_lit()

    # Move desk lamp to hall, verify persistence, then remove it
    assert (await _command(client, "bind", entity_id=LIGHT))["success"]
    assert (await _command(client, "move_lamp", room_id="hall", x=55, y=45))["success"]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    room = await _room(await hass_ws_client())
    assert room["lamp"]["room_id"] == "hall"
    assert room["lamp"]["position"] == [55, 45]
    assert room["lamp"]["hidden"] is False
    moved_fixture = next(l for l in room["apartment"]["lights"] if l["id"] == light_id)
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


async def test_multi_residents_environment_and_journal(
    hass, entry, hass_ws_client, freezer
):
    """Additional residents, sensor comfort, autonomous activities and journal persist."""
    client = await hass_ws_client()
    # Add person and cat
    alice = await _command(
        client,
        "add_resident",
        name="Alice",
        kind="person_casual",
        room_id="kitchen",
        color="#d57a62",
    )
    assert alice["success"]
    alice_id = alice["result"]["resident_id"]
    coco = await _command(
        client,
        "add_resident",
        name="Coco",
        kind="cat",
        room_id="home",
        color="#e5a365",
    )
    assert coco["success"]
    coco_id = coco["result"]["resident_id"]

    # Validate name and max resident limit (8)
    assert (
        await _command(
            client,
            "add_resident",
            name="   ",
            kind="dog",
            room_id="home",
        )
    )["error"]["message"] == "invalid_resident_name"
    extra_ids = []
    for i in range(6):
        res = await _command(
            client,
            "add_resident",
            name=f"Guest {i}",
            kind="robot",
            room_id="hall",
        )
        assert res["success"]
        extra_ids.append(res["result"]["resident_id"])
    overflow = await _command(
        client, "add_resident", name="TooMany", kind="dog", room_id="home"
    )
    assert overflow["error"]["message"] == "too_many_residents"
    for eid in extra_ids:
        assert (await _command(client, "remove_resident", resident_id=eid))["success"]

    # Update Alice and bind a °F temperature sensor in kitchen (60°F -> 15.6°C = cold!)
    assert (
        await _command(
            client,
            "update_resident",
            resident_id=alice_id,
            name="Alice Kim",
            kind="person_cozy",
            room_id="kitchen",
        )
    )["success"]
    hass.states.async_set(
        "sensor.kitchen_temp_f",
        "60.0",
        {"unit_of_measurement": "°F", "device_class": "temperature"},
    )
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_fridge",
            entity_id="sensor.kitchen_temp_f",
        )
    )["success"]

    # Deleting kitchen relocates Alice's favorite room to home cleanly
    assert (await _command(client, "remove_space", room_id="kitchen"))["success"]

    # Trigger a lights-out journal entry for Mori too
    entry.runtime_data.async_bind(LIGHT)
    entry.runtime_data.room.tutorial = Tutorial.DONE
    await _set_state(hass, STATE_ON)
    await _advance(hass, freezer, DURATION[Activity.REST] + 1)
    await _set_state(hass, STATE_OFF)

    # Rebind a chilly sensor in home and inspect snapshot
    hass.states.async_set(
        "sensor.home_temp",
        "17.0",
        {"unit_of_measurement": "°C", "device_class": "temperature"},
    )
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_bed",
            entity_id="sensor.home_temp",
        )
    )["success"]

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    snap = await _room(await hass_ws_client())
    assert snap["environment"]["room_temperatures"] == {"home": 17.0}
    residents = {r["id"]: r for r in snap["apartment"]["residents"]}
    assert set(residents) == {alice_id, coco_id}
    assert residents[alice_id]["name"] == "Alice Kim"
    assert residents[alice_id]["kind"] == "person_cozy"
    assert residents[alice_id]["room_id"] == "home"
    if residents[coco_id]["current_room_id"] != "home":
        await _advance(hass, freezer, 55)
        snap = await _room(await hass_ws_client())
        residents = {r["id"]: r for r in snap["apartment"]["residents"]}
    assert residents[coco_id]["current_room_id"] == "home"
    assert residents[coco_id]["comfort"] == "cold"

    events = [item["event"] for item in snap["journal"]]
    assert "resident_joined" in events
    assert "resident_left" in events
    assert "rested" in events or "tired" in events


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
        client, "add_furniture", room_id="kitchen", kind="chair", x=50, y=50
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
    added = await _command(
        client, "add_furniture", room_id="home", kind="sofa", x=50, y=50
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
        "x": 50,
        "y": 50,
        "color": "sage",
        "material": "satin",
        "rotation": 0,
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
    moved = rotated | {"x": 60}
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
    chair = before | {"id": "chair", "kind": "chair"}
    unsupported = await _command(
        client, "apply_furniture_history", item_id="chair", expected=chair, desired=None
    )
    assert unsupported["error"]["message"] == "history_unsupported"


async def test_resident_interactions_persist_cooldown_and_do_not_control_devices(
    hass, entry, hass_ws_client, freezer
):
    """Mori and a pet respond locally; reading and HA services are untouched."""
    from dataclasses import asdict
    from unittest.mock import AsyncMock, patch

    client = await hass_ws_client()
    added = await _command(
        client, "add_resident", name="Coco", kind="cat", room_id="home"
    )
    cat_id = added["result"]["resident_id"]
    runtime = entry.runtime_data
    runtime.light = STATE_ON
    cat = runtime.apartment.residents[cat_id]
    cat.fun = 45
    now = dt_util.utcnow().timestamp()
    runtime.room.resident.activity = Activity.DESK
    runtime.room.resident.updated_at = now
    runtime.room.resident.due_at = now + 300
    before = asdict(runtime.room.resident)
    with patch.object(
        type(hass.services), "async_call", new_callable=AsyncMock
    ) as call_service:
        greeting = await _command(
            client, "interact_resident", resident_id="mori", interaction="greet"
        )
        assert greeting["success"]
        assert greeting["result"]["reaction"] == "reading"
        assert asdict(runtime.room.resident) == before
        response = await _command(
            client, "interact_resident", resident_id=cat_id, interaction="pet"
        )
        assert response["success"] and response["result"]["reaction"] == "pet_cat"
        assert cat.fun == 50
        cooldown = await _command(
            client, "interact_resident", resident_id=cat_id, interaction="play"
        )
        assert cooldown["error"]["message"] == "interaction_cooldown"
        assert cat.fun == 50
        assert call_service.await_count == 0
    await runtime.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    snapshot = await _room(await hass_ws_client())
    assert snapshot["resident"]["player"]["bond"] == 1
    pet = next(r for r in snapshot["apartment"]["residents"] if r["id"] == cat_id)
    assert pet["player"]["bond"] == 1 and not pet["player"]["can_interact"]
    assert pet["player"]["reaction"] == "pet_cat"
    await _advance(hass, freezer, 16)
    snapshot = await _room(await hass_ws_client())
    pet = next(r for r in snapshot["apartment"]["residents"] if r["id"] == cat_id)
    assert not pet["player"]["can_interact"] and pet["player"]["reaction"] is None
    await _advance(hass, freezer, 45)
    snapshot = await _room(await hass_ws_client())
    pet = next(r for r in snapshot["apartment"]["residents"] if r["id"] == cat_id)
    assert pet["player"]["can_interact"] and pet["player"]["reaction"] is None


async def test_sleeping_interaction_and_invalid_pet_action(hass, entry, hass_ws_client):
    """Sleeping Mori receives a quiet response without changing their activity."""
    client = await hass_ws_client()
    now = dt_util.utcnow().timestamp()
    runtime = entry.runtime_data
    runtime.room.resident.activity = Activity.SLEEP
    runtime.room.resident.updated_at = now
    runtime.room.resident.due_at = now + 300
    invalid = await _command(
        client, "interact_resident", resident_id="mori", interaction="pet"
    )
    assert invalid["error"]["message"] == "invalid_interaction"
    quiet = await _command(
        client, "interact_resident", resident_id="mori", interaction="greet"
    )
    assert quiet["result"]["reaction"] == "sleepy"
    assert runtime.room.resident.activity == Activity.SLEEP


async def test_sleeping_pet_interaction_does_not_boost_fun(hass, entry, hass_ws_client):
    """A sleepy pet is not woken or rewarded as if active play occurred."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_resident", name="Pip", kind="dog", room_id="home"
    )
    member = entry.runtime_data.apartment.residents[added["result"]["resident_id"]]
    member.energy = 0
    member.fun = 20
    result = await _command(
        client, "interact_resident", resident_id=member.id, interaction="pet"
    )
    assert result["result"]["reaction"] == "sleepy"
    assert member.fun == pytest.approx(20)
    assert member.player_bond == 1


async def test_play_raises_awake_resident_fun(
    hass, entry, hass_ws_client, monkeypatch, freezer
):
    """Playing adds fun and bond for an awake resident."""
    from custom_components.homelife import room_snapshot as room_module

    client = await hass_ws_client()
    added = await _command(
        client, "add_resident", name="Ari", kind="person_casual", room_id="home"
    )
    resident = entry.runtime_data.apartment.residents[added["result"]["resident_id"]]
    resident.fun = 40
    entry.runtime_data.light = STATE_ON
    monkeypatch.setattr(room_module, "resident_room", lambda *args: "home")
    result = await _command(
        client, "interact_resident", resident_id=resident.id, interaction="play"
    )
    assert result["success"] and result["result"]["reaction"] == "play"
    assert resident.fun == pytest.approx(48)
    assert resident.player_bond == 1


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


async def test_collectibles_are_gated_and_survive_resident_deletion_and_restart(
    hass, entry, hass_ws_client
):
    """Gameplay unlocks persist independently of their original residents."""
    client = await hass_ws_client()
    runtime = entry.runtime_data
    blocked = await _command(
        client, "set_room_finishes", room_id="home", wallpaper="blush", floor="default"
    )
    assert blocked["error"]["message"] == "finish_locked"
    a = (
        await _command(
            client, "add_resident", name="A", kind="person_casual", room_id="home"
        )
    )["result"]["resident_id"]
    b = (
        await _command(
            client, "add_resident", name="B", kind="person_casual", room_id="home"
        )
    )["result"]["resident_id"]
    assert (
        await _command(client, "interact_resident", resident_id=a, interaction="greet")
    )["success"]
    first = runtime.apartment.residents[a]
    first.habits["play"] = 4
    first.affinity[b] = 3600
    runtime._collect_memories(dt_util.utcnow().timestamp())
    assert runtime.unlocks == {"blush", "lavender", "gold"}
    assert (
        await _command(
            client,
            "set_room_finishes",
            room_id="home",
            wallpaper="gold",
            floor="default",
        )
    )["success"]
    assert (await _command(client, "remove_resident", resident_id=a))["success"]
    assert (await _command(client, "remove_resident", resident_id=b))["success"]
    await runtime.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    result = await _room(await hass_ws_client())
    assert result["unlocks"] == ["blush", "gold", "lavender"]
    assert (
        next(room for room in result["apartment"]["spaces"] if room["id"] == "home")[
            "wallpaper"
        ]
        == "gold"
    )


async def test_collectibles_migrate_previous_memories_and_bonds(
    hass, entry, monkeypatch
):
    """Older saves retain credit for accomplishments made before collections."""
    runtime = entry.runtime_data
    saved = runtime._storage_data()
    saved.pop("unlocks")
    saved["mori_player"]["bond"] = 1
    saved["memories"] = [{"event": "habit_memory"}, {"event": "friend_memory"}]

    async def load():
        return saved

    monkeypatch.setattr(runtime.store, "async_load", load)
    await runtime.async_load()
    assert runtime.unlocks == {"blush", "lavender", "gold"}


async def test_season_uses_local_date_hemisphere_and_persists_once(
    hass, entry, monkeypatch
):
    """Season changes use HA local date, and journal entries survive reload once."""
    from datetime import UTC, datetime
    from zoneinfo import ZoneInfo

    runtime = entry.runtime_data
    monkeypatch.setattr(
        dt_util, "as_local", lambda value: value.astimezone(ZoneInfo("Asia/Seoul"))
    )
    timestamp = datetime(2026, 2, 28, 16, 0, tzinfo=UTC).timestamp()
    monkeypatch.setattr(hass.config, "latitude", 37.5)
    assert runtime._season(timestamp)[0] == "spring"
    monkeypatch.setattr(hass.config, "latitude", -33.8)
    assert runtime._season(timestamp)[0] == "autumn"
    runtime.season_marker = None
    runtime._record_season(timestamp)
    runtime._record_season(timestamp + 10)
    assert sum(event["event"] == "season_autumn" for event in runtime.journal) == 1
    data = runtime._storage_data()
    assert data["season_marker"] == "2026:autumn"

    async def load():
        return data

    monkeypatch.setattr(runtime.store, "async_load", load)
    await runtime.async_load()
    runtime._record_season(timestamp + 20)
    assert sum(event["event"] == "season_autumn" for event in runtime.journal) == 1
    december = datetime(2026, 12, 20, tzinfo=UTC).timestamp()
    january = datetime(2027, 1, 20, tzinfo=UTC).timestamp()
    assert runtime._season(december)[1] == runtime._season(january)[1]


async def test_no_snapshot_without_subscribers(hass, entry, freezer):
    """An idle room does not build or send snapshots."""
    runtime = entry.runtime_data
    with patch.object(RoomRuntime, "snapshot", autospec=True) as snapshot:
        await _set_state(hass, STATE_ON)
        await _advance(hass, freezer, 120)
        assert snapshot.call_count == 0
    assert hass.data[DOMAIN]["subscribers"] == 0
    assert runtime._timer is not None


async def test_subscribers_receive_updates_and_unsubscribe_counts(
    hass, entry, hass_ws_client
):
    """Each subscription counts once and releases on unsubscribe."""
    client = await hass_ws_client()
    await _room(client)
    other = await hass_ws_client()
    await _room(other)
    assert hass.data[DOMAIN]["subscribers"] == 2
    entry.runtime_data.async_bind(LIGHT)
    await _set_state(hass, STATE_ON)
    assert (await client.receive_json())["type"] == "event"
    assert (await other.receive_json())["type"] == "event"
    await client.send_json_auto_id({"type": "unsubscribe_events", "subscription": 1})
    while "success" not in (response := await client.receive_json()):
        pass
    assert response["success"]
    assert hass.data[DOMAIN]["subscribers"] == 1
    await other.close()
    await hass.async_block_till_done()
    assert hass.data[DOMAIN]["subscribers"] == 0


async def test_subscription_survives_reload_with_correct_count(
    hass, entry, hass_ws_client
):
    """Unload does not drop or double-count a live subscription."""
    client = await hass_ws_client()
    await _room(client)
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert (await client.receive_json())["event"] is None
    assert hass.data[DOMAIN]["subscribers"] == 1
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert (await client.receive_json())["event"]["id"] == "home"
    assert hass.data[DOMAIN]["subscribers"] == 1


async def test_bound_sensor_updates_are_coalesced(hass, entry, hass_ws_client, freezer):
    """Rapid bound-sensor updates publish once; unrelated attributes are ignored."""
    sensor = "sensor.desk_power"
    hass.states.async_set(sensor, "1", {"unit_of_measurement": "W"})
    client = await hass_ws_client()
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_fridge",
            entity_id=sensor,
        )
    )["success"]
    await _room(client)
    with patch.object(
        RoomRuntime, "snapshot", autospec=True, side_effect=RoomRuntime.snapshot
    ) as snapshot:
        for value in range(2, 8):
            hass.states.async_set(sensor, str(value), {"unit_of_measurement": "W"})
        await hass.async_block_till_done()
        # The first update is pushed at once; the rest wait for one trailing push.
        assert snapshot.call_count == 1
        await _advance(hass, freezer, 1.5)
        assert snapshot.call_count == 2
        pushed = [await client.receive_json() for _ in range(2)]
        assert (
            pushed[-1]["event"]["apartment"]["bindings"]["furniture:starter_fridge"][
                "state"
            ]
            == "7"
        )
        hass.states.async_set(
            sensor, "7", {"unit_of_measurement": "W", "last_seen": "x"}
        )
        await _advance(hass, freezer, 1.5)
        assert snapshot.call_count == 2


def _seed_room(hass_storage, **overrides):
    """Store a current-version save whose apartment carries one extra sofa."""
    apartment = Apartment.starter().dump()
    apartment["furniture"].append(
        {"id": "sofa1", "room_id": "home", "kind": "sofa", "x": 20, "y": 60}
    )
    now = dt_util.utcnow().timestamp()
    data = {
        "saved_at": now,
        "apartment": apartment,
        "light_id": None,
        "tutorial": "connect",
        "chair_spot": "rug",
        "resident": {"activity": "rest", "updated_at": now},
        "trace": None,
        **overrides,
    }
    hass_storage["homelife.room"] = {
        "key": "homelife.room",
        "version": 3,
        "minor_version": 1,
        "data": data,
    }
    return data


def _backups(hass_storage):
    return {
        key: value
        for key, value in hass_storage.items()
        if key.startswith("homelife.room.corrupt_")
    }


async def _setup_seeded(hass, hass_ws_client):
    entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    return await _room(await hass_ws_client())


async def test_missing_room_keys_keep_the_apartment(
    hass, hass_storage, hass_ws_client, caplog
):
    """A save that lost its room part still restores the world."""
    data = _seed_room(hass_storage, light_id=LIGHT)
    del data["resident"], data["trace"]
    room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" in [item["id"] for item in room["apartment"]["furniture"]]
    assert room["lamp"]["entity_id"] is None
    assert "Reset the Mori room" in caplog.text
    backups = _backups(hass_storage)
    assert len(backups) == 1
    assert next(iter(backups)) in caplog.text
    assert next(iter(backups.values()))["data"]["light_id"] == LIGHT


async def test_bad_tutorial_value_resets_only_the_room(
    hass, hass_storage, hass_ws_client
):
    """An unknown tutorial step is a room fault, not an apartment fault."""
    _seed_room(hass_storage, tutorial="nonsense", light_id=LIGHT)
    room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" in [item["id"] for item in room["apartment"]["furniture"]]
    assert room["lamp"]["entity_id"] is None
    assert len(_backups(hass_storage)) == 1


@pytest.mark.parametrize("garbage", [None, "oops", 7, {"spaces": 3}, {}])
async def test_garbage_apartment_falls_back_to_the_starter(
    hass, hass_storage, hass_ws_client, garbage, caplog
):
    """An unreadable apartment is replaced by the starter and preserved."""
    _seed_room(hass_storage, apartment=garbage)
    room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" not in [item["id"] for item in room["apartment"]["furniture"]]
    assert "apartment and Mori room" in caplog.text
    (backup,) = _backups(hass_storage).values()
    assert backup["data"]["apartment"] == garbage


async def test_non_dict_save_is_preserved_and_reset(hass, hass_storage, hass_ws_client):
    """Even a save that is not a dictionary cannot block setup."""
    _seed_room(hass_storage)
    hass_storage["homelife.room"]["data"] = ["not", "a", "dict"]
    room = await _setup_seeded(hass, hass_ws_client)
    assert room["apartment"]["spaces"]
    assert len(_backups(hass_storage)) == 1


async def test_wrong_optional_types_do_not_crash_the_load(
    hass, hass_storage, hass_ws_client
):
    """Optional fields of the wrong type fall back to empty values."""
    _seed_room(
        hass_storage,
        journal="nope",
        memories=5,
        unlocks=3,
        mori_player=[1],
        lamp_position="x",
        lamp_room_id=["a"],
        weather_entity_id=4,
        season_marker=[],
    )
    room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" in [item["id"] for item in room["apartment"]["furniture"]]
    assert not _backups(hass_storage)


async def test_malformed_furniture_item_is_skipped(
    hass, hass_storage, hass_ws_client, caplog
):
    """One broken furniture entry costs only that entry."""
    data = _seed_room(hass_storage)
    data["apartment"]["furniture"].append({"id": "broken", "kind": "sofa"})
    data["apartment"]["furniture"].append("junk")
    room = await _setup_seeded(hass, hass_ws_client)
    ids = [item["id"] for item in room["apartment"]["furniture"]]
    assert "sofa1" in ids
    assert "broken" not in ids
    assert "Skipping malformed saved furniture" in caplog.text
    assert not _backups(hass_storage)


async def test_valid_save_restores_without_a_backup(hass, hass_storage, hass_ws_client):
    """A healthy save is neither reset nor copied."""
    _seed_room(hass_storage, light_id=LIGHT, tutorial="done", chair_spot="window")
    await _set_state(hass, STATE_OFF)
    room = await _setup_seeded(hass, hass_ws_client)
    assert room["lamp"]["entity_id"] == LIGHT
    assert room["chair"]["spot"] == "window"
    assert "sofa1" in [item["id"] for item in room["apartment"]["furniture"]]
    assert not _backups(hass_storage)


async def test_failing_migration_falls_back_and_copies_the_file(
    hass, hass_storage, hass_ws_client, caplog
):
    """A save that cannot be migrated cannot block setup, and the file is kept."""
    _seed_room(hass_storage)
    with (
        patch(
            "custom_components.homelife.room.ApartmentStore._async_migrate_func",
            side_effect=ValueError("bad legacy save"),
        ),
        patch("custom_components.homelife.room_storage.shutil.copyfile") as copy,
    ):
        hass_storage["homelife.room"]["version"] = 2
        room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" not in [item["id"] for item in room["apartment"]["furniture"]]
    assert room["apartment"]["spaces"]
    source, target = copy.call_args.args
    assert source.endswith("homelife.room")
    assert target.rsplit("homelife.room.", 1)[1].startswith("corrupt_")
    assert target.rsplit("/", 1)[-1].rsplit("\\", 1)[-1] in caplog.text


async def test_failing_migration_tolerates_a_missing_file(
    hass, hass_storage, hass_ws_client, caplog
):
    """A failed raw-file copy only warns."""
    _seed_room(hass_storage)
    hass_storage["homelife.room"]["version"] = 2
    with (
        patch(
            "custom_components.homelife.room.ApartmentStore._async_migrate_func",
            side_effect=TypeError("bad legacy save"),
        ),
        patch(
            "custom_components.homelife.room_storage.shutil.copyfile",
            side_effect=FileNotFoundError("gone"),
        ),
    ):
        room = await _setup_seeded(hass, hass_ws_client)
    assert room["apartment"]["spaces"]
    assert "could not back up the old file" in caplog.text


async def test_storage_data_does_not_advance_simulation(hass, entry, freezer):
    """Serializing is read-only; only explicit simulation steps advance state."""
    runtime = entry.runtime_data
    runtime.async_add_resident("Ann", "person_casual", "home")
    runtime.async_add_resident("Bo", "cat", "home")
    await _advance(hass, freezer, 10)
    freezer.tick(timedelta(hours=2))

    def state():
        return (
            runtime.apartment.dump(),
            list(runtime.journal),
            list(runtime.memories),
            set(runtime.unlocks),
        )

    before = state()
    first = runtime._storage_data()
    freezer.tick(timedelta(hours=1))
    runtime._storage_data()
    assert state() == before
    assert first["apartment"] == before[0]
    # An explicit step does advance the world.
    runtime._advance_world(dt_util.utcnow().timestamp())
    assert runtime.apartment.dump() != before[0]
