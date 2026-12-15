"""Residents, player interaction, memories and seasons."""

from datetime import UTC, datetime
from typing import Any

from homeassistant.core import (
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from .const import PET_KINDS
from .routine import advance_needs, advance_social
from .simulation import (
    RESIDENT_ID,
    ROOM_ID,
    Activity,
)

VISIT_DEPART_AFTER = 7
VISIT_WALK_SECONDS = 3
VISIT_STAY_SECONDS = 12
MAX_JOURNAL_ENTRIES = 100
MAX_MEMORIES = 100
INTERACTION_COOLDOWN = 60
REACTION_SECONDS = 15


class ResidentsMixin:
    """Residents, player interaction, memories and seasons."""

    @staticmethod
    def _player_snapshot(
        bond: int,
        last_at: float | None,
        reaction: str | None,
        until: float | None,
        now: float,
    ) -> dict[str, Any]:
        return {
            "bond": bond,
            "can_interact": last_at is None or now >= last_at + INTERACTION_COOLDOWN,
            "reaction": reaction if until is not None and now < until else None,
        }

    @callback
    def async_interact_resident(self, resident_id: str, action: str) -> dict[str, Any]:
        """Interact locally; never alter Mori's reading clock or call a device."""
        now = dt_util.utcnow().timestamp()
        if action not in ("greet", "play", "pet"):
            raise HomeAssistantError("invalid_interaction")
        member = (
            None
            if resident_id == RESIDENT_ID
            else self.apartment.residents.get(resident_id)
        )
        if resident_id != RESIDENT_ID and member is None:
            raise HomeAssistantError("invalid_resident")
        if action == "pet" and (member is None or member.kind not in PET_KINDS):
            raise HomeAssistantError("invalid_interaction")
        last_at = (
            self.mori_player["last_at"] if member is None else member.player_last_at
        )
        if last_at is not None and now < last_at + INTERACTION_COOLDOWN:
            raise HomeAssistantError("interaction_cooldown")
        snapshot = self.snapshot(now)
        activity = (
            snapshot["resident"]["activity"]
            if member is None
            else next(
                item["activity"]
                for item in snapshot["apartment"]["residents"]
                if item["id"] == resident_id
            )
        )
        if activity in ("sleep", "nap"):
            reaction = "sleepy"
        elif activity in ("desk", "chair", "read") and action == "greet":
            reaction = "reading"
        elif action == "pet":
            if member.kind == "cat":
                reaction = "pet_cat"
            elif member.kind == "fox":
                reaction = "pet_fox"
            else:
                reaction = "pet_dog"
        elif action == "play":
            reaction = "pet_play" if member and member.kind in PET_KINDS else "play"
        else:
            reaction = "greet"
        if member is None:
            self.mori_player.update(
                bond=min(100, self.mori_player["bond"] + 1),
                last_at=now,
                reaction=reaction,
                until=now + REACTION_SECONDS,
            )
            state = self._player_snapshot(
                self.mori_player["bond"], now, reaction, now + REACTION_SECONDS, now
            )
        else:
            member.player_bond = min(100, member.player_bond + 1)
            member.player_last_at = now
            member.player_reaction = reaction
            member.player_reaction_until = now + REACTION_SECONDS
            if action in ("play", "pet") and reaction != "sleepy":
                member.fun = min(100, member.fun + (8 if action == "play" else 5))
            state = self._player_snapshot(
                member.player_bond, now, reaction, member.player_reaction_until, now
            )
        self.unlocks.add("blush")
        self._changed(now)
        return state

    @callback
    def async_add_resident(
        self, name: str, kind: str, room_id: str, color: str = "#6c92b8"
    ) -> str:
        """Add a new person, pet or companion character and log to the journal."""
        member = self.apartment.add_resident(name, kind, room_id, color)
        now = dt_util.utcnow().timestamp()
        member.needs_updated_at = now
        member.joined_at = now
        member.social_updated_at = now
        self._log_journal(
            now,
            resident_id=member.id,
            resident_name=member.name,
            room_id=member.room_id,
            event="resident_joined",
            detail=member.kind,
        )
        self._changed(now)
        return member.id

    @callback
    def async_update_resident(
        self,
        resident_id: str,
        *,
        name: str | None = None,
        kind: str | None = None,
        room_id: str | None = None,
        color: str | None = None,
    ) -> None:
        """Update an additional resident's profile."""
        self.apartment.update_resident(
            resident_id, name=name, kind=kind, room_id=room_id, color=color
        )
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_remove_resident(self, resident_id: str) -> None:
        """Remove an additional resident and log to the journal."""
        now = dt_util.utcnow().timestamp()
        self._collect_memories(now, schedule_save=False)
        member = self.apartment.remove_resident(resident_id)
        self._log_journal(
            now,
            resident_id=member.id,
            resident_name=member.name,
            room_id=member.room_id,
            event="resident_left",
            detail=member.kind,
        )
        self._changed(now)

    @callback
    def _log_journal(
        self,
        now: float,
        *,
        resident_id: str,
        resident_name: str,
        room_id: str,
        event: str,
        detail: str | None = None,
        peer_id: str | None = None,
        peer_name: str | None = None,
    ) -> None:
        self.journal.append(
            {
                "at": round(now, 1),
                "resident_id": resident_id,
                "resident_name": resident_name,
                "room_id": room_id,
                "event": event,
                "detail": detail,
                **({"peer_id": peer_id, "peer_name": peer_name} if peer_id else {}),
            }
        )
        if len(self.journal) > MAX_JOURNAL_ENTRIES:
            self.journal = self.journal[-MAX_JOURNAL_ENTRIES:]

    def _advance_world(self, now: float, *, schedule_save: bool = True) -> None:
        """Advance social ties, needs, activity plans, seasons and memories to now."""
        self._record_season(now, schedule_save=schedule_save)
        if not self.apartment.residents:
            return
        advance_social(self.apartment.residents, list(self.apartment.spaces), now)
        for member in self.apartment.residents.values():
            advance_needs(
                member,
                now,
                lambda timestamp: (
                    dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).hour
                ),
            )
        self._plan_residents(now)
        self._collect_memories(now, schedule_save=schedule_save)

    def _collect_memories(self, now: float, *, schedule_save: bool = True) -> None:
        """Record each habit and friendship milestone once per resident or pair."""
        created = False
        members = self.apartment.residents
        for member in members.values():
            for activity in ("sleep", "cook", "play"):
                marker = f"habit:{activity}"
                if (
                    member.habits.get(activity, 0) >= 4
                    and marker not in member.memory_marks
                ):
                    member.memory_marks.append(marker)
                    self._log_journal(
                        now,
                        resident_id=member.id,
                        resident_name=member.name,
                        room_id=member.room_id,
                        event="habit_memory",
                        detail=activity,
                    )
                    self.memories.append(dict(self.journal[-1]))
                    self.unlocks.add("lavender")
                    created = True
            for other_id, seconds in member.affinity.items():
                other = members.get(other_id)
                marker = f"friend:{other_id}"
                if other and seconds >= 3600 and marker not in member.memory_marks:
                    member.memory_marks.append(marker)
                    other_marker = f"friend:{member.id}"
                    if other_marker not in other.memory_marks:
                        other.memory_marks.append(other_marker)
                    self._log_journal(
                        now,
                        resident_id=member.id,
                        resident_name=member.name,
                        room_id=member.room_id,
                        event="friend_memory",
                        detail=other.name,
                        peer_id=other.id,
                        peer_name=other.name,
                    )
                    self.memories.append(dict(self.journal[-1]))
                    self.unlocks.add("gold")
                    created = True
        if created:
            self.memories = self.memories[-MAX_MEMORIES:]
            if schedule_save:
                self.store.async_delay_save(self._storage_data, 1)

    def _season(self, now: float) -> tuple[str, str]:
        """Use Home Assistant local time and latitude for meteorological seasons."""
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        names = ("winter", "spring", "summer", "autumn")
        index = (local.month % 12) // 3
        if (self.hass.config.latitude or 0) < 0:
            index = (index + 2) % 4
        season = names[index]
        # December and the following January/February form one season.
        year = local.year + (1 if local.month == 12 else 0)
        return season, f"{year}:{season}"

    def _record_season(self, now: float, *, schedule_save: bool = True) -> str:
        season, marker = self._season(now)
        if marker != self.season_marker:
            self.season_marker = marker
            self._log_journal(
                now,
                resident_id=RESIDENT_ID,
                resident_name="Mori",
                room_id=ROOM_ID,
                event=f"season_{season}",
            )
            if schedule_save:
                self.store.async_delay_save(self._storage_data, 1)
        return season

    def _resident_visit(self, now: float) -> tuple[dict[str, Any] | None, float | None]:
        """Fit a short visit through an actual doorway into the existing rest period."""
        resident = self.room.resident
        if not self._bedroom_ready() or resident.activity != Activity.REST:
            return None, None
        door = next(
            (door for door in self.apartment.doors if ROOM_ID in door.rooms), None
        )
        if door is None:
            return None, None
        depart = resident.updated_at + VISIT_DEPART_AFTER
        arrive = depart + VISIT_WALK_SECONDS
        return_at = arrive + VISIT_STAY_SECONDS
        home_at = return_at + VISIT_WALK_SECONDS
        if resident.due_at is None or resident.due_at < home_at or now >= home_at:
            return None, None
        if now < depart:
            return None, depart
        if now < arrive:
            phase, start, end = "out", depart, arrive
        elif now < return_at:
            phase, start, end = "visit", arrive, return_at
        else:
            phase, start, end = "back", return_at, home_at
        room_id = next(room_id for room_id in door.rooms if room_id != ROOM_ID)
        return {
            "room_id": room_id,
            "door": (door.x, door.y),
            "phase": phase,
            "started_at": start,
            "duration": end - start,
            "elapsed": now - start,
        }, end
