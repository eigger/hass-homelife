"""Home Assistant lifecycle, storage and device input for the room."""

import asyncio
import logging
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
    TrackStates,
    async_call_later,
    async_track_point_in_utc_time,
    async_track_state_change_filtered,
)
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from . import feelings, outings, sofa_ball
from .air import AirMixin
from .const import (
    DOMAIN,
    MOVEMENT_SECONDS,
    PET_KINDS,
    ROOM_ID,
    SIGNAL_ROOM,
    WorldPreset,
)
from .conversations import ConversationTurn
from .device_roles import resolve
from .diagnostic_clone import DebugClones
from .diagnostic_world import Observation, observe
from .energy import EnergyMixin
from .family import FamilyMixin
from .hazards import HazardsMixin
from .looks import LooksMixin
from .memo import MemoMixin
from .mower import MowerMixin
from .nest import NestMixin
from .outings import OutingMixin
from .paper import paper_candidate
from .pet_devices import PetDeviceMixin
from .plants import PlantsMixin
from .room_editing import EditingMixin
from .room_environment import RAIN_CONDITIONS, EnvironmentMixin, SensorSources
from .room_growth import GrowthMixin
from .room_lighting import LightingMixin
from .room_memories import MemoryMixin
from .room_notices import NoticesMixin
from .room_onboarding import OnboardingMixin
from .room_perception import SUN_ENTITY_ID, PerceptionMixin
from .room_relationship import RelationshipMixin
from .room_requests import RequestsMixin
from .room_residents import INTERACTION_COOLDOWN, ResidentsMixin
from .room_snapshot import SnapshotMixin
from .room_storage import STORAGE_KEY, STORAGE_VERSION, StorageMixin
from .routine import STEP, next_routine_wake
from .signals import DOORBELL_WINDOW, parse_timestamp
from .sunbathe import SunbatheMixin
from .visitors import STRAY, VisitorsMixin
from .water_heater import WaterHeaterMixin
from .world_events import HALF_HOUR, Opportunity

