"""Resident notices the user may read but need not answer, and the away summary.

Notices are plain messages (rain tomorrow, a window left open). They are made
here, once, and shared by every browser; nothing in this module controls a
device. The away summary lists what ended while a user was not looking.
"""

from typing import Any
from uuid import uuid4

from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from . import hazards
from . import requests_rules as rules
from .feelings import unit
from .room_environment import RAIN_CONDITIONS

NOTICE_KINDS = ("rain_forecast", "window_open", "adapted")
ADAPTED_CHANCE = (
    0.5  # of the days a resident could say it (decided per resident and day)
)
ADAPTED_SECONDS = 12 * 3600.0  # an adaptation remark is only worth reading for a while
MAX_NOTICES = 10
MAX_AWAY_ITEMS = 5
MAX_SEEN_USERS = 20
WINDOW_REPEAT_SECONDS = 30.0  # a window reopened this soon is the same episode
FORECAST_CHECK_SECONDS = 600.0
AWAY_OUTCOMES = {
    rules.EXPIRED: "expired",
    rules.CANCELLED: "cancelled",
}


def clean_notices(raw: Any) -> list[dict[str, Any]]:
    """Keep only well-formed saved notices."""
    result = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        created = item.get("created_at")
        if (
            not isinstance(item.get("id"), str)
            or item.get("kind") not in NOTICE_KINDS
            or isinstance(created, bool)
            or not isinstance(created, (int, float))
        ):
            continue
        resident_id = item.get("resident_id")
        params = item.get("params")
        result.append(
            {
                "id": item["id"],
                "kind": item["kind"],
                "resident_id": resident_id if isinstance(resident_id, str) else None,
                "params": dict(params) if isinstance(params, dict) else {},
                "created_at": float(created),
            }
        )
    return result[-MAX_NOTICES:]


def clean_notice_state(raw: Any) -> dict[str, Any]:
    """Return the well-formed record of what has already been announced."""
    source = raw if isinstance(raw, dict) else {}
    forecast = source.get("forecast_date")
    windows = source.get("windows_open")
    adapted = source.get("adapted")
    return {
        "hazards": hazards.clean_hazards(source.get("hazards")),
        "adapted": {
            key: value
            for key, value in (adapted if isinstance(adapted, dict) else {}).items()
            if isinstance(key, str) and isinstance(value, str)
        },
        "forecast_date": forecast if isinstance(forecast, str) else None,
        "windows_open": sorted(
            {item for item in windows if isinstance(item, str)}
            if isinstance(windows, list)
            else set()
        ),
    }


def clean_last_seen(raw: Any) -> dict[str, float]:
    """Return when each user last looked at the panel."""
    if not isinstance(raw, dict):
        return {}
    seen = {
        key: float(value)
        for key, value in raw.items()
        if isinstance(key, str)
        and not isinstance(value, bool)
        and isinstance(value, (int, float))
        and value == value
    }
    newest = sorted(seen, key=seen.get)[-MAX_SEEN_USERS:]
    return {key: seen[key] for key in newest}


