"""The fine controls of a linked device: a fixed table, checked again on the server."""

import asyncio

import pytest
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM

from custom_components.homelife.apartment import CeilingLight
from custom_components.homelife.controls import describe, link_token

from .helpers import LIGHT, _command, _room

TARGET = "starter_desk"

# entity, state, attributes, control, value, action, data beyond the entity
CASES = [
    (
        "light.lamp",
        "off",
        {"supported_color_modes": ["brightness"]},
        "brightness",
        40,
        "turn_on",
        {"brightness_pct": 40},
    ),
    (
        "light.lamp",
        "on",
        {
            "supported_color_modes": ["color_temp"],
            "min_color_temp_kelvin": 2000,
            "max_color_temp_kelvin": 6535,
        },
        "color_temp",
        2700,
        "turn_on",
        {"color_temp_kelvin": 2700},
    ),
    (
        "climate.ac",
        "cool",
        {
            "supported_features": 1,
            "temperature": 24,
            "min_temp": 16,
            "max_temp": 30,
            "target_temp_step": 0.5,
        },
        "temperature",
        22.5,
        "set_temperature",
        {"temperature": 22.5},
    ),
    (
        "cover.blind",
        "open",
        {"supported_features": 15, "current_position": 100},
        "position",
        30,
        "set_cover_position",
        {"position": 30},
    ),
    (
        "cover.blind",
        "opening",
        {"supported_features": 11},
        "stop",
        None,
        "stop_cover",
        {},
    ),
    (
        "media_player.tv",
        "paused",
        {"supported_features": 16389},
        "play",
        None,
        "media_play",
        {},
    ),
    (
        "media_player.tv",
        "playing",
        {"supported_features": 16389},
        "pause",
        None,
        "media_pause",
        {},
    ),
    (
        "media_player.tv",
        "playing",
        {"supported_features": 16389, "volume_level": 0.2},
        "volume",
        55,
        "volume_set",
        {"volume_level": 0.55},
    ),
    (
        "fan.f",
        "on",
        {"supported_features": 1, "percentage": 33, "percentage_step": 100 / 3},
        "fan_speed",
        66,
        "set_percentage",
        {"percentage": 66},
    ),
    (
        "humidifier.h",
        "on",
        {"humidity": 50, "min_humidity": 30, "max_humidity": 80},
        "humidity",
        60,
        "set_humidity",
        {"humidity": 60},
    ),
]


def _record(hass, domain, action, calls):
    async def handle(call):
        calls.append((call.domain, call.service, dict(call.data), call.context))

    hass.services.async_register(domain, action, handle)


async def _bound(hass, runtime, entity_id, state, attributes):
    hass.states.async_set(entity_id, state, attributes)
    runtime.async_bind_object("furniture", TARGET, entity_id)
    await hass.async_block_till_done()


async def _control(client, entity_id, control, **extra):
    data = {
        "target_type": "furniture",
        "target_id": TARGET,
        "link": link_token(entity_id),
        "control": control,
        **extra,
    }
    return await _command(client, "control_object", **data)


@pytest.mark.parametrize(
    ("entity_id", "state", "attributes", "control", "value", "action", "data"), CASES
)
async def test_each_control_is_one_fixed_action(
    hass,
    entry,
    hass_ws_client,
    hass_admin_user,
    entity_id,
    state,
    attributes,
    control,
    value,
    action,
    data,
):
    client = await hass_ws_client()
    calls = []
    domain = entity_id.partition(".")[0]
    _record(hass, domain, action, calls)
    await _bound(hass, entry.runtime_data, entity_id, state, attributes)

    extra = {} if value is None else {"value": value}
    result = await _control(client, entity_id, control, **extra)

    assert result["success"], result
    assert [call[:3] for call in calls] == [
        (domain, action, {"entity_id": entity_id, **data})
    ]
    assert calls[0][3].user_id == hass_admin_user.id


