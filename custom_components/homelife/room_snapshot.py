"""Building the state snapshot sent to the frontend."""

from copy import deepcopy
from dataclasses import fields
from datetime import UTC, datetime
from typing import Any

from homeassistant.components.light import DOMAIN as LIGHT_DOMAIN
from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    STATE_ON,
)
from homeassistant.core import (
    callback,
)
from homeassistant.util import dt as dt_util

from . import (
    christmas,
    creativity,
    cycles,
    energy,
    feelings,
    jangdok,
    memo,
    outings,
    pet_devices,
    snowman,
    water_heater,
)
from .apartment import (
    FURNITURE_SIZES,
    PLACED_OPENING_KINDS,
    PROP_SIZES,
    ROOM_SIZES,
)
from .appliances import (
    DOCKED,
    door_open,
    vacuum_actions,
    vacuum_areas,
    vacuum_mopping,
    vacuum_phase,
)
from .choice import (
    LEISURE_ACTIVITIES,
)
from .const import MOVEMENT_SECONDS, ROOM_ID
from .device_roles import LINK_DOMAINS as SHOWN_ONLY
from .direct_play import throw_site
from .hazards import is_hazard
from .planner import decide, joint_events
from .planner.const import (
    BATTERY_BOX,
    CHORES,
    DOORBELL,
    FAN_KINDS,
    HEATER,
    HUMIDIFIER,
    NO_REAL_STATE,
    PET_BED,
    ROBOT_VACUUM,
    THERMOMETER,
    UNLOAD_ACTIVITIES,
    WATER_PURIFIER,
)
from .plants import PLANT, SOIL_KINDS
from .room_choice import ChoiceMixin
from .room_perception import OCCUPANCY_CLASSES, normalize_temperature, normalize_weather
from .room_photos import PhotosMixin
from .room_snacks import SnacksMixin
from .routine import (
    is_night,
)
from .signals import (
    doorbell_ringing,
    low_battery,
    thermostat_action,
)
from .snowman import SnowmanMixin
from .yard import YARD_FURNITURE, YARD_ONLY, YardMixin

# Saved bookkeeping of a work that no screen needs.
WORK_INTERNALS = (
    "sequence",
    "skill_after",
    "coauthor_skill_after",
    "extra_skill",
    "sources",
    "booked",
)


def _add_light_temperature(item: dict[str, Any], value: Any) -> None:
    """Forward the optional light color for rendering without persisting it."""
    if type(value) is int and 0 < value <= 100_000:
        item["color_temp_kelvin"] = value


# Parts of a resident that are not sent as they are: growth and creative work stay home,
# the dream and the trip have a short public view of their own.
_KEPT_HOME = frozenset({"growth", "creative", "sleep_dream", "outing", "relationship"})


