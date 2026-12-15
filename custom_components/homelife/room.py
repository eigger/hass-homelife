"""Home Assistant lifecycle, storage and device input for the room."""

import asyncio
from collections.abc import Callable
from datetime import UTC, datetime, time, timedelta
from typing import Any

from homeassistant.core import (
    HomeAssistant,
    callback,
)
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import (
    async_call_later,
    async_track_point_in_utc_time,
)
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .apartment import (
    Apartment,
)
from .const import (
    DOMAIN,
    SIGNAL_ROOM,
)
from .requests_rules import default_settings
from .room_editing import EditingMixin
from .room_environment import EnvironmentMixin, SensorSources
from .room_growth import GrowthMixin
from .room_lighting import LightingMixin
from .room_memories import MemoryMixin
from .room_notices import NoticesMixin
from .room_onboarding import Onboarding, OnboardingMixin
from .room_perception import PerceptionMixin
from .room_relationship import RelationshipMixin
from .room_requests import RequestsMixin
from .room_residents import INTERACTION_COOLDOWN, ResidentsMixin
from .room_snapshot import SnapshotMixin
from .room_storage import STORAGE_KEY, STORAGE_VERSION, StorageMixin
from .routine import STEP

PUBLISH_DEBOUNCE = 1.0


def _subscribers(hass: HomeAssistant) -> int:
    return hass.data.get(DOMAIN, {}).get("subscribers", 0)


@callback
def async_add_subscriber(hass: HomeAssistant) -> Callable[[], None]:
    """Count a live subscriber; the returned remover is idempotent.

    The counter lives in hass.data so a subscription survives a runtime reload.
    """
    data = hass.data[DOMAIN]
    if data.get("subscribers", 0) == 0 and (runtime := data.get("room")) is not None:
        runtime._observed_at = dt_util.utcnow().timestamp()
    data["subscribers"] = data.get("subscribers", 0) + 1
    active = True

    @callback
    def remove() -> None:
        nonlocal active
        if active:
            active = False
            data["subscribers"] = max(0, data["subscribers"] - 1)
            if data["subscribers"] == 0 and (runtime := data.get("room")) is not None:
                runtime._observe_until(dt_util.utcnow().timestamp())
                runtime._observed_at = None
                runtime.store.async_delay_save(runtime._storage_data, 1)

    return remove


