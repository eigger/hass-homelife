"""Bathroom turns, room visits and proposals. The caller owns the logs and seats."""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from ... import feelings
from ..checks import sipping
from ..const import BATH_TICKS, TOILET_PERIOD, WASH_SPREAD, WASHBASIN
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick

# Getting ready at a full-length mirror: three plan ticks, always in this order.
MIRROR_STEPS = ("brush", "turn", "straighten")
# A resident's turn at the mirror comes round this often (in plan ticks of 55 s):
# about every two hours in the morning, every six hours through the rest of the day.
# Residents' turns are spread apart by this many ticks per unit of their seed, so
# housemates (whose seeds are close) do not all want the one mirror together.
# It is 1 mod 4, so a turn keeps the phase of the resident's own slot modulo 4
# and still never meets the room-visit tick.
MIRROR_SPREAD = 37
MIRROR_PERIODS = {"morning": 128, "day": 384}


def _mirror_step(slot: int, hour: int) -> str | None:
    """The grooming step of this plan tick, or None when it is not mirror time.

    Derived from the resident's own slot and the local hour alone, so the same
    time always gives the same answer and nothing needs to be remembered. The
    turn starts two ticks into the period, which keeps its three ticks clear of
    the room visit that falls on ``slot % 4 == 1``.
    """
    if 6 <= hour < 10:
        period = MIRROR_PERIODS["morning"]
    elif 10 <= hour < 22:
        period = MIRROR_PERIODS["day"]
    else:
        return None
    offset = slot % period - 2
    return MIRROR_STEPS[offset] if 0 <= offset < len(MIRROR_STEPS) else None


# Washing up at a washbasin: a short turn on plan ticks 10, 11 and 12 of every WASH_RETRY
# (in the resident's own spread slot), only inside one of the windows of the day, and
# only for persons. What is washed depends on the window: the morning is face, teeth and
# a towel; after lunch hands and a towel; before bed teeth and a towel. A resident washes
# once per window: a turn that ran to its towel is done, but one that was interrupted, or
# that found no free basin, is simply tried again WASH_RETRY ticks later (about a quarter
# of an hour), until the window ends. Nobody waits at a basin. The turn clock is 10 mod 16
# while the mirror's turn is 2 mod 128, so one resident's wash and mirror never share a
# tick (a morning has both); 10, 11 and 12 are 2, 3 and 0 mod 4, so a turn also keeps clear
# of the room-visit tick (``slot % 4 == 1``), as the mirror does.
TOILET_RETRY = 16
TOILET_START = 6
TOILET_STEPS = ("use", "flush", "hands")

WASH_ACTIVITY = "wash"
WASH_WINDOWS = ((6, 10, "morning"), (12, 14, "midday"), (21, 24, "night"))
WASH_STEPS = {
    "morning": ("face", "teeth", "dry"),
    "midday": ("hands", "dry"),
    "night": ("teeth", "dry"),
}
WASH_RETRY = 16
WASH_START = 10


def _wash_window(hour: int) -> str | None:
    """The window of the day a wash turn may start in at this local hour, if any."""
    return next(
        (name for start, end, name in WASH_WINDOWS if start <= hour < end), None
    )


def _wash_tick(slot: int) -> int | None:
    """Which tick of a wash turn this slot of the resident's own clock is, if any."""
    offset = slot % WASH_RETRY - WASH_START
    return offset if 0 <= offset < 3 else None


