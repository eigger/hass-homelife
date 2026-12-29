"""Library visits, household pastimes and creative work on a free turn."""

from dataclasses import dataclass
from typing import Any

from ... import creativity, housework, jangdok, outings, shade
from ...const import PET_KINDS
from ..const import ROBOT_VACUUM, RUG_KINDS
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick

# When in a 53-tick cycle a person uses each object, and what they do. Objects may share
# their ticks, but only all of them: then a run is never cut in two by the other one, and
# in a room that has both they take turns, one cycle each (``_occasional_leisure``). An
# object that is closed at times (the telescope, the freezer) shares with nobody.
HUMAN_LEISURE_SCHEDULE = {
    "dumbbells": {8: "lift", 9: "lift", 10: "rest"},
    "treadmill": {1: "walk", 2: "run", 3: "walk", 4: "rest"},
    "exercise_mat": {17: "stretch", 18: "yoga", 19: "rest"},
    "shoe_cabinet": {25: "shoes", 26: "shoes"},
    "trash_bin": {34: "bag", 35: "bag"},
    "piano": {12: "piano", 13: "piano"},
    "guitar": {21: "guitar", 22: "guitar"},
    "easel": {28: "paint", 29: "paint", 30: "admire"},
    "aquarium": {37: "fish", 38: "feed_fish", 39: "clean_tank"},
    "planter_box": {48: "sow", 49: "water", 50: "harvest"},
    "turntable": {43: "music", 44: "music", 45: "music"},
    "comic_shelf": {23: "comic", 24: "comic_laugh"},
    "sewing_machine": {40: "cut_cloth", 41: "sew", 42: "show_sewing"},
    "telescope": {51: "focus_scope", 52: "stargaze", 0: "point_star"},
    "camera": {5: "frame_shot", 6: "take_photo", 7: "check_photo"},
    "headphone_stand": {
        31: "headphones_pick",
        32: "headphones",
        33: "headphones_groove",
    },
    "ice_cream_freezer": {15: "pick_ice_cream", 16: "ice_cream"},
    "blender": {46: "blend", 47: "juice"},
    "food_waste_bin": {11: "scrape_plate", 36: "scrape_plate"},
    "ironing_board": {40: "lay_shirt", 41: "iron", 42: "show_shirt"},
    "cleaning_cabinet": {28: "take_cloth", 29: "wipe", 30: "return_cloth"},
    "storage_box": {34: "search_box", 35: "found_item"},
    ROBOT_VACUUM: {25: "take_dustbin", 26: "empty_dustbin"},
    "litter_box": {20: "scoop_litter"},
    jangdok.JARS: {jangdok.PHASE: jangdok.CHECK},
}
EXERCISE_KINDS = ("dumbbells", "exercise_mat", "treadmill")
# Steps that settle as rest. Every other step of the schedule settles as play.
RESTFUL_STEPS = frozenset(
    (
        "rest",
        "shoes",
        "bag",
        "scrape_plate",
        *HUMAN_LEISURE_SCHEDULE["ironing_board"].values(),
        *HUMAN_LEISURE_SCHEDULE["cleaning_cabinet"].values(),
        *HUMAN_LEISURE_SCHEDULE["storage_box"].values(),
        *HUMAN_LEISURE_SCHEDULE[ROBOT_VACUUM].values(),
        *HUMAN_LEISURE_SCHEDULE["litter_box"].values(),
        jangdok.CHECK,
    )
)
# Steps done at another piece of the room while one is free, else at the object itself.
WIPE_KINDS = ("table", "side_table", "console", "dresser")
STEP_PLACES = {"wipe": WIPE_KINDS, "empty_dustbin": ("trash_bin",)}
# Objects that lend something out for such a step. They stay reserved until the run ends,
# and a later step is only taken by whoever took the one before it.
LENDING_KINDS = tuple(
    kind
    for kind, steps in HUMAN_LEISURE_SCHEDULE.items()
    if STEP_PLACES.keys() & set(steps.values())
)
# Ticks ahead in which a hobby keeps somebody from lying down for a nap: about as
# long as a nap takes, as nothing new interrupts one.
HOBBY_SOON = 28


