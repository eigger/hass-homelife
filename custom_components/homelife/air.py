"""Stuffy air from real CO2 and PM2.5 sensors (HA-08).

A person in a stuffy room walks to a room whose air is clearly better, or stands by an
air purifier that is running. Otherwise they are only shown fanning themselves. Nobody
pretends to open a window; asking for that is an ordinary request (see room_requests).

Sensor values and times are kept in memory only. What a resident is shown doing by a
purifier or while fanning changes screens alone: no plan, need, memory, journal or
diagnostic history knows of it.
"""

import math
from collections.abc import Mapping
from typing import Any

from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT, STATE_ON, UnitOfTemperature
from homeassistant.core import State, callback

from . import feelings
from .room_perception import MISSING, SOURCE_REAL, Reading

STUFFY = "stuffy"
AIR_CLEAN = "air_clean"
MOVE_FRESH = "move_fresh"
REST = "stuffy_rest"
PURIFIER = "air_purifier"

METRICS = ("co2", "pm25")
DEVICE_CLASSES = {"co2": "carbon_dioxide", "pm25": "pm25"}
# Home Assistant writes the micro sign two ways: U+03BC today, U+00B5 before.
UNITS = {"co2": ("ppm",), "pm25": ("\u03bcg/m\u00b3", "\u00b5g/m\u00b3")}
# A value at or above this is a sensor pinned at the end of its range (see the design).
CEILINGS = {"co2": 5000.0, "pm25": 999.0}
# A value that has not moved for this long is a stuck sensor.
STUCK_SECONDS = 6 * 3600.0

START = {"co2": 1200.0, "pm25": 35.0}
CLEAR = {"co2": 1000.0, "pm25": 25.0}  # once stuffy, it takes this much to be fine
GAIN = {"co2": 200.0, "pm25": 10.0}  # another room must be this much better
BASE_PRESSURE = 40.0
SLOPE = {"co2": 0.05, "pm25": 1.0}  # pressure per unit beyond the start

MOVE_COOLDOWN = 3600.0
LOOK_SECONDS = 30.0
PURIFIER_SECONDS = 90.0
LOOK_EVERY = 600.0

# Window requests: only in mild dry weather, with outside air no worse than inside.
OPEN_WEATHER = (
    "sunny",
    "clear-night",
    "partlycloudy",
    "cloudy",
    "windy",
    "windy-variant",
)
OUTSIDE_CELSIUS = (5.0, 30.0)


def air_value(state: State | None, metric: str) -> float | None:
    """The CO2 or PM2.5 a sensor state says, or None when it is not one to believe."""
    if (
        state is None
        or state.domain != "sensor"
        or state.attributes.get("device_class") != DEVICE_CLASSES[metric]
        or state.attributes.get(ATTR_UNIT_OF_MEASUREMENT) not in UNITS[metric]
    ):
        return None
    try:
        value = float(state.state)
    except ValueError:
        return None
    if not math.isfinite(value) or not 0 <= value < CEILINGS[metric]:
        return None
    # No air holds no CO2 at all: that is an uncalibrated or failed sensor.
    return None if metric == "co2" and value == 0 else value


def causes(values: Mapping[str, float | None], active: bool) -> tuple[str, ...]:
    """The metrics that make a room stuffy; already stuffy takes longer to clear."""
    limits = CLEAR if active else START
    return tuple(
        metric
        for metric in METRICS
        if (value := values.get(metric)) is not None and value >= limits[metric]
    )


def pressure(values: Mapping[str, float | None], active: bool) -> float:
    """How hard the air pushes toward feeling stuffy (0..100)."""
    return max(
        (
            min(
                100.0,
                BASE_PRESSURE
                + max(0.0, values[metric] - START[metric]) * SLOPE[metric],
            )
            for metric in causes(values, active)
        ),
        default=0.0,
    )


def window_allowed(
    condition: str | None,
    celsius: float | None,
    outside_pm25: float | None,
    inside_pm25: float | None,
) -> bool:
    """Whether a window may be asked for. Anything unknown says no."""
    return (
        condition in OPEN_WEATHER
        and celsius is not None
        and OUTSIDE_CELSIUS[0] <= celsius <= OUTSIDE_CELSIUS[1]
        and outside_pm25 is not None
        and inside_pm25 is not None
        and outside_pm25 <= inside_pm25
    )


def _stuffy(member) -> dict[str, Any] | None:
    entry = member.discomfort.get(STUFFY)
    return entry if entry and entry["active"] else None