@dataclass(frozen=True, slots=True)
class Turns:
    """Read the current records, including steps frozen by the first plan of a slot."""

    tick: Tick
    toilet_log: Mapping
    toilet_frozen: bool
    wash_state: Mapping
    wash_frozen: bool
    shower_log: Mapping
    shower_frozen: bool
    baths: Mapping

    def toilet_turn(self, res):
        if not self.tick.toilets or not res.kind.startswith("person_"):
            return None
        record = self.toilet_log.get(res.id)
        if self.toilet_frozen:
            return record if record and record["slot"] == self.tick.slot_base else None
        if (
            record
            and record["slot"] == self.tick.slot_base - 1
            and res.planned_activity == "toilet"
            and record["step"] in ("use", "flush")
        ):
            return {
                **record,
                "step": "flush" if record["step"] == "use" else "hands",
            }
        clock = self.tick.slot_base + WASH_SPREAD * sum(ord(ch) for ch in res.id)
        cycle = clock // TOILET_PERIOD
        if clock % TOILET_RETRY == TOILET_START and not (
            record and record["cycle"] == cycle and record["done"]
        ):
            return {"step": "use", "toilet": None, "cycle": cycle, "done": False}
        return None

    def wash_turn(self, res) -> tuple[int, str | None, tuple[int, str]] | None:
        """The step of a wash turn this person is due now, if any, as (step number,
        basin it continues at or None, window): a recorded step of this slot, else
        the step after the one planned on the tick before, else a turn starting on
        the clock in a window the person has not washed in yet."""
        if not self.tick.washbasins or not res.kind.startswith("person_"):
            return None
        entry = self.wash_state.get(res.id)
        if self.wash_frozen:
            if entry and entry["slot"] == self.tick.slot_base:
                return entry["step"], entry["basin"], entry["window"]
            return None
        if (
            entry
            and entry["slot"] == self.tick.slot_base - 1
            and res.planned_activity == WASH_ACTIVITY
            and entry["step"] + 1 < len(WASH_STEPS[entry["window"][1]])
        ):
            return entry["step"] + 1, entry["basin"], entry["window"]
        window = _wash_window(self.tick.local_clock.hour)
        key = (self.tick.local_day, window)
        if (
            window
            and _wash_tick(
                self.tick.slot_base + WASH_SPREAD * sum(ord(ch) for ch in res.id)
            )
            == 0
            and not (entry and entry["window"] == key and entry["done"])
        ):
            return 0, None, key
        return None

    def continuing_turn(self, res) -> bool:
        """Whether the resident is in the middle of a turn at the mirror or a basin."""
        if (turn := self.wash_turn(res)) is not None and turn[0] > 0:
            return True
        return (
            res.planned_activity == "mirror"
            and _mirror_step(
                self.tick.slot_base + MIRROR_SPREAD * sum(ord(ch) for ch in res.id),
                self.tick.local_clock.hour,
            )
            in MIRROR_STEPS[1:]
        )

    def bathing(self, who) -> bool:
        """Whether the bath of this turn started on the tick before."""
        bath = self.baths.get(who)
        return bool(bath and 0 < self.tick.slot_base - bath[1] < BATH_TICKS)

    def drying(self, who):
        """The towel keeps its place in line on the plan and its reads."""
        record = self.shower_log.get(who)
        return record and (
            (record["slot"] == self.tick.slot_base - 1 and record["step"] == "shower")
            or (
                self.shower_frozen
                and record["slot"] == self.tick.slot_base
                and record["step"] == "dry"
            )
        )

    def washed(self, who) -> bool:
        """Whether an ordinary bath or shower is over for today. The one under way,
        on its own tick or the next of its turn, is not."""
        bath = self.baths.get(who)
        if (
            bath
            and bath[0] == self.tick.local_day
            and not 0 <= self.tick.slot_base - bath[1] < BATH_TICKS
        ):
            return True
        shower = self.shower_log.get(who)
        return bool(
            shower
            and shower["step"] == "dry"
            and shower["day"] == self.tick.local_day
            and shower["slot"] != self.tick.slot_base
            and not shower["warm"]
        )

    def due(
        self,
        member,
        seed,
        routine,
        pinned,
        reaction,
        urgent_sleep,
        urgent_food,
        urgent_fun,
    ):
        slot_base = self.tick.slot_base
        # Getting ready: this tick is a step of the resident's turn at a
        # mirror. A turn starts at its first step; the later steps only
        # continue a turn that was under way on the previous tick.
        mirror_step = _mirror_step(
            slot_base + MIRROR_SPREAD * seed, self.tick.local_clock.hour
        )
        # Washing up: a step of a turn at a washbasin (see ``wash_turn``). The two
        # clocks never meet on one tick; should they ever, the wash goes first.
        wash = self.wash_turn(member)
        wants_wash = bool(
            wash is not None and routine == "rest" and not pinned and reaction is None
        )
        wants_mirror = bool(
            mirror_step
            and not wants_wash
            and routine == "rest"
            and not pinned
            and reaction is None
            and member.kind.startswith("person_")
            and (mirror_step == MIRROR_STEPS[0] or member.planned_activity == "mirror")
        )
        toilet = self.toilet_turn(member)
        wants_toilet = bool(
            toilet
            and routine == "rest"
            and not (
                pinned
                or reaction
                or urgent_sleep
                or urgent_food
                or urgent_fun
                or wants_wash
                or wants_mirror
                or member.refuge
            )
            and not feelings.active_temperature_axis(member)
            and not feelings.active_humidity_axis(member)
        )

        return wash, mirror_step, toilet, wants_wash, wants_mirror, wants_toilet

    def shower_room(
        self,
        member,
        seats,
        current_room_id,
        toilet,
        wants_toilet,
        wants_wash,
        wants_mirror,
        routine,
        pinned,
        reaction,
        urgent_sleep,
        urgent_food,
        urgent_fun,
        preempted,
    ):
        # A one-tick room visit can start a shower. Stay for the following
        # towel only if neither room has a higher-priority reason to do otherwise.
        shower_before = self.shower_log.get(member.id)
        shower_booth = (
            self.tick.furniture.get(shower_before["booth"]) if shower_before else None
        )
        if (
            shower_before
            and shower_booth
            and shower_booth.kind == "shower_booth"
            and shower_booth.room_id in self.tick.rooms
            and self.drying(member.id)
            and (shower_before["step"] == "dry" or member.planned_activity == "shower")
            and routine == "rest"
            and not (
                pinned
                or reaction
                or urgent_sleep
                or urgent_food
                or urgent_fun
                or wants_wash
                or wants_mirror
                or member.refuge
            )
            and not feelings.active_temperature_axis(member)
            and not feelings.active_humidity_axis(member)
            and not seats.full(shower_booth, member.id)
            and not preempted(current_room_id)
            and not preempted(shower_booth.room_id)
        ):
            current_room_id = shower_booth.room_id
            if toilet and toilet["step"] == "use":
                wants_toilet = False

        return current_room_id, wants_toilet


