"""Admin-only API for observing and changing the room."""

from math import pi

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from . import shade
from .apartment import (
    FLOOR_FINISHES,
    FURNITURE_COLORS,
    FURNITURE_MATERIALS,
    FURNITURE_SIZES,
    MAX_ROOM_SIZE,
    MIN_ROOM_SIZE,
    OPENING_COLORS,
    PLACED_OPENING_KINDS,
    ROOM_SIZES,
    SIDES,
    WALL_FINISHES,
)
from .appliances import VACUUM_ACTIONS
from .const import (
    DOMAIN,
    ENTITY_LINK_DOMAINS,
    LIGHT_CONTROL_DOMAINS,
    REQUEST_KINDS,
    RESIDENT_KINDS,
    SIGNAL_ROOM,
    SOIL_THRESHOLD_RANGE,
    VALID_ROTATIONS,
    WorldPreset,
)
from .controls import SCHEMAS as CONTROL_SCHEMAS
from .memory_book import CARDS
from .room import RoomRuntime, async_add_subscriber
from .room_snacks import SNACKS
from .snowman import PARTS
from .websocket_validators import strict_float, strict_int


def _runtime(hass: HomeAssistant) -> RoomRuntime:
    if (runtime := hass.data[DOMAIN]["room"]) is None:
        raise HomeAssistantError("room_unavailable")
    return runtime


def _edit_layout(hass, connection, msg, command: str, *args, answer=None) -> None:
    """Run a structure command, adding the record to undo it by to its answer."""
    runtime = _runtime(hass)
    result, history_id = runtime.async_record_layout(getattr(runtime, command), *args)
    payload = answer(result) if answer else None
    if history_id:
        payload = {**(payload or {}), "history_id": history_id}
    connection.send_result(msg["id"], payload)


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

    disconnect = async_dispatcher_connect(hass, SIGNAL_ROOM, forward)
    remove = async_add_subscriber(hass)

    user_id = connection.user.id

    @callback
    def unsubscribe() -> None:
        disconnect()
        remove()
        # Leaving is the last time this user looked; later news is new to them.
        if (current := hass.data[DOMAIN]["room"]) is not None:
            current.async_mark_seen(user_id)

    connection.subscriptions[msg_id] = unsubscribe
    connection.send_result(msg_id)
    forward(runtime.snapshot(dt_util.utcnow().timestamp()) if runtime else None)
    if runtime:
        runtime.request_forecast_check()


def _optional_registry(getter, hass):
    """Keep entity lists usable if a registry is temporarily unavailable."""
    try:
        return getter(hass)
    except KeyError, RuntimeError:
        return None


def _entity_area(entity_id, entities, devices, areas):
    entity = entities.async_get(entity_id) if entities else None
    device = (
        devices.async_get(entity.device_id)
        if devices and entity and entity.device_id
        else None
    )
    area_id = (entity.area_id if entity else None) or (
        device.area_id if device else None
    )
    area = areas.async_get_area(area_id) if areas and area_id else None
    return (area.id, area.name) if area else (None, None)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/areas"})