_LOGGER = logging.getLogger(__name__)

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
    FamilyMixin,
    OutingMixin,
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
    HazardsMixin,
    PlantsMixin,
    AirMixin,
    MemoMixin,
    EnergyMixin,
    PetDeviceMixin,
    MowerMixin,
    VisitorsMixin,
    NestMixin,
    SunbatheMixin,
    WaterHeaterMixin,
    LooksMixin,
    RelationshipMixin,
    MemoryMixin,
):
    """Run one room independently of connected browsers."""

    def __init__(
        self, hass: HomeAssistant, preset: WorldPreset = WorldPreset.TUTORIAL
    ) -> None:
        """Set up the room's storage and runtime handles."""
        self.hass = hass
        self.diagnostics_enabled = False
        self.proposal = None
        self.next_preview = None
        self.debug_clones = DebugClones()
        self.observation: Observation | None = None
        self.initial_preset = preset
        self._observed_at = None
        self.store: Store[dict[str, Any]] = Store(
            hass, STORAGE_VERSION, STORAGE_KEY, atomic_writes=True
        )
        self._initialize_world(preset)
        self._forecast_checking = False
        self._forecast_task: asyncio.Task[None] | None = None
        self._stopped = False
        self._resetting_world = False
        self._light_states: dict[str, str] = {}
        self._bound_entities: set[str] = set()
        self._toggling_entities: set[str] = set()
        self._watched_weather: str | None = None
        self._room_sensor_sources: SensorSources = {}
        self._area_sensor_sources: SensorSources = {}
        self._room_sensor_ids: set[str] = set()
        self._registry_listeners: list[Callable[[], None]] = []
        self._forecast_lock = asyncio.Lock()
        self._publish_timer: Callable[[], None] | None = None
        self._last_bound_publish = 0.0
        self.light = "unavailable"
        self._welcome_listener: Callable[[], None] | None = None
        self._family_listener: Callable[[], None] | None = None
        self._light_listener: Callable[[], None] | None = None
        self._timer: Callable[[], None] | None = None
        self._wake_at = 0.0  # when the pending timer fires
        self._command_running = False

    @callback
    def async_start(self) -> None:
        """Mirror the current light and start listening without synthesizing an event."""
        self._watch_welcome()
        self._watch_family()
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
        sky = async_track_state_change_filtered(
            self.hass,
            TrackStates(False, {SUN_ENTITY_ID}, {"weather"}),
            self._sky_changed,
        )
        self._registry_listeners.append(sky.async_remove)
        self._observe_sky(now, self._weather_state())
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
        self._stopped = True
        self._clear_live_photo()
        self._stop_welcome()
        self._stop_family()
        self.diagnostics_enabled = False
        self.proposal = None
        self.debug_clones.clear()
        self.decision_history.clear()
        self.observation = None
        if self._forecast_task is not None:
            self._forecast_task.cancel()
            self._forecast_task = None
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
        if resolve(self.hass, self.apartment) != self._roles:
            self._watch_light()
            self._throttle_publish()
        if not any(space.area_id for space in self.apartment.spaces.values()):
            return
        # A vacuum's own map was matched to other areas: the rooms it cleans change with it.
        if (
            _event.data.get("action") == "update"
            and "options" in _event.data.get("changes", ())
            and _event.data.get("entity_id") in self.apartment.bindings.values()
        ):
            self._throttle_publish()
        if self._find_sensor_sources() != (
            self._room_sensor_sources,
            self._area_sensor_sources,
        ):
            self._watch_light()
            self._throttle_publish()

    def _event_opportunities(self, now: float) -> list[Opportunity] | None:
        """Apartment validation reserves shared wall cells for doors only."""
        if not self.events.timed_due(now):
            return None
        sites = []
        if (
            10 <= dt_util.as_local(datetime.fromtimestamp(now, UTC)).hour < 18
            and self.events.cooldowns.get("parcel", 0) <= now
            and not any(s.kind != "rainbow" for s in self.events.active)
        ):
            self._planned(now)
            if self._plan and (parcel := self._plan[2]):
                room, box = parcel
                sites.append(Opportunity("parcel", room, room, box))
        if self._bad_weather():
            return sites
        return sites + [
            Opportunity("bird", op.room_id, op.id)
            for op in self.apartment.openings.values()
            if op.kind == "window"
        ]

    def _bad_weather(self) -> bool:
        return self._weather_condition() in (
            *feelings.WET_WEATHER,
            "lightning",
            "windy",
            "windy-variant",
            "exceptional",
        )

    @callback
    def _sky_changed(self, event):
        """Only live reports from the selected source can complete a rain edge."""
        entity = event.data["entity_id"]
        state = self._weather_state()
        source = state.entity_id if state else None
        if self._rain_observation and self._rain_observation[0] != source:
            self._rain_observation = None
        if entity != source:
            # The automatic selection can fall back to an already rainy source.
            self._observe_sky(event.time_fired.timestamp(), state, check_only=True)
        else:
            self._observe_sky(event.time_fired.timestamp(), event.data["new_state"])

    def _observe_sky(self, now, state, *, check_only=False):
        sun = self.hass.states.get(SUN_ENTITY_ID)
        daylight = sun is not None and sun.state == "above_horizon"
        condition = state.state if state else None
        wet = condition in RAIN_CONDITIONS
        if (wet or not daylight) and self.events.fade_rainbow(now):
            self._changed(now)
        if check_only:
            return
        previous = self._rain_observation
        self._rain_observation = None
        if not state:
            return
        observed = state.last_updated.timestamp()
        if wet:
            self._rain_observation = (state.entity_id, observed)
            return
        if not (
            previous
            and previous[0] == state.entity_id
            and 0 < observed - previous[1] <= HALF_HOUR
            and daylight
            and condition in ("sunny", "partlycloudy")
            and self.apartment.spaces
        ):
            return
        self._advance_events(now)
        sites = self._event_opportunities(now) or []
        sites.append(
            Opportunity(
                "rainbow",
                ROOM_ID,
                ROOM_ID,
                signal=f"{state.entity_id}:{observed}",
                observed=observed,
            )
        )
        self.events.offer(self.apartment, self.world_id, now, sites)
        self._changed(now)

    def _window_opened(self, entity_id, observed, signal):
        now = max(observed, dt_util.utcnow().timestamp())
        if now - observed >= 300 or self._stopped:
            return
        rooms = sorted(
            room
            for room, items in self._bound_by_room().items()
            if ("opening", "window", entity_id) in items
        )
        if not rooms:
            return
        self._advance_events(now)
        plans = self._planned(now)
        sites = self._event_opportunities(now) or []
        for room in rooms:
            site = paper_candidate(self.apartment, room, self._placed_lamp(), plans)
            if site:
                desk, note = site
                break
        else:
            desk, note = "", (0, 0)
        sites.append(Opportunity("paper", room, desk, note, signal, observed))
        self.events.offer(self.apartment, self.world_id, now, sites)
        self._changed(now)

    def _advance_events(self, now: float) -> None:
        """Settle expired scenes without inventing actions during downtime."""
        for scene in self.events.advance(self.apartment, now, lamp=self._placed_lamp()):
            if scene.kind in ("paper", "rainbow", "ball"):
                continue
            witness = next(
                (
                    self.apartment.residents[who]
                    for who in scene.witnesses
                    if who in self.apartment.residents
                ),
                None,
            )
            if witness is None or any(
                row.get("detail") == scene.id for row in self.journal
            ):
                continue
            self._log_journal(
                min(now, scene.ends),
                resident_id=witness.id,
                resident_name=witness.name,
                room_id=scene.room,
                event=f"resident_saw_{scene.kind}",
                detail=scene.id,
            )

    def _ball_opportunities(self, now, plans):
        """Only consecutive server plans can establish the end of real play."""
        home = self.apartment
        slot = int(now // MOVEMENT_SECONDS)
        current = {plan["id"]: plan for plan in plans}
        playing = {}
        for plan in plans:
            if plan.get("ball_step") in ("roll", "chase", "fetch"):
                ball = home.furniture[plan["furniture_id"]]
                playing[ball.id] = (
                    slot,
                    plan["id"],
                    plan["ball_step"],
                    ball.room_id,
                    ball.x,
                    ball.y,
                )
        previous, self._last_ball_plays = self._last_ball_plays, playing
        for scene in self.events.active.copy():
            if (
                scene.kind == "ball"
                and current.get(scene.ball["pet"], {}).get("current_room_id")
                != scene.room
            ):
                self.events.active.remove(scene)
        sites = []
        for target, (before, who, step, room, x, y) in previous.items():
            ball = home.furniture.get(target)
            pet = current.get(who)
            if (
                target in playing
                or (
                    self._throw
                    and now < self._throw["ends"]
                    and (target == self._throw["target"] or who == self._throw["pet"])
                )
                or step == "chase"
                or not 0 <= slot - before <= 1
                or not ball
                or (ball.room_id, ball.x, ball.y) != (room, x, y)
                or not pet
                or home.residents[who].kind not in PET_KINDS
                or pet["current_room_id"] != room
                or pet.get("ball_step")
                or self._onboarding_pinned(home.residents[who])
            ):
                continue
            site = sofa_ball.candidate(home, ball, pet, plans, self._placed_lamp())
            if site:
                edge, data = site
                sites.append(
                    Opportunity(
                        "ball", room, target, edge, f"{before}:{who}", now, data
                    )
                )
        return sites

    def _confirm_rainbow(self, now, plans):
        """Observe existing window plans without assigning a role or moving anyone."""
        for scene in self.events.active:
            if not (
                scene.kind == "rainbow"
                and scene.phase == "active"
                and scene.transition <= now < scene.ends
            ):
                continue
            for plan in plans:
                who = plan["id"]
                window = self.apartment.openings.get(plan.get("opening_id"))
                if (
                    who in scene.witnesses
                    or plan.get("activity") != "window"
                    or not window
                    or window.room_id != plan["current_room_id"]
                    or plan.get("event_id")
                    or plan.get("coping")
                    or plan.get("player", {}).get("reaction")
                    or plan.get("social_peer_id")
                    or plan.get("ball_partner_id")
                ):
                    continue
                if not scene.witnesses and not any(
                    row.get("detail") == scene.id for row in self.journal
                ):
                    self._log_journal(
                        now,
                        resident_id=who,
                        resident_name=self.apartment.residents[who].name,
                        room_id=window.room_id,
                        event="resident_saw_rainbow",
                        detail=scene.id,
                    )
                self.events.witness(scene, who, now)

    @callback
    def _tick(self, when: datetime) -> None:
        self._timer = None
        if self._stopped:
            return
        now = max(when.timestamp(), dt_util.utcnow().timestamp())
        for cycle in self._cycles.values():
            cycle.advance(now)
        if self._observed_at is not None:
            self._observe_until(now)
        previous_needs = {
            member.id: member.needs_updated_at
            for member in self.apartment.residents.values()
        }
        # Publishing a snapshot also evaluates routines. Only the server tick
        # admits opportunities and confirms reactions.
        before = self.events.dump()
        previous_talk = self.conversations.dump()
        self._advance_events(now)
        if self._welcome.pending is not None and self._welcome.pending <= now:
            source = self.hass.states.get(self.request_settings["presence_entity"])
            self._welcome.confirm(now, self._welcome.read(source))
        turn = ConversationTurn()
        # Diagnostic decisions are timestamped and retained across ticks.
        decisions = (
            {} if self.diagnostics_enabled and not self._welcome.active(now) else None
        )
        plans = self._advance_world(
            now, conversation_turn=turn, event_tick=True, decisions=decisions
        )
        self._welcome.lock(plans, now)
        balls = self._ball_opportunities(now, plans)
        sites = self._event_opportunities(now)
        if balls:
            sites = balls + (sites or [])
        if sites is not None and self._stray_may_come():
            sites = sites + [
                Opportunity(STRAY, window.room_id, window.id)
                for window in self._stray_windows(plans)
            ]
        if sites is not None:
            sites = sites + self._nest_sites(plans, now)
        if sites is not None:  # An empty draw still consumes its half hour.
            self.events.offer(self.apartment, self.world_id, now, sites)
        if self.events.active:
            eligible = [
                plan
                for plan in plans
                if not self._onboarding_pinned(self.apartment.residents[plan["id"]])
            ]
            self._confirm_rainbow(now, eligible)
            pickups = self.events.confirm(now, eligible)
            for scene in pickups:
                actor = self.apartment.residents[scene.roles["lead"]]
                if scene.kind == "ball":
                    self._remember(
                        actor,
                        "ball_help",
                        now,
                        scene.room,
                        partner=scene.ball["pet"],
                        detail=scene.id,
                    )
                    continue
                self._log_journal(
                    now,
                    resident_id=actor.id,
                    resident_name=actor.name,
                    room_id=scene.room,
                    event="resident_picked_paper",
                    detail=scene.id,
                )
        self._tend_nest(now)
        self._dismiss_visit_if_mowing(now)
        self._watch_visitor(plans, now)
        self._watch_nest(plans, now)
        self.conversations.tick(
            self.apartment, self.events, plans, self._plan[1], now, turn.offered
        )
        self._update_requests(now)
        yard_views = self._yard_views(now)
        yard_changed = self._record_yard_visits(yard_views, now)
        if self.diagnostics_enabled:
            self.proposal = None
            self.debug_clones.prune(when)
            try:
                self.observation = (
                    observe(self, now, plans + yard_views, decisions)
                    if decisions is not None
                    else None
                )
            except KeyError, TypeError, ValueError, OverflowError:
                # Optional historical data must never interrupt the world clock.
                self.observation = None
                _LOGGER.warning("Skipped invalid HomeLife diagnostic observation")
        if _subscribers(self.hass):
            self.request_forecast_check(now)
        self._schedule_and_publish(now)
        if (
            yard_changed
            or previous_talk != self.conversations.dump()
            or before != self.events.dump()
            or any(
                previous_needs.get(member.id) is None
                or int(member.needs_updated_at // STEP)
                > int(previous_needs[member.id] // STEP)
                for member in self.apartment.residents.values()
                if member.needs_updated_at is not None
            )
        ):
            self.store.async_delay_save(self._storage_data, 1)

    @callback
    def _schedule_and_publish(self, now: float) -> None:
        if self._stopped:
            return
        self._refresh_notices(now)
        if self._timer is not None:
            self._timer()
            self._timer = None
        wake_at: float | None = None
        if self.apartment.residents:
            wake_at = next_routine_wake(now)
        if self._throw and self._throw["ends"] > now:
            deadline = self._throw["ends"]
            wake_at = min(wake_at, deadline) if wake_at else deadline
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
        talk = self.conversations.active
        if talk:
            deadline = max(now, talk.deadline)
            wake_at = min(wake_at, deadline) if wake_at else deadline
        for key, entity_id in self.apartment.bindings.items():
            item = self.apartment.furniture.get(key.removeprefix("furniture:"))
            if item and item.kind == "doorbell":
                state = self.hass.states.get(entity_id)
                if self._ringing(key, state, now):
                    stamp = (
                        parse_timestamp(state.state)
                        if state.domain == "event"
                        else state.last_changed.timestamp()
                    )
                    deadline = stamp + DOORBELL_WINDOW + 1
                    wake_at = min(wake_at, deadline) if wake_at else deadline
        for deadline in (
            *self._plant_deadlines(now),
            *self._air_deadlines(now),
            *self._memo_deadlines(now),
            *self._energy_deadlines(now),
            *self._pet_device_deadlines(now),
            *self._mower_deadlines(now),
            *self._visitor_deadlines(now),
            *self._nest_deadlines(now),
            *self._snack_deadlines(now),
        ):
            if deadline > now:
                wake_at = min(wake_at, deadline) if wake_at else deadline
        for look in self._looks.values():
            if (deadline := look["until"]) > now:
                wake_at = min(wake_at, deadline) if wake_at else deadline
        if (deadline := self._welcome.deadline) is not None:
            wake_at = (
                min(wake_at, max(now, deadline)) if wake_at else max(now, deadline)
            )
        # A paused or between-tracks media scene ends on time.
        for session in self._media.values():
            if session.until is not None and session.until > now:
                wake_at = min(wake_at, session.until) if wake_at else session.until
        for edge in self._device_edges.values():
            if edge.action and edge.until > now:
                deadline = edge.since if edge.since > now else edge.until
                wake_at = min(wake_at, deadline) if wake_at else deadline
        for member in self.apartment.residents.values():
            for deadline in outings.deadlines(member, now):
                wake_at = min(wake_at, deadline) if wake_at else deadline
        for cycle in self._cycles.values():
            for deadline in cycle.deadlines(now):
                wake_at = min(wake_at, deadline) if wake_at is not None else deadline
        for deadline in (*self._request_wake_times(now), *self.events.deadlines(now)):
            wake_at = min(wake_at, deadline) if wake_at is not None else deadline
        # Refresh the local date even in homes without additional residents.
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        tomorrow = local.date() + timedelta(days=1)
        midnight = datetime.combine(tomorrow, time.min, tzinfo=local.tzinfo).timestamp()
        wake_at = min(wake_at, midnight) if wake_at is not None else midnight
        if wake_at is not None:
            self._wake_by(wake_at)
        if _subscribers(self.hass):
            async_dispatcher_send(self.hass, SIGNAL_ROOM, self.snapshot(now))

    @callback
    def _publish_photo_change(self, now: float) -> None:
        """Share the album and reaction on the current plan without starting a tick."""
        if not self._stopped and _subscribers(self.hass):
            async_dispatcher_send(
                self.hass, SIGNAL_ROOM, self.snapshot(now, advance=False)
            )

    @callback
    def _wake_by(self, deadline: float) -> None:
        """Tick no later than this, also for what began after the last scheduling."""
        if self._stopped or (self._timer is not None and self._wake_at <= deadline):
            return
        if self._timer is not None:
            self._timer()
        self._wake_at = deadline
        self._timer = async_track_point_in_utc_time(
            self.hass, self._tick, datetime.fromtimestamp(deadline, UTC)
        )

    @callback
    def _throttle_publish(self) -> None:
        """Publish bound-entity changes at once, then at most once per window."""
        if (
            self._stopped
            or self._publish_timer is not None
            or not _subscribers(self.hass)
        ):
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
            if self._stopped:
                return
            current = dt_util.utcnow().timestamp()
            self._last_bound_publish = current
            self._schedule_and_publish(current)

        self._publish_timer = async_call_later(self.hass, wait, publish)

    @callback
    def _changed(self, now: float) -> None:
        self.observation = None
        if self._stopped:
            return
        # An edit comes first: a prop in its way is gone before anything is planned.
        self._prune_event_props(now)
        self._advance_events(now)
        self.conversations.clean(self.apartment, now)
        # A publish to somebody makes the new plan itself.
        if self.conversations.active and not _subscribers(self.hass):
            self._advance_world(now)
        self.store.async_delay_save(self._storage_data, 1)
        self._schedule_and_publish(now)
        if self.conversations.active:
            plans = self._planned(now)
            urgent = self._plan[1] if self._plan else set()
            if not self.conversations.valid(plans, urgent, now):
                self.conversations.active = None
