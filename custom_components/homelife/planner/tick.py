"""The inputs of one plan tick: gathered once, before anybody is planned.

Nothing here changes while the residents are planned. What does change on the way -
seats, meals, bowl levels, lids - is kept beside it, not in it.
"""

import zlib
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from homeassistant.util import dt as dt_util

from .. import feelings, jangdok, outings, pet_care
from ..const import MOVEMENT_SECONDS
from ..plants import linked_pots
from .const import (
    CAT_TREE,
    ELECTRIC_BLANKET,
    EMPTY_TANK,
    HUMIDIFIER,
    NO_REAL_STATE,
    PET_BALL,
    PET_BED,
    REFILL_WATER,
    WASHBASIN,
)
from .device_inputs import Readings, notice_context

# A tank with no real state is seen to in TANK_TURNS turns of two plan slots in every
# TANK_PERIOD turns (about twice a day, see the air objects in room_snapshot.py).
TANK_PERIOD = 400
TANK_TURNS = 2


def _tank_due(unit_id: str, turn: int) -> bool:
    """Whether this shared turn (two plan slots) is inside the unit's chore window."""
    start = zlib.crc32(unit_id.encode()) % TANK_PERIOD
    return (turn - start) % TANK_PERIOD < TANK_TURNS


@dataclass(frozen=True, slots=True)
class Tick:
    """What one plan reads. The mappings are read, never written."""

    now: float
    lit_rooms: set[str]
    event_tick: bool
    # The plan slot, and how this plan stands to the one before it.
    slot_base: int
    same_tick: bool
    replay_input: bool
    decision_at: float
    # The local moment.
    local_day: int
    local_clock: datetime
    # Sensors and weather.
    temp_readings: Mapping[str, Any]
    humidity_readings: Mapping[str, Any]
    lux_readings: Mapping[str, Any]
    air_readings: Mapping[str, Any]
    weather: Any
    exposure: Mapping[str, Any]
    occupied_rooms: frozenset[str]
    # The home.
    rooms: frozenset[str]
    furniture: Mapping[str, Any]
    room_items: Mapping[str, list]
    window_rooms: frozenset[str]
    purifier_rooms: frozenset[str]
    humidifier_roles: Mapping[str, str]
    space_ids: Any
    chore_log: Any
    real_pots: Any
    bowl_items: Mapping[str, Any]
    pet_beds: Mapping[str, Any]
    trees: Mapping[str, Any]
    washbasins: list
    toilets: list
    sofa_balls: Mapping[str, str]
    throw: dict | None
    # Balls out of play: under a sofa, or just thrown.
    hidden_balls: frozenset[str]
    balls: Mapping[str, Any]
    tanks: Mapping[str, str]
    warm_blankets: frozenset[str]
    airing: bool
    lid_day: int
    # Whether the day of the lids had been settled before this plan.
    settled: bool
    feeding: str | None
    apartment: Any
    devices: Readings
    welcoming: bool
    welcome_cast: Any
    notices: Any
    # The front door, or None, and the furniture of its room.
    entry_door: Any
    entry_items: list
    # Who is home.
    outside: Any
    present: Mapping[str, Any]
    heat_phases: Mapping[str, int]
    simulation_seed: int
    # What the plan before left.
    previous_at: float | None
    turns: Mapping[str, Any]
    seat_input: Mapping[str, tuple[str, int]] | None
    activity_before: Mapping[str, str]
    previous_meals: Mapping[str, Any]
    previous_runs: Mapping[str, Any]


