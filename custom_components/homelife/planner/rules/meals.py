"""Meals, including coffee and the food in pet bowls."""

from collections.abc import Mapping
from dataclasses import dataclass

from ... import feelings, meals, pet_care
from ...apartment import BOWL_FULL
from ...const import PET_KINDS
from ..commit import bowl_entry
from ..const import BOWL_LOW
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


def sip_visit(
    machine,
    member,
    *,
    pinned,
    reaction,
    urgent_sleep,
    urgent_food,
    urgent_fun,
    air_refuge,
    refuge_ended,
    routine,
):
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
        return Proposal(rule="routine", activity="cook", room_id=who.room_id)
    return None


def continuing_coffee(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    # The sip continues the brew of the previous tick even at a busy machine.
    if sipping(who.machine, who.items):
        return Proposal(rule="continue_coffee", activity="coffee", room_id=who.room_id)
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
            if item.kind == "coffee_machine" and not seats.full(item, member.id)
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
    activity = "coffee"
    beside_machine = None
    if seat is not None:
        # The cup is carried to a free seat, claimed through the ledger.
        target_item = seat
    elif machine is not None:
        # Brewing, or finishing the cup beside the machine.
        target_item = machine
    elif coffee_stage == "sip" and (
        beside_machine := next(
            (i for i in room_items if i.kind == "coffee_machine"), None
        )
    ):
        # Someone else brews: finish the cup at a spot next to it.
        target_item = None
    else:
        # Defensive: with no free machine have a plain drink elsewhere.
        activity, target_item, coffee_stage = (
            feelings.DRINK_ACTIVITY,
            None,
            None,
        )
    return Proposal(
        "coffee",
        activity,
        who.room_id,
        target_item.id if target_item else None,
        step=coffee_stage,
        record=beside_machine,
    )


# A pet bowl: a hungry pet eats BOWL_BITE portions per plan slot from a bowl that
# still has some; a bowl with BOWL_LOW or less is filled up by a resident who is not a
# pet. A meal (meals.py) is seven such bites, 70 portions, so BOWL_LOW is one
# meal's worth with a little to spare: a bowl that is filled once it holds less than
# that always has a whole meal in it. A day of meals takes about as much as before.
BOWL_BITE = 10
EAT_BOWL = "eat_bowl"
REFILL_BOWL = "refill_bowl"


@dataclass(frozen=True, slots=True)
class Bowls:
    """Food left and pours so far in the current evaluation."""

    levels: Mapping[str, int]
    pours: Mapping[str, str]
    log: Mapping[str, dict]
    slot: int

    def logged(self, bowl_id: str) -> dict:
        return bowl_entry(self.log, bowl_id, self.slot)

    def bowl_has_food(self, bowl, who: str) -> bool:
        # Food just poured is for the next slot's meal: whoever pours holds
        # the bowl for this one, whatever order the residents are read in.
        if who in self.logged(bowl.id)["eaters"]:
            return True
        poured = bowl.id in self.pours or self.logged(bowl.id)["refiller"] is not None
        return self.levels[bowl.id] > 0 and not poured

    def bowl_wants_food(self, bowl, who: str) -> bool:
        return (
            self.levels[bowl.id] <= BOWL_LOW or self.logged(bowl.id)["refiller"] == who
        )


def refill_job(free, slot, bowls, who):
    refill = {
        i.id for i in free if i.kind == "pet_bowl" and bowls.bowl_wants_food(i, who)
    }
    if slot // 2 % 2 == 0:
        for item in free:
            if item.id in refill:
                return REFILL_BOWL, item
    return None


def refill(who: Who, seats: SeatsView, target_item) -> Proposal:
    member = who.member
    if seats.full(target_item, member.id):
        activity, target_item = "rest", None
    else:
        activity = REFILL_BOWL
    return Proposal(
        "refill",
        activity,
        who.room_id,
        target_item.id if target_item else None,
        record=BOWL_FULL if target_item else None,
    )


def continuing_meal(tick, res, bowls) -> bool:
    """Whether the pet is in the middle of a meal at a bowl that has food."""
    return (
        res.kind in PET_KINDS
        and res.planned_activity == EAT_BOWL
        and meals.under_way(
            tick.previous_meals.get(res.id), tick.slot_base, res.hunger, False
        )
        and any(level > 0 for level in bowls.levels.values())
    )


def bowl_room(
    tick,
    member,
    seats,
    bowls,
    current_room_id,
    *,
    urgent_food,
    urgent_sleep,
    pinned,
    reaction,
):
    if (
        member.kind in PET_KINDS
        and urgent_food
        and not urgent_sleep
        and not pinned
        and reaction is None
        and not member.refuge
        and not feelings.active_temperature_axis(member)
        and not feelings.active_humidity_axis(member)
    ):
        # A hungry pet goes to a bowl with food: this room's, else the
        # first room (by ID) that has one. With none, the usual way of
        # eating stays as it was. Only the plan is moved: shared-time
        # accounting (advance_social) keeps the schedule's room rule, so a
        # meal in another room counts its time with the schedule's room for
        # the roughly 80 minutes it lasts (a known, documented difference).
        fed = sorted(
            (
                item
                for item in tick.bowl_items.values()
                if item.room_id in tick.rooms
                and not seats.full(item, member.id)
                and bowls.bowl_has_food(item, member.id)
            ),
            key=lambda item: item.id,
        )
        if fed and all(item.room_id != current_room_id for item in fed):
            return fed[0].room_id
    return current_room_id


def pet_meal(
    tick, who: Who, seats: SeatsView, bowls, activity, coping
) -> Proposal | None:
    member, reaction, room_items = who.member, who.reaction, who.items
    feeding = tick.feeding
    if (
        activity == "cook"
        and member.kind in PET_KINDS
        and reaction is None
        and coping is None
    ):
        # A hungry pet joins a meal of the feeder, else eats at a bowl that has
        # food and is not in use; without one it eats the way it always did
        # (hunger recovers alike).
        feeder = next(
            (
                item
                for item in room_items
                if feeding == "feed"
                and item.kind == pet_care.PET_FEEDER
                and not seats.full(item, member.id)
            ),
            None,
        )
        bowl = feeder or next(
            (
                item
                for item in room_items
                if item.kind == "pet_bowl"
                and not seats.full(item, member.id)
                and bowls.bowl_has_food(item, member.id)
            ),
            None,
        )
        if feeder is not None:
            return Proposal(
                rule="pet_meal",
                activity=EAT_BOWL,
                room_id=who.room_id,
                target_id=feeder.id,
                step=feeding,
            )
        if bowl is not None:
            level = bowls.levels[bowl.id]
            if member.id not in bowls.logged(bowl.id)["eaters"]:
                level = max(0, level - BOWL_BITE)
            return Proposal(
                rule="pet_meal",
                activity=EAT_BOWL,
                room_id=who.room_id,
                target_id=bowl.id,
                record=level,
            )
    return None
