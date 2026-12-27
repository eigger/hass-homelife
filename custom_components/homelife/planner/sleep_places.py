"""Sleeping places, held seats and the order in which sleepers choose."""

from dataclasses import dataclass
from typing import Any

from .. import feelings
from ..const import PET_KINDS
from .const import BED_GAP, ELECTRIC_BLANKET, PET_BED, RUG_KINDS, WAKE_ALARM
from .tick import Tick

MORI_SLEEP_FURNITURE = ("bed", "sofa")
HUMAN_SLEEP_FURNITURE = (*MORI_SLEEP_FURNITURE, "armchair")


def _pet_spot(items, seats, member, own_bed=None, blankets=frozenset()):
    """Where a pet curls up in a room with a pet bed: a free bed (its own one first),
    else a free electric blanket that is on (or not connected to anything; ``blankets``
    holds the IDs of those), else a free rug; None without any pet bed or usable
    blanket in the room, so homes without one are untouched, and None when none of
    them is free (the usual places stay)."""
    beds = sorted(
        (item for item in items if item.kind == PET_BED),
        key=lambda item: (item.id != own_bed, item.id),
    )
    warm = sorted(
        (
            item
            for item in items
            if item.kind == ELECTRIC_BLANKET and item.id in blankets
        ),
        key=lambda item: item.id,
    )
    if not beds and not warm:
        return None
    free = next(
        (item for item in (*beds, *warm) if not seats.full(item, member.id)), None
    )
    if free is not None:
        return free
    return next(
        (
            item
            for item in items
            if item.kind in RUG_KINDS and not seats.full(item, member.id)
        ),
        None,
    )


def _sleep_spot(apartment, seats, who, room_id, kinds, *, local_only=False):
    """Prefer furniture kind, then a place nobody else is keeping, then the current
    room, then stable furniture ID."""
    return min(
        (
            item
            for item in apartment.furniture.values()
            if item.kind in kinds
            and item.room_id in apartment.spaces
            and (not local_only or item.room_id == room_id)
            and seats.empty(item, who)
        ),
        key=lambda item: (
            kinds.index(item.kind),
            seats.lent_away(item, who),
            item.room_id != room_id,
            item.id,
        ),
        default=None,
    )


@dataclass(frozen=True, slots=True)
class Places:
    """The sleep records as of this slot, shared by ordering and planning."""

    tick: Tick
    apartment: Any
    bed_log: dict
    sleep_log: dict

    def bed_record(self, res) -> dict | None:
        """The pet's sleep record as it stood before this slot."""
        entry = self.bed_log.get(res.id)
        if entry and entry["last"] == self.tick.slot_base:
            entry = entry["prev"]
        if entry and entry["bed"] in self.tick.pet_beds:
            return entry
        return None

    def sleeping_run(self, res) -> dict | None:
        """The pet's sleep at a pet bed that reaches into this slot, if any.

        A pet whose last plan still says it sleeps keeps its run over a few
        missed plan ticks (a late timer), so it does not circle afresh."""
        entry = self.bed_record(res)
        if not entry or entry["state"] != "sleep":
            return None
        asleep = self.tick.activity_before.get(res.id, res.planned_activity) in (
            "sleep",
            "nap",
        )
        if entry["last"] >= self.tick.slot_base - (BED_GAP if asleep else 1):
            return entry
        return None

    def sleep_furniture(self, res, item_id):
        """That furniture, if this resident can still sleep on it."""
        if res.kind.startswith("person_"):
            kinds = HUMAN_SLEEP_FURNITURE
        elif res.kind == "mori":
            kinds = MORI_SLEEP_FURNITURE
        else:
            return None
        item = self.apartment.furniture.get(item_id)
        if (
            item is None
            or item.kind not in kinds
            or item.room_id not in self.apartment.indoor_spaces()
        ):
            return None
        return item

    def sleeping_place(self, res):
        """Where a person or Mori sleeps by the last plan, while it can be kept."""
        entry = self.sleep_log.get(res.id)
        # Woken by an alarm, somebody is still where they slept.
        if not entry or res.planned_activity not in ("sleep", "nap", WAKE_ALARM):
            return None
        return self.sleep_furniture(res, entry["item"])

    def place_before(self, res):
        """Where they slept as it stood before this slot."""
        entry = self.sleep_log.get(res.id)
        if entry and entry["slot"] == self.tick.slot_base:
            return self.sleep_furniture(res, entry["prev"])
        return self.sleeping_place(res)

    def sleeper_rank(self, res) -> int:
        """People in bed choose first, then other sleeping people, then everybody
        else. A sleeping Mori does not go first: a person who needs its bed has it."""
        place = self.place_before(res) if res.kind.startswith("person_") else None
        return 2 if place is None else 0 if place.kind == "bed" else 1

    def keep(
        self,
        member,
        seats,
        current_room_id,
        place,
        *,
        planned_before,
        refuge_ended,
        urgent_food,
        pinned,
        reaction,
        hour,
        wants_wash,
        wants_mirror,
        wants_toilet,
        urgent_sleep,
        routine,
        dark_bedtime,
        dark_sleep_below,
    ):
        """Keep the sleeper in the room of their bed before climate coping."""
        pet_beds = self.tick.pet_beds
        replay_input, slot_base = self.tick.replay_input, self.tick.slot_base
        sleep_log = self.sleep_log
        if (
            member.kind in PET_KINDS
            and planned_before in ("sleep", "nap")
            and not refuge_ended
            and not urgent_food
            and not pinned
            and reaction is None
            and not member.refuge
            and not feelings.active_temperature_axis(member)
            and not feelings.active_humidity_axis(member)
            and (run := self.sleeping_run(member))
            and pet_beds[run["bed"]].room_id in self.apartment.spaces
        ):
            # A pet asleep in a pet bed stays in its room when the schedule
            # sends it visiting for a tick; otherwise it would circle again
            # on coming back. Only the plan is held: shared-time accounting
            # (advance_social) keeps the schedule's room rule, so that tick
            # counts with the schedule's room (as for a refuge or a meal).
            current_room_id = pet_beds[run["bed"]].room_id
        # Keep the committed place on reads and same-instant replans. The
        # plan may already have preferred a sofa in the refuge to a bed.
        committed_sleep = (
            replay_input and sleep_log.get(member.id, {}).get("slot") == slot_base
        )
        if place is not None:
            # At night, or worn out, a sofa or armchair is left for a free bed.
            # Having reached it they keep it, so this happens once.
            if (
                not committed_sleep
                and place.kind != "bed"
                and (hour >= 22 or hour < 7 or member.energy < 25)
            ):
                bed = _sleep_spot(
                    self.apartment, seats, member.id, place.room_id, ("bed",)
                )
                # Nobody gets up to take the bed Mori is keeping.
                if bed and not seats.lent_away(bed, member.id):
                    place = bed
            if not seats.empty(place, member.id):
                place = None
        # A sleeper stays in the room of their bed when the schedule sends them
        # visiting. As for a pet, only the plan is held: shared-time accounting
        # keeps the schedule's room rule.
        if (
            place is not None
            and not (urgent_food and not urgent_sleep)
            and not (member.refuge or wants_wash or wants_mirror or wants_toilet)
            and (
                urgent_sleep
                or routine == "sleep"
                or (
                    place.kind == "bed"
                    and dark_bedtime
                    and member.energy < dark_sleep_below
                    and place.room_id not in self.tick.lit_rooms
                )
            )
        ):
            current_room_id = place.room_id
        return current_room_id, place, committed_sleep
