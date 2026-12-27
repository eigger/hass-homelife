"""The pet bed: a pet circles, curls up to sleep and stretches when it wakes."""

from datetime import datetime

from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime

from .helpers import evaluate

TICK = 55
BED = "pet_bed0"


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
        f"{name}_{kind}{n}" if len(rooms) > 1 else f"{kind}{n}": Furniture(
            f"{name}_{kind}{n}" if len(rooms) > 1 else f"{kind}{n}",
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


def _runtime(hass, residents, kinds=("pet_bed",), start=None):
    return _home(hass, residents, {"home": kinds}, start)


def _person(resident_id, kind="person_casual", energy=20):
    return ResidentMember(
        resident_id,
        resident_id,
        kind,
        "home",
        personality="calm",
        energy=energy,
        hunger=95,
        fun=90,
    )


def _pet(resident_id, kind="cat", energy=20):
    return ResidentMember(
        resident_id,
        resident_id,
        kind,
        "home",
        personality="playful",
        energy=energy,
        hunger=95,
        fun=90,
    )


def _evaluate(runtime, now, lit=("home",), update_plan=False):
    return {
        item["id"]: item for item in evaluate(runtime, now, set(lit), plan=update_plan)
    }


def _both(runtime, now):
    """The plan tick of a slot and a read of the same slot, which must agree."""
    planned = _evaluate(runtime, now, update_plan=True)
    read = _evaluate(runtime, now)
    for who, view in planned.items():
        for key in ("activity", "furniture_id", "pet_bed_step", "x", "y"):
            assert read[who][key] == view[key], (who, key, now)
    return planned


def _steps(runtime, start, count, who="a"):
    out = []
    for step in range(count):
        view = _both(runtime, start + TICK * step)[who]
        out.append((view["activity"], view["furniture_kind"], view["pet_bed_step"]))
    return out


def _wake(runtime, who="a"):
    """The pet has slept enough: its energy is back."""
    runtime.apartment.residents[who].energy = 90


# --- the kind -------------------------------------------------------------------


def test_pet_bed_is_a_small_placeable_kind():
    width, depth = FURNITURE_SIZES["pet_bed"]
    assert 8 <= width <= 20 and 8 <= depth <= 20


def test_the_bed_is_saved_like_any_furniture():
    apartment = Apartment(
        spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
        doors=[],
        furniture={BED: Furniture(BED, "home", "pet_bed", 50, 50)},
    )
    restored = Apartment.restore(apartment.dump())
    assert restored.furniture[BED].kind == "pet_bed"


# --- sleeping in it -------------------------------------------------------------


def test_a_tired_pet_circles_then_curls_up_in_the_pet_bed(hass):
    runtime = _runtime(hass, [_pet("a")], ("pet_bed", "bed", "sofa", "rug"))
    steps = _steps(runtime, _at(12), 4)
    assert steps[0] == ("sleep", "pet_bed", "circle")
    assert steps[1:] == [("sleep", "pet_bed", "curl")] * 3


def test_a_pet_prefers_the_pet_bed_over_a_human_bed(hass):
    runtime = _runtime(hass, [_pet("a")], ("bed", "pet_bed"))
    view = _evaluate(runtime, _at(12), update_plan=True)["a"]
    assert (view["furniture_id"], view["furniture_kind"]) == (
        BED_OF(runtime),
        "pet_bed",
    )


def BED_OF(runtime):
    return next(
        item.id
        for item in runtime.apartment.furniture.values()
        if item.kind == "pet_bed"
    )


def test_homes_without_a_pet_bed_are_unchanged(hass):
    """Pets keep using the human bed and nobody gets a step."""
    for kinds in (("bed", "sofa", "rug"), ("rug",), ("sofa",)):
        runtime = _runtime(hass, [_pet("a"), _pet("b", "dog", 60)], kinds)
        start = _at(12)
        for step in range(40):
            for view in _both(runtime, start + TICK * step).values():
                assert view["pet_bed_step"] is None
                assert view["furniture_kind"] != "pet_bed"
    runtime = _runtime(hass, [_pet("a")], ("bed",))
    view = _evaluate(runtime, _at(12), update_plan=True)["a"]
    assert (view["activity"], view["furniture_kind"]) == ("sleep", "bed")


def test_a_pet_bed_changes_nothing_for_awake_pets_and_people(hass):
    """Compare a home with and without the bed for residents who are not asleep."""

    def trace(kinds):
        residents = [_person("p", energy=90), _pet("a", energy=90)]
        runtime = _runtime(hass, residents, kinds)
        start = _at(12)
        return [
            {
                who: (view["activity"], view["furniture_kind"])
                for who, view in _both(runtime, start + TICK * step).items()
            }
            for step in range(60)
        ]

    with_bed = trace(("rug", "sofa", "pet_bed"))
    without = trace(("rug", "sofa"))
    assert with_bed == without


def test_people_and_robots_never_use_the_pet_bed(hass):
    people = [
        _person("p"),
        _person("q", "person_young"),
        _person("r", "robot"),
        _person("s", "mori"),
    ]
    runtime = _runtime(hass, people, ("pet_bed", "bed", "sofa"))
    start = _at(12)
    for step in range(120):
        for view in _both(runtime, start + TICK * step).values():
            assert view["furniture_kind"] != "pet_bed"
            assert view["pet_bed_step"] is None


def test_an_unlit_room_sends_a_pet_to_the_pet_bed(hass):
    # By day only a tired pet lies down for the dark.
    runtime = _runtime(hass, [_pet("a", energy=60)], ("pet_bed", "bed"))
    view = _evaluate(runtime, _at(12), lit=(), update_plan=True)["a"]
    assert (view["activity"], view["furniture_kind"]) == ("sleep", "pet_bed")


def test_a_pet_bed_alone_never_starts_the_dark_room_sleep(hass):
    """The pet bed changes where a pet sleeps in the dark, never when."""

    def trace(kinds):
        runtime = _runtime(hass, [_pet("a", energy=88)], kinds)
        start = _at(12)
        out = []
        for step in range(400):
            now = start + TICK * step
            runtime._advance_world(now, schedule_save=False)
            view = _evaluate(runtime, now, lit=())["a"]
            out.append((view["activity"] in ("sleep", "nap"), view["pet_bed_step"]))
        return out

    # With no human bed the dark rule does not fire: identical with and without.
    assert [s for s, _ in trace(("pet_bed", "rug"))] == [s for s, _ in trace(("rug",))]
    # With a human bed it fires on the same ticks, only the place differs.
    with_bed = trace(("bed", "pet_bed", "rug"))
    plain = trace(("bed", "rug"))
    assert [s for s, _ in with_bed] == [s for s, _ in plain]
    assert any(s for s, _ in with_bed)
    starts = sum(
        1 for (a, _), (b, _) in zip(with_bed, with_bed[1:], strict=False) if b and not a
    )
    circles = sum(1 for _, step in with_bed if step == "circle")
    assert circles <= starts + 1


def test_a_leisure_nap_goes_to_the_pet_bed(hass):
    """Without furniture to play on, a pet with some energy left naps in the bed."""
    runtime = _runtime(hass, [_pet("a", energy=58)], ("pet_bed", "bed"))
    start = _at(12)
    seen = set()
    for step in range(120):
        runtime.apartment.residents["a"].energy = 58
        view = _both(runtime, start + TICK * step)["a"]
        if view["activity"] == "nap":
            seen.add(view["furniture_kind"])
    assert seen == {"pet_bed"}


def test_the_post_meal_rest_uses_the_pet_bed(hass):
    pet = _pet("a", energy=30)
    pet.hunger = 20
    runtime = _runtime(hass, [pet], ("pet_bowl", "pet_bed", "bed"))
    start = _at(12)
    kinds = []
    for step in range(260):
        now = start + TICK * step
        runtime._advance_world(now, schedule_save=False)
        view = _evaluate(runtime, now)["a"]
        kinds.append((view["activity"], view["furniture_kind"]))
    assert ("eat_bowl", "pet_bowl") in kinds
    assert ("sleep", "pet_bed") in kinds or ("nap", "pet_bed") in kinds
    assert not any(kind == "bed" for _, kind in kinds)


# --- one pet per bed ------------------------------------------------------------


def test_a_taken_pet_bed_sends_the_second_pet_to_a_rug(hass):
    runtime = _runtime(hass, [_pet("a"), _pet("b", "dog")], ("pet_bed", "bed", "rug"))
    views = _both(runtime, _at(12))
    assert (views["a"]["furniture_kind"], views["a"]["pet_bed_step"]) == (
        "pet_bed",
        "circle",
    )
    assert (views["b"]["activity"], views["b"]["furniture_kind"]) == ("nap", "rug")
    assert views["b"]["pet_bed_step"] is None
    # Without a rug the usual bed stays the fallback.
    runtime = _runtime(hass, [_pet("a"), _pet("b", "dog")], ("pet_bed", "bed"))
    views = _both(runtime, _at(12))
    assert views["b"]["furniture_kind"] == "bed"


def test_two_pet_beds_take_two_pets_and_each_keeps_its_own(hass):
    pets = [_pet("a"), _pet("b", "dog"), _pet("c", "fox")]
    runtime = _runtime(hass, pets, ("pet_bed", "pet_bed", "rug"))
    start = _at(12)
    owned = {}
    for step in range(30):
        views = _both(runtime, start + TICK * step)
        taken = [
            v["furniture_id"]
            for v in views.values()
            if v["furniture_kind"] == "pet_bed"
        ]
        assert len(taken) == len(set(taken))
        for who, view in views.items():
            if view["furniture_kind"] == "pet_bed":
                assert (
                    owned.setdefault(who, view["furniture_id"]) == view["furniture_id"]
                )
    assert len(owned) == 2


def test_a_sleeper_keeps_its_bed_against_a_lower_id_pet(hass):
    sleeper = _pet("b", "dog")
    runtime = _runtime(hass, [sleeper], ("pet_bed", "rug"))
    start = _at(12)
    _both(runtime, start)
    # A lower-ID pet arrives and is tired too: the sleeper keeps the bed.
    runtime.apartment.residents["a"] = _pet("a")
    runtime.apartment.residents["a"].needs_updated_at = start
    for step in range(1, 10):
        views = _both(runtime, start + TICK * step)
        assert views["b"]["furniture_kind"] == "pet_bed"
        assert views["b"]["pet_bed_step"] == "curl"
        assert views["a"]["furniture_kind"] == "rug"


def test_deleting_the_bed_mid_sleep_moves_the_pet_on_cleanly(hass):
    runtime = _runtime(hass, [_pet("a")], ("pet_bed", "bed", "rug"))
    start = _at(12)
    _both(runtime, start)
    _both(runtime, start + TICK)
    del runtime.apartment.furniture[BED]
    for step in range(2, 8):
        view = _both(runtime, start + TICK * step)["a"]
        assert view["pet_bed_step"] is None
        assert view["furniture_kind"] != "pet_bed"
    assert runtime._bed_log == {}


# --- the steps ------------------------------------------------------------------


def test_a_pet_stretches_the_tick_after_it_wakes_and_then_moves_on(hass):
    runtime = _runtime(hass, [_pet("a")], ("pet_bed", "rug"))
    start = _at(12)
    steps = _steps(runtime, start, 3)
    assert [s[2] for s in steps] == ["circle", "curl", "curl"]
    _wake(runtime)
    after = _steps(runtime, start + TICK * 3, 5)
    assert after[0][2] == "stretch"
    assert after[0][:2] == ("rest", "pet_bed")
    assert all(step[2] is None for step in after[1:])


def _check_steps(trace):
    """Each circle starts a sleep, each stretch follows one, none repeats."""
    seen = set()
    for who, views in trace.items():
        last_sleep = None
        before = None
        for tick, view in enumerate(views):
            step = view["pet_bed_step"]
            seen.add(step)
            if step in ("circle", "curl"):
                assert view["activity"] in ("sleep", "nap"), (who, tick)
            if step == "circle":
                # A move to another bed (taken by someone else) is a new arrival.
                assert (
                    before != "circle"
                    or views[tick - 1]["furniture_id"] != view["furniture_id"]
                ), ("circle twice", who, tick)
                assert (
                    before != "curl"
                    or views[tick - 1]["furniture_id"] != view["furniture_id"]
                ), ("re-circle mid-sleep", who, tick)
            if step == "stretch":
                assert before != "stretch", ("stretch twice", who, tick)
                assert last_sleep is not None and tick - last_sleep <= 3, (who, tick)
                assert view["activity"] == "rest"
            if view["furniture_kind"] == "pet_bed":
                assert step is not None, (who, tick)
            else:
                assert step is None, (who, tick)
            if step in ("circle", "curl"):
                last_sleep = tick
            before = step
    return seen


def test_no_orphan_circle_or_stretch_over_many_ticks(hass):
    """Over a long day: a circle only starts a sleep, a stretch only follows one."""
    seen = set()
    for parity in range(6):
        pets = [
            _pet("a" * (1 + parity % 2), energy=20 + parity),
            _pet("b", "dog", 25),
            _pet("c", "fox", 60),
        ]
        runtime = _runtime(hass, pets, ("pet_bed", "pet_bed", "rug", "sofa", "bed"))
        # The lamp is on for the plan and for every look at it.
        runtime._lit_rooms = lambda: {"home"}
        start = _at(8) + TICK * parity
        trace = {pet.id: [] for pet in pets}
        for step in range(900):
            now = start + TICK * step
            runtime._advance_world(now, schedule_save=False)
            planned = _evaluate(runtime, now, update_plan=True)
            read = _evaluate(runtime, now)
            for who, view in planned.items():
                assert read[who]["pet_bed_step"] == view["pet_bed_step"]
                assert read[who]["activity"] == view["activity"]
                trace[who].append(view)
        seen |= _check_steps(trace)
    assert {"circle", "curl", "stretch"} <= seen


ROOMS = {
    "den": ("pet_bed", "rug"),
    "kitchen": ("fridge",),
    "bath": ("bathtub",),
    "hall": ("sofa",),
}


def test_a_sleeper_stays_in_its_pet_bed_room_through_the_room_visits(hass):
    """Visit ticks (slot % 4 == 1) must not pull a sleeper away to circle again."""
    pets = [_pet("a", energy=15)]
    runtime = _home(hass, pets, ROOMS)
    start = _at(2)
    trace = {pet.id: [] for pet in pets}
    rooms = {pet.id: [] for pet in pets}
    for step in range(600):
        now = start + TICK * step
        runtime._advance_world(now, schedule_save=False)
        views = _evaluate(runtime, now, lit=tuple(ROOMS), update_plan=True)
        for who, view in views.items():
            trace[who].append(view)
            rooms[who].append(view["current_room_id"])
    seen = _check_steps(trace)
    assert {"circle", "curl"} <= seen
    for who, views in trace.items():
        # While curled the pet is never taken out of its room.
        for tick, view in enumerate(views[1:], 1):
            if view["pet_bed_step"] == "curl":
                assert rooms[who][tick - 1] == rooms[who][tick], (who, tick)
    sleeper = trace["a"]
    curls = sum(v["pet_bed_step"] == "curl" for v in sleeper)
    circles = sum(v["pet_bed_step"] == "circle" for v in sleeper)
    assert curls > 5 * max(1, circles), (curls, circles)


def test_a_missed_plan_tick_does_not_start_the_sleep_over(hass):
    runtime = _runtime(hass, [_pet("a")], ("pet_bed", "rug"))
    start = _at(12)
    _both(runtime, start)
    _both(runtime, start + TICK)
    # A late timer: two slots go by without a plan tick.
    view = _both(runtime, start + TICK * 4)["a"]
    assert (view["activity"], view["pet_bed_step"]) == ("sleep", "curl")


def test_extra_replans_in_a_slot_never_repeat_a_step(hass):
    """Every read of the world advances needs and plans again: still no double step."""

    def run(extra):
        pets = [_pet("a", energy=20), _pet("b", "dog", 23), _pet("c", "fox", 50)]
        runtime = _runtime(hass, pets, ("pet_bed", "pet_bed", "rug", "bed"))
        start = _at(8)
        trace = {pet.id: [] for pet in pets}
        for step in range(800):
            now = start + TICK * step
            for _ in range(1 + extra):
                runtime._advance_world(now, schedule_save=False)
            for who, view in _evaluate(runtime, now, update_plan=True).items():
                trace[who].append(view)
        return trace

    one = run(0)
    many = run(3)
    seen = _check_steps(one) | _check_steps(many)
    assert {"circle", "curl", "stretch"} <= seen
    # Whatever the re-plans do to the activity, the steps come from the first
    # plan of each slot: every pet sleeps the same number of times, to within
    # the few slots a re-plan can shift.
    for who in one:
        a = sum(v["pet_bed_step"] == "circle" for v in one[who])
        b = sum(v["pet_bed_step"] == "circle" for v in many[who])
        assert abs(a - b) <= max(2, a // 3), (who, a, b)


def test_repeated_reads_in_one_slot_never_advance_the_steps(hass):
    runtime = _runtime(hass, [_pet("a"), _pet("b", "dog", 24)], ("pet_bed", "pet_bed"))
    start = _at(12)
    for step in range(6):
        now = start + TICK * step
        seen = []
        for _ in range(4):
            seen.append(
                {
                    who: view["pet_bed_step"]
                    for who, view in _evaluate(
                        runtime, now, update_plan=bool(len(seen) % 2 == 0)
                    ).items()
                }
            )
        assert all(item == seen[0] for item in seen), (step, seen)
        assert seen[0]["a"] == ("circle" if step == 0 else "curl")


def test_a_pet_that_is_not_idle_does_not_stretch(hass):
    """Hunger takes the pet to its bowl at once: no stretch in between."""
    pet = _pet("a")
    runtime = _runtime(hass, [pet], ("pet_bed", "pet_bowl"))
    start = _at(12)
    _steps(runtime, start, 3)
    pet.energy = 90
    pet.hunger = 20
    view = _both(runtime, start + TICK * 3)["a"]
    assert view["activity"] == "eat_bowl"
    assert view["pet_bed_step"] is None


def test_a_stretch_needs_the_bed_to_be_free(hass):
    runtime = _runtime(hass, [_pet("a")], ("pet_bed",))
    start = _at(12)
    _steps(runtime, start, 2)
    _wake(runtime)
    other = _pet("0")
    other.needs_updated_at = start
    runtime.apartment.residents["0"] = other
    views = _both(runtime, start + TICK * 2)
    # The newcomer takes the free bed first (lower ID): no stretch for "a" then.
    assert views["a"]["pet_bed_step"] != "circle" or views["0"]["pet_bed_step"] is None


# --- needs and the world --------------------------------------------------------


def test_sleeping_in_the_pet_bed_recovers_energy_like_any_sleep(hass):
    def energy(kinds):
        pet = _pet("a", energy=20)
        runtime = _runtime(hass, [pet], kinds)
        start = _at(2)
        for step in range(120):
            runtime._advance_world(start + TICK * step, schedule_save=False)
        return round(pet.energy, 4)

    assert energy(("pet_bed",)) == energy(("bed",)) == energy(("rug",))
    assert energy(("pet_bed",)) > 20


def test_ordinary_ticks_do_not_dirty_the_world(hass):
    with_bed = _runtime(hass, [_pet("a"), _pet("b", "dog", 30)], ("pet_bed", "rug"))
    plain = _runtime(hass, [_pet("a"), _pet("b", "dog", 30)], ("rug",))
    start = _at(12)
    flags = {"bed": [], "plain": []}
    for step in range(60):
        for name, runtime in (("bed", with_bed), ("plain", plain)):
            runtime._world_dirty = False
            runtime._plan_residents(start + TICK * step)
            flags[name].append(runtime._world_dirty)
    assert flags["bed"] == flags["plain"]


def test_the_bed_log_is_not_saved(hass):
    runtime = _runtime(hass, [_pet("a")], ("pet_bed",))
    _both(runtime, _at(12))
    assert runtime._bed_log
    saved = runtime._storage_data()
    assert "bed_log" not in str(saved)


def test_the_pet_bed_calls_no_services(hass):
    runtime = _runtime(hass, [_pet("a"), _person("p", energy=90)], ("pet_bed", "rug"))
    runtime.apartment.bindings[f"furniture:{BED}"] = "light.hall"
    hass.states.async_set("light.hall", "off")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    start = _at(12)
    for step in range(120):
        runtime._advance_world(start + TICK * step, schedule_save=False)
        _evaluate(runtime, start + TICK * step)
    assert calls == []


def test_runs_are_repeatable(hass):
    def scene():
        pets = [_pet("a"), _pet("b", "dog", 22), _pet("c", "fox", 55)]
        return _runtime(
            hass, [_person("p", energy=60), *pets], ("pet_bed", "rug", "sofa")
        )

    first, second = scene(), scene()
    start = _at(9)
    for step in range(300):
        now = start + TICK * step
        one = _evaluate(first, now, update_plan=True)
        two = _evaluate(second, now, update_plan=True)
        assert {
            k: (v["activity"], v["furniture_id"], v["pet_bed_step"])
            for k, v in one.items()
        } == {
            k: (v["activity"], v["furniture_id"], v["pet_bed_step"])
            for k, v in two.items()
        }


def test_dog_cushion_is_used_only_by_one_dog_at_a_time(hass):
    dogs = [
        _pet("a", "dog", 90),
        _pet("b", "dog_shiba", 90),
        _pet("c", "dog_husky", 90),
    ]
    cat = _pet("d", "cat", 90)
    runtime = _runtime(hass, [*dogs, cat], kinds=("dog_cushion",))
    seen = set()
    for tick in range(200):
        views = _evaluate(runtime, _at(12) + TICK * tick, update_plan=True)
        users = [
            view for view in views.values() if view["furniture_kind"] == "dog_cushion"
        ]
        assert len(users) <= 1
        assert all(view["kind"] in ("dog", "dog_shiba", "dog_husky") for view in users)
        seen.update(view["kind"] for view in users)
    assert seen


def test_cat_props_are_used_without_dogs_or_shared_seats(hass):
    residents = [
        _pet("cat1", "cat", 90),
        _pet("cat2", "cat", 90),
        _pet("dog", "dog", 90),
    ]
    runtime = _runtime(
        hass, residents, kinds=("scratching_post", "cardboard_box", "rug")
    )
    seen = set()
    for tick in range(480):
        views = _evaluate(runtime, _at(12) + TICK * tick, update_plan=True)
        used = [
            view
            for view in views.values()
            if view["furniture_kind"] in ("scratching_post", "cardboard_box")
        ]
        assert all(view["kind"] == "cat" for view in used)
        assert len({view["furniture_id"] for view in used}) == len(used)
        seen.update((view["furniture_kind"], view["cat_prop_step"]) for view in used)
    assert {
        ("scratching_post", "scratch"),
        ("scratching_post", "stretch"),
        ("cardboard_box", "hide"),
        ("cardboard_box", "peek"),
    } <= seen


def test_pet_pairs_claim_one_person_and_prop_and_release(hass):
    residents = [
        _person("owner", energy=90),
        _pet("cat", energy=90),
        _pet("other", energy=90),
        _pet("dog", "dog_shiba", 90),
    ]
    runtime = _runtime(hass, residents, kinds=("cat_wand", "dog_cushion"))
    seen = set()
    for tick in range(480):
        now = _at(12) + TICK * tick
        views = _evaluate(runtime, now, update_plan=True)
        pair = [v for v in views.values() if v.get("pet_step")]
        if not pair:
            continue
        assert len(pair) == 2
        read = _evaluate(runtime, now)
        for view in pair:
            assert read[view["id"]].get("pet_step") == view["pet_step"]
            assert (
                runtime.apartment.residents[view["id"]].planned_activity
                == "shared_game"
            )
        owner = views["owner"]
        pet = views[owner["pet_partner_id"]]
        assert pet["pet_partner_id"] == "owner"
        assert owner["furniture_id"] == pet["furniture_id"]
        seen.add(
            (pet["kind"], owner["furniture_kind"], owner["pet_step"], pet["pet_step"])
        )
        if len(seen) == 2:
            del runtime.apartment.residents["owner"]
            assert not any(v.get("pet_step") for v in _evaluate(runtime, now).values())
            break
    assert seen == {
        ("cat", "cat_wand", "wave", "pounce"),
        ("dog_shiba", "dog_cushion", "stroke", "nuzzle"),
    }


def test_wand_with_rug_respects_room_and_urgent_needs(hass):
    owner = _person("owner", energy=90)
    cat = _pet("cat", energy=90)
    runtime = _home(hass, [owner, cat], {"home": ("cat_wand", "rug"), "away": ()})
    for tick in range(120):
        now = _at(12) + TICK * tick
        views = _evaluate(runtime, now)
        if views["cat"].get("pet_step"):
            assert views["owner"]["seat_index"] is None
            owner.room_id = "away"
            views = _evaluate(runtime, now)
            if views["owner"]["current_room_id"] == "home":
                # They came over to play on the rug: that is no other room.
                owner.room_id = "home"
                continue
            assert not views["cat"].get("pet_step")
            owner.room_id = "home"
            owner.hunger = 10
            assert not _evaluate(runtime, now)["cat"].get("pet_step")
            return
    raise AssertionError("the rug prevented wand play")
