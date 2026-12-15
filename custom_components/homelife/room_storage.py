"""Saving, restoring and starting over with the world."""

import logging
import shutil
from datetime import UTC, datetime
from typing import Any

from homeassistant.core import (
    Event,
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .apartment import Apartment
from .const import (
    DOMAIN,
)
from .room_onboarding import Onboarding, OnboardingStep
from .room_residents import MAX_JOURNAL_ENTRIES, MAX_MEMORIES
from .routine import advance_needs
from .simulation import RESIDENT_ID, ROOM_ID

# The world is a new format; the old room file is only ever backed up.
STORAGE_VERSION = 1
STORAGE_KEY = f"{DOMAIN}.world"
LEGACY_STORAGE_KEY = f"{DOMAIN}.room"
LEGACY_STORAGE_VERSION = 3

_LOGGER = logging.getLogger(__name__)
# Anything a hand-edited or truncated save can plausibly raise.
_UNREADABLE = (KeyError, TypeError, ValueError, AttributeError)


def _dict_list(value: Any) -> list[dict[str, Any]]:
    """Keep only the dictionary entries of a saved list."""
    return (
        [item for item in value if isinstance(item, dict)]
        if isinstance(value, list)
        else []
    )


class StorageMixin:
    """Saving, restoring and starting over with the world."""

    async def async_load(self) -> None:
        """Restore the saved world with its simulation clock paused during downtime.

        A world that cannot be read is replaced by a fresh one, and the file it came
        from is copied untouched aside before anything can overwrite it. The previous
        format (`homelife.room`) is never read, only backed up once.
        """
        now = dt_util.utcnow().timestamp()
        try:
            saved = await self.store.async_load()
        except (*_UNREADABLE, HomeAssistantError, NotImplementedError) as err:
            _LOGGER.warning("Saved world could not be loaded (%r)", err)
            await self._async_start_fresh(now, "corrupt", STORAGE_KEY)
            return
        if not saved:
            if await self._async_legacy_save_exists():
                await self._async_start_fresh(now, "legacy", LEGACY_STORAGE_KEY)
            return
        try:
            if not isinstance(saved, dict):
                raise TypeError("world")
            self._restore_world(saved, now)
        except _UNREADABLE as err:
            _LOGGER.warning("Saved world is unreadable (%r)", err)
            await self._async_start_fresh(now, "corrupt", STORAGE_KEY)

    async def _async_legacy_save_exists(self) -> bool:
        """Report whether the previous storage format left a file behind."""
        try:
            legacy = await Store(
                self.hass, LEGACY_STORAGE_VERSION, LEGACY_STORAGE_KEY
            ).async_load()
        except (*_UNREADABLE, HomeAssistantError, NotImplementedError):
            # An older version or an unreadable file still counts as present.
            return True
        return legacy is not None

    async def _async_start_fresh(self, now: float, reason: str, source: str) -> None:
        """Begin with the starter home and Mori, keeping the old data as a backup."""
        self.apartment = Apartment.starter()
        self.onboarding = Onboarding()
        self.traces = []
        self.weather_entity_id = None
        self.lamp_room_id = None
        self.lamp_position = None
        self.lamp_hidden = False
        self.journal = []
        self.memories = []
        self.season_marker = None
        self.unlocks = set()
        await self._async_preserve_file(now, source)
        self._log_journal(
            now,
            resident_id=RESIDENT_ID,
            resident_name="Mori",
            room_id=ROOM_ID,
            event="world_reset",
            detail=reason,
        )
        # Save at once so the backup happens only on this start.
        await self.store.async_save(self._storage_data())

    def _restore_world(self, saved: dict[str, Any], now: float) -> None:
        """Restore everything, tolerating wrong types only in the optional parts."""
        apartment = Apartment.restore(saved["apartment"])
        raw_onboarding = saved["onboarding"]
        light_id = raw_onboarding["light_id"]
        if light_id is not None and not isinstance(light_id, str):
            raise TypeError("light_id")
        onboarding = Onboarding(OnboardingStep(raw_onboarding["state"]), light_id)
        self.apartment = apartment
        self.onboarding = onboarding
        for member in self.apartment.residents.values():
            if not self._onboarding_pinned(member):
                advance_needs(
                    member,
                    now,
                    lambda timestamp: (
                        dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).hour
                    ),
                    offline=True,
                )
            member.planned_activity = None
            member.needs_updated_at = now
        weather = saved.get("weather_entity_id")
        self.weather_entity_id = weather if isinstance(weather, str) else None
        lamp_room_id = saved.get("lamp_room_id")
        self.lamp_room_id = (
            lamp_room_id
            if isinstance(lamp_room_id, str) and lamp_room_id in self.apartment.spaces
            else None
        )
        raw_lamp_pos = saved.get("lamp_position")
        try:
            self.lamp_position = (
                (int(raw_lamp_pos[0]), int(raw_lamp_pos[1]))
                if isinstance(raw_lamp_pos, (list, tuple)) and len(raw_lamp_pos) == 2
                else None
            )
        except _UNREADABLE:
            self.lamp_position = None
        self.lamp_hidden = bool(saved.get("lamp_hidden", False))
        self.journal = _dict_list(saved.get("journal"))[-MAX_JOURNAL_ENTRIES:]
        self.memories = _dict_list(saved.get("memories"))[-MAX_MEMORIES:]
        marker = saved.get("season_marker")
        self.season_marker = marker if isinstance(marker, str) else None
        unlocks = saved.get("unlocks")
        self.unlocks = (
            {item for item in unlocks if isinstance(item, str)}
            & {"blush", "lavender", "gold"}
            if isinstance(unlocks, list)
            else set()
        )
        # One book per resident, and only for residents who still live here.
        seen: set[str] = set()
        self.traces = []
        for trace in _dict_list(saved.get("traces")):
            resident_id = trace.get("resident_id")
            if (
                resident_id in self.apartment.residents
                and resident_id not in seen
                and trace.get("location") in ("desk", "chair")
                and isinstance(trace.get("reason"), str)
                and isinstance(trace.get("at"), (int, float))
            ):
                seen.add(resident_id)
                self.traces.append(
                    {
                        "resident_id": resident_id,
                        "prop": "book",
                        "location": trace["location"],
                        "furniture_id": trace.get("furniture_id")
                        if trace.get("furniture_id") in self.apartment.furniture
                        else None,
                        "reason": trace["reason"],
                        "at": trace["at"],
                    }
                )

    async def _async_preserve_file(self, now: float, source_key: str) -> None:
        """Copy a storage file aside before a save can overwrite or orphan it."""
        name = f"{source_key}.backup_{int(now)}"
        source = self.hass.config.path(".storage", source_key)
        target = self.hass.config.path(".storage", name)
        try:
            await self.hass.async_add_executor_job(shutil.copyfile, source, target)
        except OSError as err:
            _LOGGER.warning(
                "Started a new world, and could not back up the old file: %r", err
            )
            return
        _LOGGER.warning(
            "Started a new world; the previous data is kept in .storage/%s", name
        )

    async def async_save(self, _event: Event | None = None) -> None:
        """Flush the current world, including its simulation clock."""
        self._advance_world(dt_util.utcnow().timestamp(), schedule_save=False)
        await self.store.async_save(self._storage_data())

    @callback
    def _storage_data(self) -> dict[str, Any]:
        """Serialize the current state without advancing the simulation."""
        return {
            "saved_at": dt_util.utcnow().timestamp(),
            "apartment": self.apartment.dump(),
            "weather_entity_id": self.weather_entity_id,
            "lamp_room_id": self.lamp_room_id,
            "lamp_position": list(self.lamp_position) if self.lamp_position else None,
            "lamp_hidden": self.lamp_hidden,
            "journal": list(self.journal),
            "memories": list(self.memories),
            "season_marker": self.season_marker,
            "unlocks": sorted(self.unlocks),
            "onboarding": {
                "state": self.onboarding.state,
                "light_id": self.onboarding.light_id,
            },
            "traces": [dict(trace) for trace in self.traces],
        }
