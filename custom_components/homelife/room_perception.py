"""Normalize Home Assistant states into what the residents can perceive.

Perception is read-only: nothing here calls a service or changes a device.
The pure helpers take states as input so they can be tested without ``hass``.
"""

import math
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import State, callback
from homeassistant.util import dt as dt_util

from . import shade
from .const import ROOM_ID
from .requests_rules import presence_from_state
from .safety import NON_MUSIC_FURNITURE

SOURCE_REAL = "real"
SOURCE_ESTIMATED = "estimated"
SOURCE_VIRTUAL = "virtual"

NO_VALUE = (STATE_UNKNOWN, STATE_UNAVAILABLE, "")
OPEN_STATES = ("open", "opening")
WINDOW_KINDS = ("window", "patio_door")
OPENING_DEVICE_CLASSES = ("window", "door", "opening")
SUN_ENTITY_ID = "sun.sun"
STALE_AFTER = 6 * 3600.0


@dataclass(frozen=True, slots=True)
class Reading:
    """One normalized observation.

    ``source`` is real (a Home Assistant entity), virtual (an in-game fixture) or
    estimated (no entity; a later model may fill it). ``age`` is the seconds since
    the entity last updated. ``valid`` only says the value could be understood: a
    reading that is old stays valid, so callers decide with ``is_stale``.
    """

    value: Any = None
    source: str = SOURCE_ESTIMATED
    age: float | None = None
    valid: bool = False

    def is_stale(self, max_age: float = STALE_AFTER) -> bool:
        """Return whether a real reading is older than the allowed age."""
        return self.age is not None and self.age > max_age

    def as_dict(self) -> dict[str, Any]:
        """Return the JSON form sent in the snapshot."""
        return {
            "value": self.value,
            "source": self.source,
            "age": None if self.age is None else round(self.age, 1),
            "valid": self.valid,
        }


MISSING = Reading()

# HA Core binary_sensor 2026.9.3 (__init__.py) and 2026.10.4 (const.py).
OCCUPANCY_CLASSES = ("occupancy", "presence", "motion")


def room_occupancy(states, motion_until: dict[str, float], now: float) -> Reading:
    """Combine valid area sensors without exposing an observation timestamp."""
    valid = False
    for state in states:
        if not state or state.domain != "binary_sensor":
            continue
        kind = state.attributes.get("device_class")
        if kind not in OCCUPANCY_CLASSES or state.state not in (STATE_ON, STATE_OFF):
            continue
        if state.state == STATE_ON or (
            kind == "motion" and now < motion_until.get(state.entity_id, 0)
        ):
            return Reading(True, SOURCE_REAL, None, True)
        valid = True
    return Reading(False, SOURCE_REAL, None, True) if valid else MISSING


def _age(state: State, now: float) -> float:
    return max(0.0, now - state.last_updated.timestamp())


def _real(value: Any, state: State, now: float) -> Reading:
    return Reading(value, SOURCE_REAL, _age(state, now), True)


def _invalid(state: State, now: float) -> Reading:
    return Reading(None, SOURCE_REAL, _age(state, now), False)


def parse_number(raw: Any) -> float | None:
    """Return a finite number, or None for missing, unknown or non-numeric input."""
    if raw is None or isinstance(raw, bool) or raw in NO_VALUE:
        return None
    try:
        value = float(raw)
    except TypeError, ValueError, OverflowError:
        return None
    return value if math.isfinite(value) else None


def normalize_temperature(
    state: State | None, now: float, default_unit: str | None = None
) -> Reading:
    """Read a temperature sensor or climate entity in °C (rounded to 0.1)."""
    if state is None:
        return MISSING
    unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
    raw: Any = None
    if state.domain == "climate":
        if state.state in NO_VALUE:
            return _invalid(state, now)
        raw = state.attributes.get("current_temperature")
        unit = unit or default_unit
    elif state.domain == "sensor" and (
        state.attributes.get("device_class") == "temperature" or unit in ("°C", "°F")
    ):
        raw = state.state
    else:
        return MISSING
    value = parse_number(raw)
    if value is None:
        return _invalid(state, now)
    if unit == "°F":
        value = (value - 32.0) * 5.0 / 9.0
    return _real(round(value, 1), state, now)


