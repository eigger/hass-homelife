"""Record and place an individual resident after reservations are settled."""

from datetime import UTC, datetime
from hashlib import blake2b

from homeassistant.util import dt as dt_util

from .. import (
    creativity,
    feelings,
    housework,
    jangdok,
    kimjang,
    media,
    outings,
)
from ..choice import (
    IDLE,
)
from ..const import MOVEMENT_SECONDS
from ..routine import (
    ASLEEP_PLANS,
    POTTER,
)
from ..welcome import ACTIONS as WELCOME_ACTIONS
from . import joint, joint_events
from . import present as present_view
from .commit import errand as write_errand
from .commit import (
    serving,
)
from .commit import sleep as write_sleep
from .const import (
    CHASE_VACUUM,
    FAN_KINDS,
    HEATER,
    HUMIDIFIER,
    LOOK_CALENDAR,
    NOTICE_KINDS,
    THERMOMETER,
    VACUUM_HELP,
    WAKE_ALARM,
    WASHBASIN,
    WATER_PURIFIER,
)
from .rules import chores as chore_rule
from .rules import hobbies
from .rules import meals as meal_rule
from .turn import Turn

AIR_KINDS = (THERMOMETER, HUMIDIFIER, *FAN_KINDS)


def _stroll_spot(who: str, slot: int) -> tuple[int, int]:
    """Where somebody walking about their room is: round it, a corner each tick."""
    corner = (sum(map(ord, who)) + slot) % 4
    aside = blake2b(f"{who}\x1f{slot}".encode(), digest_size=2).digest()
    return (
        (20 if corner in (0, 3) else 66) + aside[0] % 15,
        (24 if corner in (0, 1) else 64) + aside[1] % 13,
    )


def finish(turn: Turn) -> None:
    """Record the chosen activity and prepare its view for the joint step."""
    _effects(turn)
    _history(turn)
    _position(turn)
    _view(turn)
    _participants(turn)


