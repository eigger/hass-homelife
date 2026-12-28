"""Resolve a single resident’s furniture, seating and activity steps."""

from dataclasses import replace

from .. import (
    feelings,
    kimjang,
    pet_care,
)
from ..const import PET_KINDS, READING_KINDS
from . import commit, hygiene_clock
from .commit import bath as write_bath
from .commit import shower as write_shower
from .commit import toilet as write_toilet
from .commit import tree as write_tree
from .commit import wash as write_wash
from .const import (
    BATH_TICKS,
    CAT_TREE,
    CHORE_ACTIVITIES,
    CHORES,
    EMPTY_TANK,
    FLEE_VACUUM,
    REFILL_BOWL,
    REFILL_WATER,
    SCREEN_REACTIONS,
    WASHBASIN,
    WATER_PURIFIER,
)
from .rules import chores as chore_rule
from .rules import comfort as comfort_rule
from .rules import meals as meal_rule
from .rules import pets as pet_rule
from .rules import sleep as sleep_rule
from .turn import Turn


def reserve(turn: Turn) -> None:
    """Resolve equipment and fallback choices before finalizing the solo turn."""
    _equipment(turn)
    _sleep_and_light(turn)
    _meal(turn)
    _bathroom(turn)
    _reserve_place(turn)
    _steps(turn)