LIGHT_ATTRIBUTES = {
    "supported_color_modes": ["color_temp"],
    "min_color_temp_kelvin": 2000,
    "max_color_temp_kelvin": 6500,
}
CLIMATE_ATTRIBUTES = {
    "supported_features": 1,
    "temperature": 24,
    "min_temp": 16,
    "max_temp": 30,
    "target_temp_step": 0.5,
}
FAN_ATTRIBUTES = {"supported_features": 1, "percentage_step": 100 / 3}
HUMIDIFIER_ATTRIBUTES = {"humidity": 50, "min_humidity": 30, "max_humidity": 80}


@pytest.mark.parametrize(
    ("entity_id", "state", "attributes", "control", "extra"),
    [
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "brightness", {"value": 0}),
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "brightness", {"value": 101}),
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "brightness", {"value": 40.5}),
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "brightness", {"value": True}),
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "brightness", {"value": "40"}),
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "brightness", {"value": None}),
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "brightness", {}),
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "color_temp", {"value": 1999}),
        ("light.lamp", "on", LIGHT_ATTRIBUTES, "color_temp", {"value": 6501}),
        ("climate.ac", "cool", CLIMATE_ATTRIBUTES, "temperature", {"value": 15.5}),
        ("climate.ac", "cool", CLIMATE_ATTRIBUTES, "temperature", {"value": 30.5}),
        ("climate.ac", "cool", CLIMATE_ATTRIBUTES, "temperature", {"value": 22.3}),
        ("climate.ac", "cool", CLIMATE_ATTRIBUTES, "temperature", {"value": False}),
        ("fan.f", "on", FAN_ATTRIBUTES, "fan_speed", {"value": 50}),
        ("fan.f", "on", FAN_ATTRIBUTES, "fan_speed", {"value": 0}),
        ("humidifier.h", "on", HUMIDIFIER_ATTRIBUTES, "humidity", {"value": 29}),
        ("humidifier.h", "on", HUMIDIFIER_ATTRIBUTES, "humidity", {"value": 81}),
        ("cover.blind", "open", {"supported_features": 15}, "stop", {"value": 1}),
    ],
)
async def test_bad_values_never_reach_the_device(
    hass, entry, hass_ws_client, entity_id, state, attributes, control, extra
):
    client = await hass_ws_client()
    await _bound(hass, entry.runtime_data, entity_id, state, attributes)

    result = await _control(client, entity_id, control, **extra)

    # No action is registered, so a call would have failed differently.
    assert not result["success"]
    assert result["error"]["message"] == "invalid_value"


@pytest.mark.parametrize("value", [float("nan"), float("inf"), -float("inf")])
async def test_numbers_that_are_not_finite_are_refused(hass, entry, value):
    runtime = entry.runtime_data
    await _bound(hass, runtime, "climate.ac", "cool", CLIMATE_ATTRIBUTES)
    with pytest.raises(HomeAssistantError, match="invalid_value"):
        await runtime.async_control_object(
            "furniture",
            TARGET,
            link_token("climate.ac"),
            "temperature",
            {"value": value},
            context=Context(),
        )


@pytest.mark.parametrize(
    "extra",
    [
        {"entity_id": "light.other"},
        {"service": "turn_off"},
        {"data": {"flash": "long"}},
        {"control": "turn_off"},
        {"target_type": "door"},
    ],
)
async def test_unexpected_keys_and_names_are_refused(
    hass, entry, hass_ws_client, extra
):
    client = await hass_ws_client()
    await _bound(hass, entry.runtime_data, "light.lamp", "on", LIGHT_ATTRIBUTES)

    result = await _command(
        client,
        "control_object",
        **{
            "target_type": "furniture",
            "target_id": TARGET,
            "link": link_token("light.lamp"),
            "control": "brightness",
            "value": 10,
            **extra,
        },
    )

    assert not result["success"]
    assert result["error"]["code"] == "invalid_format"


