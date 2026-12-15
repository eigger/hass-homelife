"""Light binding, fixtures and the tutorial driven by light changes."""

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
    State,
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import (
    async_track_state_change_event,
)
from homeassistant.util import dt as dt_util

from .apartment import (
    CeilingLight,
)
from .const import (
    ENTITY_LINK_DOMAINS,
    LIGHT_CONTROL_DOMAINS,
)
from .simulation import (
    RESIDENT_ID,
    ROOM_ID,
    Activity,
    Tutorial,
)

CONFIRM_SECONDS = 30


def _light_value(state: State | None) -> str:
    if (
        state
        and state.domain in LIGHT_CONTROL_DOMAINS
        and state.state in (STATE_ON, STATE_OFF)
    ):
        return state.state
    return "unavailable"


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


class LightingMixin:
    """Light binding, fixtures and the tutorial driven by light changes."""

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
        if entity_id in self._toggling_entities:
            raise HomeAssistantError("light_busy")
        self._toggling_entities.add(entity_id)
        try:
            await self.hass.services.async_call(
                domain,
                service,
                {"entity_id": entity_id},
                blocking=True,
                context=context,
            )
        finally:
            self._toggling_entities.discard(entity_id)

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

    def _lit_rooms(self) -> set[str]:
        lit_rooms = set()
        if self.light == STATE_ON:
            lit_rooms.add(self.lamp_room_id or ROOM_ID)
        for fixture in self.apartment.lights.values():
            if self._fixture_state(fixture) == STATE_ON:
                lit_rooms.add(fixture.room_id)
        return lit_rooms

    def _bedroom_lit(self) -> bool:
        return (
            self.light == STATE_ON and (self.lamp_room_id or ROOM_ID) == ROOM_ID
        ) or any(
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
        self._room_sensor_sources, self._area_sensor_sources = (
            self._find_sensor_sources()
        )
        self._room_sensor_ids = {
            entity_id
            for sources in self._area_sensor_sources.values()
            for entity_id in sources
        }
        weather_entity = getattr(self, "weather_entity_id", None)
        if weather_entity is None:
            candidates = sorted(
                self.hass.states.async_all("weather"),
                key=lambda st: st.entity_id,
            )
            weather_entity = next(
                (
                    st.entity_id
                    for st in candidates
                    if st.state not in ("unknown", "unavailable", "")
                ),
                candidates[0].entity_id if candidates else None,
            )
        self._watched_weather = weather_entity
        self.light = self._light_states.get(self.room.light_id, "unavailable")
        watched = light_entities | self._bound_entities | self._room_sensor_ids
        if weather_entity:
            watched = watched | {weather_entity}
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
            if entity_id == self._watched_weather or (
                (
                    entity_id in self._bound_entities
                    or entity_id in self._room_sensor_ids
                )
                and _bound_state_changed(
                    event.data["old_state"], event.data["new_state"]
                )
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
