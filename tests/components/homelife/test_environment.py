"""Test room sensor readouts and the forecast conversation API."""

from datetime import datetime
from zoneinfo import ZoneInfo

from homeassistant.core import SupportsResponse
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from .helpers import _command, _room


async def test_room_sensors_follow_registry_areas_and_publish_changes(
    hass, entry, hass_ws_client
):
    """Read device-inherited areas, honor entity overrides and publish live values."""
    areas = ar.async_get(hass)
    bedroom = areas.async_create("Bedroom")
    kitchen = areas.async_create("Kitchen")
    devices = dr.async_get(hass)
    device = devices.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("homelife", "probe")},
    )
    devices.async_update_device(device.id, area_id=bedroom.id)
    entities = er.async_get(hass)
    humidity = entities.async_get_or_create(
        "sensor",
        "homelife",
        "humidity",
        suggested_object_id="bedroom_humidity",
        device_id=device.id,
    )
    window = entities.async_get_or_create(
        "binary_sensor",
        "homelife",
        "window",
        suggested_object_id="kitchen_window",
        device_id=device.id,
    )
    entities.async_update_entity(
        window.entity_id, name="Kitchen window", area_id=kitchen.id
    )
    hass.states.async_set(
        humidity.entity_id,
        "42",
        {"device_class": "humidity", "unit_of_measurement": "%"},
    )
    hass.states.async_set(window.entity_id, "off", {"device_class": "window"})
    hass.states.async_set("sensor.unassigned", "900")
    client = await hass_ws_client()
    for room_id, area in (("home", bedroom), ("kitchen", kitchen)):
        assert (
            await _command(client, "set_room_area", room_id=room_id, area_id=area.id)
        )["success"]
    await hass.async_block_till_done()

    snapshot = await _room(client)
    assert [item["entity_id"] for item in snapshot["room_sensors"]["home"]] == [
        humidity.entity_id
    ]
    assert snapshot["room_sensors"]["home"][0]["unit"] == "%"
    assert snapshot["room_sensors"]["kitchen"][0]["state"] == "closed"
    assert snapshot["area_sensors"][bedroom.id][0]["entity_id"] == humidity.entity_id
    assert snapshot["area_sensors"][kitchen.id][0]["entity_id"] == window.entity_id

    hass.states.async_set(window.entity_id, "on", {"device_class": "window"})
    update = (await client.receive_json())["event"]
    assert update["room_sensors"]["kitchen"][0]["state"] == "open"
    assert update["area_sensors"][kitchen.id][0]["state"] == "open"

    entities.async_update_entity(window.entity_id, area_id=None)
    await hass.async_block_till_done()
    snapshot = await _room(await hass_ws_client())
    assert "kitchen" not in snapshot["room_sensors"]
    assert {item["entity_id"] for item in snapshot["room_sensors"]["home"]} == {
        window.entity_id,
        humidity.entity_id,
    }
    assert kitchen.id not in snapshot["area_sensors"]

    client = await hass_ws_client()
    for target_type, target_id, entity_id in (
        ("opening", "starter_win_kit", window.entity_id),
        ("furniture", "starter_desk", "sensor.unassigned"),
    ):
        assert (
            await _command(
                client,
                "bind_object",
                target_type=target_type,
                target_id=target_id,
                entity_id=entity_id,
            )
        )["success"]
    snapshot = await _room(client)
    assert snapshot["room_sensors"]["kitchen"][0]["entity_id"] == window.entity_id
    assert kitchen.id not in snapshot["area_sensors"]
    assert {item["entity_id"] for item in snapshot["area_sensors"][bedroom.id]} == {
        window.entity_id,
        humidity.entity_id,
    }


async def test_window_bound_to_an_object_works_without_an_area(
    hass, entry, hass_ws_client
):
    """An unclassified contact sensor inherits the opening's meaning."""
    entity_id = "binary_sensor.bedroom_contact"
    hass.states.async_set(entity_id, "on")
    client = await hass_ws_client()
    bound = await _command(
        client,
        "bind_object",
        target_type="opening",
        target_id="starter_win_bed_n",
        entity_id=entity_id,
    )
    assert bound["success"]
    snapshot = await _room(client)
    reading = snapshot["room_sensors"]["home"][0]
    assert (reading["entity_id"], reading["device_class"], reading["state"]) == (
        entity_id,
        "window",
        "open",
    )


async def test_forecast_uses_local_tomorrow_hourly_fallback_and_cache(
    hass, entry, hass_ws_client, monkeypatch
):
    """Read the selected forecast once and resolve UTC entries by local date."""
    zone = ZoneInfo("Asia/Seoul")
    clock = datetime(2026, 12, 15, 21, tzinfo=zone)
    monkeypatch.setattr(dt_util, "now", lambda: clock)
    hass.states.async_set("weather.home", "sunny")
    hass.states.async_set("weather.backup", "sunny")
    calls = []

    async def forecast(call):
        source = call.data["entity_id"]
        kind = call.data["type"]
        calls.append((source, kind))
        if kind == "daily":
            raise HomeAssistantError("Only hourly forecasts are available")
        return {
            source: {
                "forecast": [
                    {"datetime": "2026-12-15T14:00:00+00:00", "condition": "pouring"},
                    {
                        "datetime": "2026-12-15T16:00:00+00:00",
                        "condition": "rainy" if source == "weather.home" else "sunny",
                    },
                ]
            }
        }

    hass.services.async_register(
        "weather", "get_forecasts", forecast, supports_response=SupportsResponse.ONLY
    )
    client = await hass_ws_client()
    assert (await _command(client, "set_weather_source", entity_id="weather.home"))[
        "success"
    ]
    expected = {"date": "2026-12-16", "entity_id": "weather.home", "rain": True}
    assert (await _command(client, "tomorrow_forecast"))["result"] == expected
    assert (await _command(client, "tomorrow_forecast"))["result"] == expected
    assert calls == [("weather.home", "daily"), ("weather.home", "hourly")]

    assert (await _command(client, "set_weather_source", entity_id="weather.backup"))[
        "success"
    ]
    reply = await _command(client, "tomorrow_forecast")
    assert reply["result"] == {
        "date": "2026-12-16",
        "entity_id": "weather.backup",
        "rain": False,
    }

    clock = datetime(2026, 12, 16, tzinfo=zone)
    reply = await _command(client, "tomorrow_forecast")
    assert reply["result"] == {
        "date": "2026-12-17",
        "entity_id": "weather.backup",
        "rain": None,
    }
