"""The cat tree: a cat climbs it, looks round from the top and comes down."""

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
TREE = "cat_tree0"
ORDER = ("climb", "perch", "descend")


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
    furniture = {}
    for name, kinds in rooms.items():
        for n, kind in enumerate(kinds):
            item_id = f"{name}_{kind}{n}" if len(rooms) > 1 else f"{kind}{n}"
            furniture[item_id] = Furniture(item_id, name, kind, 30 + 20 * n, 40)
    runtime.apartment = Apartment(
        spaces=spaces,
        doors=[],
        furniture=furniture,
        residents={item.id: item for item in residents},
    )
    return runtime


def _runtime(hass, residents, kinds=("cat_tree",), start=None):
    return _home(hass, residents, {"home": kinds}, start)


def _person(resident_id, kind="person_casual", energy=90):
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


def _pet(resident_id, kind="cat", energy=90, fun=30):
    """A playful pet that wants to play (its fun is low), awake and fed."""
    return ResidentMember(
        resident_id,
        resident_id,
        kind,
        "home",
        personality="playful",
        energy=energy,
        hunger=95,
        fun=fun,
    )


def _evaluate(runtime, now, lit=("home",), update_plan=False):
    return {
        item["id"]: item for item in evaluate(runtime, now, set(lit), plan=update_plan)
    }


KEYS = ("activity", "furniture_id", "cat_tree_step", "x", "y")


def _both(runtime, now, lit=("home",)):
    """The plan tick of a slot and a read of the same slot, which must agree."""
    planned = _evaluate(runtime, now, lit, update_plan=True)
    read = _evaluate(runtime, now, lit)
    for who, view in planned.items():
        for key in KEYS:
            assert read[who][key] == view[key], (who, key, now)
    return planned


def _run(runtime, start, count, lit=("home",), replans=0):
    """The views of every resident over ``count`` slots (with extra world advances)."""
    trace = {who: [] for who in runtime.apartment.residents}
    for step in range(count):
        now = start + TICK * step
        for extra in range(replans):
            runtime._advance_world(now + extra, schedule_save=False)
        runtime._advance_world(now, schedule_save=False)
        for who, view in _both(runtime, now, lit).items():
            trace[who].append(view)
    return trace


def _check_steps(trace, tree_kind="cat_tree"):
    """A perch only follows a climb, a descent only a perch, on the tick before."""
    seen = set()
    for who, views in trace.items():
        for tick, view in enumerate(views):
            step = view["cat_tree_step"]
            seen.add(step)
            if step is None:
                assert view["furniture_kind"] != tree_kind, (who, tick)
                continue
            assert view["furniture_kind"] == tree_kind, (who, tick)
            assert view["activity"] == "play", (who, tick)
            if step != "climb":
                before = views[tick - 1]
                assert before["cat_tree_step"] == ORDER[ORDER.index(step) - 1], (
                    "orphan",
                    who,
                    tick,
                    step,
                )
                assert before["furniture_id"] == view["furniture_id"], (who, tick)
            else:
                assert views[tick - 1]["cat_tree_step"] is None or tick == 0
    return seen


# --- the kind -------------------------------------------------------------------


def test_cat_tree_is_a_small_placeable_kind():
    width, depth = FURNITURE_SIZES["cat_tree"]
    assert 8 <= width <= 16 and 8 <= depth <= 16


def test_the_tree_is_saved_like_any_furniture():
    apartment = Apartment(
        spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
        doors=[],
        furniture={TREE: Furniture(TREE, "home", "cat_tree", 50, 50)},
    )
    restored = Apartment.restore(apartment.dump())
    assert restored.furniture[TREE].kind == "cat_tree"


# --- using it -------------------------------------------------------------------