def normalize_humidity(state: State | None, now: float) -> Reading:
    """Read relative humidity in percent from a sensor or climate entity."""
    if state is None:
        return MISSING
    if state.domain == "climate":
        if state.state in NO_VALUE:
            return _invalid(state, now)
        raw: Any = state.attributes.get("current_humidity")
    elif state.domain == "sensor" and state.attributes.get("device_class") == (
        "humidity"
    ):
        raw = state.state
    else:
        return MISSING
    value = parse_number(raw)
    if value is None or not 0.0 <= value <= 100.0:
        return _invalid(state, now)
    return _real(round(value, 1), state, now)


def normalize_illuminance(state: State | None, now: float) -> Reading:
    """Read illuminance in lux from a sensor."""
    if state is None or state.domain != "sensor":
        return MISSING
    unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
    if state.attributes.get("device_class") != "illuminance" and unit != "lx":
        return MISSING
    value = parse_number(state.state)
    if value is None or value < 0:
        return _invalid(state, now)
    return _real(round(value, 1), state, now)


def normalize_weather(state: State | None, now: float) -> Reading:
    """Read the weather condition string."""
    if state is None:
        return MISSING
    if state.state in NO_VALUE:
        return _invalid(state, now)
    return _real(state.state, state, now)


def normalize_sun(state: State | None, now: float) -> Reading:
    """Read the sun's elevation and whether it is above the horizon."""
    if state is None:
        return MISSING
    elevation = parse_number(state.attributes.get("elevation"))
    if state.state == "above_horizon":
        above: bool | None = True
    elif state.state == "below_horizon":
        above = False
    else:
        above = None
    if elevation is None and above is None:
        return _invalid(state, now)
    return _real({"elevation": elevation, "above_horizon": above}, state, now)


def opening_is_open(state: State) -> bool | None:
    """Return whether a window-like entity is open, or None if it cannot say."""
    if state.state in NO_VALUE:
        return None
    if state.domain == "cover":
        return state.state in OPEN_STATES
    if (
        state.domain == "binary_sensor"
        and state.attributes.get("device_class") in OPENING_DEVICE_CLASSES
    ):
        return state.state == STATE_ON
    return None


def normalize_open(states: list[State | None], now: float) -> Reading:
    """Combine window or curtain entities: open when any of them is open."""
    seen = [(state, opening_is_open(state)) for state in states if state]
    if not seen:
        return MISSING
    known = [(state, is_open) for state, is_open in seen if is_open is not None]
    if not known:
        return _invalid(seen[0][0], now)
    newest = min(known, key=lambda item: _age(item[0], now))[0]
    return Reading(
        any(is_open for _, is_open in known), SOURCE_REAL, _age(newest, now), True
    )


def normalize_music(states: list[State | None], now: float) -> Reading:
    """Combine bound media players: true when any of them is playing."""
    players = [s for s in states if s and s.domain == "media_player"]
    if not players:
        return MISSING
    known = [s for s in players if s.state not in NO_VALUE]
    if not known:
        return _invalid(players[0], now)
    newest = min(known, key=lambda s: _age(s, now))
    return Reading(
        any(s.state == "playing" for s in known),
        SOURCE_REAL,
        _age(newest, now),
        True,
    )


def normalize_presence(state: State | None, now: float) -> Reading:
    """Read whether someone is home from the entity the user chose (True means home)."""
    if state is None:
        return MISSING
    home = presence_from_state(state.domain, state.state)
    if home is None:
        return _invalid(state, now)
    return _real(home, state, now)


def first_valid(readings: list[Reading]) -> Reading:
    """Prefer the first valid reading, else the first invalid real one."""
    for reading in readings:
        if reading.valid:
            return reading
    return next((r for r in readings if r.source == SOURCE_REAL), MISSING)


@dataclass(frozen=True, slots=True)
class RoomView:
    """What can be perceived in one room."""

    temperature: Reading = MISSING
    humidity: Reading = MISSING
    illuminance: Reading = MISSING
    lit: Reading = MISSING
    window_open: Reading = MISSING
    curtain: Reading = MISSING
    music: Reading = MISSING
    occupied: Reading = MISSING
    co2: Reading = MISSING
    pm25: Reading = MISSING

    def as_dict(self) -> dict[str, dict[str, Any]]:
        """Return each reading in its JSON form."""
        return {
            name: getattr(self, name).as_dict()
            for name in self.__dataclass_fields__
            if name not in ("occupied", "co2", "pm25")
        }


