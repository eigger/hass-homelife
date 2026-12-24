"""The power meter, solar panel and EV charger (HA-12). Display only.

Only four kinds of value are read: a power sensor's watts, a battery sensor's percentage,
a charging or plug contact and a charger's status word. No other entity or attribute of a
linked device is read, nothing is ever controlled, and nothing is saved.

Sign rule: a positive power is what the house draws (meter) or what the panel makes
(solar); a negative one is what the house sends out (meter). Home Assistant's energy
dashboard uses the same direction for a grid power sensor.

Two looks at the meter a day, at most, are a screen-only look (see ``looks``): they depend
on the clock alone, never on a value.
"""

from datetime import UTC, datetime
from math import isfinite, sqrt
from typing import Any
from zlib import crc32

from homeassistant.const import (
    ATTR_DEVICE_CLASS,
    ATTR_UNIT_OF_MEASUREMENT,
    PERCENTAGE,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    UnitOfPower,
)
from homeassistant.core import State, callback
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_conversion import PowerConverter

from .memo import _front
from .room_perception import STALE_AFTER
from .signals import day_window

METER = "energy_meter"
SOLAR = "solar_panel"
CHARGER = "ev_charger"
CHECK = "check_meter"
# What may be linked to each. Anything else of the same device is never read.
LINK_DOMAINS = {
    METER: ("sensor",),
    SOLAR: ("sensor",),
    CHARGER: ("sensor", "binary_sensor", "switch"),
}

# Power moves all the time, so a quiet hour means it can no longer be called current.
# A sensor that reports the same value again (a night-time 0 W) stays fresh: the age is
# counted from ``last_reported``, not from the last change.
POWER_STALE = 3600.0
# Below these a reading is noise or standby: the house neither draws nor sends, and a
# panel is not generating (inverters read a few watts, even negative ones, at night).
IDLE_WATTS = 10.0
SOLAR_WATTS = 20.0
# The meter's dial is the same for every home: a root scale that ends at 10 kW.
FULL_SCALE_WATTS = 10_000.0
NEEDLE_STEPS = 40

# Charger status words seen in HA 2026.10.4 enum sensors (Tesla, Tessie, Teslemetry,
# Volvo, Ohme, OpenEVSE, Peblar, NRGkick, Besen, Greencell, Lektrico, NexBlue, Victron).
# Anything else ("idle", "ready", "error", ...) says nothing here: it is never guessed.
STATUS_WORDS = {
    "charging": "charging",
    "charging_reduced": "charging",
    "complete": "done",
    "completed": "done",
    "completed_full_charge": "done",
    "charging_complete": "done",
    "charging_completed": "done",
    "charging_finished": "done",
    "finished": "done",
    "done": "done",
    "full_charge": "done",
    "charged": "done",
    "connected": "plugged",
    "plugged_in": "plugged",
    "stopped": "plugged",
    "paused": "plugged",
    "no_power": "plugged",
    "not_charging": "plugged",
    "suspended": "plugged",
    "scheduled": "plugged",
    "scheduled_charging": "plugged",
    "disconnected": "unplugged",
    "not_connected": "unplugged",
    "unplugged": "unplugged",
    "plug_not_connected": "unplugged",
    "no_ev_connected": "unplugged",
}

# Two times a day somebody may look: start minute, spread of the start, length.
METER_WINDOWS = ((9 * 60, 120, 30), (15 * 60, 180, 30))
CHECK_SECONDS = 30.0


def power_watts(state: State | None) -> float | None:
    """The watts of a power sensor, or None for anything else (an energy sensor too)."""
    if (
        state is None
        or state.domain != "sensor"
        or state.attributes.get(ATTR_DEVICE_CLASS) != "power"
    ):
        return None
    unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
    if not isinstance(unit, str) or unit not in PowerConverter.VALID_UNITS:
        return None
    try:
        value = PowerConverter.convert(float(state.state), unit, UnitOfPower.WATT)
    except ValueError, OverflowError:
        return None
    return value if isfinite(value) else None


def battery_percent(state: State | None) -> int | None:
    """The charge of a battery sensor in percent."""
    if (
        state is None
        or state.domain != "sensor"
        or state.attributes.get(ATTR_DEVICE_CLASS) != "battery"
        or state.attributes.get(ATTR_UNIT_OF_MEASUREMENT) not in (None, PERCENTAGE)
    ):
        return None
    try:
        value = float(state.state)
    except ValueError:
        return None
    return round(value) if isfinite(value) and 0 <= value <= 100 else None


def contact(state: State | None, device_class: str) -> bool | None:
    """A charging or plug contact: on, off, or nothing understood."""
    if (
        state is None
        or state.domain != "binary_sensor"
        or state.attributes.get(ATTR_DEVICE_CLASS) != device_class
        or state.state not in (STATE_ON, STATE_OFF)
    ):
        return None
    return state.state == STATE_ON


def status_word(state: State | None) -> str | None:
    """What a charger's status sensor says, from the words understood."""
    if (
        state is None
        or state.domain != "sensor"
        or state.attributes.get(ATTR_DEVICE_CLASS) not in (None, "enum")
    ):
        return None
    return STATUS_WORDS.get(state.state.strip().lower().replace(" ", "_"))


