"""Saving, restoring and starting over with the world."""

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from homeassistant.core import (
    Event,
    callback,
)
from homeassistant.exceptions import (
    ConfigEntryError,
    ConfigEntryNotReady,
    HomeAssistantError,
)
from homeassistant.util import dt as dt_util

from . import event_props
from .apartment import Apartment
from .chores import ChoreLog
from .const import (
    DOMAIN,
    WorldPreset,
)
from .conversations import Conversations
from .family import clean_links
from .household import clean_household
from .layout_history import LayoutHistory
from .memory_book import MemoryBook
from .newsletter import Newsletters
from .outings import FAMILY_PLANS
from .requests_rules import clean_settings, default_settings
from .room_choice import local_midnight
from .room_notices import clean_last_seen, clean_notice_state, clean_notices
from .room_onboarding import Onboarding, OnboardingStep
from .room_relationship import clean_rhythm
from .room_requests import clean_budget, clean_request
from .room_residents import MAX_JOURNAL_ENTRIES, MAX_MEMORIES
from .routine import advance_needs
from .wall_mount import remount_fixtures
from .welcome import Welcome
from .world_events import WorldEvents
from .yard import MAX_YARD_HISTORY

STORAGE_VERSION = 1
STORAGE_KEY = f"{DOMAIN}.world"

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
        """Initialize only missing worlds and leave failed restores untouched."""
        try:
            saved = await self.store.async_load()
        except (OSError, HomeAssistantError) as err:
            raise ConfigEntryNotReady("Unable to read HomeLife world") from err
        except (*_UNREADABLE, NotImplementedError) as err:
            raise ConfigEntryError("Unsupported HomeLife world format") from err
        if saved is None:
            await self.store.async_save(self._storage_data())
            return
        try:
            if not isinstance(saved, dict):
                raise TypeError("world")
            self._restore_world(saved, dt_util.utcnow().timestamp())
        except _UNREADABLE as err:
            raise ConfigEntryError(
                "Cannot restore homelife.world. Check the saved data or restore a backup."
            ) from err

    @callback
    def _initialize_world(self, preset: WorldPreset) -> None:
        """Initialize the layout and the state owned by this world."""
        self._roles = {}
        self._cycles = {}
        self._device_edges = {}
        self._media = {}
        # The last plan: its views, who cannot stop to talk and a free parcel spot.
        self._plan = None
        self._urgent, self._parcel = set(), None
        self._device_recent = {}
        self._device_positions = {}
        self._device_starts = {}
        self._bell_edges = {}
        self._motion_until: dict[str, float] = {}
        self._reset_choices()
        self._activity_turns = {}
        self._coffee_brews = {}
        self._activity_input = (None, {}, None)
        self._activity_before = {}
        self.decision_history: dict[str, list[dict]] = {}
        minimal = preset == WorldPreset.MINIMAL
        self.world_id: str | None = uuid4().hex
        self.apartment = Apartment.starter(minimal=minimal)
        self.layout_history = LayoutHistory()
        self._prop_days: dict[str, str] = {}
        self.onboarding = Onboarding(
            OnboardingStep.DONE if minimal else OnboardingStep.CONNECT
        )
        self.events = WorldEvents()
        self.conversations = Conversations()
        self._completed_turns: dict[str, int] = {}
        self.traces = []
        self._rain_observation: tuple[str, float] | None = None
        self.weather_entity_id: str | None = None
        self.lamp_room_id: str | None = None
        self.lamp_position: tuple[int, int] | None = None
        self.lamp_hidden = minimal
        self.newsletters = Newsletters()
        self.memory_book = MemoryBook()
        self._restore_photos(None)
        self._restore_treats(None)
        self.outing_day: str | None = None
        # Which resident stands for which person, and what was seen since (family.py).
        self.family_links: dict[str, str] = {}
        self._presence: dict = {}
        self.yard_history = []
        self.journal = []
        self.memories = []
        self._last_ball_plays = {}
        self._throw = None
        self._memory_observations = {}
        self._story_tried: set[tuple[str, str]] = set()
        self.season_marker: str | None = None
        self.unlocks = set()
        self.requests = []
        self.request_budget = clean_budget(None)
        self._welcome = Welcome()
        self.request_settings = default_settings()
        self._requests_checked_at: float | None = None
        self._world_dirty = False
        self._desires_dirty = False
        self.notices = []
        self.notice_state = clean_notice_state(None)
        self._hazards_ready = False  # until the sensors of this world are indexed
        self._looks: dict[str, dict[str, Any]] = {}
        self._looks_pending: dict[str, float] = {}  # sensor -> detected
        self._looked_at: dict[str, float] = {}
        self._reset_plants()
        self._reset_air()
        self._reset_memos()
        self._reset_energy()
        self._reset_pet_devices()
        self._reset_mower()
        self._reset_sun_naps()
        self._reset_visitors()
        self._reset_nest()
        self._reset_yard()
        self._reset_snowman()
        self._night_sleep = {}  # who -> the night they have already slept in
        self._cooking = {}  # who -> the meal under way (see meals.py)
        self._meal_turns = {}  # who -> meals begun, so the food rotates
        self._chore_log = ChoreLog()  # what has been eaten and done today
        self._baths = {}  # who -> (local day, first tick, tub ID for a scheduled trip)
        self._warm_baths = {}  # who -> (local day, turn) of the extra bath
        self._window_closed_at = {}
        self._forecast_checked_at = -1e12
        self._forecast_cache = None
        self.last_seen = {}
        self.household_prefs = {}
        self.user_rhythm = [0.0] * 24
        self.rhythm_date = ""
        self._apply_contexts = []
        self._confirm_until = 0.0
        self._confirm_context: str | None = None

    async def async_reset_world(self, preset: WorldPreset) -> None:
        """Replace the live world and save the new layout immediately."""
        if self._resetting_world or self._command_running or self._toggling_entities:
            raise HomeAssistantError("world_reset_busy")
        self._resetting_world = True
        try:
            now = dt_util.utcnow().timestamp()
            if self._observed_at is not None:
                self._observed_at = now
            self.proposal = None
            self.debug_clones.clear()
            self._stop_welcome()
            self._stop_family()
            self._initialize_world(preset)
            self._match_unlinked_room_areas()
            self._watch_light()
            self._advance_world(now)
            self.observation = None
            self._schedule_and_publish(now)
            await self.store.async_save(self._storage_data())
        finally:
            self._resetting_world = False

    def _restore_world(self, saved: dict[str, Any], now: float) -> None:
        """Restore everything, tolerating wrong types only in the optional parts."""
        apartment = Apartment.restore(saved["apartment"])
        raw_onboarding = saved["onboarding"]
        light_id = raw_onboarding["light_id"]
        if light_id is not None and not isinstance(light_id, str):
            raise TypeError("light_id")
        onboarding = Onboarding(OnboardingStep(raw_onboarding["state"]), light_id)
        world_id = saved.get("world_id")
        self.world_id = world_id if isinstance(world_id, str) and world_id else None
        self.apartment = apartment
        self.onboarding = onboarding
        self._restore_choices(saved.get("choices"), now)
        self._chore_log = ChoreLog.restore(
            saved.get("chores"),
            now,
            lambda at: local_midnight(at)[0],
            local_midnight(now)[1],
            self.apartment.residents,
            self.apartment.furniture,
        )
        for member in self.apartment.residents.values():
            if not self._onboarding_pinned(member):
                asleep = advance_needs(
                    member,
                    now,
                    lambda timestamp: (
                        dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).hour
                    ),
                    offline=True,
                    local_day=lambda timestamp: (
                        dt_util.as_local(datetime.fromtimestamp(timestamp, UTC))
                        .date()
                        .toordinal()
                    ),
                )
                self._note_night_sleep(member.id, asleep, now)
            member.planned_activity = None
            member.needs_updated_at = now
        weather = saved.get("weather_entity_id")
        self.weather_entity_id = weather if isinstance(weather, str) else None
        lamp_room_id = saved.get("lamp_room_id")
        self.lamp_room_id = (
            lamp_room_id
            if isinstance(lamp_room_id, str)
            and lamp_room_id in self.apartment.indoor_spaces()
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
        remount_fixtures(apartment, self._placed_lamp())
        self._prop_days = event_props.restore(apartment, saved.get("event_props"))
        self._restore_snowman(saved.get("snowman"))
        self.events = WorldEvents.restore(
            saved.get("events"), apartment, now, lamp=self._placed_lamp()
        )
        self.conversations = Conversations.restore(
            saved.get("conversations"), apartment, now
        )
        self.yard_history = []
        for row in _dict_list(saved.get("yard_history"))[-MAX_YARD_HISTORY:]:
            at = row.get("at")
            actions = row.get("activities")
            if (
                type(at) in (int, float)
                and 0 <= at <= now
                and all(
                    isinstance(row.get(k), str) and 0 < len(row[k]) <= 128
                    for k in ("resident_id", "room_id")
                )
                and isinstance(actions, list)
                and 0 < len(actions) <= 64
                and all(
                    isinstance(a, str) and a.isidentifier() and len(a) <= 128
                    for a in actions
                )
            ):
                self.yard_history.append(
                    {
                        "at": at,
                        "resident_id": row["resident_id"],
                        "room_id": row["room_id"],
                        "activities": list(dict.fromkeys(actions)),
                    }
                )
        self.journal = _dict_list(saved.get("journal"))[-MAX_JOURNAL_ENTRIES:]
        self._tidy_works(now)
        self.memories = _dict_list(saved.get("memories"))[-MAX_MEMORIES:]
        issues = saved.get("newsletters")
        if isinstance(issues, dict):
            self.newsletters = Newsletters.restore(issues)
        else:
            self.newsletters = Newsletters()
            self.newsletters.backfill(
                self.journal,
                self.memories,
                saved.get("saved_at"),
                self.apartment.works,
            )
        names = {who: one.name for who, one in self.apartment.residents.items()}
        book = saved.get("memory_book")
        if isinstance(book, dict):
            self.memory_book = MemoryBook.restore(book)
        else:
            self.memory_book = MemoryBook()
            self.memory_book.backfill(self.journal, self.memories, names)
        self._restore_photos(saved.get("photo_album"))
        self._restore_treats(saved.get("snacks"))
        self._last_ball_plays = {}
        self._throw = None
        self._memory_observations = {}
        outing_day = saved.get("outing_day")
        self.outing_day = outing_day if isinstance(outing_day, str) else None
        self.family_links = clean_links(
            saved.get("family_links"), self.apartment.residents
        )
        marker = saved.get("season_marker")
        self.season_marker = marker if isinstance(marker, str) else None
        unlocks = saved.get("unlocks")
        self.unlocks = (
            {item for item in unlocks if isinstance(item, str)}
            & {"blush", "lavender", "gold"}
            if isinstance(unlocks, list)
            else set()
        )
        self.unlocks |= self.memory_book.rewards()
        self.request_settings = clean_settings(saved.get("request_settings"))
        self.request_budget = clean_budget(saved.get("request_budget"))
        self._requests_checked_at = None
        self.notices = clean_notices(saved.get("notices"))
        self.notice_state = clean_notice_state(saved.get("notice_state"))
        self.last_seen = clean_last_seen(saved.get("last_seen"))
        self.household_prefs = clean_household(saved.get("household_prefs"))
        self.user_rhythm = clean_rhythm(saved.get("user_rhythm"))
        try:
            self.rhythm_date = (
                datetime.fromisoformat(saved.get("rhythm_date", "")).date().isoformat()
            )
        except ValueError, TypeError:
            self.rhythm_date = ""
        restored = [clean_request(item) for item in _dict_list(saved.get("requests"))]
        self.requests = [item for item in restored if item is not None]
        self._trim_requests()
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

    async def async_save(self, _event: Event | None = None) -> None:
        """Flush the current world, including its simulation clock."""
        now = dt_util.utcnow().timestamp()
        if self._observed_at is not None:
            self._observe_until(now)
        self._advance_events(now)
        self._advance_world(now, schedule_save=False)
        await self.store.async_save(self._storage_data())

    @callback
    def _storage_data(self) -> dict[str, Any]:
        """Serialize the current state without advancing the simulation."""
        apartment = self.apartment.dump()
        # A walk out or in for a linked person is their movement: memory only.
        for resident in apartment["residents"]:
            if resident["planned_activity"] in FAMILY_PLANS:
                resident["planned_activity"] = None
        data = {
            "saved_at": dt_util.utcnow().timestamp(),
            "world_id": self.world_id,
            "apartment": apartment,
            "weather_entity_id": self.weather_entity_id,
            "lamp_room_id": self.lamp_room_id,
            "lamp_position": list(self.lamp_position) if self.lamp_position else None,
            "lamp_hidden": self.lamp_hidden,
            "events": self.events.dump(),
            "conversations": self.conversations.dump(),
            "yard_history": [
                {**row, "activities": list(row["activities"])}
                for row in self.yard_history
            ],
            "journal": list(self.journal),
            "memories": list(self.memories),
            "newsletters": self.newsletters.dump(),
            "memory_book": self.memory_book.dump(),
            "season_marker": self.season_marker,
            "outing_day": self.outing_day,
            "family_links": dict(self.family_links),
            "unlocks": sorted(self.unlocks),
            "onboarding": {
                "state": self.onboarding.state,
                "light_id": self.onboarding.light_id,
            },
            "traces": [dict(trace) for trace in self.traces],
            "requests": [dict(request) for request in self.requests],
            "request_budget": {
                "date": self.request_budget["date"],
                "used": dict(self.request_budget["used"]),
                "last_by_kind": dict(self.request_budget["last_by_kind"]),
            },
            "request_settings": dict(self.request_settings),
            "notices": [
                {**notice, "params": dict(notice["params"])} for notice in self.notices
            ],
            "notice_state": {
                "forecast_date": self.notice_state["forecast_date"],
                "windows_open": list(self.notice_state["windows_open"]),
                "adapted": dict(self.notice_state["adapted"]),
                "hazards": {
                    entity_id: dict(record)
                    for entity_id, record in self.notice_state["hazards"].items()
                },
            },
            "household_prefs": {
                axis: dict(stat) for axis, stat in self.household_prefs.items()
            },
            "choices": self._choices_data(),
            "chores": self._chore_log.dump(self.family_links),
            "last_seen": dict(self.last_seen),
            "user_rhythm": list(self.user_rhythm),
            "rhythm_date": self.rhythm_date,
        }
        if props := event_props.dump(self.apartment, self._prop_days):
            data["event_props"] = props
        if snow := self._snowman_data():
            data["snowman"] = snow
        if album := self._photos_data():
            data["photo_album"] = album
        if snacks := self._treats_data():
            data["snacks"] = snacks
        return data