class RoomRuntime(
    StorageMixin,
    LightingMixin,
    OnboardingMixin,
    EditingMixin,
    ResidentsMixin,
    SnapshotMixin,
    GrowthMixin,
    EnvironmentMixin,
    PerceptionMixin,
    RequestsMixin,
    NoticesMixin,
    RelationshipMixin,
    MemoryMixin,
):
    """Run one room independently of connected browsers."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Set up the room's storage and runtime handles."""
        self.hass = hass
        self.user_rhythm = [0.0] * 24
        self.rhythm_date = ""
        self._observed_at = None
        self.store: Store[dict[str, Any]] = Store(
            hass, STORAGE_VERSION, STORAGE_KEY, atomic_writes=True
        )
        self.onboarding = Onboarding()
        self.apartment = Apartment.starter()
        self.traces: list[dict[str, Any]] = []
        self.requests: list[dict[str, Any]] = []
        self.request_budget: dict[str, Any] = {
            "date": "",
            "used": {},
            "last_by_kind": {},
        }
        self.request_settings: dict[str, Any] = default_settings()
        self._desires_dirty = False
        self.notices: list[dict[str, Any]] = []
        self.notice_state: dict[str, Any] = {
            "forecast_date": None,
            "windows_open": [],
            "adapted": {},
        }
        self.household_prefs: dict[str, dict[str, Any]] = {}
        self._apply_contexts: list[str] = []
        self.last_seen: dict[str, float] = {}
        self._window_closed_at: dict[str, float] = {}
        self._forecast_checked_at = -1e12
        self._forecast_checking = False
        self._requests_checked_at: float | None = None
        self._world_dirty = False
        self.weather_entity_id: str | None = None
        self.lamp_room_id: str | None = None
        self.lamp_position: tuple[int, int] | None = None
        self.lamp_hidden: bool = False
        self.journal: list[dict[str, Any]] = []
        self.memories: list[dict[str, Any]] = []
        self._memory_observations: dict[str, dict[str, Any]] = {}
        # (resident, date:hour) pairs that already tried to tell a story this hour.
        self._story_tried: set[tuple[str, str]] = set()
        self.season_marker: str | None = None
        self.unlocks: set[str] = set()
        self._light_states: dict[str, str] = {}
        self._bound_entities: set[str] = set()
        self._toggling_entities: set[str] = set()
        self._watched_weather: str | None = None
        self._room_sensor_sources: SensorSources = {}
        self._area_sensor_sources: SensorSources = {}
        self._room_sensor_ids: set[str] = set()
        self._registry_listeners: list[Callable[[], None]] = []
        self._forecast_lock = asyncio.Lock()
        self._forecast_cache = None
        self._publish_timer: Callable[[], None] | None = None
        self._last_bound_publish = 0.0
        self.light = "unavailable"
        self._light_listener: Callable[[], None] | None = None
        self._timer: Callable[[], None] | None = None
        self._confirm_until = 0.0
        self._confirm_context: str | None = None
        self._command_running = False

    @callback
    def async_start(self) -> None:
        """Mirror the current light and start listening without synthesizing an event."""
        areas_matched = self._match_unlinked_room_areas()
        self._watch_light()
        self._registry_listeners = [
            self.hass.bus.async_listen(event_type, self._room_sensor_registry_changed)
            for event_type in (
                er.EVENT_ENTITY_REGISTRY_UPDATED,
                dr.EVENT_DEVICE_REGISTRY_UPDATED,
            )
        ]
        self._registry_listeners.append(
            self.hass.bus.async_listen(
                ar.EVENT_AREA_REGISTRY_UPDATED, self._room_area_registry_changed
            )
        )
        now = dt_util.utcnow().timestamp()
        if _subscribers(self.hass):
            self._observed_at = now
        self._advance_world(now)
        # Settle what changed while HomeLife was down, without asking anything new.
        self._update_requests(now, create=False)
        if self._onboarding_resume():
            self._changed(now)
            return
        if areas_matched:
            self._changed(now)
        else:
            self._schedule_and_publish(now)

    async def async_stop(self) -> None:
        """Stop receiving events and flush the room to disk."""
        for unsub in self._registry_listeners:
            unsub()
        self._registry_listeners.clear()
        if self._light_listener is not None:
            self._light_listener()
            self._light_listener = None
        if self._timer is not None:
            self._timer()
            self._timer = None
        if self._publish_timer is not None:
            self._publish_timer()
            self._publish_timer = None
        if self._observed_at is not None:
            self._observe_until(dt_util.utcnow().timestamp())
            self._observed_at = None
        await self.async_save()

    @callback
    def _room_area_registry_changed(self, _event) -> None:
        """Connect newly matched rooms and publish area names for linked rooms."""
        if self._match_unlinked_room_areas():
            self._watch_light()
            self._changed(dt_util.utcnow().timestamp())
        else:
            self._room_sensor_registry_changed(_event)
            self._throttle_publish()

    @callback
    def _room_sensor_registry_changed(self, _event) -> None:
        """Refresh watched sensors when HA changes room membership."""
        if not any(space.area_id for space in self.apartment.spaces.values()):
            return
        if self._find_sensor_sources() != (
            self._room_sensor_sources,
            self._area_sensor_sources,
        ):
            self._watch_light()
            self._throttle_publish()

    @callback
    def _tick(self, when: datetime) -> None:
        self._timer = None
        now = max(when.timestamp(), dt_util.utcnow().timestamp())
        if self._observed_at is not None:
            self._observe_until(now)
        previous_needs = {
            member.id: member.needs_updated_at
            for member in self.apartment.residents.values()
        }
        self._advance_world(now)
        self._update_requests(now)
        if _subscribers(self.hass):
            self.request_forecast_check(now)
        self._schedule_and_publish(now)
        if any(
            previous_needs.get(member.id) is None
            or int(member.needs_updated_at // STEP)
            > int(previous_needs[member.id] // STEP)
            for member in self.apartment.residents.values()
            if member.needs_updated_at is not None
        ):
            self.store.async_delay_save(self._storage_data, 1)

    @callback
    def _schedule_and_publish(self, now: float) -> None:
        self._refresh_notices(now)
        if self._timer is not None:
            self._timer()
            self._timer = None
        wake_at: float | None = None
        if self.apartment.residents:
            routine_wake = (int(now // STEP) + 1) * STEP
            movement_wake = (int(now // 55) + 1) * 55
            wake_at = min(routine_wake, movement_wake)
        interaction_times = [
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
        for member in self.apartment.residents.values():
            if member.reaction and member.reaction.get("until", 0) > now:
                wake_at = (
                    min(wake_at, member.reaction["until"])
                    if wake_at is not None
                    else member.reaction["until"]
                )
        for deadline in self._request_wake_times(now):
            wake_at = min(wake_at, deadline) if wake_at is not None else deadline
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
