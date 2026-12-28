"""Errands for the household, including the second tick of a held job."""

from ... import chores, feelings, housework, jangdok
from ...appliances import RUNNING
from ...const import MOVEMENT_SECONDS, PET_KINDS
from ...routine import HUNGER_LOSS, MEAL_BELOW
from ..const import CHORES, EVENT_LEAVES, REFILL_BOWL, UNLOAD_ACTIVITIES
from ..proposal import Proposal


def rooms(tick):
    """Utility rooms first, then mixed rooms in stable order."""
    homes = {member.room_id for member in tick.present.values()}
    by_room = tick.room_items
    tanks = tick.tanks
    utility = {
        room: by_room[room]
        for room in tick.space_ids
        if room in by_room
        and room not in homes
        and all(
            item.kind in ("washer", "dryer", "plant", "dishwasher")
            for item in by_room[room]
        )
    }

    # A room with a chair as well as a washer still needs a deliberate
    # visit. Include tanks even in rooms the ordinary visit cycle skips.
    errand_rooms = dict(utility)
    for room, items in sorted(by_room.items()):
        if room not in utility and any(
            i.kind in CHORES or i.kind == "pet_bowl" or i.id in tanks for i in items
        ):
            errand_rooms[room] = items
    return utility, errand_rooms


def comfortable_job(tick, member, room):
    for readings, band in (
        (tick.temp_readings, feelings.comfort_band),
        (tick.humidity_readings, feelings.humidity_band),
    ):
        reading = readings.get(room)
        if feelings.reading_weight(reading):
            low, high = band(member.preferences)
            if not low <= reading.value <= high:
                return False
    return True


def home_room(
    tick,
    member,
    current_room_id,
    utility,
    *,
    air_refuge,
    refuge_ended,
    reaction,
    pinned,
):
    if (
        current_room_id in utility
        and not air_refuge
        and not (member.refuge or refuge_ended or reaction or pinned)
        and member.room_id in tick.space_ids
        and comfortable_job(tick, member, member.room_id)
    ):
        return member.room_id
    return current_room_id


def wanted_in(tick, who, rooms, items_of, look):
    """Preview a household run before asking about hobbies."""
    run = tick.previous_runs.get(who)
    for room in rooms:
        items = items_of[room]
        if housework.choose(tick.apartment, items, look, who, tick.slot_base, run):
            return room
    return None


def refill_job(free, slot, bowls, who):
    refill = {
        i.id for i in free if i.kind == "pet_bowl" and bowls.bowl_wants_food(i, who)
    }
    if slot // 2 % 2 == 0:
        for item in free:
            if item.id in refill:
                return REFILL_BOWL, item
    return None


def _chore_options(
    items, free, member, log, slot, day, *, running, real_pots, taken, washed
):
    """Return a held chore, all chore furniture and jobs available to start.

    Items may span rooms. Keep each dishwasher's effect local to its kitchen,
    even when occupied. A claim outranks a new job, but never a real machine
    or a plant that has since acquired a sensor. The caller supplies free
    places and decides whether the resident has time for a new chore.
    """
    if member.kind in PET_KINDS:
        return None, [], []
    dishwashers = {i.room_id for i in items if i.kind == "dishwasher"}
    tasks, available = [], []
    held = None
    for item in free:
        activity = CHORES.get(item.kind)
        if not activity or item.id in real_pots or (washed and activity == "bathe"):
            continue
        paced = log is not None and activity in chores.PACED
        if (
            paced
            and item.id not in running
            and log.holds(activity, item.id, member.id, slot)
        ):
            held = (activity, item)
        if item.kind == "kitchen_counter" and item.room_id in dishwashers:
            continue
        tasks.append(item)
        if not paced or (
            # Do not begin a two-tick chore on the last tick before a meal.
            member.hunger - HUNGER_LOSS * MOVEMENT_SECONDS / 3600 >= MEAL_BELOW
            and item.id not in running
            and chores.key_of(activity, item.id) not in taken
            and log.open(activity, item.id, slot, day)
        ):
            available.append(item)
    return held, tasks, available


def _supply_job(free, slot, bowls, who, tanks):
    """A low bowl on its turn, otherwise a tank in its maintenance window."""
    if job := refill_job(free, slot, bowls, who):
        return job
    for item in free:
        if item.id in tanks:
            return tanks[item.id], item
    return None


def under_way(tick, member):
    return tick.furniture.get(tick.chore_log.under_way(member.id, tick.slot_base))