def _effects(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    if turn.coping is not None and turn.activity != turn.planned:
        # The place for the chosen way of coping was taken.
        turn.climate_coped = False if turn.climate_coped is not None else None
        home._coping_abandoned(member, turn.coping["axis"])
        turn.coping = (
            {"axis": turn.coping["axis"], "kind": f"{turn.coping['axis']}_rest"}
            if turn.coping["axis"] in feelings.CLIMATE_AXES
            else None
        )

    if not turn.pinned and (
        home._grow_samples(
            member,
            turn.activity,
            tick.temp_readings.get(turn.current_room_id),
            tick.humidity_readings.get(turn.current_room_id),
            now,
        )
        | home._grow_exposure(
            member,
            tick.exposure,
            turn.current_room_id,
            turn.activity,
            tick.lux_readings.get(turn.current_room_id),
            now,
        )
    ):
        home._world_dirty = True

    if turn.climate_coped is not None:
        home._note_coping_ran(member, turn.climate_axis, turn.climate_coped)

    if turn.activity == "read" and turn.room_lit:
        before = len(home.traces)
        home.traces = [
            trace for trace in home.traces if trace["resident_id"] != member.id
        ]
        home._world_dirty = home._world_dirty or len(home.traces) != before

    # Account for this chosen plan until the next state change or schedule tick.
    old_skill = member.creative.skill[turn.goal.field] if turn.goal else None
    if turn.activity == "create" and not turn.recital:
        if not turn.goal:
            turn.goal = home._start_project(
                member,
                turn.drawn or creativity.draw(home.apartment, member, now),
                turn.current_room_id,
                now,
            )
        before_work = (turn.goal.since_us, turn.goal.desk)
        creativity.commit(
            home.apartment, member, now, turn.goal.id, turn.target_item.id
        )
        if before_work != (turn.goal.since_us, turn.goal.desk):
            home._world_dirty = True
    elif turn.goal and (
        turn.working
        or (turn.pause and turn.pause != turn.goal.reason)
        or (turn.goal.desk and turn.goal.desk not in home.apartment.furniture)
    ):
        # The reason is saved: it must not say a real person left.
        creativity.commit(
            home.apartment,
            member,
            now,
            reason=("recital" if turn.recital else turn.pause)
            or (
                "rest" if turn.activity in outings.FAMILY_ACTIVITIES else turn.activity
            ),
        )
        home._world_dirty = True
    if turn.goal and member.creative.goal is None:
        # The final tick may settle work completed in an earlier turn.
        # Repeated panel reads must not start another goal this turn.
        home._completed_turns[member.id] = turn.slot // 2
        if work := home.apartment.works.get(turn.goal.id):
            home._record_work(work, turn.current_room_id, old_skill, now)
        elif row := home.apartment.pantry.get(turn.goal.id):
            home._record_produce(row, turn.current_room_id, old_skill, now)


def _history(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    if turn.chore:
        if turn.target_item is turn.chore[0]:
            batch.runs[member.id] = turn.chore[2]
        else:
            turn.leisure_step = None
    elif turn.leisure_step in ("open_shade", "close_shade"):
        if turn.target_item is None and turn.welcome_door is not None:
            batch.shades[turn.welcome_door.id] = (
                tick.local_day,
                turn.hour,
                tick.slot_base,
                member.id,
            )
        else:
            turn.leisure_step = None
    elif turn.leisure_step in (jangdok.CHECK, jangdok.COVER):
        if turn.target_item is (turn.cover_jar or turn.leisure_item):
            batch.lids[turn.target_item.id] = jangdok.after(
                batch.lids.get(turn.target_item.id),
                tick.slot_base,
                tick.lid_day,
                member.id,
                turn.leisure_step,
            )
        else:
            turn.leisure_step = turn.leisure_source = None
    elif (
        turn.leisure_source is not None
        and turn.leisure_source.kind in hobbies.LENDING_KINDS
    ):
        if turn.target_item is not turn.leisure_item:
            turn.leisure_step = turn.leisure_source = None
        else:
            write_errand(
                batch.errand_log,
                member.id,
                source=turn.leisure_source.id,
                step=turn.leisure_step,
                slot=tick.slot_base,
                before=batch.errands.get(member.id),
            )
    if (
        turn.target_item is not None
        and turn.target_item.kind == "turntable"
        and (turn.activity == "music" or turn.leisure_step == "music")
        and creativity.listen(
            member,
            now,
            dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().toordinal(),
        )
    ):
        home._world_dirty = True

    if member.planned_activity is None:
        member.needs_updated_at = now
    # Play with an object is a game: plain play would become urgent when fun is
    # low, and the reads of this slot would then drop the step.
    member.planned_activity = (
        "rest"
        if turn.activity in WELCOME_ACTIONS
        else "shared_game"
        if turn.activity == "play" and (turn.care_step or turn.cat_prop_step)
        else POTTER
        if turn.activity in ("cook", "snack") and turn.leisure_pick
        else media.stored(turn.activity)
    )
    # An alarm that wakes a sleeper does not forget the night's sleep.
    # Only tiredness starts one: who lies down rested in a dark room
    # still gets up when the light comes on.
    home._note_night_sleep(
        member.id,
        turn.night_sleeper
        and turn.routine == "sleep"
        and not (turn.pinned or turn.reaction)
        and (turn.planned in ASLEEP_PLANS or turn.activity in ASLEEP_PLANS),
        now,
    )
    lying = turn.slept_on if turn.activity in ("sleep", "nap", WAKE_ALARM) else None
    write_sleep(
        batch.sleep_log,
        member.id,
        slot=tick.slot_base,
        lying=lying,
        before=turn.lay_before,
    )


def _position(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    turn.opening_id = None
    windows = turn.room_windows
    if turn.activity == "window" and not turn.welcome_door:
        # Nobody looks out past a drawn curtain.
        windows = home._viewable_windows(windows, now)
        if turn.target_window not in windows:
            turn.target_window = None
        if not windows and turn.target_item is None:
            turn.activity = "rest"
    if turn.target_item is not None:
        turn.x = turn.target_item.x
        turn.y = turn.target_item.y
        if turn.target_item.kind == "tv":
            turn.y = min(84, turn.y + 18)
        elif turn.target_item.kind == "table":
            turn.y += 24 if turn.y <= 60 else -24
        elif turn.target_item.kind == "pet_bowl":
            turn.y = min(84, turn.y + 8)
        elif turn.target_item.kind in (
            "kitchen_counter",
            "bookcase",
            "plant",
            "fridge",
            "washer",
            "dryer",
            "dishwasher",
            WATER_PURIFIER,
            *meal_rule.MEAL_KINDS,
            "bathtub",
            "coffee_machine",
            "full_length_mirror",
            WASHBASIN,
            *AIR_KINDS,
            HEATER,
            *NOTICE_KINDS,
        ) or turn.activity in (
            "music",
            "music_nod",
            "pet_groove",
            "pet_breeze",
            "pet_bask",
            "watch_cover",
            "device_start",
            "enjoy_mist",
            "vacuum",
            CHASE_VACUUM,
            VACUUM_HELP,
            "airflow",
            "fresh_air",
            "warm_hands",
        ):
            turn.y = min(84, turn.y + 14)
        turn.furniture_id = turn.target_item.id
        turn.furniture_kind = turn.target_item.kind
    elif turn.welcome_door or (
        turn.activity in ("window", "fresh_air", "watch_cover", "device_start")
        and windows
    ):
        win = turn.welcome_door or turn.target_window or windows[0]
        space = home.apartment.spaces[turn.current_room_id]
        along = win.offset + 0.5
        if win.side in ("north", "south"):
            turn.x = 100 * along / space.width
            depth = 100 * joint_events.WINDOW_STAND_BACK / space.height
            turn.y = depth if win.side == "north" else 100 - depth
        else:
            turn.y = 100 * along / space.height
            depth = 100 * joint_events.WINDOW_STAND_BACK / space.width
            turn.x = depth if win.side == "west" else 100 - depth
        turn.opening_id = win.id
        turn.furniture_id = None
        turn.furniture_kind = None
    elif turn.meal_spot is not None:
        turn.x, turn.y = turn.meal_spot
        turn.furniture_id = None
        turn.furniture_kind = None
    elif turn.vacuum_spot is not None:
        turn.x, turn.y = turn.vacuum_spot
        turn.furniture_id = None
        turn.furniture_kind = None
    elif turn.beside_machine is not None:
        turn.x = min(90, turn.beside_machine.x + 12)
        turn.y = min(84, turn.beside_machine.y + 14)
        turn.furniture_id = None
        turn.furniture_kind = None
    else:
        # Somebody at one thing on the bare floor stays where they began it.
        held = turn.pick.choice if turn.pick and turn.activity == "rest" else None
        if held and held.activity == "stroll":
            turn.x, turn.y = _stroll_spot(member.id, tick.slot_base)
        else:
            still = held and held.activity in IDLE
            at = (
                turn.seed + int(held.started // MOVEMENT_SECONDS)
                if still
                else turn.slot
            )
            turn.x = 34 + ((turn.seed + at) % 33)
            turn.y = 38 + ((turn.seed * 3 + at) % 30)
        turn.furniture_id = None
        turn.furniture_kind = None

    # Keep residents in the same room at distinct positions, including shared targets.
    used = batch.occupied.setdefault(turn.current_room_id, set())
    base_x, base_y = turn.x, turn.y
    # A brief glance turns in place instead of spending the whole edge walking.
    if (
        turn.activity == "device_start"
        and (last := home._device_positions.get(member.id))
        and last[0] == turn.current_room_id
    ):
        turn.x, turn.y = last[1:]
        base_x, base_y = turn.x, turn.y
    if (turn.x, turn.y) in used and turn.seat_index is None:
        for index in range(1, 81):
            candidate = (
                10 + (base_x - 10 + index * 7) % 81,
                10 + (base_y - 10 + index * 11) % 81,
            )
            if candidate not in used:
                turn.x, turn.y = candidate
                break
    used.add((turn.x, turn.y))
    turn.daily_talk = (
        home._relationship_talk(member, now) if home._observed_at is not None else None
    )


def _view(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    # A meal takes at most one dish and one portion of kimchi, at its first
    # committed bite, and shows them for as long as it is eaten.
    dish = kimchi = None
    if turn.meal and turn.activity == "snack":
        # A basket meal is the fruit on screen, not somebody's cooking.
        if not turn.meal.taken and turn.meal_kind not in (None, "fruit_basket"):
            side = (
                kimjang.take(home.apartment)
                if turn.meal_kind == kimjang.KIMCHI_FRIDGE
                else None
            )
            turn.meal = serving(
                batch.cooking,
                member.id,
                turn.meal,
                dish=creativity.serve(home.apartment),
                kimchi=side,
            )
            if turn.meal.dish or side:
                home._world_dirty = True
            if turn.meal.dish:
                home._record_eaten(turn.meal.dish, member, turn.current_room_id, now)
            if side and side["first"]:
                home._log_journal(
                    now,
                    resident_id=member.id,
                    resident_name=member.name,
                    room_id=turn.current_room_id,
                    event="resident_ate_kimchi",
                )
        dish, kimchi = turn.meal.dish, turn.meal.kimchi
    batch.seats.done(member.id)
    if claim := chore_rule.claim(turn.leisure_pick, turn.activity, turn.furniture_id):
        batch.chored.add(member.id)
        batch.taken.add(claim)
    borrowed = turn.reason == "library_book" and turn.activity == "read"
    if outings.has_book(member, now):
        home._read_borrowed(member, now, borrowed)
    batch.result.append(
        present_view.view(
            home,
            member,
            now,
            slot=turn.slot,
            current_room_id=turn.current_room_id,
            activity=turn.activity,
            x=turn.x,
            y=turn.y,
            furniture_id=turn.furniture_id,
            furniture_kind=turn.furniture_kind,
            opening_id=turn.opening_id,
            seat_index=turn.seat_index,
            borrowed=borrowed,
            meal_kind=turn.meal_kind,
            dish=dish,
            kimchi=kimchi,
            coffee_stage=turn.coffee_stage if turn.activity == "coffee" else None,
            mirror_step=turn.mirror_step if turn.activity == "mirror" else None,
            wash_step=turn.wash_step,
            shower_step=turn.shower_step,
            toilet_step=turn.toilet_step,
            pet_bed_step=turn.pet_bed_step,
            calendar_step=turn.calendar_step
            if turn.activity == LOOK_CALENDAR
            else None,
            cat_tree_step=turn.cat_tree_step,
            cat_prop_step=turn.cat_prop_step,
            care_step=turn.care_step,
            exercise_step=turn.leisure_step
            if turn.target_item and turn.target_item.kind in hobbies.EXERCISE_KINDS
            else None,
            household_step=turn.outing_step or turn.leisure_step
            if turn.target_item
            and turn.target_item.kind
            in (
                *housework.OBJECTS,
                "washer",
                *hobbies.HUMAN_LEISURE_SCHEDULE,
                *hobbies.STEP_PLACES.get(turn.leisure_step, ()),
            )
            and turn.target_item.kind not in hobbies.EXERCISE_KINDS
            or turn.opening_id
            and turn.leisure_step in ("open_shade", "close_shade")
            else None,
            # Whose cloth or dustbin it is, when used at another piece.
            household_source_id=turn.leisure_source.id
            if turn.leisure_step and turn.leisure_source not in (None, turn.target_item)
            else None,
            ball_role=turn.ball_role,
            comfort=turn.comfort,
            coping=turn.coping,
            tv_id=turn.tv_id,
            daily_talk=turn.daily_talk,
        )
    )


def _participants(turn: Turn) -> None:
    batch = turn.batch
    tick = batch.tick
    home = batch.home
    member = turn.member
    now = tick.now
    if (
        turn.activity == "create"
        and turn.target_item is not None
        and turn.target_item.kind in creativity.INSTRUMENTS
    ):
        batch.result[-1]["music"] = present_view.music(member, turn.recital)
    # Coding still spends the selected computer time. Count it for leisure
    # continuity, but keep the creative assignment out of joint activities.
    if turn.activity == "create" and turn.furniture_kind == "computer":
        batch.result[-1].update(activity="computer", computer_mode=turn.goal.stage)
    if (
        turn.activity == "computer"
        and turn.goal
        and turn.goal.field == "coding"
        and member.creative.goal is None
        and turn.goal.id in home.apartment.works
        and turn.target_item.id == turn.goal.desk
    ):
        batch.result[-1]["computer_mode"] = "launch"
    if turn.activity == "watch_cover" and turn.human:
        source = batch.seats.targets[member.id][0]
        batch.result[-1]["shade_eyes"] = (
            home.hass.states.get(source).state == "opening"
            and home._exposure_context(now, home._weather_condition())["bright"]
        )
    joint.open_to_joint(
        batch.participants,
        turn.who,
        batch.result[-1],
        activity=turn.activity,
        furniture_kind=turn.furniture_kind,
        current_room_id=turn.current_room_id,
        coping=turn.coping,
        pet_bed_step=turn.pet_bed_step,
        cat_tree_step=turn.cat_tree_step,
        cat_prop_step=turn.cat_prop_step,
        care_step=turn.care_step,
        leisure_step=turn.leisure_step,
        ball_role=turn.ball_role,
        leisure_pick=turn.leisure_pick,
        reason=turn.reason,
        event_start=turn.event_start,
        opening_id=turn.opening_id,
        cat_phase=turn.cat_phase,
        balls=tick.balls,
    )
    if not turn.pinned:
        feelings.update_wellbeing(
            member, now, (member.energy + member.hunger + member.fun) / 3
        )
