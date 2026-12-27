"""The pet bowl: a person fills it, a hungry pet eats from it, the food runs down."""

from datetime import datetime

from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import (
    BOWL_FULL,
    FURNITURE_SIZES,
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.planner.const import BOWL_LOW
from custom_components.homelife.planner.rules.meals import BOWL_BITE
from custom_components.homelife.room import RoomRuntime

from .helpers import evaluate

TICK = 55
BOWL = "pet_bowl0"


def _at(hour, minute=0):
    """A local clock time on a fixed day, shifted to a plan-tick boundary."""
    stamp = datetime(
        2026, 1, 5, hour, minute, tzinfo=dt_util.get_default_time_zone()
    ).timestamp()
    return stamp // TICK * TICK


def _home(hass, residents, rooms, start=None):
    """A home of several rooms (name to furniture kinds); residents live in the first."""
    start = _at(12) if start is None else start
    runtime = RoomRuntime(hass)
    for item in residents:
        item.needs_updated_at = start
        item.room_id = next(iter(rooms))
    spaces = {
        name: Space(name, "bedroom", index * 3, 0, 3, 3)
        for index, name in enumerate(rooms)
    }
    furniture = {
        f"{name}_{kind}" if len(rooms) > 1 else f"{kind}{n}": Furniture(
            f"{name}_{kind}" if len(rooms) > 1 else f"{kind}{n}",
            name,
            kind,
            30 + 20 * n,
            40,
        )
        for name, kinds in rooms.items()
        for n, kind in enumerate(kinds)
    }
    runtime.apartment = Apartment(
        spaces=spaces,
        doors=[],
        furniture=furniture,
        residents={item.id: item for item in residents},
    )
    return runtime


def _runtime(hass, residents, kinds=("pet_bowl",), start=None):
    return _home(hass, residents, {"home": kinds}, start)


def _resident(resident_id, kind="person_casual", *, hunger=95, personality="calm"):
    return ResidentMember(
        resident_id,
        resident_id,
        kind,
        "home",
        personality=personality,
        energy=90,
        hunger=hunger,
        fun=90,
    )


def _pet(resident_id, kind="cat", hunger=20):
    return _resident(resident_id, kind, hunger=hunger, personality="playful")


def _evaluate(runtime, now, lit=("home",), update_plan=False):
    return {
        item["id"]: item for item in evaluate(runtime, now, set(lit), plan=update_plan)
    }


def _ticks(runtime, start, steps):
    """Plan ticks only: the needs stand still."""
    return [
        _evaluate(runtime, start + TICK * step, update_plan=True)
        for step in range(steps)
    ]


def _run(runtime, start, steps):
    """Live ticks: needs advance with each plan, and every tick is also read."""
    views = []
    for step in range(steps):
        now = start + TICK * step
        runtime._advance_world(now, schedule_save=False)
        views.append(_evaluate(runtime, now))
    return views


def _levels(runtime, kind_id=BOWL):
    return runtime.apartment.bowl_level(kind_id)


# --- the kind and its saved food -----------------------------------------------


def test_bowl_is_a_small_placeable_kind():
    width, depth = FURNITURE_SIZES["pet_bowl"]
    assert (width, depth) == (10, 8)
    assert width <= 12 and depth <= 12


def test_levels_round_trip_and_default_to_full():
    data = Apartment.starter().dump()
    data["furniture"] += [
        {"id": "b1", "room_id": "home", "kind": "pet_bowl", "x": 60, "y": 40},
        {"id": "b2", "room_id": "home", "kind": "pet_bowl", "x": 70, "y": 40},
    ]
    data["bowls"] = {"b1": 37}
    restored = Apartment.restore(data)
    assert restored.bowl_level("b1") == 37
    assert restored.bowl_level("b2") == BOWL_FULL
    again = Apartment.restore(restored.dump())
    assert again.bowls == {"b1": 37}
    # A save of the dump is what a restart reads back.
    assert restored.dump()["bowls"] == {"b1": 37}


def test_old_saves_without_levels_open_with_full_bowls():
    data = Apartment.starter().dump()
    data.pop("bowls", None)
    data["furniture"].append(
        {"id": "b1", "room_id": "home", "kind": "pet_bowl", "x": 60, "y": 40}
    )
    restored = Apartment.restore(data)
    assert restored.bowls == {}
    assert restored.bowl_level("b1") == BOWL_FULL


def test_bad_saved_levels_are_ignored_or_clamped():
    data = Apartment.starter().dump()
    data["furniture"] += [
        {"id": f"b{n}", "room_id": "home", "kind": "pet_bowl", "x": 40 + n, "y": 40}
        for n in range(6)
    ]
    data["bowls"] = {
        "b0": "lots",
        "b1": -5,
        "b2": 500,
        "b3": True,
        "b4": 12.5,
        "b5": 0,
        "gone": 10,  # no such furniture
        "starter_chair": 10,  # not a bowl
    }
    restored = Apartment.restore(data)
    assert restored.bowls == {"b1": 0, "b5": 0}
    assert restored.bowl_level("b0") == BOWL_FULL
    assert restored.bowl_level("b2") == BOWL_FULL
    # A bowl that is not a mapping at all is no bowl state.
    data["bowls"] = ["b1"]
    assert Apartment.restore(data).bowls == {}


def test_a_full_bowl_needs_no_entry_and_a_removed_bowl_loses_its_level(hass):
    runtime = _runtime(hass, [_resident("a")])
    apartment = runtime.apartment
    apartment.set_bowl_level(BOWL, 40)
    assert apartment.dump()["bowls"] == {BOWL: 40}
    apartment.set_bowl_level(BOWL, BOWL_FULL)
    assert apartment.dump()["bowls"] == {}
    apartment.set_bowl_level(BOWL, -3)
    assert apartment.bowls == {BOWL: 0}
    runtime.async_remove_furniture(BOWL)
    assert apartment.bowls == {}


# --- eating ---------------------------------------------------------------------


def test_a_hungry_pet_eats_from_a_bowl_with_food(hass):
    runtime = _runtime(hass, [_pet("a")], ("pet_bowl", "kitchen_counter", "fridge"))
    view = _evaluate(runtime, _at(12), update_plan=True)["a"]
    assert view["activity"] == "eat_bowl"
    assert (view["furniture_id"], view["furniture_kind"]) == (BOWL, "pet_bowl")
    assert view["seat_index"] is None
    assert _levels(runtime) == BOWL_FULL - BOWL_BITE


def test_the_level_drops_once_per_slot_on_plan_ticks_only(hass):
    runtime = _runtime(hass, [_pet("a")])
    start = _at(12)
    _evaluate(runtime, start, update_plan=True)
    assert _levels(runtime) == BOWL_FULL - BOWL_BITE
    # However often the same slot is read or planned again, nothing more is eaten.
    for _ in range(5):
        view = _evaluate(runtime, start + 3)["a"]
        assert view["activity"] == "eat_bowl"
    for _ in range(5):
        assert _evaluate(runtime, start + 7, update_plan=True)["a"]["activity"] == (
            "eat_bowl"
        )
    assert _levels(runtime) == BOWL_FULL - BOWL_BITE
    # The next slot eats the next bite; reads ahead of the plan do not.
    assert _evaluate(runtime, start + TICK)["a"]["activity"] == "eat_bowl"
    assert _levels(runtime) == BOWL_FULL - BOWL_BITE
    _evaluate(runtime, start + TICK, update_plan=True)
    assert _levels(runtime) == BOWL_FULL - 2 * BOWL_BITE
    _ticks(runtime, start + 2 * TICK, 3)
    assert _levels(runtime) == BOWL_FULL - 5 * BOWL_BITE


def test_the_pet_keeps_the_hunger_recovery_it_always_had(hass):
    with_bowl = _runtime(hass, [_pet("a")], ("pet_bowl", "kitchen_counter"))
    without = _runtime(hass, [_pet("a")], ("kitchen_counter",))
    start = _at(12)
    _run(with_bowl, start, 40)
    _run(without, start, 40)
    one = with_bowl.apartment.residents["a"]
    other = without.apartment.residents["a"]
    assert one.hunger > 20
    assert one.hunger == other.hunger
    # The meal is counted as cooking: one habit, not two.
    assert one.habits.get("cook") == other.habits.get("cook")
    assert "eat_bowl" not in one.habits


def test_an_empty_bowl_is_not_used_and_the_pet_eats_as_before(hass):
    plain = _runtime(hass, [_pet("a")], ("kitchen_counter", "fridge"))
    runtime = _runtime(hass, [_pet("a")], ("pet_bowl", "kitchen_counter", "fridge"))
    runtime.apartment.set_bowl_level(BOWL, 0)
    start = _at(12)
    for step in range(30):
        view = _evaluate(runtime, start + TICK * step, update_plan=True)["a"]
        old = _evaluate(plain, start + TICK * step, update_plan=True)["a"]
        assert view["activity"] != "eat_bowl"
        assert view["furniture_kind"] != "pet_bowl"
        assert (view["activity"], view["furniture_kind"]) == (
            old["activity"],
            old["furniture_kind"],
        )
    assert _levels(runtime) == 0


def test_a_bowl_eaten_dry_is_dropped_and_not_taken_again(hass):
    runtime = _runtime(hass, [_pet("a")])
    runtime.apartment.set_bowl_level(BOWL, BOWL_BITE + 1)
    start = _at(12)
    views = _ticks(runtime, start, 8)
    kinds = [view["a"]["activity"] for view in views]
    assert kinds[:2] == ["eat_bowl", "eat_bowl"]
    assert "eat_bowl" not in kinds[2:]
    assert _levels(runtime) == 0
    # Read in the slot of the last bite, the meal is still the meal.
    runtime.apartment.set_bowl_level(BOWL, 1)
    now = start + 20 * TICK
    _evaluate(runtime, now, update_plan=True)
    assert _levels(runtime) == 0
    assert _evaluate(runtime, now)["a"]["activity"] == "eat_bowl"
    assert _evaluate(runtime, now + TICK)["a"]["activity"] != "eat_bowl"


def test_a_pet_that_is_not_hungry_leaves_the_bowl_alone(hass):
    runtime = _runtime(hass, [_pet("a", hunger=95)], ("pet_bowl", "rug"))
    for view in _ticks(runtime, _at(12), 60):
        assert view["a"]["activity"] != "eat_bowl"
    assert _levels(runtime) == BOWL_FULL


def test_the_meal_goes_on_until_it_is_over_and_then_the_pet_rests(hass):
    runtime = _runtime(hass, [_pet("a", hunger=25)], ("pet_bowl", "rug", "chair"))
    start = _at(12)
    views = _run(runtime, start, 160)
    activities = [view["a"]["activity"] for view in views]
    meal = [i for i, name in enumerate(activities) if name == "eat_bowl"]
    assert meal, "never ate"
    assert meal == list(range(meal[0], meal[-1] + 1)), "the meal was interrupted"
    # One meal is seven slots and restores about 35, not a bite longer.
    assert len(meal) == 7
    assert views[meal[-1] + 1]["a"]["needs"]["hunger"] >= 59
    after = set(activities[meal[-1] + 1 : meal[-1] + 30])
    assert after and "eat_bowl" not in after
    assert after & {"play", "rest", "sit", "nap", "groom", "window", "cold_rest"}
    assert _levels(runtime) == BOWL_FULL - len(meal) * BOWL_BITE
    # Fed pets never return to the bowl.
    assert "eat_bowl" not in activities[meal[-1] + 1 :]


def test_a_hungry_pet_goes_to_a_bowl_in_another_room(hass):
    runtime = _home(
        hass,
        [_pet("a", hunger=15)],
        {"den": ("rug",), "kitchen": ("pet_bowl", "kitchen_counter")},
    )
    view = _evaluate(runtime, _at(12), update_plan=True)["a"]
    assert view["activity"] == "eat_bowl"
    assert view["current_room_id"] == "kitchen"
    assert view["furniture_id"] == "kitchen_pet_bowl"
    # An empty bowl is not worth the trip.
    runtime.apartment.set_bowl_level("kitchen_pet_bowl", 0)
    other = _evaluate(runtime, _at(12) + TICK, update_plan=True)["a"]
    assert other["activity"] != "eat_bowl"


def test_urgent_sleep_beats_the_bowl_and_a_reaction_keeps_its_place(hass):
    tired = _pet("a", hunger=10)
    tired.energy = 10
    runtime = _runtime(hass, [tired], ("pet_bowl", "bed"))
    view = _evaluate(runtime, _at(12), update_plan=True)["a"]
    assert view["activity"] in ("sleep", "nap")
    assert _levels(runtime) == BOWL_FULL


def test_deleting_the_bowl_mid_meal_ends_the_meal_cleanly(hass):
    runtime = _runtime(hass, [_pet("a")], ("pet_bowl", "kitchen_counter"))
    start = _at(12)
    views = _run(runtime, start, 6)
    assert views[-1]["a"]["activity"] == "eat_bowl"
    assert _levels(runtime) < BOWL_FULL
    runtime.async_remove_furniture(BOWL)
    assert runtime.apartment.bowls == {}
    for view in _run(runtime, start + 6 * TICK, 10):
        item = view["a"]
        assert item["activity"] != "eat_bowl"
        assert item["furniture_kind"] != "pet_bowl"
    # A new bowl starts full.
    runtime.apartment.furniture[BOWL] = Furniture(BOWL, "home", "pet_bowl", 70, 40)
    assert _levels(runtime) == BOWL_FULL


def test_moving_the_bowl_keeps_its_food(hass):
    runtime = _runtime(hass, [_pet("a")])
    _evaluate(runtime, _at(12), update_plan=True)
    runtime.apartment.move_furniture(BOWL, 60, 50, (30, 40))
    assert _levels(runtime) == BOWL_FULL - BOWL_BITE


# --- filling --------------------------------------------------------------------


def test_a_person_fills_a_low_bowl_on_a_plan_tick(hass):
    runtime = _runtime(hass, [_resident("p")])
    runtime.apartment.set_bowl_level(BOWL, BOWL_LOW)
    start = _at(12)
    seen = None
    for step in range(8):
        now = start + TICK * step
        read = _evaluate(runtime, now)["p"]
        if read["activity"] == "refill_bowl":
            # The read shows the chore but has poured nothing.
            assert _levels(runtime) == BOWL_LOW
            assert (read["furniture_id"], read["furniture_kind"]) == (BOWL, "pet_bowl")
            planned = _evaluate(runtime, now, update_plan=True)["p"]
            assert planned["activity"] == "refill_bowl"
            assert _levels(runtime) == BOWL_FULL
            # Read again, or planned again in the same slot: still pouring, once.
            assert _evaluate(runtime, now)["p"]["activity"] == "refill_bowl"
            assert _evaluate(runtime, now, update_plan=True)["p"]["activity"] == (
                "refill_bowl"
            )
            seen = step
            break
        _evaluate(runtime, now, update_plan=True)
    assert seen is not None, "the bowl was never filled"
    assert runtime.apartment.bowls == {}
    # Once full, nobody comes back to it.
    for view in _ticks(runtime, start + TICK * (seen + 1), 40):
        assert view["p"]["activity"] != "refill_bowl"


def test_a_bowl_with_plenty_is_left_alone(hass):
    runtime = _runtime(hass, [_resident("p")])
    runtime.apartment.set_bowl_level(BOWL, BOWL_LOW + 1)
    for view in _ticks(runtime, _at(12), 60):
        assert view["p"]["activity"] != "refill_bowl"
    assert _levels(runtime) == BOWL_LOW + 1


def test_a_filling_person_in_a_reading_corner_still_fills(hass):
    runtime = _runtime(hass, [_resident("p")], ("desk", "chair", "pet_bowl"))
    runtime.apartment.set_bowl_level("pet_bowl2", 5)
    activities = {v["p"]["activity"] for v in _ticks(runtime, _at(12), 12)}
    assert "refill_bowl" in activities
    # With a bowl in the room a calm resident still reads in the corner.
    full = _runtime(hass, [_resident("p")], ("desk", "chair", "pet_bowl"))
    corner = {v["p"]["activity"] for v in _ticks(full, _at(12), 60)}
    assert "read" in corner and "refill_bowl" not in corner


def test_a_person_visits_a_room_with_a_low_bowl(hass):
    runtime = _home(
        hass,
        [_resident("p")],
        {"den": ("sofa",), "kitchen": ("pet_bowl",)},
    )
    runtime.apartment.set_bowl_level("kitchen_pet_bowl", 3)
    views = _ticks(runtime, _at(12), 80)
    assert any(v["p"]["activity"] == "refill_bowl" for v in views)
    assert runtime.apartment.bowl_level("kitchen_pet_bowl") == BOWL_FULL
    # Visiting is how rooms of one's home are reached: the visit is not a stay.
    assert any(v["p"]["current_room_id"] == "den" for v in views)


def test_robots_may_fill_the_bowl_and_pets_never_do(hass):
    robot = _resident("r", "robot")
    cat = _pet("c", hunger=95)
    runtime = _runtime(hass, [robot, cat])
    runtime.apartment.set_bowl_level(BOWL, 0)
    views = _ticks(runtime, _at(12), 40)
    assert any(v["r"]["activity"] == "refill_bowl" for v in views)
    assert all(v["c"]["activity"] != "refill_bowl" for v in views)
    # Pets with nobody to fill the bowl simply never see it.
    lonely = _runtime(hass, [_pet("c", hunger=95)])
    lonely.apartment.set_bowl_level(BOWL, 0)
    assert all(v["c"]["activity"] != "refill_bowl" for v in _ticks(lonely, _at(12), 40))
    assert _levels(lonely) == 0


def test_persons_never_eat_from_the_bowl(hass):
    hungry = [_resident("a", hunger=10), _resident("b", "robot", hunger=10)]
    runtime = _runtime(hass, hungry, ("pet_bowl", "kitchen_counter", "fridge"))
    for view in _run(runtime, _at(12), 80):
        for item in view.values():
            assert item["activity"] != "eat_bowl"
            assert item["furniture_kind"] != "pet_bowl" or (
                item["activity"] == "refill_bowl"
            )


# --- the whole scene ------------------------------------------------------------


def test_an_empty_bowl_is_filled_then_eaten_from_then_left_for_rest(hass):
    person = _resident("p")
    cat = _pet("c", hunger=25)
    runtime = _runtime(hass, [person, cat], ("pet_bowl", "rug", "sofa"))
    runtime.apartment.set_bowl_level(BOWL, 0)
    start = _at(12)
    views = _run(runtime, start, 200)
    cat_acts = [v["c"]["activity"] for v in views]
    person_acts = [v["p"]["activity"] for v in views]
    fill = person_acts.index("refill_bowl")
    meal = [i for i, name in enumerate(cat_acts) if name == "eat_bowl"]
    assert meal, "the cat never ate"
    # The cat ate from the bowl only after it was filled.
    assert fill < meal[0]
    assert meal == list(range(meal[0], meal[-1] + 1))
    assert views[meal[-1] + 1]["c"]["needs"]["hunger"] >= 59
    # Then it rests, away from the bowl, and nobody is frozen.
    after = cat_acts[meal[-1] + 1 :]
    assert after and "eat_bowl" not in after
    assert {v["c"]["furniture_kind"] for v in views[meal[-1] + 1 :]} != {"pet_bowl"}
    assert len(set(person_acts)) >= 2
    # What the cat ate left the bowl low enough for another pour, so it is not
    # still short by a whole meal.
    assert person_acts.count("refill_bowl") >= 2


def test_several_pets_share_one_bowl_without_clashes(hass):
    # Seeds of mixed parity: "a" is odd (97), "b" even (98), "c" odd (99).
    pets = [_pet("a", "cat", 95), _pet("b", "dog", 95), _pet("c", "fox", 95)]
    runtime = _runtime(hass, [_resident("p"), *pets], ("pet_bowl", "rug"))
    start = _at(12)
    views = []
    # Everyone hungry at once, then two of them, then the last one alone.
    for wave, hungry in enumerate(("abc", "bc", "c")):
        for item in pets:
            item.hunger = 20 if item.id in hungry else 95
        views += _run(runtime, start + wave * 150 * TICK, 150)
    ate = {who: 0 for who in "abc"}
    for tick, view in enumerate(views):
        at_bowl = [v for v in view.values() if v["furniture_id"] == BOWL]
        assert len(at_bowl) <= 1, tick
        for who in "abc":
            item = view[who]
            assert (item["activity"] == "eat_bowl") == (item["furniture_id"] == BOWL)
            ate[who] += item["activity"] == "eat_bowl"
    assert ate["a"] and ate["b"], ate
    for wave, hungry in enumerate(("abc", "bc", "c")):
        part = views[wave * 150 : (wave + 1) * 150]
        for who in hungry:
            # Whoever did not get the bowl was not left waiting: hunger recovered.
            assert max(v[who]["needs"]["hunger"] for v in part) >= 54, (who, wave)
    assert all(len({v[who]["activity"] for v in views}) >= 2 for who in "abc")
    assert 0 <= _levels(runtime) <= BOWL_FULL


def test_a_pet_that_loses_the_bowl_to_another_eats_the_usual_way(hass):
    pets = [_pet("a", "cat", 20), _pet("b", "dog", 20)]
    runtime = _runtime(hass, pets, ("pet_bowl", "kitchen_counter", "fridge"))
    view = _evaluate(runtime, _at(12), update_plan=True)
    eaters = [v for v in view.values() if v["activity"] == "eat_bowl"]
    assert [v["id"] for v in eaters] == ["a"]
    other = view["b"]
    assert other["activity"] in ("cook", "snack")
    assert other["furniture_kind"] != "pet_bowl"


def test_a_pour_and_a_meal_do_not_share_one_tick(hass):
    person = _resident("a")
    cat = _pet("b", hunger=20)
    runtime = _runtime(hass, [person, cat])
    runtime.apartment.set_bowl_level(BOWL, BOWL_LOW)
    for view in _run(runtime, _at(12), 120):
        at_bowl = [v for v in view.values() if v["furniture_id"] == BOWL]
        assert len(at_bowl) <= 1


def test_levels_are_saved_with_the_world_and_survive_a_restart(hass):
    runtime = _runtime(hass, [_pet("a")])
    runtime.apartment.residents["a"].needs_updated_at = _at(12)
    _run(runtime, _at(12), 10)
    saved = runtime.apartment.dump()
    level = _levels(runtime)
    assert level < BOWL_FULL
    assert saved["bowls"] == {BOWL: level}
    restored = Apartment.restore(saved)
    assert restored.bowl_level(BOWL) == level


def test_every_read_agrees_with_the_plan_and_runs_are_repeatable(hass):
    def scene():
        pets = [_pet("a", "cat", 20), _pet("b", "dog", 22)]
        runtime = _runtime(hass, [_resident("p"), *pets], ("pet_bowl", "rug", "sofa"))
        runtime.apartment.set_bowl_level(BOWL, 5)
        return runtime

    first, second = scene(), scene()
    start = _at(12)
    trace_a, trace_b = [], []
    for step in range(300):
        now = start + TICK * step
        planned = _evaluate(first, now, update_plan=True)
        read = _evaluate(first, now)
        for who in planned:
            assert read[who]["activity"] == planned[who]["activity"], (who, step)
            assert read[who]["furniture_id"] == planned[who]["furniture_id"]
        trace_a.append(({k: v["activity"] for k, v in planned.items()}, _levels(first)))
        again = _evaluate(second, now, update_plan=True)
        trace_b.append(({k: v["activity"] for k, v in again.items()}, _levels(second)))
    assert trace_a == trace_b
    assert any("eat_bowl" in acts.values() for acts, _ in trace_a)
    assert any("refill_bowl" in acts.values() for acts, _ in trace_a)


def test_the_bowl_calls_no_services(hass):
    runtime = _runtime(hass, [_resident("p"), _pet("c")])
    runtime.apartment.set_bowl_level(BOWL, 10)
    runtime.apartment.bindings[f"furniture:{BOWL}"] = "light.hall"
    hass.states.async_set("light.hall", "off")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    views = _run(runtime, _at(12), 150)
    assert any(v["c"]["activity"] == "eat_bowl" for v in views)
    assert calls == []


# --- review fixes ---------------------------------------------------------------


def test_ordinary_bites_do_not_dirty_the_world_but_the_level_is_still_saved(hass):
    runtime = _runtime(hass, [_pet("a")])
    start = _at(12)
    runtime._world_dirty = False
    dirty = []
    for step in range(30):
        runtime._world_dirty = False
        runtime._plan_residents(start + TICK * step)
        dirty.append(runtime._world_dirty)
    assert _levels(runtime) < BOWL_FULL - 20
    # Bites cost no write (the pet's own wellbeing may mark the world now and then,
    # but a bowl alone never does).
    plain = _runtime(hass, [_pet("a")], ("rug",))
    plain_dirty = []
    for step in range(30):
        plain._world_dirty = False
        plain._plan_residents(start + TICK * step)
        plain_dirty.append(plain._world_dirty)
    # The only difference is the one bite that crosses the refill line.
    assert [a for a, b in zip(dirty, plain_dirty, strict=True) if a != b] == [True]
    # Yet the next save carries the level, and a restart reads it back.
    saved = runtime._storage_data()["apartment"]
    assert saved["bowls"] == {BOWL: _levels(runtime)}
    assert Apartment.restore(saved).bowl_level(BOWL) == _levels(runtime)


def test_a_pour_an_empty_bowl_and_the_refill_line_do_mark_the_world(hass):
    runtime = _runtime(hass, [_resident("p")])
    runtime.apartment.set_bowl_level(BOWL, BOWL_LOW)
    start = _at(12)
    poured = False
    for step in range(8):
        runtime._world_dirty = False
        runtime._plan_residents(start + TICK * step)
        poured = poured or runtime._world_dirty
    assert poured and _levels(runtime) == BOWL_FULL
    # The last bite and the bite across the refill line.
    for level in (1, BOWL_LOW + 1):
        eater = _runtime(hass, [_pet("a")])
        eater.apartment.set_bowl_level(BOWL, level)
        eater._world_dirty = False
        eater._plan_residents(start)
        assert eater._world_dirty is True, level
        assert eater.apartment.bowl_level(BOWL) == max(0, level - BOWL_BITE)


def test_a_meal_under_way_keeps_the_bowl_against_a_lower_id_pet(hass):
    eater = _pet("b", "dog", hunger=20)
    newcomer = _pet("a", "cat", hunger=95)
    runtime = _runtime(hass, [newcomer, eater])
    start = _at(12)
    assert _evaluate(runtime, start, update_plan=True)["b"]["activity"] == "eat_bowl"
    newcomer.hunger = 20
    for step in range(1, 7):
        view = _evaluate(runtime, start + TICK * step, update_plan=True)
        assert view["b"]["activity"] == "eat_bowl", step
        assert view["a"]["activity"] != "eat_bowl", step
    # Once the eater is full the other one is served.
    eater.hunger = 90
    eater.planned_activity = "rest"
    assert _evaluate(runtime, start + 40 * TICK, update_plan=True)["a"]["activity"] == (
        "eat_bowl"
    )


def test_a_refill_never_displaces_an_eater(hass):
    runtime = _runtime(hass, [_resident("a"), _pet("b", hunger=28)])
    start = _at(12)
    views = _run(runtime, start, 150)
    meal = [i for i, v in enumerate(views) if v["b"]["activity"] == "eat_bowl"]
    assert meal
    for tick in range(meal[0], meal[-1] + 1):
        assert views[tick]["b"]["activity"] == "eat_bowl", tick
        assert views[tick]["a"]["activity"] != "refill_bowl", tick
    # The bowl is topped up once the meal is over.
    assert any(v["a"]["activity"] == "refill_bowl" for v in views[meal[-1] + 1 :])


def test_a_meal_on_a_bowl_filled_at_the_threshold_never_runs_dry(hass):
    cat = _pet("b", hunger=29)
    runtime = _runtime(hass, [cat])
    runtime.apartment.set_bowl_level(BOWL, BOWL_LOW)
    views = _run(runtime, _at(12), 130)
    meal = [i for i, v in enumerate(views) if v["b"]["activity"] == "eat_bowl"]
    assert meal == list(range(meal[0], meal[-1] + 1))
    assert len(meal) == 7
    assert views[meal[-1] + 1]["b"]["needs"]["hunger"] >= 63
    assert _levels(runtime) > 0


def test_the_snapshot_shows_the_levels_after_this_tick(hass):
    runtime = _runtime(hass, [_pet("a")])
    now = _at(12)
    data = runtime._apartment_snapshot(now)
    assert data["bowls"] == runtime.apartment.bowls
    assert data["bowls"].get(BOWL, BOWL_FULL) < BOWL_FULL
