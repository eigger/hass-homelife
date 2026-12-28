"""Building the state snapshot sent to the frontend."""

from copy import deepcopy
from dataclasses import fields, replace
from datetime import UTC, datetime
from hashlib import blake2b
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
    housework,
    jangdok,
    kimjang,
    media,
    memo,
    outings,
    pet_care,
    pet_devices,
    snowman,
    water_heater,
)
from .apartment import (
    FURNITURE_SIZES,
    OPENING_KINDS,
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
    IDLE,
    LEISURE_ACTIVITIES,
)
from .const import MOVEMENT_SECONDS, PET_KINDS, READING_KINDS, ROOM_ID
from .device_roles import LINK_DOMAINS as SHOWN_ONLY
from .direct_play import throw_site
from .hazards import is_hazard
from .planner import commit, hygiene_clock, joint, joint_events
from .planner import present as present_view
from .planner.commit import bath as write_bath
from .planner.commit import errand as write_errand
from .planner.commit import (
    serving,
)
from .planner.commit import shower as write_shower
from .planner.commit import sleep as write_sleep
from .planner.commit import toilet as write_toilet
from .planner.commit import tree as write_tree
from .planner.commit import wash as write_wash
from .planner.const import (
    BATH_TICKS,
    BATTERY_BOX,
    CAT_TREE,
    CHASE_VACUUM,
    CHORE_ACTIVITIES,
    CHORES,
    DOORBELL,
    EMPTY_TANK,
    FAN_KINDS,
    FLEE_VACUUM,
    HEATER,
    HUMIDIFIER,
    LOOK_CALENDAR,
    NO_REAL_STATE,
    NOTICE_KINDS,
    PET_BED,
    REFILL_BOWL,
    REFILL_WATER,
    ROBOT_VACUUM,
    SCREEN_REACTIONS,
    THERMOMETER,
    UNLOAD_ACTIVITIES,
    VACUUM_HELP,
    WAKE_ALARM,
    WASHBASIN,
    WATER_PURIFIER,
)
from .planner.destination import destination
from .planner.round import Round
from .planner.rules import chores as chore_rule
from .planner.rules import comfort as comfort_rule
from .planner.rules import hobbies
from .planner.rules import meals as meal_rule
from .planner.rules import pets as pet_rule
from .planner.rules import sleep as sleep_rule
from .planner.selection import select
from .planner.tick import gather
from .planner.turn import Turn, prepare
from .plants import PLANT, SOIL_KINDS
from .room_choice import ChoiceMixin
from .room_perception import OCCUPANCY_CLASSES, normalize_temperature, normalize_weather
from .routine import (
    ASLEEP_PLANS,
    POTTER,
    is_night,
)
from .signals import (
    doorbell_ringing,
    low_battery,
    thermostat_action,
)
from .snowman import SnowmanMixin
from .welcome import ACTIONS as WELCOME_ACTIONS
from .yard import YARD_FURNITURE, YARD_ONLY, YardMixin

# Air objects. A humidifier is one kind for both roles: a bound entity whose device_class
# is "dehumidifier" is one (its tank is emptied), anything else - or no binding - is a
# humidifier (its tank is refilled). With no usable real state (unbound, unavailable or
# unknown) a person occasionally does that chore in a short, deterministic window of the
# shared clock: TANK_TURNS turns of two plan slots in every TANK_PERIOD turns (about twice
# a day), at a point that depends only on the unit's ID. Nothing is saved or controlled.
# Air objects are not seats and not leisure destinations.
AIR_KINDS = (THERMOMETER, HUMIDIFIER, *FAN_KINDS)
# Warmth and charging objects (O-11c) are not seats and not leisure destinations either.
# Saved bookkeeping of a work that no screen needs.
WORK_INTERNALS = (
    "sequence",
    "skill_after",
    "coauthor_skill_after",
    "extra_skill",
    "sources",
    "booked",
)


