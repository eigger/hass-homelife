"""Feel one room at a time, then propose how to cope there."""

from dataclasses import dataclass
from typing import Any

from ... import air, feelings
from ...const import PET_KINDS
from ..const import (
    AC_KINDS,
    DRINK_KINDS,
    ELECTRIC_BLANKET,
    FAN_KINDS,
    HEATER,
    HUMIDIFIER,
    THERMOMETER,
    THERMOMETER_GLANCE,
    WATER_PURIFIER,
)
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick


@dataclass(slots=True)
class Record:
    """Only the resident fields used by feelings, including episode closure."""

    id: str
    kind: str
    personality: str
    preferences: dict
    traits: dict
    coping_value: dict
    relationship: dict
    discomfort: dict
    refuge: dict | None
    dirty: bool = False
    air_hold: dict | None = None

    @classmethod
    def start(cls, member):
        # advance_axis replaces each entry. Only ending a hold edits an old
        # entry, copied there. A refuge is always replaced, never edited.
        # Only closing a previous episode can change traits, learned values
        # or the event list. No other part of the relationship is used.
        traits, values = member.traits, member.coping_value
        relationship = {}
        if member.discomfort:
            traits, values = traits.copy(), values.copy()
            if "events" in member.relationship:
                relationship["events"] = member.relationship["events"].copy()
        return cls(
            member.id,
            member.kind,
            member.personality,
            member.preferences,
            traits,
            values,
            relationship,
            member.discomfort.copy(),
            member.refuge,
        )


@dataclass(frozen=True, slots=True)
class Response:
    room_id: str
    climate_axis: str | None
    comfort: str
    record: Record | None


def refuge(tick: Tick, member, room_id: str, air_room: str | None) -> tuple[str, bool]:
    """Where the hold takes them, and whether to release it before new readings."""
    if not member.refuge and air_room:
        return air_room, False
    if member.refuge:
        held = feelings.sticky_refuge(
            member,
            tick.temp_readings,
            tick.lit_rooms,
            tick.decision_at,
            tick.humidity_readings,
        )
    else:
        held = feelings.refuge_room(member)
    if held in tick.rooms:
        return held, False
    return room_id, bool(member.refuge)


def prepare(
    tick: Tick,
    resident,
    room_id: str,
    *,
    pinned,
    reaction,
    refuge_ended,
    curled_up,
    air_free,
    air_left,
    air_moved,
) -> Response:
    """Each move changes the room sensed next, even before urgent rules run."""
    if pinned:
        return Response(room_id, None, "cozy", None)
    member = Record.start(resident)
    now, decision_at = tick.now, tick.decision_at
    if refuge_ended:
        axis = member.refuge["axis"]
        if held := member.discomfort.get(axis):
            member.discomfort[axis] = {**held, "refuge": None}
        member.refuge = None
        member.dirty = True
    if feelings.apply_temperature(member, tick.temp_readings.get(room_id), now):
        member.dirty = True
    temp_felt = feelings.active_temperature_axis(member)
    temp_axis = temp_felt
    if temp_axis:
        if (
            temp_axis == "hot"
            and not curled_up
            and feelings.pace_heat(member, now, tick.heat_phases[member.id])
        ):
            member.dirty = True
        if curled_up or feelings.coping_paused(member, temp_axis, decision_at):
            temp_axis = None
    if temp_axis and reaction is None:
        _choose_temperature_coping(
            member,
            temp_axis,
            room_id,
            tick,
            tick.temp_readings,
            heat_phase=tick.heat_phases[member.id],
        )
        room_id = _destination(member.discomfort.get(temp_axis, {}), room_id, tick)
        if feelings.coping_paused(member, temp_axis, decision_at):
            temp_axis = None
    # Humidity is felt too, but temperature is the louder complaint.
    if feelings.apply_humidity(member, tick.humidity_readings.get(room_id), now):
        member.dirty = True
    humidity_axis = feelings.active_humidity_axis(member)
    # Humidity cannot be fixed, so coping with it is bounded.
    if (
        humidity_axis
        and not temp_felt
        and not curled_up
        and feelings.pace_humidity(member, humidity_axis, now)
    ):
        member.dirty = True
    humidity_felt = humidity_axis
    if curled_up or feelings.coping_paused(member, humidity_axis, decision_at):
        humidity_axis = None
    if humidity_axis and not temp_felt and reaction is None:
        _choose_temperature_coping(
            member,
            humidity_axis,
            room_id,
            tick,
            tick.humidity_readings,
            weather=tick.weather,
        )
        room_id = _destination(member.discomfort.get(humidity_axis, {}), room_id, tick)

    if air.feel_air(member, room_id, tick.air_readings, now):
        member.dirty = True
    entry = member.discomfort.get("stuffy")
    stuffy_felt = bool(entry and entry["active"])
    if stuffy_felt and not (temp_felt or humidity_felt) and reaction is None:
        changed, member.air_hold = air.cope_with_air(
            member, room_id, tick, air_free and not member.refuge, air_left, air_moved
        )
        if changed:
            member.dirty = True
        if member.air_hold:
            room_id = member.air_hold["room_id"]
    return Response(
        room_id,
        temp_axis or (None if temp_felt else humidity_axis),
        temp_felt or humidity_felt or ("stuffy" if stuffy_felt else "cozy"),
        member,
    )


