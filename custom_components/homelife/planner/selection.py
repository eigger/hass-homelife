"""Combine the first proposal with eligible leisure and work steps."""

from dataclasses import replace

from .. import (
    creativity,
    feelings,
    outings,
    pet_care,
)
from ..const import PET_KINDS
from . import decide
from .commit import (
    warm_bath,
)
from .const import (
    CHORE_ACTIVITIES,
    FLEE_VACUUM,
)
from .proposal import Who
from .rules import chores as chore_rule
from .rules import devices as device_rule
from .rules import hobbies, hygiene, leisure
from .rules import meals as meal_rule
from .rules import pets as pet_rule
from .turn import Turn


def select(turn: Turn, conversation_turn) -> None:
    """Build the individual choice before resolving furniture and reservations."""
    _first(turn)
    _pastime(turn)
    _pets(turn)
    _care_of_home(turn)
    _projects(turn)
    _interest(turn, conversation_turn)


def _first(turn: Turn) -> None:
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
        device_turn=device_rule.Turn(
            turn.room_windows,
            batch.greeted,
            turn.at_event,
            turn.event_start,
            own_run,
            meal_rule.continuing_meal(tick, member, batch.bowls),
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
    proposal = decide.first(
        tick,
        turn.who,
        batch.seats,
        vacuum=lambda who: device_rule.help_target(tick, who, batch.error_helper),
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


def _pastime(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    turn.leisure_step = None
    turn.leisure_source = None
    turn.chore = None
    pastime = hobbies.pastime(
        tick,
        turn.who,
        batch.seats,
        activity=turn.activity,
        leisure_pick=turn.leisure_pick,
        coping=turn.coping,
        previous_runs=tick.previous_runs,
        event_rooms=batch.event_rooms,
        event_guests=batch.event_guests,
        event_wait=batch.event_wait,
        hour=turn.hour,
        shades=batch.shades,
        closed_now=batch.closed_now,
        result=batch.result,
        errands=batch.errands,
        seed=turn.seed,
    )
    if pastime:
        turn.activity, turn.leisure_step = pastime.activity, pastime.step
        turn.chore, turn.leisure_source = pastime.record
        turn.target_item = home.apartment.furniture[pastime.target_id]
        turn.leisure_item = turn.target_item
        batch.seats.take(turn.target_item, member.id)
        if turn.leisure_source not in (None, turn.target_item):
            batch.seats.take(turn.leisure_source, member.id)
    if turn.decision:
        turn.decision.choice("housework", turn.activity, turn.target_item)
    turn.pet_who = replace(
        turn.who, room_id=turn.current_room_id, items=turn.room_items
    )
    tree = pet_rule.tree(
        tick,
        turn.pet_who,
        batch.seats,
        batch.tree_log,
        turn.leisure_pick,
        turn.activity,
    )
    turn.tree_turn = None
    if tree:
        turn.tree_turn, turn.activity = tree.step, tree.activity
        turn.target_item = home.apartment.furniture[tree.target_id]
        batch.seats.take(turn.target_item, member.id)
    turn.cat_phase = pet_care.phase_of(tick.slot_base, member.id)
    prop = pet_rule.prop(
        turn.pet_who,
        batch.seats,
        cat_phase=turn.cat_phase,
        leisure_pick=turn.leisure_pick,
        activity=turn.activity,
        target_item=turn.target_item,
        tree_turn=turn.tree_turn,
        coping=turn.coping,
    )
    turn.cat_prop_step = turn.cat_kind = None
    if prop:
        turn.cat_prop_step, turn.cat_kind = prop.step, prop.record
        turn.target_item = home.apartment.furniture[prop.target_id]
        batch.seats.take(turn.target_item, member.id)
    if turn.decision:
        turn.decision.choice("cat_play", turn.activity, turn.target_item)


def _pets(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    # A toy ball: only a play is replaced (by a pet's step; a person's follows).
    turn.ball_role = None
    can_offer_ball = pet_rule.can_offer_ball(
        tick,
        turn.pet_who,
        leisure_pick=turn.leisure_pick,
        tree_turn=turn.tree_turn,
        cat_prop_step=turn.cat_prop_step,
        target_item=turn.target_item,
        activity=turn.activity,
    )
    if can_offer_ball and turn.decision and tick.hidden_balls:
        for item in turn.room_items:
            if item.id in tick.sofa_balls:
                turn.decision.record(
                    "reserved_by_sofa_event",
                    target_id=item.id,
                    event_id=tick.sofa_balls[item.id],
                )
            elif item.id in tick.hidden_balls:
                turn.decision.record("reserved_by_direct_throw", target_id=item.id)
    if can_offer_ball and tick.balls:
        offer, rejected = pet_rule.ball_offer(
            tick, turn.pet_who, batch.seats, batch.ball_frozen, batch.ball_record
        )
        if rejected and turn.decision:
            turn.decision.record(rejected[0], **rejected[1])
        if offer:
            turn.activity, turn.target_item = (
                offer.activity,
                home.apartment.furniture[offer.target_id],
            )
            if turn.decision:
                turn.decision.record(
                    offer.rule,
                    target_id=offer.target_id,
                    ball_step=offer.step,
                    partner_id=offer.record,
                )
            batch.seats.take(turn.target_item, member.id)
            batch.ball_pets[member.id] = {
                "step": offer.step,
                "person": offer.record,
                "ball": offer.target_id,
                "room": offer.room_id,
                "claimed": False,
            }
            turn.ball_role = turn.target_item, offer.step, offer.record
    if turn.decision:
        turn.decision.choice("ball_target", turn.activity, turn.target_item)
    care = pet_rule.care(
        tick,
        turn.pet_who,
        batch.seats,
        leisure_pick=turn.leisure_pick,
        activity=turn.activity,
        target_item=turn.target_item,
        tree_turn=turn.tree_turn,
        cat_prop_step=turn.cat_prop_step,
        ball_role=turn.ball_role,
        coping=turn.coping,
        sleep_places=batch.sleep_places,
        busy_litter_boxes=home._busy_litter_boxes,
        cat_phase=turn.cat_phase,
    )
    turn.care_step = turn.care_seat = None
    if care:
        turn.target_item, turn.care_step = (
            home.apartment.furniture[care.target_id],
            care.step,
        )
        turn.care_seat = batch.seats.take(turn.target_item, member.id)
    if turn.decision:
        turn.decision.choice("pet_care", turn.activity, turn.target_item)


def _care_of_home(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    lit_rooms = tick.lit_rooms
    turn.day_turn = (tick.local_day, tick.slot_base // 2)
    bath_plan = hygiene.bath(
        batch.bathroom,
        turn.who,
        batch.seats,
        activity=turn.activity,
        target_item=turn.target_item,
        leisure_pick=turn.leisure_pick,
        reason=turn.reason,
        hour=turn.hour,
        leisure_step=turn.leisure_step,
        care_step=turn.care_step,
        event_start=turn.event_start,
        coping=turn.coping,
        ready_bath=home._warm_bath,
    )
    turn.shower_step = None
    if bath_plan:
        turn.activity, turn.shower_step = bath_plan.activity, bath_plan.step
        turn.target_item = home.apartment.furniture.get(bath_plan.target_id)
        if bath_plan.record is not None:
            warm_bath(home, member.id, bath_plan.record)
        if turn.shower_step:
            batch.seats.take(turn.target_item, member.id)
    if turn.decision:
        turn.decision.choice("bath", turn.activity, turn.target_item)
    # Rain or evening at open jars. Whoever is free puts the lid on, from another
    # room too; a reaction to the home, a chore, a game, a meal or work under way
    # is not cut off for it, as the lid can wait for the next tick.
    lid = chore_rule.cover(
        tick,
        turn.who,
        batch.seats,
        room_id=turn.current_room_id,
        lids=batch.lids,
        reason=turn.reason,
        activity=turn.activity,
        leisure_step=turn.leisure_step,
        event_start=turn.event_start,
        coping=turn.coping,
        refuge_ended=turn.refuge_ended,
    )
    if lid:
        turn.cover_jar = home.apartment.furniture[lid.target_id]
        turn.activity, turn.target_item, turn.leisure_step = (
            lid.activity,
            turn.cover_jar,
            lid.step,
        )
        batch.seats.take(turn.cover_jar, member.id)
        if lid.room_id != turn.current_room_id:
            turn.current_room_id = lid.room_id
            turn.room_items, turn.room_windows, turn.room_lit = home._room_context(
                turn.current_room_id, lit_rooms
            )
    if turn.decision:
        turn.decision.choice("jars", turn.activity, turn.target_item)


def _projects(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    lit_rooms = tick.lit_rooms
    if creativity.expire(home.apartment, member, now):
        home._world_dirty = True
    turn.goal = member.creative.goal
    turn.working = turn.goal is not None and turn.goal.since_us is not None
    turn.pause = None
    turn.drawn = None

    def usable(room_id, lit_rooms=lit_rooms, hour=turn.hour):
        """Whether there is enough light to work in this room."""
        if home._room_context(room_id, lit_rooms)[2]:
            return True
        # An unconnected starter home still has daytime light. A real
        # reading or a configured light takes precedence over that.
        lux = tick.lux_readings.get(room_id)
        if lux is not None:
            return not feelings.darkness(lux)
        return home._daylit(room_id, hour)

    # A finished song is played once, in one leisure turn of its composer.
    turn.recital = None
    if creativity.drop_recital(member, now, turn.slot // 2):
        home._world_dirty = True
    if hobbies.creative_turn(
        turn.who,
        turn.activity,
        turn.target_item,
        turn.leisure_pick,
        turn.event_start,
        turn.leisure_step,
    ):
        artist = replace(turn.who, room_id=turn.current_room_id, items=turn.room_items)

        def places(artist=artist):
            return hobbies.project_places(
                home.apartment,
                home._visit_rooms(),
                artist.room_id,
                artist.items,
                artist.member,
            )

        art = hobbies.recital(
            tick, artist, batch.seats, places, usable
        ) or hobbies.project(
            tick,
            artist,
            batch.seats,
            places=places,
            left_desks=home._left_desks(member.id, turn.current_room_id),
            usable=usable,
            garden_open=home._yard_garden_open(member, now),
            season=home._season(now)[0],
            windows=turn.room_windows,
            completed=home._completed_turns.get(member.id),
            activity=turn.activity,
            target_item=turn.target_item,
        )
        if art:
            if art.rule == "recital":
                turn.recital = art.record
            else:
                turn.drawn, turn.pause = art.record.drawn, art.record.pause
                if art.record.start_outdoors:
                    turn.goal = home._start_project(
                        member, turn.drawn, turn.current_room_id, now
                    )
                if art.record.leave_refuge:
                    home._air_holds.pop(member.id, None)
            turn.activity = art.activity
            turn.target_item = home.apartment.furniture.get(art.target_id)
            if art.room_id != turn.current_room_id:
                turn.current_room_id = art.room_id
                turn.room_items, turn.room_windows, turn.room_lit = home._room_context(
                    turn.current_room_id, lit_rooms
                )
            if turn.recital and turn.recital["turn"] is None:
                song = turn.recital
                spot = turn.target_item
                song.update(turn=turn.slot // 2, spot=spot.id)
                home._world_dirty = True
                home._log_journal(
                    now,
                    resident_id=member.id,
                    resident_name=member.name,
                    room_id=turn.current_room_id,
                    event="resident_recital",
                    detail=song["kind"],
                    work_id=song["work"]
                    if song["work"] in home.apartment.works
                    else None,
                )

    if (
        turn.goal
        and not turn.recital
        and (turn.pause in ("dark", "yard") or turn.activity == "create")
    ):
        # Held by darkness, or by a yard nobody goes to, for a day, a garden
        # or kitchen goal is given up.
        if creativity.shade(member, now, turn.pause in ("dark", "yard")):
            home._world_dirty = True
        if member.creative.goal is None:
            turn.goal, turn.working = None, False
    if turn.decision:
        turn.decision.choice("creative_project", turn.activity, turn.target_item)


def _interest(turn: Turn, conversation_turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    interest = hobbies.interest(
        tick,
        replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
        batch.seats,
        leisure_pick=turn.leisure_pick,
        leisure_step=turn.leisure_step,
        cat_prop_step=turn.cat_prop_step,
        care_step=turn.care_step,
        tree_turn=turn.tree_turn,
        ball_role=turn.ball_role,
        activity=turn.activity,
        target_item=turn.target_item,
        coping=turn.coping,
        room_windows=turn.room_windows,
        interests=home.conversations.interests(
            member.id, now, conversation_turn is not None
        ),
    )
    if interest:
        turn.activity = interest.activity
        turn.target_item = home.apartment.furniture.get(interest.target_id)
        if interest.opening_id:
            turn.target_window = home.apartment.openings[interest.opening_id]
        if conversation_turn is not None:
            conversation_turn.offered[member.id] = interest.record