def _occasional_leisure(
    items, seats, member, slot, schedule, *, closed=(), busy=(), errand=None
):
    """Choose where to go, the scheduled leisure step there and the object it belongs to.

    Objects of the room that share this tick take turns, one cycle each. Whose turn it
    is depends on what stands in the room, not on who is using it, so it holds for a
    whole run; an object in use is not replaced by the other one. ``closed`` holds kinds
    and IDs that cannot be used now, ``busy`` the IDs of furniture somebody is at, and
    ``errand`` the member's step of the tick before at an object that lends things out.
    """
    cycle, phase = divmod(slot + sum(ord(ch) for ch in member.id), 53)
    here = {item.kind for item in items}
    kinds = [
        kind for kind, steps in schedule.items() if phase in steps and kind in here
    ]
    if not kinds:
        return None, None, None
    kind = kinds[cycle % len(kinds)]
    if kind in closed:
        return None, None, None

    def free(*wanted):
        return [
            i
            for i in items
            if i.kind in wanted and i.id not in closed and not seats.full(i, member.id)
        ]

    options = free(kind)
    step = schedule[kind][phase]
    if kind in LENDING_KINDS and (before := schedule[kind].get(phase - 1)):
        options = [
            i
            for i in options
            if errand and (errand["source"], errand["step"]) == (i.id, before)
        ]
    if not options:
        return None, None, None
    item = options[0]
    places = sorted(
        (i for i in free(*STEP_PLACES.get(step, ())) if i.id not in busy),
        key=lambda place: place.id,
    )
    turn = cycle // len(kinds)
    return (places[turn % len(places)] if places else item), step, item


def reading_room(tick, member, seats, rooms, routine):
    """A free reading seat in a lit room first, then in visit order."""
    if routine == "rest" and outings.has_book(member, tick.now):
        return next(
            (
                room
                for room in sorted(rooms, key=lambda room: room not in tick.lit_rooms)
                if any(
                    i.kind in outings.READING_SEATS
                    and i.room_id == room
                    and not seats.full(i, member.id)
                    for i in tick.apartment.furniture.values()
                )
            ),
            None,
        )
    return None


