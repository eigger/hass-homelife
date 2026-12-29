"""Responses to devices in the home."""

from dataclasses import dataclass
from typing import Any

from ... import creativity, family, feelings, media, shade
from ... import device_reactions as devices
from ...appliances import CLEANING, DONE, ERROR, FRIDGE_PEEK_WINDOW
from ...const import PET_KINDS
from ..const import (
    ANSWER_DOOR,
    BATTERY_BOX,
    CAT_TREE,
    CHASE_VACUUM,
    CHECK_BATTERIES,
    CHECK_MAIL,
    CHECK_PANEL,
    DOORBELL,
    FLEE_VACUUM,
    LOOK_CALENDAR,
    MAILBOX,
    NOTICE_KINDS,
    PEEK_FRIDGE,
    PET_ALERT,
    PET_BED,
    SCREEN_REACTIONS,
    SMART_PANEL,
    TAKE_UMBRELLA,
    UMBRELLA_STAND,
    UNLOAD_ACTIVITIES,
    VACUUM_CHASE_KINDS,
    VACUUM_CORNERS,
    VACUUM_FLEE_KINDS,
    VACUUM_HELP,
    VACUUM_HELP_DELAY,
    VACUUM_HELP_WINDOW,
    WALL_CALENDAR,
    WATER_PURIFIER,
)
from ..device_inputs import _ambient_due
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick


def vacuum_help(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Only the selected helper gives up their routine for a vacuum in error."""
    if who.help_robot is None:
        return None
    return Proposal("vacuum_help", VACUUM_HELP, who.room_id, who.help_robot.id)


@dataclass(frozen=True, slots=True)
class Turn:
    windows: Any
    greeted: bool
    at_event: bool
    event_start: bool
    own_run: Any
    eating: bool
    in_scene: bool


def helper(present, room_id, gone, choice_start):
    """The first awake, available person who began the tick in this room."""
    return min(
        (
            res.id
            for res in present.values()
            if res.kind.startswith("person_")
            and res.planned_activity not in ("sleep", "nap", "charge")
            and res.energy >= 25
            and res.hunger >= 30
            and res.fun >= 20
            and res.id not in gone
            and choice_start(res).room_id == room_id
        ),
        default=None,
    )


def _error_robot(readings, room_items, now: float):
    """The robot vacuum of this room that is in an error that wants a hand now, or None."""
    found = readings.robot_in_phase(room_items, ERROR)
    if found is None:
        return None
    age = now - found[1].last_changed.timestamp()
    return found[0] if VACUUM_HELP_DELAY <= age <= VACUUM_HELP_WINDOW else None


def help_target(tick, who, helper_for):
    if who.member.kind.startswith("person_") and not who.pinned:
        robot = _error_robot(tick.devices, who.items, tick.now)
        if robot is not None and helper_for(who.room_id) == who.member.id:
            return robot
    return None


def welcome(tick, who, seats):
    turn = who.device_turn
    if turn is None:
        return None
    member = who.member
    human = member.kind.startswith("person_")
    now, slot_base = tick.now, tick.slot_base
    if (
        tick.welcoming
        and ((human and not turn.greeted) or member.kind in PET_KINDS)
        and not family.just_arrived(member, now)
        and (tick.welcome_cast is None or member.id in tick.welcome_cast)
        and not (turn.at_event or member.refuge or turn.eating)
        and not (member.creative.goal and member.creative.goal.since_us is not None)
        and not (
            (meal := tick.previous_meals.get(member.id)) and meal.last >= slot_base - 1
        )
        and not (tick.throw and member.id == tick.throw["pet"])
    ):
        doors = tick.apartment.openings.values()
        door = next((op for op in doors if op.kind == "entry_door"), None)
        if door is None:
            door = next(
                (
                    op
                    for op in doors
                    if op.room_id == who.room_id and op.kind in ("door", "patio_door")
                ),
                None,
            )
        return Proposal(
            "welcome",
            "welcome_home" if human else "pet_welcome",
            door.room_id if door else who.room_id,
            opening_id=door.id if door else None,
            record=human,
        )
    return None


def _appliance_reaction(tick, member, room_items, seats):
    """The read-only reaction of a resident to a bound appliance in this room, if any.

    Returns (activity, item) or None. Unloading a finished machine and peeking into an
    open fridge are single-person chores of people only: the item is reserved on acceptance, and
    a second person (or a pet) just carries on. Running cycles compete with
    other ambient reactions in _resident_device_reaction.
    """
    now = tick.now
    pet = member.kind in PET_KINDS
    for item in room_items:
        if item.kind in ("fridge", WATER_PURIFIER):
            state = tick.devices.contact(f"furniture:{item.id}")
            if (
                not pet
                and state
                and 0 <= now - state.last_changed.timestamp() <= FRIDGE_PEEK_WINDOW
                and not seats.full(item, member.id)
            ):
                if item.kind == WATER_PURIFIER:
                    # The existing exclusive drink assignment reserves this seat.
                    return feelings.DRINK_ACTIVITY, item
                return PEEK_FRIDGE, item
            continue
        if item.kind not in UNLOAD_ACTIVITIES:
            continue
        phase, cycle = tick.devices.cycle(f"furniture:{item.id}", now)
        if (
            phase == DONE
            and not pet
            and not seats.full(item, member.id)
            and cycle.may_unload(member.id, now)
        ):
            return UNLOAD_ACTIVITIES[item.kind], item
    return None


def _notice_reaction(member, room_items, seats, notices):
    """The notice reaction of a resident to the objects of this room, if any.

    Returns (activity, item, step) or None. A doorbell makes every pet look up; people
    (and robots) take one reaction at a time per object, the first of them in resident-ID
    order, so a second person simply carries on. The order of the objects is the order of
    ``NOTICE_KINDS``: the doorbell, the mailbox, the calendar, the umbrella stand, the
    battery box, the panel.
    """
    if notices is None:
        return None
    pet = member.kind in PET_KINDS
    for item in sorted(
        (item for item in room_items if item.kind in NOTICE_KINDS),
        key=lambda item: (NOTICE_KINDS.index(item.kind), item.id),
    ):
        step = None
        if item.kind == DOORBELL and item.id in notices["ring"]:
            if pet:
                return PET_ALERT, item, None
            activity = ANSWER_DOOR
        elif pet:
            continue
        elif item.kind == MAILBOX and item.id in notices["mail"]:
            activity = CHECK_MAIL
        elif item.kind == WALL_CALENDAR and item.id in notices["calendar"]:
            activity, step = LOOK_CALENDAR, notices["calendar"][item.id]
        elif item.kind == UMBRELLA_STAND and item.id in notices["umbrella"]:
            activity = TAKE_UMBRELLA
        elif item.kind == BATTERY_BOX and item.id in notices["batteries"]:
            activity = CHECK_BATTERIES
        elif item.kind == SMART_PANEL and item.id in notices["panel"]:
            activity = CHECK_PANEL
        else:
            continue
        if seats.full(item, member.id):
            continue
        return activity, item, step
    return None


def _pet_vacuum_reaction(readings, member, room_items, seats, now: float):
    """What a pet does while a robot vacuum of its room cleans, as
    (activity, item, spot, tree) or None: cats and foxes keep away (a cat tree for a
    cat, a free pet bed, else the farthest corner as a spot in percent), dogs follow."""
    found = readings.robot_in_phase(room_items, CLEANING)
    if found is None:
        return None
    robot = found[0]
    if member.kind in VACUUM_CHASE_KINDS:
        if _ambient_due(robot.id, now, CHASE_VACUUM):
            return CHASE_VACUUM, robot, None, False
        return None
    if member.kind not in VACUUM_FLEE_KINDS or not _ambient_due(
        robot.id, now, FLEE_VACUUM
    ):
        return None
    places = (
        sorted(
            (item for item in room_items if item.kind == CAT_TREE),
            key=lambda item: item.id,
        )
        if member.kind == "cat"
        else []
    )
    for item in places:
        if not seats.full(item, member.id):
            return FLEE_VACUUM, item, None, True
    for item in sorted(
        (item for item in room_items if item.kind == PET_BED),
        key=lambda item: item.id,
    ):
        if not seats.full(item, member.id):
            return FLEE_VACUUM, item, None, False
    corner = max(
        VACUUM_CORNERS,
        key=lambda c: (c[0] - robot.x) ** 2 + (c[1] - robot.y) ** 2,
    )
    return FLEE_VACUUM, None, corner, False


def _member_device_reaction(readings, member, items, windows, now: float, seats):
    """The device reaction of one resident as (activity, item, window, spot, tree).

    A pet never just watches a cleaning vacuum: it flees or chases (or, asleep, ignores it).
    """
    # Only a robot vacuum object makes a pet flee or chase; any other bound vacuum is
    # watched as before.
    pet = member.kind in PET_KINDS and readings.robot_in_phase(items, CLEANING)
    if pet and (reaction := _pet_vacuum_reaction(readings, member, items, seats, now)):
        activity, item, spot, tree = reaction
        return activity, item, None, spot, tree, None
    reaction = _resident_device_reaction(
        readings, items, windows, now, skip_vacuum=bool(pet), member=member, seats=seats
    )
    return (*reaction[:3], None, False, reaction[3]) if reaction else None


def _resident_device_reaction(
    readings,
    room_items,
    room_windows,
    now,
    *,
    skip_vacuum=False,
    member=None,
    seats=None,
):
    """Rank eligible targets without changing history on snapshot reads."""
    choices = []
    pet = member and member.kind in PET_KINDS
    human = not member or member.kind.startswith("person_")
    keyed = [(item, False, f"furniture:{item.id}") for item in room_items]
    for item in room_windows:
        keyed.append((item, True, f"opening:{item.id}"))
        keyed.extend(
            (item, True, shade.key(item.id, layer))
            for layer in shade.LAYERS["double"] + ("curtain", "blinds")
        )
    for item, window, key in keyed:
        signal = readings.signal(key, item, human, now)
        if signal is None:
            continue
        entity, edge, flash, activity = signal
        if flash == "window":
            view = readings.view(room_windows, now)
            if not (view and readings.bright(now)) or (window and item not in view):
                flash = None
        if flash == "device_start" and activity in (
            "tv",
            "watch_game",
            "warm_floor",
            "warm_hands",
        ):
            # Gathering at the screen or approaching the warmth is the start pose.
            flash = activity
        if activity == "vacuum":
            flash = None
        if (
            flash == "device_start"
            and member
            and edge.observer
            and edge.observer != member.id
        ):
            continue
        if flash and (human or pet and flash != "cooking_done"):
            activity = flash
        elif activity not in ("vacuum", "watch_cover") and not _ambient_due(
            item.id, now, activity
        ):
            continue
        if not activity or (skip_vacuum and activity == "vacuum"):
            continue
        if not human:
            # Pets, the robot and Mori have no motion of their own for these.
            activity = media.stored(activity)
        if not human and activity in devices.HUMAN_ONLY:
            continue
        if not human and not pet and activity in ("watch_cover", "device_start"):
            continue
        if pet:
            activity = devices.PET_ACTION.get(activity, activity)
        limit = 1 if activity in ("cooking_done", "device_start") else 2
        if activity in SCREEN_REACTIONS:
            if (
                seats
                and seats.full(item, member.id)
                and not any(
                    i.kind in ("sofa", "armchair", "chair")
                    and not seats.full(i, member.id)
                    for i in room_items
                )
            ):
                continue
        elif (
            seats
            and activity not in ("music", "music_nod", "pet_groove", "vacuum")
            and seats.reactions.get(entity, 0) >= limit
        ):
            continue
        # Replay the pre-turn ranking throughout both slots and on preview reads.
        last, previous = readings.recent(entity)
        recent = previous if last == int(now // 110) else last
        priority = 0 if flash else 1 if activity in ("vacuum", "watch_cover") else 2
        choices.append(((priority, recent, key), activity, item, window, entity))
    if not choices:
        return None
    _, activity, item, window, entity = min(choices, key=lambda c: c[0])
    if activity == "window" and not window:
        return activity, None, room_windows[0], entity
    return (activity, None, item, entity) if window else (activity, item, None, entity)


def appliance(tick, who, seats):
    if who.device_turn and (
        result := _appliance_reaction(tick, who.member, who.items, seats)
    ):
        activity, item = result
        return Proposal("appliance", activity, who.room_id, item.id)
    return None


def notice(tick, who, seats):
    if who.device_turn and (
        result := _notice_reaction(who.member, who.items, seats, tick.notices)
    ):
        activity, item, step = result
        return Proposal("notice", activity, who.room_id, item.id, step=step)
    return None


def shared_event(tick, who, seats):
    if who.device_turn and who.device_turn.at_event:
        return Proposal("shared_event", "rest", who.room_id)
    return None


@dataclass(frozen=True, slots=True)
class Reaction:
    entity: str | None
    spot: tuple | None
    tree: bool


def ambient(tick, who, seats):
    turn = who.device_turn
    if turn is None:
        return None
    member, room_items, slot = who.member, who.items, who.slot
    human = member.kind.startswith("person_")
    now, slot_base = tick.now, tick.slot_base
    if (
        not turn.event_start
        and not turn.own_run
        and not turn.in_scene
        and not (
            human
            and tick.apartment.bindings
            and creativity.work_turn(
                tick.apartment,
                member,
                now,
                slot // 2,
                (slot_base - slot % 2) * 55,
                # A work left waiting, perhaps in the dark, must
                # not silence the devices around it.
                catch_up=False,
            )
            and any(i.kind == "desk" for i in room_items)
        )
        and not (member.creative.goal and member.creative.goal.since_us is not None)
    ):
        result = _member_device_reaction(
            tick.devices, member, room_items, turn.windows, now, seats
        )
        if result:
            activity, item, window, spot, tree, entity = result
            return Proposal(
                "device_reaction",
                activity,
                who.room_id,
                item.id if item else None,
                opening_id=window.id if window else None,
                record=Reaction(entity, spot, tree),
            )
    return None