def _timing(home, now: float) -> tuple[dict[str, Any], dict, Any]:
    """Who is home, and how this plan stands to the one before it."""
    # A publish after a commit must not immediately roll another choice.
    previous_at, turns, prior_seats = home._activity_input
    # Whoever is out takes no part in anything here (see outings.py), and
    # nor does whoever is out in the yard (see yard.py).
    outside = home._yard_guests(now)
    present = {
        who: member
        for who, member in home.apartment.residents.items()
        if outings.at_home(member, now) and who not in outside
    }
    slot_base = int(now // MOVEMENT_SECONDS)
    same_tick = previous_at is not None and previous_at // MOVEMENT_SECONDS == slot_base
    # A second plan at the same instant replays the seats and schedule of the
    # first. A replan later in the slot can still advance a timed hold.
    replay_input = (
        same_tick
        and (previous_at == now)
        and home._activity_turns.keys() == present.keys()
    )
    decision_at = previous_at if replay_input else now
    if not replay_input:
        turns = home._activity_turns
    # Arrivals change the seat order, but do not restart anybody else's tick.
    before = home._activity_before if same_tick else {}
    activity_before = {
        who: before.get(who, member.planned_activity) for who, member in present.items()
    }
    # Replay the same seat inputs during a shared turn. A freed sofa seat
    # can otherwise turn an armchair reader into an invitee on a panel read.
    seat_input = (
        prior_seats
        if replay_input
        else home._held_seats(getattr(home, "_seat_memory", None), present, now)
    )
    replay = getattr(home, "_shared_seat_input", None)
    if replay and replay[0] == slot_base and replay[1] == present.keys():
        seat_input = replay[2]
    timing = {
        "previous_at": previous_at,
        "slot_base": slot_base,
        "same_tick": same_tick,
        "replay_input": replay_input,
        "decision_at": decision_at,
        "turns": turns,
        "activity_before": activity_before,
        "seat_input": seat_input,
    }
    return timing, present, outside


def _humidifiers(home, slot_base: int) -> tuple[dict[str, str], dict[str, str]]:
    """Read the roles and find the units due for their shared chore window."""
    humidifier_roles = {}
    tanks: dict[str, str] = {}
    for item in home.apartment.indoor_furniture():
        if item.kind != HUMIDIFIER:
            continue
        humidifier_roles[item.id] = home._humidifier_role(item)
        entity_id = home.apartment.bindings.get(f"furniture:{item.id}")
        state = home.hass.states.get(entity_id) if entity_id else None
        if (state is None or state.state in NO_REAL_STATE) and _tank_due(
            item.id, slot_base // 2
        ):
            tanks[item.id] = (
                EMPTY_TANK
                if humidifier_roles[item.id] == "dehumidifier"
                else REFILL_WATER
            )
    return humidifier_roles, tanks


def gather(home, now: float, lit_rooms: set[str], *, event_tick: bool) -> Tick:
    """Read everything one plan of ``home`` starts from."""
    temp_readings = home._room_temperature_readings(now)
    humidity_readings = home._room_humidity_readings(now)
    lux_readings = home._room_illuminance_readings(now)
    air_readings = home._air_readings(now)
    home._drop_air_holds()
    weather = home._weather_condition()
    exposure = home._exposure_context(now, weather)
    space_ids = home._visit_rooms()
    timing, present, outside = _timing(home, now)
    slot_base = timing["slot_base"]
    simulation_seed = getattr(home, "_simulation_seed", 0)
    occupied_rooms = frozenset(
        room for room, reading in home._occupied_readings(now).items() if reading.value
    )
    previous_meals = getattr(home, "_cooking", {})
    previous_runs = getattr(home, "_housework", {})
    real_pots = linked_pots(home.apartment)
    indoor = home.apartment.indoor_furniture

    def of_kind(kind):
        return {item.id: item for item in indoor() if item.kind == kind}

    def fixtures(kind):
        return sorted(
            (
                item
                for item in indoor()
                if item.kind == kind and item.room_id in home.apartment.spaces
            ),
            key=lambda item: item.id,
        )

    room_items: dict[str, list] = {}
    for item in sorted(indoor(), key=lambda item: item.id):
        room_items.setdefault(item.room_id, []).append(item)
    humidifier_roles, tanks = _humidifiers(home, slot_base)
    # Electric blankets a pet may curl up on: switched on, or not connected to anything.
    warm_blankets = frozenset(
        item.id
        for item in indoor()
        if item.kind == ELECTRIC_BLANKET and home._blanket_usable(item)
    )
    heat_phases = {
        resident_id: index % feelings.HEAT_REST_PHASES
        for index, resident_id in enumerate(sorted(home.apartment.residents))
    }
    sofa_balls = {
        s.target: s.id
        for s in home.events.active
        if s.kind == "ball" and s.started <= now < s.ends
    }
    hidden_balls = set(sofa_balls)
    throw = home._throw
    if throw and throw["started"] <= now < throw["ends"]:
        hidden_balls.add(throw["target"])
    else:
        throw = None
    balls = {
        item.id: item
        for item in indoor()
        if item.kind == PET_BALL and item.id not in hidden_balls
    }
    local_day = date.toordinal(
        dt_util.as_local(datetime.fromtimestamp(now, UTC)).date()
    )
    local_clock = dt_util.as_local(datetime.fromtimestamp(now, UTC))
    # The first plan of a tick settles the day, whether the jars stand open and who
    # covers them, for its reads and replans too.
    settled = getattr(home, "_lids_seen", None)
    if settled and settled[0] == slot_base:
        _, airing, lid_day = settled
    else:
        settled = None
        airing = jangdok.airing(local_clock.hour, weather in feelings.WET_WEATHER)
        lid_day = local_day
        home._lids_seen = (slot_base, airing, lid_day)
    # A home with a real feeder that can tell has no pretend meals by the clock.
    feeding = (
        None
        if home._real_feeder()
        else pet_care.feeding_step(
            dt_util.as_local(datetime.fromtimestamp(slot_base * MOVEMENT_SECONDS, UTC))
        )
    )
    notices = notice_context(
        home, now, weather, local_day, local_clock.hour * 60 + local_clock.minute
    )
    door = outings.entry_door(home.apartment)
    return Tick(
        now=now,
        **timing,
        lit_rooms=lit_rooms,
        event_tick=event_tick,
        local_day=local_day,
        local_clock=local_clock,
        temp_readings=temp_readings,
        humidity_readings=humidity_readings,
        lux_readings=lux_readings,
        air_readings=air_readings,
        weather=weather,
        exposure=exposure,
        occupied_rooms=occupied_rooms,
        rooms=frozenset(home.apartment.spaces),
        furniture=home.apartment.furniture,
        room_items=room_items,
        window_rooms=frozenset(
            op.room_id
            for op in home.apartment.openings.values()
            if op.kind in ("window", "patio_door")
        ),
        purifier_rooms=frozenset(
            item.room_id for item in home._running_purifiers(indoor())
        ),
        humidifier_roles=humidifier_roles,
        space_ids=space_ids,
        chore_log=home._chore_log,
        real_pots=real_pots,
        bowl_items=of_kind("pet_bowl"),
        pet_beds=of_kind(PET_BED),
        trees=of_kind(CAT_TREE),
        washbasins=fixtures(WASHBASIN),
        toilets=fixtures("toilet"),
        sofa_balls=sofa_balls,
        throw=throw,
        hidden_balls=frozenset(hidden_balls),
        balls=balls,
        tanks=tanks,
        warm_blankets=warm_blankets,
        airing=airing,
        lid_day=lid_day,
        settled=settled is not None,
        feeding=feeding,
        apartment=home.apartment,
        devices=Readings(home),
        welcoming=home._welcome.active(now),
        welcome_cast=home._welcome.cast,
        notices=notices,
        entry_door=door,
        entry_items=home._room_context(door.room_id, lit_rooms)[0] if door else [],
        outside=outside,
        present=present,
        heat_phases=heat_phases,
        simulation_seed=simulation_seed,
        previous_meals=previous_meals,
        previous_runs=previous_runs,
    )
