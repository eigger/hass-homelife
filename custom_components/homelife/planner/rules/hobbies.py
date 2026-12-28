"""Library visits, household pastimes and creative work on a free turn."""

from ... import housework, jangdok, outings
from ..const import ROBOT_VACUUM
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
    slot_base, local_day = tick.slot_base, tick.local_day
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
        elif hour in (7, 19):
            for shade in room_items:
                if shade.kind not in housework.SHADES or seats.full(shade, member.id):
                    continue
                stamp = shades.get(shade.id)
                if (
                    stamp
                    and stamp[:2] == (local_day, hour)
                    and stamp[2:] != (slot_base, member.id)
                ):
                    continue
                leisure_item = shade
                leisure_step = "open_shade" if hour == 7 else "close_shade"
                break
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
            if chore or leisure_item.kind in housework.SHADES:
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
