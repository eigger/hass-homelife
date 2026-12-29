"""The yard: an open-air space and the short visits residents pay to it (YARD-01).

The yard is a ``Space`` of its own kind with no walls, ceiling, windows or ceiling
lights. The indoor planner never sees it: who is out there is left out of the plan,
the way somebody away is, and only shown here. ``Apartment.indoor_spaces`` and
``indoor_furniture`` are what keep the rest of the house from using it.

Only the visit history persists. After a restart everybody is indoors, and nobody goes
out before the weather has been fair for ``SETTLE_SECONDS`` again. Only a plan tick
changes anything; reads show what the last tick decided.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_conversion import TemperatureConverter

from . import creativity, feelings, outings
from .const import MOVEMENT_SECONDS, PET_KINDS, SNOW_SECONDS
from .room_perception import normalize_sun
from .yard_life import YardLifeMixin

YARD = "yard"

# What may stand in the yard: floor pieces that need no power and no wall, and can
# stay out. The one rule; outdoor-only and both-places pieces are added here later.
YARD_FURNITURE = frozenset(
    {
        "azalea_pot",
        "chair",
        "dining_table",
        "dog_cushion",
        "drying_rack",
        "hammock",
        "jangdokdae",
        "plant",
        "planter_box",
        "pyeongsang",
        "table",
        "tea_table",
    }
)

# Out in the yard only: a new one is put nowhere else. One that stood indoors before
# stays there, is used there and may be moved about its own room.
YARD_ONLY = frozenset({"hammock", "jangdokdae", "pyeongsang"})

# Where a person settles, and what they are shown doing there.
PERSON_SEATS = {"chair": "sit", "pyeongsang": "rest", "hammock": "rest"}
PET_SEATS = {"dog_cushion": "rest"}

DAY_HOURS = range(9, 18)
MIN_ELEVATION = 5.0
# Anything else, a condition that cannot be read included, keeps everybody in.
FAIR_WEATHER = frozenset({"sunny", "partlycloudy", "cloudy", "windy", "windy-variant"})
MIN_CELSIUS = -5.0
MAX_CELSIUS = 30.0
# Fair this long before anybody goes out, so a passing shower does not send them back
# and forth.
SETTLE_SECONDS = 600
# Plan ticks a visit lasts, at least, and how long until the same resident goes again.
VISIT_SLOTS = 4
REST_SECONDS = 1800
# One start in this many ticks, at a tick of the resident's own.
START_EVERY = 6
# Count actual idle arrivals, independently of how long a resident was busy.
SWEEP_ONE_IN = 4
MAX_YARD_HISTORY = 256
WEATHER_SLOTS = 4
MIN_ENERGY = 40
MIN_HUNGER = 40


def yard_allows(kind: str) -> bool:
    """Whether a piece of this kind may be placed in the yard."""
    return kind in YARD_FURNITURE


def indoors_allows(kind: str) -> bool:
    """Whether a piece of this kind may be newly put into a room."""
    return kind not in YARD_ONLY


def _seed(who: str) -> int:
    return sum(map(ord, who))


class YardMixin(YardLifeMixin):
    """Send residents out to the yard and bring them back."""

    def _reset_yard(self) -> None:
        self._yard_visits: dict[str, dict[str, Any]] = {}
        self._yard_idle_starts: dict[str, int] = {}
        self._yard_rest: dict[str, float] = {}
        self._yard_fair_since: float | None = None
        self._yard_slot: int | None = None
        self._wet_since: tuple[str | None, float] = (None, 0)
        self._reset_yard_life()

    def _yard_weather(self) -> tuple[str | None, float | None, float]:
        """The sky, the temperature in °C and since when the sky has been so."""
        source = self._weather_source()
        state = self.hass.states.get(source) if source else None
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE, ""):
            return None, None, 0.0
        value = state.attributes.get("temperature")
        if type(value) not in (int, float):
            value = None
        else:
            unit = state.attributes.get("temperature_unit")
            if unit in TemperatureConverter.VALID_UNITS:
                value = TemperatureConverter.convert(value, unit, "°C")
        return state.state, value, state.last_changed.timestamp()

    def _yard_weather_fair(self) -> bool:
        sky, degrees, _ = self._yard_weather()
        if sky is None:
            # No weather configured at all is distinct from an unreadable source.
            return not self.weather_entity_id and not self.hass.states.async_all(
                "weather"
            )
        return sky in FAIR_WEATHER and (
            degrees is None or MIN_CELSIUS <= degrees <= MAX_CELSIUS
        )

    def _yard_daylight(self, now: float) -> bool:
        """Whether this is a time to be out: daylight with no safety warning."""
        if dt_util.as_local(datetime.fromtimestamp(now, UTC)).hour not in DAY_HOURS:
            return False
        if self.notice_state.get("hazards"):
            return False
        sun = normalize_sun(self.hass.states.get("sun.sun"), now)
        return not (
            sun.valid
            and (
                sun.value["above_horizon"] is False
                or (
                    sun.value["elevation"] is not None
                    and sun.value["elevation"] < MIN_ELEVATION
                )
            )
        )

    def _yard_open(self, now: float) -> bool:
        return self._yard_daylight(now) and self._yard_weather_fair()

    def _wet_event(self, now: float) -> str | None:
        """Only plain rain or snow. Give a snowman the first half hour of snow."""
        if not self._yard_daylight(now):
            return None
        sky, degrees, since = self._yard_weather()
        if degrees is None:
            return None
        if sky == "rainy" and 5 <= degrees <= 30:
            return "rain_walk"
        if (
            sky == "snowy"
            and now - since >= SNOW_SECONDS
            and self._snow_may_be_out(now)
            and self._season(now)[0] == "winter"
        ):
            return "snow_throw"
        return None

    def _clear_path(self, yard, spots) -> bool:
        (x, y), (end_x, end_y) = spots
        for i in range(9):
            px = x + round((end_x - x) * i / 8)
            py = y + round((end_y - y) * i / 8)
            if self._snow_keeps_off(
                px, py, yard
            ) or self.apartment._furniture_position_error(
                yard, "chair", px, py, 0, None, None
            ):
                return False
        return True

    def _play_path(self, yard):
        """Find a clear 1.6-cell stretch, even beside the snowman in a narrow yard."""
        for vertical, length in ((False, yard.width), (True, yard.height)):
            span = round(160 / length)
            for across in (50, 30, 70, 17, 83):
                for start in (50 - span // 2, 15, 85 - span):
                    if not 10 <= start < start + span <= 90:
                        continue
                    spots = ((start, across), (start + span, across))
                    if vertical:
                        spots = tuple((y, x) for x, y in spots)
                    if self._clear_path(yard, spots):
                        return spots
        return None

    def _start_wet_event(self, event, yard, now, slot) -> None:
        """One short walk or snowball game per day, after other yard duties."""
        if not event or self._yard_visits or now - self._wet_since[1] < SETTLE_SECONDS:
            return
        day = self._yard_local(now).date()
        if any(
            event in r["activities"] and self._yard_local(r["at"]).date() == day
            for r in self.yard_history
        ):
            return
        walk = event == "rain_walk"
        if not self._yard_time_for(
            WEATHER_SLOTS, DAY_HOURS if walk else range(9, 16), now
        ):
            return
        figure = self._snow["figure"]
        if not walk and figure and figure["done"] is None:
            return
        players = self._yard_players(now, 1 if walk else 2)
        if not players:
            return
        spots = self._play_path(yard)
        if not spots:
            return
        pair = tuple(member.id for member in players)
        for role, member in enumerate(players):
            self._yard_visits[member.id] = {
                "yard": yard.id,
                "seat": None,
                "until": slot + WEATHER_SLOTS,
                "weather": event,
                "role": role,
                "pair": pair,
                "spots": spots,
            }
            member.planned_activity = "play"

    def _wet_view(self, visit, now):
        turn = (int(now // MOVEMENT_SECONDS) - visit["until"]) % 2
        role = visit["role"]
        walk = visit["weather"] == "rain_walk"
        x, y = visit["spots"][turn if walk else role]
        return {
            "activity": "play",
            "x": x,
            "y": y,
            "yard_step": "rain_walk"
            if walk
            else ("snow_throw" if role == turn else "snow_dodge"),
            "yard_peer_id": None if walk else visit["pair"][1 - role],
        }

    def _yard_settled(self, now: float) -> bool:
        """Whether it has been fair for long enough to go out."""
        since = self._yard_fair_since
        return since is not None and now - since >= SETTLE_SECONDS

    def _yard_may_stay(self, member, now: float) -> bool:
        """Nothing about this resident calls them back indoors."""
        return bool(
            member.kind != "robot"
            and outings.at_home(member, now)
            and outings.stage(member, now) is None
            and not self._onboarding_pinned(member)
            and member.energy >= MIN_ENERGY
            and member.hunger >= MIN_HUNGER
            and not (member.reaction and now < member.reaction.get("until", 0))
            and not member.refuge
            and not feelings.active_temperature_axis(member)
            and not feelings.active_humidity_axis(member)
        )

    def _yard_free_to_go(self, member, now: float, busy: set[str]) -> bool:
        return bool(
            self._yard_may_stay(member, now)
            and member.id not in busy
            and not self._yard_held_indoors(member.id, now)
            and not member.outing
            and member.planned_activity in outings.IDLE_PLANS
            and not (member.creative.goal and member.creative.goal.since_us is not None)
        )

    def _yard_held_indoors(self, who: str, now: float) -> bool:
        """Whether something shown indoors has this resident right now."""
        throw, welcome = self._throw, self._welcome
        return bool(
            who in self._taken_for_look(now)
            or self._sun_naps.get(who, {}).get("at")
            or (throw and now < throw["ends"] and throw["pet"] == who)
            # Nobody sets out from a welcome before it is known who is in it.
            or (welcome.active(now) and (welcome.cast is None or who in welcome.cast))
        )

    def _advance_yard(self, now: float) -> None:
        """End the visits that are over and maybe start one; plan ticks only."""
        yard = self.apartment.yard
        if yard is None:
            self._advance_snowman(None, now, int(now // MOVEMENT_SECONDS))
            for who in self._yard_visits:
                self._stop_yard_garden(who, now)
            self._reset_yard()
            return
        fair = self._yard_open(now)
        wet = None if fair else self._wet_event(now)
        if wet != self._wet_since[0]:
            self._wet_since = (wet, now)
        if not fair:
            self._yard_fair_since = None
        elif self._yard_fair_since is None:
            self._yard_fair_since = now
        slot = int(now // MOVEMENT_SECONDS)
        # Before the others come in: whoever is out already puts the lid on first.
        self._cover_yard_jars(yard, now, slot)
        for who, visit in list(self._yard_visits.items()):
            member = self.apartment.residents.get(who)
            if (
                (
                    not fair
                    and not visit.get("weather")
                    and not self._yard_covering(visit)
                    and not self._snow_keeps(visit, now)
                )
                or member is None
                or visit["yard"] != yard.id
                or slot >= visit["until"]
                or not self._yard_may_stay(member, now)
            ):
                self._stop_yard_garden(who, now)
                self._settle_snow(who)
                del self._yard_visits[who]
                self._yard_rest[who] = now + REST_SECONDS
        # A cancelled or interrupted game brings both players in on this tick.
        for who, visit in list(self._yard_visits.items()):
            if visit.get("weather") and (
                visit["weather"] != wet
                or any(
                    self._yard_visits.get(peer, {}).get("weather") != wet
                    for peer in visit["pair"]
                )
                or not self._clear_path(yard, visit["spots"])
            ):
                del self._yard_visits[who]
                self._yard_rest[who] = now + REST_SECONDS
        self._advance_yard_tasks(yard, now, slot)
        self._advance_snowman(yard, now, slot)
        self._start_wet_event(wet, yard, now, slot)
        if fair:
            self._start_yard_looks(yard, now, slot)
        if not self._yard_settled(now):
            return
        # Who sets out is decided once a tick. The plan just made changes who is
        # idle, so a second look at the same moment (a read) would send more out.
        if slot == self._yard_slot:
            return
        self._yard_slot = slot
        room = max(1, len(self.apartment.residents) // 2)
        busy = self._outing_busy()
        for who, member in sorted(self.apartment.residents.items()):
            if len(self._yard_visits) >= room:
                break
            if (
                who in self._yard_visits
                or now < self._yard_rest.get(who, 0)
                or (slot + _seed(who)) % START_EVERY
                or not self._yard_free_to_go(member, now, busy)
            ):
                continue
            self._yard_visits[who] = {
                "yard": yard.id,
                "until": slot + VISIT_SLOTS + _seed(who) % 3,
                "seat": self._yard_seat(member, yard.id),
            }
            member.planned_activity = "play" if member.kind in PET_KINDS else "rest"
            self._start_yard_task(member, yard, now, slot, room, busy)
            # Only with nothing else to do out there; pets never (MOT-13).
            if member.kind not in PET_KINDS and not self._yard_visits[who].get("task"):
                count = self._yard_idle_starts.get(who, 0)
                self._yard_idle_starts[who] = count + 1
                if count % SWEEP_ONE_IN == 0:
                    self._start_yard_sweep(member, yard, now, slot)

    def _record_yard_visits(self, views: list[dict], now: float) -> bool:
        """Record each arrival once, including invited companions and snow builders."""
        changed = False
        for view in views:
            who = view["id"]
            visit = self._yard_visits[who]
            if "record" not in visit:
                visit["record"] = {
                    "at": now,
                    "resident_id": who,
                    "room_id": visit["yard"],
                    "activities": [],
                }
                self.yard_history.append(visit["record"])
                del self.yard_history[:-MAX_YARD_HISTORY]
            activities = visit["record"]["activities"]
            action = (
                view.get("yard_step")
                or view.get("shared_step")
                or view.get("household_step")
                or view["activity"]
            )
            if action not in activities:
                activities.append(action)
                changed = True
        return changed

    def _yard_seat(self, member, yard_id: str) -> str | None:
        """A free place to settle, one visitor to a piece."""
        seats = PET_SEATS if member.kind in PET_KINDS else PERSON_SEATS
        taken = self._yard_taken()
        return next(
            (
                item.id
                for item in sorted(
                    self.apartment.furniture.values(), key=lambda item: item.id
                )
                if item.room_id == yard_id
                and item.kind in seats
                and item.id not in taken
            ),
            None,
        )

    def _yard_guests(self, now: float) -> set[str]:
        """Who is shown in the yard; an edit since the last tick is honored at once."""
        yard = self.apartment.yard
        if yard is None:
            return set()
        return {
            who
            for who, visit in self._yard_visits.items()
            if visit["yard"] == yard.id
            and (member := self.apartment.residents.get(who))
            and outings.at_home(member, now)
        }

    def _yard_beside_snowman(self, yard, x: int, y: int, index: int):
        """A free spot, moved aside if the snowman stands on it."""
        if not self._snow_keeps_off(x, y, yard):
            return x, y
        clear = [
            (across, down)
            for down in (80, 20)
            for across in (20, 80, 35, 65, 50)
            if not self._snow_keeps_off(across, down, yard)
        ]
        return clear[index % len(clear)] if clear else (x, y)

    def _yard_views(self, now: float) -> list[dict[str, Any]]:
        views = []
        yard = self.apartment.yard
        for index, who in enumerate(sorted(self._yard_guests(now))):
            member = self.apartment.residents[who]
            visit = self._yard_visits[who]
            pet = member.kind in PET_KINDS
            item = self.apartment.furniture.get(visit["seat"])
            if item and item.room_id != visit["yard"]:
                item = None
            seats = PET_SEATS if pet else PERSON_SEATS
            if item:
                activity, x, y = seats.get(item.kind, "rest"), item.x, item.y
            else:
                # Spots along the yard, far enough apart for bodies not to meet.
                activity = "play" if pet else "fresh_air"
                x = 25 + (_seed(who) % 2) * 10 + (index % 3) * 20
                y = 30 + (index // 3 + index % 2) * 20
                x, y = self._yard_beside_snowman(yard, x, y, index)
            fields = {
                "activity": activity,
                "x": x,
                "y": y,
                "furniture_id": item.id if item else None,
                "furniture_kind": item.kind if item else None,
            }
            fields.update(
                self._wet_view(visit, now)
                if visit.get("weather")
                else self._yard_doing(who, visit, now)
            )
            view = {
                **self._away_view(member, now),
                "current_room_id": visit["yard"],
                "away": False,
                "in_yard": True,
                **fields,
                "comfort": "cozy",
                "player": self._player_snapshot(
                    member.player_last_at,
                    member.player_reaction,
                    member.player_reaction_until,
                    now,
                ),
            }
            if view["activity"] == "create":
                creativity.scene_view(self.apartment, view)
            views.append(view)
        return views