@pytest.mark.parametrize(
    ("entity_id", "state", "attributes", "offered"),
    [
        ("light.lamp", "on", {"supported_color_modes": ["onoff"]}, []),
        ("light.lamp", "on", {}, []),
        ("light.lamp", "on", {"supported_color_modes": ["hs"]}, ["brightness"]),
        ("switch.s", "on", {"supported_features": 255}, []),
        ("lock.l", "locked", {"supported_features": 255}, []),
        ("vacuum.v", "docked", {"supported_features": 65535}, []),
        ("climate.ac", "off", CLIMATE_ATTRIBUTES, []),
        (
            "climate.ac",
            "heat_cool",
            {
                "supported_features": 3,
                "temperature": None,
                "target_temp_low": 20,
                "target_temp_high": 25,
                "min_temp": 16,
                "max_temp": 30,
            },
            [],
        ),
        ("climate.ac", "cool", {**CLIMATE_ATTRIBUTES, "supported_features": 2}, []),
        ("cover.c", "open", {"supported_features": 3}, []),
        ("cover.c", "open", {"supported_features": 15}, ["position", "stop"]),
        (
            "cover.c",
            "closed",
            {"supported_features": 15, "device_class": "garage"},
            ["stop"],
        ),
        (
            "cover.c",
            "closed",
            {"supported_features": 7, "device_class": "gate"},
            [],
        ),
        (
            "cover.c",
            "closed",
            {"supported_features": 7, "device_class": "door"},
            [],
        ),
        ("media_player.m", "off", {"supported_features": 16389}, []),
        ("media_player.m", "standby", {"supported_features": 16389}, []),
        ("media_player.m", "playing", {"supported_features": 16384}, []),
        ("media_player.m", "idle", {"supported_features": 16384}, ["play"]),
        ("fan.f", "on", {"supported_features": 2}, []),
        ("humidifier.h", "unavailable", HUMIDIFIER_ATTRIBUTES, []),
        ("humidifier.h", "unknown", HUMIDIFIER_ATTRIBUTES, []),
    ],
)
async def test_only_what_the_device_supports_is_offered_and_done(
    hass, entry, hass_ws_client, entity_id, state, attributes, offered
):
    client = await hass_ws_client()
    await _bound(hass, entry.runtime_data, entity_id, state, attributes)

    binding = (await _room(client))["apartment"]["bindings"][f"furniture:{TARGET}"]
    assert list(binding.get("controls", {})) == offered
    assert ("link" in binding) is bool(offered)

    for control in {
        "brightness",
        "temperature",
        "position",
        "stop",
        "play",
        "humidity",
    }:
        if control in offered:
            continue
        result = await _control(client, entity_id, control)
        assert not result["success"]
        assert result["error"]["message"] in (
            "unsupported_action",
            "entity_unavailable",
        )


@pytest.mark.parametrize(
    ("entity_id", "state", "attributes", "offered"),
    [
        ("light.lamp", "on", {"supported_color_modes": [["hs"]]}, []),
        ("light.lamp", "on", {"supported_color_modes": [{"a": 1}, "hs"]}, []),
        ("light.lamp", "on", {"supported_color_modes": "hs"}, []),
        (
            "cover.c",
            "open",
            {"supported_features": 15, "device_class": ["garage"]},
            ["stop"],
        ),
        ("cover.c", "open", {"supported_features": 15, "device_class": {}}, ["stop"]),
        ("cover.c", "open", {"supported_features": 15, "device_class": 3}, ["stop"]),
        ("fan.f", "on", {"supported_features": 1, "percentage_step": 1e-9}, []),
        (
            "climate.ac",
            "cool",
            {**CLIMATE_ATTRIBUTES, "max_temp": 1e308, "target_temp_step": 1e-308},
            [],
        ),
    ],
)
async def test_odd_attributes_hide_the_control_and_keep_the_snapshot(
    hass, entry, hass_ws_client, entity_id, state, attributes, offered
):
    client = await hass_ws_client()
    await _bound(hass, entry.runtime_data, entity_id, state, attributes)

    binding = (await _room(client))["apartment"]["bindings"][f"furniture:{TARGET}"]
    assert list(binding.get("controls", {})) == offered


