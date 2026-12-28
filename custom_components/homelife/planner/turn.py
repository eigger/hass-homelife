"""The starting conditions for one resident, before asking for proposals."""

import math
from datetime import UTC, datetime

from homeassistant.util import dt as dt_util

from .. import (
    feelings,
    meals,
)
from ..diagnostic_behavior import Decision
from ..routine import (
    choose_activity,
    habit_slot,
    is_night,
    sleeps_through_night,
)
from .round import Round
from .rules import chores as chore_rule
from .rules import meals as meal_rule
from .rules import sleep as sleep_rule


class Turn:
    """Scratch state for one resident. Only the round is shared with later turns."""

    def __init__(self, batch: Round, member):
        self.batch = batch
        self.member = member


def prepare(turn: Turn, decisions) -> None:
    """Work out obligations before looking for a free-time destination."""
    _routine(turn, decisions)
    _commitments(turn)
    _errands(turn)


def _routine(turn: Turn, decisions) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    turn.decision = None
    if decisions is not None:
        turn.decision = Decision(len(decisions) + 1)
        decisions[member.id] = batch.seats.decision = turn.decision
        if tick.throw and member.id == tick.throw["pet"]:
            turn.decision.display_override = {
                "activity": "play",
                "reason": "direct_throw",
                "applied": "not_observed",
                "target_id": tick.throw["target"],
            }
    turn.human = member.kind.startswith("person_")
    turn.pinned = home._onboarding_pinned(member)
    turn.reaction = (
        member.reaction
        if member.reaction and now < member.reaction.get("until", 0)
        else None
    )
    if member.reaction and turn.reaction is None:
        member.reaction = None
        home._world_dirty = True
    turn.hour = batch.local_hour(tick.decision_at)
    # Restore two extra points before leaving rest (15 minutes awake,
    # about 7 asleep). The margin affects decisions, never stored needs.
    # A plan writes planned_activity. Later reads must not interpret that
    # result as a need already being handled when this tick began.
    turn.planned_before = tick.activity_before[member.id]
    resting = member.planned_activity in (
        "tired_rest",
        "sleep",
        "nap",
        "charge",
    )
    sleep_energy = member.energy - (2 if resting else 0)
    # Asleep earlier tonight: however rested, they sleep until morning. A
    # meal that urgent hunger started is finished first, but a short one.
    turn.night_sleeper = sleeps_through_night(member.kind)
    turn.slept_tonight = (
        turn.night_sleeper
        and is_night(turn.hour)
        and getattr(home, "_night_sleep", {}).get(member.id) == home._night_of(now)
    )
    turn.urgent_food = member.hunger < 30 or meals.under_way(
        tick.previous_meals.get(member.id),
        tick.slot_base,
        member.hunger,
        turn.slept_tonight,
    )
    turn.routine = choose_activity(
        sleep_energy,
        member.hunger,
        member.fun,
        turn.hour,
        member.personality,
        member.habits,
        habit_slot=habit_slot(
            dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().toordinal(),
            member.id,
        )
        + tick.simulation_seed,
        asleep=turn.slept_tonight and not turn.urgent_food,
    )
    night = turn.hour < 7 or turn.hour >= 22 or turn.routine == "sleep"
    turn.dark_bedtime = not turn.human or night
    # By day only a tired one lies down because the lamps are out; whoever is
    # already asleep sleeps on until rested.
    asleep_before = turn.planned_before in ("sleep", "nap", "charge")
    turn.dark_sleep_below = 90 if night or asleep_before else 65
    if turn.night_sleeper and asleep_before and is_night(turn.hour):
        # However rested, they do not doze off and get up all night long.
        turn.dark_sleep_below = math.inf
    turn.seed = sum(ord(ch) for ch in member.id)
    turn.slot = tick.slot_base + turn.seed
    # Boredom waits for the morning: only hunger gets a sleeper up.
    turn.urgent_fun = not turn.slept_tonight and (
        member.fun < 20 or (turn.planned_before == "play" and member.fun < 60)
    )

    turn.urgent_sleep = (
        member.energy < 25
        or (
            member.planned_activity == "tired_rest"
            and sleep_energy < 25
            and not (turn.urgent_food or turn.urgent_fun)
        )
        or (turn.planned_before in ("sleep", "nap", "charge") and member.energy < 55)
    )
    turn.start = batch.choice_start(member)
    if turn.start.at_ease is None:
        # The plan of this tick may ease it, or let somebody feel it.
        turn.start.at_ease = all(
            not axis or feelings.coping_paused(member, axis, tick.decision_at)
            for axis in (
                feelings.active_temperature_axis(member),
                feelings.active_humidity_axis(member),
            )
        )
    if turn.start.napping and not turn.pinned and turn.reaction is None:
        # The nap runs until they are rested, whatever its room is.
        turn.urgent_sleep = False
        if turn.routine == "sleep":
            turn.routine = "rest"
    turn.lay_before = batch.sleep_places.place_before(member)
    turn.place = batch.sleep_places.sleeping_place(member)
    if turn.pinned or turn.reaction:
        turn.place = None
    turn.nap_held = False
    if sleep_rule.holds_nap(
        member, turn.place, turn.urgent_food, now, home.notice_state["hazards"]
    ):
        turn.nap_held = not turn.urgent_sleep
        turn.urgent_sleep = True


