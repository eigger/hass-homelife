"""Potted plants with a real soil-moisture sensor (HA-07).

A pot with anything linked to it is a real plant, so nobody pretends to water it. Its
leaves and soil follow the sensor, one person looks at it when it is dry, and one is
glad once when it has been watered.

Everything here is kept in memory only. No moisture value or time is saved, and what a
resident does about a pot only changes what screens are shown: no plan, need, memory,
journal or diagnostic history knows of it. Only the pot's own dryness threshold, which
the user chose, is saved (see ``Apartment.soil_thresholds``).
"""

import math
from typing import Any

from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT, PERCENTAGE
from homeassistant.core import State, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from . import hazards, outings
from .const import SOIL_THRESHOLD_RANGE

PLANT = "plant"
CHECK = "check_soil"
CHEER = "plant_cheer"

DEFAULT_THRESHOLD = 20
RECOVERY = 5  # back to normal this far above the threshold
STALE_SECONDS = 6 * 3600.0
RISE = 5  # a rise this large within the window is somebody watering
RISE_WINDOW = 3600.0
# One watering is one reaction: another is only counted after this long without a rise.
WATER_QUIET = 6 * 3600.0
# A value written while HA starts or a sensor reconnects may be a restored or retained
# one, so it is neither shown as fresh at startup nor counted as watering for this long.
SETTLE_SECONDS = 600.0
CHECK_SECONDS = 30.0
CHEER_SECONDS = 30.0
CHEER_WAIT = 600.0  # nobody free for this long: the moment has passed
CHECK_EVERY = 3600.0
CHECK_LIMIT = 3  # per dry spell
# The idle things a person can be called away from.
IDLE = frozenset(
    (
        "rest",
        "sit",
        "play",
        "read",
        "window",
        "listen",
        "computer",
        "tv",
        "watch_game",
        "sweep",
    )
)
BUSY_KEYS = (
    "social_peer_id",
    "shared_step",
    "shared_id",
    "event_id",
    "ball_step",
    "pet_partner_id",
    "pet_care_step",
    "household_step",
    "exercise_step",
    "coping",
)


def linked_pots(apartment) -> frozenset[str]:
    """Pots that stand for a real plant: anything at all is linked to them."""
    return frozenset(
        item.id
        for item in apartment.furniture.values()
        if item.kind == PLANT and apartment.bindings.get(f"furniture:{item.id}")
    )


def moisture(state: State | None) -> float | None:
    """The soil moisture of a sensor state, or None when it is not one."""
    if (
        state is None
        or state.domain != "sensor"
        or state.attributes.get("device_class") != "moisture"
        or state.attributes.get(ATTR_UNIT_OF_MEASUREMENT) != PERCENTAGE
    ):
        return None
    try:
        value = float(state.state)
    except ValueError:
        return None
    return value if math.isfinite(value) and 0 <= value <= 100 else None


