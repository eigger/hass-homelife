"""Residents asking the user for a change, and noticing when it happens.

A request is only a question. Nothing in this module calls a Home Assistant
service: it watches the real world and settles each request by what it sees.
"""

import asyncio
import logging
from dataclasses import dataclass
from datetime import UTC, datetime, time
from typing import Any
from uuid import uuid4

from homeassistant.const import STATE_OFF, STATE_ON, UnitOfTemperature
from homeassistant.core import Context, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util

from . import feelings, household, media, requests_apply, safety
from . import requests_rules as rules
from .air import causes
from .const import LIGHT_CONTROL_DOMAINS, REQUEST_KINDS
from .room_onboarding import OnboardingStep
from .room_perception import parse_number

_LOGGER = logging.getLogger(__name__)

MAX_TERMINAL_REQUESTS = 50
SNAPSHOT_TERMINAL_REQUESTS = 5
RESOLVED_VALENCE = 0.25
RESPONSE_ACTIONS = ("accept", "defer", "decline")
ACCEPTING = ("accept", "accept_apply")
DECLINE_TARGETS = {
    "not_now": 0.35,
    None: 0.25,
}  # what a decline teaches (temporary / plain)
EXPIRED_ACCEPTED_TARGET = 0.5  # the user tried but it did not show
EXPIRED_SILENT_TARGET = 0.4  # nobody answered: probably not around
MAX_APPLY_CONTEXTS = 20
DECLINE_REASONS = ("not_now", "i_like_it")
UNAVAILABLE = ("unavailable", "unknown")


@dataclass(slots=True)
class Signal:
    """One resident's feeling that could lead to one kind of request."""

    room_id: str
    level: float
    since: float | None
    feeling: bool
    coping_tried: bool = True
    reading_ok: bool = True
    reading: float | None = None  # the room temperature, for heat and cool


def _reading_ok(reading) -> bool:
    """A reading the resident can base a real-world request on."""
    return bool(reading.valid and reading.source == "real" and not reading.is_stale())


def _number(raw: Any, default: float | None = None) -> float | None:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        return default
    return float(raw) if raw == raw and abs(raw) != float("inf") else default


def clean_request(raw: Any) -> dict[str, Any] | None:
    """Return a well-formed saved request, or None when it cannot be trusted."""
    if not isinstance(raw, dict):
        return None
    state = raw.get("state")
    if (
        not isinstance(raw.get("id"), str)
        or not isinstance(raw.get("resident_id"), str)
        or raw.get("kind") not in REQUEST_KINDS
        or not isinstance(raw.get("room_id"), str)
        or state not in rules.ACTIVE_STATES + rules.TERMINAL_STATES
    ):
        return None
    created = _number(raw.get("created_at"))
    if created is None:
        return None
    purpose = raw.get("purpose")
    message = raw.get("message")
    response = raw.get("response")
    return {
        "id": raw["id"],
        "resident_id": raw["resident_id"],
        "kind": raw["kind"],
        "room_id": raw["room_id"],
        "entity_id": raw.get("entity_id")
        if isinstance(raw.get("entity_id"), str)
        else None,
        "object_key": raw.get("object_key")
        if isinstance(raw.get("object_key"), str)
        else None,
        "purpose": dict(purpose) if isinstance(purpose, dict) else {},
        "state": state,
        "created_at": created,
        "updated_at": _number(raw.get("updated_at"), created),
        "expires_at": _number(raw.get("expires_at"), created + rules.PENDING_TTL),
        "defer_until": _number(raw.get("defer_until")),
        "verify_until": _number(raw.get("verify_until")),
        "away_since": _number(raw.get("away_since")),
        "response": {
            "by": response.get("by"),
            "action": response.get("action"),
            "reason": response.get("reason"),
            "at": _number(response.get("at")),
        }
        if isinstance(response, dict)
        else None,
        "resolution": raw.get("resolution")
        if raw.get("resolution") in ("verified", "naturally", "timeout", "purpose_gone")
        else None,
        "message": {
            "key": str(message.get("key", f"request_{raw['kind']}")),
            "variant": str(message.get("variant", "direct")),
            "params": dict(message["params"])
            if isinstance(message.get("params"), dict)
            else {},
        }
        if isinstance(message, dict)
        else {"key": f"request_{raw['kind']}", "variant": "direct", "params": {}},
    }


def clean_budget(raw: Any) -> dict[str, Any]:
    """Return a well-formed request budget."""
    source = raw if isinstance(raw, dict) else {}
    used = source.get("used")
    last = source.get("last_by_kind")
    return {
        "date": source.get("date") if isinstance(source.get("date"), str) else "",
        "used": {
            key: int(value)
            for key, value in (used if isinstance(used, dict) else {}).items()
            if isinstance(key, str)
            and isinstance(value, int)
            and not isinstance(value, bool)
        },
        "last_by_kind": {
            key: float(value)
            for key, value in (last if isinstance(last, dict) else {}).items()
            if key in REQUEST_KINDS and _number(value) is not None
        },
    }


