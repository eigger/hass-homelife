"""What a bound household appliance is doing, read from its state (never controlled).

LG ThinQ washers, dryers and dishwashers expose ``sensor.*_current_status`` (a
``device_class: enum``) and a ``switch.*_power``. Either may be bound to the object.
The classification is deliberately conservative: only a state that clearly means "a
cycle is in progress" is ``running`` and only ``end`` is ``done``; anything else
(``power_off``, ``initial``, ``reserved``, ``pause``, ``cancel``, ``error``,
``power_fail``, unavailable, unknown or a word nobody has heard of) is ``None``.
"""

from collections.abc import Mapping

from homeassistant.const import (
    ATTR_SUPPORTED_FEATURES,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er

RUNNING = "running"
DONE = "done"

# Cycle states of the LG washer, dryer and dishwasher in which the drum or the spray arms
# are doing something. "detergent_amount" and "reserved" are waiting, not working.
RUNNING_STATES = frozenset(
    {
        "running",
        "prewash",
        "rinsing",
        "rinse_hold",
        "spinning",
        "drying",
        "night_dry",
        "detecting",
        "dispensing",
        "refreshing",
        "steam_softening",
        "cooling",
        "wrinkle_care",
        "add_drain",
    }
)
DONE_STATES = frozenset({"end"})

# A robot vacuum's ``vacuum.*`` state. Only a state that clearly says what the robot is
# doing is classified; anything else (unavailable, unknown, a word nobody has heard of) is ``None``.
CLEANING = "cleaning"
RETURNING = "returning"
DOCKED = "docked"
IDLE = "idle"
ERROR = "error"
VACUUM_PHASES = {
    "cleaning": CLEANING,
    "returning": RETURNING,
    "docked": DOCKED,
    "idle": IDLE,
    "paused": IDLE,
    "error": ERROR,
}

# A fridge door: a door sensor says "on" (open) or, for some integrations, "open".
DOOR_OPEN_STATES = frozenset({STATE_ON, "open"})

# How long after the state changed to ``end`` a resident still unloads the machine, and how
# long after the door opened one still peeks into the fridge (seconds). The real machine may
# sit at ``end`` for hours; the residents have long since lost interest. Unloading is
# short so the one resident who does it is not held at the machine.
UNLOAD_WINDOW = 10 * 60.0
FRIDGE_PEEK_WINDOW = 5 * 60.0


def appliance_phase(domain: str, value: str) -> str | None:
    """``running``, ``done`` or ``None`` for a bound appliance state."""
    value = value.strip().lower()
    if domain == "switch":
        return RUNNING if value == STATE_ON else None
    if domain == "sensor":
        if value in RUNNING_STATES:
            return RUNNING
        if value in DONE_STATES:
            return DONE
    return None


def vacuum_phase(domain: str, value: str) -> str | None:
    """``cleaning``, ``returning``, ``docked``, ``idle``, ``error`` or ``None`` for a bound vacuum."""
    if domain != "vacuum":
        return None
    return VACUUM_PHASES.get(value.strip().lower())


# What the user can tell a bound vacuum to do from its object: the ``vacuum`` action to call and
# the ``VacuumEntityFeature`` bit the vacuum needs for it.
VACUUM_ACTIONS = {
    "start": ("start", 8192),
    "pause": ("pause", 4),
    "return": ("return_to_base", 16),
}


def vacuum_actions(state: State | None) -> list[str]:
    """The ``VACUUM_ACTIONS`` a bound vacuum supports; none while its state is not known."""
    if (
        state is None
        or state.domain != "vacuum"
        or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN)
    ):
        return []
    features = state.attributes.get(ATTR_SUPPORTED_FEATURES)
    if not isinstance(features, int):
        return []
    return [action for action, (_, bit) in VACUUM_ACTIONS.items() if features & bit]


def vacuum_areas(hass: HomeAssistant, entity_id: str) -> set[str]:
    """The HA areas the user mapped to the robot's own map (vacuum entity settings).

    Empty when nothing is mapped. An area without any map segment does not count.
    """
    entry = er.async_get(hass).async_get(entity_id)
    mapping = entry.options.get("vacuum", {}).get("area_mapping") if entry else None
    if not isinstance(mapping, Mapping):
        return set()
    return {area_id for area_id, segments in mapping.items() if segments}


def vacuum_mopping(hass: HomeAssistant, entity_id: str) -> bool:
    """Whether the robot behind a bound ``vacuum.*`` is mopping, read from its own device.

    A ``binary_sensor`` of the same device whose entity ID or translation key says "mop" and
    that is on (a Roborock's attached mop), or its mop intensity ``select`` (entity ID or
    translation key ``mop_intensity``) whose state is anything but off or none. A mop *mode*
    select (standard, deep) is never off, so it says nothing. Nothing found, no device, or no registry entry
    means False. Only ever read.
    """
    registry = er.async_get(hass)
    entry = registry.async_get(entity_id)
    if entry is None or not entry.device_id:
        return False
    for other in er.async_entries_for_device(registry, entry.device_id):
        if other.entity_id == entity_id:
            continue
        state = hass.states.get(other.entity_id)
        if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
            continue
        if other.domain == "binary_sensor":
            named = "mop" in other.entity_id.lower() or "mop" in (
                other.translation_key or ""
            )
            if named and state.state == STATE_ON:
                return True
        elif (
            other.domain == "select"
            and (
                "mop_intensity" in other.entity_id.lower()
                or other.translation_key == "mop_intensity"
            )
            and state.state.strip().lower() not in ("off", "none")
        ):
            return True
    return False


def door_open(domain: str, value: str) -> bool:
    """Whether a bound door sensor says the door is open.

    Only a door sensor counts: a fridge may be bound to another entity of the appliance
    (an express-mode switch, a temperature) whose "on" says nothing about the door.
    """
    return domain == "binary_sensor" and value.strip().lower() in DOOR_OPEN_STATES


__all__ = [
    "CLEANING",
    "DOCKED",
    "DONE",
    "ERROR",
    "IDLE",
    "RETURNING",
    "VACUUM_ACTIONS",
    "VACUUM_PHASES",
    "vacuum_actions",
    "vacuum_areas",
    "vacuum_mopping",
    "vacuum_phase",
    "DOOR_OPEN_STATES",
    "FRIDGE_PEEK_WINDOW",
    "RUNNING",
    "UNLOAD_WINDOW",
    "appliance_phase",
    "door_open",
]