class AirMixin:
    """Read room air, let people get away from it and show them minding it."""

    def _reset_air(self) -> None:
        self._air_seen: dict[str, tuple[float, float]] = {}  # sensor -> value, since
        self._air_holds: dict[str, dict[str, Any]] = {}  # resident -> where they moved
        self._air_moved: dict[str, float] = {}
        self._air_left: dict[str, float] = {}  # resident -> episode they moved in
        self._air_looks: dict[str, dict[str, Any]] = {}
        self._air_next: dict[str, float] = {}

    # -- Sensors --------------------------------------------------------------------

    @callback
    def _observe_air(
        self, entity_id: str, old: State | None, new: State | None, now: float
    ) -> None:
        """A value is believed only after it was seen to change while we watched.

        ``last_changed`` starts over when Home Assistant restarts, so a stuck sensor
        would look new after every restart.
        """
        for metric in METRICS:
            after = air_value(new, metric)
            before = air_value(old, metric)
            if after is None:
                if before is not None:
                    self._air_seen.pop(entity_id, None)
                continue
            if before is None:
                self._air_seen.pop(entity_id, None)
            elif before != after:
                self._air_seen[entity_id] = (after, now)

    def _air_value(self, entity_id: str | None, metric: str, now: float):
        if not entity_id:
            return None
        value = air_value(self.hass.states.get(entity_id), metric)
        seen = self._air_seen.get(entity_id)
        if (
            value is None
            or seen is None
            or seen[0] != value
            or now - seen[1] >= STUCK_SECONDS
        ):
            return None
        return value

    def _air_sources(self, room_id: str, metric: str) -> list[str]:
        """The same device's sensor first, then bound ones, then the area's."""
        bound = self._bound_by_room().get(room_id, [])
        found = [
            signal.entity_id
            for key, roles in self._roles.items()
            if (item := self.apartment.furniture.get(key.removeprefix("furniture:")))
            and item.room_id == room_id
            and (signal := roles.get(metric))
        ]
        found += [entity_id for _, _, entity_id in bound]
        found += list(getattr(self, "_room_sensor_sources", {}).get(room_id, {}))
        outside = self.request_settings.get("outdoor_pm25_entity")
        return [key for key in dict.fromkeys(found) if key != outside]

    def _room_air_readings(self, metric: str, now: float) -> dict[str, Reading]:
        """The CO2 or PM2.5 of each room that has a sensor for it."""
        found: dict[str, Reading] = {}
        for room_id in self.apartment.spaces:
            for entity_id in self._air_sources(room_id, metric):
                value = self._air_value(entity_id, metric, now)
                if value is not None:
                    found[room_id] = Reading(value, SOURCE_REAL, None, True)
                    break
                state = self.hass.states.get(entity_id)
                if (
                    state
                    and state.attributes.get("device_class") == (DEVICE_CLASSES[metric])
                ):
                    found[room_id] = Reading(None, SOURCE_REAL, None, False)
        return found

    def _air_readings(self, now: float) -> dict[str, dict[str, Reading]]:
        return {metric: self._room_air_readings(metric, now) for metric in METRICS}

    @staticmethod
    def _air_values(air, room_id: str) -> dict[str, float | None]:
        return {
            metric: air[metric].get(room_id, MISSING).value
            if air[metric].get(room_id, MISSING).valid
            else None
            for metric in METRICS
        }

    # -- Feeling it and getting away --------------------------------------------------

    def _feel_air(self, member, room_id: str, air, now: float) -> bool:
        """Advance this person's stuffiness; return whether it turned on or off."""
        if not member.kind.startswith("person_"):
            return False
        target = pressure(self._air_values(air, room_id), bool(_stuffy(member)))
        if not target and STUFFY not in member.discomfort:
            return False
        return feelings.apply_pressures(member, {STUFFY: target}, now)

    def _running_purifiers(self, items) -> list:
        """Air purifiers that are really switched on (never a virtual one)."""
        return [
            item
            for item in items
            if item.kind == PURIFIER
            and (entity := self.apartment.bindings.get(f"furniture:{item.id}"))
            and entity.partition(".")[0] in ("fan", "switch")
            and (state := self.hass.states.get(entity))
            and state.state == STATE_ON
        ]

    def _fresher_room(
        self, member, here: str, air, others: list[Mapping[str, Reading]]
    ) -> str | None:
        """A room known to be clearly better, and not too warm, cold, humid or dry."""
        current = self._air_values(air, here)
        bad = causes(current, True)
        if not bad:
            return None
        temperature, humidity = others
        best: tuple[float, str] | None = None
        for room_id in sorted(self.apartment.spaces):
            if room_id == here:
                continue
            there = self._air_values(air, room_id)
            if any(
                there[m] is None
                or there[m] >= CLEAR[m]
                or current[m] - there[m] < GAIN[m]
                for m in bad
            ) or causes({m: v for m, v in there.items() if m not in bad}, False):
                continue
            if any(
                value >= feelings.ACTIVE_ON
                for felt, readings in (
                    (feelings.temperature_pressures, temperature),
                    (feelings.humidity_pressures, humidity),
                )
                for value in felt(
                    readings.get(room_id), member.preferences, member.traits
                ).values()
            ):
                continue
            gain = sum((current[m] - there[m]) / GAIN[m] for m in bad)
            if best is None or gain > best[0]:
                best = (gain, room_id)
        return best[1] if best else None

    def _cope_with_air(
        self, member, room_id: str, items, air, others, now: float, can_move: bool
    ) -> str:
        """Pick how to get by, at most once per hold; return the room to be in."""
        entry = _stuffy(member)
        if not entry or (
            entry.get("coping") and now - entry["coping_at"] < feelings.COPING_HOLD
        ):
            return room_id
        options: dict[str, str | None] = {REST: None}
        if "pm25" in causes(self._air_values(air, room_id), True) and (
            self._running_purifiers(items)
        ):
            options[AIR_CLEAN] = None
        if (
            can_move
            and self._air_left.get(member.id) != entry["since"]
            and now - self._air_moved.get(member.id, -1e12) >= MOVE_COOLDOWN
            and (target := self._fresher_room(member, room_id, air, others))
        ):
            options[MOVE_FRESH] = target
        key = f"{member.id}:{STUFFY}:{int(entry['since'])}:{int(now // feelings.COPING_HOLD)}"
        avoid = entry.get("avoid")
        if avoid in options and len(options) > 1:
            del options[avoid]
        kind = feelings.choose_coping(
            entry["level"], member.traits, member.coping_value, options, key
        )
        entry.update(coping=kind, coping_at=now, refuge=None)
        for flag in ("learned", "abandoned"):
            entry.pop(flag, None)
        entry["ran"] = True
        self._world_dirty = True
        if not options[kind]:
            return room_id
        self._air_holds[member.id] = {
            "room_id": options[kind],
            "origin": room_id,
            "causes": causes(self._air_values(air, room_id), True),
            "at": now,
        }
        self._air_moved[member.id] = now
        self._air_left[member.id] = entry["since"]
        return options[kind]

    def _air_refuge(self, member, air, now: float) -> str | None:
        """The room a person moved to, while the one they left is not known to be fine.

        Reads only. The hold also ends when the new room turns bad, or after three
        hours; the next move is at least an hour after the last one.
        """
        hold = self._air_holds.get(member.id)
        if not hold or now - hold["at"] > feelings.REFUGE_HOLD:
            return None
        room, origin = hold["room_id"], hold["origin"]
        if room not in self.apartment.spaces or causes(
            self._air_values(air, room), False
        ):
            return None
        left = self._air_values(air, origin)
        known = [left[m] for m in hold["causes"]]
        if None in known:
            return room if now - hold["at"] < feelings.COPING_HOLD else None
        return None if not causes(left, True) else room

    def _left_desks(self, resident_id: str, room_id: str) -> list:
        """The desks of the room a person left for better air, while they are away."""
        hold = self._air_holds.get(resident_id)
        if not hold or hold["room_id"] != room_id:
            return []
        return [
            item
            for item in self.apartment.furniture.values()
            if item.kind == "desk" and item.room_id == hold["origin"]
        ]

    def _drop_air_holds(self) -> None:
        self._air_holds = {
            who: hold
            for who, hold in self._air_holds.items()
            if who in self.apartment.residents
        }

    # -- What is shown ----------------------------------------------------------------

    def _purifier_seat(self, plan, plans):
        from .room_snapshot import _Seats

        items = [
            item
            for item in self.apartment.furniture.values()
            if item.room_id == plan["current_room_id"]
        ]
        used = {
            other["furniture_id"]
            for other in plans
            if other is not plan and other.get("furniture_id")
        }
        used |= {look.get("furniture_id") for look in self._air_looks.values()}
        seats = _Seats()
        return next(
            (
                item
                for item in sorted(self._running_purifiers(items), key=lambda i: i.id)
                if item.id not in used and not seats.full(item)
            ),
            None,
        )

    @callback
    def _start_air_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Choose who is shown by a purifier or fanning themselves, from shown plans."""
        self._air_looks = {
            who: look
            for who, look in self._air_looks.items()
            if now < look["until"]
            and (member := self.apartment.residents.get(who))
            and _stuffy(member)
            and (
                look["activity"] == STUFFY
                or (
                    (item := self.apartment.furniture.get(look["furniture_id"]))
                    and self._running_purifiers([item])
                )
            )
        }
        due = [
            plan
            for plan in plans
            if (member := self.apartment.residents.get(plan["id"]))
            and (entry := _stuffy(member))
            and entry.get("coping")
            and plan["id"] not in self._air_looks
            and plan["id"] not in self._plant_looks
            and now >= self._air_next.get(plan["id"], 0.0)
            and self._plant_eligible(plan, now)
        ]
        if not due or self._welcome.active(now):
            return
        air = self._air_readings(now)
        for plan in due:
            entry = _stuffy(self.apartment.residents[plan["id"]])
            bad = causes(self._air_values(air, plan["current_room_id"]), True)
            if not bad:
                continue
            unit = (
                self._purifier_seat(plan, plans)
                if entry["coping"] == AIR_CLEAN and "pm25" in bad
                else None
            )
            if unit:
                look = {
                    "activity": "fresh_air",
                    "current_room_id": unit.room_id,
                    "x": unit.x,
                    "y": min(84, unit.y + 14),
                    "furniture_id": unit.id,
                    "furniture_kind": unit.kind,
                    "coping": {"axis": STUFFY, "kind": AIR_CLEAN},
                }
                seconds = PURIFIER_SECONDS
            else:
                # They fan themselves where they are, a step off any seat.
                look = {
                    "activity": STUFFY,
                    "current_room_id": plan["current_room_id"],
                    "x": plan["x"],
                    "y": min(84, plan["y"] + 14) if plan["furniture_id"] else plan["y"],
                    "furniture_id": None,
                    "furniture_kind": None,
                    "coping": None,
                }
                seconds = LOOK_SECONDS
            self._air_looks[plan["id"]] = {
                **look,
                "opening_id": None,
                "until": now + seconds,
            }
            self._air_next[plan["id"]] = now + LOOK_EVERY
            self._wake_by(now + seconds)

    @callback
    def _show_air_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Replace, on screen only, what a stuffy person was shown doing."""
        for index, plan in enumerate(plans):
            if plan["id"] in self._plant_looks:
                continue
            member = self.apartment.residents[plan["id"]]
            look = self._air_looks.get(plan["id"])
            if (
                not look
                or now >= look["until"]
                or not self._plant_eligible(plan, now)
                or (
                    look["furniture_id"]
                    and look["furniture_id"] not in self.apartment.furniture
                )
            ):
                hold = self._air_holds.get(plan["id"])
                if (
                    hold
                    and _stuffy(member)
                    and plan["current_room_id"] == hold["room_id"]
                    and not plan.get("coping")
                ):
                    plans[index] = {
                        **plan,
                        "coping": {"axis": STUFFY, "kind": MOVE_FRESH},
                    }
                continue
            plans[index] = {
                **self._member_view(member),
                **{key: plan[key] for key in ("player", "needs", "adaptation")},
                **{k: v for k, v in look.items() if k != "until"},
                "seat_index": None,
                "social_peer_id": None,
                "comfort": STUFFY,
                "daily_talk": None,
                "daily_story": None,
                "memory_recall": None,
            }

    def _air_deadlines(self, now: float):
        yield from (look["until"] for look in self._air_looks.values())

    # -- Asking for fresh air ---------------------------------------------------------

    def _outside_celsius(self, state: State) -> float | None:
        try:
            value = float(state.attributes.get("temperature"))
        except TypeError, ValueError:
            return None
        unit = (
            state.attributes.get("temperature_unit")
            or self.hass.config.units.temperature_unit
        )
        if unit == UnitOfTemperature.FAHRENHEIT:
            value = (value - 32) * 5 / 9
        elif unit != UnitOfTemperature.CELSIUS:
            return None
        return value if math.isfinite(value) else None

    def _window_allowed(self, room_id: str, now: float) -> bool:
        state = self._weather_state()
        if state is None or now - state.last_reported.timestamp() > STUCK_SECONDS:
            return False
        inside = self._room_air_readings("pm25", now).get(room_id, MISSING)
        return window_allowed(
            state.state,
            self._outside_celsius(state),
            self._air_value(
                self.request_settings.get("outdoor_pm25_entity"), "pm25", now
            ),
            inside.value if inside.valid else None,
        )

    def _ventilate_rank(
        self, key: str, object_kind: str, state: State, room_id: str, now: float
    ) -> int | None:
        """How well a device that is off would freshen this room now (lower is better).

        None when it would not: a purifier takes out dust but no CO2, a plain fan
        takes out no dust, and a window needs the weather and outside air to agree.
        """
        bad = causes(self._air_values(self._air_readings(now), room_id), True)
        if not bad:
            return None
        if state.domain == "cover":
            return (
                0
                if key.startswith("opening:")
                and state.attributes.get("device_class") == "window"
                and state.state in ("closed", "closing")
                and self._window_allowed(room_id, now)
                else None
            )
        if state.state != "off":
            return None
        if object_kind == PURIFIER:
            return 1 if "pm25" in bad else None
        return 2 if state.domain == "fan" and "co2" in bad else None