def library_book(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    member, room_items = who.member, who.items
    if (
        not who.has_pick
        and who.routine == "rest"
        and outings.has_book(member, tick.now)
    ):
        target_item = next(
            (
                i
                for kind in outings.READING_SEATS
                for i in room_items
                if i.kind == kind and not seats.full(i, member.id)
            ),
            None,
        )

        return Proposal(
            "library_book", "read", who.room_id, target_item.id if target_item else None
        )
    return None


def wanted_in(tick, member, rooms, items_of, look, hour, closed_now, result, errands):
    slot_base, who = tick.slot_base, member.id
    for room in rooms:
        if _occasional_leisure(
            items_of[room],
            look,
            member,
            slot_base,
            HUMAN_LEISURE_SCHEDULE,
            closed=closed_now(items_of[room], room, hour),
            busy={view["furniture_id"] for view in result},
            errand=errands.get(who),
        )[0]:
            return room

    return None


def hobby_soon(tick, member, rooms, hour, look, items_of, closed_now) -> bool:
    """Whether one of a person's hobbies comes up in the next few minutes."""
    slot_base = tick.slot_base
    for room in rooms:
        items = items_of(room)
        closed = closed_now(items, room, hour)
        if any(
            _occasional_leisure(
                items,
                look,
                member,
                slot_base + ahead,
                HUMAN_LEISURE_SCHEDULE,
                closed=closed,
            )[0]
            for ahead in range(1, HOBBY_SOON)
        ):
            return True
    return False


def pastime(
    tick: Tick,
    who: Who,
    seats: SeatsView,
    *,
    activity,
    leisure_pick,
    coping,
    previous_runs,
    event_rooms,
    event_guests,
    event_wait,
    hour,
    shades,
    closed_now,
    result,
    errands,
    seed,
) -> Proposal | None:
    member, room_items, current_room_id = who.member, who.items, who.room_id
    slot_base = tick.slot_base
    leisure_source = None
    if (
        member.kind.startswith("person_")
        and leisure_pick
        and activity in ("play", "rest", "sit", "sweep", "laundry")
        and not (who.pinned or who.reaction or coping or who.climate_axis)
        and not (who.urgent_sleep or who.urgent_food or who.urgent_fun)
    ):
        chore = housework.choose(
            tick.apartment,
            room_items,
            seats,
            member.id,
            slot_base,
            previous_runs.get(member.id),
        )
        leisure_item = None
        make_room = current_room_id in event_rooms or member.id in event_guests
        if (
            chore
            and make_room
            and chore[2].start == slot_base
            and len(chore[2].steps) > event_wait
        ):
            chore = None
        if chore:
            leisure_item, leisure_step, _ = chore
        elif hour in (shade.OPEN_HOUR, shade.CLOSE_HOUR) and (
            window := _window_to_draw(tick, who, hour, shades, result)
        ):
            return Proposal(
                "housework",
                "rest",
                current_room_id,
                opening_id=window.id,
                step="open_shade" if hour == shade.OPEN_HOUR else "close_shade",
                record=(None, None),
                leisure=True,
            )
        if leisure_item is None and activity != "laundry":
            closed = closed_now(room_items, current_room_id, hour)
            leisure_item, leisure_step, leisure_source = _occasional_leisure(
                room_items,
                seats,
                member,
                slot_base,
                HUMAN_LEISURE_SCHEDULE,
                closed=closed,
                busy={view["furniture_id"] for view in result},
                errand=errands.get(member.id),
            )
            if (
                make_room
                and leisure_source
                and all(
                    (slot_base + seed + n) % 53
                    in HUMAN_LEISURE_SCHEDULE[leisure_source.kind]
                    for n in range(event_wait + 1)
                )
            ):
                leisure_item = leisure_step = leisure_source = None
        if leisure_item is not None:
            activity = "rest" if leisure_step in RESTFUL_STEPS else "play"
            if chore:
                activity = "rest"

            return Proposal(
                "housework",
                activity,
                current_room_id,
                leisure_item.id,
                step=leisure_step,
                record=(chore, leisure_source),
                leisure=True,
            )
    return None


def _window_to_draw(tick, who, hour, shades, result):
    """A window of the room with an unlinked layer this resident may draw now.

    One resident to a window, once each morning and evening; a linked layer is a
    device and nobody touches it.
    """
    home = tick.apartment
    taken = {view["opening_id"] for view in result}
    for opening in sorted(home.openings.values(), key=lambda item: item.id):
        if opening.room_id != who.room_id or opening.id in taken:
            continue
        layers = home.shade_layers(opening.id)
        if all(shade.key(opening.id, layer) in home.bindings for layer in layers):
            continue
        stamp = shades.get(opening.id)
        if (
            stamp
            and stamp[:2] == (tick.local_day, hour)
            and stamp[2:] != (tick.slot_base, who.member.id)
        ):
            continue
        return opening
    return None


def project_places(home, rooms, room_id, room_items, member):
    """Desks of this room, then planters and stoves here before other rooms.

    A writing or a picture already under way is also worth walking to a desk
    in another room for, or it would wait until its owner happened to be
    there. A new one is still only begun at a desk in the resident's room.
    """
    desks = [i for i in room_items if i.kind == "desk"]
    goal = member.creative.goal
    resumed = goal is not None and goal.field in creativity.DESK
    wanted = {
        kind
        for task in creativity.TASKS.values()
        if task.field not in creativity.DESK or resumed
        for kind in task.furniture
    }
    others = sorted(
        (
            i
            for i in home.indoor_furniture()
            if i.kind in wanted and i not in desks and i.room_id in rooms
            if i.room_id == room_id or not member.refuge
        ),
        key=lambda i: (i.room_id != room_id, i.room_id, i.id),
    )
    return desks + others


def coding(tick, who, seats, item, sightings, windows):
    if not item or item.kind != "computer" or seats.full(item, who.member.id):
        return None
    goal = creativity.computer_goal(
        who.member,
        tick.now,
        who.slot // 2,
        sightings,
        tick.weather if windows else None,
    )
    if goal:
        return Proposal(
            "creative_project",
            "create",
            item.room_id,
            item.id,
            record=Work(goal, False, None, False),
        )
    return None


def creative_turn(who, activity, target_item, leisure_pick, event_start, leisure_step):
    return (
        leisure_pick
        and not event_start
        and not who.urgent_fun
        and leisure_step is None
        and (
            activity == "computer"
            or activity in ("read", "rest", "window", "sit")
            or (activity == "play" and target_item is None)
        )
    )


def recital(tick, who, seats, places, usable):
    member, now, slot, slot_base = who.member, tick.now, who.slot, tick.slot_base
    if song := creativity.recital_due(
        member, now, slot // 2, (slot_base - slot % 2) * 55
    ):
        free = [
            i
            for i in places()
            if i.kind in creativity.INSTRUMENTS
            and not seats.full(i, member.id)
            and usable(i.room_id)
        ]
        spot = next((i for i in free if i.id == song["spot"]), None)
        if spot or (free):
            spot = spot or free[0]

            return Proposal("recital", "create", spot.room_id, spot.id, record=song)
    return None


@dataclass(frozen=True, slots=True)
class Work:
    drawn: Any
    start_outdoors: bool
    pause: str | None
    leave_refuge: bool


def project(
    tick,
    who,
    seats,
    *,
    places,
    left_desks,
    usable,
    garden_open,
    season,
    windows,
    completed,
    activity,
    target_item,
):
    member, current_room_id = who.member, who.room_id
    now, slot, slot_base = tick.now, who.slot, tick.slot_base
    goal = member.creative.goal
    if goal and goal.field == "coding":
        return None
    pause = drawn = None
    start_outdoors = False
    if completed == slot // 2 or not creativity.work_turn(
        tick.apartment, member, now, slot // 2, (slot_base - slot % 2) * 55
    ):
        return None
    places = places() + left_desks
    if not goal:
        # Only places that can really be used now are drawn from, so
        # a dark kitchen never holds back a lit desk.
        drawn = creativity.draw(
            tick.apartment,
            member,
            now,
            places={
                i.kind
                for i in places
                if not seats.full(i, member.id) and usable(i.room_id)
            }
            # A garden in the yard is chosen here and worked on there.
            | ({"planter_box"} if garden_open else set()),
            season=season,
            weather=tick.weather if windows else None,
        )
        if drawn and creativity.outdoors(tick.apartment, drawn.kind):
            goal = drawn
            start_outdoors = True
    project = goal or drawn
    kinds = creativity.TASKS[project.kind].furniture if project else ("desk",)
    desks = [i for i in places if i.kind in kinds]
    free = [i for i in desks if not seats.full(i, member.id)]
    desk = next((i for i in free if goal and i.id == goal.desk), None)
    spot = desk
    if not desk or not usable(desk.room_id):
        # A second stove in a lit room is as good as the goal's own.
        spot = next(
            (i for i in free if usable(i.room_id)),
            desk or (free[0] if free else None),
        )
    # A workplace in another room is dark only if a free spot there
    # is; with none free it is busy, whatever this room is like.
    dark = (
        not usable(spot.room_id)
        if spot
        else not (project and desks) and not usable(current_room_id)
    )
    waiting = (
        not desks
        and project is not None
        and creativity.outdoors(tick.apartment, project.kind)
    )
    if waiting:
        # No lamp indoors would help it.
        pause = "yard"
    elif dark:
        pause = "dark"
    elif not spot:
        if desks:
            pause = "busy" if kinds == ("desk",) else "busy_place"
        elif project:
            pause = creativity.missing_reason(project.kind)
        else:
            pause = "missing_desk"
    else:
        return Proposal(
            "creative_project",
            "create",
            spot.room_id,
            spot.id,
            record=Work(drawn, start_outdoors, None, spot in left_desks),
        )
    return Proposal(
        "creative_project",
        activity,
        current_room_id,
        target_item.id if target_item else None,
        record=Work(drawn, start_outdoors, pause, False),
    )


