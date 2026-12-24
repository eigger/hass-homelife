"""Collect room readings and read the forecast for resident conversations."""

import asyncio
from datetime import date, timedelta, tzinfo
from typing import Any

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from .room_perception import OCCUPANCY_CLASSES

SENSOR_DOMAINS = {"sensor", "binary_sensor", "climate"}
OPENING_CLASSES = {"door", "garage_door", "opening", "window"}
RAIN_CONDITIONS = {"rainy", "pouring", "lightning-rainy", "snowy-rainy"}
FORECAST_CACHE_SECONDS = 600

type SensorSources = dict[str, dict[str, str]]


class EnvironmentMixin:
    """Read Home Assistant environment data without changing devices."""

    @callback
    def _find_sensor_sources(self) -> tuple[SensorSources, SensorSources]:
        """Index resident readings and actual area membership separately."""
        sources: SensorSources = {
            space_id: {} for space_id in self.apartment.indoor_spaces()
        }
        for key, entity_id in sorted(self.apartment.bindings.items()):
            domain = entity_id.partition(".")[0]
            if domain not in SENSOR_DOMAINS and not (
                domain == "cover" and key.startswith("opening:")
            ):
                continue
            kind, _, obj_id = key.partition(":")
            if kind == "furniture":
                target = self.apartment.furniture.get(obj_id)
            elif kind == "opening":
                target = self.apartment.openings.get(obj_id)
            else:
                continue
            if target and target.room_id in sources:
                hint = (
                    ("window" if target.kind == "window" else "door")
                    if kind == "opening"
                    else ""
                )
                readings = sources[target.room_id]
                if hint or entity_id not in readings:
                    readings[entity_id] = hint

        by_area: dict[str, list[dict[str, str]]] = {}
        for space in self.apartment.indoor_spaces().values():
            if space.area_id:
                by_area.setdefault(space.area_id, []).append(sources[space.id])
        area_sources: SensorSources = {}
        if not by_area:
            return sources, area_sources

        entities = er.async_get(self.hass)
        devices = dr.async_get(self.hass)
        bound_sensor_ids = {
            entity_id for room in sources.values() for entity_id in room
        }
        for area_id, rooms in by_area.items():
            entries = er.async_entries_for_area(entities, area_id)
            inherited = [
                entry
                for device in dr.async_entries_for_area(devices, area_id)
                for entry in er.async_entries_for_device(entities, device.id)
                if entry.area_id is None
            ]
            sensor_ids = sorted(
                {
                    entry.entity_id
                    for entry in (*entries, *inherited)
                    if not entry.disabled and entry.domain in SENSOR_DOMAINS
                }
            )
            area_sources[area_id] = dict.fromkeys(sensor_ids, "")
            automatic = {
                entity_id: ""
                for entity_id in sensor_ids
                if entity_id not in bound_sensor_ids
            }
            for room in rooms:
                room.update(automatic)
        return sources, area_sources

    def _sensor_readings(
        self, groups: SensorSources
    ) -> dict[str, list[dict[str, Any]]]:
        """Read current states for the indexed room or area sensors."""
        readings = {}
        for group_id, sources in groups.items():
            sensors = []
            for entity_id, hint in sources.items():
                if entity_id in self._pet_private | self._mower_private:
                    continue
                state = self.hass.states.get(entity_id)
                domain = entity_id.partition(".")[0]
                attrs = state.attributes if state else {}
                device_class = attrs.get("device_class")
                if domain == "binary_sensor" and device_class in OCCUPANCY_CLASSES:
                    continue
                value = state.state if state else STATE_UNAVAILABLE
                unit = attrs.get("unit_of_measurement")
                if domain == "climate":
                    device_class = "temperature"
                    if value not in {STATE_UNAVAILABLE, STATE_UNKNOWN}:
                        value = attrs.get("current_temperature")
                    unit = self.hass.config.units.temperature_unit
                if domain == "sensor" and not device_class and unit in {"°C", "°F"}:
                    device_class = "temperature"
                if domain == "binary_sensor" and (
                    device_class in OPENING_CLASSES or (not device_class and hint)
                ):
                    device_class = hint or device_class
                    value = {"on": "open", "off": "closed"}.get(value, value)
                if domain == "cover" and device_class != "window":
                    continue
                sensors.append(
                    {
                        "entity_id": entity_id,
                        "name": state.name if state else entity_id,
                        "device_class": device_class,
                        "state": value
                        if value not in (None, "")
                        else STATE_UNAVAILABLE,
                        "unit": unit,
                        "updated_at": state.last_updated.isoformat() if state else None,
                    }
                )
            if sensors:
                readings[group_id] = sensors
        return readings

    def _weather_source(self) -> str | None:
        """Use the configured weather entity or the first available entity."""
        if self.weather_entity_id:
            return self.weather_entity_id
        return min(
            (
                state.entity_id
                for state in self.hass.states.async_all("weather")
                if state.state not in {STATE_UNKNOWN, STATE_UNAVAILABLE, ""}
            ),
            default=None,
        )

    async def async_tomorrow_forecast(self) -> dict[str, Any]:
        """Answer for tomorrow in the Home Assistant time zone, sharing the cache."""
        async with self._forecast_lock:
            now = dt_util.now()
            day = now.date() + timedelta(days=1)
            source = self._weather_source()
            key = (source, day)
            cached = self._forecast_cache
            if cached and cached[0] == key and now.timestamp() < cached[1]:
                return cached[2]

            rain = None
            state = self.hass.states.get(source) if source else None
            if state and state.state not in {STATE_UNKNOWN, STATE_UNAVAILABLE, ""}:
                rain = await self._async_forecast_rain(source, day, now.tzinfo)
            result = {"date": day.isoformat(), "entity_id": source, "rain": rain}
            self._forecast_cache = (
                key,
                now.timestamp() + FORECAST_CACHE_SECONDS,
                result,
            )
            return result

    async def _async_forecast_rain(
        self, source: str, day: date, zone: tzinfo | None
    ) -> bool | None:
        """Read the daily condition or use tomorrow's available hourly conditions."""
        if not self.hass.services.has_service("weather", "get_forecasts"):
            return None
        for forecast_type in ("daily", "hourly"):
            try:
                async with asyncio.timeout(8):
                    response = await self.hass.services.async_call(
                        "weather",
                        "get_forecasts",
                        {"entity_id": source, "type": forecast_type},
                        blocking=True,
                        return_response=True,
                    )
            except HomeAssistantError, TimeoutError:
                continue
            conditions = []
            for item in ((response or {}).get(source) or {}).get("forecast") or ():
                if not isinstance(item, dict):
                    continue
                timestamp = item.get("datetime")
                if not isinstance(timestamp, str):
                    continue
                parsed = dt_util.parse_datetime(timestamp)
                if parsed is not None:
                    item_day = (
                        parsed.astimezone(zone).date()
                        if parsed.tzinfo
                        else parsed.date()
                    )
                else:
                    try:
                        item_day = date.fromisoformat(timestamp)
                    except ValueError:
                        continue
                if item_day == day and item.get("condition"):
                    conditions.append(item["condition"])
            if any(condition in RAIN_CONDITIONS for condition in conditions):
                return True
            if conditions:
                return False
        return None
