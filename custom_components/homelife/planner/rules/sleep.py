"""Bedtime, naps, and where each sleeper lies down."""

from dataclasses import dataclass
from typing import Any

from ... import feelings
from ...choice import NAP_UNTIL
from ...const import PET_KINDS
from ..const import (
    CHARGING_STATION,
    PET_BED,
    WAKE_ALARM,
)
from ..proposal import Proposal, SeatsView, Who
from ..sleep_places import (
    HUMAN_SLEEP_FURNITURE,
    MORI_SLEEP_FURNITURE,
    Places,
    _pet_spot,
    _sleep_spot,
)
from ..tick import Tick

# What a pet that has just woken may replace with a stretch: only idle choices.
STRETCH_AFTER = frozenset({"rest", "play", "groom", "window"})


def urgent(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Worn out, or still sleeping off the need."""
    if who.urgent_sleep and not who.nap_held:
        return Proposal("urgent_sleep", "sleep", who.room_id)
    return None


def nap(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """A nap held in place has the same priority until discomfort interrupts."""
    if who.urgent_sleep and who.nap_held:
        return Proposal("urgent_sleep", "sleep", who.room_id)
    return None


def dark(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Only a human bed starts this. A pet bed changes where, never when."""
    if (
        who.dark_bedtime
        and who.room_id not in tick.lit_rooms
        and not who.washing
        and who.member.energy < who.dark_sleep_below
        and (beds := [i for i in who.items if i.kind == "bed"])
    ):
        return Proposal("dark_bedtime", "sleep", who.room_id, beds[0].id)
    return None


def routine(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """The usual bedtime, including a return to sleep until morning."""
    if who.routine == "sleep":
        return Proposal("routine", "sleep", who.room_id)
    return None


def holds_nap(member, place, urgent_food, now, hazards):
    # A nap on a sofa or an armchair is finished where it began, unless the
    # resident is hungry or a safety sensor of that room is raising an alert.
    return (
        place is not None
        and place.kind != "bed"
        and member.energy < NAP_UNTIL
        and member.planned_activity != WAKE_ALARM
        and not urgent_food
        # Cold, heat and damp are coped with first, by a nap or otherwise.
        and not member.refuge
        and not (
            (
                axis := feelings.active_temperature_axis(member)
                or feelings.active_humidity_axis(member)
            )
            and not feelings.coping_paused(member, axis, now)
        )
        and not any(record["room_id"] == place.room_id for record in hazards.values())
    )


@dataclass(frozen=True, slots=True)
class Rest:
    """Inputs to settling a sleep candidate, including a leisure or coping nap."""

    who: Who
    places: Places
    place: Any
    committed: bool
    start: Any
    coping: Any
    activity: str
    target: Any


@dataclass(frozen=True, slots=True)
class Bed:
    """The seat and movement to commit, even when an alarm hides the bed."""

    whole: Any = None
    rose: str | bool | None = None
    slept_on: str | None = None
    seat: Any = None


def _nap_target(member, activity, target_item, room_items, seats):
    if not target_item:
        return None
    if activity == "nap" and (
        seats.full(target_item, member.id)
        or (target_item.kind == "sofa" and not seats.empty(target_item, member.id))
    ):
        # Lying down needs the whole sofa: take another bed or an
        # empty sofa, or nap without furniture.
        target_item = next(
            (
                item
                for item in room_items
                if item.kind in ("bed", "sofa", "armchair")
                and (item.kind != "armchair" or member.kind not in PET_KINDS)
                and not seats.full(item, member.id)
                and seats.empty(item, member.id)
            ),
            None,
        )
    return target_item


def furniture(tick: Tick, rest: Rest, seats: SeatsView) -> Proposal:
    """Choose pet furniture and check a non-human nap before darkness coping."""
    who = rest.who
    member, room_items = who.member, who.items
    activity, target_item = rest.activity, rest.target
    pinned, reaction, coping = who.pinned, who.reaction, rest.coping
    whole = None
    if (
        activity == "nap"
        and not member.kind.startswith("person_")
        and member.kind != "mori"
    ):
        target_item = _nap_target(member, activity, target_item, room_items, seats)
        if member.kind != "robot":
            whole = target_item
    if (
        member.kind in PET_KINDS
        and not pinned
        and reaction is None
        and coping is None
        and (
            (
                activity == "sleep"
                and (target_item is None or target_item.kind in ("bed", PET_BED))
            )
            or (activity == "nap" and target_item is None)
        )
    ):
        # A pet that sleeps where there is a pet bed curls up in a free one
        # (its own first), else on a free rug; with neither the usual bed
        # or spot below stays. A sleeping pet's bed is reserved below.
        own_bed = (rest.places.sleeping_run(member) or {}).get("bed")
        spot = _pet_spot(room_items, seats, member, own_bed, tick.warm_blankets)
        if spot is not None:
            target_item = spot
            if spot.kind != PET_BED:
                activity = "nap"
            if activity == "nap":
                whole = spot
    return Proposal(
        "furniture_selection",
        activity,
        who.room_id,
        target_item.id if target_item else None,
        record=Bed(whole),
    )


def _lying_place(rest: Rest, seats: SeatsView):
    who = rest.who
    member, current_room_id = who.member, who.room_id
    human = member.kind.startswith("person_")
    reaction, coping = who.reaction, rest.coping
    place, committed_sleep, target_item = rest.place, rest.committed, rest.target
    # Asleep again, they lie down where they lay, unless coping or a
    # reaction is settling it in the room they are in.
    kinds = HUMAN_SLEEP_FURNITURE if human else MORI_SLEEP_FURNITURE
    keeps = (
        place is not None
        and coping is None
        and reaction is None
        and seats.empty(place, member.id)
    )
    if (
        keeps
        and not committed_sleep
        and member.refuge
        and place.room_id != current_room_id
    ):
        # They sleep in the refuge if it has somewhere to lie down.
        spot = _sleep_spot(
            rest.places.apartment,
            seats,
            member.id,
            current_room_id,
            kinds,
            local_only=True,
        )
        # The one Mori is keeping there does not count.
        if spot is not None and not seats.lent_away(spot, member.id):
            keeps, target_item = False, spot
    if keeps:
        target_item = place
    elif (
        target_item is None
        or (member.kind == "mori" and target_item.kind not in MORI_SLEEP_FURNITURE)
        or not seats.empty(target_item, member.id)
        # The bed of a dark room may be the one Mori is keeping.
        or (
            coping is None
            and reaction is None
            and seats.lent_away(target_item, member.id)
        )
    ):
        # Whoever shelters lies down there if they can: the better bed of the
        # room they left would only send them off again.
        target_item = next(
            (
                spot
                for local in (
                    (True,)
                    if coping or reaction
                    else (True, False)
                    if member.refuge
                    else (False,)
                )
                if (
                    spot := _sleep_spot(
                        rest.places.apartment,
                        seats,
                        member.id,
                        current_room_id,
                        kinds,
                        local_only=local,
                    )
                )
            ),
            None,
        )
    return target_item


def settle(tick: Tick, rest: Rest, seats: SeatsView) -> Proposal:
    """Resolve the sleeping place before accepting the candidate."""
    who = rest.who
    member, current_room_id = who.member, who.room_id
    human = member.kind.startswith("person_")
    pinned, reaction, coping = who.pinned, who.reaction, rest.coping
    activity, target_item = rest.activity, rest.target
    start = rest.start
    notices = tick.notices
    whole = None
    rose = start.rose
    if (
        member.kind == "robot"
        and not pinned
        and reaction is None
        and coping is None
        and activity in ("sleep", "nap")
        and (
            station := _sleep_spot(
                rest.places.apartment,
                seats,
                member.id,
                current_room_id,
                (CHARGING_STATION,),
            )
        )
    ):
        current_room_id = station.room_id
        activity, target_item = "charge", station
        whole = station
    elif member.kind == "robot" and activity == "nap" and target_item:
        whole = target_item
    if (human or member.kind == "mori") and activity in ("sleep", "nap"):
        target_item = _lying_place(rest, seats)
        if rose is None and start.slept and target_item:
            rose = target_item.room_id != start.room_id and (target_item.room_id)
        if rose:
            # Nobody is carried from one bed to another asleep: they get up and
            # walk there first.
            current_room_id = rose
            activity, target_item = "rest", None
        elif target_item:
            current_room_id = target_item.room_id
            if target_item.kind != "bed":
                activity = "nap"
            whole = target_item
        elif human:
            activity = "tired_rest" if activity == "sleep" else "sweep"
        else:
            activity = "nap"
    slept_on = (
        target_item.id
        if (human or member.kind == "mori")
        and activity in ("sleep", "nap")
        and target_item is not None
        else None
    )
    if (
        notices is not None
        and human
        and not pinned
        and reaction is None
        and coping is None
        and activity in ("sleep", "nap")
        and (clock := notices["alarms"].get(current_room_id)) is not None
    ):
        # An alarm time that has just passed wakes people asleep or napping in that
        # room (their bed having been settled above). It lasts as long as the alarm
        # window and is a plan of the moment only: nothing is saved, and afterwards
        # the usual routine decides again.
        activity, target_item = WAKE_ALARM, clock
    # The explanation distinguishes settling a person's bed from the final
    # reservation of a bed by another resident.
    reason = "meal_or_charge" if activity == "charge" else "sleep_or_alarm"
    seat = None
    if activity == "sleep" and not (human or member.kind == "mori"):
        reason = "reservation"
        if target_item is None or seats.full(target_item, member.id):
            target_item = next(
                (
                    item
                    for item in who.items
                    if item.kind == "bed" and not seats.full(item, member.id)
                ),
                None,
            )
        if target_item is None:
            activity = "nap"
        else:
            seat = target_item
    return Proposal(
        reason,
        activity,
        current_room_id,
        target_item.id if target_item else None,
        record=Bed(whole, rose, slept_on, seat),
    )


def pet_bed(
    tick: Tick,
    rest: Rest,
    seats: SeatsView,
    *,
    bed_seen,
    seat_index,
    tree_turn,
    ball_role,
) -> Proposal | None:
    """Circle and curl, or stretch on the first idle tick after waking."""
    who = rest.who
    member, current_room_id = who.member, who.room_id
    activity, target_item = rest.activity, rest.target
    pinned, reaction, coping, climate_axis = (
        who.pinned,
        who.reaction,
        rest.coping,
        who.climate_axis,
    )
    urgent_sleep, urgent_food, urgent_fun = (
        who.urgent_sleep,
        who.urgent_food,
        who.urgent_fun,
    )
    slot_base, pet_beds, bed_log = tick.slot_base, tick.pet_beds, rest.places.bed_log
    run = rest.places.sleeping_run(member)
    new_record = None
    if (
        target_item is not None
        and target_item.kind == PET_BED
        and activity in ("sleep", "nap")
    ):
        since = run["since"] if run and run["bed"] == target_item.id else None
        since = slot_base if since is None else since
        pet_bed_step = "circle" if since == slot_base else "curl"
        new_record = {
            "bed": target_item.id,
            "state": "sleep",
            "since": since,
            "last": slot_base,
        }
    elif (
        run
        # A slot whose first plan already recorded a sleep is not
        # followed by a stretch in the same slot (a re-plan may wake).
        and not (
            bed_log.get(member.id, {}).get("last") == slot_base
            and bed_log[member.id]["state"] == "sleep"
        )
        and run["last"] == slot_base - 1
        and bed_seen.get(member.id) == slot_base - 1
        and pet_beds[run["bed"]].room_id == current_room_id
        and activity in STRETCH_AFTER
        and seat_index is None
        and tree_turn is None
        and ball_role is None
        and not (pinned or reaction or coping or climate_axis)
        and not (urgent_sleep or urgent_food or urgent_fun)
        and not seats.full(pet_beds[run["bed"]], member.id)
    ):
        # Just woken and idle: stretch at the bed before moving on.
        target_item = pet_beds[run["bed"]]
        activity = "rest"
        pet_bed_step = "stretch"
        new_record = {
            "bed": target_item.id,
            "state": "stretch",
            "since": run["since"],
            "last": slot_base,
        }
    if new_record is not None:
        before = rest.places.bed_record(member)
        new_record["prev"] = (
            {k: v for k, v in before.items() if k != "prev"} if before else None
        )
        return Proposal(
            "pet_bed",
            activity,
            current_room_id,
            target_item.id,
            step=pet_bed_step,
            record=new_record,
        )
    return None
