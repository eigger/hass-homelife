"""Light binding, fixtures and the lights-out reaction to observed changes."""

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

from . import controls, cycles, device_reactions, media, safety, shade, water_heater
from .apartment import (
    CeilingLight,
)
from .appliances import VACUUM_ACTIONS, vacuum_actions
from .const import (
    ENTITY_LINK_DOMAINS,
    LIGHT_CONTROL_DOMAINS,
    READING_KINDS,
    ROOM_ID,
    SEAT_KINDS,
)
from .device_roles import LINK_DOMAINS, resolve
from .feelings import LIGHTS_OUT_SECONDS, lights_out_reaction
from .room_onboarding import OnboardingStep
from .room_perception import opening_is_open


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
    "color_temp_kelvin",
    "current_temperature",
    "temperature",
    "target_temp_low",
    "target_temp_high",
    "current_humidity",
    "hvac_action",
    "supported_features",
    "code_format",
    # What the fine controls show and accept.
    "supported_color_modes",
    "min_color_temp_kelvin",
    "max_color_temp_kelvin",
    "min_temp",
    "max_temp",
    "target_temp_step",
    "current_position",
    "volume_level",
    "percentage",
    "percentage_step",
    "humidity",
    "min_humidity",
    "max_humidity",
    "target_humidity_step",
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
    """Light binding, fixtures and the lights-out reaction to observed changes."""

    @callback
    def async_bind_object(
        self, target_type: str, target_id: str, entity_id: str | None
    ) -> None:
        """Link or unlink a Home Assistant entity or sensor to a diorama object."""
        if entity_id is not None:
            state = self.hass.states.get(entity_id)
            if state is None or state.domain not in ENTITY_LINK_DOMAINS:
                raise HomeAssistantError("invalid_entity")
            item = self.apartment.furniture.get(target_id)
            if state.domain == water_heater.HEATER_DOMAIN and not (
                target_type == "furniture" and item and item.kind in water_heater.KINDS
            ):
                raise HomeAssistantError("invalid_entity")
            if target_type == "shade" and not shade.accepts(state):
                raise HomeAssistantError("invalid_entity")
            # A curtain on a window is its shade, never its glass.
            if (
                target_type == "opening"
                and state.domain == "cover"
                and not shade.is_glass_cover(state)
            ):
                raise HomeAssistantError("invalid_entity")
            if target_type == "furniture" and (
                (item := self.apartment.furniture.get(target_id))
                and state.domain not in LINK_DOMAINS.get(item.kind, (state.domain,))
            ):
                raise HomeAssistantError("invalid_entity")
        self.apartment.set_binding(target_type, target_id, entity_id)
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    async def async_toggle_object(
        self,
        target_type: str,
        target_id: str,
        *,
        context: Context,
        confirmed_unlock: str | None = None,
        expected_state: str | None = None,
    ) -> None:
        """Toggle or actuate the Home Assistant entity linked to a diorama object."""
        entity_id = self.apartment.bindings.get(f"{target_type}:{target_id}")
        if not entity_id or self._display_only(target_type, target_id):
            raise HomeAssistantError("invalid_entity")
        state = self.hass.states.get(entity_id)
        if state is None or state.state in ("unavailable", "unknown"):
            raise HomeAssistantError("entity_unavailable")
        # The direction below comes from this same state, so a screen that showed
        # another one must not decide it.
        if expected_state is not None and expected_state != state.state:
            raise HomeAssistantError("state_changed")
        domain = state.domain
        if confirmed_unlock is not None and (
            confirmed_unlock != entity_id or domain != "lock" or state.state != "locked"
        ):
            raise HomeAssistantError("invalid_entity")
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
            if state.attributes.get("code_format") is not None:
                raise HomeAssistantError("lock_code_required")
            if state.state == "locked":
                if not confirmed_unlock:
                    raise HomeAssistantError("unlock_confirmation_required")
                service = "unlock"
            elif state.state == "unlocked":
                service = "lock"
            else:
                raise HomeAssistantError("entity_unavailable")
        else:
            raise HomeAssistantError("invalid_entity")
        await self._async_call_bound(domain, service, entity_id, context)

    async def async_control_vacuum(
        self, item_id: str, entity_id: str, action: str, *, context: Context
    ) -> None:
        """Start, pause or send home the vacuum the user sees linked to a furniture item."""
        if self._display_only("furniture", item_id):
            raise HomeAssistantError("invalid_entity")
        # The link may have changed since the user's screen was drawn.
        if self.apartment.bindings.get(f"furniture:{item_id}") != entity_id:
            raise HomeAssistantError("invalid_entity")
        state = self.hass.states.get(entity_id)
        if state is None or state.state in ("unavailable", "unknown"):
            raise HomeAssistantError("entity_unavailable")
        if action not in vacuum_actions(state):
            raise HomeAssistantError("unsupported_action")
        await self._async_call_bound(
            "vacuum", VACUUM_ACTIONS[action][0], entity_id, context
        )

    def _display_only(self, target_type: str, target_id: str) -> bool:
        """The energy and pet objects only show what their device says."""
        item = self.apartment.furniture.get(target_id)
        return bool(target_type == "furniture" and item and item.kind in LINK_DOMAINS)

    def _controlled_entity(self, target_type: str, target_id: str) -> str | None:
        """The entity behind a selected object, window or lamp."""
        if target_type == "lamp":
            return self.onboarding.light_id if target_id == "lamp" else None
        if target_type == "fixture":
            fixture = self.apartment.lights.get(target_id)
            return fixture.entity_id if fixture else None
        return self.apartment.bindings.get(f"{target_type}:{target_id}")

    def _object_controls(self, entity_id: str | None) -> dict:
        """What a snapshot adds for a linked object that has fine controls."""
        if not entity_id or self._onboarding_light(entity_id):
            return {}
        specs = controls.describe(
            self.hass.states.get(entity_id), self.hass.config.units.temperature_unit
        )
        if not specs:
            return {}
        return {"controls": specs, "link": controls.link_token(entity_id)}

    def _onboarding_light(self, entity_id: str) -> bool:
        """The first light is only switched until the tour is over."""
        return (
            entity_id == self.onboarding.light_id
            and self.onboarding.state != OnboardingStep.DONE
        )

    async def async_control_object(
        self,
        target_type: str,
        target_id: str,
        link: str,
        control: str,
        payload: dict,
        *,
        context: Context,
    ) -> None:
        """Do one fine control the user asked for on the device their screen showed."""
        entity_id = self._controlled_entity(target_type, target_id)
        if self._display_only(target_type, target_id):
            raise HomeAssistantError("unsupported_action")
        if not entity_id or controls.link_token(entity_id) != link:
            raise HomeAssistantError("binding_changed")
        state = self.hass.states.get(entity_id)
        if state is None or state.state in ("unavailable", "unknown"):
            raise HomeAssistantError("entity_unavailable")
        if self._onboarding_light(entity_id):
            raise HomeAssistantError("unsupported_action")
        domain, service, data = controls.plan(
            state, self.hass.config.units.temperature_unit, control, payload
        )
        if domain != "light":
            await self._async_call_bound(domain, service, entity_id, context, data)
            return
        # A light may also be a ceiling fixture, which is switched one at a time.
        if self._command_running:
            raise HomeAssistantError("light_busy")
        self._command_running = True
        try:
            await self._async_call_bound(domain, service, entity_id, context, data)
        finally:
            self._command_running = False

    async def _async_call_bound(
        self,
        domain: str,
        service: str,
        entity_id: str,
        context: Context,
        data: dict | None = None,
    ) -> None:
        """Call one action for a linked entity, one at a time per entity."""
        if entity_id in self._toggling_entities:
            raise HomeAssistantError("light_busy")
        self._toggling_entities.add(entity_id)
        try:
            await self.hass.services.async_call(
                domain,
                service,
                {"entity_id": entity_id, **(data or {})},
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
        light.entity_id, light.on = entity_id, False
        self.apartment.requestable.pop(f"light:{light_id}", None)
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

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
            now = dt_util.utcnow().timestamp()
            before = self._lit_rooms()
            readers = self._readers(now, before) if not turn_on else []
            fixture.on = turn_on
            self._react_to_lights_out(before, readers, now)
            self._changed(now)
            return
        if self._command_running:
            raise HomeAssistantError("light_busy")
        if self._fixture_state(fixture) not in (STATE_ON, STATE_OFF):
            raise HomeAssistantError("light_unavailable")
        if self._fixture_state(fixture) == (STATE_ON if turn_on else STATE_OFF):
            return
        if (
            entity_id == self.onboarding.light_id
            and self.onboarding.state != OnboardingStep.DONE
        ):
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

    def _furniture_light_sources(
        self, room_id: str | None = None
    ) -> list[tuple[str, str, str]]:
        """Return (room_id, entity_id, light_state) for furniture-bound lighting."""
        sources = []
        for piece in self.apartment.furniture.values():
            if room_id is not None and piece.room_id != room_id:
                continue
            if source := self._furniture_light(piece):
                sources.append((piece.room_id, *source))
        return sources

    def _furniture_light(self, piece) -> tuple[str, str] | None:
        """Resolve a light binding, including switches on lamp furniture."""
        entity_id = self.apartment.bindings.get(f"furniture:{piece.id}")
        if not entity_id:
            return None
        domain = entity_id.partition(".")[0]
        if domain == "light" or (
            domain == "switch" and piece.kind in safety.LAMP_FURNITURE
        ):
            return entity_id, _light_value(self.hass.states.get(entity_id))
        return None

    def _reading_lights(self, room_id, items):
        """Yield only switched-on lights with a position in this room."""
        if (
            self.light == STATE_ON
            and (lamp := self._placed_lamp())
            and lamp.room_id == room_id
        ):
            yield lamp
        for fixture in self.apartment.lights.values():
            if fixture.room_id == room_id and self._fixture_state(fixture) == STATE_ON:
                yield fixture
        for piece in items:
            if (source := self._furniture_light(piece)) and source[1] == STATE_ON:
                yield piece

    def _lit_rooms(self) -> set[str]:
        lit_rooms = set()
        if self.light == STATE_ON:
            lit_rooms.add(self.lamp_room_id or ROOM_ID)
        for fixture in self.apartment.lights.values():
            if self._fixture_state(fixture) == STATE_ON:
                lit_rooms.add(fixture.room_id)
        for r_id, _entity_id, value in self._furniture_light_sources():
            if value == STATE_ON:
                lit_rooms.add(r_id)
        return lit_rooms

    @callback
    def _watch_light(self) -> None:
        self._prune_requestable()
        if self._light_listener is not None:
            self._light_listener()
            self._light_listener = None
        light_entities = {
            fixture.entity_id for fixture in self.apartment.lights.values()
        }
        light_entities.add(self.onboarding.light_id)
        light_entities.discard(None)
        self._light_states = {
            entity_id: _light_value(self.hass.states.get(entity_id))
            for entity_id in light_entities
        }
        self._bell_edges = {
            key: edge
            for key, edge in self._bell_edges.items()
            if self.apartment.bindings.get(key) == edge[0]
        }
        self._roles = resolve(self.hass, self.apartment)
        self._refresh_media(dt_util.utcnow().timestamp())
        device_reactions.refresh(self)
        self._cycles = cycles.track(
            self.hass,
            self.apartment,
            self._roles,
            self._cycles,
            dt_util.utcnow().timestamp(),
        )
        self._index_plants(dt_util.utcnow().timestamp())
        self._index_memos()
        self._index_pet_devices()
        self._index_mower()
        self._index_energy(dt_util.utcnow().timestamp())
        self._bound_entities = set(self.apartment.bindings.values()) | {
            signal.entity_id
            for roles in self._roles.values()
            for signal in roles.values()
        }
        self._room_sensor_sources, self._area_sensor_sources = (
            self._find_sensor_sources()
        )
        self._room_sensor_ids = {
            entity_id
            for sources in self._area_sensor_sources.values()
            for entity_id in sources
        }
        self._motion_until = {
            key: until
            for key, until in self._motion_until.items()
            if key in self._room_sensor_ids
        }
        self._hazards_ready = True
        if self._update_hazards():
            self.store.async_delay_save(self._storage_data, 1)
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
        self.light = self._light_states.get(self.onboarding.light_id, "unavailable")
        watched = light_entities | self._bound_entities | self._room_sensor_ids
        if outside := self.request_settings.get("outdoor_pm25_entity"):
            watched = watched | {outside}
        if mower := self._mower_entity():
            watched = watched | {mower}
        if weather_entity:
            watched = watched | {weather_entity}
        if watched:
            self._light_listener = async_track_state_change_event(
                self.hass, watched, self._light_changed
            )

    def _refresh_media(self, now: float) -> None:
        """Keep the sessions of linked players; a new one starts only from playing."""
        sessions = {}
        for entity_id in self.apartment.bindings.values():
            if not entity_id.startswith("media_player."):
                continue
            session = self._media.get(entity_id) or media.observe(
                None, self.hass.states.get(entity_id), now
            )
            if session:
                sessions[entity_id] = session
        self._media = sessions

    @callback
    def _observe_media(self, entity_id: str, state: State | None, now: float) -> None:
        if not entity_id.startswith("media_player.") or (
            entity_id not in self.apartment.bindings.values()
        ):
            return
        session = media.observe(self._media.get(entity_id), state, now)
        if session is None:
            self._media.pop(entity_id, None)
            return
        self._media[entity_id] = session
        if session.until is not None:
            self._wake_by(session.until)

    def _readers(self, now: float, lit_rooms: set[str]) -> list[dict]:
        """Find readers under the given lighting."""
        return [
            item
            for item in self._advance_world(now, lit_rooms=lit_rooms)
            if item["activity"] == "read"
            and item["furniture_kind"] in (*READING_KINDS, "armchair")
            and item["current_room_id"] in lit_rooms
        ]

    @callback
    def _react_to_lights_out(
        self, before: set[str], readers: list[dict], now: float
    ) -> None:
        """Let each reader in a room that just went dark choose what to do."""
        dark = before - self._lit_rooms()
        for reader in readers:
            member = self.apartment.residents.get(reader["id"])
            if (
                member is None
                or reader["current_room_id"] not in dark
                or self._onboarding_pinned(member)
            ):
                continue
            room_id = reader["current_room_id"]
            seat = next(
                (
                    item
                    for item in sorted(
                        self.apartment.furniture.values(), key=lambda i: i.id
                    )
                    if item.room_id == room_id and item.kind in SEAT_KINDS
                ),
                None,
            )
            activity, location, reason = lights_out_reaction(
                member.energy, seat is not None
            )
            furniture_id = seat.id if location == "chair" else reader["furniture_id"]
            member.reaction = {
                "activity": activity,
                "furniture_id": furniture_id if activity == "read" else None,
                "room_id": room_id,
                "until": now + LIGHTS_OUT_SECONDS[activity],
            }
            member.planned_activity = activity
            self.traces = [
                trace for trace in self.traces if trace["resident_id"] != member.id
            ] + [
                {
                    "resident_id": member.id,
                    "prop": "book",
                    "location": location,
                    "furniture_id": furniture_id,
                    "reason": reason,
                    "at": now,
                }
            ]
            self._log_journal(
                now,
                resident_id=member.id,
                resident_name=member.name,
                room_id=room_id,
                event=reason,
                detail=location,
            )

    @callback
    def _observe_motion(self, entity_id, old, new, now):
        """Only an observed falling edge starts a five-minute hold."""
        if entity_id in self._room_sensor_ids and entity_id.startswith(
            "binary_sensor."
        ):
            if (
                not new
                or new.attributes.get("device_class") != "motion"
                or new.state != STATE_OFF
            ):
                self._motion_until.pop(entity_id, None)
            elif (
                old
                and old.state == STATE_ON
                and old.attributes.get("device_class") == "motion"
                and self.request_settings.get("room_occupancy")
            ):
                self._motion_until[entity_id] = now + 300

    @callback
    def _light_changed(self, event: Event[EventStateChangedData]) -> None:
        entity_id = event.data["entity_id"]
        now = event.time_fired.timestamp()
        self._observe_motion(
            entity_id, event.data["old_state"], event.data["new_state"], now
        )
        self._observe_air(
            entity_id, event.data["old_state"], event.data["new_state"], now
        )
        self._observe_moisture(
            entity_id, event.data["old_state"], event.data["new_state"], now
        )
        self._observe_media(entity_id, event.data["new_state"], now)
        self._observe_memos(
            entity_id, event.data["old_state"], event.data["new_state"], now
        )
        self._observe_pet_devices(
            entity_id, event.data["old_state"], event.data["new_state"], now
        )
        device_reactions.changed(self, event)
        power_timer = cycles.changed(self, event)
        if entity_id.startswith("binary_sensor.") and entity_id in self._bound_entities:
            old, new = event.data["old_state"], event.data["new_state"]
            for key, bound in self.apartment.bindings.items():
                item = self.apartment.furniture.get(key.removeprefix("furniture:"))
                if bound != entity_id or not item or item.kind != "doorbell":
                    continue
                if not new or new.state != STATE_ON:
                    self._bell_edges.pop(key, None)
                elif old and old.state == STATE_OFF:
                    self._bell_edges[key] = (entity_id, new.last_changed.timestamp())
        if entity_id not in self._light_states:
            old, new = event.data["old_state"], event.data["new_state"]
            # Of a mower only its activity is read: an attribute alone says nothing.
            if (
                (
                    entity_id == self._mower_entity()
                    and (old and old.state) != (new and new.state)
                )
                or entity_id
                in (
                    self._watched_weather,
                    self.request_settings.get("outdoor_pm25_entity"),
                )
                or (
                    (
                        entity_id in self._bound_entities
                        or entity_id in self._room_sensor_ids
                    )
                    and _bound_state_changed(
                        event.data["old_state"], event.data["new_state"]
                    )
                )
            ):
                old, new = event.data["old_state"], event.data["new_state"]
                if entity_id == self._mower_entity():
                    self._dismiss_visit_if_mowing(now)
                if (
                    old
                    and new
                    and old.state in ("closed", STATE_OFF)
                    and (
                        new.domain != "cover"
                        or new.attributes.get("device_class") in (None, "window")
                    )
                    and opening_is_open(old) is False
                    and opening_is_open(new) is True
                ):
                    self._window_opened(entity_id, now, f"{entity_id}:{now}")
                if (
                    self._energy_moved(entity_id, now) is False
                    and entity_id != self._watched_weather
                ):
                    return  # A power reading too small to move anything.
                self._observe_household_setpoint(event)
                self._refresh_notices(event.time_fired.timestamp())
                self._requests_state_changed(event.time_fired.timestamp())
                if power_timer:
                    # Even with no viewers, a constant wattage has no later event.
                    self._schedule_and_publish(now)
                else:
                    self._throttle_publish()
            return
        old = _light_value(event.data["old_state"])
        new = _light_value(event.data["new_state"])
        previous = self._light_states[entity_id]
        before = self._lit_rooms()
        # Only an observed on-to-off change is a lights-out; look before it lands.
        lights_out = previous == old == STATE_ON and new == STATE_OFF
        readers = self._readers(now, before) if lights_out else []
        self._light_states[entity_id] = new
        if entity_id == self.onboarding.light_id:
            self.light = new
            self._update_onboarding(event, previous, old, new, now)
        self._react_to_lights_out(before, readers, now)
        self._requests_state_changed(now)
        self._changed(now)
