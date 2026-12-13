"""Home Assistant lifecycle, storage and device input for the room."""

from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, datetime
from typing import Any

from homeassistant.components.light import DOMAIN as LIGHT_DOMAIN
from homeassistant.const import SERVICE_TURN_OFF, SERVICE_TURN_ON, STATE_OFF, STATE_ON
from homeassistant.core import (
    Context,
    Event,
    EventStateChangedData,
    HomeAssistant,
    State,
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import (
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .apartment import ROOM_SIZES, Apartment, CeilingLight
from .const import DOMAIN, SIGNAL_ROOM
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

STORAGE_VERSION = 2
CONFIRM_SECONDS = 30


def _light_value(state: State | None) -> str:
    if state and state.state in (STATE_ON, STATE_OFF):
        return state.state
    return "unavailable"


class ApartmentStore(Store[dict[str, Any]]):
    """Keep legacy bedroom data while adding the starter apartment."""

    async def _async_migrate_func(self, old_major_version, old_minor_version, old_data):
        if old_major_version == 1:
            return {**old_data, "apartment": Apartment.starter().dump()}
        return await super()._async_migrate_func(
            old_major_version, old_minor_version, old_data
        )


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
        self._light_states: dict[str, str] = {}
        self.light = "unavailable"
        self._light_listener: Callable[[], None] | None = None
        self._timer: Callable[[], None] | None = None
        self._confirm_until = 0.0
        self._confirm_context: str | None = None
        self._command_running = False

    async def async_load(self) -> None:
        """Restore the saved world with its simulation clock paused during downtime."""
        now = dt_util.utcnow().timestamp()
        if saved := await self.store.async_load():
            self.apartment = Apartment.restore(saved["apartment"])
            resident = Resident(**saved["resident"])
            resident.activity = Activity(resident.activity)
            downtime = max(0, now - saved["saved_at"])
            resident.updated_at += downtime
            if resident.due_at is not None:
                resident.due_at += downtime
            self.room = Room(
                light_id=saved["light_id"],
                tutorial=Tutorial(saved["tutorial"]),
                chair_spot=saved["chair_spot"],
                resident=resident,
                trace=Trace(**saved["trace"]) if saved["trace"] else None,
            )
        else:
            self.room.resident.updated_at = now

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
        await self.async_save()

    async def async_save(self, _event: Event | None = None) -> None:
        """Flush the current room, including its simulation clock."""
        await self.store.async_save(self._storage_data())

    @callback
    def async_bind(self, entity_id: str) -> None:
        """Select one existing light and start a fresh tutorial for that binding."""
        state = self.hass.states.get(entity_id)
        if state is None or state.domain != LIGHT_DOMAIN:
            raise HomeAssistantError("invalid_light")
        if self._command_running:
            raise HomeAssistantError("light_busy")
        if self.room.light_id == entity_id:
            return
        self.room.light_id = entity_id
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
            await self.hass.services.async_call(
                LIGHT_DOMAIN,
                SERVICE_TURN_ON if turn_on else SERVICE_TURN_OFF,
                {"entity_id": self.room.light_id},
                blocking=True,
                context=context,
            )
        except BaseException:
            if verify_on:
                self._confirm_until = 0
                self._confirm_context = None
            raise
        finally:
            self._command_running = False

    @callback
    def async_move_chair(self, spot: str) -> None:
        """Place the chair in a reachable, unoccupied part of the room."""
        if not self._bedroom_ready():
            raise HomeAssistantError("tutorial_incomplete")
        if spot != self.room.chair_spot:
            self.room.chair_spot = spot
            self._changed(dt_util.utcnow().timestamp())

    @callback
    def snapshot(self, now: float) -> dict[str, Any]:
        """Read the authoritative room for both camera views."""
        room = self.room
        resident = room.resident
        state = self.hass.states.get(room.light_id) if room.light_id else None
        return {
            "id": ROOM_ID,
            "apartment": self._apartment_snapshot(),
            "lamp": {
                "id": "lamp",
                "entity_id": room.light_id,
                "name": state.name if state else room.light_id,
                "state": self.light,
            },
            "tutorial": room.tutorial,
            "bedroom_ready": self._bedroom_ready(),
            "chair": {
                "id": "chair",
                "spot": room.chair_spot,
                "position": CHAIR_SPOTS[room.chair_spot],
                "spots": CHAIR_SPOTS,
            },
            "resident": {
                "id": RESIDENT_ID,
                "activity": resident.activity,
                "sleepy": resident.fatigue_at(now) >= SLEEPY,
                "position": room.position(),
            },
            "book": {
                "id": "book",
                "position": room.book_position(),
                "trace": asdict(room.trace) if room.trace else None,
            },
        }

    @callback
    def async_add_space(self, anchor_id: str, kind: str, side: str) -> str:
        """Insert a connected room."""
        room_id = self.apartment.add_space(anchor_id, kind, side)
        self._changed(dt_util.utcnow().timestamp())
        return room_id

    @callback
    def async_rename_space(self, room_id: str, name: str) -> None:
        """Rename a room and notify subscribers."""
        self.apartment.rename_space(room_id, name)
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
        self, light_id: str, x: int, y: int, expected: tuple[int, int] | None = None
    ) -> None:
        """Move a ceiling light unless its position changed while editing."""
        light = self.apartment.get_light(light_id)
        if expected is not None and (light.x, light.y) != expected:
            raise HomeAssistantError("fixture_moved")
        light.x, light.y = x, y
        self._changed(dt_util.utcnow().timestamp())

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
    def _validate_fixture_binding(self, room_id: str, entity_id: str) -> None:
        """Check a real light before mutating a fixture or creating one."""
        state = self.hass.states.get(entity_id)
        if state is None or state.domain != LIGHT_DOMAIN:
            raise HomeAssistantError("invalid_light")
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
            await self.hass.services.async_call(
                LIGHT_DOMAIN,
                SERVICE_TURN_ON if turn_on else SERVICE_TURN_OFF,
                {"entity_id": entity_id},
                blocking=True,
                context=context,
            )
        finally:
            self._command_running = False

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

    @callback
    def _apartment_snapshot(self) -> dict:
        data = self.apartment.dump()
        data["room_sizes"] = ROOM_SIZES
        lit_rooms = {ROOM_ID} if self.light == STATE_ON else set()
        for item in data["lights"]:
            fixture = self.apartment.lights[item["id"]]
            state = self._fixture_state(fixture)
            if state == STATE_ON:
                lit_rooms.add(fixture.room_id)
            entity = (
                self.hass.states.get(fixture.entity_id) if fixture.entity_id else None
            )
            brightness = entity.attributes.get("brightness") if entity else None
            rgb = entity.attributes.get("rgb_color") if entity else None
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
        return data

    @callback
    def _watch_light(self) -> None:
        if self._light_listener is not None:
            self._light_listener()
            self._light_listener = None
        entities = {fixture.entity_id for fixture in self.apartment.lights.values()}
        entities.add(self.room.light_id)
        entities.discard(None)
        self._light_states = {
            entity_id: _light_value(self.hass.states.get(entity_id))
            for entity_id in entities
        }
        self.light = self._light_states.get(self.room.light_id, "unavailable")
        if entities:
            self._light_listener = async_track_state_change_event(
                self.hass, entities, self._light_changed
            )

    @callback
    def _update_bedroom(self, previous: bool, now: float, *, lights_out: bool) -> None:
        if not self._bedroom_ready():
            return
        self.room.advance(now, lamp_on=previous)
        lit = self._bedroom_lit()
        if previous and not lit and lights_out:
            self.room.lights_out(now)
        elif not previous and lit:
            self.room.light_on(now)

    @callback
    def _light_changed(self, event: Event[EventStateChangedData]) -> None:
        entity_id = event.data["entity_id"]
        if entity_id not in self._light_states:
            return
        bedroom_was_lit = self._bedroom_lit()
        old = _light_value(event.data["old_state"])
        new = _light_value(event.data["new_state"])
        previous = self._light_states[entity_id]
        self._light_states[entity_id] = new
        now = event.time_fired.timestamp()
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
        self.room.advance(now, lamp_on=self._bedroom_lit())
        self._changed(now)

    @callback
    def _schedule_and_publish(self, now: float) -> None:
        if self._timer is not None:
            self._timer()
            self._timer = None
        resident = self.room.resident
        wake_at = resident.due_at
        if wake_at is not None:
            if resident.activity == Activity.DESK and resident.fatigue_at(now) < SLEEPY:
                sleepy_at = (
                    now + (SLEEPY - resident.fatigue_at(now)) / FATIGUE_PER_SECOND
                )
                wake_at = min(wake_at, sleepy_at + 0.001)
            self._timer = async_track_point_in_utc_time(
                self.hass, self._tick, datetime.fromtimestamp(wake_at, UTC)
            )
        async_dispatcher_send(self.hass, SIGNAL_ROOM, self.snapshot(now))

    @callback
    def _changed(self, now: float) -> None:
        self.store.async_delay_save(self._storage_data, 1)
        self._schedule_and_publish(now)

    @callback
    def _storage_data(self) -> dict[str, Any]:
        return {
            "saved_at": dt_util.utcnow().timestamp(),
            "apartment": self.apartment.dump(),
            **asdict(self.room),
        }