def needle(watts: float) -> float:
    """Where the needle points, -1 (sending out) to 1 (drawing), in small steps."""
    if abs(watts) < IDLE_WATTS:
        return 0.0
    size = min(1.0, sqrt(abs(watts) / FULL_SCALE_WATTS))
    size = round(size * NEEDLE_STEPS) / NEEDLE_STEPS
    return -size if watts < 0 else size


def _local(now: float) -> datetime:
    return dt_util.as_local(datetime.fromtimestamp(now, UTC))


def _old(state: State, now: float, limit: float) -> bool:
    return now - state.last_reported.timestamp() > limit


class EnergyMixin:
    """Read what the three energy objects show, and let somebody glance at the meter."""

    def _reset_energy(self) -> None:
        self._energy_only: dict[str, list[str]] = {}  # entity -> objects showing it
        self._energy_seen: dict[str, tuple] = {}  # object -> what was last shown
        self._meter_looks: dict[str, dict[str, Any]] = {}
        self._meter_used: set[tuple[int, int]] = set()  # (local day, window)
        self._meter_started = False

    @callback
    def _index_energy(self, now: float) -> None:
        """Note which entities only these objects use. Called when links change."""
        uses: dict[str, set[str]] = {}
        others: set[str] = set()
        for key, bound in self.apartment.bindings.items():
            target, _, item_id = key.partition(":")
            item = self.apartment.furniture.get(item_id)
            sources = {bound} | {
                signal.entity_id for signal in self._roles.get(key, {}).values()
            }
            if target == "furniture" and item and item.kind in LINK_DOMAINS:
                for entity_id in sources:
                    uses.setdefault(entity_id, set()).add(item_id)
            else:
                others |= sources
        others |= {fixture.entity_id for fixture in self.apartment.lights.values()}
        self._energy_only = {
            entity_id: sorted(items)
            for entity_id, items in uses.items()
            if entity_id not in others
        }
        self._energy_seen = {
            item_id: self._energy_signature(item_id, now)
            for items in self._energy_only.values()
            for item_id in items
        }
        if not self._meter_started:
            # A window already open at startup may have been used before it: skip it.
            self._meter_started = True
            clock = _local(now)
            day, minute = clock.date().toordinal(), clock.hour * 60 + clock.minute
            self._meter_used |= {
                (day, index)
                for index in range(len(METER_WINDOWS))
                if self._meter_window(index, day, minute)
            }

    def _energy_signature(self, item_id: str, now: float) -> tuple:
        """What of a linked object is drawn: the exact number is not part of it."""
        view = self._energy_binding(item_id, now)
        shown = view["energy"]
        return (
            view["state"],
            needle(shown["watts"]) if shown.get("watts") is not None else None,
            shown.get("flow"),
            shown.get("charge"),
            shown.get("battery"),
        )

    @callback
    def _energy_moved(self, entity_id: str, now: float) -> bool | None:
        """None for an entity others use too; otherwise whether the drawing changed.

        A power sensor can report every second. A change too small to move anything
        waits for the next ordinary tick instead of building a snapshot.
        """
        items = self._energy_only.get(entity_id)
        if items is None:
            return None
        moved = False
        for item_id in items:
            signature = self._energy_signature(item_id, now)
            if self._energy_seen.get(item_id) != signature:
                self._energy_seen[item_id] = signature
                moved = True
        return moved

    def _energy_states(self, item_id: str) -> dict[str, State | None]:
        """The states of the roles found for a linked object, and nothing else."""
        roles = self._roles.get(f"furniture:{item_id}", {})
        return {
            role: self.hass.states.get(signal.entity_id)
            for role, signal in roles.items()
        }

    def _energy_binding(self, item_id: str, now: float) -> dict[str, Any]:
        """What a linked object's information says: values and no entity attributes."""
        item = self.apartment.furniture[item_id]
        bound = self.hass.states.get(
            self.apartment.bindings.get(f"furniture:{item_id}", "")
        )
        states = self._energy_states(item_id)
        stale = False
        if item.kind == CHARGER:
            values = self._charger_values(states, now)
            stale = values.pop("stale")
            known = values["charge"] is not None or values["battery"] is not None
        else:
            state = states.get("power")
            watts = power_watts(state)
            if watts is not None and _old(state, now, POWER_STALE):
                watts, stale = None, True
            flow = None
            if watts is not None and item.kind == SOLAR:
                flow = "generate" if watts >= SOLAR_WATTS else "idle"
                watts = max(0.0, watts)
            elif watts is not None:
                flow = (
                    "idle"
                    if abs(watts) < IDLE_WATTS
                    else "export"
                    if watts < 0
                    else "use"
                )
            values = {
                "watts": None if watts is None else round(watts),
                "flow": flow,
            }
            known = watts is not None
        status = (
            "ok"
            if known
            else "stale"
            if stale
            else "unavailable"
            if bound is None or bound.state == STATE_UNAVAILABLE
            else "unknown"
        )
        return {"state": status, "energy": values}

    def _charger_values(
        self, states: dict[str, State | None], now: float
    ) -> dict[str, Any]:
        """Charging, done, plugged, unplugged, idle or unknown, and the battery."""
        status = states.get("status")
        charging_state = states.get("charging")
        word = status_word(status)
        charging = contact(charging_state, "battery_charging")
        plug = contact(states.get("plug"), "plug")
        source = None
        if word:
            charge, source = word, status
        elif plug is False:
            charge = "unplugged"
        elif charging:
            charge, source = "charging", charging_state
        elif plug:
            charge = "plugged"
        else:
            charge = "idle" if charging is False else None
        stale = False
        # "Charging" is a claim about now; the others stay true without new reports.
        if charge == "charging" and source and _old(source, now, STALE_AFTER):
            charge, stale = None, True
        state = states.get("battery")
        battery = battery_percent(state)
        if battery is not None and _old(state, now, STALE_AFTER):
            battery, stale = None, True
        return {"charge": charge, "battery": battery, "stale": stale}

    def _energy_piece(self, item_id: str, kind: str, clock) -> dict[str, Any]:
        """What the model draws. An unlinked one pretends, from the clock and sky."""
        now = clock.timestamp()
        linked = f"furniture:{item_id}" in self.apartment.bindings
        shown = self._energy_binding(item_id, now)["energy"] if linked else None
        hour = clock.hour
        if kind == METER:
            if shown is None:
                seed = f"{item_id}:{clock.date().toordinal()}:{hour}"
                return {"needle": (crc32(seed.encode()) % 5 + 2) / 20}
            watts = shown["watts"]
            return {"needle": None if watts is None else needle(watts)}
        if kind == SOLAR:
            if shown is None:
                return {"shine": self._pretend_sun(hour)}
            return {"shine": shown["flow"] == "generate"}
        if shown is None:
            # A pretend car is away by day and charges through the night.
            if 6 <= hour < 22:
                return {"charge": "unplugged", "bars": None}
            return {"charge": "charging", "bars": 1 + (hour - 22) % 24 // 2}
        battery = shown["battery"]
        return {
            "charge": shown["charge"],
            "bars": None if battery is None else (battery + 19) // 20,
        }

    def _pretend_sun(self, hour: int) -> bool:
        sun = self.hass.states.get("sun.sun")
        day = sun.state == "above_horizon" if sun else 7 <= hour < 18
        return day and self._weather_condition() in (None, "sunny", "partlycloudy")

    @staticmethod
    def _meter_window(index: int, day: int, minute: int) -> bool:
        start, spread, length = METER_WINDOWS[index]
        return day_window(
            "meter",
            day,
            minute,
            start=start,
            spread=spread,
            length=length,
            salt=str(index),
        )

    @callback
    def _start_meter_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Send one person to look at a meter, at most once in each window of a day."""
        self._meter_looks = {
            who: look
            for who, look in self._meter_looks.items()
            if now < look["until"] and look["furniture_id"] in self.apartment.furniture
        }
        meters = sorted(
            (item for item in self.apartment.furniture.values() if item.kind == METER),
            key=lambda item: item.id,
        )
        if not meters or self._welcome.active(now):
            return
        clock = _local(now)
        day, minute = clock.date().toordinal(), clock.hour * 60 + clock.minute
        self._meter_used = {used for used in self._meter_used if used[0] >= day}
        for index in range(len(METER_WINDOWS)):
            if (day, index) in self._meter_used or not self._meter_window(
                index, day, minute
            ):
                continue
            item = meters[(day + index) % len(meters)]
            free = [plan for plan in plans if self._available_for_look(plan, now)]
            if not free:
                return
            plan = min(
                free, key=lambda p: (p["current_room_id"] != item.room_id, p["id"])
            )
            self._meter_used.add((day, index))
            x, y = _front(item, self.apartment.rotations.get(item.id, 0))
            self._meter_looks[plan["id"]] = {
                "activity": CHECK,
                "until": now + CHECK_SECONDS,
                "current_room_id": item.room_id,
                "x": x,
                "y": y,
                "furniture_id": item.id,
                "furniture_kind": item.kind,
                "opening_id": None,
            }
            self._wake_by(now + CHECK_SECONDS)

    def _meter_view(self, plan: dict[str, Any], now: float) -> dict[str, Any] | None:
        """What a resident at the meter is shown doing instead, on screen only."""
        look = self._meter_looks.get(plan["id"])
        if (
            not look
            or now >= look["until"]
            or look["furniture_id"] not in self.apartment.furniture
            or not self._free_for_look(plan, now)
        ):
            return None
        return self._shown_look(plan, {k: v for k, v in look.items() if k != "until"})

    def _energy_deadlines(self, now: float):
        """When a look ends or a reading stops counting as current."""
        yield from (look["until"] for look in self._meter_looks.values())
        for items in self._energy_only.values():
            for item_id in items:
                for role, state in self._energy_states(item_id).items():
                    if state and role in ("power", "battery", "charging", "status"):
                        limit = POWER_STALE if role == "power" else STALE_AFTER
                        yield state.last_reported.timestamp() + limit + 1
