"""Home Assistant lifecycle, storage and device input for the room."""

import logging
import math
import shutil
from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, datetime, time, timedelta
from typing import Any

from homeassistant.components.light import DOMAIN as LIGHT_DOMAIN
from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
    STATE_OFF,
    STATE_ON,
)
from homeassistant.core import (
    Context,
    Event,
    EventStateChangedData,
    HomeAssistant,
    State,
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import (
    async_call_later,
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .apartment import (
    FURNITURE_COLORS,
    FURNITURE_MATERIALS,
    FURNITURE_SIZES,
    OPENING_KINDS,
    READING_CHAIR_ID,
    READING_CHAIR_SPOTS,
    ROOM_SIZES,
    Apartment,
    CeilingLight,
    Furniture,
)
from .const import (
    DOMAIN,
    ENTITY_LINK_DOMAINS,
    LIGHT_CONTROL_DOMAINS,
    SIGNAL_ROOM,
    VALID_ROTATIONS,
)
from .routine import STEP, advance_needs, advance_social, choose_activity, resident_room
from .simulation import (
    CHAIR_SPOTS,
    FATIGUE_PER_SECOND,
    RESIDENT_ID,
    ROOM_ID,
    SLEEPY,
    Activity,
    Resident,
    Room,
    Trace,
    Tutorial,
)

STORAGE_VERSION = 3
CONFIRM_SECONDS = 30
VISIT_DEPART_AFTER = 7
VISIT_WALK_SECONDS = 3
VISIT_STAY_SECONDS = 12
MAX_JOURNAL_ENTRIES = 100
MAX_MEMORIES = 100
INTERACTION_COOLDOWN = 60
REACTION_SECONDS = 15


def _light_value(state: State | None) -> str:
    if (
        state
        and state.domain in LIGHT_CONTROL_DOMAINS
        and state.state in (STATE_ON, STATE_OFF)
    ):
        return state.state
    return "unavailable"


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


PUBLISH_DEBOUNCE = 1.0
_SNAPSHOT_ATTRIBUTES = (
    ATTR_UNIT_OF_MEASUREMENT,
    "device_class",
    "friendly_name",
    "brightness",
    "rgb_color",
    "current_temperature",
    "temperature",
    "hvac_action",
)


def _bound_state_changed(old: State | None, new: State | None) -> bool:
    """Return whether a bound entity changed in a way the snapshot shows."""
    if old is None or new is None or old.state != new.state:
        return True
    return any(
        old.attributes.get(key) != new.attributes.get(key)
        for key in _SNAPSHOT_ATTRIBUTES
    )


def _subscribers(hass: HomeAssistant) -> int:
    return hass.data.get(DOMAIN, {}).get("subscribers", 0)


@callback
def async_add_subscriber(hass: HomeAssistant) -> Callable[[], None]:
    """Count a live subscriber; the returned remover is idempotent.

    The counter lives in hass.data so a subscription survives a runtime reload.
    """
    data = hass.data[DOMAIN]
    data["subscribers"] = data.get("subscribers", 0) + 1
    active = True

    @callback
    def remove() -> None:
        nonlocal active
        if active:
            active = False
            data["subscribers"] = max(0, data["subscribers"] - 1)

    return remove


class RoomRuntime:
    """Run one room independently of connected browsers."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Set up the room's storage and runtime handles."""
        self.hass = hass
        self.store = ApartmentStore(
            hass, STORAGE_VERSION, f"{DOMAIN}.room", atomic_writes=True
        )
        self.room = Room()
        self.apartment = Apartment.starter()
        self.weather_entity_id: str | None = None
        self.lamp_room_id: str | None = None
        self.lamp_position: tuple[int, int] | None = None
        self.lamp_hidden: bool = False
        self.journal: list[dict[str, Any]] = []
        self.memories: list[dict[str, Any]] = []
        self.season_marker: str | None = None
        self.unlocks: set[str] = set()
        self.mori_player: dict[str, Any] = {
            "bond": 0,
            "last_at": None,
            "reaction": None,
            "until": None,
        }
        self._light_states: dict[str, str] = {}
        self._bound_entities: set[str] = set()
        self._publish_timer: Callable[[], None] | None = None
        self._last_bound_publish = 0.0
        self.light = "unavailable"
        self._light_listener: Callable[[], None] | None = None
        self._timer: Callable[[], None] | None = None
        self._confirm_until = 0.0
        self._confirm_context: str | None = None
        self._command_running = False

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

    @callback
    def async_start(self) -> None:
        """Mirror the current light and start listening without synthesizing an event."""
        self._watch_light()
        now = dt_util.utcnow().timestamp()
        if self._bedroom_ready() and self._bedroom_lit():
            self.room.light_on(now)
        elif self.room.tutorial == Tutorial.EXTERNAL_OFF and self.light == STATE_OFF:
            self.room.tutorial = Tutorial.GAME_ON
            self._changed(now)
            return
        self._schedule_and_publish(now)

    async def async_stop(self) -> None:
        """Stop receiving events and flush the room to disk."""
        if self._light_listener is not None:
            self._light_listener()
            self._light_listener = None
        if self._timer is not None:
            self._timer()
            self._timer = None
        if self._publish_timer is not None:
            self._publish_timer()
            self._publish_timer = None
        await self.async_save()

    async def async_save(self, _event: Event | None = None) -> None:
        """Flush the current room, including its simulation clock."""
        self._advance_world(dt_util.utcnow().timestamp(), schedule_save=False)
        await self.store.async_save(self._storage_data())

    @callback
    def async_bind(self, entity_id: str) -> None:
        """Select a supported lighting control and start its tutorial."""
        self._validate_lighting_entity(entity_id)
        if self._command_running:
            raise HomeAssistantError("light_busy")
        if self.room.light_id == entity_id:
            return
        self.room.light_id = entity_id
        self.lamp_hidden = False
        self.room.tutorial = Tutorial.GAME_ON
        self._confirm_until = 0
        self._confirm_context = None
        now = dt_util.utcnow().timestamp()
        self.room.resident.begin(Activity.REST, now)
        self.room.resident.due_at = None
        self._watch_light()
        self._changed(now)

    async def async_set_light(
        self, *, entity_id: str, turn_on: bool, context: Context
    ) -> None:
        """Send a single explicit light command and wait for state feedback."""
        if self._command_running:
            raise HomeAssistantError("light_busy")
        if self.room.light_id is None or self.light not in (STATE_ON, STATE_OFF):
            raise HomeAssistantError("light_unavailable")
        if entity_id != self.room.light_id:
            raise HomeAssistantError("light_changed")
        if self.light == (STATE_ON if turn_on else STATE_OFF):
            return
        verify_on = turn_on and self.room.tutorial == Tutorial.GAME_ON
        if verify_on:
            now = dt_util.utcnow().timestamp()
            if now < self._confirm_until:
                raise HomeAssistantError("light_busy")
            self._confirm_until = now + CONFIRM_SECONDS
            self._confirm_context = context.id
        self._command_running = True
        try:
            await self._async_set_lighting_entity(entity_id, turn_on, context)
        except BaseException:
            if verify_on:
                self._confirm_until = 0
                self._confirm_context = None
            raise
        finally:
            self._command_running = False

    @callback
    def async_move_chair(self, spot: str | None) -> None:
        """Support older clients that use a named reading-chair position."""
        if spot is None:
            if READING_CHAIR_ID in self.apartment.furniture:
                self.async_remove_furniture(READING_CHAIR_ID)
            return
        x, y = READING_CHAIR_SPOTS[spot]
        if (item := self.apartment.furniture.get(READING_CHAIR_ID)) is None:
            self.apartment.add_furniture(ROOM_ID, "chair", x, y)
        else:
            item.x, item.y = x, y
        self.room.chair_spot = spot
        self.room.chair_position = None
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_add_furniture(self, room_id: str, kind: str, x: int, y: int) -> str:
        """Save the new item in the selected room."""
        item = self.apartment.add_furniture(room_id, kind, x, y)
        if item.id == READING_CHAIR_ID:
            self.room.chair_spot = None
            self.room.chair_position = x, y
        self._changed(dt_util.utcnow().timestamp())
        return item.id

    @callback
    def async_move_furniture(
        self,
        item_id: str,
        x: int,
        y: int,
        expected: tuple[int, int],
        room_id: str | None = None,
        expected_room_id: str | None = None,
    ) -> None:
        """Update the placed item and the resident's seat when it is moved."""
        self.apartment.move_furniture(
            item_id, x, y, expected, room_id, expected_room_id
        )
        now = dt_util.utcnow().timestamp()
        if item_id == READING_CHAIR_ID:
            self.room.chair_spot = None
            item = self.apartment.get_furniture(item_id)
            if item.room_id == ROOM_ID:
                self.room.chair_position = x, y
            else:
                self.room.chair_position = None
                if self.room.resident.activity == Activity.CHAIR:
                    self.room.resident.begin(Activity.REST, now)
        self._changed(now)

    @callback
    def async_move_lamp(self, room_id: str, x: int, y: int) -> None:
        """Move the bedroom desk lamp to a custom position or room."""
        if room_id not in self.apartment.spaces:
            raise HomeAssistantError("invalid_space")
        self.lamp_room_id = room_id
        self.lamp_position = (x, y)
        self.lamp_hidden = False
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_remove_lamp(self) -> None:
        """Hide and unbind the bedroom desk lamp."""
        if self._command_running:
            raise HomeAssistantError("light_busy")
        before = self._bedroom_lit()
        self.room.light_id = None
        self.lamp_hidden = True
        self.lamp_room_id = None
        self.lamp_position = None
        self._confirm_until = 0
        self._confirm_context = None
        now = dt_util.utcnow().timestamp()
        if self.room.tutorial != Tutorial.DONE:
            self.room.tutorial = Tutorial.CONNECT
        self._watch_light()
        self._update_bedroom(before, now, lights_out=False)
        self._changed(now)

    @callback
    def async_add_opening(self, room_id: str, side: str, offset: int, kind: str) -> str:
        """Add a window or door opening to a room wall."""
        opening = self.apartment.add_opening(room_id, side, offset, kind)
        self._changed(dt_util.utcnow().timestamp())
        return opening.id

    @callback
    def async_move_opening(
        self, opening_id: str, room_id: str, side: str, offset: int
    ) -> None:
        """Move an existing window or door opening to another wall cell."""
        self.apartment.move_opening(opening_id, room_id, side, offset)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_remove_opening(self, opening_id: str) -> None:
        """Remove a window or door opening from the layout."""
        self.apartment.remove_opening(opening_id)
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_move_door(
        self, x: float, y: float, axis: str, room_id: str, side: str, offset: int
    ) -> dict[str, Any]:
        """Move a structural shared-wall door opening."""
        door = self.apartment.move_door(x, y, axis, room_id, side, offset)
        self._changed(dt_util.utcnow().timestamp())
        return asdict(door)

    @callback
    def async_remove_door(self, x: float, y: float, axis: str) -> None:
        """Remove a structural shared-wall door opening."""
        self.apartment.remove_door(x, y, axis)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_remove_furniture(self, item_id: str) -> None:
        """Remove the item and resolve activity or traces tied to the reading chair."""
        self.apartment.get_furniture(item_id)
        del self.apartment.furniture[item_id]
        self.apartment.bindings.pop(f"furniture:{item_id}", None)
        self.apartment.rotations.pop(item_id, None)
        self.apartment.labels.pop(f"furniture:{item_id}", None)
        self._watch_light()
        now = dt_util.utcnow().timestamp()
        if item_id == READING_CHAIR_ID:
            self.room.chair_spot = None
            self.room.chair_position = None
            if self.room.resident.activity == Activity.CHAIR:
                self.room.resident.begin(Activity.REST, now)
            if self.room.trace and self.room.trace.location == "chair":
                self.room.trace = Trace(
                    "desk", self.room.trace.activity, "chairRemoved", now
                )
        self._changed(now)

    def _furniture_history_state(self, item_id: str) -> dict[str, Any] | None:
        item = self.apartment.furniture.get(item_id)
        if item is None:
            return None
        return {
            **asdict(item),
            "rotation": self.apartment.rotations.get(item_id, 0),
            "label": self.apartment.labels.get(f"furniture:{item_id}", ""),
            "entity_id": self.apartment.bindings.get(f"furniture:{item_id}"),
        }

    @callback
    def async_apply_furniture_history(
        self, item_id: str, expected: dict | None, desired: dict | None
    ) -> None:
        """Atomically compare and restore a normal furniture item, without device calls."""
        if item_id == READING_CHAIR_ID or (expected is None and desired is None):
            raise HomeAssistantError("history_unsupported")
        if (expected and expected["id"] != item_id) or (
            desired and desired["id"] != item_id
        ):
            raise HomeAssistantError("history_unsupported")
        if self._furniture_history_state(item_id) != expected:
            raise HomeAssistantError("furniture_moved")
        if desired:
            if expected is None and (
                item_id in self.apartment.spaces
                or item_id in self.apartment.lights
                or item_id in self.apartment.openings
                or item_id in self.apartment.residents
                or item_id in ("lamp", RESIDENT_ID)
            ):
                raise HomeAssistantError("history_unsupported")
            if desired["room_id"] not in self.apartment.spaces:
                raise HomeAssistantError("invalid_space")
            if desired["kind"] not in FURNITURE_SIZES:
                raise HomeAssistantError("invalid_furniture")
            self.apartment._check_furniture_position(
                desired["kind"], desired["x"], desired["y"]
            )
            if (
                desired["rotation"] not in VALID_ROTATIONS
                or desired["color"] not in FURNITURE_COLORS
                or desired["material"] not in FURNITURE_MATERIALS
            ):
                raise HomeAssistantError("history_unsupported")
            label = desired["label"]
            if len(label) > 40 or label != label.strip():
                raise HomeAssistantError("invalid_object_name")
            entity_id = desired["entity_id"]
            if entity_id:
                domain = entity_id.partition(".")[0]
                state = self.hass.states.get(entity_id)
                unchanged = expected is not None and expected["entity_id"] == entity_id
                if domain not in ENTITY_LINK_DOMAINS or (
                    state is None and expected is not None and not unchanged
                ):
                    raise HomeAssistantError("invalid_entity")
            self.apartment.furniture[item_id] = Furniture(
                **{
                    key: desired[key]
                    for key in ("id", "room_id", "kind", "x", "y", "color", "material")
                }
            )
        else:
            del self.apartment.furniture[item_id]
        key = f"furniture:{item_id}"
        self.apartment.rotations.pop(item_id, None)
        self.apartment.labels.pop(key, None)
        self.apartment.bindings.pop(key, None)
        if desired:
            if desired["rotation"]:
                self.apartment.rotations[item_id] = desired["rotation"]
            if desired["label"]:
                self.apartment.labels[key] = desired["label"]
            if desired["entity_id"]:
                self.apartment.bindings[key] = desired["entity_id"]
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_weather_source(self, entity_id: str | None) -> None:
        """Save the preferred weather entity, or let the panel choose one."""
        if entity_id is not None:
            state = self.hass.states.get(entity_id)
            if state is None or state.domain != "weather":
                raise HomeAssistantError("invalid_weather")
        if entity_id != self.weather_entity_id:
            self.weather_entity_id = entity_id
            self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_rotate_furniture(self, item_id: str, rotation: int | None = None) -> int:
        """Rotate a furniture item by 90 degrees or set an explicit angle."""
        angle = self.apartment.rotate_furniture(item_id, rotation)
        self._changed(dt_util.utcnow().timestamp())
        return angle

    @callback
    def async_rename_object(self, target_type: str, target_id: str, name: str) -> None:
        """Set or clear a custom display name on a placed object."""
        self.apartment.rename_object(target_type, target_id, name)
        self._changed(dt_util.utcnow().timestamp())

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
        if action == "pet" and (member is None or member.kind not in ("cat", "dog")):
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
            reaction = f"pet_{member.kind}"
        elif action == "play":
            reaction = (
                "pet_play" if member and member.kind in ("cat", "dog") else "play"
            )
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
        """Advance social ties, needs and memories to now (explicit sim step)."""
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

    def _record_season(self, now: float) -> str:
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
            self.store.async_delay_save(self._storage_data, 1)
        return season

    @callback
    def snapshot(self, now: float) -> dict[str, Any]:
        """Read the authoritative room for both camera views."""
        room = self.room
        resident = room.resident
        state = self.hass.states.get(room.light_id) if room.light_id else None
        season = self._record_season(now)
        return {
            "id": ROOM_ID,
            "season": season,
            "weather_entity_id": self.weather_entity_id,
            "apartment": self._apartment_snapshot(now),
            "lamp": {
                "id": "lamp",
                "entity_id": room.light_id,
                "name": state.name if state else room.light_id,
                "state": self.light,
                "room_id": self.lamp_room_id or ROOM_ID,
                "position": list(self.lamp_position) if self.lamp_position else None,
                "hidden": self.lamp_hidden,
            },
            "tutorial": room.tutorial,
            "bedroom_ready": self._bedroom_ready(),
            "chair": {
                "id": READING_CHAIR_ID,
                "spot": room.chair_spot,
                "position": room.seat_position(),
                "spots": CHAIR_SPOTS,
            },
            "resident": {
                "id": RESIDENT_ID,
                "activity": resident.activity,
                "sleepy": resident.fatigue_at(now) >= SLEEPY,
                "position": room.position(),
                "visit": self._resident_visit(now)[0],
                "player": self._player_snapshot(
                    self.mori_player["bond"],
                    self.mori_player["last_at"],
                    self.mori_player["reaction"],
                    self.mori_player["until"],
                    now,
                ),
            },
            "book": {
                "id": "book",
                "position": room.book_position(),
                "trace": asdict(room.trace) if room.trace else None,
            },
            "environment": self._environment_snapshot(),
            "journal": list(self.journal),
            "memories": list(self.memories),
            "unlocks": sorted(self.unlocks),
        }

    @callback
    def async_add_space(
        self,
        anchor_id: str,
        kind: str,
        side: str,
        width: int | None = None,
        height: int | None = None,
    ) -> str:
        """Insert a connected room."""
        room_id = self.apartment.add_space(anchor_id, kind, side, width, height)
        self._changed(dt_util.utcnow().timestamp())
        return room_id

    @callback
    def async_resize_space(self, room_id: str, width: int, height: int) -> None:
        """Resize an existing room and republish the updated apartment."""
        self.apartment.resize_space(room_id, width, height)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_rename_space(self, room_id: str, name: str) -> None:
        """Rename a room and notify subscribers."""
        self.apartment.rename_space(room_id, name)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_room_area(self, room_id: str, area_id: str | None) -> None:
        """Link a room explicitly to an existing Home Assistant area."""
        space = self.apartment.spaces.get(room_id)
        if space is None:
            raise HomeAssistantError("invalid_space")
        if area_id is not None:
            try:
                registry = ar.async_get(self.hass)
            except (KeyError, RuntimeError) as err:
                raise HomeAssistantError("area_unavailable") from err
            if registry is None:
                raise HomeAssistantError("area_unavailable")
            if registry.async_get_area(area_id) is None:
                raise HomeAssistantError("area_not_found")
        space.area_id = area_id
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_room_finishes(self, room_id: str, wallpaper: str, floor: str) -> None:
        """Apply room finishes and publish the updated home."""
        if wallpaper in {"blush", "lavender", "gold"} and wallpaper not in self.unlocks:
            raise HomeAssistantError("finish_locked")
        self.apartment.set_room_finishes(room_id, wallpaper, floor)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_furniture_finish(
        self, item_id: str, color: str, material: str
    ) -> None:
        """Apply a furniture finish and publish the updated home."""
        self.apartment.set_furniture_finish(item_id, color, material)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_move_space(
        self,
        room_id: str,
        anchor_id: str,
        side: str,
        offset: int,
        expected: tuple[int, int],
        destination: tuple[int, int],
    ) -> None:
        """Move a room and publish the new geometry in a single snapshot."""
        self.apartment.move_space(
            room_id, anchor_id, side, offset, expected, destination
        )
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_add_fixture(
        self, room_id: str, x: int, y: int, entity_id: str | None = None
    ) -> str:
        """Place a ceiling light, optionally connected to a real light."""
        if room_id not in self.apartment.spaces:
            raise HomeAssistantError("invalid_space")
        if entity_id:
            if self._command_running:
                raise HomeAssistantError("light_busy")
            self._validate_fixture_binding(room_id, entity_id)
        before = self._bedroom_lit()
        light = self.apartment.add_light(room_id, x, y)
        light.entity_id = entity_id
        if entity_id:
            self._watch_light()
            self._update_bedroom(before, dt_util.utcnow().timestamp(), lights_out=False)
        self._changed(dt_util.utcnow().timestamp())
        return light.id

    @callback
    def async_remove_space(self, room_id: str) -> None:
        """Remove a room and stop watching its former light bindings."""
        if self._command_running:
            raise HomeAssistantError("light_busy")
        self.apartment.remove_space(room_id)
        if self.lamp_room_id == room_id:
            self.lamp_room_id = None
            self.lamp_position = None
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_remove_fixture(self, light_id: str) -> None:
        """Remove a fixture without changing its Home Assistant entity."""
        if self._command_running:
            raise HomeAssistantError("light_busy")
        fixture = self.apartment.get_light(light_id)
        before = self._bedroom_lit()
        was_ready = self._bedroom_ready()
        del self.apartment.lights[fixture.id]
        self.apartment.labels.pop(f"fixture:{fixture.id}", None)
        self._watch_light()
        now = dt_util.utcnow().timestamp()
        if was_ready and not self._bedroom_ready():
            self.room.resident.begin(Activity.REST, now)
            self.room.resident.due_at = None
        else:
            self._update_bedroom(before, now, lights_out=False)
        self._changed(now)

    @callback
    def async_move_fixture(
        self,
        light_id: str,
        x: int,
        y: int,
        expected: tuple[int, int] | None = None,
        room_id: str | None = None,
    ) -> None:
        """Move a ceiling light within or across rooms unless it changed elsewhere."""
        light = self.apartment.get_light(light_id)
        if expected is not None and (light.x, light.y) != expected:
            raise HomeAssistantError("fixture_moved")
        now = dt_util.utcnow().timestamp()
        if room_id is not None and room_id != light.room_id:
            if room_id not in self.apartment.spaces:
                raise HomeAssistantError("invalid_space")
            if light.entity_id:
                self._validate_fixture_binding(room_id, light.entity_id)
            before = self._bedroom_lit()
            light.room_id = room_id
            light.x, light.y = x, y
            self._update_bedroom(before, now, lights_out=False)
        else:
            light.x, light.y = x, y
        self._changed(now)

    @callback
    def async_bind_object(
        self, target_type: str, target_id: str, entity_id: str | None
    ) -> None:
        """Link or unlink a Home Assistant entity or sensor to a diorama object."""
        if entity_id is not None:
            state = self.hass.states.get(entity_id)
            if state is None or state.domain not in ENTITY_LINK_DOMAINS:
                raise HomeAssistantError("invalid_entity")
        self.apartment.set_binding(target_type, target_id, entity_id)
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    async def async_toggle_object(
        self, target_type: str, target_id: str, *, context: Context
    ) -> None:
        """Toggle or actuate the Home Assistant entity linked to a diorama object."""
        entity_id = self.apartment.bindings.get(f"{target_type}:{target_id}")
        if not entity_id:
            raise HomeAssistantError("invalid_entity")
        state = self.hass.states.get(entity_id)
        if state is None or state.state in ("unavailable", "unknown"):
            raise HomeAssistantError("entity_unavailable")
        domain = state.domain
        if domain in ("light", "switch", "fan", "humidifier"):
            service = SERVICE_TURN_OFF if state.state == STATE_ON else SERVICE_TURN_ON
        elif domain == "media_player":
            service = (
                SERVICE_TURN_OFF
                if state.state in (STATE_ON, "playing", "paused", "idle", "buffering")
                else SERVICE_TURN_ON
            )
        elif domain == "cover":
            service = (
                "close_cover" if state.state in ("open", "opening") else "open_cover"
            )
        elif domain == "lock":
            service = "unlock" if state.state in ("locked", "locking") else "lock"
        else:
            raise HomeAssistantError("invalid_entity")
        await self.hass.services.async_call(
            domain,
            service,
            {"entity_id": entity_id},
            blocking=True,
            context=context,
        )

    @callback
    def async_bind_fixture(self, light_id: str, entity_id: str | None) -> None:
        """Bind a ceiling fixture or restore its virtual switch."""
        light = self.apartment.get_light(light_id)
        if self._command_running:
            raise HomeAssistantError("light_busy")
        if light.entity_id == entity_id:
            return
        if entity_id:
            self._validate_fixture_binding(light.room_id, entity_id)
        before = self._bedroom_lit()
        light.entity_id, light.on = entity_id, False
        self._watch_light()
        now = dt_util.utcnow().timestamp()
        self._update_bedroom(before, now, lights_out=False)
        self._changed(now)

    @callback
    def _validate_lighting_entity(self, entity_id: str) -> None:
        """Limit lighting bindings to existing light and switch entities."""
        state = self.hass.states.get(entity_id)
        if state is None or state.domain not in LIGHT_CONTROL_DOMAINS:
            raise HomeAssistantError("invalid_light")

    @callback
    def _validate_fixture_binding(self, room_id: str, entity_id: str) -> None:
        """Check for an eligible entity and a duplicate within the room."""
        self._validate_lighting_entity(entity_id)
        if any(
            light.room_id == room_id and light.entity_id == entity_id
            for light in self.apartment.lights.values()
        ):
            raise HomeAssistantError("duplicate_room_light")

    async def async_set_fixture(
        self, light_id: str, *, entity_id: str | None, turn_on: bool, context: Context
    ) -> None:
        """Control a virtual light or its exact bound entity."""
        fixture = self.apartment.get_light(light_id)
        if fixture.entity_id != entity_id:
            raise HomeAssistantError("light_changed")
        if entity_id is None:
            before = self._bedroom_lit()
            fixture.on = turn_on
            now = dt_util.utcnow().timestamp()
            self._update_bedroom(before, now, lights_out=not turn_on)
            self._changed(now)
            return
        if self._command_running:
            raise HomeAssistantError("light_busy")
        if self._fixture_state(fixture) not in (STATE_ON, STATE_OFF):
            raise HomeAssistantError("light_unavailable")
        if self._fixture_state(fixture) == (STATE_ON if turn_on else STATE_OFF):
            return
        if entity_id == self.room.light_id and self.room.tutorial != Tutorial.DONE:
            await self.async_set_light(
                entity_id=entity_id, turn_on=turn_on, context=context
            )
            return
        self._command_running = True
        try:
            await self._async_set_lighting_entity(entity_id, turn_on, context)
        finally:
            self._command_running = False

    async def _async_set_lighting_entity(
        self, entity_id: str, turn_on: bool, context: Context
    ) -> None:
        """Send the on or off request to the bound entity's own domain."""
        domain = entity_id.partition(".")[0]
        if domain not in LIGHT_CONTROL_DOMAINS:
            raise HomeAssistantError("invalid_light")
        await self.hass.services.async_call(
            domain,
            SERVICE_TURN_ON if turn_on else SERVICE_TURN_OFF,
            {"entity_id": entity_id},
            blocking=True,
            context=context,
        )

    def _fixture_state(self, fixture: CeilingLight) -> str:
        if fixture.entity_id:
            return self._light_states.get(fixture.entity_id, "unavailable")
        return STATE_ON if fixture.on else STATE_OFF

    def _bedroom_lit(self) -> bool:
        return self.light == STATE_ON or any(
            fixture.room_id == ROOM_ID and self._fixture_state(fixture) == STATE_ON
            for fixture in self.apartment.lights.values()
        )

    def _bedroom_ready(self) -> bool:
        return self.room.tutorial == Tutorial.DONE or (
            self.room.tutorial == Tutorial.CONNECT
            and any(
                fixture.room_id == ROOM_ID for fixture in self.apartment.lights.values()
            )
        )

    def _room_temperatures(self) -> dict[str, float]:
        """Read temperature sensors and climate current_temperature per room in °C."""
        temps: dict[str, float] = {}
        for key, entity_id in self.apartment.bindings.items():
            kind, _, obj_id = key.partition(":")
            if kind == "furniture":
                obj = self.apartment.furniture.get(obj_id)
                room_id = obj.room_id if obj else None
            elif kind == "opening":
                op = self.apartment.openings.get(obj_id)
                room_id = op.room_id if op else None
            else:
                room_id = None
            if not room_id or (state := self.hass.states.get(entity_id)) is None:
                continue
            unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
            raw_val: Any = None
            if state.domain == "climate":
                raw_val = state.attributes.get("current_temperature")
                unit = unit or self.hass.config.units.temperature_unit
            elif state.domain == "sensor" and (
                state.attributes.get("device_class") == "temperature"
                or unit in ("°C", "°F")
            ):
                raw_val = state.state
            if raw_val in (None, "unknown", "unavailable"):
                continue
            try:
                val = float(raw_val)
            except TypeError, ValueError:
                continue
            if not math.isfinite(val):
                continue
            if unit == "°F":
                val = (val - 32.0) * 5.0 / 9.0
            temps[room_id] = round(val, 1)
        return temps

    def _weather_condition(self) -> str | None:
        if self.weather_entity_id:
            state = self.hass.states.get(self.weather_entity_id)
            if state and state.state not in ("unknown", "unavailable", ""):
                return state.state
            return None
        for state in self.hass.states.async_all("weather"):
            if state.state not in ("unknown", "unavailable", ""):
                return state.state
        return None

    def _environment_snapshot(self) -> dict[str, Any]:
        return {
            "room_temperatures": self._room_temperatures(),
            "weather": self._weather_condition(),
        }

    def _resident_device_reaction(self, room_items, room_windows):
        """Read active devices bound in this room without controlling them."""
        for activity, domain, states in (
            ("vacuum", "vacuum", {"cleaning"}),
            ("music", "media_player", {"playing"}),
            ("airflow", "fan", {"on"}),
            ("airflow", "climate", {"cool", "heat", "fan_only"}),
        ):
            for item in room_items:
                entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
                state = self.hass.states.get(entity_id) if entity_id else None
                if not state or state.domain != domain or state.state not in states:
                    continue
                if domain == "media_player" and item.kind == "tv":
                    continue  # The existing TV reaction has its own priority.
                if domain == "climate" and state.attributes.get("hvac_action") in (
                    "idle",
                    "off",
                ):
                    continue
                return activity, item, None
        for opening in room_windows:
            entity_id = self.apartment.bindings.get(f"opening:{opening.id}")
            state = self.hass.states.get(entity_id) if entity_id else None
            if not state:
                continue
            is_open = (
                state.domain == "cover" and state.state in ("open", "opening")
            ) or (
                state.domain == "binary_sensor"
                and state.state == "on"
                and state.attributes.get("device_class")
                in ("window", "door", "opening")
            )
            if is_open:
                return "fresh_air", None, opening
        return None

    def _resident_members_snapshot(
        self, now: float, lit_rooms: set[str]
    ) -> list[dict[str, Any]]:
        """Compute live room, furniture target and activity for added residents."""
        if not self.apartment.residents:
            return []
        temps = self._room_temperatures()
        weather = self._weather_condition()
        space_ids = list(self.apartment.spaces)
        result: list[dict[str, Any]] = []
        slot_base = int(now // 55)
        self._advance_world(now)
        occupied: dict[str, set[tuple[int, int]]] = {}
        reserved: set[str] = set()
        local_hour = lambda timestamp: (
            dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).hour
        )
        for member in sorted(
            self.apartment.residents.values(), key=lambda item: item.id
        ):
            routine = choose_activity(
                member.energy,
                member.hunger,
                member.fun,
                local_hour(now),
                member.personality,
                member.habits,
            )
            seed = sum(ord(ch) for ch in member.id)
            slot = slot_base + seed
            current_room_id = resident_room(member, space_ids, now)
            social_peer = next(
                (
                    other
                    for other in self.apartment.residents.values()
                    if other.id != member.id
                    and member.affinity.get(other.id, 0)
                    >= (1800 if member.personality == "social" else 3600)
                    and resident_room(other, space_ids, now) == current_room_id
                    and other.affinity.get(member.id, 0)
                    >= (1800 if other.personality == "social" else 3600)
                    and choose_activity(
                        other.energy,
                        other.hunger,
                        other.fun,
                        local_hour(now),
                        other.personality,
                        other.habits,
                    )
                    == "rest"
                ),
                None,
            )

            temp = temps.get(current_room_id)
            comfort = (
                "cold"
                if temp is not None and temp < 19.0
                else "hot"
                if temp is not None and temp > 27.0
                else "cozy"
            )
            room_items = sorted(
                (
                    item
                    for item in self.apartment.furniture.values()
                    if item.room_id == current_room_id
                ),
                key=lambda item: item.id,
            )
            room_windows = [
                op
                for op in self.apartment.openings.values()
                if op.room_id == current_room_id and op.kind in ("window", "patio_door")
            ]
            room_lit = current_room_id in lit_rooms

            target_item = None
            target_window = None
            activity = "rest"
            urgent_sleep = member.energy < 25 or (
                member.planned_activity in ("sleep", "nap") and member.energy < 55
            )
            urgent_food = member.hunger < 30 or (
                member.planned_activity in ("cook", "snack") and member.hunger < 70
            )
            urgent_fun = member.fun < 20 or (
                member.planned_activity == "play" and member.fun < 60
            )
            if urgent_sleep:
                activity = "sleep"
            elif urgent_food:
                activity = "cook"
            elif urgent_fun:
                activity = "play"
            elif comfort == "cold" and (
                beds := [i for i in room_items if i.kind == "bed"]
            ):
                target_item = beds[0]
                activity = "sleep"
            elif comfort == "hot" and (
                acs := [i for i in room_items if i.kind == "air_conditioner"]
            ):
                target_item = acs[0]
                activity = "hot_rest"
            elif comfort == "cold":
                activity = "cold_rest"
            elif comfort == "hot":
                activity = "hot_rest"
            elif (
                weather in ("rainy", "pouring", "snowy", "snowy-rainy") and room_windows
            ):
                activity = "window"
            elif not room_lit and (beds := [i for i in room_items if i.kind == "bed"]):
                target_item = beds[0]
                activity = "sleep"
            else:
                tvs = [
                    i
                    for i in room_items
                    if i.kind == "tv"
                    and (b := self.apartment.bindings.get(f"furniture:{i.id}"))
                    and (st := self.hass.states.get(b))
                    and st.state in (STATE_ON, "playing")
                ]
                if tvs:
                    target_item = tvs[0]
                    activity = "tv"
                elif reaction := self._resident_device_reaction(
                    room_items, room_windows
                ):
                    activity, target_item, target_window = reaction
                elif social_peer and routine == "rest":
                    activity = "social"
                else:
                    preferred = {
                        "sleep": ("bed",),
                        "cook": ("kitchen_counter", "fridge", "dining_table"),
                        "play": ("rug", "runner_rug", "bookcase"),
                        "rest": (),
                    }[routine]
                    target_item = next(
                        (
                            item
                            for kind in preferred
                            for item in room_items
                            if item.kind == kind
                        ),
                        None,
                    )
                    if target_item:
                        activity = {"sleep": "sleep", "cook": "cook", "play": "play"}[
                            routine
                        ]
                        if target_item.kind == "bookcase":
                            activity = "read"
                    elif routine != "rest":
                        activity = routine
                    else:
                        candidates = [
                            i
                            for i in room_items
                            if i.kind
                            in (
                                "sofa",
                                "chair",
                                "dining_table",
                                "desk",
                                "bookcase",
                                "kitchen_counter",
                                "rug",
                                "runner_rug",
                            )
                        ]
                        if candidates:
                            target_item = candidates[(slot // 2) % len(candidates)]
                            if target_item.kind in ("sofa", "chair", "dining_table"):
                                activity = "sit"
                            elif target_item.kind in ("desk", "bookcase"):
                                activity = "read"
                            elif target_item.kind == "kitchen_counter":
                                activity = "cook"
                            else:
                                activity = (
                                    "play" if member.kind in ("cat", "dog") else "rest"
                                )

            # Furniture used for solitary activities is reserved in stable resident-ID order.
            exclusive = {
                "sleep": ("bed",),
                "sit": ("chair", "sofa", "dining_table"),
                "read": ("desk", "bookcase"),
                "cook": ("kitchen_counter", "fridge", "dining_table"),
            }
            if activity in exclusive:
                if target_item is None or target_item.id in reserved:
                    target_item = next(
                        (
                            item
                            for kind in exclusive[activity]
                            for item in room_items
                            if item.kind == kind and item.id not in reserved
                        ),
                        None,
                    )
                if target_item is None:
                    activity = {"sleep": "nap", "cook": "snack"}.get(
                        activity, "cold_rest" if comfort == "cold" else "rest"
                    )
                else:
                    reserved.add(target_item.id)

            # Account for this chosen plan until the next state change or schedule tick.
            if member.planned_activity is None:
                member.needs_updated_at = now
            member.planned_activity = activity

            if target_item is not None:
                x = target_item.x
                y = target_item.y
                if target_item.kind == "tv":
                    y = min(84, y + 18)
                elif target_item.kind in (
                    "kitchen_counter",
                    "bookcase",
                ) or activity in ("music", "vacuum", "airflow"):
                    y = min(84, y + 14)
                furniture_id = target_item.id
                furniture_kind = target_item.kind
            elif activity in ("window", "fresh_air") and room_windows:
                win = target_window or room_windows[0]
                x = (
                    50
                    if win.side in ("north", "south")
                    else (20 if win.side == "west" else 80)
                )
                y = (
                    50
                    if win.side in ("east", "west")
                    else (20 if win.side == "north" else 80)
                )
                furniture_id = None
                furniture_kind = None
            elif activity == "social":
                x, y = 50, 50
                furniture_id = None
                furniture_kind = None
            else:
                x = 34 + ((seed + slot) % 33)
                y = 38 + ((seed * 3 + slot) % 30)
                furniture_id = None
                furniture_kind = None

            # Keep residents in the same room at distinct positions, including shared targets.
            used = occupied.setdefault(current_room_id, set())
            base_x, base_y = x, y
            if (x, y) in used:
                for index in range(1, 81):
                    candidate = (
                        10 + (base_x - 10 + index * 7) % 81,
                        10 + (base_y - 10 + index * 11) % 81,
                    )
                    if candidate not in used:
                        x, y = candidate
                        break
            used.add((x, y))
            result.append(
                {
                    **asdict(member),
                    "current_room_id": current_room_id,
                    "activity": activity,
                    "x": x,
                    "y": y,
                    "furniture_id": furniture_id,
                    "furniture_kind": furniture_kind,
                    "comfort": comfort,
                    "social_peer_id": social_peer.id if activity == "social" else None,
                    "player": self._player_snapshot(
                        member.player_bond,
                        member.player_last_at,
                        member.player_reaction,
                        member.player_reaction_until,
                        now,
                    ),
                    "needs": {
                        "energy": round(member.energy),
                        "hunger": round(member.hunger),
                        "fun": round(member.fun),
                    },
                }
            )
        return result

    @callback
    def _apartment_snapshot(self, now: float) -> dict:
        data = self.apartment.dump()
        data["room_sizes"] = ROOM_SIZES
        data["furniture_sizes"] = FURNITURE_SIZES
        data["opening_kinds"] = list(OPENING_KINDS)
        lit_rooms = {ROOM_ID} if self.light == STATE_ON else set()
        for item in data["lights"]:
            fixture = self.apartment.lights[item["id"]]
            state = self._fixture_state(fixture)
            if state == STATE_ON:
                lit_rooms.add(fixture.room_id)
            entity = (
                self.hass.states.get(fixture.entity_id) if fixture.entity_id else None
            )
            attributes = (
                entity.attributes if entity and entity.domain == LIGHT_DOMAIN else {}
            )
            brightness = attributes.get("brightness")
            rgb = attributes.get("rgb_color")
            if type(brightness) is not int or not 0 <= brightness <= 255:
                brightness = None
            if not (
                isinstance(rgb, (list, tuple))
                and len(rgb) == 3
                and all(type(channel) is int and 0 <= channel <= 255 for channel in rgb)
            ):
                rgb = None
            item.update(
                state=state,
                name=entity.name if entity else fixture.entity_id,
                brightness=brightness,
                rgb_color=rgb,
            )
        for space in data["spaces"]:
            space["lit"] = space["id"] in lit_rooms
        enriched_bindings: dict[str, dict[str, Any]] = {}
        for key, entity_id in self.apartment.bindings.items():
            entity = self.hass.states.get(entity_id)
            domain = entity.domain if entity else entity_id.partition(".")[0]
            attributes = entity.attributes if entity else {}
            brightness = (
                attributes.get("brightness") if domain == LIGHT_DOMAIN else None
            )
            rgb = attributes.get("rgb_color") if domain == LIGHT_DOMAIN else None
            if type(brightness) is not int or not 0 <= brightness <= 255:
                brightness = None
            if not (
                isinstance(rgb, (list, tuple))
                and len(rgb) == 3
                and all(type(channel) is int and 0 <= channel <= 255 for channel in rgb)
            ):
                rgb = None
            enriched_bindings[key] = {
                "entity_id": entity_id,
                "domain": domain,
                "name": entity.name if entity else entity_id,
                "state": entity.state if entity else "unavailable",
                "unit": attributes.get(ATTR_UNIT_OF_MEASUREMENT),
                "device_class": attributes.get("device_class"),
                "brightness": brightness,
                "rgb_color": rgb,
                "current_temperature": attributes.get("current_temperature"),
                "temperature": attributes.get("temperature"),
            }
        data["bindings"] = enriched_bindings
        data["residents"] = self._resident_members_snapshot(now, lit_rooms)
        return data

    @callback
    def _watch_light(self) -> None:
        if self._light_listener is not None:
            self._light_listener()
            self._light_listener = None
        light_entities = {
            fixture.entity_id for fixture in self.apartment.lights.values()
        }
        light_entities.add(self.room.light_id)
        light_entities.discard(None)
        self._light_states = {
            entity_id: _light_value(self.hass.states.get(entity_id))
            for entity_id in light_entities
        }
        self._bound_entities = set(self.apartment.bindings.values())
        self.light = self._light_states.get(self.room.light_id, "unavailable")
        watched = light_entities | self._bound_entities
        if watched:
            self._light_listener = async_track_state_change_event(
                self.hass, watched, self._light_changed
            )

    @callback
    def _update_bedroom(self, previous: bool, now: float, *, lights_out: bool) -> None:
        if not self._bedroom_ready():
            return
        prev_trace_at = self.room.trace.at if self.room.trace else None
        self.room.advance(now, lamp_on=previous)
        lit = self._bedroom_lit()
        if previous and not lit and lights_out:
            self.room.lights_out(now)
            if self.room.trace and self.room.trace.at != prev_trace_at:
                self._log_journal(
                    now,
                    resident_id=RESIDENT_ID,
                    resident_name="Mori",
                    room_id=ROOM_ID,
                    event=self.room.trace.reason,
                    detail=self.room.trace.location,
                )
        elif not previous and lit:
            self.room.light_on(now)

    @callback
    def _light_changed(self, event: Event[EventStateChangedData]) -> None:
        entity_id = event.data["entity_id"]
        now = event.time_fired.timestamp()
        if entity_id not in self._light_states:
            if entity_id in self._bound_entities and _bound_state_changed(
                event.data["old_state"], event.data["new_state"]
            ):
                self._throttle_publish()
            return
        bedroom_was_lit = self._bedroom_lit()
        old = _light_value(event.data["old_state"])
        new = _light_value(event.data["new_state"])
        previous = self._light_states[entity_id]
        self._light_states[entity_id] = new
        if entity_id == self.room.light_id:
            self.light = new
            self._update_tutorial(event, previous, old, new, now)
        self._update_bedroom(
            bedroom_was_lit,
            now,
            lights_out=previous == old == STATE_ON and new == STATE_OFF,
        )
        self._changed(now)

    def _update_tutorial(
        self, event, previous: str, old: str, new: str, now: float
    ) -> None:
        if self.room.tutorial == Tutorial.GAME_ON and new == STATE_ON:
            if previous != STATE_ON and now <= self._confirm_until:
                # Some lights report hardware feedback without the caller's context.
                if self._confirm_context in (
                    event.context.id,
                    event.context.parent_id,
                ) or (not event.context.user_id and not event.context.parent_id):
                    self.room.tutorial = Tutorial.EXTERNAL_OFF
                self._confirm_context = None
                self._confirm_until = 0
        elif self.room.tutorial == Tutorial.EXTERNAL_OFF and new == STATE_OFF:
            if previous == old == STATE_ON:
                self.room.tutorial = Tutorial.DONE
                self.room.resident.begin(Activity.REST, now)
            elif previous != STATE_OFF:
                self.room.tutorial = Tutorial.GAME_ON

    @callback
    def _tick(self, when: datetime) -> None:
        self._timer = None
        now = max(when.timestamp(), dt_util.utcnow().timestamp())
        previous = self.room.resident.updated_at
        previous_needs = {
            member.id: member.needs_updated_at
            for member in self.apartment.residents.values()
        }
        self._advance_world(now)
        self.room.advance(now, lamp_on=self._bedroom_lit())
        if self.room.resident.updated_at != previous:
            self._changed(now)
        else:
            self._schedule_and_publish(now)
            if any(
                previous_needs[member.id] is None
                or int(member.needs_updated_at // STEP)
                > int(previous_needs[member.id] // STEP)
                for member in self.apartment.residents.values()
                if member.needs_updated_at is not None
            ):
                self.store.async_delay_save(self._storage_data, 1)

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

    @callback
    def _schedule_and_publish(self, now: float) -> None:
        if self._timer is not None:
            self._timer()
            self._timer = None
        resident = self.room.resident
        wake_at = resident.due_at
        if wake_at is not None:
            _, visit_wake_at = self._resident_visit(now)
            if visit_wake_at is not None:
                wake_at = min(wake_at, visit_wake_at)
            if resident.activity == Activity.DESK and resident.fatigue_at(now) < SLEEPY:
                sleepy_at = (
                    now + (SLEEPY - resident.fatigue_at(now)) / FATIGUE_PER_SECOND
                )
                wake_at = min(wake_at, sleepy_at + 0.001)
        if self.apartment.residents:
            routine_wake = (int(now // STEP) + 1) * STEP
            movement_wake = (int(now // 55) + 1) * 55
            next_resident_wake = min(routine_wake, movement_wake)
            wake_at = (
                min(wake_at, next_resident_wake)
                if wake_at is not None
                else next_resident_wake
            )
        interaction_times = [
            (self.mori_player["last_at"], self.mori_player["until"])
        ] + [
            (member.player_last_at, member.player_reaction_until)
            for member in self.apartment.residents.values()
        ]
        for last_at, until in interaction_times:
            for deadline in (
                until,
                last_at + INTERACTION_COOLDOWN if last_at is not None else None,
            ):
                if deadline is not None and deadline > now:
                    wake_at = (
                        min(wake_at, deadline) if wake_at is not None else deadline
                    )
        # Refresh the local date even in homes without additional residents.
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        tomorrow = local.date() + timedelta(days=1)
        midnight = datetime.combine(tomorrow, time.min, tzinfo=local.tzinfo).timestamp()
        wake_at = min(wake_at, midnight) if wake_at is not None else midnight
        if wake_at is not None:
            self._timer = async_track_point_in_utc_time(
                self.hass, self._tick, datetime.fromtimestamp(wake_at, UTC)
            )
        if _subscribers(self.hass):
            async_dispatcher_send(self.hass, SIGNAL_ROOM, self.snapshot(now))

    @callback
    def _throttle_publish(self) -> None:
        """Publish bound-entity changes at once, then at most once per window."""
        if self._publish_timer is not None or not _subscribers(self.hass):
            return
        now = dt_util.utcnow().timestamp()
        wait = self._last_bound_publish + PUBLISH_DEBOUNCE - now
        if wait <= 0:
            self._last_bound_publish = now
            self._schedule_and_publish(now)
            return

        @callback
        def publish(_now: datetime) -> None:
            self._publish_timer = None
            current = dt_util.utcnow().timestamp()
            self._last_bound_publish = current
            self._schedule_and_publish(current)

        self._publish_timer = async_call_later(self.hass, wait, publish)

    @callback
    def _changed(self, now: float) -> None:
        self.store.async_delay_save(self._storage_data, 1)
        self._schedule_and_publish(now)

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