def _stroll_spot(who: str, slot: int) -> tuple[int, int]:
    """Where somebody walking about their room is: round it, a corner each tick."""
    corner = (sum(map(ord, who)) + slot) % 4
    aside = blake2b(f"{who}\x1f{slot}".encode(), digest_size=2).digest()
    return (
        (20 if corner in (0, 3) else 66) + aside[0] % 15,
        (24 if corner in (0, 1) else 64) + aside[1] % 13,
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


class SnapshotMixin(ChoiceMixin, SnowmanMixin, YardMixin):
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
    def snapshot(self, now: float) -> dict[str, Any]:
        """Read the authoritative room for both camera views."""
        state = (
            self.hass.states.get(self.onboarding.light_id)
            if self.onboarding.light_id
            else None
        )
        season = self._record_season(now)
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
            "apartment": self._apartment_snapshot(now),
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

    def _shade_shown_open(self, item_id: str, clock: datetime) -> bool:
        """Whether a curtain or blind object is drawn open right now."""
        stamp = getattr(self, "_shades", {}).get(item_id)
        if stamp and stamp[:2] == (clock.date().toordinal(), clock.hour):
            return stamp[1] == 7
        return 8 <= clock.hour <= 19

    def _virtual_shade(self, item) -> bool:
        """A curtain or blind with no real cover: only the drawing opens and shuts it."""
        return item.kind in housework.SHADES and not self.apartment.bindings.get(
            f"furniture:{item.id}", ""
        ).startswith("cover.")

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
        goal = creativity.start(member, drawn)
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
        self, now: float, lit_rooms: set[str]
    ) -> list[dict[str, Any]]:
        """Compute live room, furniture target and activity for added residents."""
        throw = self._throw
        if throw and not throw["started"] <= now < throw["ends"]:
            self._throw = throw = None
        if not self.apartment.residents:
            self._throw = None
            return []
        self._advance_world(now, lit_rooms=lit_rooms)
        plans = self._read_plan(now)
        for plan in plans:
            creativity.scene_view(self.apartment, plan)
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
                pet = next(p for p in plans if p["id"] == throw["pet"])
                space = self.apartment.spaces[throw["room"]]
                pet.update(
                    activity="play",
                    opening_id=None,
                    x=throw["x"],
                    y=throw["y"] - 25 / space.height,
                )
        self._stage_looks(plans, now)
        # Those who are out are shown, but never planned (see outings.py).
        plans.extend(
            self._away_view(member, now)
            for member in self.apartment.residents.values()
            if not outings.at_home(member, now)
        )
        # Those in the yard too: nothing indoors may choose them or move them.
        plans.extend(self._yard_views(now))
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
            result = self._evaluate_all(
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

    def _evaluate_all(
        self,
        now: float,
        lit_rooms: set[str],
        *,
        event_tick=False,
        decisions=None,
        conversation_turn=None,
    ) -> list[dict[str, Any]]:
        """Evaluate every resident (the bindings are grouped by the caller)."""
        tick = gather(self, now, lit_rooms, event_tick=event_tick)
        batch = Round(self, tick)
        for member in batch.order():
            turn = Turn(batch, member)
            prepare(turn, decisions)
            destination(turn)
            select(turn, conversation_turn)
            seat_index: int | None = turn.care_seat
            if turn.activity in SCREEN_REACTIONS and turn.target_item:
                turn.tv_id = turn.target_item.id
                turn.target_item = next(
                    (
                        item
                        for kind in ("sofa", "armchair", "chair")
                        for item in turn.room_items
                        if item.kind == kind and not batch.seats.full(item, member.id)
                    ),
                    turn.target_item,
                )
                seat_index = batch.seats.take(turn.target_item, member.id)
            elif turn.target_item and (
                turn.activity in CHORES.values() or turn.activity in CHORE_ACTIVITIES
            ):
                batch.seats.take(turn.target_item, member.id, whole=True)

            if turn.activity == "computer":
                # One seat at the monitor; without a free computer, read at a desk
                # (before darkness coping, so that read is judged like any other).
                if (
                    turn.target_item is None
                    or turn.target_item.kind != "computer"
                    or batch.seats.full(turn.target_item, member.id)
                ):
                    turn.target_item = next(
                        (
                            item
                            for item in turn.room_items
                            if item.kind == "computer"
                            and not batch.seats.full(item, member.id)
                        ),
                        None,
                    )
                if turn.target_item is None:
                    turn.target_item = next(
                        (
                            item
                            for kind in READING_KINDS
                            for item in turn.room_items
                            if item.kind == kind
                            and not batch.seats.full(item, member.id)
                        ),
                        None,
                    )
                    turn.activity = "read" if turn.target_item else "rest"

            coffee_stage = None
            beside_machine = None
            if turn.activity == "coffee":
                cup = meal_rule.coffee(
                    tick,
                    replace(
                        turn.who, room_id=turn.current_room_id, items=turn.room_items
                    ),
                    batch.seats,
                )
                turn.activity, coffee_stage, beside_machine = (
                    cup.activity,
                    cup.step,
                    cup.record,
                )
                turn.target_item = self.apartment.furniture.get(cup.target_id)
                if turn.target_item is not None:
                    seat = batch.seats.take(turn.target_item, member.id)
                    if turn.target_item.kind != "coffee_machine":
                        seat_index = seat

            if turn.activity == REFILL_BOWL and turn.target_item is not None:
                refill = meal_rule.refill(
                    replace(turn.who, room_id=turn.current_room_id),
                    batch.seats,
                    turn.target_item,
                )
                turn.activity = refill.activity
                turn.target_item = self.apartment.furniture.get(refill.target_id)
                if turn.target_item is not None:
                    batch.seats.take(turn.target_item, member.id)
                    batch.levels[turn.target_item.id] = refill.record
                    batch.pours[turn.target_item.id] = member.id
            elif (
                turn.activity in (REFILL_WATER, EMPTY_TANK)
                and turn.target_item is not None
            ):
                tank = chore_rule.tank(
                    member,
                    batch.seats,
                    turn.current_room_id,
                    turn.activity,
                    turn.target_item,
                )
                turn.activity = tank.activity
                turn.target_item = self.apartment.furniture.get(tank.target_id)
                if turn.target_item is not None:
                    batch.seats.take(turn.target_item, member.id)
            elif serving_pet := meal_rule.pet_meal(
                tick,
                replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
                batch.seats,
                batch.bowls,
                turn.activity,
                turn.coping,
            ):
                turn.activity = serving_pet.activity
                turn.target_item = self.apartment.furniture[serving_pet.target_id]
                seat = batch.seats.take(turn.target_item, member.id)
                if serving_pet.step:
                    seat_index, turn.care_step = seat, serving_pet.step
                else:
                    batch.levels[turn.target_item.id] = serving_pet.record
                    batch.bowl_meals.setdefault(turn.target_item.id, set()).add(
                        member.id
                    )

            if turn.activity in ("sleep", "nap"):
                rest = sleep_rule.Rest(
                    replace(
                        turn.who, room_id=turn.current_room_id, items=turn.room_items
                    ),
                    batch.sleep_places,
                    turn.place,
                    turn.committed_sleep,
                    turn.start,
                    turn.coping,
                    turn.activity,
                    turn.target_item,
                )
                furniture = sleep_rule.furniture(tick, rest, batch.seats)
                turn.activity = furniture.activity
                turn.target_item = self.apartment.furniture.get(furniture.target_id)
                if furniture.record.whole:
                    batch.seats.take(furniture.record.whole, member.id, whole=True)

            if turn.decision:
                turn.decision.choice(
                    "furniture_selection", turn.activity, turn.target_item
                )
            if (
                not turn.pinned
                and turn.reaction is None
                and turn.coping is None
                # A borrowed book is read by daylight where no lamp says otherwise,
                # or a home without lights would keep it for good.
                and not (
                    turn.reason == "library_book"
                    and self._daylit(turn.current_room_id, turn.hour)
                )
            ):
                dark = comfort_rule.darkness(
                    tick,
                    member,
                    turn.current_room_id,
                    turn.room_lit,
                    turn.activity,
                    turn.target_item,
                )
                if dark:
                    commit.comfort(self, member, dark.record)
                    if dark.room_id != turn.current_room_id:
                        turn.current_room_id = dark.room_id
                        turn.room_items, _, turn.room_lit = self._room_context(
                            turn.current_room_id, lit_rooms
                        )
                    turn.activity, turn.target_item, turn.coping = (
                        dark.activity,
                        dark.target,
                        dark.coping,
                    )

            if turn.decision:
                turn.decision.choice("darkness", turn.activity, turn.target_item)

            # Furniture used for solitary activities is reserved in stable resident-ID order.
            exclusive = {
                "sit": ("armchair", "chair", "sofa", "dining_table"),
                "read": ("desk", "bookcase", "armchair"),
                "create": (turn.target_item.kind,) if turn.target_item else ("desk",),
                "admire": ("desk",),
                "computer": ("computer",),
                feelings.DRINK_ACTIVITY: (
                    WATER_PURIFIER,
                    "kitchen_counter",
                    "fridge",
                    "dining_table",
                ),
            }
            meal = meal_kind = meal_spot = None
            if meal_rule.eating(
                turn.activity,
                turn.pinned,
                turn.reaction,
                turn.coping,
                turn.leisure_pick,
            ):
                course = meal_rule.meal_step(
                    tick,
                    replace(
                        turn.who, room_id=turn.current_room_id, items=turn.room_items
                    ),
                    batch.seats,
                    activity=turn.activity,
                    target_item=turn.target_item,
                    slept_tonight=turn.slept_tonight,
                    seed=turn.seed,
                    human=turn.human,
                    kimchi=meal_rule.kimchi_left(
                        tick,
                        member.id,
                        batch.cooking,
                        kimjang.portions(self.apartment),
                        batch.event,
                        batch.event_run,
                        batch.event_phase,
                    ),
                    turn=batch.meal_turns.get(member.id, 0),
                )
                meal = course.record.meal
                meal_kind, meal_spot = meal.kind, course.record.spot
                if turn.current_room_id != course.room_id:
                    turn.current_room_id = course.room_id
                    turn.room_items, windows, turn.room_lit = self._room_context(
                        turn.current_room_id, lit_rooms
                    )
                    if course.record.next_turn is not None:
                        turn.room_windows = windows
                if course.record.next_turn is not None:
                    batch.meal_turns[member.id] = course.record.next_turn
                turn.activity = course.activity
                turn.target_item = self.apartment.furniture.get(course.target_id)
                if turn.activity == "snack" and turn.target_item is not None:
                    seat_index = batch.seats.take(turn.target_item, member.id)
                batch.cooking[member.id] = meal
            if (
                turn.activity != "shower"
                or not turn.target_item
                or turn.target_item.kind != "shower_booth"
            ):
                turn.shower_step = None
            if turn.shower_step and not batch.shower_frozen:
                write_shower(
                    batch.shower_log,
                    member.id,
                    slot=tick.slot_base,
                    booth=turn.target_item.id,
                    step=turn.shower_step,
                    day=tick.local_day,
                    warm=batch.shower_log[member.id]["warm"]
                    if turn.shower_step == "dry"
                    else self._warm_baths.get(member.id) == turn.day_turn,
                )
            # The extra bath of warm water has its own count and does not use this one up.
            if turn.activity == "bathe" and turn.target_item:
                bath = self._baths.get(member.id)
                if (
                    not (bath and 0 <= tick.slot_base - bath[1] < BATH_TICKS)
                    and self._warm_baths.get(member.id) != turn.day_turn
                ):
                    write_bath(
                        self,
                        member.id,
                        tick.local_day,
                        tick.slot_base,
                        turn.target_item.id
                        if turn.job
                        and self.apartment.furniture[turn.job.target_id]
                        is turn.target_item
                        else None,
                    )
            toilet_step = (
                turn.toilet["step"]
                if turn.toilet and turn.activity == "toilet" and turn.target_item
                else None
            )
            if toilet_step and not batch.toilet_frozen:
                write_toilet(
                    batch.toilet_log,
                    member.id,
                    slot=tick.slot_base,
                    step=toilet_step,
                    toilet_id=turn.target_item.id
                    if toilet_step == "use"
                    else turn.toilet["toilet"],
                    cycle=turn.toilet["cycle"],
                )
            planned = turn.activity
            slept_on = None
            if turn.activity in ("sleep", "nap"):
                sleep_plan = sleep_rule.settle(
                    tick,
                    replace(
                        rest,
                        activity=turn.activity,
                        target=turn.target_item,
                        coping=turn.coping,
                    ),
                    batch.seats,
                )
                turn.current_room_id, turn.activity = (
                    sleep_plan.room_id,
                    sleep_plan.activity,
                )
                turn.target_item = self.apartment.furniture.get(sleep_plan.target_id)
                record = sleep_plan.record
                turn.start.rose, slept_on = record.rose, record.slept_on
                if record.whole:
                    batch.seats.take(record.whole, member.id, whole=True)
                if record.seat:
                    seat_index = batch.seats.take(record.seat, member.id)
                if turn.activity == "charge":
                    planned = turn.activity
                if turn.decision:
                    turn.decision.choice(
                        sleep_plan.rule, turn.activity, turn.target_item
                    )
            elif turn.decision:
                turn.decision.choice("meal_or_charge", turn.activity, turn.target_item)
            reservation = (
                "sit"
                if turn.activity in ("hot_rest", "tired_rest")
                and turn.target_item is None
                else turn.activity
            )
            if reservation == "cook":
                station = meal_rule.reserve_cook(
                    replace(
                        turn.who, room_id=turn.current_room_id, items=turn.room_items
                    ),
                    batch.seats,
                    turn.target_item,
                    turn.coping,
                )
                turn.activity = station.activity
                turn.target_item = self.apartment.furniture.get(station.target_id)
                if turn.target_item is not None:
                    seat_index = batch.seats.take(turn.target_item, member.id)
            elif reservation in exclusive:
                if turn.target_item is None or batch.seats.full(
                    turn.target_item, member.id
                ):
                    turn.target_item = next(
                        (
                            item
                            for kind in exclusive[reservation]
                            for item in turn.room_items
                            if item.kind == kind
                            and not batch.seats.full(item, member.id)
                        ),
                        None,
                    )
                if turn.target_item is None:
                    turn.activity = {
                        "hot_rest": "hot_rest",
                        "tired_rest": "tired_rest",
                    }.get(
                        turn.activity, "cold_rest" if turn.comfort == "cold" else "rest"
                    )
                else:
                    seat_index = batch.seats.take(turn.target_item, member.id)
            if turn.decision:
                turn.decision.choice("reservation", turn.activity, turn.target_item)
            cushion = pet_rule.cushion(
                tick,
                replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
                batch.seats,
                activity=turn.activity,
                target_item=turn.target_item,
                seat_index=seat_index,
                coping=turn.coping,
            )
            if cushion:
                turn.target_item = self.apartment.furniture[cushion.target_id]
                seat_index = batch.seats.take(turn.target_item, member.id)
            pet_bed_step = None
            if member.kind in PET_KINDS:
                pet = sleep_rule.pet_bed(
                    tick,
                    sleep_rule.Rest(
                        replace(turn.who, room_id=turn.current_room_id),
                        batch.sleep_places,
                        turn.place,
                        turn.committed_sleep,
                        turn.start,
                        turn.coping,
                        turn.activity,
                        turn.target_item,
                    ),
                    batch.seats,
                    bed_seen=batch.bed_seen,
                    seat_index=seat_index,
                    tree_turn=turn.tree_turn,
                    ball_role=turn.ball_role,
                )
                batch.bed_updates[member.id] = pet.record if pet else None
                if pet:
                    pet_bed_step = pet.step
                    if pet_bed_step == "stretch":
                        turn.activity, turn.target_window = pet.activity, None
                        turn.target_item = self.apartment.furniture[pet.target_id]
                        batch.seats.take(turn.target_item, member.id)
            cat_tree_step = None
            if turn.vacuum_tree and turn.activity == FLEE_VACUUM:
                # A cat that keeps away from the vacuum sits on top of its tree.
                cat_tree_step = "perch"
            if (
                turn.tree_turn is not None
                and turn.activity == "play"
                and turn.target_item is not None
                and turn.target_item.kind == CAT_TREE
            ):
                # Taken after everything that could still replace the play: the
                # step shown is the step the record keeps.
                cat_tree_step = turn.tree_turn
                write_tree(
                    batch.tree_log,
                    member.id,
                    tree_id=turn.target_item.id,
                    step=turn.tree_turn,
                    slot=tick.slot_base,
                    before=pet_rule.tree_prior(tick, batch.tree_log, member),
                )
            if turn.target_item is None or turn.target_item.kind != turn.cat_kind:
                turn.cat_prop_step = None
            if (
                turn.target_item is None
                or turn.target_item.kind not in pet_care.SUPPLIES
            ):
                turn.care_step = None
            wash_step = None
            if (
                turn.wash is not None
                and turn.activity == hygiene_clock.WASH_ACTIVITY
                and turn.target_item is not None
                and turn.target_item.kind == WASHBASIN
            ):
                # Taken after everything that could still replace the wash: the step
                # shown is the step the record keeps (a re-plan of a recorded slot
                # shows the record, and never rewrites it).
                wash_step = hygiene_clock.WASH_STEPS[turn.wash[2][1]][turn.wash[0]]
                if not batch.wash_frozen:
                    write_wash(
                        batch.wash_state,
                        member.id,
                        window=turn.wash[2],
                        step=turn.wash[0],
                        basin=turn.target_item.id,
                        slot=tick.slot_base,
                        done=turn.wash[0]
                        == len(hygiene_clock.WASH_STEPS[turn.wash[2][1]]) - 1,
                    )
            if turn.coping is not None and turn.activity != planned:
                # The place for the chosen way of coping was taken.
                turn.climate_coped = False if turn.climate_coped is not None else None
                self._coping_abandoned(member, turn.coping["axis"])
                turn.coping = (
                    {"axis": turn.coping["axis"], "kind": f"{turn.coping['axis']}_rest"}
                    if turn.coping["axis"] in feelings.CLIMATE_AXES
                    else None
                )

            if not turn.pinned and (
                self._grow_samples(
                    member,
                    turn.activity,
                    tick.temp_readings.get(turn.current_room_id),
                    tick.humidity_readings.get(turn.current_room_id),
                    now,
                )
                | self._grow_exposure(
                    member,
                    tick.exposure,
                    turn.current_room_id,
                    turn.activity,
                    tick.lux_readings.get(turn.current_room_id),
                    now,
                )
            ):
                self._world_dirty = True

            if turn.climate_coped is not None:
                self._note_coping_ran(member, turn.climate_axis, turn.climate_coped)

            if turn.activity == "read" and turn.room_lit:
                before = len(self.traces)
                self.traces = [
                    trace for trace in self.traces if trace["resident_id"] != member.id
                ]
                self._world_dirty = self._world_dirty or len(self.traces) != before

            # Account for this chosen plan until the next state change or schedule tick.
            old_skill = member.creative.skill[turn.goal.field] if turn.goal else None
            if turn.activity == "create" and not turn.recital:
                if not turn.goal:
                    turn.goal = self._start_project(
                        member,
                        turn.drawn or creativity.draw(self.apartment, member, now),
                        turn.current_room_id,
                        now,
                    )
                before_work = (turn.goal.since_us, turn.goal.desk)
                creativity.commit(
                    self.apartment, member, now, turn.goal.id, turn.target_item.id
                )
                if before_work != (turn.goal.since_us, turn.goal.desk):
                    self._world_dirty = True
            elif turn.goal and (
                turn.working
                or (turn.pause and turn.pause != turn.goal.reason)
                or (turn.goal.desk and turn.goal.desk not in self.apartment.furniture)
            ):
                # The reason is saved: it must not say a real person left.
                creativity.commit(
                    self.apartment,
                    member,
                    now,
                    reason=("recital" if turn.recital else turn.pause)
                    or (
                        "rest"
                        if turn.activity in outings.FAMILY_ACTIVITIES
                        else turn.activity
                    ),
                )
                self._world_dirty = True
            if turn.goal and member.creative.goal is None:
                # The final tick may settle work completed in an earlier turn.
                # Repeated panel reads must not start another goal this turn.
                self._completed_turns[member.id] = turn.slot // 2
                if work := self.apartment.works.get(turn.goal.id):
                    self._record_work(work, turn.current_room_id, old_skill, now)
                elif row := self.apartment.pantry.get(turn.goal.id):
                    self._record_produce(row, turn.current_room_id, old_skill, now)
            if turn.chore:
                if turn.target_item is turn.chore[0]:
                    batch.runs[member.id] = turn.chore[2]
                else:
                    turn.leisure_step = None
            elif turn.leisure_step in ("open_shade", "close_shade"):
                if turn.target_item is turn.leisure_item:
                    batch.shades[turn.target_item.id] = (
                        tick.local_day,
                        turn.hour,
                        tick.slot_base,
                        member.id,
                    )
                else:
                    turn.leisure_step = None
            elif turn.leisure_step in (jangdok.CHECK, jangdok.COVER):
                if turn.target_item is (turn.cover_jar or turn.leisure_item):
                    batch.lids[turn.target_item.id] = jangdok.after(
                        batch.lids.get(turn.target_item.id),
                        tick.slot_base,
                        tick.lid_day,
                        member.id,
                        turn.leisure_step,
                    )
                else:
                    turn.leisure_step = turn.leisure_source = None
            elif (
                turn.leisure_source is not None
                and turn.leisure_source.kind in hobbies.LENDING_KINDS
            ):
                if turn.target_item is not turn.leisure_item:
                    turn.leisure_step = turn.leisure_source = None
                else:
                    write_errand(
                        batch.errand_log,
                        member.id,
                        source=turn.leisure_source.id,
                        step=turn.leisure_step,
                        slot=tick.slot_base,
                        before=batch.errands.get(member.id),
                    )
            if (
                turn.target_item is not None
                and turn.target_item.kind == "turntable"
                and (turn.activity == "music" or turn.leisure_step == "music")
                and creativity.listen(
                    member,
                    now,
                    dt_util.as_local(datetime.fromtimestamp(now, UTC))
                    .date()
                    .toordinal(),
                )
            ):
                self._world_dirty = True

            if member.planned_activity is None:
                member.needs_updated_at = now
            # Play with an object is a game: plain play would become urgent when fun is
            # low, and the reads of this slot would then drop the step.
            member.planned_activity = (
                "rest"
                if turn.activity in WELCOME_ACTIONS
                else "shared_game"
                if turn.activity == "play" and (turn.care_step or turn.cat_prop_step)
                else POTTER
                if turn.activity in ("cook", "snack") and turn.leisure_pick
                else media.stored(turn.activity)
            )
            # An alarm that wakes a sleeper does not forget the night's sleep.
            # Only tiredness starts one: who lies down rested in a dark room
            # still gets up when the light comes on.
            self._note_night_sleep(
                member.id,
                turn.night_sleeper
                and turn.routine == "sleep"
                and not (turn.pinned or turn.reaction)
                and (planned in ASLEEP_PLANS or turn.activity in ASLEEP_PLANS),
                now,
            )
            lying = slept_on if turn.activity in ("sleep", "nap", WAKE_ALARM) else None
            write_sleep(
                batch.sleep_log,
                member.id,
                slot=tick.slot_base,
                lying=lying,
                before=turn.lay_before,
            )

            opening_id = None
            if turn.target_item is not None:
                x = turn.target_item.x
                y = turn.target_item.y
                if turn.target_item.kind == "tv":
                    y = min(84, y + 18)
                elif turn.target_item.kind == "table":
                    y += 24 if y <= 60 else -24
                elif turn.target_item.kind == "pet_bowl":
                    y = min(84, y + 8)
                elif turn.target_item.kind in (
                    "kitchen_counter",
                    "bookcase",
                    "plant",
                    "fridge",
                    "washer",
                    "dryer",
                    "dishwasher",
                    WATER_PURIFIER,
                    *meal_rule.MEAL_KINDS,
                    "bathtub",
                    "coffee_machine",
                    "full_length_mirror",
                    WASHBASIN,
                    *AIR_KINDS,
                    HEATER,
                    *NOTICE_KINDS,
                ) or turn.activity in (
                    "music",
                    "music_nod",
                    "pet_groove",
                    "pet_breeze",
                    "pet_bask",
                    "watch_cover",
                    "device_start",
                    "enjoy_mist",
                    "vacuum",
                    CHASE_VACUUM,
                    VACUUM_HELP,
                    "airflow",
                    "fresh_air",
                    "warm_hands",
                ):
                    y = min(84, y + 14)
                furniture_id = turn.target_item.id
                furniture_kind = turn.target_item.kind
            elif turn.welcome_door or (
                turn.activity in ("window", "fresh_air", "watch_cover", "device_start")
                and turn.room_windows
            ):
                win = turn.welcome_door or turn.target_window or turn.room_windows[0]
                space = self.apartment.spaces[turn.current_room_id]
                along = win.offset + 0.5
                if win.side in ("north", "south"):
                    x = 100 * along / space.width
                    depth = 100 * joint_events.WINDOW_STAND_BACK / space.height
                    y = depth if win.side == "north" else 100 - depth
                else:
                    y = 100 * along / space.height
                    depth = 100 * joint_events.WINDOW_STAND_BACK / space.width
                    x = depth if win.side == "west" else 100 - depth
                opening_id = win.id
                furniture_id = None
                furniture_kind = None
            elif meal_spot is not None:
                x, y = meal_spot
                furniture_id = None
                furniture_kind = None
            elif turn.vacuum_spot is not None:
                x, y = turn.vacuum_spot
                furniture_id = None
                furniture_kind = None
            elif beside_machine is not None:
                x = min(90, beside_machine.x + 12)
                y = min(84, beside_machine.y + 14)
                furniture_id = None
                furniture_kind = None
            else:
                # Somebody at one thing on the bare floor stays where they began it.
                held = (
                    turn.pick.choice if turn.pick and turn.activity == "rest" else None
                )
                if held and held.activity == "stroll":
                    x, y = _stroll_spot(member.id, tick.slot_base)
                else:
                    still = held and held.activity in IDLE
                    at = (
                        turn.seed + int(held.started // MOVEMENT_SECONDS)
                        if still
                        else turn.slot
                    )
                    x = 34 + ((turn.seed + at) % 33)
                    y = 38 + ((turn.seed * 3 + at) % 30)
                furniture_id = None
                furniture_kind = None

            # Keep residents in the same room at distinct positions, including shared targets.
            used = batch.occupied.setdefault(turn.current_room_id, set())
            base_x, base_y = x, y
            # A brief glance turns in place instead of spending the whole edge walking.
            if (
                turn.activity == "device_start"
                and (last := self._device_positions.get(member.id))
                and last[0] == turn.current_room_id
            ):
                x, y = last[1:]
                base_x, base_y = x, y
            if (x, y) in used and seat_index is None:
                for index in range(1, 81):
                    candidate = (
                        10 + (base_x - 10 + index * 7) % 81,
                        10 + (base_y - 10 + index * 11) % 81,
                    )
                    if candidate not in used:
                        x, y = candidate
                        break
            used.add((x, y))
            daily_talk = (
                self._relationship_talk(member, now)
                if self._observed_at is not None
                else None
            )
            # A meal takes at most one dish and one portion of kimchi, at its first
            # committed bite, and shows them for as long as it is eaten.
            dish = kimchi = None
            if meal and turn.activity == "snack":
                # A basket meal is the fruit on screen, not somebody's cooking.
                if not meal.taken and meal_kind not in (None, "fruit_basket"):
                    side = (
                        kimjang.take(self.apartment)
                        if meal_kind == kimjang.KIMCHI_FRIDGE
                        else None
                    )
                    meal = serving(
                        batch.cooking,
                        member.id,
                        meal,
                        dish=creativity.serve(self.apartment),
                        kimchi=side,
                    )
                    if meal.dish or side:
                        self._world_dirty = True
                    if meal.dish:
                        self._record_eaten(meal.dish, member, turn.current_room_id, now)
                    if side and side["first"]:
                        self._log_journal(
                            now,
                            resident_id=member.id,
                            resident_name=member.name,
                            room_id=turn.current_room_id,
                            event="resident_ate_kimchi",
                        )
                dish, kimchi = meal.dish, meal.kimchi
            batch.seats.done(member.id)
            if claim := chore_rule.claim(
                turn.leisure_pick, turn.activity, furniture_id
            ):
                batch.chored.add(member.id)
                batch.taken.add(claim)
            borrowed = turn.reason == "library_book" and turn.activity == "read"
            if outings.has_book(member, now):
                self._read_borrowed(member, now, borrowed)
            batch.result.append(
                present_view.view(
                    self,
                    member,
                    now,
                    slot=turn.slot,
                    current_room_id=turn.current_room_id,
                    activity=turn.activity,
                    x=x,
                    y=y,
                    furniture_id=furniture_id,
                    furniture_kind=furniture_kind,
                    opening_id=opening_id,
                    seat_index=seat_index,
                    borrowed=borrowed,
                    meal_kind=meal_kind,
                    dish=dish,
                    kimchi=kimchi,
                    coffee_stage=coffee_stage if turn.activity == "coffee" else None,
                    mirror_step=turn.mirror_step if turn.activity == "mirror" else None,
                    wash_step=wash_step,
                    shower_step=turn.shower_step,
                    toilet_step=toilet_step,
                    pet_bed_step=pet_bed_step,
                    calendar_step=turn.calendar_step
                    if turn.activity == LOOK_CALENDAR
                    else None,
                    cat_tree_step=cat_tree_step,
                    cat_prop_step=turn.cat_prop_step,
                    care_step=turn.care_step,
                    exercise_step=turn.leisure_step
                    if turn.target_item
                    and turn.target_item.kind in hobbies.EXERCISE_KINDS
                    else None,
                    household_step=turn.outing_step or turn.leisure_step
                    if turn.target_item
                    and turn.target_item.kind
                    in (
                        *housework.OBJECTS,
                        "washer",
                        *hobbies.HUMAN_LEISURE_SCHEDULE,
                        *hobbies.STEP_PLACES.get(turn.leisure_step, ()),
                    )
                    and turn.target_item.kind not in hobbies.EXERCISE_KINDS
                    else None,
                    # Whose cloth or dustbin it is, when used at another piece.
                    household_source_id=turn.leisure_source.id
                    if turn.leisure_step
                    and turn.leisure_source not in (None, turn.target_item)
                    else None,
                    ball_role=turn.ball_role,
                    comfort=turn.comfort,
                    coping=turn.coping,
                    tv_id=turn.tv_id,
                    daily_talk=daily_talk,
                )
            )
            if (
                turn.activity == "create"
                and turn.target_item is not None
                and turn.target_item.kind in creativity.INSTRUMENTS
            ):
                batch.result[-1]["music"] = present_view.music(member, turn.recital)
            if turn.activity == "watch_cover" and turn.human:
                source = batch.seats.targets[member.id][0]
                batch.result[-1]["shade_eyes"] = (
                    self.hass.states.get(source).state == "opening"
                    and self._exposure_context(now, self._weather_condition())["bright"]
                )
            joint.open_to_joint(
                batch.participants,
                turn.who,
                batch.result[-1],
                activity=turn.activity,
                furniture_kind=furniture_kind,
                current_room_id=turn.current_room_id,
                coping=turn.coping,
                pet_bed_step=pet_bed_step,
                cat_tree_step=cat_tree_step,
                cat_prop_step=turn.cat_prop_step,
                care_step=turn.care_step,
                leisure_step=turn.leisure_step,
                ball_role=turn.ball_role,
                leisure_pick=turn.leisure_pick,
                reason=turn.reason,
                event_start=turn.event_start,
                opening_id=opening_id,
                cat_phase=turn.cat_phase,
                balls=tick.balls,
            )
            if not turn.pinned:
                feelings.update_wellbeing(
                    member, now, (member.energy + member.hunger + member.fun) / 3
                )
        return batch.finish(decisions)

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
    def _apartment_snapshot(self, now: float) -> dict:
        data = self.apartment.dump()
        clock = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        for piece in data["furniture"]:
            if piece["kind"] in housework.SHADES:
                piece["shade_open"] = self._shade_shown_open(piece["id"], clock)
            elif piece["kind"] == jangdok.JARS:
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
        data["room_sizes"] = ROOM_SIZES
        data["yard_only_furniture"] = sorted(YARD_ONLY)
        if self.apartment.yard is not None:
            data["yard_furniture"] = sorted(YARD_FURNITURE)
        data["furniture_sizes"] = {**FURNITURE_SIZES, **PROP_SIZES}
        data["opening_kinds"] = list(OPENING_KINDS)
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
        data["residents"] = self._resident_members_snapshot(now, lit_rooms)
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
