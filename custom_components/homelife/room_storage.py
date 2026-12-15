"""Saving, restoring and preserving the apartment and room."""

import logging
import shutil
from dataclasses import asdict
from datetime import UTC, datetime
from typing import Any

from homeassistant.core import (
    Event,
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .apartment import (
    READING_CHAIR_ID,
    READING_CHAIR_SPOTS,
    Apartment,
)
from .const import (
    DOMAIN,
)
from .room_residents import MAX_JOURNAL_ENTRIES, MAX_MEMORIES
from .routine import advance_needs
from .simulation import (
    ROOM_ID,
    Activity,
    Resident,
    Room,
    Trace,
    Tutorial,
)

STORAGE_VERSION = 3

_LOGGER = logging.getLogger(__name__)
# Anything a hand-edited, truncated or older save can plausibly raise.
_UNREADABLE = (KeyError, TypeError, ValueError, AttributeError)


def _dict_list(value: Any) -> list[dict[str, Any]]:
    """Keep only the dictionary entries of a saved list."""
    return (
        [item for item in value if isinstance(item, dict)]
        if isinstance(value, list)
        else []
    )


class ApartmentStore(Store[dict[str, Any]]):
    """Keep legacy rooms and put the old reading chair in the furniture list."""

    async def _async_migrate_func(self, old_major_version, old_minor_version, old_data):
        if old_major_version in (1, 2):
            apartment = (
                Apartment.starter()
                if old_major_version == 1
                else Apartment.restore(old_data["apartment"])
            )
            apartment.furniture.pop(READING_CHAIR_ID, None)
            if (spot := old_data.get("chair_spot")) is not None:
                apartment.add_furniture(ROOM_ID, "chair", *READING_CHAIR_SPOTS[spot])
            return {**old_data, "apartment": apartment.dump()}
        return await super()._async_migrate_func(
            old_major_version, old_minor_version, old_data
        )


class StorageMixin:
    """Saving, restoring and preserving the apartment and room."""

    async def async_load(self) -> None:
        """Restore the saved world with its simulation clock paused during downtime.

        The world (apartment and residents) and the Mori room state restore
        independently, so a damaged room part never costs the apartment. Anything
        reset is copied untouched to a sibling store before it can be overwritten.
        """
        now = dt_util.utcnow().timestamp()
        try:
            saved = await self.store.async_load()
        except (*_UNREADABLE, HomeAssistantError) as err:
            # The file could not be read or migrated, so no raw dict exists.
            _LOGGER.warning("Saved room could not be loaded (%r)", err)
            self.apartment = Apartment.starter()
            self.room = Room()
            self.room.resident.updated_at = now
            await self._async_preserve_file(now)
            return
        if not saved:
            self.room.resident.updated_at = now
            return
        reset: list[str] = []
        if not isinstance(saved, dict):
            saved = {"unreadable": saved}
        try:
            self.apartment = Apartment.restore(saved["apartment"])
        except _UNREADABLE as err:
            _LOGGER.warning("Saved apartment is unreadable (%r)", err)
            self.apartment = Apartment.starter()
            reset.append("apartment and Mori room")
        else:
            self._restore_world(saved, now)
        if not reset:
            try:
                self.room = self._restore_room(saved, now)
            except _UNREADABLE as err:
                _LOGGER.warning("Saved Mori room is unreadable (%r)", err)
                reset.append("Mori room")
        if reset:
            self.room = Room()
            self.room.resident.updated_at = now
            await self._async_preserve_unreadable(saved, reset, now)
        chair = self.apartment.furniture.get(READING_CHAIR_ID)
        if chair and self.room.chair_spot is None:
            self.room.chair_position = chair.x, chair.y

    def _restore_world(self, saved: dict[str, Any], now: float) -> None:
        """Restore the residents and optional settings, tolerating wrong types."""
        for member in self.apartment.residents.values():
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
        player = saved.get("mori_player")
        if isinstance(player, dict):
            self.mori_player.update(
                {key: value for key, value in player.items() if key in self.mori_player}
            )
        unlocks = saved.get("unlocks")
        self.unlocks = (
            {item for item in unlocks if isinstance(item, str)}
            & {"blush", "lavender", "gold"}
            if isinstance(unlocks, list)
            else set()
        )
        # Existing memories and bonds count when upgrading an older save.
        bond = self.mori_player["bond"]
        if (isinstance(bond, (int, float)) and bond) or any(
            member.player_bond for member in self.apartment.residents.values()
        ):
            self.unlocks.add("blush")
        for memory in self.memories:
            if memory.get("event") == "habit_memory":
                self.unlocks.add("lavender")
            elif memory.get("event") == "friend_memory":
                self.unlocks.add("gold")

    @staticmethod
    def _restore_room(saved: dict[str, Any], now: float) -> Room:
        """Rebuild the Mori room state, raising when any part is malformed."""
        resident = Resident(**saved["resident"])
        resident.activity = Activity(resident.activity)
        downtime = max(0, now - saved["saved_at"])
        resident.updated_at += downtime
        if resident.due_at is not None:
            resident.due_at += downtime
        light_id = saved["light_id"]
        chair_spot = saved["chair_spot"]
        if light_id is not None and not isinstance(light_id, str):
            raise TypeError("light_id")
        if chair_spot is not None and not isinstance(chair_spot, str):
            raise TypeError("chair_spot")
        return Room(
            light_id=light_id,
            tutorial=Tutorial(saved["tutorial"]),
            chair_spot=chair_spot,
            resident=resident,
            trace=Trace(**saved["trace"]) if saved["trace"] else None,
        )

    async def _async_preserve_file(self, now: float) -> None:
        """Copy the unloadable storage file aside before a save overwrites it."""
        name = f"{DOMAIN}.room.corrupt_{int(now)}"
        source = self.hass.config.path(".storage", f"{DOMAIN}.room")
        target = self.hass.config.path(".storage", name)
        try:
            await self.hass.async_add_executor_job(shutil.copyfile, source, target)
        except OSError as err:
            _LOGGER.warning(
                "Reset the apartment and Mori room to defaults, and could not "
                "back up the old file: %r",
                err,
            )
            return
        _LOGGER.warning(
            "Reset the apartment and Mori room to defaults; "
            "the unreadable data is kept in .storage/%s",
            name,
        )

    async def _async_preserve_unreadable(
        self, saved: dict[str, Any], reset: list[str], now: float
    ) -> None:
        """Keep the raw save in a sibling store so the user can recover it."""
        name = f"{DOMAIN}.room.corrupt_{int(now)}"
        try:
            await Store(self.hass, 1, name).async_save(saved)
        except (OSError, TypeError, ValueError) as err:
            _LOGGER.warning(
                "Reset the %s to defaults, and could not back up the old data: %r",
                reset[0],
                err,
            )
            return
        _LOGGER.warning(
            "Reset the %s to defaults; the unreadable data is kept in .storage/%s",
            reset[0],
            name,
        )

    async def async_save(self, _event: Event | None = None) -> None:
        """Flush the current room, including its simulation clock."""
        self._advance_world(dt_util.utcnow().timestamp(), schedule_save=False)
        await self.store.async_save(self._storage_data())

    @callback
    def _storage_data(self) -> dict[str, Any]:
        """Serialize the current state without advancing the simulation."""
        room = asdict(self.room)
        room.pop("chair_position")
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
            "mori_player": dict(self.mori_player),
            **room,
        }
