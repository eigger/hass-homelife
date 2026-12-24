"""Exercise the panel lifecycle, auth, lighting and WebSocket subscriptions."""

from unittest.mock import patch

import pytest
from homeassistant.components import frontend, lovelace
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace.resources import RESOURCE_STORAGE_KEY
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import Context, callback
from homeassistant.loader import async_get_integration
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.const import DOMAIN
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import OnboardingStep

from .helpers import LIGHT, _advance, _command, _room, _set_state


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
    assert config.call_count == 2
    assert config.call_args_list[0].args[0] == f"/homelife_frontend/{version}"
    assert config.call_args_list[0].kwargs["cache_headers"] is True
    assert config.call_args_list[1].args[0] == "/homelife_frontend/latest"
    assert config.call_args_list[1].kwargs["cache_headers"] is False


async def test_panel_lifecycle(hass, entry, hass_client, hass_ws_client):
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
    from pathlib import Path

    frontend_root = (
        Path(__file__).resolve().parents[3]
        / "custom_components"
        / "homelife"
        / "frontend"
    )
    assets = sorted(
        path.relative_to(frontend_root).as_posix()
        for path in frontend_root.rglob("*")
        if path.is_file() and path.suffix in (".js", ".css")
    )
    assert len(assets) >= 40
    for asset in assets:
        assert (await client.get(f"{frontend_path}/{asset}")).status == 200
    ws_client = await hass_ws_client()
    await ws_client.send_json_auto_id({"type": "lovelace/resources"})
    (card_resource,) = (await ws_client.receive_json())["result"]
    assert card_resource["type"] == "module"
    assert card_resource["url"] == "/homelife_frontend/latest/lovelace-card.js"
    assert (await client.get(card_resource["url"])).status == 200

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
    assert hass.data[lovelace.LOVELACE_DATA].resources.async_items() == [card_resource]
    await hass.config_entries.async_remove(entry.entry_id)
    assert not hass.data[lovelace.LOVELACE_DATA].resources.async_items()


@pytest.mark.parametrize("manual_path", ["latest", "current", "1.0.0"])
async def test_existing_card_resource(hass, hass_storage, manual_path):
    """Reuse persisted manual resources and repair outdated versioned URLs."""
    version = str((await async_get_integration(hass, DOMAIN)).version)
    path = version if manual_path == "current" else manual_path
    url = f"/homelife_frontend/{path}/lovelace-card.js?v=123"
    manual = {"id": "homelife", "url": url, "type": "module"}
    unrelated = {"id": "other", "url": "/local/other-card.js", "type": "module"}
    hass_storage[RESOURCE_STORAGE_KEY] = {
        "key": RESOURCE_STORAGE_KEY,
        "version": 1,
        "data": {"items": [manual, unrelated]},
    }
    config_entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    config_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(config_entry.entry_id)

    await hass.config_entries.async_remove(config_entry.entry_id)
    if manual_path == "1.0.0":
        url = "/homelife_frontend/latest/lovelace-card.js"
    assert hass.data[lovelace.LOVELACE_DATA].resources.async_items() == [
        {**manual, "url": url},
        unrelated,
    ]


async def test_edited_card_resource_survives_removal(hass, entry):
    """Keep the resource if the user changed its URL after creation."""
    resources = hass.data[lovelace.LOVELACE_DATA].resources
    resource_id = entry.data["card_resource_id"]
    url = "/local/custom-card.js"
    await resources.async_update_item(resource_id, {"url": url})
    await hass.config_entries.async_remove(entry.entry_id)
    assert resources.async_items() == [
        {"id": resource_id, "url": url, "type": "module"}
    ]