def _commitments(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    turn.machine = meal_rule.brew_machine(
        tick, member, turn.slot, home._coffee_brews.get(member.id)
    )

    (
        turn.wash,
        turn.mirror_step,
        turn.toilet,
        turn.wants_wash,
        turn.wants_mirror,
        turn.wants_toilet,
    ) = batch.bathroom.due(
        member,
        turn.seed,
        turn.routine,
        turn.pinned,
        turn.reaction,
        turn.urgent_sleep,
        turn.urgent_food,
        turn.urgent_fun,
    )
    # Meals, sleep and work in progress are not spent away for the air.
    turn.air_free = (
        turn.human
        and turn.routine in ("rest", "play")
        and not (turn.pinned or turn.reaction or turn.urgent_sleep or turn.urgent_food)
        and not turn.urgent_fun
        and not (member.creative.goal and member.creative.goal.since_us is not None)
    )
    if not turn.air_free:
        home._air_holds.pop(member.id, None)
    turn.current_room_id, turn.refuge_ended = batch.base_room(member)
    # Where from, whoever is sheltering: a flight that ends and one that begins
    # may fall on the same tick.
    turn.fled_from = turn.flight = None
    if member.refuge and not turn.refuge_ended:
        turn.fled_from, turn.flight = (member.refuge.get(k) for k in ("origin", "at"))
    turn.air_refuge = home._air_refuge(member, tick.air_readings, now)
    turn.current_room_id = chore_rule.home_room(
        tick,
        member,
        turn.current_room_id,
        batch.utility,
        air_refuge=turn.air_refuge,
        refuge_ended=turn.refuge_ended,
        reaction=turn.reaction,
        pinned=turn.pinned,
    )
    if member.refuge and not turn.refuge_ended:
        batch.left_rooms[member.id] = member.refuge.get("origin")
    turn.prior = tick.turns.get(member.id)
    # Free to join; once it is under way the two come back for every step.
    turn.event_free = (
        batch.event_phase is not None
        and turn.human
        and turn.routine in ("rest", "play")
        and not (turn.pinned or turn.reaction)
        # Whoever got away from the heat or the dry air and feels well again may
        # join, and the end of that hold takes nobody out of what has begun.
        # Those called in are only called to a room that is comfortable.
        # Asked of a hold that lasts, as a read after the plan has none left.
        and not (
            member.id in batch.left_rooms
            and member.refuge.get("axis") not in feelings.CLIMATE_AXES
        )
        and not (turn.urgent_sleep or turn.urgent_food or turn.urgent_fun)
        and batch.at_ease(member)
    )
    turn.at_event = bool(
        turn.event_free and batch.event_run and member.id in batch.event_run["pair"]
    )
    # The tick it may start on: no coffee and no project work is begun then,
    # however often the tick is looked at and whether or not it has started.
    turn.event_start = (
        turn.event_free
        and not turn.at_event
        and batch.event_phase == 0
        and (
            turn.current_room_id in batch.event_rooms
            or member.id in batch.event_hosts
            # A friend elsewhere finishes a turn of work already under way. The
            # cycle is odd, so the next one starts between two turns.
            or (
                member.id in batch.event_guests
                and not (
                    turn.slot % 2 == 1
                    and member.creative.goal
                    and member.creative.goal.since_us is not None
                )
            )
        )
    )
    turn.sipping = False
    if turn.at_event:
        turn.current_room_id = batch.event_mat.room_id
        turn.wants_wash = turn.wants_mirror = turn.wants_toilet = False
    elif turn.start.napping:
        turn.wants_wash = turn.wants_mirror = turn.wants_toilet = False
    elif meal_rule.sip_visit(
        turn.machine,
        member,
        pinned=turn.pinned,
        reaction=turn.reaction,
        urgent_sleep=turn.urgent_sleep,
        urgent_food=turn.urgent_food,
        urgent_fun=turn.urgent_fun,
        air_refuge=turn.air_refuge,
        refuge_ended=turn.refuge_ended,
        routine=turn.routine,
    ):
        turn.current_room_id = turn.machine.room_id
        turn.sipping = True


def _errands(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    # Let an ongoing task finish before starting a new leisure turn.
    # A resident can work where they are sheltering, never leave it.
    turn.chore_item, bath_job = batch.bathroom.continuing_tub(
        member,
        batch.seats,
        turn.prior,
        batch.errand_rooms,
        chore_rule.under_way(tick, member),
    )
    turn.chore_item, turn.job, destination = chore_rule.visit(
        tick,
        member,
        batch.seats,
        turn.current_room_id,
        batch.errand_rooms,
        turn.chore_item,
        bath_job,
        start=turn.start,
        slot=turn.slot,
        hour=turn.hour,
        routine=turn.routine,
        at_event=turn.at_event,
        pinned=turn.pinned,
        reaction=turn.reaction,
        urgent=turn.urgent_sleep or turn.urgent_food or turn.urgent_fun,
        hygiene_due=turn.wants_wash or turn.wants_mirror or turn.wants_toilet,
        refuge_ended=turn.refuge_ended,
        machine=turn.machine,
        event_start=turn.event_start,
        event_rooms=batch.event_rooms,
        air_refuge=turn.air_refuge,
        taken=batch.taken,
        washed=batch.bathroom.washed(member.id) or not turn.human,
        bowls=batch.bowls,
    )
    if destination is not None:
        turn.current_room_id = destination
        # Staying at the chore can keep them beside an event that starts.
        turn.event_start = turn.event_start or (
            turn.event_free
            and batch.event_phase == 0
            and turn.current_room_id in batch.event_rooms
        )
    # What is left of the tick is their own.
    turn.pick = turn.errand_room = None
    turn.errand_play = False
    if turn.fled_from is None and (
        hold := turn.air_refuge and home._air_holds.get(member.id)
    ):
        turn.fled_from, turn.flight = hold["origin"], hold["at"]
    if turn.start.free is None:
        turn.start.flight = turn.flight
        turn.start.free = (
            turn.routine in ("rest", "play")
            and not (turn.urgent_sleep or turn.urgent_food or turn.urgent_fun)
            and (turn.start.at_ease or turn.start.napping)
        )
        turn.start.avoid = home._avoided(
            member, (tick.temp_readings, tick.humidity_readings), turn.fled_from
        )
