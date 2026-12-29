"""What a plan leaves behind: every record the planner keeps between ticks.

Nothing here decides. The records a resident later in the same plan reads are written
as soon as the one before them is planned; the rest once the plan is settled.
"""

from dataclasses import replace

from .. import activity as pacing
from .. import chores, meals
from .const import BATH_TICKS, BED_GAP, BOWL_LOW, TOILET_PERIOD, WASH_SPREAD


def kept(home, name: str) -> dict:
    """The record ``name`` of the home, empty on its first use."""
    record = getattr(home, name, None)
    if record is None:
        record = {}
        setattr(home, name, record)
    return record


def washes(home, washbasins) -> dict:
    """The wash record; without a basin there is nothing to go on with."""
    if not washbasins:
        home._wash_state = {}
    return kept(home, "_wash_state")


def _before(entry: dict | None) -> dict | None:
    """A record as it stood, without the one it replaced itself."""
    return {k: v for k, v in entry.items() if k != "prev"} if entry else None


# Written as each resident is planned.


def warm_bath(home, who: str, turn) -> None:
    home._warm_baths[who] = turn


def bath(home, who: str, day: int, slot: int, tub_id: str | None) -> None:
    home._baths[who] = (day, slot, tub_id)


def shower(log: dict, who: str, *, slot: int, booth: str, step: str, day, warm) -> None:
    log[who] = {
        "slot": slot,
        "booth": booth,
        "step": step,
        "day": day,
        # The extra one of warm water, up to its towel.
        "warm": warm,
    }


def toilet(log: dict, who: str, *, slot: int, step: str, toilet_id, cycle) -> None:
    log[who] = {
        "slot": slot,
        "step": step,
        "toilet": toilet_id,
        "cycle": cycle,
        "done": step != "use",
    }


def tree(log: dict, who: str, *, tree_id: str, step: str, slot: int, before) -> None:
    """A cat's step on a tree; the first of a slot stands."""
    written = log.get(who)
    if written is None or written["slot"] != slot:
        log[who] = {
            "tree": tree_id,
            "step": step,
            "slot": slot,
            "prev": _before(before),
        }


def wash(state: dict, who: str, *, window, step: int, basin: str, slot, done) -> None:
    state[who] = {
        "window": window,
        "step": step,
        "basin": basin,
        "slot": slot,
        "done": done,
    }


def errand(log: dict, who: str, *, source: str, step: str, slot: int, before) -> None:
    """A step with something lent; the first of a slot stands."""
    written = log.get(who)
    if written is None or written["slot"] != slot:
        log[who] = {
            "source": source,
            "step": step,
            "slot": slot,
            "prev": before and {**before, "prev": None},
        }


def sleep(log: dict, who: str, *, slot: int, lying: str | None, before) -> None:
    """Where somebody lies now and lay before; nothing to keep drops the record."""
    if lying or before:
        log[who] = {
            "slot": slot,
            "item": lying,
            "prev": before.id if before else None,
        }
    else:
        log.pop(who, None)


# Written once everybody is planned.


def residents(
    home,
    tick,
    *,
    cooking: dict,
    meal_turns: dict,
    runs: dict,
    shades: dict,
    lids: dict,
    toilet_log: dict,
    shower_log: dict,
    wash_state: dict,
    ball_pets: dict,
    ball_frozen: bool,
) -> None:
    """What the residents' own plans leave, before anything they do together."""
    _meals(home, tick, cooking, meal_turns)
    home._housework = runs
    _furniture_marks(home, shades, lids)
    _toilets(home, tick, toilet_log)
    _baths(home, tick)
    _showers(home, tick, shower_log)
    _washes(home, tick, wash_state)
    _balls(home, tick, ball_pets, ball_frozen)


def _meals(home, tick, cooking: dict, meal_turns: dict) -> None:
    # An interrupted meal waits for its resident a little while.
    slot = tick.slot_base
    for who, meal in tick.previous_meals.items():
        if (
            who not in cooking
            and (member := home.apartment.residents.get(who))
            and meal.last <= slot
            and meals.under_way(meal, slot, member.hunger, False)
        ):
            cooking[who] = meal
    home._cooking = cooking
    for who in [w for w in meal_turns if w not in home.apartment.residents]:
        del meal_turns[who]


def serving(cooking: dict, who: str, meal, *, dish, kimchi):
    """The meal once its dish is taken."""
    meal = cooking[who] = replace(meal, taken=True, dish=dish, kimchi=kimchi)
    return meal


