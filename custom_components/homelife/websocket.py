"""Admin-only API for observing and changing the room."""

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.components.light import DOMAIN as LIGHT_DOMAIN
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from .apartment import ROOM_SIZES, SIDES
from .const import DOMAIN, SIGNAL_ROOM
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
    """List the actual Home Assistant lights available for binding."""
    _runtime(hass)
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    areas = ar.async_get(hass)
    lights = []
    for light in hass.states.async_all(LIGHT_DOMAIN):
        entity = entities.async_get(light.entity_id)
        device = (
            devices.async_get(entity.device_id) if entity and entity.device_id else None
        )
        area_id = (entity.area_id if entity else None) or (
            device.area_id if device else None
        )
        area = areas.async_get_area(area_id) if area_id else None
        lights.append(
            {
                "entity_id": light.entity_id,
                "name": light.name,
                "state": light.state if light.state in ("on", "off") else "unavailable",
                "area": area.name if area else None,
            }
        )
    connection.send_result(
        msg["id"], sorted(lights, key=lambda item: item["name"].casefold())
    )


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/bind", vol.Required("entity_id"): cv.entity_id}
)
@websocket_api.require_admin
@callback
def websocket_bind(hass, connection, msg) -> None:
    """Bind the selected light to the in-game lamp."""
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
    {vol.Required("type"): f"{DOMAIN}/chair", vol.Required("spot"): vol.In(CHAIR_SPOTS)}
)
@websocket_api.require_admin
@callback
def websocket_chair(hass, connection, msg) -> None:
    """Move the reading chair to a valid destination."""
    _runtime(hass).async_move_chair(msg["spot"])
    connection.send_result(msg["id"])


_POSITION = {
    vol.Required("x"): vol.All(int, vol.Range(min=10, max=90)),
    vol.Required("y"): vol.All(int, vol.Range(min=10, max=90)),
}
_BINDING = vol.Any(None, cv.entity_id)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_space",
        vol.Required("anchor"): str,
        vol.Required("kind"): vol.In(ROOM_SIZES),
        vol.Required("side"): vol.In(SIDES),
    }
)
@websocket_api.require_admin
@callback
def websocket_add_space(hass, connection, msg) -> None:
    """Attach a room to a wall of an existing room."""
    room_id = _runtime(hass).async_add_space(msg["anchor"], msg["kind"], msg["side"])
    connection.send_result(msg["id"], {"room_id": room_id})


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
        websocket_bind,
        websocket_light,
        websocket_chair,
        websocket_add_space,
        websocket_rename_space,
        websocket_add_fixture,
        websocket_remove_space,
        websocket_remove_fixture,
        websocket_move_fixture,
        websocket_bind_fixture,
        websocket_set_fixture,
    ):
        websocket_api.async_register_command(hass, handler)