def toilet_room(tick, member, seats, current_room_id, toilet, wants_toilet, preempted):
    # Only visit a toilet when ordinary room priorities allow it; a hand
    # wash also needs a free basin in that same room before moving there.
    if wants_toilet:
        candidates = [
            i
            for i in tick.toilets
            if (toilet["toilet"] is None or i.id == toilet["toilet"])
            and (toilet["step"] == "hands" or not seats.full(i, member.id))
            and (
                toilet["step"] != "hands"
                or any(
                    basin.room_id == i.room_id and not seats.full(basin, member.id)
                    for basin in tick.washbasins
                )
            )
        ]
        chosen = None
        if not preempted(current_room_id):
            chosen = next((i for i in candidates if i.room_id == current_room_id), None)
            chosen = chosen or next(
                (i for i in candidates if not preempted(i.room_id)),
                None,
            )
        if chosen and not preempted(chosen.room_id):
            current_room_id = chosen.room_id
        else:
            wants_toilet = False

    return current_room_id, wants_toilet


def grooming_room(
    tick,
    member,
    seats,
    current_room_id,
    wash,
    wants_mirror,
    wants_wash,
    urgent_sleep,
    urgent_food,
    urgent_fun,
    indoor,
    wash_preempted,
):
    if (
        wants_mirror
        and not member.refuge
        and not feelings.active_temperature_axis(member)
        and not feelings.active_humidity_axis(member)
    ):
        # The turn goes to a room with a free mirror: this one if it
        # has one, else the first that does (like a short visit). Only
        # the plan is moved: shared-time accounting keeps the room rule
        # of the schedule, as it does for a refuge from the climate.
        mirrors = [
            item
            for item in indoor()
            if item.kind == "full_length_mirror"
            and item.room_id in tick.rooms
            and not seats.full(item, member.id)
        ]
        if mirrors and all(item.room_id != current_room_id for item in mirrors):
            current_room_id = mirrors[0].room_id
    if (
        wants_wash
        and not (urgent_sleep or urgent_food or urgent_fun)
        and not member.refuge
        and not feelings.active_temperature_axis(member)
        and not feelings.active_humidity_axis(member)
    ):
        # The turn goes to a room with a free washbasin (the one it began at,
        # for a later step): this one if it has one, else the first room that
        # does. Only the plan is moved: shared-time accounting keeps the room
        # rule of the schedule, as for a mirror turn or a refuge.
        basins = [
            item
            for item in tick.washbasins
            if (wash[1] is None or item.id == wash[1])
            and not seats.full(item, member.id)
        ]
        if (
            basins
            and all(item.room_id != current_room_id for item in basins)
            and not wash_preempted(current_room_id)
        ):
            destination = next(
                (item.room_id for item in basins if not wash_preempted(item.room_id)),
                None,
            )
            if destination is not None:
                current_room_id = destination

    return current_room_id


