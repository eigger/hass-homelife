"""The order of the rules. The first answer stands."""

from dataclasses import replace

from .. import outings
from ..const import PET_KINDS
from .const import CHORE_ACTIVITIES, FLEE_VACUUM
from .destination import destination
from .finish import finish
from .proposal import Proposal, SeatsView, Who
from .reservation import reserve
from .round import Round
from .rules import (
    comfort,
    devices,
    fixed,
    hobbies,
    hygiene,
    leisure,
    meals,
    sleep,
    urgent,
)
from .selection import select
from .tick import Tick, gather
from .turn import Turn, prepare

# A complete turn always ends with a leisure proposal if nothing else is due.
RULES = (
    fixed.onboarding,
    fixed.reaction,
    fixed.outing,
    sleep.urgent,
    sleep.nap,
    urgent.food,
    urgent.fun,
    comfort.climate,
    sleep.dark,
    devices.vacuum_help,
    sleep.routine,
    meals.routine,
    meals.continuing_coffee,
    hygiene.toilet,
    hygiene.wash,
    hygiene.mirror,
    devices.welcome,
    devices.appliance,
    devices.notice,
    devices.shared_event,
    devices.ambient,
    hobbies.library_book,
    leisure.propose,
)


def first(tick: Tick, who: Who, seats: SeatsView, *, vacuum=None) -> Proposal | None:
    """The answer of the first rule that has one."""
    for rule in RULES:
        # Until device inputs are gathered, query the vacuum only at its turn.
        if rule is devices.vacuum_help and vacuum is not None:
            who = replace(who, help_robot=vacuum(who))
        if (found := rule(tick, who, seats)) is not None:
            return found
    return None


def plan(
    home, now, lit_rooms, *, event_tick=False, decisions=None, conversation_turn=None
):
    """Choose once per resident, then resolve shared activities and commit."""
    tick = gather(home, now, lit_rooms, event_tick=event_tick)
    batch = Round(home, tick)
    for member in batch.order():
        turn = Turn(batch, member)
        prepare(turn, decisions)
        destination(turn)
        _apply_first(turn)
        select(turn, conversation_turn)
        reserve(turn)
        finish(turn)
    return batch.finish(decisions)


def _apply_first(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    lit_rooms = tick.lit_rooms
    turn.tv_id = None
    # Discomfort first felt on this very tick is coped with before the nap.
    if turn.nap_held and (turn.climate_axis or member.refuge):
        turn.urgent_sleep = False
    turn.coping: dict[str, str] | None = None
    # Whether the chosen way of coping really ran (None: no climate coping).
    turn.climate_coped: bool | None = None

    turn.target_window = None
    # Where a pet that keeps away from a vacuum goes when no furniture is free
    # (percent of the room), and whether it is on a cat tree.
    turn.vacuum_spot = None
    turn.vacuum_tree = False
    turn.cover_jar = None
    # The step of a calendar glance ("special" when the event lasts all day).
    turn.calendar_step = None
    targets = hygiene.targets(
        member,
        batch.seats,
        turn.room_items,
        turn.wash,
        turn.toilet,
        turn.wants_wash,
        turn.wants_mirror,
        turn.wants_toilet,
    )
    outing = outings.stage(member, now)
    own_run = (
        batch.sleep_places.sleeping_run(member) if member.kind in PET_KINDS else None
    )

    turn.who = Who(
        has_pick=turn.pick is not None,
        leisure_turn=leisure.Turn(turn.job, turn.pick, turn.errand_play),
        device_turn=devices.Turn(
            turn.room_windows,
            batch.greeted,
            turn.at_event,
            turn.event_start,
            own_run,
            meals.continuing_meal(tick, member, batch.bowls),
            any(member.id in scene.roles.values() for scene in home.events.active),
        ),
        member=member,
        room_id=turn.current_room_id,
        items=turn.room_items,
        pinned=turn.pinned,
        reaction=turn.reaction,
        outing=outing,
        urgent_sleep=turn.urgent_sleep,
        urgent_food=turn.urgent_food,
        urgent_fun=turn.urgent_fun,
        climate_axis=turn.climate_axis,
        slot=turn.slot,
        nap_held=turn.nap_held,
        dark_bedtime=turn.dark_bedtime,
        dark_sleep_below=turn.dark_sleep_below,
        washing=targets.mirror is not None or targets.basin is not None,
        hygiene=targets,
        routine=turn.routine,
        machine=turn.machine,
    )
    proposal = first(
        tick,
        turn.who,
        batch.seats,
        vacuum=lambda who: devices.help_target(tick, who, batch.error_helper),
    )
    assert proposal is not None
    turn.reason, turn.activity = proposal.rule, proposal.activity
    if proposal.room_id != turn.current_room_id:
        turn.current_room_id = proposal.room_id
        turn.room_items, turn.room_windows, turn.room_lit = home._room_context(
            turn.current_room_id, lit_rooms
        )
    turn.target_item = home.apartment.furniture.get(proposal.target_id)
    turn.welcome_door = home.apartment.openings.get(proposal.opening_id)
    turn.outing_step, turn.leisure_pick = proposal.step, proposal.leisure
    if proposal.coping_kind is not None:
        turn.climate_coped = proposal.climate_coped
        if not turn.climate_coped:
            home._coping_abandoned(member, turn.climate_axis)
        turn.coping = {"axis": turn.climate_axis, "kind": proposal.coping_kind}
    if proposal.rule in ("toilet", "wash", "mirror"):
        batch.seats.take(turn.target_item, member.id)
    if turn.reason == "welcome":
        batch.greeted |= proposal.record
    elif turn.reason in ("appliance", "notice"):
        turn.calendar_step, turn.outing_step = proposal.step, None
        if turn.activity in CHORE_ACTIVITIES:
            batch.seats.take(turn.target_item, member.id, whole=True)
    elif turn.reason == "device_reaction":
        turn.target_window, turn.welcome_door = turn.welcome_door, None
        record = proposal.record
        turn.vacuum_spot, turn.vacuum_tree = record.spot, record.tree
        if record.entity is not None:
            entity = record.entity
            batch.seats.reactions[entity] = batch.seats.reactions.get(entity, 0) + 1
            batch.seats.targets[member.id] = (entity, turn.activity)
        elif turn.activity == FLEE_VACUUM and turn.target_item:
            batch.seats.take(turn.target_item, member.id)
    if turn.decision:
        turn.decision.choice(turn.reason, turn.activity, turn.target_item)