def _furniture_marks(home, shades: dict, lids: dict) -> None:
    furniture = home.apartment.furniture
    home._shades = {
        key: stamp for key, stamp in shades.items() if key in home.apartment.openings
    }
    home._lids = {key: lid for key, lid in lids.items() if key in furniture}


def _toilets(home, tick, toilet_log: dict) -> None:
    home._toilet_slot = tick.slot_base
    for who in list(toilet_log):
        record = toilet_log[who]
        clock = tick.slot_base + WASH_SPREAD * sum(ord(ch) for ch in who)
        if (
            who not in home.apartment.residents
            or record["cycle"] < clock // TOILET_PERIOD - 1
            or (not record["done"] and record["toilet"] not in home.apartment.furniture)
        ):
            del toilet_log[who]


def _baths(home, tick) -> None:
    home._baths = {
        who: bath
        for who, bath in home._baths.items()
        if who in home.apartment.residents
        # One that began before midnight stays until it is over.
        and (bath[0] == tick.local_day or 0 <= tick.slot_base - bath[1] < BATH_TICKS)
    }


def _showers(home, tick, shower_log: dict) -> None:
    home._shower_slot = tick.slot_base
    for who in list(shower_log):
        entry = shower_log[who]
        if (
            who not in home.apartment.residents
            or (
                entry["booth"] not in home.apartment.furniture
                and not (entry["step"] == "dry" and entry["day"] == tick.local_day)
            )
            or (
                entry["slot"] < tick.slot_base - 16
                and (entry["step"] != "dry" or entry["day"] != tick.local_day)
            )
        ):
            del shower_log[who]


def _washes(home, tick, wash_state: dict) -> None:
    if tick.washbasins:
        home._wash_slot = tick.slot_base
        for who in [key for key in wash_state if key not in home.apartment.residents]:
            del wash_state[who]
    else:
        home._wash_slot = None


def _balls(home, tick, ball_pets: dict, ball_frozen: bool) -> None:
    if tick.balls and not ball_frozen:
        home._ball_log = {
            "slot": tick.slot_base,
            "pairs": {
                pet_id: {
                    "step": entry["step"],
                    "person": entry["person"],
                    "ball": entry["ball"],
                }
                for pet_id, entry in ball_pets.items()
            },
        }
    elif not tick.balls:
        home._ball_log = None


def bowl_entry(bowl_log: dict, bowl_id: str, slot: int) -> dict:
    """Who has eaten and poured at a bowl in this slot."""
    entry = bowl_log.get(bowl_id)
    if entry and entry["slot"] == slot:
        return entry
    return {"slot": slot, "eaters": set(), "refiller": None}


def plan(
    home,
    tick,
    result: list,
    *,
    chored: set,
    bowl_log: dict,
    bowl_meals: dict,
    pours: dict,
    levels: dict,
    bed_log: dict,
    bed_seen: dict,
    bed_updates: dict,
    tree_log: dict,
    errand_log: dict,
    targets: dict,
    picks: dict,
    decisions,
    urgent: set,
) -> None:
    """What the settled plan leaves."""
    _chores(home, tick, result, chored)
    _bowls(home, tick, bowl_log, bowl_meals, pours, levels)
    _beds(home, tick, result, bed_log, bed_seen, bed_updates)
    _trees(home, tick, tree_log)
    _errands(home, tick, errand_log)
    _devices(home, tick, result, targets)
    _coffee(home, tick, result)
    _activity(home, tick, result, picks, decisions, urgent)


def _chores(home, tick, result: list, chored: set) -> None:
    finished = home._chore_log.commit(
        [
            view
            for view in result
            if view["activity"] not in chores.PACED or view["id"] in chored
        ],
        tick.slot_base,
        tick.local_day,
        home.apartment.residents,
        home.apartment.furniture,
    )
    # That something was done is worth saving. When somebody linked to a real
    # person did it is not told by a save either: it rides the next one.
    if finished - home.family_links.keys():
        home._world_dirty = True


