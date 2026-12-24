"""A real water heater linked to a bathtub or shower booth (HA-14). Read only.

When the water is near its set temperature, a resident with nothing else to do in that room
of an evening may take a bath. Nothing else changes: a heater that is cold, off, unknown,
stale or unlinked leaves bathing exactly as it was. The heater is never controlled, and no
temperature, mode or name of it leaves this module: screens get one word.

The state of a ``water_heater`` is its operation mode and the temperatures are its
``current_temperature`` and ``temperature`` attributes, in the unit Home Assistant is set
to (2026.9.3 and 2026.10.4, ``water_heater/__init__.py``).
"""

import math
from hashlib import sha256
from typing import Any

from homeassistant.const import (
    STATE_OFF,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    UnitOfTemperature,
)
from homeassistant.core import State

HEATER_DOMAIN = "water_heater"
KINDS = ("bathtub", "shower_booth")
# How far below the set temperature still counts as ready, in °C.
READY_MARGIN = 3.0
# A reading not reported again for this long is not trusted.
STALE_SECONDS = 3 * 3600
# The extra chance: one in this many eligible turns of an evening, once a day each.
BATH_ONE_IN = 6
BATH_HOURS = range(18, 23)
# What an idle plan may be for a bath to take its place.
IDLE = ("rest", "sit", "play", "sweep")


def _celsius(value: Any, unit: str) -> float | None:
    if type(value) not in (int, float) or not math.isfinite(value):
        return None
    if unit == UnitOfTemperature.FAHRENHEIT:
        value = (value - 32) * 5 / 9
    return float(value) if 0 <= value <= 120 else None


def status(state: State | None, unit: str, now: float) -> str | None:
    """``off``, ``ready`` or ``on``; None when the heater says nothing usable."""
    if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return None
    if state.state == STATE_OFF:
        return "off"
    current = _celsius(state.attributes.get("current_temperature"), unit)
    target = _celsius(state.attributes.get("temperature"), unit)
    if (
        current is None
        or target is None
        or now - state.last_reported.timestamp() > STALE_SECONDS
        or current < target - READY_MARGIN - 1e-9
    ):
        return "on"
    return "ready"


def bath_roll(who: str, day: int, turn: int) -> bool:
    """A fixed draw for one resident's turn, so a reload decides the same way."""
    digest = sha256(f"{who}:{day}:{turn}".encode()).digest()
    return digest[0] % BATH_ONE_IN == 0


class WaterHeaterMixin:
    """Read the heaters of the baths and offer the extra evening bath."""

    def _heater_status(self, item_id: str, now: float) -> str | None:
        entity_id = self.apartment.bindings.get(f"furniture:{item_id}", "")
        if not entity_id.startswith(f"{HEATER_DOMAIN}."):
            return None
        return status(
            self.hass.states.get(entity_id),
            self.hass.config.units.temperature_unit,
            now,
        )

    def _warm_bath(
        self, member_id: str, items, seats, now: float, day: int, turn: int, skip_booth
    ):
        """A free bath with warm water for this turn, or None.

        Reads only. The same turn answers the same way; after one, no more that day.
        """
        taken = self._warm_baths.get(member_id)
        if taken and taken[0] == day and taken[1] != turn:
            return None
        ready = [
            item
            for item in sorted(items, key=lambda item: item.id)
            if item.kind in KINDS
            and not (skip_booth and item.kind == "shower_booth")
            and not seats.full(item, member_id)
            and self._heater_status(item.id, now) == "ready"
        ]
        if not ready or not bath_roll(member_id, day, turn):
            return None
        return ready[0]

    def _heater_binding(self, item_id: str, now: float) -> dict[str, Any]:
        """What a linked bath's information says: one word and no entity attributes."""
        found = self._heater_status(item_id, now)
        bound = self.hass.states.get(
            self.apartment.bindings.get(f"furniture:{item_id}", "")
        )
        return {
            "state": "ok"
            if found
            else "unavailable"
            if bound is None or bound.state == STATE_UNAVAILABLE
            else "unknown",
            "water": {"status": found},
        }
