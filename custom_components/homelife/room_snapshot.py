"""Building the state snapshot sent to the frontend."""

import math
from dataclasses import asdict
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

from .apartment import (
    FURNITURE_SIZES,
    OPENING_KINDS,
    READING_CHAIR_ID,
    ROOM_SIZES,
)
from .const import PET_KINDS
from .routine import choose_activity, resident_room
from .simulation import (
    CHAIR_SPOTS,
    RESIDENT_ID,
    ROOM_ID,
    SLEEPY,
)

LEISURE_PREFERENCES = {
    "calm": {"desk", "bookcase"},
    "playful": {"rug", "runner_rug"},
    "social": {"dining_table", "sofa"},
}


class SnapshotMixin:
    """Building the state snapshot sent to the frontend."""

    @callback
    def snapshot(self, now: float) -> dict[str, Any]:
        """Read the authoritative room for both camera views."""
        room = self.room
        resident = room.resident
        state = self.hass.states.get(room.light_id) if room.light_id else None
        season = self._record_season(now)
        return {
            "id": ROOM_ID,
            "season": season,
            "weather_entity_id": self.weather_entity_id,
            "apartment": self._apartment_snapshot(now),
            "lamp": {
                "id": "lamp",
                "entity_id": room.light_id,
                "name": state.name if state else room.light_id,
                "state": self.light,
                "room_id": self.lamp_room_id or ROOM_ID,
                "position": list(self.lamp_position) if self.lamp_position else None,
                "hidden": self.lamp_hidden,
            },
            "tutorial": room.tutorial,
            "bedroom_ready": self._bedroom_ready(),
            "chair": {
                "id": READING_CHAIR_ID,
                "spot": room.chair_spot,
                "position": room.seat_position(),
                "spots": CHAIR_SPOTS,
            },
            "resident": {
                "id": RESIDENT_ID,
                "activity": resident.activity,
                "sleepy": resident.fatigue_at(now) >= SLEEPY,
                "position": room.position(),
                "visit": self._resident_visit(now)[0],
                "player": self._player_snapshot(
                    self.mori_player["bond"],
                    self.mori_player["last_at"],
                    self.mori_player["reaction"],
                    self.mori_player["until"],
                    now,
                ),
            },
            "book": {
                "id": "book",
                "position": room.book_position(),
                "trace": asdict(room.trace) if room.trace else None,
            },
            "environment": self._environment_snapshot(),
            "room_sensors": self._sensor_readings(self._room_sensor_sources),
            "area_sensors": self._sensor_readings(self._area_sensor_sources),
            "local_date": dt_util.as_local(datetime.fromtimestamp(now, UTC))
            .date()
            .isoformat(),
            "journal": list(self.journal),
            "memories": list(self.memories),
            "unlocks": sorted(self.unlocks),
        }

    def _room_temperatures(self) -> dict[str, float]:
        """Read temperature sensors and climate current_temperature per room in °C."""
        temps: dict[str, float] = {}
        for key, entity_id in self.apartment.bindings.items():
            kind, _, obj_id = key.partition(":")
            if kind == "furniture":
                obj = self.apartment.furniture.get(obj_id)
                room_id = obj.room_id if obj else None
            elif kind == "opening":
                op = self.apartment.openings.get(obj_id)
                room_id = op.room_id if op else None
            else:
                room_id = None
            if not room_id or (state := self.hass.states.get(entity_id)) is None:
                continue
            unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
            raw_val: Any = None
            if state.domain == "climate":
                raw_val = state.attributes.get("current_temperature")
                unit = unit or self.hass.config.units.temperature_unit
            elif state.domain == "sensor" and (
                state.attributes.get("device_class") == "temperature"
                or unit in ("°C", "°F")
            ):
                raw_val = state.state
            if raw_val in (None, "unknown", "unavailable"):
                continue
            try:
                val = float(raw_val)
            except TypeError, ValueError:
                continue
            if not math.isfinite(val):
                continue
            if unit == "°F":
                val = (val - 32.0) * 5.0 / 9.0
            temps[room_id] = round(val, 1)
        return temps

    def _weather_condition(self) -> str | None:
        source = self._weather_source()
        state = self.hass.states.get(source) if source else None
        return (
            state.state
            if state and state.state not in ("unknown", "unavailable", "")
            else None
        )

    def _environment_snapshot(self) -> dict[str, Any]:
        return {
            "room_temperatures": self._room_temperatures(),
            "weather": self._weather_condition(),
        }

    def _resident_device_reaction(self, room_items, room_windows):
        """Read active devices bound in this room without controlling them."""
        for activity, domain, states in (
            ("vacuum", "vacuum", {"cleaning"}),
            ("music", "media_player", {"playing"}),
            ("airflow", "fan", {"on"}),
            ("airflow", "climate", {"cool", "heat", "fan_only"}),
        ):
            for item in room_items:
                entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
                state = self.hass.states.get(entity_id) if entity_id else None
                if not state or state.domain != domain or state.state not in states:
                    continue
                if domain == "media_player" and item.kind == "tv":
                    continue  # The existing TV reaction has its own priority.
                if domain == "climate" and state.attributes.get("hvac_action") in (
                    "idle",
                    "off",
                ):
                    continue
                return activity, item, None
        for opening in room_windows:
            entity_id = self.apartment.bindings.get(f"opening:{opening.id}")
            state = self.hass.states.get(entity_id) if entity_id else None
            if not state:
                continue
            is_open = (
                state.domain == "cover" and state.state in ("open", "opening")
            ) or (
                state.domain == "binary_sensor"
                and state.state == "on"
                and state.attributes.get("device_class")
                in ("window", "door", "opening")
            )
            if is_open:
                return "fresh_air", None, opening
        return None

    def _plan_residents(self, now: float) -> None:
        """Update deterministic resident activity plans without building a snapshot."""
        self._evaluate_residents(now, self._lit_rooms(), update_plan=True)

    def _resident_members_snapshot(
        self, now: float, lit_rooms: set[str]
    ) -> list[dict[str, Any]]:
        """Compute live room, furniture target and activity for added residents."""
        if not self.apartment.residents:
            return []
        self._advance_world(now)
        return self._evaluate_residents(now, lit_rooms, update_plan=False)

    def _evaluate_residents(
        self, now: float, lit_rooms: set[str], *, update_plan: bool
    ) -> list[dict[str, Any]]:
        """Evaluate live room, furniture target and activity for added residents."""
        if not self.apartment.residents:
            return []
        temps = self._room_temperatures()
        weather = self._weather_condition()
        space_ids = list(self.apartment.spaces)
        result: list[dict[str, Any]] = []
        slot_base = int(now // 55)
        occupied: dict[str, set[tuple[int, int]]] = {}
        reserved: set[str] = set()

        def local_hour(timestamp: float) -> int:
            return dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).hour

        for member in sorted(
            self.apartment.residents.values(), key=lambda item: item.id
        ):
            routine = choose_activity(
                member.energy,
                member.hunger,
                member.fun,
                local_hour(now),
                member.personality,
                member.habits,
            )
            seed = sum(ord(ch) for ch in member.id)
            slot = slot_base + seed
            current_room_id = resident_room(member, space_ids, now)
            social_peer = next(
                (
                    other
                    for other in self.apartment.residents.values()
                    if other.id != member.id
                    and member.affinity.get(other.id, 0)
                    >= (1800 if member.personality == "social" else 3600)
                    and resident_room(other, space_ids, now) == current_room_id
                    and other.affinity.get(member.id, 0)
                    >= (1800 if other.personality == "social" else 3600)
                    and choose_activity(
                        other.energy,
                        other.hunger,
                        other.fun,
                        local_hour(now),
                        other.personality,
                        other.habits,
                    )
                    == "rest"
                ),
                None,
            )

            temp = temps.get(current_room_id)
            comfort = (
                "cold"
                if temp is not None and temp < 19.0
                else "hot"
                if temp is not None and temp > 27.0
                else "cozy"
            )
            room_items = sorted(
                (
                    item
                    for item in self.apartment.furniture.values()
                    if item.room_id == current_room_id
                ),
                key=lambda item: item.id,
            )
            room_windows = [
                op
                for op in self.apartment.openings.values()
                if op.room_id == current_room_id and op.kind in ("window", "patio_door")
            ]
            room_lit = current_room_id in lit_rooms

            target_item = None
            target_window = None
            activity = "rest"
            urgent_sleep = member.energy < 25 or (
                member.planned_activity in ("sleep", "nap") and member.energy < 55
            )
            urgent_food = member.hunger < 30 or (
                member.planned_activity in ("cook", "snack") and member.hunger < 70
            )
            urgent_fun = member.fun < 20 or (
                member.planned_activity == "play" and member.fun < 60
            )
            if urgent_sleep:
                activity = "sleep"
            elif urgent_food:
                activity = "cook"
            elif urgent_fun:
                activity = "play"
            elif comfort == "cold" and (
                beds := [i for i in room_items if i.kind == "bed"]
            ):
                target_item = beds[0]
                activity = "sleep"
            elif comfort == "hot" and (
                acs := [i for i in room_items if i.kind == "air_conditioner"]
            ):
                target_item = acs[0]
                activity = "hot_rest"
            elif comfort == "cold":
                activity = "cold_rest"
            elif comfort == "hot":
                activity = "hot_rest"
            elif (
                weather in ("rainy", "pouring", "snowy", "snowy-rainy") and room_windows
            ):
                activity = "window"
            elif not room_lit and (beds := [i for i in room_items if i.kind == "bed"]):
                target_item = beds[0]
                activity = "sleep"
            else:
                tvs = [
                    i
                    for i in room_items
                    if i.kind == "tv"
                    and (b := self.apartment.bindings.get(f"furniture:{i.id}"))
                    and (st := self.hass.states.get(b))
                    and st.state in (STATE_ON, "playing")
                ]
                if tvs:
                    target_item = tvs[0]
                    activity = "tv"
                elif reaction := self._resident_device_reaction(
                    room_items, room_windows
                ):
                    activity, target_item, target_window = reaction
                elif social_peer and routine == "rest":
                    activity = "social"
                else:
                    preferred = {
                        "sleep": ("bed",),
                        "cook": ("kitchen_counter", "fridge", "dining_table"),
                        "play": ("rug", "runner_rug", "bookcase"),
                        "rest": (),
                    }[routine]
                    target_item = next(
                        (
                            item
                            for kind in preferred
                            for item in room_items
                            if item.kind == kind
                        ),
                        None,
                    )
                    if target_item:
                        activity = {"sleep": "sleep", "cook": "cook", "play": "play"}[
                            routine
                        ]
                        if target_item.kind == "bookcase":
                            activity = "read"
                    elif routine != "rest":
                        activity = routine
                    else:
                        candidates = [
                            i
                            for i in room_items
                            if i.kind
                            in (
                                "sofa",
                                "chair",
                                "dining_table",
                                "desk",
                                "bookcase",
                                "kitchen_counter",
                                "rug",
                                "runner_rug",
                            )
                        ]
                        preferred_leisure = LEISURE_PREFERENCES.get(
                            member.personality, ()
                        )
                        candidates = [
                            item
                            for item in candidates
                            if item.kind in preferred_leisure
                        ] or candidates
                        if candidates:
                            target_item = candidates[(slot // 2) % len(candidates)]
                            if target_item.kind in ("sofa", "chair", "dining_table"):
                                activity = "sit"
                            elif target_item.kind in ("desk", "bookcase"):
                                activity = "read"
                            elif target_item.kind == "kitchen_counter":
                                activity = "cook"
                            else:
                                activity = (
                                    "play"
                                    if member.personality == "playful"
                                    or member.kind in PET_KINDS
                                    else "rest"
                                )

            # Furniture used for solitary activities is reserved in stable resident-ID order.
            exclusive = {
                "sleep": ("bed",),
                "sit": ("chair", "sofa", "dining_table"),
                "read": ("desk", "bookcase"),
                "cook": ("kitchen_counter", "fridge", "dining_table"),
            }
            if activity in exclusive:
                if target_item is None or target_item.id in reserved:
                    target_item = next(
                        (
                            item
                            for kind in exclusive[activity]
                            for item in room_items
                            if item.kind == kind and item.id not in reserved
                        ),
                        None,
                    )
                if target_item is None:
                    activity = {"sleep": "nap", "cook": "snack"}.get(
                        activity, "cold_rest" if comfort == "cold" else "rest"
                    )
                else:
                    reserved.add(target_item.id)

            # Account for this chosen plan until the next state change or schedule tick.
            if update_plan or member.planned_activity is None:
                if member.planned_activity is None:
                    member.needs_updated_at = now
                member.planned_activity = activity

            if target_item is not None:
                x = target_item.x
                y = target_item.y
                if target_item.kind == "tv":
                    y = min(84, y + 18)
                elif target_item.kind in (
                    "kitchen_counter",
                    "bookcase",
                ) or activity in ("music", "vacuum", "airflow"):
                    y = min(84, y + 14)
                furniture_id = target_item.id
                furniture_kind = target_item.kind
            elif activity in ("window", "fresh_air") and room_windows:
                win = target_window or room_windows[0]
                x = (
                    50
                    if win.side in ("north", "south")
                    else (20 if win.side == "west" else 80)
                )
                y = (
                    50
                    if win.side in ("east", "west")
                    else (20 if win.side == "north" else 80)
                )
                furniture_id = None
                furniture_kind = None
            elif activity == "social":
                x, y = 50, 50
                furniture_id = None
                furniture_kind = None
            else:
                x = 34 + ((seed + slot) % 33)
                y = 38 + ((seed * 3 + slot) % 30)
                furniture_id = None
                furniture_kind = None

            # Keep residents in the same room at distinct positions, including shared targets.
            used = occupied.setdefault(current_room_id, set())
            base_x, base_y = x, y
            if (x, y) in used:
                for index in range(1, 81):
                    candidate = (
                        10 + (base_x - 10 + index * 7) % 81,
                        10 + (base_y - 10 + index * 11) % 81,
                    )
                    if candidate not in used:
                        x, y = candidate
                        break
            used.add((x, y))
            result.append(
                {
                    **asdict(member),
                    "current_room_id": current_room_id,
                    "activity": activity,
                    "x": x,
                    "y": y,
                    "furniture_id": furniture_id,
                    "furniture_kind": furniture_kind,
                    "comfort": comfort,
                    "social_peer_id": social_peer.id if activity == "social" else None,
                    "player": self._player_snapshot(
                        member.player_bond,
                        member.player_last_at,
                        member.player_reaction,
                        member.player_reaction_until,
                        now,
                    ),
                    "needs": {
                        "energy": round(member.energy),
                        "hunger": round(member.hunger),
                        "fun": round(member.fun),
                    },
                }
            )
        return result

    @callback
    def _apartment_snapshot(self, now: float) -> dict:
        data = self.apartment.dump()
        data["room_sizes"] = ROOM_SIZES
        data["furniture_sizes"] = FURNITURE_SIZES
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
            item.update(
                state=state,
                name=entity.name if entity else fixture.entity_id,
                brightness=brightness,
                rgb_color=rgb,
            )
        for space in data["spaces"]:
            space["lit"] = space["id"] in lit_rooms
            if area_registry is not None and (area_id := space.get("area_id")):
                area = area_registry.async_get_area(area_id)
                space["area_name"] = area.name if area else None
        enriched_bindings: dict[str, dict[str, Any]] = {}
        for key, entity_id in self.apartment.bindings.items():
            entity = self.hass.states.get(entity_id)
            domain = entity.domain if entity else entity_id.partition(".")[0]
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
        data["bindings"] = enriched_bindings
        data["residents"] = self._resident_members_snapshot(now, lit_rooms)
        return data