def test_a_cat_climbs_perches_and_comes_down(hass):
    runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug", "sofa"))
    trace = _run(runtime, _at(12), 80)
    assert {"climb", "perch", "descend"} <= _check_steps(trace)
    steps = [view["cat_tree_step"] for view in trace["a"]]
    for index, step in enumerate(steps):
        if step == "climb" and index + 3 <= len(steps):
            assert steps[index : index + 3] == list(ORDER), index
    for view in trace["a"]:
        if view["cat_tree_step"]:
            assert view["furniture_id"] == TREE
            assert (view["x"], view["y"]) != (None, None)


def test_the_steps_are_a_play_so_fun_recovers_as_it_did(hass):
    runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug"))
    plain = _runtime(hass, [_pet("a")], ("rug",))
    trace = _run(runtime, _at(12), 80)
    base = _run(plain, _at(12), 80)
    assert [v["activity"] for v in trace["a"]] == [v["activity"] for v in base["a"]]
    assert runtime.apartment.residents["a"].fun == plain.apartment.residents["a"].fun


def test_only_cats_use_the_tree(hass):
    pets = [
        _pet("a", "dog"),
        _pet("b", "dog_shiba"),
        _pet("c", "dog_husky"),
        _pet("d", "fox"),
        _person("p", energy=60),
        _person("q", "person_athletic", energy=60),
    ]
    runtime = _runtime(hass, pets, ("cat_tree", "rug", "sofa"))
    for views in _run(runtime, _at(12), 120).values():
        for view in views:
            assert view["cat_tree_step"] is None
            assert view["furniture_kind"] != "cat_tree"


def test_homes_without_a_tree_are_unchanged(hass):
    def trace(kinds):
        residents = [
            _pet("a"),
            _pet("b", "dog"),
            _pet("c", "fox", fun=60),
            _person("p", energy=60),
        ]
        runtime = _runtime(hass, residents, kinds)
        return {
            who: [
                (v["activity"], v["furniture_kind"], v["cat_tree_step"]) for v in views
            ]
            for who, views in _run(runtime, _at(12), 100).items()
        }

    for kinds in (("rug", "sofa"), ("sofa",), ("rug",), ()):
        plain = trace(kinds)
        assert all(step is None for _, _, step in plain["a"])
        with_tree = trace((*kinds, "cat_tree"))
        # Dogs, foxes and people never notice the tree.
        for who in ("b", "c", "p"):
            assert with_tree[who] == plain[who], (kinds, who)
        assert any(step for _, _, step in with_tree["a"]), kinds


def test_a_tree_changes_nothing_for_a_cat_that_is_not_playing(hass):
    """A cat busy with a need, or asleep, is where it would have been."""
    # A nap goes on for the whole hour, a meal for its few minutes.
    for energy, hunger, ticks in ((15, 95, 60), (90, 20, 7)):
        cats = [_pet("a", energy=energy, fun=90)]
        cats[0].hunger = hunger
        runtime = _runtime(hass, cats, ("cat_tree", "sofa"))
        for view in _run(runtime, _at(12), ticks)["a"]:
            assert view["cat_tree_step"] is None


# --- more than one cat ----------------------------------------------------------


def test_a_taken_tree_sends_the_second_cat_to_play_on_the_floor(hass):
    # The same letters give the same seed, so both cats want the tree together.
    cats = [_pet("ab"), _pet("ba")]
    runtime = _runtime(hass, cats, ("cat_tree", "rug"))
    trace = _run(runtime, _at(12), 80)
    _check_steps(trace)
    assert any(v["cat_tree_step"] for v in trace["ab"])
    for tick, (first, second) in enumerate(zip(trace["ab"], trace["ba"], strict=True)):
        both = first["cat_tree_step"] and second["cat_tree_step"]
        assert not both, tick
        if first["cat_tree_step"]:
            # The second one just plays, without waiting.
            assert second["activity"] in ("play", "groom", "sit", "rest", "nap")
    assert not any(v["cat_tree_step"] for v in trace["ba"])