class RequestsMixin:
    """The request state machine, its budget and the opt-in list."""

    # -- Settings and the opt-in list ------------------------------------------

    @callback
    def request_settings_data(self) -> dict[str, Any]:
        """House settings, the opt-in list and the entities that can show presence."""
        candidates = []
        for state in sorted(self.hass.states.async_all(), key=lambda s: s.entity_id):
            if state.domain not in rules.PRESENCE_DOMAINS:
                continue
            if state.domain == "binary_sensor" and state.attributes.get(
                "device_class"
            ) not in ("presence", "occupancy"):
                continue
            candidates.append(
                {
                    "entity_id": state.entity_id,
                    "name": state.name,
                }
            )
        return {
            **self.request_settings,
            "requestable": {
                key: list(kinds) for key, kinds in self.apartment.requestable.items()
            },
            "eligible": self._request_eligible(),
            "presence_candidates": candidates,
            "lawn_mower_candidates": [
                {"entity_id": state.entity_id, "name": state.name}
                for state in sorted(
                    self.hass.states.async_all("lawn_mower"), key=lambda s: s.entity_id
                )
            ],
            "outdoor_pm25_candidates": [
                {"entity_id": state.entity_id, "name": state.name}
                for state in sorted(
                    self.hass.states.async_all("sensor"), key=lambda s: s.entity_id
                )
                if state.attributes.get("device_class") == "pm25"
            ],
        }

    @callback
    def async_set_request_settings(self, changes: dict[str, Any]) -> None:
        """Change the quiet hours, daily limit, presence entity or climate bounds."""
        merged = {**self.request_settings, **changes}
        entity = merged.get("presence_entity")
        if entity is not None and (
            not isinstance(entity, str)
            or entity.partition(".")[0] not in rules.PRESENCE_DOMAINS
        ):
            raise HomeAssistantError("invalid_request_settings")
        cleaned = rules.clean_settings(merged)
        if cleaned["outdoor_pm25_entity"] != merged.get("outdoor_pm25_entity"):
            raise HomeAssistantError("invalid_request_settings")
        if cleaned["lawn_mower_entity"] != merged.get("lawn_mower_entity"):
            raise HomeAssistantError("invalid_request_settings")
        if cleaned["presence_entity"] != entity:
            raise HomeAssistantError("invalid_request_settings")
        if "quiet_hours" in changes and cleaned["quiet_hours"] != list(
            changes["quiet_hours"]
        ):
            raise HomeAssistantError("invalid_request_settings")
        limits = tuple(
            rules.clean_climate_limit(merged[key])
            for key in ("climate_min", "climate_max")
        )
        if limits != (cleaned["climate_min"], cleaned["climate_max"]):
            raise HomeAssistantError("invalid_request_settings")
        if cleaned["room_occupancy"] != self.request_settings.get(
            "room_occupancy", False
        ):
            self._motion_until.clear()
            self._visit_preferences = (None, {})
        previous = self.request_settings
        self.request_settings = cleaned
        mower_changed = (
            previous.get("lawn_mower_entity") != cleaned["lawn_mower_entity"]
        )
        if mower_changed:
            self._reset_mower()
            self._dismiss_visit_if_mowing(dt_util.utcnow().timestamp())
        if (
            mower_changed
            or previous.get("outdoor_pm25_entity") != cleaned["outdoor_pm25_entity"]
        ):
            self._watch_light()
        if any(
            previous.get(k) != cleaned[k] for k in ("presence_entity", "welcome_home")
        ):
            self._watch_welcome()
        now = dt_util.utcnow().timestamp()
        self._update_requests(now, create=False)
        self._changed(now)

    @callback
    def _stop_welcome(self) -> None:
        if self._welcome_listener:
            self._welcome_listener()
            self._welcome_listener = None
        self._welcome.observe(None, None, 0)

    @callback
    def _watch_welcome(self) -> None:
        """Only count time observed on the selected source, never last_changed."""
        self._stop_welcome()
        entity = self.request_settings["presence_entity"]
        if not entity or not self.request_settings["welcome_home"]:
            return
        tracker = self._welcome
        tracker.observe(
            None,
            tracker.read(self.hass.states.get(entity)),
            dt_util.utcnow().timestamp(),
        )

        @callback
        def changed(event):
            if self._welcome_listener is not unsubscribe:
                return
            before = tracker.deadline
            tracker.observe(
                tracker.read(event.data["old_state"]),
                tracker.read(event.data["new_state"]),
                event.time_fired.timestamp(),
            )
            if tracker.deadline != before:
                self._schedule_and_publish(dt_util.utcnow().timestamp())

        unsubscribe = async_track_state_change_event(self.hass, [entity], changed)
        self._welcome_listener = unsubscribe

    @callback
    def _request_eligible(self) -> dict[str, list[str]]:
        """The kinds each bound object could be made requestable for."""
        eligible: dict[str, list[str]] = {}
        keys = [
            *(key for key in self.apartment.bindings),
            *(f"light:{light_id}" for light_id in self.apartment.lights),
        ]
        for key in keys:
            target = self.apartment.requestable_target(key)
            if target is None:
                continue
            state = self.hass.states.get(target[2])
            if state is None:
                continue
            kinds = safety.eligible_kinds(
                key, state.domain, state.attributes.get("device_class"), target[1]
            )
            if kinds:
                eligible[key] = list(kinds)
        return eligible

    @callback
    def async_set_requestable(self, key: str, kinds: list[str]) -> None:
        """Opt an object in or out, checked against the entity bound to it now."""
        requestable = self.apartment.requestable
        if not kinds:
            if key not in requestable:
                raise HomeAssistantError("invalid_requestable")
            del requestable[key]
        else:
            target = self.apartment.requestable_target(key)
            state = self.hass.states.get(target[2]) if target else None
            if target is None or state is None:
                raise HomeAssistantError("invalid_requestable")
            eligible = safety.eligible_kinds(
                key, state.domain, state.attributes.get("device_class"), target[1]
            )
            if any(kind not in eligible for kind in kinds):
                raise HomeAssistantError("invalid_requestable")
            requestable[key] = [kind for kind in REQUEST_KINDS if kind in kinds]
        now = dt_util.utcnow().timestamp()
        self._update_requests(now, create=False)
        self._changed(now)

    @callback
    def _prune_requestable(self) -> None:
        """Drop opt-ins whose object or entity no longer fits the policy."""
        requestable = self.apartment.requestable
        for key in list(requestable):
            target = self.apartment.requestable_target(key)
            state = self.hass.states.get(target[2]) if target else None
            domain = (
                state.domain
                if state
                else target[2].partition(".")[0]
                if target
                else None
            )
            if domain is None:
                del requestable[key]
                continue
            device_class = state.attributes.get("device_class") if state else None
            if domain == "cover" and (state is None or state.state in UNAVAILABLE):
                # A cover that is not there yet cannot say it is a window.
                device_class = device_class or "window"
            eligible = safety.eligible_kinds(key, domain, device_class, target[1])
            kept = [kind for kind in requestable[key] if kind in eligible]
            if kept:
                requestable[key] = kept
            else:
                del requestable[key]

    # -- Time helpers ------------------------------------------------------------

    @staticmethod
    def _local(now: float) -> datetime:
        return dt_util.as_local(datetime.fromtimestamp(now, UTC))

    def _request_budget_today(self, now: float) -> dict[str, Any]:
        today = self._local(now).date().isoformat()
        if self.request_budget.get("date") != today:
            self.request_budget["date"] = today
            self.request_budget["used"] = {}
        return self.request_budget

    # -- Queries ----------------------------------------------------------------

    def _find_request(self, request_id: str) -> dict[str, Any] | None:
        return next((r for r in self.requests if r["id"] == request_id), None)

    def _active_requests(self) -> list[dict[str, Any]]:
        return [r for r in self.requests if r["state"] in rules.ACTIVE_STATES]

    @callback
    def _request_wake_times(self, now: float) -> list[float]:
        """Moments the room must wake up for: deadlines and the end of a short trip."""
        times: list[float] = []
        for req in self._active_requests():
            if req["state"] == rules.DEFERRED:
                times.append(req["defer_until"] or req["expires_at"])
            else:
                times.append(req["expires_at"])
            if req.get("away_since") is not None:
                times.append(req["away_since"] + rules.AWAY_GRACE)
        return [at for at in times if at > now]

    def _request_view(self, req: dict[str, Any]) -> dict[str, Any]:
        member = self.apartment.residents.get(req["resident_id"])
        response = req["response"]
        return {
            "id": req["id"],
            "resident_id": req["resident_id"],
            "resident_name": member.name if member else "",
            "resident_kind": member.kind if member else None,
            "resident_color": member.color if member else None,
            "kind": req["kind"],
            "room_id": req["room_id"],
            "state": req["state"],
            "resolution": req["resolution"],
            "message": dict(req["message"]),
            "created_at": req["created_at"],
            "updated_at": req["updated_at"],
            "expires_at": req["expires_at"],
            "defer_until": req["defer_until"],
            "verify_until": req["verify_until"],
            "can_apply": req["state"] in (rules.PENDING, rules.DEFERRED)
            and self._can_apply(req),
            "response": {
                "action": response["action"],
                "reason": response["reason"],
                "at": response["at"],
            }
            if response
            else None,
        }

    @callback
    def _requests_snapshot(self) -> list[dict[str, Any]]:
        """Active requests and the latest few that ended, for the panel and card."""
        active = self._active_requests()
        ended = sorted(
            (r for r in self.requests if r["state"] in rules.TERMINAL_STATES),
            key=lambda r: r["updated_at"],
            reverse=True,
        )[:SNAPSHOT_TERMINAL_REQUESTS]
        return [self._request_view(req) for req in [*active, *reversed(ended)]]

    # -- Signals, devices and observations ---------------------------------------

    def _request_signals(
        self, env, infos: dict[str, dict[str, Any]], now: float
    ) -> dict[tuple[str, str], Signal]:
        """Each resident's feelings that a request could answer, in their room now."""
        signals: dict[tuple[str, str], Signal] = {}
        hour = self._local(now).hour
        sun = env.house.sun.value if env.house.sun.valid else None
        weather = env.house.weather.value if env.house.weather.valid else None
        bright = rules.bright_day(sun, weather)
        for member in sorted(self.apartment.residents.values(), key=lambda m: m.id):
            info = infos.get(member.id)
            view = env.rooms.get(info["current_room_id"]) if info else None
            if info is None or view is None:
                continue
            room_id = info["current_room_id"]
            for kind, axis in rules.AXIS_FOR_KIND.items():
                entry = member.discomfort.get(axis)
                active = bool(entry and entry["active"])
                reading = None
                if kind == "light_up":
                    reading_ok = _reading_ok(view.lit) and view.lit.value is False
                elif kind == "ventilate":
                    reading_ok = bool(
                        causes(
                            {
                                "co2": view.co2.value,
                                "pm25": view.pm25.value,
                            },
                            True,
                        )
                    )
                else:
                    pressure = feelings.temperature_pressures(
                        view.temperature, member.preferences, member.traits
                    )[axis]
                    reading_ok = _reading_ok(view.temperature) and pressure > 0
                    reading = view.temperature.value if reading_ok else None
                signals[member.id, kind] = Signal(
                    room_id,
                    entry["level"] if active else 0.0,
                    entry["since"] if active else None,
                    active,
                    bool(entry and entry.get("coping")),
                    reading_ok,
                    reading,
                )
            video = self._video_light_since(room_id, hour, now)
            desires = (
                (
                    "light_down",
                    rules.light_down_level(member.energy, hour),
                    _reading_ok(view.lit) and view.lit.value is True,
                ),
                (
                    "sunlight",
                    rules.sunlight_level(member.preferences["sunlight"], bright),
                    # Only a room whose curtain can say wants (or lacks) sunlight, the
                    # same definition growth and perception use.
                    view.curtain.valid,
                ),
                (
                    "music",
                    rules.music_level(member.preferences["music"], member.fun),
                    # Music is a non-TV player of the room (one shared definition).
                    view.music.valid,
                ),
            )
            for kind, level, reading_ok in desires:
                held = kind in member.desire_since
                on = level >= rules.LEVEL_ON or (held and level >= rules.LEVEL_OFF)
                since = None
                if on:
                    since = member.desire_since.setdefault(kind, now)
                    if not held:
                        self._desires_dirty = True
                elif held:
                    del member.desire_since[kind]
                    self._desires_dirty = True
                if kind == "light_down" and video is not None:
                    # Kept in memory only: a saved start would tell when it was watched.
                    on = True
                    level = max(level, rules.VIDEO_LIGHT_LEVEL)
                    since = video if since is None else min(since, video)
                signals[member.id, kind] = Signal(
                    room_id, level, since, on, True, reading_ok
                )
        return signals

    def _video_light_since(self, room_id: str, hour: int, now: float) -> float | None:
        """Since when a video, started in the evening, plays in this room."""
        if not rules.video_light_level(True, hour):
            return None
        return min(
            (
                session.since
                for kind, obj, entity_id in self._bound_by_room().get(room_id, [])
                if kind == "furniture"
                and (session := self._media.get(entity_id)) is not None
                and session.live(now)
                and media.item_kind_of(obj, session.kind) == media.VIDEO
                and rules.video_light_level(True, self._local(session.since).hour)
            ),
            default=None,
        )

    @staticmethod
    def _device_actionable(kind: str, state) -> bool:
        if kind == "light_up":
            return state.state == STATE_OFF
        if kind == "light_down":
            return state.state == STATE_ON
        if kind == "sunlight":
            return state.state in ("closed", "closing")
        if kind == "music":
            return state.state != "playing"
        if kind == "cool" and state.domain == "fan":
            return state.state != STATE_ON
        return True

    def _request_device(self, room_id: str, kind: str):
        """The opted-in, available real device in this room for this kind."""
        fallback = None
        ranked: list[tuple] = []
        now = dt_util.utcnow().timestamp()
        for key in sorted(self.apartment.requestable):
            if kind not in self.apartment.requestable[key]:
                continue
            target = self.apartment.requestable_target(key)
            if target is None or target[0] != room_id:
                continue
            state = self.hass.states.get(target[2])
            if state is None or state.state in UNAVAILABLE:
                continue
            if safety.allowed(
                key,
                kind,
                self.apartment.requestable,
                state.domain,
                state.attributes.get("device_class"),
                target[1],
            ):
                candidate = (key, target[2], state)
                if kind == "ventilate":
                    # Only a device that would help now, never one as a stand-in.
                    rank = self._ventilate_rank(key, target[1], state, room_id, now)
                    if rank is not None:
                        ranked.append((rank, key, candidate))
                    continue
                if self._device_actionable(kind, state):
                    return candidate
                if fallback is None:
                    fallback = candidate
        if ranked:
            return min(ranked, key=lambda item: item[:2])[2]
        return fallback

    def _request_observation(
        self, kind: str, room_id: str, entity_id: str | None, env
    ) -> rules.Observation:
        """What the purpose of a request looks like in the real world right now."""
        view = env.rooms.get(room_id)
        state = self.hass.states.get(entity_id) if entity_id else None
        if state is not None and state.state in UNAVAILABLE:
            state = None
        attributes = state.attributes if state else {}
        temperature = None
        lit = None
        if view is not None:
            temperature = (
                view.temperature.value if _reading_ok(view.temperature) else None
            )
            lit = view.lit.value if view.lit.valid else None
        if (
            kind == "light_down"
            and state is not None
            and state.domain in LIGHT_CONTROL_DOMAINS
            and state.state == STATE_OFF
        ):
            lit = False
        if state is not None and state.domain == "climate":
            fahrenheit = (
                self.hass.config.units.temperature_unit == UnitOfTemperature.FAHRENHEIT
            )
            setpoint = self._climate_setpoints(state, fahrenheit).get(
                "cold" if kind == "heat" else "hot"
            )
            if setpoint is None and state.state != STATE_OFF:
                # An auto unit may expose only one target.
                single = parse_number(attributes.get("temperature"))
                if single is not None:
                    setpoint = (single - 32) * 5 / 9 if fahrenheit else single
        else:
            setpoint = parse_number(attributes.get("temperature"))
        brightness = attributes.get("brightness")
        return rules.Observation(
            temperature=temperature,
            lit=lit,
            curtain_open=state.state in ("open", "opening")
            if state is not None and state.domain == "cover"
            else None,
            playing=state.state == "playing"
            if state is not None and state.domain == "media_player"
            else None,
            hvac_action=attributes.get("hvac_action"),
            setpoint=setpoint,
            brightness=brightness if type(brightness) is int else None,
            fan_on=state.state == "on"
            if state is not None
            and (state.domain == "fan" or kind == "ventilate")
            and state.domain != "cover"
            else None,
        )

    # -- The update pass ---------------------------------------------------------

    @callback
    def _update_requests(self, now: float, *, create: bool = True) -> bool:
        """Settle requests against the real world; with ``create``, maybe ask anew.

        Returns whether anything changed (and needs saving). Creation is skipped
        when the previous look was long ago: that was downtime, not lived time.
        """
        active = self._active_requests()
        living = bool(self.apartment.residents)
        if not active and not (create and living):
            if create:
                self._requests_checked_at = now
            return False
        env = self.perceive(now)
        infos = {
            item["id"]: item
            for item in self._evaluate_residents(
                now, self._lit_rooms(), update_plan=False
            )
            # Nothing is asked by somebody out in the yard, or whom a real
            # departure is taking out.
            if not item.get("in_yard")
            and not (
                (family := self.apartment.residents[item["id"]].family) and family.away
            )
        }
        signals = self._request_signals(env, infos, now)
        changed = self._desires_dirty
        self._desires_dirty = False
        for req in active:
            changed = self._advance_request(req, env, infos, signals, now) or changed
        if create and living:
            previous = self._requests_checked_at
            catching_up = previous is None or now - previous > rules.CATCH_UP_GAP
            self._requests_checked_at = now
            changed = (
                self._maybe_create_request(env, infos, signals, now, catching_up)
                or changed
            )
        if changed:
            self._trim_requests()
            self.store.async_delay_save(self._storage_data, 1)
        return changed

    @callback
    def _requests_state_changed(self, now: float) -> None:
        """Re-check open requests when a watched device or sensor changed."""
        if self._active_requests():
            self._advance_world(now)
            self._update_requests(now, create=False)

    def _trim_requests(self) -> None:
        ended = [r for r in self.requests if r["state"] in rules.TERMINAL_STATES]
        if len(ended) > MAX_TERMINAL_REQUESTS:
            drop = {
                r["id"]
                for r in sorted(ended, key=lambda r: r["updated_at"])[
                    : len(ended) - MAX_TERMINAL_REQUESTS
                ]
            }
            self.requests = [r for r in self.requests if r["id"] not in drop]

    def _maybe_create_request(
        self, env, infos, signals, now: float, catching_up: bool
    ) -> bool:
        """Create at most one request: the best candidate that passes every gate."""
        settings = self.request_settings
        budget = self._request_budget_today(now)
        local = self._local(now)
        quiet = rules.in_quiet_hours(
            local.hour * 60 + local.minute, settings["quiet_hours"]
        )
        entity = settings["presence_entity"]
        present = (
            True
            if not entity
            else bool(env.house.occupancy.valid and env.house.occupancy.value is True)
        )
        active = self._active_requests()
        house_used = sum(budget["used"].values())
        candidates = []
        adapted = False
        for member in sorted(self.apartment.residents.values(), key=lambda m: m.id):
            info = infos.get(member.id)
            if info is None:
                continue
            for kind in REQUEST_KINDS:
                signal = signals.get((member.id, kind))
                if signal is None or signal.level < rules.LEVEL_ON:
                    continue
                found = self._request_device(signal.room_id, kind)
                reading_ok = signal.reading_ok
                purpose = None
                if found is not None:
                    _key, entity_id, state = found
                    if kind == "sunlight":
                        reading_ok = reading_ok and state.state in ("closed", "closing")
                    elif kind == "music":
                        reading_ok = reading_ok and state.state != "playing"
                    purpose = self._new_purpose(
                        kind, member, signal.room_id, entity_id, state, env
                    )
                met = bool(
                    purpose
                    and rules.purpose_met(
                        kind,
                        purpose,
                        self._request_observation(kind, signal.room_id, found[1], env),
                    )
                )
                situation = rules.Situation(
                    kind=kind,
                    level=signal.level,
                    since=signal.since,
                    now=now,
                    coping_tried=signal.coping_tried,
                    device=found is not None,
                    reading_real=reading_ok,
                    quiet=quiet,
                    present=present,
                    awake=info["activity"] not in ("sleep", "nap", "charge"),
                    pinned=self._onboarding_pinned(member),
                    catching_up=catching_up,
                    already_met=met,
                    household_prefers=kind in rules.CLIMATE_KINDS
                    and household.accepts(
                        self.household_prefs,
                        rules.AXIS_FOR_KIND[kind],
                        signal.reading,
                        now,
                    ),
                    house_used=house_used,
                    house_limit=settings["daily_limit"],
                    resident_used=budget["used"].get(member.id, 0),
                    last_of_kind=budget["last_by_kind"].get(kind),
                    active_kind=any(r["kind"] == kind for r in active),
                    active_resident=any(r["resident_id"] == member.id for r in active),
                )
                expected = member.expected_accept.get(kind, rules.DEFAULT_ACCEPT)
                decision = rules.consider(
                    situation,
                    member.traits["independence"],
                    expected,
                    f"{member.id}:{kind}:{int(signal.since or 0)}",
                    relationship=rules.relationship_factor(
                        member.relationship["trust"]
                    ),
                )
                axis = rules.AXIS_FOR_KIND.get(kind)
                if axis and (
                    decision.blocked == "household_prefers"
                    or (
                        decision.blocked is None
                        and not decision.request
                        and expected < feelings.EXPECTED_LOW
                    )
                ):
                    # Coping on their own, because this home has taught them to.
                    adapted = self._maybe_adapted_notice(member, axis, now) or adapted
                if decision.request and found is not None:
                    candidates.append(
                        (-decision.score, member.id, kind, signal, found, purpose)
                    )
        if not candidates:
            return adapted
        _score, resident_id, kind, signal, found, purpose = min(
            candidates, key=lambda item: item[:3]
        )
        member = self.apartment.residents[resident_id]
        key, entity_id, _state = found
        params: dict[str, Any] = {"room_id": signal.room_id}
        message_key = f"request_{kind}"
        if kind == "ventilate":
            # What is asked for differs by device, so the sentence does too.
            item = self.apartment.requestable_target(key)[1]
            device = (
                "window"
                if _state.domain == "cover"
                else "purifier"
                if item == "air_purifier"
                else "fan"
            )
            message_key = f"request_ventilate_{device}"
        if kind in rules.CLIMATE_KINDS and purpose["baseline"] is not None:
            params["temperature"] = purpose["baseline"]
        self.requests.append(
            {
                "id": f"rq_{uuid4().hex[:12]}",
                "resident_id": resident_id,
                "kind": kind,
                "room_id": signal.room_id,
                "entity_id": entity_id,
                "object_key": key,
                "purpose": purpose,
                "state": rules.PENDING,
                "created_at": now,
                "updated_at": now,
                "expires_at": now + rules.PENDING_TTL,
                "defer_until": None,
                "verify_until": None,
                "away_since": None,
                "response": None,
                "resolution": None,
                "message": {
                    "key": message_key,
                    "variant": rules.message_variant(member.traits),
                    "params": params,
                },
            }
        )
        budget["used"][resident_id] = budget["used"].get(resident_id, 0) + 1
        budget["last_by_kind"][kind] = now
        if axis := rules.AXIS_FOR_KIND.get(kind):
            # The way of coping that was tried did not do it.
            feelings.mark_escalated(member, axis)
        return True

    def _new_purpose(self, kind, member, room_id, entity_id, state, env) -> dict:
        view = env.rooms.get(room_id)
        temperature = (
            view.temperature.value
            if view is not None and _reading_ok(view.temperature)
            else None
        )
        low, high = feelings.comfort_band(member.preferences)
        brightness = state.attributes.get("brightness")
        return rules.make_purpose(
            kind,
            temperature=temperature,
            bound=low if kind == "heat" else high,
            brightness=brightness if type(brightness) is int else None,
            device_domain=state.domain,
        )

    # -- Advancing one request ---------------------------------------------------

    def _request_device_ok(self, req: dict[str, Any]) -> bool:
        """Whether the object is still bound to the same entity and still opted in."""
        key = req.get("object_key")
        target = self.apartment.requestable_target(key) if key else None
        if target is None or target[2] != req["entity_id"]:
            return False
        state = self.hass.states.get(target[2])
        if state is None:
            return False
        if (
            req["kind"] == "ventilate"
            and state.domain == "cover"
            and state.state in ("closed", "closing")
            and not self._window_allowed(req["room_id"], dt_util.utcnow().timestamp())
        ):
            return False  # it rains now, or the air outside is not known to be better
        return safety.allowed(
            key,
            req["kind"],
            self.apartment.requestable,
            state.domain,
            state.attributes.get("device_class"),
            target[1],
        )

    def _advance_request(self, req, env, infos, signals, now: float) -> bool:
        """Apply deadlines, the purpose check and cancellation to one active request."""
        member = self.apartment.residents.get(req["resident_id"])
        state = req["state"]
        if state in (rules.PENDING, rules.ACCEPTED) and now >= req["expires_at"]:
            return self._finish(req, rules.EXPIRED, "timeout", now)
        obs = self._request_observation(
            req["kind"], req["room_id"], req["entity_id"], env
        )
        if rules.purpose_met(req["kind"], req["purpose"], obs):
            return self._finish(
                req,
                rules.RESOLVED,
                "verified" if state == rules.ACCEPTED else "naturally",
                now,
            )
        info = infos.get(req["resident_id"])
        signal = signals.get((req["resident_id"], req["kind"]))
        changed = False
        away = 0.0
        if info is not None and info["current_room_id"] != req["room_id"]:
            if req.get("away_since") is None:
                req["away_since"] = now
                changed = True
            away = now - req["away_since"]
        elif req.get("away_since") is not None:
            req["away_since"] = None
            changed = True
        standing = rules.Standing(
            resident_exists=member is not None and info is not None,
            asleep=bool(info and info["activity"] in ("sleep", "nap", "charge")),
            feeling=bool(signal and signal.feeling),
            away_seconds=away,
            device_ok=self._request_device_ok(req),
            pinned=bool(member and self._onboarding_pinned(member)),
        )
        if rules.purpose_gone(standing):
            return self._finish(req, rules.CANCELLED, "purpose_gone", now)
        if state == rules.DEFERRED and now >= (req["defer_until"] or 0):
            req.update(
                state=rules.PENDING,
                defer_until=None,
                expires_at=now + rules.PENDING_TTL,
                updated_at=now,
            )
            return True
        return changed

    def _finish(self, req, state: str, resolution: str | None, now: float) -> bool:
        """End a request and apply the small effects of how it ended."""
        req.update(
            state=state,
            resolution=resolution,
            updated_at=now,
            defer_until=None,
            away_since=None,
        )
        member = self.apartment.residents.get(req["resident_id"])
        event = {
            rules.RESOLVED: "request_resolved",
            rules.DECLINED: "request_declined",
            rules.EXPIRED: "request_expired",
        }.get(state)
        if member is not None:
            if state == rules.RESOLVED:
                axis = rules.AXIS_FOR_KIND.get(req["kind"])
                mood = member.mood
                mood["valence"] = round(
                    feelings.clamp(mood["valence"] + RESOLVED_VALENCE, -1, 1), 3
                )
                if axis:
                    member.discomfort.pop(axis, None)
                    if member.refuge and member.refuge["axis"] == axis:
                        member.refuge = None
            elif state == rules.DECLINED:
                self._reroll_coping(member, req["kind"], now)
            self._learn_from_end(member, req, state, now)
            if (
                state == rules.RESOLVED
                and resolution == "verified"
                and (req["response"] or {}).get("action") in ACCEPTING
            ):
                self._remember(
                    member,
                    "first_request",
                    now,
                    req["room_id"],
                    request_id=req["id"],
                    detail=req["kind"],
                )
            if event:
                self._log_journal(
                    now,
                    resident_id=member.id,
                    resident_name=member.name,
                    room_id=req["room_id"],
                    event=event,
                    detail=req["kind"],
                )
        self._world_dirty = True
        return True

    def _learn_from_end(self, member, req, state: str, now: float) -> None:
        """Adjust what the resident expects, and how self-reliant they are, after an end.

        Only the resident's own expectation and character move; nothing here is a
        penalty and no relationship value is touched.
        """
        kind = req["kind"]
        response = req["response"] or {}
        accepted = response.get("action") in ACCEPTING
        if state == rules.RESOLVED:
            if req["resolution"] == "verified" and accepted:
                member.relationship["trust"] = min(
                    100.0, member.relationship["trust"] + 1.0
                )
                feelings.learn_expected_accept(member, kind, 1.0)
                feelings.nudge_independence(member, -feelings.INDEPENDENCE_DOWN)
        elif state == rules.EXPIRED:
            if accepted:
                feelings.learn_expected_accept(member, kind, EXPIRED_ACCEPTED_TARGET)
            elif not response:
                feelings.learn_expected_accept(
                    member,
                    kind,
                    EXPIRED_SILENT_TARGET,
                    feelings.EXPECTED_SILENT_ALPHA,
                )
        elif state == rules.DECLINED:
            reason = response.get("reason")
            if reason == "i_like_it":
                if kind in rules.CLIMATE_KINDS:
                    self._learn_household_liking(req, now)
                else:
                    feelings.learn_expected_accept(member, kind, 0.0)
            else:
                feelings.learn_expected_accept(
                    member, kind, DECLINE_TARGETS.get(reason, DECLINE_TARGETS[None])
                )

    def _learn_household_liking(self, req, now: float) -> None:
        """The user likes the room as it is: remember the temperature they declined at."""
        reading = self._room_temperature_readings(now).get(req["room_id"])
        value = (
            reading.value
            if reading is not None and _reading_ok(reading)
            else req["purpose"].get("baseline")
        )
        value = _number(value)
        if value is not None:
            household.observe(
                self.household_prefs, rules.AXIS_FOR_KIND[req["kind"]], value, now
            )

    def _reroll_coping(self, member, kind: str, now: float) -> None:
        """After a no, drop the current way of coping and choose another at once."""
        axis = rules.AXIS_FOR_KIND.get(kind)
        entry = member.discomfort.get(axis) if axis else None
        if not entry or not entry.get("active"):
            return
        entry.update(
            avoid=entry.get("coping"),
            rerolls=entry.get("rerolls", 0) + 1,
            coping=None,
            coping_at=0.0,
            refuge=None,
        )
        entry.pop("escalated", None)
        member.refuge = None
        self._plan_residents(now)

    # -- Learning what the household likes (watching only) ------------------------

    @staticmethod
    def _climate_setpoints(state, fahrenheit: bool) -> dict[str, float]:
        """The temperatures a climate state is set to heat to and cool to, in Celsius."""
        attributes = state.attributes

        def celsius(raw) -> float | None:
            value = parse_number(raw)
            return (
                None if value is None else (value - 32) * 5 / 9 if fahrenheit else value
            )

        single = celsius(attributes.get("temperature"))
        low = celsius(attributes.get("target_temp_low"))
        high = celsius(attributes.get("target_temp_high"))
        result: dict[str, float] = {}
        if state.state == "heat" and single is not None:
            result["cold"] = single
        elif state.state == "cool" and single is not None:
            result["hot"] = single
        elif state.state in ("heat_cool", "auto"):
            if low is not None:
                result["cold"] = low
            if high is not None:
                result["hot"] = high
        return result

    @callback
    def _observe_household_setpoint(self, event) -> bool:
        """Learn from a setpoint the user set themselves; this only ever reads.

        Only state events whose context names a user count. Changes made by an
        automation, a device, or by HomeLife doing a request for the user do not.
        """
        old, new = event.data["old_state"], event.data["new_state"]
        context = event.context
        if (
            old is None
            or new is None
            or new.domain != "climate"
            or not context.user_id
            or context.id in self._apply_contexts
        ):
            return False
        fahrenheit = (
            self.hass.config.units.temperature_unit == UnitOfTemperature.FAHRENHEIT
        )
        before = self._climate_setpoints(old, fahrenheit)
        learned = False
        for axis, value in sorted(self._climate_setpoints(new, fahrenheit).items()):
            if before.get(axis) != value:
                household.observe(
                    self.household_prefs,
                    axis,
                    value,
                    event.time_fired.timestamp(),
                    setpoint=True,
                )
                learned = True
        if learned:
            self.store.async_delay_save(self._storage_data, 1)
        return learned

    # -- Doing it for the user: one safe action, only when they ask -----------------

    @callback
    def _apply_plan(self, req: dict[str, Any]) -> requests_apply.ApplyPlan:
        """Re-check the request and its device against the live state, then plan.

        Nothing the browser sent is trusted: the object must still be bound to the
        entity the request recorded, still opted in for this kind, and available.
        """
        if req["state"] not in (rules.PENDING, rules.DEFERRED):
            raise HomeAssistantError("request_not_pending")
        key, entity_id = req.get("object_key"), req.get("entity_id")
        target = self.apartment.requestable_target(key) if key else None
        if not entity_id or target is None or target[2] != entity_id:
            raise HomeAssistantError("apply_changed")
        state = self.hass.states.get(entity_id)
        if state is None or state.state in UNAVAILABLE:
            raise HomeAssistantError("entity_unavailable")
        if not safety.allowed(
            key,
            req["kind"],
            self.apartment.requestable,
            state.domain,
            state.attributes.get("device_class"),
            target[1],
        ):
            raise HomeAssistantError("apply_not_allowed")
        if (
            entity_id == self.onboarding.light_id
            and self.onboarding.state != OnboardingStep.DONE
        ):
            raise HomeAssistantError(requests_apply.REFUSED)
        if (
            req["kind"] == "ventilate"
            and self._ventilate_rank(
                key,
                target[1],
                state,
                req["room_id"],
                dt_util.utcnow().timestamp(),
            )
            is None
        ):
            raise HomeAssistantError(requests_apply.REFUSED)
        try:
            return requests_apply.plan_apply(
                req["kind"],
                entity_id,
                state.state,
                state.attributes,
                self.request_settings,
                fahrenheit=self.hass.config.units.temperature_unit
                == UnitOfTemperature.FAHRENHEIT,
            )
        except requests_apply.ApplyRefused as err:
            raise HomeAssistantError(str(err)) from err

    @callback
    def _can_apply(self, req: dict[str, Any]) -> bool:
        try:
            self._apply_plan(req)
        except HomeAssistantError:
            return False
        return True

    async def async_apply_request(
        self, request_id: str, *, user_id: str | None, context: Context
    ) -> dict[str, Any]:
        """Accept a request and do the one safe action for it, as the user.

        The request is only ever settled by what is observed afterwards. If the
        call fails the request is left exactly as it was.
        """
        now = dt_util.utcnow().timestamp()
        self._advance_world(now)
        self._update_requests(now, create=False)
        req = self._find_request(request_id)
        if req is None:
            raise HomeAssistantError("invalid_request")
        plan = self._apply_plan(req)
        entity_id = req["entity_id"]
        lighting = plan.domain in LIGHT_CONTROL_DOMAINS
        if entity_id in self._toggling_entities or (lighting and self._command_running):
            raise HomeAssistantError("light_busy" if lighting else "entity_busy")
        fields = (
            "state",
            "response",
            "updated_at",
            "expires_at",
            "defer_until",
            "verify_until",
        )
        before = {key: req[key] for key in fields}
        until = now + rules.verify_window(req["kind"])
        response = {"by": user_id, "action": "accept_apply", "reason": None, "at": now}
        # Accepted first, so a change the call causes settles it as verified.
        req.update(
            state=rules.ACCEPTED,
            response=response,
            updated_at=now,
            defer_until=None,
            verify_until=until,
            expires_at=until,
        )
        self._toggling_entities.add(entity_id)
        if lighting:
            self._command_running = True
        # What HomeLife does for the user is not the user's own choice of setpoint.
        if context is not None:
            self._apply_contexts = [*self._apply_contexts, context.id][
                -MAX_APPLY_CONTEXTS:
            ]
        try:
            await self.hass.services.async_call(
                plan.domain,
                plan.service,
                plan.data,
                blocking=True,
                context=context,
            )
        except asyncio.CancelledError:
            if req["state"] == rules.ACCEPTED and req["response"] is response:
                req.update(before)
            self._changed(dt_util.utcnow().timestamp())
            raise
        except Exception as err:
            _LOGGER.warning("Could not do request %s for the user: %r", request_id, err)
            if req["state"] == rules.ACCEPTED and req["response"] is response:
                req.update(before)
            self._changed(dt_util.utcnow().timestamp())
            raise HomeAssistantError("apply_failed") from err
        finally:
            self._toggling_entities.discard(entity_id)
            if lighting:
                self._command_running = False
        self._changed(dt_util.utcnow().timestamp())
        return self._request_view(req)

    # -- The user's answer -------------------------------------------------------

    @callback
    def async_respond_request(
        self,
        request_id: str,
        action: str,
        *,
        user_id: str | None,
        defer: str | None = None,
        reason: str | None = None,
    ) -> dict[str, Any]:
        """Record the user's answer to a pending request. This never changes a device."""
        if action not in RESPONSE_ACTIONS:
            raise HomeAssistantError("invalid_request")
        now = dt_util.utcnow().timestamp()
        self._advance_world(now)
        self._update_requests(now, create=False)
        req = self._find_request(request_id)
        if req is None:
            raise HomeAssistantError("invalid_request")
        if req["state"] != rules.PENDING:
            raise HomeAssistantError("request_not_pending")
        if action == "defer" and defer not in (None, *rules.DEFER_CHOICES):
            raise HomeAssistantError("invalid_request")
        if action == "decline" and reason not in (None, *DECLINE_REASONS):
            raise HomeAssistantError("invalid_request")
        choice = defer or "30m"
        req["response"] = {
            "by": user_id,
            "action": action,
            "reason": reason if action == "decline" else None,
            "at": now,
        }
        req["updated_at"] = now
        if action == "accept":
            until = now + rules.verify_window(req["kind"])
            req.update(state=rules.ACCEPTED, verify_until=until, expires_at=until)
        elif action == "defer":
            evening = datetime.combine(
                self._local(now).date(),
                time(rules.TONIGHT_HOUR),
                tzinfo=self._local(now).tzinfo,
            ).timestamp()
            until = rules.defer_deadline(choice, now, evening)
            req.update(state=rules.DEFERRED, defer_until=until, expires_at=until)
        else:
            self._finish(req, rules.DECLINED, None, now)
        self._changed(now)
        return self._request_view(req)