class NoticesMixin:
    """Backend-made resident messages and the away summary."""

    # -- Choosing who speaks (deterministic, so every browser agrees) ----------

    def _awake_residents(self, now: float) -> list[dict[str, Any]]:
        infos = self._evaluate_residents(now, self._lit_rooms(), update_plan=False)
        return sorted(
            (
                item
                for item in infos
                if item["activity"] not in ("sleep", "nap", "charge")
            ),
            key=lambda item: item["id"],
        )

    def _window_speaker(self, room_id: str, now: float) -> str | None:
        """The awake resident in that room, else an awake social one."""
        awake = self._awake_residents(now)
        speaker = next(
            (item for item in awake if item["current_room_id"] == room_id), None
        ) or next((item for item in awake if item["personality"] == "social"), None)
        return speaker["id"] if speaker else None

    def _rain_speaker(self, now: float) -> str | None:
        """An awake playful resident, who likes to announce the weather."""
        speaker = next(
            (
                item
                for item in self._awake_residents(now)
                if item["personality"] == "playful"
            ),
            None,
        )
        return speaker["id"] if speaker else None

    # -- Making notices --------------------------------------------------------

    @callback
    def _add_notice(
        self, kind: str, resident_id: str | None, params: dict[str, Any], now: float
    ) -> None:
        self.notices.append(
            {
                "id": f"nt_{uuid4().hex[:10]}",
                "kind": kind,
                "resident_id": resident_id,
                "params": params,
                "created_at": now,
            }
        )
        self.notices = self.notices[-MAX_NOTICES:]

    @callback
    def _update_window_notices(self, now: float) -> bool:
        """One notice per window opening episode; it goes away when the window closes.

        Returns whether anything changed (and needs saving).
        """
        ids_before = [notice["id"] for notice in self.notices]
        readings = self._sensor_readings(self._room_sensor_sources)
        windows: dict[str, tuple[str, str]] = {}
        for room_id, sensors in sorted(readings.items()):
            for reading in sensors:
                if reading["device_class"] == "window":
                    windows.setdefault(
                        reading["entity_id"], (room_id, reading["state"])
                    )
        announced = set(self.notice_state["windows_open"])
        before = set(announced)
        raining = False
        source = self._weather_source()
        if source and (state := self.hass.states.get(source)):
            raining = state.state in RAIN_CONDITIONS
        for entity_id, (room_id, value) in windows.items():
            if value == "closed" and entity_id in announced:
                announced.discard(entity_id)
                self._window_closed_at[entity_id] = now
                self.notices = [
                    notice
                    for notice in self.notices
                    if not (
                        notice["kind"] == "window_open"
                        and notice["params"].get("entity_id") == entity_id
                    )
                ]
            elif value == "open" and entity_id not in announced:
                announced.add(entity_id)
                closed_at = self._window_closed_at.pop(entity_id, None)
                if closed_at is None or now - closed_at >= WINDOW_REPEAT_SECONDS:
                    self._add_notice(
                        "window_open",
                        self._window_speaker(room_id, now),
                        {"room_id": room_id, "entity_id": entity_id, "rain": raining},
                        now,
                    )
        # A window that is no longer a sensor here cannot be open or announced.
        announced &= set(windows)
        for entity_id in set(self._window_closed_at) - set(windows):
            del self._window_closed_at[entity_id]
        self.notices = [
            notice
            for notice in self.notices
            if notice["kind"] != "window_open"
            or notice["params"].get("entity_id") in windows
        ]
        self.notice_state["windows_open"] = sorted(announced)
        return announced != before or ids_before != [n["id"] for n in self.notices]

    @callback
    def _maybe_adapted_notice(self, member, axis: str, now: float) -> bool:
        """Say, at most once a day, that this resident has grown used to coping.

        Purely informational. Whether a given resident speaks on a given day is
        decided from their id and the date, so every look gives the same answer.
        """
        entry = member.discomfort.get(axis)
        coping = entry.get("coping") if entry else None
        today = self._local(now).date().isoformat()
        adapted = self.notice_state["adapted"]
        if (
            not coping
            or adapted.get(member.id) == today
            or unit(f"adapted:{member.id}:{today}") >= ADAPTED_CHANCE
        ):
            return False
        adapted[member.id] = today
        self._add_notice("adapted", member.id, {"coping": coping, "axis": axis}, now)
        return True

    @callback
    def _expire_notices(self, now: float) -> None:
        """A rain notice is about one day; it ends once that day is over."""
        today = self._local(now).date().isoformat()
        self.notices = [
            notice
            for notice in self.notices
            if (
                notice["kind"] != "rain_forecast"
                or str(notice["params"].get("date", today)) >= today
            )
            and (
                notice["kind"] != "adapted"
                or now - notice["created_at"] < ADAPTED_SECONDS
            )
        ]

    @callback
    def _refresh_notices(self, now: float) -> None:
        """Bring the notices up to date and save if they changed."""
        self._expire_notices(now)
        changed = self._update_hazards()
        if self._update_window_notices(now) or changed:
            self.store.async_delay_save(self._storage_data, 1)
        self._start_looks(now)
        self._start_plant_looks(now)

    async def async_refresh_forecast_notice(self) -> None:
        """Announce rain tomorrow once for that date, from the shared forecast."""
        world_id = self.world_id
        forecast = await self.async_tomorrow_forecast()
        date = forecast.get("date")
        if (
            self._stopped
            or world_id != self.world_id
            or forecast.get("rain") is not True
            or not isinstance(date, str)
            or self.notice_state["forecast_date"] == date
        ):
            return
        now = dt_util.utcnow().timestamp()
        self.notice_state["forecast_date"] = date
        self._add_notice(
            "rain_forecast",
            self._rain_speaker(now),
            {"date": date, "entity_id": forecast.get("entity_id")},
            now,
        )
        self._changed(now)

    @callback
    def request_forecast_check(self, now: float | None = None) -> None:
        """Look at the forecast soon, at most every few minutes, in the background."""
        now = dt_util.utcnow().timestamp() if now is None else now
        if (
            self._stopped
            or self._forecast_checking
            or now - self._forecast_checked_at < FORECAST_CHECK_SECONDS
        ):
            return
        self._forecast_checked_at = now
        self._forecast_checking = True

        async def check() -> None:
            try:
                await self.async_refresh_forecast_notice()
            except HomeAssistantError:
                pass
            finally:
                self._forecast_checking = False
                self._forecast_task = None

        self._forecast_task = self.hass.async_create_background_task(
            check(), "homelife forecast notice"
        )

    @callback
    def async_dismiss_notice(self, notice_id: str) -> None:
        """Remove a notice for everyone; it is not announced again this episode."""
        for record in self.notice_state["hazards"].values():
            if record["id"] == notice_id and not record["dismissed"]:
                record["dismissed"] = True
                self._changed(dt_util.utcnow().timestamp())
                return
        if not any(notice["id"] == notice_id for notice in self.notices):
            raise HomeAssistantError("invalid_notice")
        self.notices = [n for n in self.notices if n["id"] != notice_id]
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def _notices_snapshot(self) -> list[dict[str, Any]]:
        """Safety notices first, derived from what is detected, then the rest.

        They are not part of ``notices``, so no newer message can push one out, and
        neither quiet hours nor a daily limit applies to them.
        """
        safety = sorted(
            (
                (hazards.CLASSES.index(record["hazard"]), entity_id, record)
                for entity_id, record in self.notice_state["hazards"].items()
                if not record["dismissed"]
            ),
        )
        return [
            {
                "id": record["id"],
                "kind": hazards.NOTICE_KIND,
                "resident_id": None,
                "params": {
                    "entity_id": entity_id,
                    "room_id": record["room_id"],
                    "hazard": record["hazard"],
                    "unknown": record["unknown"],
                },
            }
            for _, entity_id, record in safety
        ] + [{**notice, "params": dict(notice["params"])} for notice in self.notices]

    # -- While you were away -----------------------------------------------------

    @callback
    def async_mark_seen(self, user_id: str | None, now: float | None = None) -> None:
        """Remember that this user has just looked, so only later news is new."""
        if not user_id:
            return
        now = dt_util.utcnow().timestamp() if now is None else now
        self.last_seen[user_id] = now
        self.last_seen = clean_last_seen(self.last_seen)
        self.store.async_delay_save(self._storage_data, 1)

    @callback
    def async_away_summary(
        self, user_id: str | None, now: float | None = None
    ) -> list[dict[str, Any]]:
        """Requests that ended since this user last looked, newest first, then mark seen."""
        now = dt_util.utcnow().timestamp() if now is None else now
        self._update_requests(now, create=False)
        last = self.last_seen.get(user_id) if user_id else None
        items = []
        if last is not None:
            for req in self.requests:
                if req["updated_at"] <= last:
                    continue
                if req["state"] in AWAY_OUTCOMES:
                    outcome = AWAY_OUTCOMES[req["state"]]
                elif (
                    req["state"] == rules.RESOLVED and req["resolution"] == "naturally"
                ):
                    outcome = "naturally"
                else:
                    continue
                member = self.apartment.residents.get(req["resident_id"])
                items.append(
                    {
                        "id": req["id"],
                        "kind": req["kind"],
                        "outcome": outcome,
                        "resident_id": req["resident_id"],
                        "resident_name": member.name if member else "",
                        "at": req["updated_at"],
                    }
                )
        self.async_mark_seen(user_id, now)
        items.sort(key=lambda item: item["at"], reverse=True)
        return items[:MAX_AWAY_ITEMS]