def test_overlapping_turns_never_share_the_tree_or_orphan_a_step(hass):
    for parity in range(6):
        cats = [
            _pet("a" * (1 + parity % 2)),
            _pet("b"),
            _pet("c"),
            _pet("d", "dog"),
        ]
        runtime = _runtime(hass, cats, ("cat_tree", "rug"), start=_at(12))
        trace = _run(runtime, _at(12) + TICK * parity, 400, replans=parity % 3)
        seen = _check_steps(trace)
        assert {"climb", "perch", "descend"} <= seen
        for tick in range(400):
            on = [
                who
                for who, views in trace.items()
                if views[tick]["cat_tree_step"] is not None
            ]
            assert len(on) <= 1, (parity, tick, on)


def test_two_trees_take_two_cats(hass):
    cats = [_pet("ab"), _pet("ba")]
    runtime = _runtime(hass, cats, ("cat_tree", "cat_tree", "rug"))
    trace = _run(runtime, _at(12), 80)
    _check_steps(trace)
    for tick in range(80):
        a, b = trace["ab"][tick], trace["ba"][tick]
        if a["cat_tree_step"] and b["cat_tree_step"]:
            assert a["furniture_id"] != b["furniture_id"]
    assert any(v["cat_tree_step"] for v in trace["ba"])


# --- interruptions --------------------------------------------------------------


def _first_climb(runtime, start, limit=60):
    for step in range(limit):
        view = _both(runtime, start + TICK * step)["a"]
        if view["cat_tree_step"] == "climb":
            return step
    raise AssertionError("no climb")


def test_hunger_ends_the_turn_without_an_orphan_descent(hass):
    for after in (1, 2):
        runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug"))
        start = _at(12)
        step = _first_climb(runtime, start)
        for later in range(1, after):
            assert (
                _both(runtime, start + TICK * (step + later))["a"]["cat_tree_step"]
                == ORDER[later]
            )
        runtime.apartment.residents["a"].hunger = 10
        views = [
            _both(runtime, start + TICK * (step + after + extra))["a"]
            for extra in range(8)
        ]
        assert views[0]["cat_tree_step"] is None
        assert views[0]["activity"] in ("cook", "snack", "eat_bowl")
        assert all(view["cat_tree_step"] is None for view in views)


def test_sleepiness_ends_the_turn_without_an_orphan_descent(hass):
    runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug", "bed"))
    start = _at(12)
    step = _first_climb(runtime, start)
    runtime.apartment.residents["a"].energy = 10
    views = [_both(runtime, start + TICK * (step + 1 + k))["a"] for k in range(6)]
    assert views[0]["activity"] in ("sleep", "nap")
    assert all(view["cat_tree_step"] is None for view in views)


def test_a_missed_plan_tick_leaves_no_perch_without_a_climb(hass):
    runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug"))
    start = _at(12)
    step = _first_climb(runtime, start)
    # The tick after the climb is never planned: the perch and the descent cannot show.
    view = _evaluate(runtime, start + TICK * (step + 2), update_plan=True)["a"]
    assert view["cat_tree_step"] is None


def test_deleting_the_tree_mid_turn_moves_the_cat_on_cleanly(hass):
    runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug"))
    start = _at(12)
    step = _first_climb(runtime, start)
    del runtime.apartment.furniture[TREE]
    for later in range(1, 6):
        view = _both(runtime, start + TICK * (step + later))["a"]
        assert view["cat_tree_step"] is None
        assert view["furniture_kind"] != "cat_tree"
    assert not runtime._tree_log


def test_a_resting_cat_is_not_pulled_up_a_tree(hass):
    """A turn replaces only a play: a cat settled on a sofa keeps it on the climb tick."""
    runtime = _runtime(hass, [_pet("a", fun=90)], ("cat_tree", "sofa"))
    trace = _run(runtime, _at(12), 200)
    _check_steps(trace)
    for view in trace["a"]:
        if view["cat_tree_step"] == "climb":
            assert view["activity"] == "play"


# --- rooms and time -------------------------------------------------------------

ROOMS = {
    "den": ("cat_tree", "rug"),
    "kitchen": ("fridge",),
    "bath": ("bathtub",),
    "hall": ("sofa",),
}