class PlantsMixin:
    """Read the soil of linked pots and let one person look after each."""

    def _reset_plants(self) -> None:
        self._plants_started = False
        self._plant_sensors: dict[str, str] = {}  # pot ID -> sensor
        self._soil: dict[str, dict[str, Any]] = {}  # sensor -> what was watched
        self._soil_dry: dict[str, bool] = {}
        self._soil_checks: dict[str, dict[str, float]] = {}
        self._cheers: dict[str, float] = {}  # sensor -> until when somebody may cheer
        self._plant_looks: dict[str, dict[str, Any]] = {}

    @callback
    def _index_plants(self, now: float) -> None:
        """Follow the sensor of each linked pot. Called when links or roles change."""
        sensors = {}
        for item_id in sorted(linked_pots(self.apartment)):
            key = f"furniture:{item_id}"
            signal = self._roles.get(key, {}).get("moisture")
            entity_id = signal.entity_id if signal else self.apartment.bindings[key]
            if entity_id.startswith("sensor."):
                sensors[item_id] = entity_id
        watched = {}
        for entity_id in sensors.values():
            # What was there when HomeLife started is not trusted until reported again.
            since = 0.0 if self._plants_started else now + SETTLE_SECONDS
            watched[entity_id] = self._soil.get(entity_id) or {
                "since": since,
                "settle": since,
                "history": [],
                "quiet": 0.0,
                "watered": 0.0,
            }
        for item_id, entity_id in sensors.items():
            if self._plant_sensors.get(item_id) != entity_id:
                self._soil_dry.pop(item_id, None)
                self._soil_checks.pop(item_id, None)
                value = moisture(self.hass.states.get(entity_id))
                if value is not None:
                    self._soil_dry[item_id] = value < self._soil_threshold(item_id)
        for pots in (self._soil_dry, self._soil_checks):
            for item_id in set(pots) - set(sensors):
                del pots[item_id]
        self._plant_sensors = sensors
        self._soil = watched
        self._cheers = {key: at for key, at in self._cheers.items() if key in watched}
        self._plants_started = True

    def _soil_threshold(self, item_id: str) -> int:
        return self.apartment.soil_thresholds.get(item_id, DEFAULT_THRESHOLD)

    @callback
    def async_set_soil_threshold(self, item_id: str, threshold: int) -> None:
        """Choose how dry one pot may get before it shows it."""
        item = self.apartment.furniture.get(item_id)
        if item is None or item.kind != PLANT:
            raise HomeAssistantError("invalid_furniture")
        low, high = SOIL_THRESHOLD_RANGE
        if type(threshold) is not int or not low <= threshold <= high:
            raise HomeAssistantError("invalid_threshold")
        self.apartment.soil_thresholds[item_id] = threshold
        entity_id = self._plant_sensors.get(item_id)
        value = moisture(self.hass.states.get(entity_id)) if entity_id else None
        if value is not None:
            self._soil_dry[item_id] = value < threshold
        self._soil_checks.pop(item_id, None)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def _observe_moisture(
        self, entity_id: str, old: State | None, new: State | None, now: float
    ) -> None:
        """Record a change of a watched sensor: the only place watering is judged."""
        watched = self._soil.get(entity_id)
        if watched is None:
            return
        before, after = moisture(old), moisture(new)
        if after is not None:
            for item_id, sensor in self._plant_sensors.items():
                if sensor == entity_id:
                    threshold = self._soil_threshold(item_id)
                    dry = after < threshold or (
                        self._soil_dry.get(item_id, False)
                        and after < threshold + RECOVERY
                    )
                    self._soil_dry[item_id] = dry
                    if not dry:
                        self._soil_checks.pop(item_id, None)
        if before is None:
            # First connection or back from unavailable: nothing to compare with.
            watched["settle"] = max(watched["settle"], now + SETTLE_SECONDS)
        reported = old.last_reported.timestamp() if old else 0.0
        if (
            before is None
            or after is None
            or now < watched["settle"]
            or reported < watched["since"]
            or now - reported > STALE_SECONDS
        ):
            watched["history"] = []
            return
        history = [
            entry for entry in watched["history"] if entry[0] >= now - RISE_WINDOW
        ]
        history.append((now, before))
        watched["history"] = history
        if after - min(value for _, value in history) < RISE:
            return
        if now >= watched["quiet"]:
            watched["watered"] = now + RISE_WINDOW
            self._cheers[entity_id] = now + CHEER_WAIT
            for item_id, sensor in self._plant_sensors.items():
                if sensor == entity_id:
                    self._soil_checks.pop(item_id, None)
        watched["quiet"] = now + WATER_QUIET

    def _fresh_moisture(self, item_id: str, now: float) -> float | None:
        entity_id = self._plant_sensors.get(item_id)
        state = self.hass.states.get(entity_id) if entity_id else None
        value = moisture(state)
        if value is None:
            return None
        reported = state.last_reported.timestamp()
        if reported < self._soil[entity_id]["since"] or now - reported > STALE_SECONDS:
            return None
        return value

    def _soil_stage(self, item_id: str, now: float) -> str | None:
        """What a pot looks like: "fine", "dry", "parched", or None without a reading."""
        value = self._fresh_moisture(item_id, now)
        if value is None:
            return None
        if now < self._soil[self._plant_sensors[item_id]]["watered"]:
            return (
                "fine"  # just watered: the leaves come back before the soil is soaked
            )
        threshold = self._soil_threshold(item_id)
        if not (
            value < threshold
            or (self._soil_dry.get(item_id) and value < threshold + RECOVERY)
        ):
            return "fine"
        return "parched" if value < threshold / 2 else "dry"

    def _plant_eligible(self, plan: dict[str, Any], now: float) -> bool:
        """Whether a resident's plan can be interrupted for a look at a plant."""
        member = self.apartment.residents[plan["id"]]
        return bool(
            member.kind.startswith("person_")
            and outings.at_home(member, now)
            and not hazards.asleep(plan)
            and plan["activity"] in IDLE
            and not any(plan.get(key) for key in BUSY_KEYS)
            and not plan["player"]["reaction"]
            and not (member.creative.goal and member.creative.goal.since_us is not None)
            and min(plan["needs"]["energy"], plan["needs"]["hunger"]) > 30
            and plan["id"] not in self._looks
        )

    @callback
    def _start_plant_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Send one person to each pot that has something to say.

        ``plans`` are the ones about to be shown. With nobody free among them, no
        cheer or check is used up.
        """
        stages = {
            item_id: self._soil_stage(item_id, now) for item_id in self._plant_sensors
        }
        self._plant_looks = {
            who: look
            for who, look in self._plant_looks.items()
            if now < look["until"]
            and look["furniture_id"] in stages
            and (look["activity"] == CHEER or stages[look["furniture_id"]] != "fine")
        }
        self._cheers = {key: at for key, at in self._cheers.items() if now < at}
        due = []
        for item_id, entity_id in self._plant_sensors.items():
            check = self._soil_checks.get(item_id, {"count": 0, "next": 0.0})
            if entity_id in self._cheers:
                due.append((item_id, CHEER))
            elif (
                stages[item_id] in ("dry", "parched")
                and check["count"] < CHECK_LIMIT
                and now >= check["next"]
            ):
                due.append((item_id, CHECK))
        if not due or self._welcome.active(now):
            return
        from .room_snapshot import _Seats

        seats = _Seats()
        busy = {look["furniture_id"] for look in self._plant_looks.values()}
        # Somebody already shown minding the air finishes that first (see air.py).
        minding = {who for who, look in self._air_looks.items() if now < look["until"]}
        for plan in plans:
            if plan["id"] not in self._plant_looks and (
                item := self.apartment.furniture.get(plan["furniture_id"])
            ):
                seats.take(item, plan["id"])
        for item_id, activity in due:
            entity_id = self._plant_sensors[item_id]
            item = self.apartment.furniture[item_id]
            if activity == CHEER and entity_id not in self._cheers:
                continue  # already cheered at another pot of the same sensor
            if item_id in busy or seats.full(item):
                continue
            free = [
                plan
                for plan in plans
                if plan["id"] not in self._plant_looks
                and plan["id"] not in minding
                and self._plant_eligible(plan, now)
                # A dry pot is noticed by somebody there; good news calls them in.
                and (activity == CHEER or plan["current_room_id"] == item.room_id)
            ]
            if not free:
                continue
            plan = min(
                free, key=lambda p: (p["current_room_id"] != item.room_id, p["id"])
            )
            seats.take(item, plan["id"])
            if activity == CHEER:
                del self._cheers[entity_id]
                seconds = CHEER_SECONDS
            else:
                count = self._soil_checks.get(item_id, {}).get("count", 0)
                self._soil_checks[item_id] = {
                    "count": count + 1,
                    "next": now + CHECK_EVERY,
                }
                seconds = CHECK_SECONDS
            self._plant_looks[plan["id"]] = {
                "activity": activity,
                "until": now + seconds,
                "current_room_id": item.room_id,
                "x": item.x,
                "y": min(84, item.y + 14),
                "furniture_id": item.id,
                "furniture_kind": item.kind,
                "opening_id": None,
            }
            self._wake_by(now + seconds)

    @callback
    def _show_plant_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Replace, on screen only, what a resident looking at a pot was shown doing."""
        for index, plan in enumerate(plans):
            look = self._plant_looks.get(plan["id"])
            if (
                not look
                or now >= look["until"]
                or look["furniture_id"] not in self.apartment.furniture
                or not self._plant_eligible(plan, now)
            ):
                continue
            member = self.apartment.residents[plan["id"]]
            plans[index] = {
                **self._member_view(member),
                **{key: plan[key] for key in ("player", "needs", "adaptation")},
                **{k: v for k, v in look.items() if k != "until"},
                "seat_index": None,
                "social_peer_id": None,
                "comfort": None,
                "coping": None,
                "daily_talk": None,
                "daily_story": None,
                "memory_recall": None,
            }

    def _plant_deadlines(self, now: float):
        """When a look ends, a reading goes stale or the next check is due."""
        yield from (look["until"] for look in self._plant_looks.values())
        yield from (check["next"] for check in self._soil_checks.values())
        for entity_id, watched in self._soil.items():
            yield watched["since"]
            yield watched["watered"]
            if state := self.hass.states.get(entity_id):
                yield state.last_reported.timestamp() + STALE_SECONDS + 1