@pytest.mark.parametrize(
    ("state", "offered"), [("buffering", ["pause"]), ("playing", ["pause"])]
)
def test_buffering_between_songs_still_offers_pause(hass, state, offered):
    hass.states.async_set("media_player.m", state, {"supported_features": 16385})
    assert list(describe(hass.states.get("media_player.m"), "°C")) == offered


def test_limits_follow_the_device_and_its_steps(hass):
    def spec(entity_id, state, attributes, unit="°C"):
        hass.states.async_set(entity_id, state, attributes)
        return describe(hass.states.get(entity_id), unit)

    assert spec("light.lamp", "on", {**LIGHT_ATTRIBUTES, "brightness": 1})[
        "brightness"
    ] == {"value": 1, "min": 1, "max": 100, "step": 1}
    assert spec(
        "light.lamp", "off", {**LIGHT_ATTRIBUTES, "max_color_temp_kelvin": 6535}
    )["color_temp"] == {"value": None, "min": 2000, "max": 6500, "step": 50}
    # A Fahrenheit house is shown, limited and answered in Fahrenheit.
    assert spec(
        "climate.ac",
        "heat",
        {"supported_features": 1, "temperature": 70, "min_temp": 45, "max_temp": 95},
        "°F",
    )["temperature"] == {"value": 70, "min": 45, "max": 95, "step": 1, "unit": "°F"}
    assert spec("fan.f", "off", FAN_ATTRIBUTES)["fan_speed"] == {
        "value": None,
        "values": [33, 66, 100],
    }
    assert spec("fan.f", "on", {"supported_features": 1, "percentage": 40})[
        "fan_speed"
    ] == {"value": 40, "min": 1, "max": 100, "step": 1}


async def test_a_fahrenheit_setpoint_is_sent_as_it_is(hass, entry, hass_ws_client):
    hass.config.units = US_CUSTOMARY_SYSTEM
    client = await hass_ws_client()
    calls = []
    _record(hass, "climate", "set_temperature", calls)
    await _bound(
        hass,
        entry.runtime_data,
        "climate.ac",
        "heat",
        {"supported_features": 1, "temperature": 70, "min_temp": 45, "max_temp": 95},
    )

    assert (await _control(client, "climate.ac", "temperature", value=72))["success"]
    assert calls[0][2] == {"entity_id": "climate.ac", "temperature": 72}