async def test_yaml_card_resources(hass):
    """The integration loads with YAML-managed resources."""
    assert await async_setup_component(
        hass, "lovelace", {"lovelace": {"resource_mode": "yaml"}}
    )
    config_entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    config_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    assert hass.data[lovelace.LOVELACE_DATA].resources.async_items() == []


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
        ("add_furniture", {"room_id": "home", "kind": "bed", "x": 50, "y": 50}),
        (
            "move_furniture",
            {
                "item_id": "starter_chair",
                "x": 50,
                "y": 50,
                "expected_x": 42,
                "expected_y": 51,
            },
        ),
        ("remove_furniture", {"item_id": "starter_chair"}),
        (
            "apply_furniture_history",
            {"item_id": "starter_chair", "expected": None, "desired": None},
        ),
        ("add_space", {"anchor": "hall", "kind": "living", "side": "north"}),
        ("rename_space", {"room_id": "home", "name": "Study"}),
        ("set_room_finishes", {"room_id": "home", "wallpaper": "sage", "floor": "oak"}),
        (
            "set_furniture_finish",
            {"item_id": "starter_chair", "color": "sage", "material": "matte"},
        ),
        (
            "set_opening_finish",
            {"opening_id": "starter_win_bed_n", "color": "oak"},
        ),
        (
            "set_door_finish",
            {"x": 3.0, "y": 1.5, "axis": "vertical", "color": "sage"},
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
            {
                "target_type": "furniture",
                "target_id": "starter_chair",
                "entity_id": LIGHT,
            },
        ),
        ("toggle_object", {"target_type": "furniture", "target_id": "starter_chair"}),
        (
            "control_object",
            {
                "target_type": "furniture",
                "target_id": "starter_chair",
                "link": "0",
                "control": "brightness",
                "value": 50,
            },
        ),
        (
            "control_vacuum",
            {"item_id": "starter_chair", "entity_id": "vacuum.r", "control": "start"},
        ),
        ("rotate_furniture", {"item_id": "starter_chair"}),
        (
            "rename_object",
            {
                "target_type": "furniture",
                "target_id": "starter_chair",
                "name": "Cozy Chair",
            },
        ),
        (
            "add_resident",
            {"name": "Mimi", "kind": "cat", "room_id": "home"},
        ),
        (
            "update_resident",
            {"resident_id": "missing", "name": "Mimi"},
        ),
        ("place_work", {"work_id": "mori:1", "expected": None, "desk": None}),
        ("set_auto_display", {"enabled": False}),
        ("remove_resident", {"resident_id": "missing"}),
        ("remove_space", {"room_id": "kitchen"}),
        ("reset_world", {"preset": "minimal"}),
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
    assert entry.runtime_data.onboarding.light_id is None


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
    assert snapshot["onboarding"]["state"] == "done"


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
    assert entry.runtime_data.onboarding.light_id is None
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
    assert room["onboarding"]["state"] == "external_off"
    assert room["lamp"]["state"] == room["apartment"]["lights"][0]["state"] == STATE_ON
    assert room["apartment"]["lights"][0]["brightness"] is None
    assert room["apartment"]["lights"][0]["rgb_color"] is None

    hass.states.async_set(switch, STATE_OFF, attributes)
    await hass.async_block_till_done()
    room = await _room(await hass_ws_client())
    assert room["onboarding"]["state"] == "done"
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
    # Step to an instant clear of the 55 s movement and 15 min routine wakes, so
    # no resident schedule wake falls inside the 3 s this test advances.
    start = int(dt_util.utcnow().timestamp()) + 1
    while not (5 <= start % 55 <= 40 and 5 <= start % 900 <= 890):
        start += 1
    freezer.move_to(dt_util.utc_from_timestamp(start))
    hass.states.async_set(sensor, "1", {"unit_of_measurement": "W"})
    # Hold Mori still so resident schedule wakes do not add snapshots here.
    entry.runtime_data.onboarding.state = OnboardingStep.GAME_ON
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