def interest(
    tick,
    who,
    seats,
    *,
    leisure_pick,
    leisure_step,
    cat_prop_step,
    care_step,
    tree_turn,
    ball_role,
    activity,
    target_item,
    coping,
    room_windows,
    interests,
):
    member, room_items = who.member, who.items
    if (
        leisure_pick
        and leisure_step is None
        and cat_prop_step is None
        and care_step is None
        and tree_turn is None
        and ball_role is None
        and activity in ("rest", "sit", "window", "play")
        and (activity != "play" or target_item is None or target_item.kind in RUG_KINDS)
        and not (who.urgent_sleep or who.urgent_food or who.urgent_fun)
        and not (who.pinned or who.reaction or coping or who.climate_axis)
    ):
        for interest in interests:
            if interest.kind == "bird":
                win = tick.apartment.openings.get(interest.target)
                if win not in room_windows or not tick.devices.view([win], tick.now):
                    continue
                return Proposal(
                    "interest",
                    "window",
                    who.room_id,
                    opening_id=win.id,
                    record=interest,
                )
            else:
                display = tick.apartment.furniture.get(interest.target)
                if (
                    member.kind in PET_KINDS
                    or display not in room_items
                    or seats.full(display, member.id)
                ):
                    continue
                return Proposal(
                    "interest", "admire", who.room_id, display.id, record=interest
                )

    return None
