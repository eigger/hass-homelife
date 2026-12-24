"""The fine controls a linked device offers: a fixed table from a control to one action.

Pure apart from reading the state it is given. The browser names a control and a value,
never an action, an entity or any other data; the same checks decide what the snapshot
offers and what a command may still do. Attribute names and feature bits are those of
Home Assistant 2026.9.3 and 2026.10.4.
"""

import hashlib
import math
from typing import Any

import voluptuous as vol
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import State
from homeassistant.exceptions import HomeAssistantError

from .safety import EXCLUDED_COVER_CLASSES
from .websocket_validators import strict_float, strict_int

# Feature bits of each domain's ``supported_features``.
CLIMATE_TARGET_TEMPERATURE = 1
COVER_SET_POSITION = 4
COVER_STOP = 8
FAN_SET_SPEED = 1
MEDIA_PAUSE = 1
MEDIA_VOLUME_SET = 4
MEDIA_PLAY = 16384

# Colour modes of a light that cannot be dimmed.
UNDIMMABLE_MODES = frozenset({"onoff", "unknown"})
# Sliders move in these steps where the device names none.
COLOR_TEMP_STEP = 50

_NO_VALUE = vol.Schema({})
_PERCENT = vol.Schema({vol.Required("value"): vol.All(strict_int, vol.Range(0, 100))})
_WHOLE = vol.Schema({vol.Required("value"): strict_int})
_NUMBER = vol.Schema({vol.Required("value"): strict_float})

# The shape of what a command may carry, one schema per control.
SCHEMAS = {
    "brightness": _PERCENT,
    "color_temp": _WHOLE,
    "temperature": _NUMBER,
    "position": _PERCENT,
    "stop": _NO_VALUE,
    "play": _NO_VALUE,
    "pause": _NO_VALUE,
    "volume": _PERCENT,
    "fan_speed": _PERCENT,
    "humidity": _PERCENT,
}


def link_token(entity_id: str) -> str:
    """A mark of which device the user's screen showed, without sending it back."""
    return hashlib.sha256(entity_id.encode()).hexdigest()[:16]


def _number(value: Any) -> float | None:
    if type(value) not in (int, float) or not math.isfinite(value):
        return None
    return float(value)


def _tidy(value: float) -> int | float:
    value = round(value, 2)
    return int(value) if value.is_integer() else value


def _span(
    value: Any, low: Any, high: Any, step: Any, **extra: Any
) -> dict[str, Any] | None:
    """A slider on the multiples of ``step`` that lie within the device's limits."""
    low, high, step = _number(low), _number(high), _number(step)
    if low is None or high is None or step is None or step <= 0:
        return None
    if not math.isfinite(low / step) or not math.isfinite(high / step):
        return None
    first = math.ceil(low / step - 1e-6) * step
    last = math.floor(high / step + 1e-6) * step
    if first > last:
        return None
    current = _number(value)
    return {
        "value": None if current is None else _tidy(current),
        "min": _tidy(first),
        "max": _tidy(last),
        "step": _tidy(step),
        **extra,
    }


def _light(state: State, features: int, unit: str) -> dict[str, Any]:
    if state.state not in (STATE_ON, STATE_OFF):
        return {}
    attributes = state.attributes
    modes = attributes.get("supported_color_modes")
    if not isinstance(modes, (list, tuple, set)) or not all(
        isinstance(mode, str) for mode in modes
    ):
        return {}
    result: dict[str, Any] = {}
    if any(mode not in UNDIMMABLE_MODES for mode in modes):
        level = _number(attributes.get("brightness"))
        result["brightness"] = _span(
            None if level is None else max(1, round(level * 100 / 255)), 1, 100, 1
        )
    if "color_temp" in modes:
        result["color_temp"] = _span(
            attributes.get("color_temp_kelvin"),
            attributes.get("min_color_temp_kelvin"),
            attributes.get("max_color_temp_kelvin"),
            COLOR_TEMP_STEP,
        )
    return result


def _climate(state: State, features: int, unit: str) -> dict[str, Any]:
    # Off, or a mode that keeps only a low and high target, has no single setpoint.
    attributes = state.attributes
    if (
        state.state == STATE_OFF
        or not features & CLIMATE_TARGET_TEMPERATURE
        or _number(attributes.get("temperature")) is None
    ):
        return {}
    # Temperatures are already in the house's own unit, and are sent back in it.
    step = attributes.get("target_temp_step", 1 if unit == "°F" else 0.5)
    return {
        "temperature": _span(
            attributes["temperature"],
            attributes.get("min_temp"),
            attributes.get("max_temp"),
            step,
            unit=unit,
        )
    }