async def test_toggle_object_covers_all_domains_and_errors(hass, entry, hass_ws_client):
    """Toggling objects dispatches domain services and rejects invalid/busy calls."""
    import asyncio

    from homeassistant.core import Context

    client = await hass_ws_client()
    runtime = entry.runtime_data
    calls = []

    cases = [
        ("light.obj_light", "off", "light", "turn_on", "on", "turn_off"),
        ("switch.obj_switch", "off", "switch", "turn_on", "on", "turn_off"),
        ("fan.obj_fan", "off", "fan", "turn_on", "on", "turn_off"),
        ("humidifier.obj_hum", "off", "humidifier", "turn_on", "on", "turn_off"),
        (
            "media_player.obj_tv",
            "off",
            "media_player",
            "turn_on",
            "playing",
            "turn_off",
        ),
        ("cover.obj_cover", "closed", "cover", "open_cover", "open", "close_cover"),
        ("lock.obj_lock", "unlocked", "lock", "lock", "locked", "unlock"),
    ]
    for entity_id, initial, domain, svc1, mid_state, svc2 in cases:
        hass.states.async_set(entity_id, initial)

        @callback
        def _handler(call, eid=entity_id, mid=mid_state, s1=svc1):
            calls.append((call.domain, call.service, call.data["entity_id"]))
            if call.service == s1:
                hass.states.async_set(eid, mid)

        hass.services.async_register(domain, svc1, _handler)
        hass.services.async_register(domain, svc2, _handler)
        assert (
            await _command(
                client,
                "bind_object",
                target_type="furniture",
                target_id="starter_desk",
                entity_id=entity_id,
            )
        )["success"]
        assert (
            await _command(
                client,
                "toggle_object",
                target_type="furniture",
                target_id="starter_desk",
            )
        )["success"]
        assert (
            await _command(
                client,
                "toggle_object",
                target_type="furniture",
                target_id="starter_desk",
                **({"confirmed_unlock": entity_id} if domain == "lock" else {}),
            )
        )["success"]
        assert calls[-2:] == [(domain, svc1, entity_id), (domain, svc2, entity_id)]

    # Older clients, stale dialogs and locks requiring a PIN never call a service.
    before = list(calls)
    for state, attrs, confirmation in [
        ("locked", {}, {}),
        ("locked", {}, {"confirmed_unlock": "lock.other"}),
        ("locked", {"code_format": "[0-9]+"}, {"confirmed_unlock": "lock.obj_lock"}),
        ("unlocked", {}, {"confirmed_unlock": "lock.obj_lock"}),
        ("locking", {}, {}),
    ]:
        hass.states.async_set("lock.obj_lock", state, attrs)
        assert not (
            await _command(
                client,
                "toggle_object",
                target_type="furniture",
                target_id="starter_desk",
                **confirmation,
            )
        )["success"]
    assert calls == before

    # Unbound target
    assert (
        await _command(
            client,
            "toggle_object",
            target_type="furniture",
            target_id="starter_rug",
        )
    )["error"]["message"] == "invalid_entity"

    # Non-toggleable domain (sensor)
    hass.states.async_set("sensor.room_temp", "22.0")
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_desk",
            entity_id="sensor.room_temp",
        )
    )["success"]
    assert (
        await _command(
            client,
            "toggle_object",
            target_type="furniture",
            target_id="starter_desk",
        )
    )["error"]["message"] == "invalid_entity"

    # Unavailable entity
    hass.states.async_set("switch.obj_switch", "unavailable")
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_desk",
            entity_id="switch.obj_switch",
        )
    )["success"]
    assert (
        await _command(
            client,
            "toggle_object",
            target_type="furniture",
            target_id="starter_desk",
        )
    )["error"]["message"] == "entity_unavailable"

    # Concurrent toggle guard raises light_busy
    gate = asyncio.Event()
    started = asyncio.Event()

    async def _slow_turn_on(_call):
        started.set()
        await gate.wait()

    hass.states.async_set("switch.obj_switch", "off")
    hass.services.async_register("switch", "turn_on", _slow_turn_on)
    first = asyncio.create_task(
        runtime.async_toggle_object("furniture", "starter_desk", context=Context())
    )
    await started.wait()
    resp = await _command(
        client,
        "toggle_object",
        target_type="furniture",
        target_id="starter_desk",
    )
    assert resp["error"]["message"] == "light_busy"
    gate.set()
    await first


