"""Which room a resident can use this turn."""

from functools import partial

from .. import (
    feelings,
    outings,
)
from ..choice import (
    NAP_FIRST,
    NAP_FROM,
)
from ..const import PET_KINDS
from ..routine import (
    WATCH_WEATHER,
)
from . import commit
from .rules import comfort as comfort_rule
from .rules import devices as device_rule
from .rules import hobbies, hygiene, leisure
from .rules import meals as meal_rule
from .seats import _Look
from .turn import Turn


def destination(turn: Turn) -> None:
    """Resolve travel, ongoing routines and shelter in priority order."""
    _leisure(turn)
    _facilities(turn)
    _comfort(turn)


def _leisure(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    lit_rooms = tick.lit_rooms
    if turn.start.free and not (
        turn.pinned
        or turn.reaction
        or turn.at_event
        or turn.sipping
        or turn.chore_item
        or outings.stage(member, now)
    ):
        rooms = leisure.rooms_for(turn.start, member, tick.space_ids)
        rooms, turn.errand_room, turn.errand_play, turn.start.errand = (
            leisure.destination(
                member,
                turn.start,
                rooms,
                turn.current_room_id,
                home._choices.get(member.id),
                gathering=turn.event_start
                or (
                    batch.event_phase == 0
                    and turn.event_free
                    and turn.current_room_id in batch.event_rooms
                ),
                reading_room=partial(
                    hobbies.reading_room, tick, member, batch.seats, rooms, turn.routine
                ),
                wanted_in=partial(
                    batch.wanted_in, member, rooms, turn.start, turn.slot, turn.hour
                ),
            )
        )
        if turn.errand_room is None:
            seen_home = home._home_seen(
                member,
                turn.start,
                rooms,
                batch.seats,
                lit_rooms=lit_rooms,
                lux=tick.lux_readings,
                picks=batch.picks,
                warm=tick.warm_blankets,
                occupied=tick.occupied_rooms,
                wet=tick.weather in WATCH_WEATHER,
                # Nobody starts a coffee at the sip, or as company
                # may be about to gather.
                closed=frozenset(
                    item.id
                    for item in home.apartment.furniture.values()
                    if item.kind == "coffee_machine"
                    and (turn.slot % 2 == 1 or turn.event_start)
                ),
            )
            turn.pick = leisure.pick(
                home._choices.get(member.id),
                member,
                turn.start,
                seen_home,
                now,
                own_bed=(
                    batch.sleep_places.sleeping_run(member) or {}
                    if member.kind in PET_KINDS
                    else {}
                ).get("bed"),
                fun_only=turn.routine == "play",
                expected=NAP_FIRST <= turn.start.energy < NAP_FROM
                and (
                    leisure._meal_soon(member)
                    or (
                        turn.human
                        and hobbies.hobby_soon(
                            tick,
                            member,
                            rooms,
                            turn.hour,
                            _Look(batch.seats),
                            lambda room: home._room_context(room, lit_rooms)[0],
                            batch.closed_now,
                        )
                    )
                ),
                seed=tick.simulation_seed,
            )
            if (
                not turn.pick.kept
                and turn.pick.choice.furniture_id
                and member.kind not in PET_KINDS
                and turn.routine == "rest"
            ):
                # Now and then a better lit desk or a quieter sofa.
                usual = home.apartment.furniture[turn.pick.choice.furniture_id]
                items, _, lit = home._room_context(usual.room_id, lit_rooms)
                turn.pick = leisure.comfortable(
                    turn.pick,
                    items,
                    _Look(batch.seats),
                    member,
                    usual,
                    lit,
                    turn.slot,
                    home._reading_lights(usual.room_id, items),
                    tick.lux_readings.get(usual.room_id),
                )
            batch.picks[member.id] = turn.pick
            if turn.decision:
                _explain(turn.decision, turn.pick, seen_home)
        turn.current_room_id = leisure.room_for(
            turn.start, turn.flight, turn.current_room_id, turn.errand_room, turn.pick
        )


def _explain(decision, pick, seen_home):
    if pick.ended:
        decision.record("choice_ended", cause=pick.ended)
    if not pick.kept:
        for item_id in sorted(seen_home.full)[:2]:
            decision.record("seats_full", target_id=item_id)
    if pick.top:
        decision.record(
            "candidates",
            candidates=[
                {
                    "activity": one.candidate.activity,
                    "room_id": one.candidate.room_id,
                    "target_id": one.candidate.furniture_id,
                    **{
                        key: round(getattr(one, key), 3)
                        for key in (
                            "score",
                            "base",
                            "need",
                            "recent",
                            "taste",
                            "distance",
                            "noise",
                            "habit",
                            "company",
                            "interest",
                        )
                    },
                }
                for one in pick.top
            ],
        )


def _facilities(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    lit_rooms = tick.lit_rooms

    def preempted(
        room_id,
        *,
        darkness=True,
        member=member,
        machine=turn.machine,
        dark_bedtime=turn.dark_bedtime,
        dark_sleep_below=turn.dark_sleep_below,
    ):
        items, windows, lit = home._room_context(room_id, lit_rooms)
        return hygiene.preempted(
            member,
            machine,
            items,
            lit,
            device_rule._resident_device_reaction(tick.devices, items, windows, now),
            darkness and dark_bedtime,
            dark_sleep_below,
        )

    turn.current_room_id, turn.wants_toilet = batch.bathroom.shower_room(
        member,
        batch.seats,
        turn.current_room_id,
        turn.toilet,
        turn.wants_toilet,
        turn.wants_wash,
        turn.wants_mirror,
        turn.routine,
        turn.pinned,
        turn.reaction,
        turn.urgent_sleep,
        turn.urgent_food,
        turn.urgent_fun,
        preempted,
    )
    turn.current_room_id, turn.wants_toilet = hygiene.toilet_room(
        tick,
        member,
        batch.seats,
        turn.current_room_id,
        turn.toilet,
        turn.wants_toilet,
        preempted,
    )
    turn.current_room_id = meal_rule.bowl_room(
        tick,
        member,
        batch.seats,
        batch.bowls,
        turn.current_room_id,
        urgent_food=turn.urgent_food,
        urgent_sleep=turn.urgent_sleep,
        pinned=turn.pinned,
        reaction=turn.reaction,
    )
    turn.current_room_id = hygiene.grooming_room(
        tick,
        member,
        batch.seats,
        turn.current_room_id,
        turn.wash,
        turn.wants_mirror,
        turn.wants_wash,
        turn.urgent_sleep,
        turn.urgent_food,
        turn.urgent_fun,
        home.apartment.indoor_furniture,
        lambda room_id: preempted(room_id, darkness=False),
    )
    turn.current_room_id, turn.place, turn.committed_sleep = batch.sleep_places.keep(
        member,
        batch.seats,
        turn.current_room_id,
        turn.place,
        planned_before=turn.planned_before,
        refuge_ended=turn.refuge_ended,
        urgent_food=turn.urgent_food,
        pinned=turn.pinned,
        reaction=turn.reaction,
        hour=turn.hour,
        wants_wash=turn.wants_wash,
        wants_mirror=turn.wants_mirror,
        wants_toilet=turn.wants_toilet,
        urgent_sleep=turn.urgent_sleep,
        routine=turn.routine,
        dark_bedtime=turn.dark_bedtime,
        dark_sleep_below=turn.dark_sleep_below,
    )


def _comfort(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    lit_rooms = tick.lit_rooms
    felt = [
        member.discomfort[axis]
        for axis in (
            feelings.active_temperature_axis(member),
            feelings.active_humidity_axis(member),
        )
        if axis
    ]
    if turn.start.worse is None:
        turn.start.worse = home._worse(
            member, turn.start, (tick.temp_readings, tick.humidity_readings)
        )
    if (
        turn.start.slept
        and turn.start.lain is not None
        and (turn.start.napping or (turn.night_sleeper and turn.routine == "sleep"))
    ):
        # Whoever lay down between two spells of coping sleeps until rested, or
        # until the room gets worse. Humidity waits while the temperature is felt.
        curled_up = bool(
            felt
            and not turn.start.worse
            and felt[0].get("coping")
            and felt[0].get("coping_at", now) <= turn.start.lain[0]
        )
    else:
        # A pet curled up sleeps its short sleep out and has a stretch, and only
        # then minds the room; one that sleeps because of it goes on coping.
        curled_up = (
            member.kind in PET_KINDS
            and turn.start.slept
            and not any(entry.get("coping") for entry in felt)
        )
    response = comfort_rule.prepare(
        tick,
        member,
        turn.current_room_id,
        pinned=turn.pinned,
        reaction=turn.reaction,
        refuge_ended=turn.refuge_ended,
        curled_up=curled_up,
        air_free=turn.air_free,
        air_left=home._air_left.get(member.id),
        air_moved=home._air_moved.get(member.id, -1e12),
    )
    commit.comfort(home, member, response.record)
    turn.current_room_id = response.room_id
    turn.room_items, turn.room_windows, turn.room_lit = home._room_context(
        turn.current_room_id, lit_rooms
    )
    turn.climate_axis, turn.comfort = response.climate_axis, response.comfort