def visit(
    tick,
    member,
    seats,
    current_room_id,
    errand_rooms,
    chore_item,
    bath_job,
    *,
    start,
    slot,
    hour,
    routine,
    at_event,
    pinned,
    reaction,
    urgent,
    hygiene_due,
    refuge_ended,
    machine,
    event_start,
    event_rooms,
    air_refuge,
    taken,
    washed,
    bowls,
):
    """Return the held or chosen item, job proposal and any visit destination.

    Keeping an item can block a free turn even when a visit is impossible.
    """
    slot_base, local_day = tick.slot_base, tick.local_day
    real_pots, tanks = tick.real_pots, tick.tanks
    chore_log = tick.chore_log
    job = None
    sheltering = bool(air_refuge or (member.refuge and not refuge_ended))
    if (
        (routine == "rest" or (routine == "play" and chore_item))
        and member.kind not in PET_KINDS
        and not (
            at_event
            or start.napping
            or pinned
            or reaction
            or urgent
            or (hygiene_due and not chore_item)
            or (refuge_ended and not chore_item)
        )
        and start.at_ease
    ):
        if (
            errand_rooms
            and not (machine or event_start)
            # Nobody gets up straight into a chore.
            and (chore_item or not start.slept)
        ):
            # Where they are living just now, sheltering or not.
            base = current_room_id if sheltering else member.room_id
            for room, items in errand_rooms.items():
                if chore_item and room != chore_item.room_id:
                    continue
                if room != base and not (
                    not sheltering
                    # What is begun is finished, however their room is.
                    and (
                        chore_item
                        or (9 <= hour < 18 and comfortable_job(tick, member, base))
                    )
                    and comfortable_job(tick, member, room)
                ):
                    continue
                if chore_item and bath_job and chore_item is bath_job[1]:
                    job = bath_job
                    break
                free = [i for i in items if not seats.full(i, member.id)]
                held, _, due = _chore_options(
                    items,
                    free,
                    member,
                    chore_log,
                    slot_base,
                    local_day,
                    running={
                        i.id
                        for i in items
                        if i.kind in UNLOAD_ACTIVITIES
                        and tick.devices.cycle(f"furniture:{i.id}", tick.now)[0]
                        in (RUNNING, "paused")
                    },
                    real_pots=real_pots,
                    taken=taken,
                    washed=washed,
                )
                # A linked plant or a running washer invalidates its
                # turn. A replacement needs a fresh start of its own.
                if chore_item and not held:
                    chore_item = None
                    break
                job = held or _supply_job(
                    free,
                    slot,
                    bowls,
                    member.id,
                    tanks,
                )
                if not job and due:
                    job = CHORES[due[0].kind], due[0]
                if job:
                    chore_item = job[1]
                    break
    else:
        chore_item = None
    if (
        chore_item
        and chore_item.id not in real_pots
        and chore_item.room_id in tick.apartment.indoor_spaces()
        and (not sheltering or current_room_id == chore_item.room_id)
        and (not event_start or chore_item.room_id in event_rooms)
    ):
        destination = chore_item.room_id
    else:
        destination = None
    proposal = (
        Proposal("leisure", job[0], job[1].room_id, job[1].id, leisure=True)
        if job
        else None
    )
    return chore_item, proposal, destination


def claim(leisure_pick, activity, furniture_id):
    # A real appliance's reaction shares a name with a chore but is not one.
    if leisure_pick and activity in chores.PACED and furniture_id:
        return chores.key_of(activity, furniture_id)
    return None


# What somebody in the middle of something with a friend was planned to do.
SHARED_PLANS = ("shared_game", "shared_meal", "drink")


def tank(member, seats, room_id, activity, target_item):
    """A humidifier has room for only one person."""
    if seats.full(target_item, member.id):
        activity, target_item = "rest", None
    return Proposal("tank", activity, room_id, target_item.id if target_item else None)


def jar_to_cover(tick, who, room_id, seats, lids):
    """An open jar this person can put the lid on now, one of this room first."""
    if tick.airing:
        return None
    rule = jangdok.covered_by if tick.settled else jangdok.to_cover
    return min(
        (
            item
            for item in tick.apartment.indoor_furniture()
            if item.kind == jangdok.JARS
            and item.room_id in tick.apartment.spaces
            and rule(lids.get(item.id), tick.slot_base, tick.lid_day, who)
            and not seats.full(item, who)
        ),
        key=lambda item: (item.room_id != room_id, item.id),
        default=None,
    )


def cover(
    tick,
    who,
    seats,
    *,
    room_id,
    lids,
    reason,
    activity,
    leisure_step,
    event_start,
    coping,
    refuge_ended,
):
    """Only an uncommitted leisure candidate can give way to a lid."""
    member = who.member
    human = member.kind.startswith("person_")
    slot_base = tick.slot_base
    meal_before = tick.previous_meals.get(member.id)
    if (
        human
        and reason in ("leisure", "keep_choice")
        # The lid can wait until a chore is finished.
        and activity in EVENT_LEAVES - chores.PACED
        and leisure_step is None
        and not event_start
        and not (who.pinned or who.reaction or coping or who.climate_axis)
        and not (member.refuge or refuge_ended)
        and not (who.urgent_sleep or who.urgent_food or who.urgent_fun)
        and member.planned_activity not in SHARED_PLANS
        and not (meal_before and meal_before.last == slot_base - 1)
        and not (member.creative.goal and member.creative.goal.since_us is not None)
        and (cover_jar := jar_to_cover(tick, member.id, room_id, seats, lids))
    ):
        return Proposal(
            "jars", "rest", cover_jar.room_id, cover_jar.id, step=jangdok.COVER
        )
    return None