@websocket_api.require_admin
@callback
def websocket_areas(hass, connection, msg) -> None:
    """List areas for explicit room linking."""
    registry = _optional_registry(ar.async_get, hass)
    if registry is None:
        raise HomeAssistantError("area_unavailable")
    areas = [{"id": area.id, "name": area.name} for area in registry.async_list_areas()]
    connection.send_result(
        msg["id"], sorted(areas, key=lambda area: area["name"].casefold())
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_room_area",
        vol.Required("room_id"): str,
        vol.Required("area_id"): vol.Any(
            None, vol.All(str, vol.Length(min=1, max=255))
        ),
        vol.Optional("expected_area_id"): vol.Any(
            None, vol.All(str, vol.Length(min=1, max=255))
        ),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_room_area(hass, connection, msg) -> None:
    """Set or clear the Home Assistant area linked to a room."""
    runtime = _runtime(hass)
    room_id = msg["room_id"]
    if "expected_area_id" in msg:
        space = runtime.apartment.spaces.get(room_id)
        if space is not None and space.area_id != msg["expected_area_id"]:
            raise HomeAssistantError("area_link_changed")
    runtime.async_set_room_area(room_id, msg["area_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/lights"})
@websocket_api.require_admin
@callback
def websocket_lights(hass, connection, msg) -> None:
    """List the lights and switches available for lighting bindings."""
    _runtime(hass)
    entities = _optional_registry(er.async_get, hass)
    devices = _optional_registry(dr.async_get, hass)
    areas = _optional_registry(ar.async_get, hass)
    lights = []
    states = (
        state
        for domain in LIGHT_CONTROL_DOMAINS
        for state in hass.states.async_all(domain)
    )
    for state in states:
        area_id, area_name = _entity_area(state.entity_id, entities, devices, areas)
        lights.append(
            {
                "entity_id": state.entity_id,
                "name": state.name,
                "state": state.state
                if state.state in (STATE_ON, STATE_OFF)
                else STATE_UNAVAILABLE,
                "area": area_name,
                **({"area_id": area_id} if area_id else {}),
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


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/tomorrow_forecast"})
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_tomorrow_forecast(hass, connection, msg) -> None:
    """Return tomorrow's rain forecast from the selected weather source."""
    result = await _runtime(hass).async_tomorrow_forecast()
    connection.send_result(msg["id"], result)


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


_POSITION = {
    vol.Required("x"): vol.All(strict_int, vol.Range(min=10, max=90)),
    vol.Required("y"): vol.All(strict_int, vol.Range(min=10, max=90)),
}
_BINDING = vol.Any(None, cv.entity_id)
_FURNITURE_COORDINATE = vol.All(strict_int, vol.Range(min=0, max=100))
_FURNITURE_POSITION = {
    vol.Required("x"): _FURNITURE_COORDINATE,
    vol.Required("y"): _FURNITURE_COORDINATE,
}


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_furniture",
        vol.Required("room_id"): str,
        vol.Required("kind"): vol.In(FURNITURE_SIZES),
        vol.Optional("rotation", default=0): vol.All(
            strict_int, vol.In(VALID_ROTATIONS)
        ),
        **_FURNITURE_POSITION,
    }
)
@websocket_api.require_admin
@callback
def websocket_add_furniture(hass, connection, msg) -> None:
    """Place a furniture item inside the selected room."""
    item_id = _runtime(hass).async_add_furniture(
        msg["room_id"], msg["kind"], msg["x"], msg["y"], msg["rotation"]
    )
    connection.send_result(msg["id"], {"item_id": item_id})


_HISTORY_FURNITURE = vol.Schema(
    {
        vol.Required("id"): vol.All(
            str, vol.Length(min=1, max=64), vol.Match(r"^[A-Za-z0-9_-]+\Z")
        ),
        vol.Required("room_id"): str,
        vol.Required("kind"): str,
        vol.Required("x"): _FURNITURE_COORDINATE,
        vol.Required("y"): _FURNITURE_COORDINATE,
        vol.Required("color"): vol.In(FURNITURE_COLORS),
        vol.Required("material"): vol.In(FURNITURE_MATERIALS),
        vol.Required("rotation"): vol.In(VALID_ROTATIONS),
        vol.Required("label"): vol.All(str, vol.Length(max=40)),
        vol.Required("entity_id"): vol.Any(None, cv.entity_id),
    }
)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/apply_furniture_history",
        vol.Required("item_id"): vol.All(
            str, vol.Length(min=1, max=64), vol.Match(r"^[A-Za-z0-9_-]+\Z")
        ),
        vol.Required("expected"): vol.Any(None, _HISTORY_FURNITURE),
        vol.Required("desired"): vol.Any(None, _HISTORY_FURNITURE),
    }
)
@websocket_api.require_admin
@callback
def websocket_apply_furniture_history(hass, connection, msg) -> None:
    """Compare and atomically restore an ordinary furniture record."""
    _runtime(hass).async_apply_furniture_history(
        msg["item_id"], msg["expected"], msg["desired"]
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/apply_layout_history",
        vol.Required("history_id"): vol.All(str, vol.Length(min=1, max=64)),
        vol.Required("direction"): vol.In(("undo", "redo")),
    }
)
@websocket_api.require_admin
@callback
def websocket_apply_layout_history(hass, connection, msg) -> None:
    """Compare and atomically undo or redo one floor plan edit."""
    _runtime(hass).async_apply_layout_history(msg["history_id"], msg["direction"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_furniture",
        vol.Required("item_id"): str,
        **_FURNITURE_POSITION,
        vol.Required("expected_x"): _FURNITURE_COORDINATE,
        vol.Required("expected_y"): _FURNITURE_COORDINATE,
        vol.Optional("expected_room_id"): str,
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
        msg.get("expected_room_id"),
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_opening",
        vol.Required("room_id"): str,
        vol.Required("side"): vol.In(SIDES),
        vol.Required("offset"): strict_int,
        vol.Required("kind"): vol.In(PLACED_OPENING_KINDS),
    }
)
@websocket_api.require_admin
@callback
def websocket_add_opening(hass, connection, msg) -> None:
    """Place a window or door opening on a wall segment."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_add_opening",
        msg["room_id"],
        msg["side"],
        msg["offset"],
        msg["kind"],
        answer=lambda opening_id: {"opening_id": opening_id},
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_opening",
        vol.Required("opening_id"): str,
        vol.Required("room_id"): str,
        vol.Required("side"): vol.In(SIDES),
        vol.Required("offset"): strict_int,
    }
)
@websocket_api.require_admin
@callback
def websocket_move_opening(hass, connection, msg) -> None:
    """Move an existing window or door opening to another wall segment."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_move_opening",
        msg["opening_id"],
        msg["room_id"],
        msg["side"],
        msg["offset"],
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_wall_open",
        vol.Required("room_id"): str,
        vol.Required("side"): vol.In(SIDES),
        vol.Required("offsets"): vol.All(
            [strict_int], vol.Length(min=1, max=MAX_ROOM_SIZE)
        ),
        vol.Required("open"): bool,
        vol.Optional("dry_run"): bool,
    }
)
@websocket_api.require_admin
@callback
def websocket_set_wall_open(hass, connection, msg) -> None:
    """Take wall cells away between two rooms or stand them up, or only say what would."""
    args = (msg["room_id"], msg["side"], msg["offsets"], msg["open"])
    if msg.get("dry_run"):
        connection.send_result(msg["id"], _runtime(hass).preview_wall_open(*args))
        return
    _edit_layout(hass, connection, msg, "async_set_wall_open", *args)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_window_shade",
        vol.Required("opening_id"): str,
        vol.Required("shade"): vol.Any(None, vol.In(shade.TYPES)),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_window_shade(hass, connection, msg) -> None:
    """Choose the curtain or blind of a window."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_set_window_shade",
        msg["opening_id"],
        msg["shade"],
    )


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/remove_opening", vol.Required("opening_id"): str}
)
@websocket_api.require_admin
@callback
def websocket_remove_opening(hass, connection, msg) -> None:
    """Remove a placed window or door opening."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_remove_opening",
        msg["opening_id"],
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_door",
        vol.Required("x"): strict_float,
        vol.Required("y"): strict_float,
        vol.Required("axis"): vol.In(("horizontal", "vertical")),
        vol.Required("room_id"): str,
        vol.Required("side"): vol.In(SIDES),
        vol.Required("offset"): strict_int,
    }
)
@websocket_api.require_admin
@callback
def websocket_move_door(hass, connection, msg) -> None:
    """Move a structural shared-wall door opening."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_move_door",
        msg["x"],
        msg["y"],
        msg["axis"],
        msg["room_id"],
        msg["side"],
        msg["offset"],
        answer=lambda door: door,
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/remove_door",
        vol.Required("x"): strict_float,
        vol.Required("y"): strict_float,
        vol.Required("axis"): vol.In(("horizontal", "vertical")),
    }
)
@websocket_api.require_admin
@callback
def websocket_remove_door(hass, connection, msg) -> None:
    """Remove a structural shared-wall door opening."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_remove_door",
        msg["x"],
        msg["y"],
        msg["axis"],
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_lamp",
        vol.Required("room_id"): str,
        **_POSITION,
    }
)
@websocket_api.require_admin
@callback
def websocket_move_lamp(hass, connection, msg) -> None:
    """Move the bedroom desk lamp to a custom floor position or room."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_move_lamp",
        msg["room_id"],
        msg["x"],
        msg["y"],
    )


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/remove_lamp"})
@websocket_api.require_admin
@callback
def websocket_remove_lamp(hass, connection, msg) -> None:
    """Remove/hide the bedroom desk lamp."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_remove_lamp",
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/entities",
        vol.Optional("domain"): vol.In(ENTITY_LINK_DOMAINS),
    }
)
@websocket_api.require_admin
@callback
def websocket_entities(hass, connection, msg) -> None:
    """List Home Assistant entities and sensors eligible for object linking."""
    _runtime(hass)
    entities = _optional_registry(er.async_get, hass)
    devices = _optional_registry(dr.async_get, hass)
    areas = _optional_registry(ar.async_get, hass)
    domains = (msg["domain"],) if "domain" in msg else ENTITY_LINK_DOMAINS
    items = []
    for domain in domains:
        for state in hass.states.async_all(domain):
            area_id, area_name = _entity_area(state.entity_id, entities, devices, areas)
            items.append(
                {
                    "entity_id": state.entity_id,
                    "domain": state.domain,
                    "name": state.name,
                    "state": state.state,
                    "unit": state.attributes.get(ATTR_UNIT_OF_MEASUREMENT),
                    "device_class": state.attributes.get("device_class"),
                    "area": area_name,
                    **({"area_id": area_id} if area_id else {}),
                }
            )
    connection.send_result(
        msg["id"], sorted(items, key=lambda item: item["name"].casefold())
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/bind_object",
        vol.Required("target_type"): vol.In(("furniture", "opening", "shade")),
        vol.Required("target_id"): str,
        vol.Required("entity_id"): _BINDING,
    }
)
@websocket_api.require_admin
@callback
def websocket_bind_object(hass, connection, msg) -> None:
    """Bind or unbind a Home Assistant entity or sensor on an object."""
    _runtime(hass).async_bind_object(
        msg["target_type"], msg["target_id"], msg["entity_id"]
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/toggle_object",
        vol.Optional("confirmed_unlock"): str,
        vol.Optional("expected_state"): str,
        vol.Required("target_type"): vol.In(("furniture", "opening", "shade")),
        vol.Required("target_id"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_toggle_object(hass, connection, msg) -> None:
    """Toggle the Home Assistant entity linked to a diorama object."""
    await _runtime(hass).async_toggle_object(
        msg["target_type"],
        msg["target_id"],
        context=connection.context(msg),
        confirmed_unlock=msg.get("confirmed_unlock"),
        expected_state=msg.get("expected_state"),
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/control_object",
        vol.Required("target_type"): vol.In(
            ("furniture", "opening", "shade", "fixture", "lamp")
        ),
        vol.Required("target_id"): str,
        vol.Required("link"): str,
        vol.Required("control"): vol.In(tuple(CONTROL_SCHEMAS)),
        # Checked by the control's own schema, and again against the device.
        vol.Optional("value"): object,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_control_object(hass, connection, msg) -> None:
    """Set one value or press one button on the device linked to an object."""
    await _runtime(hass).async_control_object(
        msg["target_type"],
        msg["target_id"],
        msg["link"],
        msg["control"],
        {"value": msg["value"]} if "value" in msg else {},
        context=connection.context(msg),
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/control_vacuum",
        vol.Required("item_id"): str,
        vol.Required("entity_id"): str,
        vol.Required("control"): vol.In(tuple(VACUUM_ACTIONS)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_control_vacuum(hass, connection, msg) -> None:
    """Start, pause or send home the vacuum linked to a furniture item."""
    await _runtime(hass).async_control_vacuum(
        msg["item_id"],
        msg["entity_id"],
        msg["control"],
        context=connection.context(msg),
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/rotate_furniture",
        vol.Required("item_id"): str,
        vol.Optional("rotation"): vol.In(VALID_ROTATIONS),
    }
)
@websocket_api.require_admin
@callback
def websocket_rotate_furniture(hass, connection, msg) -> None:
    """Rotate a placed furniture item by 90 degrees or to a specific angle."""
    rotation = _runtime(hass).async_rotate_furniture(
        msg["item_id"], msg.get("rotation")
    )
    connection.send_result(msg["id"], {"rotation": rotation})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/rename_object",
        vol.Required("target_type"): vol.In(("furniture", "opening", "fixture")),
        vol.Required("target_id"): str,
        vol.Required("name"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_rename_object(hass, connection, msg) -> None:
    """Set or clear a custom display name on a diorama object."""
    _runtime(hass).async_rename_object(
        msg["target_type"], msg["target_id"], msg["name"]
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/throw_ball",
        vol.Required("room_id"): str,
        vol.Required("x"): _FURNITURE_COORDINATE,
        vol.Required("y"): _FURNITURE_COORDINATE,
    }
)
@websocket_api.require_admin
@callback
def websocket_throw_ball(hass, connection, msg) -> None:
    """Throw a virtual ball on a free floor."""
    _runtime(hass).async_throw_ball(msg["room_id"], msg["x"], msg["y"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/decorate_snowman",
        vol.Optional("hat"): vol.In(PARTS["hat"]),
        vol.Optional("scarf"): vol.In(PARTS["scarf"]),
        vol.Optional("nose"): vol.In(PARTS["nose"]),
    }
)
@websocket_api.require_admin
@callback
def websocket_decorate_snowman(hass, connection, msg) -> None:
    """Choose the hat, scarf and nose of the snowman in the yard."""
    look = {part: msg[part] for part in PARTS if part in msg}
    connection.send_result(msg["id"], _runtime(hass).async_decorate_snowman(look))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/give_snack",
        vol.Required("resident_id"): vol.All(str, vol.Length(min=1, max=64)),
        vol.Required("snack"): vol.In(SNACKS),
    }
)
@websocket_api.require_admin
@callback
def websocket_give_snack(hass, connection, msg) -> None:
    """Hand a resident a snack; no device is controlled and no meal recorded."""
    result = _runtime(hass).async_give_snack(msg["resident_id"], msg["snack"])
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/interact_resident",
        vol.Required("resident_id"): str,
        vol.Required("interaction"): vol.In(("greet", "play", "pet")),
    }
)
@websocket_api.require_admin
@callback
def websocket_interact_resident(hass, connection, msg) -> None:
    """Interact with a resident without controlling a Home Assistant device."""
    result = _runtime(hass).async_interact_resident(
        msg["resident_id"], msg["interaction"]
    )
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_resident",
        vol.Required("name"): str,
        vol.Required("kind"): vol.In(RESIDENT_KINDS),
        vol.Required("room_id"): str,
        vol.Optional("color"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_add_resident(hass, connection, msg) -> None:
    """Add a new person, pet or character to the home."""
    resident_id = _runtime(hass).async_add_resident(
        msg["name"], msg["kind"], msg["room_id"], msg.get("color", "#6c92b8")
    )
    connection.send_result(msg["id"], {"resident_id": resident_id})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/update_resident",
        vol.Required("resident_id"): str,
        vol.Optional("name"): str,
        vol.Optional("kind"): vol.In(RESIDENT_KINDS),
        vol.Optional("room_id"): str,
        vol.Optional("color"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_update_resident(hass, connection, msg) -> None:
    """Update an existing additional resident."""
    _runtime(hass).async_update_resident(
        msg["resident_id"],
        name=msg.get("name"),
        kind=msg.get("kind"),
        room_id=msg.get("room_id"),
        color=msg.get("color"),
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/remove_resident",
        vol.Required("resident_id"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_remove_resident(hass, connection, msg) -> None:
    """Remove an additional resident from the home."""
    _runtime(hass).async_remove_resident(msg["resident_id"])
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


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/place_work",
        vol.Required("work_id"): str,
        vol.Required("expected"): vol.Any(str, None),
        vol.Required("desk"): vol.Any(str, None),
    }
)
@websocket_api.require_admin
@callback
def websocket_place_work(hass, connection, msg) -> None:
    """Move a completed work to an empty desk slot or storage."""
    _runtime(hass).async_place_work(msg["work_id"], msg["expected"], msg["desk"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_auto_display",
        vol.Required("enabled"): bool,
    }
)
@websocket_api.require_admin
@callback
def websocket_set_auto_display(hass, connection, msg) -> None:
    """Set the household preference for future works."""
    _runtime(hass).async_set_auto_display(msg["enabled"])
    connection.send_result(msg["id"])


_ROOM_DIM = vol.All(strict_int, vol.Range(min=MIN_ROOM_SIZE, max=MAX_ROOM_SIZE))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/add_space",
        vol.Required("anchor"): str,
        vol.Required("kind"): vol.In(ROOM_SIZES),
        vol.Required("side"): vol.In(SIDES),
        vol.Optional("width"): _ROOM_DIM,
        vol.Optional("height"): _ROOM_DIM,
        vol.Optional("offset", default=0): strict_int,
    }
)
@websocket_api.require_admin
@callback
def websocket_add_space(hass, connection, msg) -> None:
    """Attach a room to a wall of an existing room."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_add_space",
        msg["anchor"],
        msg["kind"],
        msg["side"],
        msg.get("width"),
        msg.get("height"),
        msg["offset"],
        answer=lambda room_id: {"room_id": room_id},
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/resize_space",
        vol.Required("room_id"): str,
        vol.Required("width"): _ROOM_DIM,
        vol.Required("height"): _ROOM_DIM,
        vol.Optional("sides"): vol.All([vol.In(SIDES)], vol.Length(max=4)),
        vol.Optional("dry_run"): bool,
    }
)
@websocket_api.require_admin
@callback
def websocket_resize_space(hass, connection, msg) -> None:
    """Resize an existing room, or only say what resizing it would do."""
    args = (msg["room_id"], msg["width"], msg["height"], msg.get("sides"))
    if msg.get("dry_run"):
        connection.send_result(msg["id"], _runtime(hass).preview_resize_space(*args))
        return
    _edit_layout(hass, connection, msg, "async_resize_space", *args)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_wall",
        vol.Required("room_id"): str,
        vol.Required("side"): vol.In(SIDES),
        vol.Required("delta"): vol.All(
            strict_int, vol.Range(min=1 - MAX_ROOM_SIZE, max=MAX_ROOM_SIZE - 1)
        ),
        # Every room that moves with the wall, as [x, y, width, height].
        vol.Required("expected"): {
            str: vol.All([strict_int], vol.Length(min=4, max=4))
        },
        vol.Optional("dry_run"): bool,
    }
)
@websocket_api.require_admin
@callback
def websocket_move_wall(hass, connection, msg) -> None:
    """Push a wall, or only say what pushing it would do."""
    args = (msg["room_id"], msg["side"], msg["delta"], msg["expected"])
    if msg.get("dry_run"):
        connection.send_result(msg["id"], _runtime(hass).preview_move_wall(*args))
        return
    _edit_layout(hass, connection, msg, "async_move_wall", *args)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/merge_spaces",
        vol.Required("room_id"): str,
        vol.Required("other_id"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_merge_spaces(hass, connection, msg) -> None:
    """Join two rooms under the first room's identity."""
    _edit_layout(
        hass, connection, msg, "async_merge_spaces", msg["room_id"], msg["other_id"]
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/split_space",
        vol.Required("room_id"): str,
        vol.Required("axis"): vol.In(("vertical", "horizontal")),
        vol.Required("at"): vol.All(
            strict_int, vol.Range(min=1, max=MAX_ROOM_SIZE - 1)
        ),
        vol.Required("new_side"): vol.In(SIDES),
        vol.Required("kind"): vol.In(ROOM_SIZES),
        vol.Optional("open", default=True): bool,
        vol.Optional("dry_run"): bool,
    }
)
@websocket_api.require_admin
@callback
def websocket_split_space(hass, connection, msg) -> None:
    """Cut a room in two, or only say what cutting it would do."""
    args = tuple(msg[k] for k in ("room_id", "axis", "at", "new_side", "kind", "open"))
    if msg.get("dry_run"):
        connection.send_result(msg["id"], _runtime(hass).preview_split_space(*args))
        return
    _edit_layout(
        hass,
        connection,
        msg,
        "async_split_space",
        *args,
        answer=lambda room_id: {"room_id": room_id},
    )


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
        vol.Required("type"): f"{DOMAIN}/set_space_kind",
        vol.Required("room_id"): str,
        vol.Required("kind"): vol.In(ROOM_SIZES),
        # What to call the first room of a home when it is made a bedroom.
        vol.Optional("name"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_set_space_kind(hass, connection, msg) -> None:
    """Change what kind of room a room is."""
    _edit_layout(
        hass,
        connection,
        msg,
        "async_set_space_kind",
        msg["room_id"],
        msg["kind"],
        msg.get("name"),
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_room_finishes",
        vol.Required("room_id"): str,
        vol.Required("wallpaper"): vol.In(WALL_FINISHES),
        vol.Required("floor"): vol.In(FLOOR_FINISHES),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_room_finishes(hass, connection, msg) -> None:
    """Set a room's wallpaper and floor finish."""
    _runtime(hass).async_set_room_finishes(
        msg["room_id"], msg["wallpaper"], msg["floor"]
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_furniture_finish",
        vol.Required("item_id"): str,
        vol.Required("color"): vol.In(FURNITURE_COLORS),
        vol.Required("material"): vol.In(FURNITURE_MATERIALS),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_furniture_finish(hass, connection, msg) -> None:
    """Set a furniture object's appearance."""
    _runtime(hass).async_set_furniture_finish(
        msg["item_id"], msg["color"], msg["material"]
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_opening_finish",
        vol.Required("opening_id"): str,
        vol.Required("color"): vol.In(OPENING_COLORS),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_opening_finish(hass, connection, msg) -> None:
    """Set a placed window or door opening's frame color."""
    _runtime(hass).async_set_opening_finish(msg["opening_id"], msg["color"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_door_finish",
        vol.Required("x"): strict_float,
        vol.Required("y"): strict_float,
        vol.Required("axis"): vol.In(("horizontal", "vertical")),
        vol.Required("color"): vol.In(OPENING_COLORS),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_door_finish(hass, connection, msg) -> None:
    """Set a shared-wall door's frame and leaf color."""
    _runtime(hass).async_set_door_finish(msg["x"], msg["y"], msg["axis"], msg["color"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_space",
        vol.Required("room_id"): str,
        vol.Required("anchor"): str,
        vol.Required("side"): vol.In(SIDES),
        vol.Required("offset"): strict_int,
        vol.Required("expected_x"): strict_int,
        vol.Required("expected_y"): strict_int,
        vol.Required("target_x"): strict_int,
        vol.Required("target_y"): strict_int,
        vol.Optional("dry_run"): bool,
    }
)
@websocket_api.require_admin
@callback
def websocket_move_space(hass, connection, msg) -> None:
    """Reattach a room through a new shared doorway, or only say what that does."""
    args = (
        msg["room_id"],
        msg["anchor"],
        msg["side"],
        msg["offset"],
        (msg["expected_x"], msg["expected_y"]),
        (msg["target_x"], msg["target_y"]),
    )
    if msg.get("dry_run"):
        connection.send_result(msg["id"], _runtime(hass).preview_move_space(*args))
        return
    _edit_layout(hass, connection, msg, "async_move_space", *args)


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
    _edit_layout(
        hass,
        connection,
        msg,
        "async_add_fixture",
        msg["room_id"],
        msg["x"],
        msg["y"],
        msg.get("entity_id"),
        answer=lambda light_id: {"light_id": light_id},
    )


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
    _edit_layout(
        hass,
        connection,
        msg,
        "async_remove_fixture",
        msg["light_id"],
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/move_fixture",
        vol.Required("light_id"): str,
        **_POSITION,
        vol.Inclusive("expected_x", "expected_position"): vol.All(
            strict_int, vol.Range(min=10, max=90)
        ),
        vol.Inclusive("expected_y", "expected_position"): vol.All(
            strict_int, vol.Range(min=10, max=90)
        ),
        vol.Optional("room_id"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_move_fixture(hass, connection, msg) -> None:
    """Move a ceiling light to a new position within or across rooms."""
    expected = (msg["expected_x"], msg["expected_y"]) if "expected_x" in msg else None
    _edit_layout(
        hass,
        connection,
        msg,
        "async_move_fixture",
        msg["light_id"],
        msg["x"],
        msg["y"],
        expected,
        msg.get("room_id"),
    )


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


_CLOCK = vol.Match(r"^([01]\d|2[0-3]):[0-5]\d\Z")


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/request_settings"})
@websocket_api.require_admin
@callback
def websocket_request_settings(hass, connection, msg) -> None:
    """Read the house request settings and which objects residents may ask about."""
    connection.send_result(msg["id"], _runtime(hass).request_settings_data())


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_request_settings",
        vol.Optional("quiet_hours"): vol.All([_CLOCK], vol.Length(min=2, max=2)),
        vol.Optional("daily_limit"): vol.All(strict_int, vol.Range(min=0, max=10)),
        vol.Optional("presence_entity"): _BINDING,
        vol.Optional("outdoor_pm25_entity"): _BINDING,
        vol.Optional("lawn_mower_entity"): _BINDING,
        vol.Optional("room_occupancy"): bool,
        vol.Optional("sky_heading"): vol.In(("north", "east", "south", "west")),
        vol.Optional("welcome_home"): bool,
        vol.Optional("event_props"): bool,
        vol.Optional("climate_min"): vol.All(strict_float, vol.Range(5, 35)),
        vol.Optional("climate_max"): vol.All(strict_float, vol.Range(5, 35)),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_request_settings(hass, connection, msg) -> None:
    """Change the quiet hours, the daily limit or the presence entity."""
    changes = {
        key: msg[key]
        for key in (
            "quiet_hours",
            "daily_limit",
            "presence_entity",
            "outdoor_pm25_entity",
            "lawn_mower_entity",
            "room_occupancy",
            "sky_heading",
            "welcome_home",
            "event_props",
            "climate_min",
            "climate_max",
        )
        if key in msg
    }
    runtime = _runtime(hass)
    runtime.async_set_request_settings(changes)
    connection.send_result(msg["id"], runtime.request_settings)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_soil_threshold",
        vol.Required("item_id"): str,
        vol.Required("threshold"): vol.All(
            strict_int, vol.Range(*SOIL_THRESHOLD_RANGE)
        ),
    }
)
@websocket_api.require_admin
@callback
def websocket_set_soil_threshold(hass, connection, msg) -> None:
    """Choose how dry one linked pot may get."""
    _runtime(hass).async_set_soil_threshold(msg["item_id"], msg["threshold"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/family_links"})
@websocket_api.require_admin
@callback
def websocket_family_links(hass, connection, msg) -> None:
    """Read which residents are linked to which people."""
    connection.send_result(msg["id"], _runtime(hass).family_link_data())


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_family_link",
        vol.Required("resident_id"): str,
        vol.Required("person_entity"): _BINDING,
    }
)
@websocket_api.require_admin
@callback
def websocket_set_family_link(hass, connection, msg) -> None:
    """Link a resident to a person, or unlink them."""
    runtime = _runtime(hass)
    runtime.async_set_family_link(msg["resident_id"], msg["person_entity"])
    connection.send_result(msg["id"], runtime.family_link_data())


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_requestable",
        vol.Required("key"): str,
        vol.Required("kinds"): [vol.In(REQUEST_KINDS)],
    }
)
@websocket_api.require_admin
@callback
def websocket_set_requestable(hass, connection, msg) -> None:
    """Let residents ask about an object (or stop), within the safety policy."""
    _runtime(hass).async_set_requestable(msg["key"], msg["kinds"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/respond_request",
        vol.Required("request_id"): str,
        vol.Required("action"): vol.In(("accept", "accept_apply", "defer", "decline")),
        vol.Optional("defer"): vol.In(("30m", "1h", "tonight")),
        vol.Optional("reason"): vol.In(("not_now", "i_like_it")),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_respond_request(hass, connection, msg) -> None:
    """Answer a resident's request.

    Only ``accept_apply`` acts on a device: one safe action, re-checked on the
    server, run with the caller's own context. Every other answer controls nothing.
    """
    runtime = _runtime(hass)
    if msg["action"] == "accept_apply":
        result = await runtime.async_apply_request(
            msg["request_id"],
            user_id=connection.user.id,
            context=connection.context(msg),
        )
    else:
        result = runtime.async_respond_request(
            msg["request_id"],
            msg["action"],
            user_id=connection.user.id,
            defer=msg.get("defer"),
            reason=msg.get("reason"),
        )
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/dismiss_notice",
        vol.Required("notice_id"): str,
    }
)
@websocket_api.require_admin
@callback
def websocket_dismiss_notice(hass, connection, msg) -> None:
    """Dismiss a resident's message for everyone."""
    _runtime(hass).async_dismiss_notice(msg["notice_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/away_summary"})
@websocket_api.require_admin
@callback
def websocket_away_summary(hass, connection, msg) -> None:
    """What ended while this user was away; asking marks them as having looked."""
    items = _runtime(hass).async_away_summary(connection.user.id)
    connection.send_result(msg["id"], {"items": items})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/reset_world",
        vol.Required("preset"): vol.In(tuple(WorldPreset)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_reset_world(hass, connection, msg) -> None:
    """Start a new world from the selected preset."""
    await _runtime(hass).async_reset_world(WorldPreset(msg["preset"]))
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/memory_scene",
        vol.Required("card"): vol.In(tuple(sorted(CARDS))),
    }
)
@websocket_api.require_admin
@callback
def websocket_memory_scene(hass, connection, msg) -> None:
    """Read the scene or the latest moment of one card; nothing is changed."""
    connection.send_result(msg["id"], _runtime(hass).memory_book.scene(msg["card"]))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/take_photo",
        vol.Required("room_id"): vol.All(str, vol.Length(min=1, max=64)),
        vol.Required("angle"): vol.All(strict_float, vol.Range(min=-pi, max=pi)),
    }
)
@websocket_api.require_admin
@callback
def websocket_take_photo(hass, connection, msg) -> None:
    """Capture the named room at the live camera's angle."""
    result = _runtime(hass).async_take_photo(msg["room_id"], msg["angle"])
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/read_photo",
        vol.Required("photo_id"): vol.All(str, vol.Length(min=1, max=64)),
    }
)
@websocket_api.require_admin
@callback
def websocket_read_photo(hass, connection, msg) -> None:
    """Get the 3D scene of one photo."""
    connection.send_result(msg["id"], _runtime(hass).async_read_photo(msg["photo_id"]))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/delete_photo",
        vol.Required("photo_id"): vol.All(str, vol.Length(min=1, max=64)),
    }
)
@websocket_api.require_admin
@callback
def websocket_delete_photo(hass, connection, msg) -> None:
    """Remove one photo from the shared album."""
    _runtime(hass).async_delete_photo(msg["photo_id"])
    connection.send_result(msg["id"])


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Register the HomeLife WebSocket commands."""
    for handler in (
        websocket_subscribe,
        websocket_lights,
        websocket_areas,
        websocket_set_room_area,
        websocket_set_weather_source,
        websocket_tomorrow_forecast,
        websocket_bind,
        websocket_light,
        websocket_add_furniture,
        websocket_move_furniture,
        websocket_apply_furniture_history,
        websocket_apply_layout_history,
        websocket_remove_furniture,
        websocket_place_work,
        websocket_set_auto_display,
        websocket_add_opening,
        websocket_move_opening,
        websocket_remove_opening,
        websocket_set_window_shade,
        websocket_move_door,
        websocket_remove_door,
        websocket_move_lamp,
        websocket_remove_lamp,
        websocket_entities,
        websocket_bind_object,
        websocket_toggle_object,
        websocket_control_object,
        websocket_control_vacuum,
        websocket_rotate_furniture,
        websocket_rename_object,
        websocket_set_soil_threshold,
        websocket_set_room_finishes,
        websocket_set_furniture_finish,
        websocket_set_opening_finish,
        websocket_set_door_finish,
        websocket_throw_ball,
        websocket_decorate_snowman,
        websocket_interact_resident,
        websocket_give_snack,
        websocket_add_resident,
        websocket_update_resident,
        websocket_remove_resident,
        websocket_add_space,
        websocket_resize_space,
        websocket_move_wall,
        websocket_set_wall_open,
        websocket_merge_spaces,
        websocket_split_space,
        websocket_set_space_kind,
        websocket_rename_space,
        websocket_move_space,
        websocket_add_fixture,
        websocket_remove_space,
        websocket_remove_fixture,
        websocket_move_fixture,
        websocket_bind_fixture,
        websocket_set_fixture,
        websocket_request_settings,
        websocket_set_request_settings,
        websocket_family_links,
        websocket_set_family_link,
        websocket_set_requestable,
        websocket_respond_request,
        websocket_dismiss_notice,
        websocket_away_summary,
        websocket_reset_world,
        websocket_memory_scene,
        websocket_take_photo,
        websocket_read_photo,
        websocket_delete_photo,
    ):
        websocket_api.async_register_command(hass, handler)