def _equipment(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    turn.seat_index: int | None = turn.care_seat
    if turn.activity in SCREEN_REACTIONS and turn.target_item:
        turn.tv_id = turn.target_item.id
        turn.target_item = next(
            (
                item
                for kind in ("sofa", "armchair", "chair")
                for item in turn.room_items
                if item.kind == kind and not batch.seats.full(item, member.id)
            ),
            turn.target_item,
        )
        turn.seat_index = batch.seats.take(turn.target_item, member.id)
    elif turn.target_item and (
        turn.activity in CHORES.values() or turn.activity in CHORE_ACTIVITIES
    ):
        batch.seats.take(turn.target_item, member.id, whole=True)

    if turn.activity == "computer":
        # One seat at the monitor; without a free computer, read at a desk
        # (before darkness coping, so that read is judged like any other).
        if (
            turn.target_item is None
            or turn.target_item.kind != "computer"
            or batch.seats.full(turn.target_item, member.id)
        ):
            turn.target_item = next(
                (
                    item
                    for item in turn.room_items
                    if item.kind == "computer" and not batch.seats.full(item, member.id)
                ),
                None,
            )
        if turn.target_item is None:
            turn.target_item = next(
                (
                    item
                    for kind in READING_KINDS
                    for item in turn.room_items
                    if item.kind == kind and not batch.seats.full(item, member.id)
                ),
                None,
            )
            turn.activity = "read" if turn.target_item else "rest"

    turn.coffee_stage = None
    turn.beside_machine = None
    if turn.activity == "coffee":
        cup = meal_rule.coffee(
            tick,
            replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
            batch.seats,
        )
        turn.activity, turn.coffee_stage, turn.beside_machine = (
            cup.activity,
            cup.step,
            cup.record,
        )
        turn.target_item = home.apartment.furniture.get(cup.target_id)
        if turn.target_item is not None:
            seat = batch.seats.take(turn.target_item, member.id)
            if turn.target_item.kind != "coffee_machine":
                turn.seat_index = seat

    if turn.activity == REFILL_BOWL and turn.target_item is not None:
        refill = meal_rule.refill(
            replace(turn.who, room_id=turn.current_room_id),
            batch.seats,
            turn.target_item,
        )
        turn.activity = refill.activity
        turn.target_item = home.apartment.furniture.get(refill.target_id)
        if turn.target_item is not None:
            batch.seats.take(turn.target_item, member.id)
            batch.levels[turn.target_item.id] = refill.record
            batch.pours[turn.target_item.id] = member.id
    elif turn.activity in (REFILL_WATER, EMPTY_TANK) and turn.target_item is not None:
        tank = chore_rule.tank(
            member, batch.seats, turn.current_room_id, turn.activity, turn.target_item
        )
        turn.activity = tank.activity
        turn.target_item = home.apartment.furniture.get(tank.target_id)
        if turn.target_item is not None:
            batch.seats.take(turn.target_item, member.id)
    elif serving_pet := meal_rule.pet_meal(
        tick,
        replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
        batch.seats,
        batch.bowls,
        turn.activity,
        turn.coping,
    ):
        turn.activity = serving_pet.activity
        turn.target_item = home.apartment.furniture[serving_pet.target_id]
        seat = batch.seats.take(turn.target_item, member.id)
        if serving_pet.step:
            turn.seat_index, turn.care_step = seat, serving_pet.step
        else:
            batch.levels[turn.target_item.id] = serving_pet.record
            batch.bowl_meals.setdefault(turn.target_item.id, set()).add(member.id)


def _sleep_and_light(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    lit_rooms = tick.lit_rooms
    if turn.activity in ("sleep", "nap"):
        turn.rest = sleep_rule.Rest(
            replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
            batch.sleep_places,
            turn.place,
            turn.committed_sleep,
            turn.start,
            turn.coping,
            turn.activity,
            turn.target_item,
        )
        furniture = sleep_rule.furniture(tick, turn.rest, batch.seats)
        turn.activity = furniture.activity
        turn.target_item = home.apartment.furniture.get(furniture.target_id)
        if furniture.record.whole:
            batch.seats.take(furniture.record.whole, member.id, whole=True)

    if turn.decision:
        turn.decision.choice("furniture_selection", turn.activity, turn.target_item)
    if (
        not turn.pinned
        and turn.reaction is None
        and turn.coping is None
        # A borrowed book is read by daylight where no lamp says otherwise,
        # or a home without lights would keep it for good.
        and not (
            turn.reason == "library_book"
            and home._daylit(turn.current_room_id, turn.hour)
        )
    ):
        dark = comfort_rule.darkness(
            tick,
            member,
            turn.current_room_id,
            turn.room_lit,
            turn.activity,
            turn.target_item,
        )
        if dark:
            commit.comfort(home, member, dark.record)
            if dark.room_id != turn.current_room_id:
                turn.current_room_id = dark.room_id
                turn.room_items, _, turn.room_lit = home._room_context(
                    turn.current_room_id, lit_rooms
                )
            turn.activity, turn.target_item, turn.coping = (
                dark.activity,
                dark.target,
                dark.coping,
            )

    if turn.decision:
        turn.decision.choice("darkness", turn.activity, turn.target_item)


def _meal(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    lit_rooms = tick.lit_rooms
    # Furniture used for solitary activities is reserved in stable resident-ID order.
    turn.exclusive = {
        "sit": ("armchair", "chair", "sofa", "dining_table"),
        "read": ("desk", "bookcase", "armchair"),
        "create": (turn.target_item.kind,) if turn.target_item else ("desk",),
        "admire": ("desk",),
        "computer": ("computer",),
        feelings.DRINK_ACTIVITY: (
            WATER_PURIFIER,
            "kitchen_counter",
            "fridge",
            "dining_table",
        ),
    }
    turn.meal = turn.meal_kind = turn.meal_spot = None
    if meal_rule.eating(
        turn.activity, turn.pinned, turn.reaction, turn.coping, turn.leisure_pick
    ):
        course = meal_rule.meal_step(
            tick,
            replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
            batch.seats,
            activity=turn.activity,
            target_item=turn.target_item,
            slept_tonight=turn.slept_tonight,
            seed=turn.seed,
            human=turn.human,
            kimchi=meal_rule.kimchi_left(
                tick,
                member.id,
                batch.cooking,
                kimjang.portions(home.apartment),
                batch.event,
                batch.event_run,
                batch.event_phase,
            ),
            turn=batch.meal_turns.get(member.id, 0),
        )
        turn.meal = course.record.meal
        turn.meal_kind, turn.meal_spot = turn.meal.kind, course.record.spot
        if turn.current_room_id != course.room_id:
            turn.current_room_id = course.room_id
            turn.room_items, windows, turn.room_lit = home._room_context(
                turn.current_room_id, lit_rooms
            )
            if course.record.next_turn is not None:
                turn.room_windows = windows
        if course.record.next_turn is not None:
            batch.meal_turns[member.id] = course.record.next_turn
        turn.activity = course.activity
        turn.target_item = home.apartment.furniture.get(course.target_id)
        if turn.activity == "snack" and turn.target_item is not None:
            turn.seat_index = batch.seats.take(turn.target_item, member.id)
        batch.cooking[member.id] = turn.meal


def _bathroom(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    if (
        turn.activity != "shower"
        or not turn.target_item
        or turn.target_item.kind != "shower_booth"
    ):
        turn.shower_step = None
    if turn.shower_step and not batch.shower_frozen:
        write_shower(
            batch.shower_log,
            member.id,
            slot=tick.slot_base,
            booth=turn.target_item.id,
            step=turn.shower_step,
            day=tick.local_day,
            warm=batch.shower_log[member.id]["warm"]
            if turn.shower_step == "dry"
            else home._warm_baths.get(member.id) == turn.day_turn,
        )
    # The extra bath of warm water has its own count and does not use this one up.
    if turn.activity == "bathe" and turn.target_item:
        bath = home._baths.get(member.id)
        if (
            not (bath and 0 <= tick.slot_base - bath[1] < BATH_TICKS)
            and home._warm_baths.get(member.id) != turn.day_turn
        ):
            write_bath(
                home,
                member.id,
                tick.local_day,
                tick.slot_base,
                turn.target_item.id
                if turn.job
                and home.apartment.furniture[turn.job.target_id] is turn.target_item
                else None,
            )
    turn.toilet_step = (
        turn.toilet["step"]
        if turn.toilet and turn.activity == "toilet" and turn.target_item
        else None
    )
    if turn.toilet_step and not batch.toilet_frozen:
        write_toilet(
            batch.toilet_log,
            member.id,
            slot=tick.slot_base,
            step=turn.toilet_step,
            toilet_id=turn.target_item.id
            if turn.toilet_step == "use"
            else turn.toilet["toilet"],
            cycle=turn.toilet["cycle"],
        )


def _reserve_place(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    turn.planned = turn.activity
    turn.slept_on = None
    if turn.activity in ("sleep", "nap"):
        sleep_plan = sleep_rule.settle(
            tick,
            replace(
                turn.rest,
                activity=turn.activity,
                target=turn.target_item,
                coping=turn.coping,
            ),
            batch.seats,
        )
        turn.current_room_id, turn.activity = sleep_plan.room_id, sleep_plan.activity
        turn.target_item = home.apartment.furniture.get(sleep_plan.target_id)
        record = sleep_plan.record
        turn.start.rose, turn.slept_on = record.rose, record.slept_on
        if record.whole:
            batch.seats.take(record.whole, member.id, whole=True)
        if record.seat:
            turn.seat_index = batch.seats.take(record.seat, member.id)
        if turn.activity == "charge":
            turn.planned = turn.activity
        if turn.decision:
            turn.decision.choice(sleep_plan.rule, turn.activity, turn.target_item)
    elif turn.decision:
        turn.decision.choice("meal_or_charge", turn.activity, turn.target_item)
    reservation = (
        "sit"
        if turn.activity in ("hot_rest", "tired_rest") and turn.target_item is None
        else turn.activity
    )
    if reservation == "cook":
        station = meal_rule.reserve_cook(
            replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
            batch.seats,
            turn.target_item,
            turn.coping,
        )
        turn.activity = station.activity
        turn.target_item = home.apartment.furniture.get(station.target_id)
        if turn.target_item is not None:
            turn.seat_index = batch.seats.take(turn.target_item, member.id)
    elif reservation in turn.exclusive:
        if turn.target_item is None or batch.seats.full(turn.target_item, member.id):
            turn.target_item = next(
                (
                    item
                    for kind in turn.exclusive[reservation]
                    for item in turn.room_items
                    if item.kind == kind and not batch.seats.full(item, member.id)
                ),
                None,
            )
        if turn.target_item is None:
            turn.activity = {
                "hot_rest": "hot_rest",
                "tired_rest": "tired_rest",
            }.get(turn.activity, "cold_rest" if turn.comfort == "cold" else "rest")
        else:
            turn.seat_index = batch.seats.take(turn.target_item, member.id)
    if turn.decision:
        turn.decision.choice("reservation", turn.activity, turn.target_item)
    cushion = pet_rule.cushion(
        tick,
        replace(turn.who, room_id=turn.current_room_id, items=turn.room_items),
        batch.seats,
        activity=turn.activity,
        target_item=turn.target_item,
        seat_index=turn.seat_index,
        coping=turn.coping,
    )
    if cushion:
        turn.target_item = home.apartment.furniture[cushion.target_id]
        turn.seat_index = batch.seats.take(turn.target_item, member.id)


def _steps(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    turn.pet_bed_step = None
    if member.kind in PET_KINDS:
        pet = sleep_rule.pet_bed(
            tick,
            sleep_rule.Rest(
                replace(turn.who, room_id=turn.current_room_id),
                batch.sleep_places,
                turn.place,
                turn.committed_sleep,
                turn.start,
                turn.coping,
                turn.activity,
                turn.target_item,
            ),
            batch.seats,
            bed_seen=batch.bed_seen,
            seat_index=turn.seat_index,
            tree_turn=turn.tree_turn,
            ball_role=turn.ball_role,
        )
        batch.bed_updates[member.id] = pet.record if pet else None
        if pet:
            turn.pet_bed_step = pet.step
            if turn.pet_bed_step == "stretch":
                turn.activity, turn.target_window = pet.activity, None
                turn.target_item = home.apartment.furniture[pet.target_id]
                batch.seats.take(turn.target_item, member.id)
    turn.cat_tree_step = None
    if turn.vacuum_tree and turn.activity == FLEE_VACUUM:
        # A cat that keeps away from the vacuum sits on top of its tree.
        turn.cat_tree_step = "perch"
    if (
        turn.tree_turn is not None
        and turn.activity == "play"
        and turn.target_item is not None
        and turn.target_item.kind == CAT_TREE
    ):
        # Taken after everything that could still replace the play: the
        # step shown is the step the record keeps.
        turn.cat_tree_step = turn.tree_turn
        write_tree(
            batch.tree_log,
            member.id,
            tree_id=turn.target_item.id,
            step=turn.tree_turn,
            slot=tick.slot_base,
            before=pet_rule.tree_prior(tick, batch.tree_log, member),
        )
    if turn.target_item is None or turn.target_item.kind != turn.cat_kind:
        turn.cat_prop_step = None
    if turn.target_item is None or turn.target_item.kind not in pet_care.SUPPLIES:
        turn.care_step = None
    turn.wash_step = None
    if (
        turn.wash is not None
        and turn.activity == hygiene_clock.WASH_ACTIVITY
        and turn.target_item is not None
        and turn.target_item.kind == WASHBASIN
    ):
        # Taken after everything that could still replace the wash: the step
        # shown is the step the record keeps (a re-plan of a recorded slot
        # shows the record, and never rewrites it).
        turn.wash_step = hygiene_clock.WASH_STEPS[turn.wash[2][1]][turn.wash[0]]
        if not batch.wash_frozen:
            write_wash(
                batch.wash_state,
                member.id,
                window=turn.wash[2],
                step=turn.wash[0],
                basin=turn.target_item.id,
                slot=tick.slot_base,
                done=turn.wash[0] == len(hygiene_clock.WASH_STEPS[turn.wash[2][1]]) - 1,
            )