def climate(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Use the chosen option if possible, otherwise rest."""
    if not (axis := who.climate_axis):
        return None
    entry = who.member.discomfort[axis]
    fallback = f"{axis}_rest"
    kind = entry.get("coping") or fallback
    if (
        kind == "check_thermometer"
        and tick.now - entry.get("coping_at", tick.now) >= THERMOMETER_GLANCE
    ):
        kind = fallback
    chosen = coping_target(
        kind, who.items, who.room_id in tick.window_rooms, tick.humidifier_roles
    )
    coped = chosen is not None
    if not coped:
        kind, chosen = fallback, coping_target(fallback, who.items)
    activity, target = chosen
    return Proposal(
        rule="climate",
        activity=activity,
        room_id=who.room_id,
        target_id=target.id if target else None,
        coping_kind=kind,
        climate_coped=coped,
    )


def _choose_temperature_coping(
    member,
    axis,
    room_id,
    tick: Tick,
    readings,
    weather=None,
    *,
    heat_phase=0,
) -> None:
    """Pick, once per episode, how this resident copes with being cold or hot."""
    now = tick.now
    room_items = tick.room_items.get(room_id, ())
    entry = member.discomfort[axis]
    held = now - entry.get("coping_at", 0.0) < feelings.COPING_HOLD
    if entry.get("coping") and (held or entry.get("refuge")):
        return
    kinds = {item.kind for item in room_items}
    windows = room_id in tick.window_rooms
    options: dict[str, str | None] = {}
    if axis == "cold":
        options["cold_rest"] = None
        if kinds & {"sofa", "chair", "armchair"}:
            options["blanket"] = None
        if kinds & DRINK_KINDS and member.kind not in PET_KINDS:
            options["warm_drink"] = None
        if "bed" in kinds:
            options["bed_rest"] = None
        if HEATER in kinds:
            options["heater"] = None
        if ELECTRIC_BLANKET in kinds and kinds & {"bed", "sofa"}:
            options["electric_blanket"] = None
        if THERMOMETER in kinds:
            options["check_thermometer"] = None
        if other := feelings.better_room("cold", room_id, readings, member.preferences):
            options["move_warmer"] = other
    elif axis == "hot":
        options["hot_rest"] = None
        if kinds & DRINK_KINDS:
            options["cool_drink"] = None
        if kinds.intersection(AC_KINDS):
            options["air_conditioner"] = None
        if kinds & set(FAN_KINDS):
            options["fan"] = None
        if THERMOMETER in kinds:
            options["check_thermometer"] = None
        if other := feelings.better_room("hot", room_id, readings, member.preferences):
            options["move_cooler"] = other
    elif axis == "humid":
        options["humid_rest"] = None
        if windows and weather not in feelings.WET_WEATHER:
            options["window_air"] = None
        if kinds.intersection(AC_KINDS):
            options["ac_dry"] = None
        if any(
            tick.humidifier_roles[item.id] == "dehumidifier"
            for item in room_items
            if item.kind == HUMIDIFIER
        ):
            options["dehumidifier"] = None
        if other := feelings.better_room(
            "humid", room_id, readings, member.preferences
        ):
            options["move_drier"] = other
    else:
        options["dry_rest"] = None
        if kinds & DRINK_KINDS:
            options["water_drink"] = None
        if any(
            tick.humidifier_roles[item.id] == "humidifier"
            for item in room_items
            if item.kind == HUMIDIFIER
        ):
            options["humidifier"] = None
        if other := feelings.better_room("dry", room_id, readings, member.preferences):
            options["move_moister"] = other
    avoid = entry.get("avoid")
    if avoid in options and len(options) > 1:
        del options[avoid]
    key = f"{member.id}:{axis}:{int(entry['since'])}:{int(now // feelings.COPING_HOLD)}"
    if entry.get("rerolls"):
        key += f":r{entry['rerolls']}"
    kind = feelings.choose_coping(
        entry["level"], member.traits, member.coping_value, options, key
    )
    start = now
    if kind == "hot_rest" and not entry["coping_at"] and not entry.get("rerolls"):
        start += heat_phase * feelings.HEAT_COPE_SECONDS
    entry.update(coping=kind, coping_at=start, refuge=options[kind])
    entry.pop("learned", None)
    entry.pop("ran", None)
    entry.pop("abandoned", None)
    if options[kind]:
        feelings.hold_refuge(member, options[kind], room_id, axis, now)
    else:
        member.refuge = None
    member.dirty = True


def _destination(entry, room_id, tick):
    refuge = entry.get("refuge")
    return refuge if refuge in tick.rooms and refuge != room_id else room_id


def coping_target(
    kind: str, room_items, has_window: bool = False, roles: dict | None = None
):
    """Return (activity, furniture) for a coping option, or None if it cannot be done here.

    ``roles`` maps humidifier IDs to their role (see ``_humidifier_role``).
    """

    def first(*kinds):
        return next(
            (item for kind in kinds for item in room_items if item.kind == kind),
            None,
        )

    if kind in ("humid_rest", "dry_rest"):
        return "rest", None
    if kind in ("move_drier", "move_moister"):
        return "rest", None
    if kind == "window_air":
        return ("window", None) if has_window else None
    if kind == "ac_dry":
        unit = first(*AC_KINDS)
        return ("rest", unit) if unit else None
    if kind in ("humidifier", "dehumidifier"):
        unit = next(
            (
                item
                for item in room_items
                if item.kind == HUMIDIFIER
                and (roles or {}).get(item.id, "humidifier") == kind
            ),
            None,
        )
        return ("rest", unit) if unit else None
    if kind == "check_thermometer":
        gauge = first(THERMOMETER)
        return ("rest", gauge) if gauge else None
    if kind == "water_drink":
        counter = first(WATER_PURIFIER, "kitchen_counter")
        return (feelings.DRINK_ACTIVITY, counter) if counter else None
    if kind in ("blanket", "move_warmer", "move_cooler"):
        seat = first("armchair", "sofa", "chair")
        if seat or kind != "blanket":
            return ("sit", seat) if seat else ("rest", None)
        return None
    if kind in ("warm_drink", "cool_drink"):
        counter = first(WATER_PURIFIER, "kitchen_counter")
        return (feelings.DRINK_ACTIVITY, counter) if counter else None
    if kind == "bed_rest":
        bed = first("bed")
        return ("sleep", bed) if bed else None
    if kind == "air_conditioner":
        unit = first(*AC_KINDS)
        return ("hot_rest", unit) if unit else None
    if kind == "fan":
        unit = first(*FAN_KINDS)
        return ("hot_rest", unit) if unit else None
    if kind == "heater":
        unit = first(HEATER)
        return ("warm_hands", unit) if unit else None
    if kind == "electric_blanket":
        blanket = first(ELECTRIC_BLANKET)
        spots = [item for item in room_items if item.kind in ("bed", "sofa")]
        if not blanket or not spots:
            return None
        # Under the blanket: the bed or sofa it lies on (else the nearest one).
        spot = min(
            spots,
            key=lambda item: (
                (item.x - blanket.x) ** 2 + (item.y - blanket.y) ** 2,
                item.kind != "bed",
                item.id,
            ),
        )
        return ("sleep", spot) if spot.kind == "bed" else ("nap", spot)
    if kind in ("cold_rest", "hot_rest"):
        return kind, None
    return None


@dataclass(frozen=True, slots=True)
class Darkness:
    room_id: str
    activity: str
    target: Any
    coping: dict | None
    record: Record


def darkness(
    tick: Tick, resident, room_id, room_lit, activity, target_item
) -> Darkness | None:
    """An existing episode still advances when the resident stops reading."""
    if activity != "read" and "dark" not in resident.discomfort:
        return None
    member = Record.start(resident)
    now, lit_rooms, lux = tick.now, tick.lit_rooms, tick.lux_readings.get(room_id)
    wants_light = activity == "read"
    pressure = feelings.dark_pressure(
        room_lit, wants_light, member.preferences, member.traits, lux
    )
    if feelings.apply_pressures(member, {"dark": pressure}, now):
        member.dirty = True
    entry = member.discomfort.get("dark")
    coping = None
    if entry and entry["active"] and wants_light and not room_lit:
        if not entry.get("coping"):
            options = {"dark_switch": None}
            if refuge := _lit_reading_room(room_id, tick):
                options["move_lit"] = refuge
            avoid = entry.get("avoid")
            if avoid in options and len(options) > 1:
                del options[avoid]
            key = f"{member.id}:dark:{int(entry['since'])}"
            if entry.get("rerolls"):
                key += f":r{entry['rerolls']}"
            kind = feelings.choose_coping(
                entry["level"], member.traits, member.coping_value, options, key
            )
            entry.update(coping=kind, coping_at=now, refuge=options[kind])
            entry.pop("learned", None)
            if options[kind]:
                feelings.hold_refuge(member, options[kind], room_id, "dark", now)
            else:
                member.refuge = None
            member.dirty = True
        if entry.get("coping") == "move_lit" and entry.get("refuge") in lit_rooms:
            room_id = entry["refuge"]
            room_items = tick.room_items.get(room_id, ())
            target_item = next(
                (
                    item
                    for kind in ("desk", "bookcase", "armchair", "chair", "sofa")
                    for item in room_items
                    if item.kind == kind
                ),
                None,
            )
            activity = "read" if target_item else "rest"
            coping = {"axis": "dark", "kind": "move_lit"}
        else:
            activity, target_item = "rest", None
            coping = {"axis": "dark", "kind": "dark_switch"}
    elif (
        entry
        and entry["active"]
        and entry.get("coping") == "move_lit"
        and wants_light
        and room_lit
    ):
        coping = {"axis": "dark", "kind": "move_lit"}
    return Darkness(room_id, activity, target_item, coping, member)


def _lit_reading_room(here: str, tick: Tick) -> str | None:
    """A lit room with somewhere to read, preferring desks and bookcases."""
    best: tuple[int, str] | None = None
    for room_id in sorted(tick.lit_rooms):
        if room_id == here or room_id not in tick.rooms:
            continue
        kinds = {
            item.kind
            for item in tick.room_items.get(room_id, ())
            if item.room_id == room_id
        }
        rank = (
            0
            if kinds & {"desk", "bookcase"}
            else 1
            if kinds & {"armchair", "chair", "sofa"}
            else None
        )
        if rank is not None and (best is None or rank < best[0]):
            best = (rank, room_id)
    return best[1] if best else None