async def test_a_changed_or_missing_link_is_refused(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    runtime = entry.runtime_data
    calls = []
    _record(hass, "light", "turn_on", calls)
    await _bound(hass, runtime, "light.first", "on", LIGHT_ATTRIBUTES)
    await _bound(hass, runtime, "light.second", "on", LIGHT_ATTRIBUTES)

    stale = await _control(client, "light.first", "brightness", value=10)
    assert stale["error"]["message"] == "binding_changed"
    runtime.async_bind_object("furniture", TARGET, None)
    gone = await _control(client, "light.second", "brightness", value=10)
    assert gone["error"]["message"] == "binding_changed"
    assert calls == []


async def test_the_live_state_is_checked_just_before_the_call(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client()
    await _bound(
        hass, entry.runtime_data, "cover.c", "open", {"supported_features": 15}
    )

    hass.states.async_set("cover.c", "open", {"supported_features": 3})
    narrowed = await _control(client, "cover.c", "position", value=10)
    assert narrowed["error"]["message"] == "unsupported_action"
    hass.states.async_set("cover.c", "unavailable")
    offline = await _control(client, "cover.c", "position", value=10)
    assert offline["error"]["message"] == "entity_unavailable"
    hass.states.async_remove("cover.c")
    removed = await _control(client, "cover.c", "position", value=10)
    assert removed["error"]["message"] == "entity_unavailable"


async def test_one_request_per_device_at_a_time_and_a_failure_frees_it(hass, entry):
    runtime = entry.runtime_data
    started, release = asyncio.Event(), asyncio.Event()
    calls = []

    async def handle(call):
        calls.append(dict(call.data))
        started.set()
        await release.wait()
        if len(calls) == 1:
            raise HomeAssistantError("boom")

    hass.services.async_register("light", "turn_on", handle)
    await _bound(hass, runtime, "light.lamp", "on", LIGHT_ATTRIBUTES)

    def send():
        return runtime.async_control_object(
            "furniture",
            TARGET,
            link_token("light.lamp"),
            "brightness",
            {"value": 10},
            context=Context(),
        )

    first = hass.async_create_task(send())
    await started.wait()
    with pytest.raises(HomeAssistantError, match="light_busy"):
        await send()
    with pytest.raises(HomeAssistantError, match="light_busy"):
        await runtime.async_toggle_object("furniture", TARGET, context=Context())
    release.set()
    with pytest.raises(HomeAssistantError, match="boom"):
        await first
    await send()
    assert len(calls) == 2


async def test_ceiling_lights_and_the_desk_lamp_have_controls(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client()
    runtime = entry.runtime_data
    calls = []
    _record(hass, "light", "turn_on", calls)
    hass.states.async_set("light.ceiling", "on", LIGHT_ATTRIBUTES)
    hass.states.async_set(LIGHT, "off", {"supported_color_modes": ["brightness"]})
    runtime.apartment.lights["ceiling"] = CeilingLight("ceiling", "home", 10, 10)
    runtime.async_bind_fixture("ceiling", "light.ceiling")

    # The first light is only switched until the tour is over.
    runtime.onboarding.light_id = LIGHT
    runtime.onboarding.state = "turn_on"
    room = await _room(client)
    assert "controls" not in room["lamp"]
    refused = await _command(
        client,
        "control_object",
        target_type="lamp",
        target_id="lamp",
        link=link_token(LIGHT),
        control="brightness",
        value=20,
    )
    assert refused["error"]["message"] == "unsupported_action"

    runtime.onboarding.state = "done"
    fixture = next(
        item
        for item in runtime.snapshot(0)["apartment"]["lights"]
        if item["id"] == "ceiling"
    )
    assert fixture["link"] == link_token("light.ceiling")
    assert list(fixture["controls"]) == ["brightness", "color_temp"]
    assert list(runtime.snapshot(0)["lamp"]["controls"]) == ["brightness"]
    for target_type, target_id, entity_id in (
        ("fixture", "ceiling", "light.ceiling"),
        ("lamp", "lamp", LIGHT),
    ):
        result = await _command(
            client,
            "control_object",
            target_type=target_type,
            target_id=target_id,
            link=link_token(entity_id),
            control="brightness",
            value=20,
        )
        assert result["success"], result
    assert [call[2]["entity_id"] for call in calls] == ["light.ceiling", LIGHT]


async def test_a_setpoint_set_here_counts_as_the_users_own_choice(
    hass, entry, hass_ws_client, hass_admin_user
):
    client = await hass_ws_client()
    runtime = entry.runtime_data

    async def handle(call):
        hass.states.async_set(
            "climate.ac",
            "cool",
            {**CLIMATE_ATTRIBUTES, "temperature": call.data["temperature"]},
            context=call.context,
        )

    hass.services.async_register("climate", "set_temperature", handle)
    await _bound(hass, runtime, "climate.ac", "cool", CLIMATE_ATTRIBUTES)
    requests_before = list(runtime.requests)

    assert (await _control(client, "climate.ac", "temperature", value=22))["success"]
    await hass.async_block_till_done()

    # The same as setting it on HA's own screen: nothing is asked, only remembered.
    assert runtime.household_prefs["hot"]["mean"] == pytest.approx(22)
    assert runtime.requests == requests_before