@dataclass(frozen=True, slots=True)
class HouseView:
    """What can be perceived about the whole home."""

    weather: Reading = MISSING
    sun: Reading = MISSING
    season: Reading = MISSING
    occupancy: Reading = MISSING

    def as_dict(self) -> dict[str, dict[str, Any]]:
        """Return each reading in its JSON form."""
        return {
            name: getattr(self, name).as_dict() for name in self.__dataclass_fields__
        }


@dataclass(frozen=True, slots=True)
class EnvironmentView:
    """A normalized, read-only view of the home at one moment."""

    at: float
    rooms: dict[str, RoomView] = field(default_factory=dict)
    house: HouseView = field(default_factory=HouseView)

    def as_dict(self) -> dict[str, Any]:
        """Return the JSON form sent in the snapshot."""
        return {
            "at": self.at,
            "rooms": {room_id: view.as_dict() for room_id, view in self.rooms.items()},
            "house": self.house.as_dict(),
        }


class PerceptionMixin:
    """Read Home Assistant into an EnvironmentView without changing devices."""

    @callback
    def _bound_by_room(self) -> dict[str, list[tuple[str, str, str]]]:
        """Group bound entities as (kind, object kind, entity id) by room.

        While one evaluation of the residents runs the grouping is computed once
        (``_bound_cache``): bindings cannot change in the middle of it.
        """
        cached = getattr(self, "_bound_cache", None)
        if cached is not None:
            return cached
        grouped: dict[str, list[tuple[str, str, str]]] = {}
        # Nothing in the yard is a room's sensor or device (see yard.py).
        yard = self.apartment.yard
        outdoors = yard.id if yard else None
        for key, entity_id in self.apartment.bindings.items():
            kind, _, obj_id = key.partition(":")
            if kind == "furniture":
                obj = self.apartment.furniture.get(obj_id)
            elif kind == "opening":
                obj = self.apartment.openings.get(obj_id)
            elif kind == "shade":
                obj = self.apartment.openings.get(shade.split_target(obj_id)[0])
            else:
                continue
            if obj is not None and obj.room_id and obj.room_id != outdoors:
                grouped.setdefault(obj.room_id, []).append((kind, obj.kind, entity_id))
        return grouped

    @callback
    def _room_cover_states(self, room_id: str) -> list[State]:
        """The linked curtains and blinds of a room's windows (shade.py).

        A window's own cover is its glass, and no furniture hangs in a window.
        Perception, growth and the request signals all read this.
        """
        return [
            state
            for kind, _, entity_id in self._bound_by_room().get(room_id, [])
            if kind == "shade"
            and (state := self.hass.states.get(entity_id)) is not None
            and shade.accepts(state)
        ]

    def _shade_positions(self, opening_id: str, clock: datetime) -> dict:
        """How far each layer of a window is open, 0 to 100 (None: cannot say)."""
        positions = {}
        for layer in self.apartment.shade_layers(opening_id):
            if entity_id := self.apartment.bindings.get(shade.key(opening_id, layer)):
                state = self.hass.states.get(entity_id)
                # A class that changed to a door or a garage says nothing here.
                positions[layer] = (
                    shade.position(state) if state and shade.accepts(state) else None
                )
            else:
                positions[layer] = (
                    100 if self._shade_shown_open(opening_id, clock) else 0
                )
        return positions

    def _viewable_windows(self, openings, now: float) -> list:
        """Those openings one can look out of: no curtain or blind shuts them.

        Only scattered light through a sheer counts as shut. A layer that cannot
        say does not hide the view.
        """
        clock = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        return [
            opening
            for opening in openings
            if shade.light(self._shade_positions(opening.id, clock))
            not in (shade.DARK, shade.DIFFUSE)
        ]

    def _shade_shown_open(self, opening_id: str, clock: datetime) -> bool:
        """Whether a window's unlinked layers are drawn open right now."""
        stamp = getattr(self, "_shades", {}).get(opening_id)
        if stamp and stamp[:2] == (clock.date().toordinal(), clock.hour):
            return stamp[1] == shade.OPEN_HOUR
        return shade.scheduled_open(clock.hour)

    @callback
    def _room_cover_open(self, room_id: str) -> bool | None:
        """Whether a window with a linked shade lets light in (None: none can say)."""
        clock = dt_util.as_local(dt_util.utcnow())
        known = [
            light != shade.DARK
            for opening_id, kind in self.apartment.shades.items()
            if (opening := self.apartment.openings.get(opening_id)) is not None
            and opening.room_id == room_id
            and any(
                shade.key(opening_id, layer) in self.apartment.bindings
                for layer in shade.LAYERS[kind]
            )
            and (light := shade.light(self._shade_positions(opening_id, clock)))
            is not None
        ]
        return any(known) if known else None

    @callback
    def _room_music_players(self, room_id: str) -> list[State]:
        """The one definition of a room's music: media players of furniture, not a TV.

        A TV playing is a programme, not music (the TV reaction has its own priority
        and ``first_music`` is about listening), so a TV never counts.
        """
        return [
            state
            for kind, obj, entity_id in self._bound_by_room().get(room_id, [])
            if kind == "furniture"
            and obj not in NON_MUSIC_FURNITURE
            and entity_id.startswith("media_player.")
            and (state := self.hass.states.get(entity_id)) is not None
        ]

    @callback
    def _room_music_playing(self, room_id: str) -> bool:
        """Whether any music player of this room is playing."""
        return any(s.state == "playing" for s in self._room_music_players(room_id))

    @callback
    def _room_temperature_readings(self, now: float) -> dict[str, Reading]:
        """The last valid bound sensor wins; else a valid sensor of the room's area."""
        default_unit = self.hass.config.units.temperature_unit
        found: dict[str, Reading] = {}
        for room_id, bound in self._bound_by_room().items():
            for _kind, _obj, entity_id in bound:
                reading = normalize_temperature(
                    self.hass.states.get(entity_id), now, default_unit
                )
                if (
                    reading.valid
                    or room_id not in found
                    and reading.source == SOURCE_REAL
                ):
                    found[room_id] = reading
        sources = getattr(self, "_room_sensor_sources", {})
        for room_id in self.apartment.spaces:
            if room_id in found and found[room_id].valid:
                continue
            # Sensors that HA places in the room's area; temperature class first.
            states = [
                self.hass.states.get(entity_id)
                for entity_id in sources.get(room_id, {})
            ]
            states.sort(
                key=lambda s: (
                    not (s and s.attributes.get("device_class") == "temperature")
                )
            )
            for state in states:
                reading = normalize_temperature(state, now, default_unit)
                if reading.valid:
                    found[room_id] = reading
                    break
        return found

    @callback
    def _room_candidate_states(
        self, room_id: str, items: list[tuple[str, str, str]]
    ) -> list[State | None]:
        """Entities bound in a room, then sensors HA places in the room's area."""
        entity_ids = [entity_id for _, _, entity_id in items]
        entity_ids += [
            entity_id
            for entity_id in getattr(self, "_room_sensor_sources", {}).get(room_id, {})
            if entity_id not in entity_ids
        ]
        return [self.hass.states.get(entity_id) for entity_id in entity_ids]

    @callback
    def _room_humidity_readings(self, now: float) -> dict[str, Reading]:
        """The humidity each room's sensors report (rooms without a sensor are absent)."""
        bound = self._bound_by_room()
        found: dict[str, Reading] = {}
        for room_id in self.apartment.spaces:
            candidates = self._room_candidate_states(room_id, bound.get(room_id, []))
            reading = first_valid([normalize_humidity(s, now) for s in candidates])
            if reading is not MISSING:
                found[room_id] = reading
        return found

    @callback
    def _room_illuminance_readings(self, now: float) -> dict[str, Reading]:
        """The lux each room's sensors report (rooms without a sensor are absent)."""
        bound = self._bound_by_room()
        found: dict[str, Reading] = {}
        for room_id in self.apartment.spaces:
            candidates = self._room_candidate_states(room_id, bound.get(room_id, []))
            reading = first_valid([normalize_illuminance(s, now) for s in candidates])
            if reading is not MISSING:
                found[room_id] = reading
        return found

    @callback
    def _lit_reading(self, room_id: str, now: float) -> Reading:
        """Report a room's light: real when a bound light speaks, else virtual."""
        sources: list[tuple[str | None, str]] = []
        if self.onboarding.light_id and (self.lamp_room_id or ROOM_ID) == room_id:
            sources.append((self.onboarding.light_id, self.light))
        for fixture in self.apartment.lights.values():
            if fixture.room_id == room_id:
                sources.append((fixture.entity_id, self._fixture_state(fixture)))
        for _r_id, entity_id, value in self._furniture_light_sources(room_id):
            sources.append((entity_id, value))
        usable = [(e, s) for e, s in sources if s in (STATE_ON, STATE_OFF)]
        if not usable:
            return Reading(False, SOURCE_REAL if sources else SOURCE_VIRTUAL)
        lit = any(s == STATE_ON for _, s in usable)
        real = [
            state
            for entity_id, _ in usable
            if entity_id and (state := self.hass.states.get(entity_id))
        ]
        if real:
            newest = min(real, key=lambda s: _age(s, now))
            return Reading(lit, SOURCE_REAL, _age(newest, now), True)
        return Reading(lit, SOURCE_VIRTUAL, None, True)

    @callback
    def _occupied_readings(self, now: float) -> dict[str, Reading]:
        """Use actual area membership, independent of explicit object bindings."""
        if not self.request_settings.get("room_occupancy"):
            return {}
        by_area = {
            area: room_occupancy(
                (
                    self.hass.states.get(key)
                    for key in sources
                    if key.startswith("binary_sensor.")
                ),
                self._motion_until,
                now,
            )
            for area, sources in self._area_sensor_sources.items()
        }
        return {
            space.id: by_area[space.area_id]
            for space in self.apartment.spaces.values()
            if space.area_id in by_area
        }

    @callback
    def perceive(self, now: float) -> EnvironmentView:
        """Normalize every room and the house into one read-only view."""
        states = self.hass.states
        bound = self._bound_by_room()
        temperatures = self._room_temperature_readings(now)
        rooms: dict[str, RoomView] = {}
        occupancy = self._occupied_readings(now)
        air = self._air_readings(now)
        for room_id in self.apartment.spaces:
            items = bound.get(room_id, [])
            candidates = self._room_candidate_states(room_id, items)
            windows = [
                state
                for kind, obj, entity_id in items
                if kind == "opening"
                and obj in WINDOW_KINDS
                and (state := states.get(entity_id)) is not None
                and shade.is_glass_cover(state)
            ]
            rooms[room_id] = RoomView(
                occupied=occupancy.get(room_id, MISSING),
                co2=air["co2"].get(room_id, MISSING),
                pm25=air["pm25"].get(room_id, MISSING),
                temperature=temperatures.get(room_id, MISSING),
                humidity=first_valid(
                    [normalize_humidity(state, now) for state in candidates]
                ),
                illuminance=first_valid(
                    [normalize_illuminance(state, now) for state in candidates]
                ),
                lit=self._lit_reading(room_id, now),
                window_open=normalize_open(windows, now),
                curtain=normalize_open(self._room_cover_states(room_id), now),
                music=normalize_music(self._room_music_players(room_id), now),
            )
        season, _marker = self._season(now)
        return EnvironmentView(
            at=now,
            rooms=rooms,
            house=HouseView(
                weather=normalize_weather(self._weather_state(), now),
                sun=normalize_sun(states.get(SUN_ENTITY_ID), now),
                season=Reading(season, SOURCE_VIRTUAL, None, True),
                # Only an entity the user chose is read; person.* is never read otherwise.
                occupancy=self._occupancy(now),
            ),
        )

    @callback
    def _occupancy(self, now: float) -> Reading:
        entity_id = getattr(self, "request_settings", {}).get("presence_entity")
        if not entity_id:
            return MISSING
        return normalize_presence(self.hass.states.get(entity_id), now)

    @callback
    def _weather_state(self) -> State | None:
        source = self._weather_source()
        return self.hass.states.get(source) if source else None