def _bowls(home, tick, bowl_log, bowl_meals, pours, levels) -> None:
    for bowl_id in bowl_meals.keys() | pours.keys():
        entry = bowl_entry(bowl_log, bowl_id, tick.slot_base)
        entry["eaters"] = entry["eaters"] | bowl_meals.get(bowl_id, set())
        entry["refiller"] = pours.get(bowl_id, entry["refiller"])
        bowl_log[bowl_id] = entry
    for bowl_id in [key for key in bowl_log if key not in tick.bowl_items]:
        del bowl_log[bowl_id]
    for bowl_id, level in levels.items():
        before = home.apartment.bowl_level(bowl_id)
        if level != before:
            home.apartment.set_bowl_level(bowl_id, level)
            # A bite is not worth a write: the level rides the next save.
            # A pour, an empty bowl and crossing the refill line are.
            if (
                bowl_id in pours
                or level == 0
                or (before > BOWL_LOW) != (level > BOWL_LOW)
            ):
                home._world_dirty = True


def _beds(home, tick, result, bed_log, bed_seen, bed_updates) -> None:
    slot = tick.slot_base
    # The first plan tick of a slot that records something freezes it.
    for pet_id, record in bed_updates.items():
        written = bed_log.get(pet_id)
        if record is not None and (written is None or written["last"] != slot):
            bed_log[pet_id] = record
    for view in result:
        if view.get("pet_bed_step") in ("circle", "curl"):
            bed_seen[view["id"]] = slot
        elif bed_seen.get(view["id"]) == slot:
            del bed_seen[view["id"]]
    for pet_id in [p for p in bed_seen if p not in home.apartment.residents]:
        del bed_seen[pet_id]
    for pet_id in [
        key
        for key, entry in bed_log.items()
        if key not in home.apartment.residents
        or entry["bed"] not in tick.pet_beds
        or entry["last"] < slot - BED_GAP
        or (entry["state"] == "stretch" and entry["last"] < slot)
    ]:
        del bed_log[pet_id]


def _trees(home, tick, tree_log: dict) -> None:
    for cat_id in [
        key
        for key, entry in tree_log.items()
        if key not in home.apartment.residents
        or entry["tree"] not in tick.trees
        or entry["slot"] < tick.slot_base - 1
    ]:
        del tree_log[cat_id]


def _errands(home, tick, errand_log: dict) -> None:
    for who in [
        key
        for key, entry in errand_log.items()
        if key not in home.apartment.residents or entry["slot"] < tick.slot_base - 1
    ]:
        del errand_log[who]


def _devices(home, tick, result: list, targets: dict) -> None:
    home._device_positions = {
        v["id"]: (v["current_room_id"], v["x"], v["y"]) for v in result
    }
    turn = int(tick.now // 110)
    for view in result:
        if target := targets.get(view["id"]):
            entity, act = target
            last = home._device_recent.get(entity, (-1, -1))[0]
            if last != turn and view["activity"] in (act, "dance_together"):
                home._device_recent[entity] = (turn, last)


def _coffee(home, tick, result: list) -> None:
    # Keep the brew through the sip slot so reads can replay it,
    # even after the cup moved to a seat. Replace same-slot replans.
    home._coffee_brews = {
        who: brew
        for who, brew in home._coffee_brews.items()
        if who in tick.present and brew[0] == tick.slot_base - 1
    }
    for view in result:
        if view["activity"] == "coffee" and view["coffee_stage"] == "brew":
            home._coffee_brews[view["id"]] = (
                tick.slot_base,
                view["furniture_id"],
                view["current_room_id"],
            )


def _activity(home, tick, result, picks, decisions, urgent) -> None:
    now = tick.now
    home._keep_choices(picks, result, now, (tick.temp_readings, tick.humidity_readings))
    home._activity_before = tick.activity_before
    home._activity_input = (now, tick.turns, tick.seat_input)
    home._activity_turns = pacing.commit(tick.turns, result, now, decisions)
    # Remember the final seats for the next turn.
    home._seat_memory = {
        view["id"]: (view["furniture_id"], view["seat_index"])
        for view in result
        if view["seat_index"] is not None
    }
    home._urgent = urgent


def comfort(home, member, record) -> None:
    """Apply the privately calculated episode before the next decision reads it."""
    if record is None:
        return
    member.discomfort = record.discomfort
    member.refuge = record.refuge
    member.traits = record.traits
    member.coping_value = record.coping_value
    if "events" in record.relationship:
        member.relationship["events"] = record.relationship["events"]
    if hold := record.air_hold:
        home._air_holds[member.id] = hold
        home._air_moved[member.id] = hold["at"]
        home._air_left[member.id] = record.discomfort["stuffy"]["since"]
    if record.dirty:
        home._world_dirty = True