def test_turns_in_a_home_with_visits_never_break_a_sequence(hass):
    """A turn keeps clear of the room visit ticks (slot % 4 == 1) in a 4-room home."""
    seen = set()
    for parity in range(6):
        cats = [_pet("a" * (1 + parity % 3)), _pet("b"), _pet("d", "dog")]
        runtime = _home(hass, cats, ROOMS)
        trace = _run(
            runtime,
            _at(12) + TICK * parity,
            500,
            lit=tuple(ROOMS),
            replans=parity % 2,
        )
        seen |= _check_steps(trace)
        for views in trace.values():
            for tick, view in enumerate(views):
                if view["cat_tree_step"]:
                    assert view["current_room_id"] == "den"
                    if view["cat_tree_step"] != "climb":
                        assert views[tick - 1]["current_room_id"] == "den"
    assert {"climb", "perch", "descend"} <= seen


def test_extra_replans_in_a_slot_never_repeat_or_skip_a_step(hass):
    runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug"))
    start = _at(12)
    steps = []
    for step in range(60):
        now = start + TICK * step
        for extra in range(4):
            runtime._advance_world(now + extra, schedule_save=False)
            _evaluate(runtime, now + extra, update_plan=True)
        steps.append(_both(runtime, now)["a"]["cat_tree_step"])
    for index, step in enumerate(steps[:-2]):
        if step == "climb":
            assert steps[index : index + 3] == list(ORDER)
    assert "climb" in steps
    assert steps.count("climb") >= steps.count("perch") >= steps.count("descend")


def test_repeated_reads_in_one_slot_never_advance_the_steps(hass):
    runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug"))
    start = _at(12)
    step = _first_climb(runtime, start)
    now = start + TICK * step
    for _ in range(5):
        assert _evaluate(runtime, now)["a"]["cat_tree_step"] == "climb"


# --- bookkeeping ----------------------------------------------------------------


def test_ordinary_ticks_do_not_dirty_the_world(hass):
    with_tree = _runtime(hass, [_pet("a"), _pet("b", "dog")], ("cat_tree", "rug"))
    plain = _runtime(hass, [_pet("a"), _pet("b", "dog")], ("rug",))
    start = _at(12)
    flags = {"tree": [], "plain": []}
    steps = []
    for step in range(80):
        for name, runtime in (("tree", with_tree), ("plain", plain)):
            runtime._world_dirty = False
            runtime._plan_residents(start + TICK * step)
            flags[name].append(runtime._world_dirty)
        steps.append(_evaluate(with_tree, start + TICK * step)["a"]["cat_tree_step"])
    assert flags["tree"] == flags["plain"]
    assert "climb" in steps


def test_the_tree_log_is_small_and_not_saved(hass):
    runtime = _runtime(hass, [_pet("a")], ("cat_tree", "rug"))
    _run(runtime, _at(12), 200)
    assert len(runtime._tree_log) <= 1
    for entry in runtime._tree_log.values():
        assert not (entry["prev"] or {}).get("prev")
    assert "tree_log" not in str(runtime._storage_data())


def test_the_cat_tree_calls_no_services(hass):
    runtime = _runtime(hass, [_pet("a"), _person("p")], ("cat_tree", "rug"))
    runtime.apartment.bindings[f"furniture:{TREE}"] = "light.hall"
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
        pets = [_pet("a"), _pet("b", fun=45), _pet("c", "dog"), _pet("d", "fox")]
        return _runtime(hass, [_person("p", energy=60), *pets], ("cat_tree", "rug"))

    first, second = scene(), scene()
    start = _at(9)
    for step in range(300):
        now = start + TICK * step
        one = _evaluate(first, now, update_plan=True)
        two = _evaluate(second, now, update_plan=True)
        assert {
            k: (v["activity"], v["furniture_id"], v["cat_tree_step"])
            for k, v in one.items()
        } == {
            k: (v["activity"], v["furniture_id"], v["cat_tree_step"])
            for k, v in two.items()
        }
