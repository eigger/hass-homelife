"""Meals, including coffee and the food in pet bowls."""

from ... import feelings
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick


COFFEE_SEATS = ("armchair", "sofa", "chair", "dining_table")


def _coffee_stage(slot: int) -> str:
    """Only an even slot may start a cup. The next slot finishes it."""
    return "brew" if slot % 2 == 0 else "sip"



def brew_machine(tick, member, slot, brew):
    slot_base = tick.slot_base
    space_ids = tick.space_ids
    # The previous displayed brew is the only source of a sip.
    # A visit, a skipped tick, or a restored activity alone cannot make one.
    machine = (
        tick.furniture.get(brew[1])
        if brew
        and brew[0] == slot_base - 1
        and slot % 2 == 1
        and member.planned_activity == "coffee"
        else None
    )
    if machine and (
        machine.kind != "coffee_machine"
        or machine.room_id != brew[2]
        or machine.room_id not in space_ids
    ):
        machine = None
    return machine


def sipping(machine, items):
    return machine is not None and machine in items


def sip_visit(machine, member, *, pinned, reaction, urgent_sleep, urgent_food,
              urgent_fun, air_refuge, refuge_ended, routine):
    return machine and not (
    pinned
    or reaction
    or urgent_sleep
    or urgent_food
    or urgent_fun
    or member.refuge
    or air_refuge
    or refuge_ended
    or routine in ("cook", "sleep")
)


def routine(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    if who.routine == "cook":
        return Proposal("routine", "cook", who.room_id)
    return None


def continuing_coffee(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    # The sip continues the brew of the previous tick even at a busy machine.
    if sipping(who.machine, who.items):
        return Proposal("continue_coffee", "coffee", who.room_id)
    return None


def coffee(tick: Tick, who: Who, seats: SeatsView) -> Proposal:
    member, room_items, slot = who.member, who.items, who.slot
    # Resolved before darkness coping, like the computer's desk read,
    # so whatever replaces coffee is judged like any other activity.
    coffee_stage = _coffee_stage(slot)
    machine = next(
        (
            item
            for item in room_items
            if item.kind == "coffee_machine"
            and not seats.full(item, member.id)
        ),
        None,
    )
    seat = None
    if coffee_stage == "sip":
        seat = next(
            (
                item
                for kind in COFFEE_SEATS
                for item in room_items
                if item.kind == kind and not seats.full(item, member.id)
            ),
            None,
        )
    if seat is not None:
        return Proposal("coffee", "coffee", who.room_id, seat.id, step=coffee_stage)
    if machine is not None:
        return Proposal("coffee", "coffee", who.room_id, machine.id, step=coffee_stage)
    if coffee_stage == "sip" and (
        beside_machine := next(
            (i for i in room_items if i.kind == "coffee_machine"), None
        )
    ):
        # Someone else brews: finish the cup at a spot next to it.
        return Proposal("coffee", "coffee", who.room_id, step=coffee_stage, record=beside_machine)
    # Defensive: with no free machine have a plain drink elsewhere.
    return Proposal("coffee", feelings.DRINK_ACTIVITY, who.room_id)
