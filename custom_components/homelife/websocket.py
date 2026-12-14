"""Admin-only API for observing and changing the room."""

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from .apartment import FURNITURE_SIZES, OPENING_KINDS, ROOM_SIZES, SIDES
from .const import DOMAIN, LIGHT_CONTROL_DOMAINS, SIGNAL_ROOM
from .room import RoomRuntime
from .simulation import CHAIR_SPOTS


def _runtime(hass: HomeAssistant) -> RoomRuntime:
    if (runtime := hass.data[DOMAIN]["room"]) is None:
        raise HomeAssistantError("room_unavailable")
    return runtime


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@websocket_api.require_admin
@callback
def websocket_subscribe(hass, connection, msg) -> None:
    """Return a current room snapshot and push later changes."""
    runtime = hass.data[DOMAIN]["room"]
    msg_id = msg["id"]

    @callback
    def forward(data: dict | None) -> None:
        connection.send_event(msg_id, data)

    connection.subscriptions[msg_id] = async_dispatcher_connect(
        hass, SIGNAL_ROOM, forward
    )
    connection.send_result(msg_id)
    forward(runtime.snapshot(dt_util.utcnow().timestamp()) if runtime else None)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/lights"})
@websocket_api.require_admin
@callback
def websocket_lights(hass, connection, msg) -> None:
    """List the lights and switches available for lighting bindings."""
    _runtime(hass)
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    areas = ar.async_get(hass)
    lights = []
    states = (
        state
        for domain in LIGHT_CONTROL_DOMAINS
        for state in hass.states.async_all(domain)
    )
    for state in states:
        entity = entities.async_get(state.entity_id)
        device = (
            devices.async_get(entity.device_id) if entity and entity.device_id else None
        )
        area_id = (entity.area_id if entity else None) or (
            device.area_id if device else None
        )
        area = areas.async_get_area(area_id) if area_id else None
        lights.append(
            {
                "entity_id": state.entity_id,
                "name": state.name,
                "state": state.state
                if state.state in (STATE_ON, STATE_OFF)
                else STATE_UNAVAILABLE,
                "area": area.name if area else None,
            }
        )
    connection.send_result(
        msg["id"], sorted(lights, key=lambda item: item["name"].casefold())
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_weather_source",
        vol.Required("entity_id"): vol.Any(None, cv.entity_id),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_weather_source(hass, connection, msg) -> None:
    """Choose the weather entity shown in the diorama."""
    _runtime(hass).async_set_weather_source(msg["entity_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/bind", vol.Required("entity_id"): cv.entity_id}
)
@websocket_api.require_admin
@callback
def websocket_bind(hass, connection, msg) -> None:
    """Bind the selected light or switch to the in-game lamp."""
    _runtime(hass).async_bind(msg["entity_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/light",
        vol.Required("entity_id"): cv.entity_id,
        vol.Required("on"): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_light(hass, connection, msg) -> None:
    """Request a state change on the bound light."""
    await _runtime(hass).async_set_light(
        entity_id=msg["entity_id"], turn_on=msg["on"], context=connection.context(msg)
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/chair",
        vol.Required("spot"): vol.Any(None, vol.In(CHAIR_SPOTS)),
    }
)
@websocket_api.require_admin
@callback
def websocket_chair(hass, connection, msg) -> None:
    """Move, restore or remove the reading chair."""
    _runtime(hass).async_move_chair(msg["spot"])
    connection.send_result(msg["id"])


_POSITION = {
    vol.Required("x"): vol.All(int, vol.Range(min=10, max=90)),
    vol.Required("y"): vol.All(int, vol.Range(min=10, max=90)),
}
_BINDING = vol.Any(None, cv.entity_id)
_FURNITURE_COORDINATE = vol.All(int, vol.Range(min=0, max=100))
_FURNITURE_POSITION = {
    vol.Required("x"): _FURNITURE_COORDINATE,
    vol.Required("y"): _FURNITURE_COORDINATE,
}


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_furniture",
        vol.Required("room_id"): str,
        vol.Required("kind"): vol.In(FURNITURE_SIZES),
        **_FURNITURE_POSITION,
    }
)
@websocket_api.require_admin
@callback
def websocket_add_furniture(hass, connection, msg) -> None:
    """Place a furniture item inside the selected room."""
    item_id = _runtime(hass).async_add_furniture(
        msg["room_id"], msg["kind"], msg["x"], msg["y"]
    )
    connection.send_result(msg["id"], {"item_id": item_id})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_furniture",
        vol.Required("item_id"): str,
        **_FURNITURE_POSITION,
        vol.Required("expected_x"): _FURNITURE_COORDINATE,
        vol.Required("expected_y"): _FURNITURE_COORDINATE,
        vol.Optional("room_id"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_move_furniture(hass, connection, msg) -> None:
    """Move an existing piece of furniture within or across rooms."""
    _runtime(hass).async_move_furniture(
        msg["item_id"],
        msg["x"],
        msg["y"],
        (msg["expected_x"], msg["expected_y"]),
        msg.get("room_id"),
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_opening",
        vol.Required("room_id"): str,
        vol.Required("side"): vol.In(SIDES),
        vol.Required("offset"): int,
        vol.Required("kind"): vol.In(OPENING_KINDS),
    }
)
@websocket_api.require_admin
@callback
def websocket_add_opening(hass, connection, msg) -> None:
    """Place a window or door opening on a wall segment."""
    opening_id = _runtime(hass).async_add_opening(
        msg["room_id"], msg["side"], msg["offset"], msg["kind"]
    )
    connection.send_result(msg["id"], {"opening_id": opening_id})


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/remove_opening", vol.Required("opening_id"): str}
)
@websocket_api.require_admin
@callback
def websocket_remove_opening(hass, connection, msg) -> None:
    """Remove a placed window or door opening."""
    _runtime(hass).async_remove_opening(msg["opening_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/remove_door",
        vol.Required("x"): vol.Coerce(float),
        vol.Required("y"): vol.Coerce(float),
        vol.Required("axis"): vol.In(("horizontal", "vertical")),
    }
)
@websocket_api.require_admin
@callback
def websocket_remove_door(hass, connection, msg) -> None:
    """Remove a structural shared-wall door opening."""
    _runtime(hass).async_remove_door(msg["x"], msg["y"], msg["axis"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/remove_furniture", vol.Required("item_id"): str}
)
@websocket_api.require_admin
@callback
def websocket_remove_furniture(hass, connection, msg) -> None:
    """Remove the specified furniture item."""
    _runtime(hass).async_remove_furniture(msg["item_id"])
    connection.send_result(msg["id"])


_ROOM_DIM = vol.All(int, vol.Range(min=1, max=6))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_space",
        vol.Required("anchor"): str,
        vol.Required("kind"): vol.In(ROOM_SIZES),
        vol.Required("side"): vol.In(SIDES),
        vol.Optional("width"): _ROOM_DIM,
        vol.Optional("height"): _ROOM_DIM,
    }
)
@websocket_api.require_admin
@callback
def websocket_add_space(hass, connection, msg) -> None:
    """Attach a room to a wall of an existing room."""
    room_id = _runtime(hass).async_add_space(
        msg["anchor"],
        msg["kind"],
        msg["side"],
        msg.get("width"),
        msg.get("height"),
    )
    connection.send_result(msg["id"], {"room_id": room_id})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/resize_space",
        vol.Required("room_id"): str,
        vol.Required("width"): _ROOM_DIM,
        vol.Required("height"): _ROOM_DIM,
    }
)
@websocket_api.require_admin
@callback
def websocket_resize_space(hass, connection, msg) -> None:
    """Resize an existing room."""
    _runtime(hass).async_resize_space(msg["room_id"], msg["width"], msg["height"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/rename_space",
        vol.Required("room_id"): str,
        vol.Required("name"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_rename_space(hass, connection, msg) -> None:
    """Rename a room."""
    _runtime(hass).async_rename_space(msg["room_id"], msg["name"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_space",
        vol.Required("room_id"): str,
        vol.Required("anchor"): str,
        vol.Required("side"): vol.In(SIDES),
        vol.Required("offset"): int,
        vol.Required("expected_x"): int,
        vol.Required("expected_y"): int,
        vol.Required("target_x"): int,
        vol.Required("target_y"): int,
    }
)
@websocket_api.require_admin
@callback
def websocket_move_space(hass, connection, msg) -> None:
    """Reattach an end room through a new shared doorway."""
    _runtime(hass).async_move_space(
        msg["room_id"],
        msg["anchor"],
        msg["side"],
        msg["offset"],
        (msg["expected_x"], msg["expected_y"]),
        (msg["target_x"], msg["target_y"]),
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_fixture",
        vol.Required("room_id"): str,
        **_POSITION,
        vol.Optional("entity_id"): _BINDING,
    }
)
@websocket_api.require_admin
@callback
def websocket_add_fixture(hass, connection, msg) -> None:
    """Place a new ceiling light."""
    light_id = _runtime(hass).async_add_fixture(
        msg["room_id"], msg["x"], msg["y"], msg.get("entity_id")
    )
    connection.send_result(msg["id"], {"light_id": light_id})


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/remove_space", vol.Required("room_id"): str}
)
@websocket_api.require_admin
@callback
def websocket_remove_space(hass, connection, msg) -> None:
    """Remove an end room and its ceiling fixtures."""
    _runtime(hass).async_remove_space(msg["room_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/remove_fixture", vol.Required("light_id"): str}
)
@websocket_api.require_admin
@callback
def websocket_remove_fixture(hass, connection, msg) -> None:
    """Remove a ceiling fixture from the plan."""
    _runtime(hass).async_remove_fixture(msg["light_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_fixture",
        vol.Required("light_id"): str,
        **_POSITION,
        vol.Inclusive("expected_x", "expected_position"): vol.All(
            int, vol.Range(min=10, max=90)
        ),
        vol.Inclusive("expected_y", "expected_position"): vol.All(
            int, vol.Range(min=10, max=90)
        ),
    }
)
@websocket_api.require_admin
@callback
def websocket_move_fixture(hass, connection, msg) -> None:
    """Move a ceiling light to a new position within its room."""
    expected = (msg["expected_x"], msg["expected_y"]) if "expected_x" in msg else None
    _runtime(hass).async_move_fixture(msg["light_id"], msg["x"], msg["y"], expected)
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/bind_fixture",
        vol.Required("light_id"): str,
        vol.Required("entity_id"): _BINDING,
    }
)
@websocket_api.require_admin
@callback
def websocket_bind_fixture(hass, connection, msg) -> None:
    """Set or clear a ceiling light's Home Assistant connection."""
    _runtime(hass).async_bind_fixture(msg["light_id"], msg["entity_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_fixture",
        vol.Required("light_id"): str,
        vol.Required("entity_id"): _BINDING,
        vol.Required("on"): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_set_fixture(hass, connection, msg) -> None:
    """Set the requested ceiling light's state."""
    await _runtime(hass).async_set_fixture(
        msg["light_id"],
        entity_id=msg["entity_id"],
        turn_on=msg["on"],
        context=connection.context(msg),
    )
    connection.send_result(msg["id"])


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Register the HomeLife WebSocket commands."""
    for handler in (
        websocket_subscribe,
        websocket_lights,
        websocket_set_weather_source,
        websocket_bind,
        websocket_light,
        websocket_chair,
        websocket_add_furniture,
        websocket_move_furniture,
        websocket_remove_furniture,
        websocket_add_opening,
        websocket_remove_opening,
        websocket_remove_door,
        websocket_add_space,
        websocket_resize_space,
        websocket_rename_space,
        websocket_move_space,
        websocket_add_fixture,
        websocket_remove_space,
        websocket_remove_fixture,
        websocket_move_fixture,
        websocket_bind_fixture,
        websocket_set_fixture,
    ):
        websocket_api.async_register_command(hass, handler)
