"""The one safe action "do it for me" may take for a request.

Pure planning from a device's state: no Home Assistant objects are touched and
nothing is called here. The caller re-validates the request, runs the returned
plan with the user's own context, and still judges the outcome by what it
observes afterwards. Anything not clearly supported is refused.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from . import requests_rules as rules

REFUSED = "apply_unsupported"

# Feature bits of the Home Assistant entity platforms (stable public values).
CLIMATE_TARGET_TEMPERATURE = 1
COVER_OPEN = 1
MEDIA_PLAYER_PLAY = 16384

LIGHT_DOWN_FACTOR = 0.4
LIGHT_DOWN_MIN_PCT = 10
FAHRENHEIT_STEP = 2.0  # about 1.1 degrees Celsius, under the 1.5 limit
CLIMATE_MODES = {"heat": ("heat", "auto"), "cool": ("cool", "auto")}


class ApplyRefused(Exception):
    """The action cannot be done safely; the message is an error code."""


@dataclass(frozen=True, slots=True)
class ApplyPlan:
    """One service call, fully decided."""

    domain: str
    service: str
    data: dict[str, Any]


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value) if value == value and abs(value) != float("inf") else None


def _features(attributes: Mapping[str, Any]) -> int:
    value = attributes.get("supported_features")
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


def _to_celsius(value: float, fahrenheit: bool) -> float:
    return (value - 32) * 5 / 9 if fahrenheit else value


def plan_apply(
    kind: str,
    entity_id: str,
    state: str,
    attributes: Mapping[str, Any],
    settings: Mapping[str, Any],
    *,
    fahrenheit: bool = False,
) -> ApplyPlan:
    """The single action serving a request of this kind, or ApplyRefused."""
    domain = entity_id.partition(".")[0]
    entity = {"entity_id": entity_id}
    if kind == "light_up" and domain in ("light", "switch") and state == "off":
        return ApplyPlan(domain, "turn_on", entity)
    if kind == "light_down" and domain in ("light", "switch") and state == "on":
        return _light_down(domain, attributes, entity)
    if kind in rules.CLIMATE_KINDS and domain == "climate":
        return _climate(kind, entity_id, state, attributes, settings, fahrenheit)
    if kind == "cool" and domain == "fan" and state == "off":
        return ApplyPlan("fan", "turn_on", entity)
    if (
        kind == "sunlight"
        and domain == "cover"
        and state in ("closed", "closing")
        and _features(attributes) & COVER_OPEN
    ):
        return ApplyPlan("cover", "open_cover", entity)
    if kind == "ventilate":
        if domain in ("fan", "switch") and state == "off":
            return ApplyPlan(domain, "turn_on", entity)
        if (
            domain == "cover"
            and attributes.get("device_class") == "window"
            and state in ("closed", "closing")
            and _features(attributes) & COVER_OPEN
        ):
            return ApplyPlan("cover", "open_cover", entity)
    if kind == "music" and domain == "media_player":
        return _music(state, attributes, entity)
    raise ApplyRefused(REFUSED)


def _light_down(
    domain: str, attributes: Mapping[str, Any], entity: dict[str, Any]
) -> ApplyPlan:
    brightness = attributes.get("brightness")
    if domain == "light" and type(brightness) is int and brightness > 0:
        pct = max(LIGHT_DOWN_MIN_PCT, round(brightness / 255 * 100 * LIGHT_DOWN_FACTOR))
        target_brightness = round(pct / 100 * 255)
        if target_brightness <= brightness * rules.BRIGHTNESS_DROP:
            return ApplyPlan("light", "turn_on", {**entity, "brightness_pct": pct})
    return ApplyPlan(domain, "turn_off", entity)


def _music(
    state: str, attributes: Mapping[str, Any], entity: dict[str, Any]
) -> ApplyPlan:
    queued = bool(attributes.get("media_title") or attributes.get("media_content_id"))
    if (
        state in ("paused", "idle")
        and queued
        and _features(attributes) & MEDIA_PLAYER_PLAY
    ):
        return ApplyPlan("media_player", "media_play", entity)
    raise ApplyRefused(REFUSED)


def _climate(
    kind: str,
    entity_id: str,
    state: str,
    attributes: Mapping[str, Any],
    settings: Mapping[str, Any],
    fahrenheit: bool,
) -> ApplyPlan:
    """Move the single setpoint one step; never touch the mode or a range."""
    if state not in CLIMATE_MODES[kind]:
        raise ApplyRefused(REFUSED)
    if not _features(attributes) & CLIMATE_TARGET_TEMPERATURE:
        raise ApplyRefused(REFUSED)
    if (
        attributes.get("target_temp_low") is not None
        or attributes.get("target_temp_high") is not None
    ):
        raise ApplyRefused(REFUSED)
    current = _number(attributes.get("temperature"))
    if current is None:
        raise ApplyRefused(REFUSED)
    step = FAHRENHEIT_STEP if fahrenheit else rules.TEMPERATURE_DELTA
    new = round(current + (step if kind == "heat" else -step), 2)
    resolution = _number(attributes.get("target_temp_step"))
    if resolution is not None and (
        resolution <= 0 or abs(step / resolution - round(step / resolution)) > 1e-6
    ):
        raise ApplyRefused(REFUSED)
    low, high = _number(attributes.get("min_temp")), _number(attributes.get("max_temp"))
    if (low is not None and new < low) or (high is not None and new > high):
        raise ApplyRefused(REFUSED)
    celsius = _to_celsius(new, fahrenheit)
    change = abs(celsius - _to_celsius(current, fahrenheit))
    if (
        change > rules.MAX_CLIMATE_STEP
        or celsius < settings["climate_min"] - 1e-6
        or celsius > settings["climate_max"] + 1e-6
    ):
        raise ApplyRefused(REFUSED)
    return ApplyPlan(
        "climate",
        "set_temperature",
        {"entity_id": entity_id, "temperature": new},
    )