def preempted(
    member, machine, items, lit, device, dark_bedtime=False, dark_sleep_below=0
):
    return bool(
        device
        or sipping(machine, items)
        or (
            not lit
            and dark_bedtime
            and member.energy < dark_sleep_below
            and any(i.kind == "bed" for i in items)
        )
    )


@dataclass(frozen=True, slots=True)
class Targets:
    toilet: Any
    basin: Any
    mirror: Any


def targets(
    member, seats, room_items, wash, toilet, wants_wash, wants_mirror, wants_toilet
):
    # A free mirror in this room, for the turn this tick belongs to.
    mirror = None
    if wants_mirror:
        mirror = next(
            (
                item
                for item in room_items
                if item.kind == "full_length_mirror" and not seats.full(item, member.id)
            ),
            None,
        )
    # A free washbasin in this room, for the step this tick belongs to.
    basin = None
    if wants_wash:
        basin = next(
            (
                item
                for item in room_items
                if item.kind == WASHBASIN
                and (wash[1] is None or item.id == wash[1])
                and not seats.full(item, member.id)
            ),
            None,
        )
    toilet_target = None
    if wants_toilet:
        if toilet["step"] == "hands":
            toilet_target = next(
                (
                    i
                    for i in room_items
                    if i.kind == WASHBASIN and not seats.full(i, member.id)
                ),
                None,
            )
        else:
            toilet_target = next(
                (
                    i
                    for i in room_items
                    if i.kind == "toilet"
                    and (toilet["toilet"] is None or i.id == toilet["toilet"])
                    and not seats.full(i, member.id)
                ),
                None,
            )

    return Targets(toilet_target, basin, mirror)


def toilet(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    if who.hygiene and (item := who.hygiene.toilet) is not None:
        return Proposal("toilet", "toilet", who.room_id, item.id)
    return None


def wash(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    if who.hygiene and (item := who.hygiene.basin) is not None:
        return Proposal("wash", "wash", who.room_id, item.id)
    return None


def mirror(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    if who.hygiene and (item := who.hygiene.mirror) is not None:
        return Proposal("mirror", "mirror", who.room_id, item.id)
    return None