@pytest.mark.parametrize(
    ("entity_id", "state", "other", "service", "confirmation"),
    [
        ("lock.expected", "locked", "unlocked", "unlock", True),
        ("lock.expected", "unlocked", "locked", "lock", False),
        ("cover.expected", "closed", "open", "open_cover", False),
        ("cover.expected", "open", "closed", "close_cover", False),
    ],
)
async def test_toggle_object_expected_state(
    hass, entry, hass_ws_client, entity_id, state, other, service, confirmation
):
    """A stale screen calls nothing; a matching or omitted expectation still works."""
    client = await hass_ws_client()
    domain = entity_id.partition(".")[0]
    calls = []

    @callback
    def _handler(call):
        calls.append(call.service)

    hass.services.async_register(domain, service, _handler)
    hass.states.async_set(entity_id, state)
    target = {"target_type": "furniture", "target_id": "starter_desk"}
    assert (await _command(client, "bind_object", entity_id=entity_id, **target))[
        "success"
    ]
    extra = {"confirmed_unlock": entity_id} if confirmation else {}

    stale = await _command(
        client, "toggle_object", expected_state=other, **target, **extra
    )
    assert stale["error"]["message"] == "state_changed"
    assert calls == []
    assert (
        await _command(client, "toggle_object", expected_state=state, **target, **extra)
    )["success"]
    assert (await _command(client, "toggle_object", **target, **extra))["success"]
    assert calls == [service, service]


async def test_control_vacuum_calls_only_supported_actions(hass, entry, hass_ws_client):
    """The buttons map to vacuum actions; stale links and unsupported ones are refused."""
    client = await hass_ws_client()
    calls = []

    @callback
    def _handler(call):
        calls.append((call.service, call.data["entity_id"], call.context.user_id))

    for service in ("start", "pause", "return_to_base"):
        hass.services.async_register("vacuum", service, _handler)
    hass.states.async_set("vacuum.robot", "docked", {"supported_features": 8192 | 16})
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_desk",
            entity_id="vacuum.robot",
        )
    )["success"]

    async def control(action, entity_id="vacuum.robot", item_id="starter_desk"):
        return await _command(
            client,
            "control_vacuum",
            item_id=item_id,
            entity_id=entity_id,
            control=action,
        )

    assert (await control("start"))["success"]
    assert (await control("return"))["success"]
    assert [call[:2] for call in calls] == [
        ("start", "vacuum.robot"),
        ("return_to_base", "vacuum.robot"),
    ]
    assert all(user_id for *_, user_id in calls)
    calls.clear()
    assert (await control("pause"))["error"]["message"] == "unsupported_action"
    assert (await control("locate"))["error"]["code"] == "invalid_format"
    assert (await control("start", "vacuum.other"))["error"]["message"] == (
        "invalid_entity"
    )
    assert (await control("start", item_id="starter_rug"))["error"]["message"] == (
        "invalid_entity"
    )
    hass.states.async_set("vacuum.robot", "unavailable", {"supported_features": 8192})
    assert (await control("start"))["error"]["message"] == "entity_unavailable"
    assert calls == []


async def test_weather_selection_is_sorted_and_watched(hass, entry, hass_ws_client):
    """Auto-selected weather is sorted by entity_id and pushes updates on change."""
    hass.states.async_set("weather.z_backup", "cloudy")
    hass.states.async_set("weather.a_primary", "sunny")
    entry.runtime_data._watch_light()
    client = await hass_ws_client()
    initial = await _room(client)
    assert initial["environment"]["weather"] == "sunny"

    hass.states.async_set("weather.a_primary", "rainy")
    await hass.async_block_till_done()
    pushed = await client.receive_json()
    assert pushed["event"]["environment"]["weather"] == "rainy"


async def test_removing_the_entry_forgets_the_saved_world(hass, hass_storage, entry):
    """A re-added integration starts from its chosen preset, not the old world."""
    assert (
        "homelife.world" in hass_storage
        or await entry.runtime_data.async_save() is None
    )
    await hass.async_block_till_done()
    assert "homelife.world" in hass_storage
    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert "homelife.world" not in hass_storage