def _copied(value):
    """Saved data (nested dicts and lists of plain values) as a copy of its own."""
    if isinstance(value, dict):
        return {key: _copied(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_copied(item) for item in value]
    return value


class SnapshotMixin(ChoiceMixin, SnowmanMixin, YardMixin, PhotosMixin, SnacksMixin):
    """Building the state snapshot sent to the frontend."""

    @staticmethod
    def _member_view(member) -> dict[str, Any]:
        """The saved resident as a snapshot sends it: internals of growth and stories stay home."""
        # Only what is sent is copied: this runs for everybody on every plan.
        view = {
            item.name: _copied(getattr(member, item.name))
            for item in fields(member)
            if item.name not in _KEPT_HOME
        }
        if project := creativity.project_view(member):
            view["project"] = project
        view["relationship"] = {
            key: _copied(value)
            for key, value in member.relationship.items()
            if key not in ("events", "story")
        }
        return view

    @callback
    def snapshot(self, now: float, *, advance: bool = True) -> dict[str, Any]:
        """Read the authoritative room for both camera views."""
        state = (
            self.hass.states.get(self.onboarding.light_id)
            if self.onboarding.light_id
            else None
        )
        season = self._record_season(now) if advance else self._season(now)[0]
        events = self.events.view(now)
        self._mark_yard_visitor(events, now)
        if nest := self._nest_view(now):
            events["nest"] = nest
        return {
            "id": ROOM_ID,
            "world_id": self.world_id,
            "season": season,
            "events": events,
            "event_time": now,
            "weather_entity_id": self.weather_entity_id,
            "apartment": self._apartment_snapshot(now, advance=advance),
            "lamp": {
                "id": "lamp",
                "entity_id": self.onboarding.light_id,
                "name": state.name if state else self.onboarding.light_id,
                "state": self.light,
                "room_id": self.lamp_room_id or ROOM_ID,
                "position": list(self.lamp_position) if self.lamp_position else None,
                "hidden": self.lamp_hidden,
                **self._object_controls(self.onboarding.light_id),
            },
            "onboarding": {
                "state": self.onboarding.state,
                "light_id": self.onboarding.light_id,
            },
            "traces": [dict(trace) for trace in self.traces],
            "environment": self._environment_snapshot(),
            "environment_view": self.perceive(now).as_dict(),
            "room_sensors": self._sensor_readings(self._room_sensor_sources),
            "area_sensors": self._sensor_readings(self._area_sensor_sources),
            "local_date": dt_util.as_local(datetime.fromtimestamp(now, UTC))
            .date()
            .isoformat(),
            "journal": list(self.journal),
            "memories": list(self.memories),
            "newsletters": self.newsletters.view(now),
            "memory_book": self.memory_book.view(),
            **({"photos": photos} if (photos := self._photos_view()) else {}),
            "unlocks": sorted(self.unlocks),
            "requests": self._requests_snapshot(),
            "notices": self._notices_snapshot(),
            "request_settings": dict(self.request_settings),
        }

    def _room_temperatures(self) -> dict[str, float]:
        """Read temperature sensors and climate current_temperature per room in °C."""
        readings = self._room_temperature_readings(dt_util.utcnow().timestamp())
        return {
            room_id: reading.value
            for room_id, reading in readings.items()
            if reading.valid
        }

    def _weather_condition(self) -> str | None:
        reading = normalize_weather(self._weather_state(), dt_util.utcnow().timestamp())
        return reading.value if reading.valid else None

    def _environment_snapshot(self) -> dict[str, Any]:
        environment = {
            "room_temperatures": self._room_temperatures(),
            "weather": self._weather_condition(),
        }
        if any(item.kind == BATTERY_BOX for item in self.apartment.indoor_furniture()):
            # How many batteries are low somewhere, for the battery box's light; no names.
            environment["low_batteries"] = self._low_battery_count()
        return environment

    def _low_battery_count(self) -> int:
        return sum(
            1
            for domain in ("sensor", "binary_sensor")
            for state in self.hass.states.async_all(domain)
            if low_battery(state)
        )

    def _window_shade(self, opening_id: str, clock: datetime) -> dict:
        """A window's treatment as the screen draws it.

        A linked layer that stops answering keeps the place it was last seen in;
        only the drawing uses that, and it is marked unknown.
        """
        seen = self.__dict__.setdefault("_shade_seen", {})
        layers = {}
        for layer, position in self._shade_positions(opening_id, clock).items():
            where = (opening_id, layer)
            if position is None:
                layers[layer] = {"position": seen.get(where, 100), "unknown": True}
            else:
                seen[where] = position
                layers[layer] = {"position": position}
        return {"type": self.apartment.shades[opening_id], "layers": layers}

    def _window_spots(self, space, window) -> list[tuple[float, float]]:
        """Clear floor at a window, the same spots a visiting bird is watched from."""
        return joint_events.bird_spots(
            self.apartment, space, window, self._placed_lamp()
        )

    @staticmethod
    def _device_activity(item, state) -> str | None:
        """The read-only reaction an item's bound entity state calls for, if any.

        Unavailable and unknown states never react. A heat-only climate (a boiler or
        floor heating: no cooling, fan or dry mode and no fan speeds) warms the floor
        instead of moving air.
        """
        # A feeder or litter box (a "vacuum" one too) only shows its own look (HA-13).
        if item.kind in pet_devices.LINK_DOMAINS:
            return None
        # A water heater says nothing about a bath being run (HA-14).
        if state.domain == water_heater.HEATER_DOMAIN:
            return None
        # A leak or smoke sensor on an appliance says nothing about its running.
        if state.state in NO_REAL_STATE or is_hazard(state):
            return None
        domain, value = state.domain, state.state
        if item.kind == "thermostat":
            # A boiler controller never produces airflow, even without hvac_modes.
            if (
                domain == "climate"
                and value not in ("off", "cool", "fan_only", "dry")
                and thermostat_action(state)[0] == "heating"
            ):
                return "warm_floor"
            return None
        if item.kind == HEATER:
            # A heater only ever warms hands: a switch that is on, or a climate that is
            # heating (not idle or off). Any other entity of the device says nothing.
            if domain == "switch" and value == STATE_ON:
                return "warm_hands"
            if (
                domain == "climate"
                and value == "heat"
                and state.attributes.get("hvac_action") not in ("idle", "off")
            ):
                return "warm_hands"
            return None
        if domain == "vacuum" and vacuum_phase(domain, value) == "cleaning":
            return "vacuum"
        if item.kind == "tv":
            return "tv" if value in ("playing", "on") else None
        if item.kind == HUMIDIFIER:
            return (
                "enjoy_mist"
                if domain in ("humidifier", "switch")
                and value == "on"
                and state.attributes.get("device_class") != "dehumidifier"
                else None
            )
        if item.kind == "turntable" and domain == "switch" and value == STATE_ON:
            return "music"
        if domain == "media_player" and value == "playing":
            return "music"
        if item.kind == "air_purifier" and domain in ("fan", "switch"):
            return "fresh_air" if value == "on" else None
        if domain == "fan" and value == "on":
            return "airflow"
        if domain == "switch" and item.kind in FAN_KINDS and value == "on":
            return "airflow"
        if domain == "climate" and value in ("cool", "heat", "fan_only"):
            if state.attributes.get("hvac_action") in ("idle", "off"):
                return None
            if value == "heat":
                modes = state.attributes.get("hvac_modes")
                if (
                    isinstance(modes, (list, tuple))
                    and modes
                    and not state.attributes.get("fan_modes")
                    and not set(modes)
                    & {"cool", "fan_only", "heat_cool", "auto", "dry"}
                ):
                    return "warm_floor"
            return "airflow"
        return None

    def _contact(self, key):
        signal = self._roles.get(key, {}).get("door")
        entity_id = signal.entity_id if signal else self.apartment.bindings.get(key)
        state = self.hass.states.get(entity_id) if entity_id else None
        if (
            state
            and state.attributes.get("device_class") in (None, "door", "opening")
            and door_open(state.domain, state.state)
        ):
            return state
        return None

    def _ringing(self, key, state, now):
        if not doorbell_ringing(state, now):
            return False
        return state.domain == "event" or self._bell_edges.get(key) == (
            state.entity_id,
            state.last_changed.timestamp(),
        )

    def _dustbin_in_reach(self, item) -> bool:
        """Whether an object can be used now: a robot vacuum only while it stands in its dock.

        One that follows a real vacuum is there when that says so; without a usable
        state nobody knows where it is.
        """
        if item.kind != ROBOT_VACUUM:
            return True
        entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
        if not entity_id:
            return True
        state = self.hass.states.get(entity_id)
        return bool(state) and vacuum_phase(state.domain, state.state) == DOCKED

    def _start_project(self, member, drawn, room_id, now):
        resumed = drawn.field == "coding" and member.creative.draft
        goal = creativity.start(member, drawn)
        if resumed:
            return goal
        self._log_journal(
            now,
            resident_id=member.id,
            resident_name=member.name,
            room_id=room_id,
            event="resident_project_started",
            detail=goal.kind,
        )
        return goal

    def _commit_unloading(self, plans, now):
        if not self._cycles:
            return
        owners = {
            f"furniture:{plan['furniture_id']}": plan["id"]
            for plan in plans
            if plan.get("activity") == UNLOAD_ACTIVITIES.get(plan.get("furniture_kind"))
            and plan.get("furniture_id")
        }
        for key, cycle in self._cycles.items():
            cycle.commit(owners.get(key), now)

    def _plan_residents(self, now: float, lit_rooms=None) -> list[dict[str, Any]]:
        """Update deterministic resident activity plans without building a snapshot."""
        lit_rooms = self._lit_rooms() if lit_rooms is None else lit_rooms
        return self._evaluate_residents(now, lit_rooms)

    def _planned(self, now: float) -> list[dict[str, Any]]:
        """The stored plan for a reader, who makes one where there is none yet."""
        if self._plan is None and self.apartment.residents:
            self._advance_world(now)
        return self._read_plan(now)

    def _read_plan(self, now: float) -> list[dict[str, Any]]:
        """The stored plan as a copy of its own, with each resident as they are now.

        The plan is not made again, so reading it changes nothing.
        """
        if self._plan is None:
            return []
        plan, urgent, _ = self._plan
        # A plan can be read between a removal and the plan that follows it.
        views = deepcopy(
            [view for view in plan if view["id"] in self.apartment.residents]
        )
        for view in views:
            # Mood and memories settle after a view is made.
            member = self.apartment.residents[view["id"]]
            fresh = self._member_view(member)
            # The plan's "comfort" is its own word for the room, not the need.
            del fresh["comfort"]
            view.update(fresh, needs=self._needs_view(member))
        self.conversations.annotate(views, urgent, now)
        return views

    def _night_of(self, now: float) -> int:
        """The night a moment belongs to: from one local noon to the next."""
        local = dt_util.as_local(datetime.fromtimestamp(now - 43200, UTC))
        return local.date().toordinal()

    def _note_night_sleep(self, resident_id: str, asleep: bool, now: float) -> None:
        """Remember a sleep of this night; kept in memory only.

        Whoever is noted goes back to sleep until morning after an interruption. A
        restart takes it up again from the saved plan (see ``_restore_world``).
        """
        if not asleep or not is_night(
            dt_util.as_local(datetime.fromtimestamp(now, UTC)).hour
        ):
            return
        if getattr(self, "_night_sleep", None) is None:
            self._night_sleep = {}
        self._night_sleep[resident_id] = self._night_of(now)

    @staticmethod
    def _needs_view(member) -> dict[str, int]:
        return {
            need: round(getattr(member, need))
            for need in ("energy", "hunger", "fun", "comfort")
        }

    def _resident_members_snapshot(
        self, now: float, lit_rooms: set[str], *, advance: bool = True
    ) -> list[dict[str, Any]]:
        """Read the live plan, advancing the world for an ordinary publish."""
        if not advance:
            return self._resident_views_without_advance(now)
        throw = self._throw
        if throw and not throw["started"] <= now < throw["ends"]:
            self._throw = throw = None
        if not self.apartment.residents:
            self._throw = None
            return []
        self._advance_world(now, lit_rooms=lit_rooms)
        plans = self._resident_scene_views(now)
        if throw:
            self._throw = throw_site(
                self.apartment,
                self._placed_lamp(),
                self.events.active,
                plans,
                throw["room"],
                throw["x"],
                throw["y"],
                now,
                throw,
            )
            if self._throw:
                self._show_throw(plans, self._throw)
        self._stage_looks(plans, now)
        # Those who are out are shown, but never planned (see outings.py).
        plans.extend(
            self._away_view(member, now)
            for member in self.apartment.residents.values()
            if not outings.at_home(member, now)
        )
        # Those in the yard too: nothing indoors may choose them or move them.
        plans.extend(self._yard_views(now))
        self._show_snacks(plans, now)
        self._show_photo_poses(plans, now)
        return plans

    def _resident_scene_views(self, now: float) -> list[dict[str, Any]]:
        plans = self._read_plan(now)
        for plan in plans:
            creativity.scene_view(self.apartment, plan)
        return plans

    def _show_throw(self, plans: list[dict[str, Any]], throw: dict) -> None:
        pet = next((view for view in plans if view["id"] == throw["pet"]), None)
        room = self.apartment.spaces.get(throw["room"])
        if pet and room and pet["current_room_id"] == room.id:
            pet.update(
                activity="play",
                opening_id=None,
                x=throw["x"],
                y=throw["y"] - 25 / room.height,
            )

    def _resident_views_without_advance(self, now: float) -> list[dict[str, Any]]:
        """Read the stored plan and the places already staged as display reactions."""
        guests = self._yard_guests(now)
        plans = [
            plan
            for plan in self._resident_scene_views(now)
            if plan["id"] not in guests
            and outings.at_home(self.apartment.residents[plan["id"]], now)
        ]
        if (throw := self._throw) and throw["started"] <= now < throw["ends"]:
            self._show_throw(plans, throw)
        self._show_looks(plans, now)
        for index, plan in enumerate(plans):
            nap = self._sun_naps.get(plan["id"])
            if (
                nap
                and nap["at"]
                and nap["room"] in self.apartment.spaces
                and nap["room"] == plan["current_room_id"]
                and self._may_sunbathe(plan, now)
            ):
                plans[index] = {
                    **self._lain_at(plan, nap["at"]),
                    "sun_spot": {"yaw": nap["yaw"]},
                }
        plans.extend(self._yard_views(now))
        plans.extend(
            self._away_view(member, now)
            for member in self.apartment.residents.values()
            if not outings.at_home(member, now)
        )
        self._show_snacks(plans, now)
        self._show_photo_poses(plans, now)
        return plans

    def _evaluate_residents(
        self,
        now: float,
        lit_rooms: set[str],
        *,
        event_tick=False,
        decisions=None,
        conversation_turn=None,
    ) -> list[dict[str, Any]]:
        """Evaluate live room, furniture target and activity for added residents."""
        if not self.apartment.residents:
            self._plan = ([], set(), None)
            self._urgent = set()
            return []
        self._advance_yard(now)
        # The sensors of every room are grouped from the bindings once per evaluation.
        self._bound_cache = self._bound_by_room()
        try:
            result = decide.plan(
                self,
                now,
                lit_rooms,
                event_tick=event_tick,
                decisions=decisions,
                conversation_turn=conversation_turn,
            )
        finally:
            self._bound_cache = None
        self._plan = (deepcopy(result), self._urgent, self._parcel)
        return result

    def _visit_rooms(self):
        """Schedule visits only to rooms with things to use or friends to visit."""
        destinations = {
            item.room_id
            for item in self.apartment.indoor_furniture()
            if item.kind in LEISURE_ACTIVITIES
            or item.kind in CHORES
            or item.kind in ("bed", "tv", "fridge", "pet_bowl", PET_BED)
        }
        destinations.update(res.room_id for res in self.apartment.residents.values())
        return [key for key in self.apartment.indoor_spaces() if key in destinations]

    def _room_context(self, room_id: str, lit_rooms: set[str]):
        """Furniture, windows and light of one room."""
        items = sorted(
            (i for i in self.apartment.indoor_furniture() if i.room_id == room_id),
            key=lambda item: item.id,
        )
        windows = [
            op
            for op in self.apartment.openings.values()
            if op.room_id == room_id and op.kind in ("window", "patio_door")
        ]
        return items, windows, room_id in lit_rooms

    def _note_coping_ran(self, member, axis: str, ran: bool) -> None:
        """Mark whether the chosen way of coping really ran, or the fallback did.

        An abandoned way of coping is neither learned from at the end nor told about;
        a humidity coping that ran can be learned from (``ran``).
        """
        entry = member.discomfort.get(axis)
        if not entry:
            return
        if ran:
            changed = entry.pop("abandoned", None) is not None
            if axis in feelings.HUMIDITY_AXES and not entry.get("ran"):
                entry["ran"] = True
                changed = True
        else:
            changed = not entry.get("abandoned")
            entry["abandoned"] = True
        if changed:
            self._world_dirty = True

    def _coping_abandoned(self, member, axis: str) -> None:
        """The chosen way of coping could not be done: remember that it did not work."""
        entry = member.discomfort.get(axis)
        if entry and feelings.learn_coping_once(
            member, entry, feelings.COPING_OUTCOME_ABANDONED
        ):
            self._world_dirty = True

    def _blanket_usable(self, item) -> bool:
        """Whether a pet may lie on an electric blanket: on, or not connected to anything.

        An entity that is unavailable, unknown or off is not "on"; only a real "on"
        counts (a blanket whose entity does not exist is treated as not connected).
        """
        entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
        state = self.hass.states.get(entity_id) if entity_id else None
        return state is None or state.state == STATE_ON

    def _humidifier_role(self, item) -> str:
        """ "dehumidifier" when the bound entity says so, else "humidifier"."""
        entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
        state = self.hass.states.get(entity_id) if entity_id else None
        if state and state.attributes.get("device_class") == "dehumidifier":
            return "dehumidifier"
        return "humidifier"

    def _daylit(self, room_id: str, hour: int) -> bool:
        """A room with no lamp of its own has daytime light; a lamp there decides.

        The home's one main lamp counts only for the room it stands in: connecting
        it says nothing about how dark the other rooms are.
        """
        return (
            7 <= hour < 18
            and not (
                self.onboarding.light_id and room_id == (self.lamp_room_id or ROOM_ID)
            )
            and not any(
                light.room_id == room_id for light in self.apartment.lights.values()
            )
            and not self._furniture_light_sources(room_id)
        )

    @callback
    def _apartment_snapshot(self, now: float, *, advance: bool = True) -> dict:
        data = self.apartment.dump()
        clock = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        for piece in data["furniture"]:
            if piece["kind"] == jangdok.JARS:
                seen = getattr(self, "_lids_seen", None)
                piece["lid_open"] = jangdok.is_open(
                    getattr(self, "_lids", {}).get(piece["id"]),
                    seen[2]
                    if seen and seen[0] == int(now // MOVEMENT_SECONDS)
                    else clock.date().toordinal(),
                )
            elif piece["kind"] == memo.MEMO_BOARD:
                piece["memo_notes"] = self._memo_notes(
                    piece["id"], clock.date().toordinal()
                )
            elif piece["kind"] in energy.LINK_DOMAINS:
                piece["energy"] = self._energy_piece(piece["id"], piece["kind"], clock)
            elif piece["kind"] == christmas.TRIM.MAT:
                piece["trimmed"] = self._tree_trimmed(clock)
        for opening in data["openings"]:
            if opening["id"] in self.apartment.shades:
                opening["shade"] = self._window_shade(opening["id"], clock)
        data["room_sizes"] = ROOM_SIZES
        data["yard_only_furniture"] = sorted(YARD_ONLY)
        if self.apartment.yard is not None:
            data["yard_furniture"] = sorted(YARD_FURNITURE)
        data["furniture_sizes"] = {**FURNITURE_SIZES, **PROP_SIZES}
        data["opening_kinds"] = list(PLACED_OPENING_KINDS)
        area_registry = (
            self._room_area_registry()
            if any(space.get("area_id") for space in data["spaces"])
            else None
        )
        lit_rooms = self._lit_rooms()
        for item in data["lights"]:
            fixture = self.apartment.lights[item["id"]]
            state = self._fixture_state(fixture)
            entity = (
                self.hass.states.get(fixture.entity_id) if fixture.entity_id else None
            )
            attributes = (
                entity.attributes if entity and entity.domain == LIGHT_DOMAIN else {}
            )
            brightness = attributes.get("brightness")
            rgb = attributes.get("rgb_color")
            if type(brightness) is not int or not 0 <= brightness <= 255:
                brightness = None
            if not (
                isinstance(rgb, (list, tuple))
                and len(rgb) == 3
                and all(type(channel) is int and 0 <= channel <= 255 for channel in rgb)
            ):
                rgb = None
            item.update(self._object_controls(fixture.entity_id))
            item.update(
                state=state,
                name=entity.name if entity else fixture.entity_id,
                brightness=brightness,
                rgb_color=rgb,
            )
            _add_light_temperature(item, attributes.get("color_temp_kelvin"))
        for space in data["spaces"]:
            space["lit"] = space["id"] in lit_rooms
            space.pop("area_unlinked", None)
            if area_registry is not None and (area_id := space.get("area_id")):
                area = area_registry.async_get_area(area_id)
                space["area_name"] = area.name if area else None
        enriched_bindings: dict[str, dict[str, Any]] = {}
        for key, entity_id in self.apartment.bindings.items():
            entity = self.hass.states.get(entity_id)
            domain = entity.domain if entity else entity_id.partition(".")[0]
            # A manually linked motion sensor must not bypass area sensor privacy.
            if (
                entity
                and domain == "binary_sensor"
                and entity.attributes.get("device_class") in OCCUPANCY_CLASSES
            ):
                entity = None
            attributes = entity.attributes if entity else {}
            brightness = (
                attributes.get("brightness") if domain == LIGHT_DOMAIN else None
            )
            rgb = attributes.get("rgb_color") if domain == LIGHT_DOMAIN else None
            if type(brightness) is not int or not 0 <= brightness <= 255:
                brightness = None
            if not (
                isinstance(rgb, (list, tuple))
                and len(rgb) == 3
                and all(type(channel) is int and 0 <= channel <= 255 for channel in rgb)
            ):
                rgb = None
            enriched_bindings[key] = {
                "entity_id": entity_id,
                "domain": domain,
                "name": entity.name if entity else entity_id,
                "state": entity.state if entity else "unavailable",
                "unit": attributes.get(ATTR_UNIT_OF_MEASUREMENT),
                "device_class": attributes.get("device_class"),
                "brightness": brightness,
                "rgb_color": rgb,
                "current_temperature": attributes.get("current_temperature"),
                "temperature": attributes.get("temperature"),
            }
            if domain == "todo":
                # Only how many notes to hang: the exact count stays on the server.
                count = memo.open_items(entity)
                enriched_bindings[key].update(
                    state="ok"
                    if count is not None
                    else "unknown"
                    if entity and entity.state != "unavailable"
                    else "unavailable",
                    unit=None,
                    device_class=None,
                    current_temperature=None,
                    temperature=None,
                    memo_notes=memo.note_count(count),
                )
            item_id = key.removeprefix("furniture:")
            yard = self.apartment.yard
            if (pot := self.apartment.furniture.get(item_id)) and (
                pot.kind == PLANT
                or (pot.kind in SOIL_KINDS and yard and pot.room_id == yard.id)
            ):
                enriched_bindings[key].update(
                    soil_stage=self._soil_stage(item_id, now),
                    soil_threshold=self._soil_threshold(item_id),
                )
            if key in self._cycles:
                enriched_bindings[key]["appliance_phase"] = cycles.current(
                    self, key, now
                )
            roles = self._roles.get(key, {})
            extra = sorted(
                {
                    role
                    for role, signal in roles.items()
                    if signal.entity_id != entity_id
                }
            )
            if extra:
                enriched_bindings[key]["read_roles"] = extra
            if domain == LIGHT_DOMAIN:
                _add_light_temperature(
                    enriched_bindings[key], attributes.get("color_temp_kelvin")
                )
            if domain == "climate":
                enriched_bindings[key]["hvac_action"] = attributes.get("hvac_action")
            item = self.apartment.furniture.get(key.removeprefix("furniture:"))
            if domain == "lock":
                enriched_bindings[key]["code_required"] = (
                    attributes.get("code_format") is not None
                )
            if item and item.kind == "thermostat" and entity and domain == "climate":
                action, inferred = thermostat_action(entity)
                enriched_bindings[key].update(
                    hvac_action=action, heating_inferred=inferred
                )
            if item and item.kind == DOORBELL:
                enriched_bindings[key]["ringing"] = self._ringing(key, entity, now)
            if item and item.kind in ("fridge", WATER_PURIFIER):
                enriched_bindings[key]["door_open"] = self._contact(key) is not None
            if domain == "vacuum" and not (
                item and item.kind in pet_devices.LINK_DOMAINS
            ):
                # What the robot is doing, and how long ago that began (the scene places the
                # robot along its path by it, so a reload shows about the same spot).
                enriched_bindings[key]["vacuum_phase"] = (
                    vacuum_phase(domain, entity.state) if entity else None
                )
                # Whether it is mopping (a mop attached on its own device).
                enriched_bindings[key]["mopping"] = (
                    vacuum_mopping(self.hass, entity_id, roles) if entity else False
                )
                enriched_bindings[key]["actions"] = vacuum_actions(entity)
                # The rooms the robot cleans, from the areas mapped to its own map in HA. None
                # when that is not set up or matches no room: then it is any room it can reach.
                areas = vacuum_areas(self.hass, entity_id)
                enriched_bindings[key]["clean_rooms"] = [
                    space.id
                    for space in self.apartment.spaces.values()
                    if space.area_id in areas
                ] or None
                if entity:
                    changed = entity.last_changed.timestamp()
                    enriched_bindings[key]["last_changed"] = round(changed, 3)
                    enriched_bindings[key]["changed_age"] = round(
                        max(0.0, now - changed), 1
                    )
            if domain == water_heater.HEATER_DOMAIN:
                # Only what was understood: no temperature, mode or attribute.
                enriched_bindings[key].update(
                    self._heater_binding(item_id, now),
                    unit=None,
                    device_class=None,
                    brightness=None,
                    rgb_color=None,
                    current_temperature=None,
                    temperature=None,
                )
            if item and item.kind in SHOWN_ONLY:
                # Only what was understood: no raw state, unit or attribute.
                enriched_bindings[key].update(
                    self._energy_binding(item.id, now)
                    if item.kind in energy.LINK_DOMAINS
                    else self._pet_binding(item.id),
                    unit=None,
                    device_class=None,
                    brightness=None,
                    rgb_color=None,
                    current_temperature=None,
                    temperature=None,
                )
                enriched_bindings[key].pop("hvac_action", None)
            elif entity:
                enriched_bindings[key].update(self._object_controls(entity_id))
            furniture_id = key.removeprefix("furniture:")
            if (
                key.startswith("furniture:")
                and (item := self.apartment.furniture.get(furniture_id))
                and item.kind == THERMOMETER
            ):
                # What a thermometer shows: a real, understood and fresh reading in °C.
                reading = normalize_temperature(entity, now)
                enriched_bindings[key]["reading"] = {
                    "value": reading.value
                    if reading.valid and not reading.is_stale()
                    else None,
                    "stale": reading.valid and reading.is_stale(),
                }
        data["bindings"] = enriched_bindings
        if mower := self._mower_view_data(now):
            data["mower"] = mower
        data["residents"] = self._resident_members_snapshot(
            now, lit_rooms, advance=advance
        )
        # Read after the plans: the tick may just have laid one out or put one away.
        if self.apartment.props:
            data["event_props"] = [
                {k: getattr(item, k) for k in ("id", "kind", "room_id", "x", "y")}
                | ({"snow": self._snowman_view()} if item.id == snowman.PROP else {})
                for item in self.apartment.props.values()
            ]
        for item in data["residents"]:
            if dream := self._sleep_dream_view(item["id"], now):
                item["sleep_dream"] = dream
        data["throw"] = self._throw
        # The plan may have finished a work or changed a bowl on this tick.
        data["works"] = [
            {k: v for k, v in work.items() if k not in WORK_INTERNALS}
            for work in self.apartment.works.values()
        ]
        data["display_slots"] = creativity.display_slots(self.apartment)
        data.pop("pantry", None)
        data["bowls"] = dict(self.apartment.bowls)
        eligible = self._request_eligible()
        data["request_eligible"] = eligible
        return data