def _cover(state: State, features: int, unit: str) -> dict[str, Any]:
    result: dict[str, Any] = {}
    # A door, garage or gate is only opened or shut whole, never left part way from
    # here. Stopping one that is moving is offered all the same.
    # A class that is not a name could be any of those, so it gets no position either.
    device_class = state.attributes.get("device_class")
    if features & COVER_SET_POSITION and (
        device_class is None
        or (
            isinstance(device_class, str) and device_class not in EXCLUDED_COVER_CLASSES
        )
    ):
        result["position"] = _span(state.attributes.get("current_position"), 0, 100, 1)
    if features & COVER_STOP:
        result["stop"] = {}
    return result


def _media_player(state: State, features: int, unit: str) -> dict[str, Any]:
    if state.state in (STATE_OFF, "standby"):
        return {}
    result: dict[str, Any] = {}
    # Buffering is the gap between songs: still playing, so the button does not flicker.
    if state.state in ("playing", "buffering"):
        if features & MEDIA_PAUSE:
            result["pause"] = {}
    elif features & MEDIA_PLAY:
        result["play"] = {}
    if features & MEDIA_VOLUME_SET:
        level = _number(state.attributes.get("volume_level"))
        result["volume"] = _span(
            None if level is None else round(level * 100), 0, 100, 1
        )
    return result


def _fan(state: State, features: int, unit: str) -> dict[str, Any]:
    if state.state not in (STATE_ON, STATE_OFF) or not features & FAN_SET_SPEED:
        return {}
    step = _number(state.attributes.get("percentage_step", 1))
    # A step under one percent is no real speed list, and would be a huge one.
    if step is None or not 1 <= step <= 100:
        return {}
    current = _number(state.attributes.get("percentage"))
    value = None if current is None else _tidy(current)
    if step == 1:
        return {"fan_speed": _span(value, 1, 100, 1)}
    # The speeds as HA counts them; zero is left to the off button.
    count = round(100 / step)
    speeds = [int(index * 100 / count + 1e-6) for index in range(1, count + 1)]
    return {"fan_speed": {"value": value, "values": speeds}}


def _humidifier(state: State, features: int, unit: str) -> dict[str, Any]:
    if state.state not in (STATE_ON, STATE_OFF):
        return {}
    attributes = state.attributes
    return {
        "humidity": _span(
            attributes.get("humidity"),
            attributes.get("min_humidity"),
            attributes.get("max_humidity"),
            attributes.get("target_humidity_step") or 1,
        )
    }


_DOMAINS = {
    "light": _light,
    "climate": _climate,
    "cover": _cover,
    "media_player": _media_player,
    "fan": _fan,
    "humidifier": _humidifier,
}


def describe(state: State | None, unit: str) -> dict[str, dict[str, Any]]:
    """What this device can be told right now; numbers only, no names."""
    if (
        state is None
        or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN)
        or (build := _DOMAINS.get(state.domain)) is None
    ):
        return {}
    features = state.attributes.get("supported_features")
    features = features if isinstance(features, int) else 0
    return {
        key: spec
        for key, spec in build(state, features, unit).items()
        if spec is not None
    }


def _allows(spec: dict[str, Any], value: float) -> bool:
    if "values" in spec:
        return value in spec["values"]
    if not spec["min"] <= value <= spec["max"]:
        return False
    # Colour temperature has no step of its own; the slider's is only for the hand.
    steps = value / spec["step"]
    return abs(steps - round(steps)) < 1e-6


def plan(
    state: State, unit: str, control: str, payload: dict[str, Any]
) -> tuple[str, str, dict[str, Any]]:
    """Turn one control into (domain, action, data), checked against the live device."""
    specs = describe(state, unit)
    if control not in specs:
        raise HomeAssistantError("unsupported_action")
    try:
        value = SCHEMAS[control](payload).get("value")
    except vol.Invalid as err:
        raise HomeAssistantError("invalid_value") from err
    spec = specs[control]
    if value is not None:
        if control == "color_temp":
            low = state.attributes["min_color_temp_kelvin"]
            high = state.attributes["max_color_temp_kelvin"]
            if not low <= value <= high:
                raise HomeAssistantError("invalid_value")
        elif not _allows(spec, value):
            raise HomeAssistantError("invalid_value")

    match control:
        case "brightness":
            return "light", "turn_on", {"brightness_pct": value}
        case "color_temp":
            return "light", "turn_on", {"color_temp_kelvin": value}
        case "temperature":
            return "climate", "set_temperature", {"temperature": _tidy(value)}
        case "position":
            return "cover", "set_cover_position", {"position": value}
        case "stop":
            return "cover", "stop_cover", {}
        case "play":
            return "media_player", "media_play", {}
        case "pause":
            return "media_player", "media_pause", {}
        case "volume":
            return "media_player", "volume_set", {"volume_level": value / 100}
        case "fan_speed":
            return "fan", "set_percentage", {"percentage": value}
        case _:
            return "humidifier", "set_humidity", {"humidity": value}
