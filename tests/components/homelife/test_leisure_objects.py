"""Exercise leisure object interactions."""

import pytest

from custom_components.homelife.planner.rules.hobbies import HUMAN_LEISURE_SCHEDULE
from custom_components.homelife.planner.rules.leisure import (
    _ice_cream_weather,
    _stars_out,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_perception import Reading

from .test_pet_bed import TICK, _at, _evaluate, _person, _pet, _runtime


def test_exercise_objects_are_used_by_people_not_pets(hass):
    residents = [_person("person", energy=90), _pet("cat", "cat", 90)]
    runtime = _runtime(
        hass, residents, kinds=("dumbbells", "exercise_mat", "treadmill", "rug")
    )
    seen = set()
    for tick in range(480):
        views = _evaluate(runtime, _at(12) + TICK * tick, update_plan=True)
        for view in views.values():
            if view["exercise_step"]:
                assert view["kind"].startswith("person_")
                seen.add((view["furniture_kind"], view["exercise_step"]))
    assert {
        ("dumbbells", "lift"),
        ("dumbbells", "rest"),
        ("exercise_mat", "stretch"),
        ("exercise_mat", "yoga"),
        ("exercise_mat", "rest"),
        ("treadmill", "walk"),
        ("treadmill", "run"),
        ("treadmill", "rest"),
    } <= seen


def test_equipment_only_and_shared_occupancy(hass):
    residents = [_person("a", energy=90), _person("b", energy=90)]
    runtime = _runtime(
        hass, residents, kinds=("dumbbells", "exercise_mat", "treadmill")
    )
    used = set()
    for tick in range(480):
        views = _evaluate(runtime, _at(12) + TICK * tick, update_plan=True)
        exercises = [view for view in views.values() if view["exercise_step"]]
        assert len({view["furniture_id"] for view in exercises}) == len(exercises)
        used.update(view["furniture_kind"] for view in exercises)
    assert used == {"dumbbells", "exercise_mat", "treadmill"}


def test_household_objects_and_turntable_are_person_only(hass):
    residents = [_person("person", energy=90), _pet("pet", "dog", 90)]
    runtime = _runtime(
        hass,
        residents,
        kinds=("shoe_cabinet", "trash_bin", "turntable", "chair", "rug"),
    )
    seen = set()
    for tick in range(530):
        views = _evaluate(runtime, _at(12) + TICK * tick, update_plan=True)
        for view in views.values():
            if view["household_step"]:
                assert view["kind"].startswith("person_")
                seen.add((view["furniture_kind"], view["household_step"]))
    assert {
        ("shoe_cabinet", "shoes"),
        ("trash_bin", "bag"),
        ("turntable", "music"),
    } <= seen


def test_hobby_steps_are_available_to_people_only(hass):
    runtime = _runtime(
        hass,
        [_person("a", energy=90), _person("b", energy=90), _pet("cat", "cat", 90)],
        kinds=("piano", "guitar", "easel", "aquarium", "planter_box"),
    )
    seen = set()
    for tick in range(530):
        views = _evaluate(runtime, _at(12) + TICK * tick, update_plan=True)
        busy = set()
        for view in views.values():
            if step := view["household_step"]:
                assert view["kind"].startswith("person_")
                assert view["furniture_id"] not in busy
                busy.add(view["furniture_id"])
                seen.add(step)
    assert seen == {
        "piano",
        "water",
        "harvest",
        "fish",
        "paint",
        "sow",
        "guitar",
        "admire",
        "clean_tank",
        "feed_fish",
    }


PASTIMES = {
    "comic_shelf": ["comic", "comic_laugh"],
    "sewing_machine": ["cut_cloth", "sew", "show_sewing"],
    "telescope": ["focus_scope", "stargaze", "point_star"],
    "camera": ["frame_shot", "take_photo", "check_photo"],
    "headphone_stand": ["headphones_pick", "headphones", "headphones_groove"],
    "blender": ["blend", "juice"],
    "food_waste_bin": ["scrape_plate"],
    "ironing_board": ["lay_shirt", "iron", "show_shirt"],
    "cleaning_cabinet": ["take_cloth", "wipe", "return_cloth"],
    "storage_box": ["search_box", "found_item"],
    "robot_vacuum": ["take_dustbin", "empty_dustbin"],
}


def _pastime_steps(hass, kinds, hour, ticks=53, who=("a", "b")):
    """Steps by object over one cycle, keeping needs level so nobody goes to bed."""
    people = [_person(name, energy=90) for name in who]
    runtime = _runtime(hass, [*people, _pet("cat", "cat", 90)], kinds=kinds)
    seen = {}
    for tick in range(ticks):
        for person in people:
            person.energy = person.hunger = person.fun = 90
        views = _evaluate(runtime, _at(hour) + TICK * tick, update_plan=True)
        used = [view for view in views.values() if view["household_step"]]
        assert len({view["furniture_id"] for view in used}) == len(used)
        for view in used:
            assert view["kind"].startswith("person_")
            seen.setdefault(view["furniture_kind"], []).append(
                (view["id"], view["household_step"])
            )
    return seen


@pytest.mark.parametrize("kind", PASTIMES)
def test_pastime_steps_run_in_order(hass, kind):
    seen = _pastime_steps(hass, (kind, "chair"), 21, ticks=159, who=("a",))[kind]
    steps = [step for _, step in seen]
    assert set(steps) == set(PASTIMES[kind])
    first = steps.index(PASTIMES[kind][0])
    assert steps[first : first + len(PASTIMES[kind])] == PASTIMES[kind]


def test_objects_share_all_of_their_ticks_or_none():
    rows = list(HUMAN_LEISURE_SCHEDULE.items())
    for index, (kind, ticks) in enumerate(rows):
        for other, theirs in rows[index + 1 :]:
            if common := ticks.keys() & theirs.keys():
                assert ticks.keys() == theirs.keys(), (kind, other, common)
                assert not {kind, other} & {"telescope", "ice_cream_freezer"}


@pytest.mark.parametrize(
    ("kinds", "cycles"),
    [
        (("sewing_machine", "ironing_board"), 6),
        (("easel", "cleaning_cabinet"), 6),
        (("trash_bin", "storage_box"), 6),
        (("shoe_cabinet", "robot_vacuum"), 6),
    ],
)
def test_objects_with_the_same_ticks_take_turns(hass, kinds, cycles):
    person = _person("a", energy=90)
    runtime = _runtime(hass, [person], kinds=(*kinds, "chair"))
    first = min(HUMAN_LEISURE_SCHEDULE[kinds[0]])
    tick = _at(8) // TICK
    tick += (first - tick - ord("a")) % 53
    turns = []
    for cycle in range(cycles):
        run = []
        for step in range(-1, len(HUMAN_LEISURE_SCHEDULE[kinds[0]])):
            person.energy = person.hunger = person.fun = 90
            now = (tick + 53 * cycle + step) * TICK
            view = _evaluate(runtime, now, update_plan=True)["a"]
            if view["household_step"]:
                run.append(view["household_step"])
        for kind in kinds:
            # Only ever steps of one object, whatever chore came in between.
            if run and set(run) <= set(HUMAN_LEISURE_SCHEDULE[kind].values()):
                turns.append((cycle, kind))
                break
        else:
            assert not run, run
    assert {kind for _, kind in turns} == set(kinds)
    even = {kind for cycle, kind in turns if cycle % 2 == 0}
    odd = {kind for cycle, kind in turns if cycle % 2}
    assert len(even) == len(odd) == 1 and even != odd


def _run_of(hass, kind, others, step, prepare=None, who=("a",)):
    """The view of a person at one step of an object, or None if it never came."""
    people = [_person(name, energy=90) for name in who]
    runtime = _runtime(hass, people, kinds=(kind, *others))
    if prepare:
        prepare(runtime)
    for tick in range(53 * 3):
        for person in people:
            person.energy = person.hunger = person.fun = 90
        views = _evaluate(runtime, _at(9) + TICK * tick, update_plan=True)
        for view in views.values():
            if view["household_step"] == step:
                return view
    return None


def test_the_cloth_is_used_on_other_furniture(hass):
    for others, place in (
        (("dresser",), "dresser"),
        (("side_table", "chair"), "side_table"),
        (("chair",), "cleaning_cabinet"),
    ):
        view = _run_of(hass, "cleaning_cabinet", others, "wipe")
        assert view["furniture_kind"] == place
        assert view["activity"] == "rest"
        back = _run_of(hass, "cleaning_cabinet", others, "return_cloth")
        assert back["furniture_kind"] == "cleaning_cabinet"


@pytest.mark.parametrize("who", [("ab", "ba"), ("a", "b"), ("b", "a", "c"), ("a", "n")])
@pytest.mark.parametrize(
    ("kinds", "steps"),
    [
        (
            ("cleaning_cabinet", "dresser", "side_table"),
            ["take_cloth", "wipe", "return_cloth"],
        ),
        (("cleaning_cabinet", "table"), ["take_cloth", "wipe", "return_cloth"]),
        (("robot_vacuum", "trash_bin"), ["take_dustbin", "empty_dustbin"]),
    ],
)
def test_one_cloth_and_one_dustbin_go_round(hass, who, kinds, steps):
    """The same phase or a tick apart: one person has it from the first step to the last."""
    people = [_person(name, energy=90) for name in who]
    runtime = _runtime(hass, people, kinds=(*kinds, "chair"))
    runs, holder, done = 0, None, 0
    for tick in range(53 * 8):
        for person in people:
            person.energy = person.hunger = person.fun = 90
        now = _at(8) + TICK * tick
        views = _evaluate(runtime, now, update_plan=True)
        read = _evaluate(runtime, now)
        using = [v for v in views.values() if v["household_step"] in steps]
        assert len(using) <= 1
        for view in using:
            for key in ("household_step", "furniture_id", "household_source_id"):
                assert read[view["id"]][key] == view[key]
            at = steps.index(view["household_step"])
            assert at == 0 or (holder, done) == (view["id"], at)
            holder, done = view["id"], at + 1
            runs += done == len(steps)
            if view["furniture_kind"] in kinds[1:]:
                assert view["household_source_id"] == f"{kinds[0]}0"
                assert [
                    v["id"]
                    for v in views.values()
                    if v["furniture_id"] == view["furniture_id"]
                ] == [view["id"]]
            else:
                assert view["household_source_id"] is None
        if not using:
            holder, done = None, 0
    assert runs >= 3


def test_the_wiped_furniture_changes_even_when_turns_are_shared(hass):
    kinds = ("easel", "cleaning_cabinet", "dresser", "side_table")
    person = _person("a", energy=90)
    runtime = _runtime(hass, [person], kinds=kinds)
    seen = set()
    for tick in range(53 * 8):
        person.energy = person.hunger = person.fun = 90
        view = _evaluate(runtime, _at(8) + TICK * tick, update_plan=True)["a"]
        if view["household_step"] == "wipe":
            seen.add(view["furniture_kind"])
    assert seen == {"dresser", "side_table"}


@pytest.mark.parametrize("states", [("docked", "cleaning"), ("cleaning", "docked")])
def test_a_robot_that_leaves_does_not_change_the_turn(hass, states):
    person = _person("a", energy=90)
    runtime = _runtime(hass, [person], kinds=("shoe_cabinet", "robot_vacuum", "chair"))
    runtime.apartment.bindings["furniture:robot_vacuum1"] = "vacuum.robot"
    tick = _at(8) // TICK
    tick += (25 - tick - ord("a")) % 53
    shoes, robot = set(), set()
    for cycle in range(8):
        steps = []
        for step, state in enumerate(states):
            hass.states.async_set("vacuum.robot", state)
            person.energy = person.hunger = person.fun = 90
            now = (tick + 53 * cycle + step) * TICK
            view = _evaluate(runtime, now, update_plan=True)["a"]
            steps.append(view["household_step"])
        shoes |= {cycle % 2} if "shoes" in steps else set()
        robot |= {cycle % 2} if "take_dustbin" in steps else set()
        assert "empty_dustbin" not in steps
    # Only ever its own cycles, and the shoes never fill in for the robot.
    assert len(shoes) == 1 and not shoes & robot
    assert bool(robot) is (states[0] == "docked")


def test_the_dustbin_is_emptied_into_the_trash(hass):
    view = _run_of(hass, "robot_vacuum", ("trash_bin", "chair"), "empty_dustbin")
    assert view["furniture_kind"] == "trash_bin"
    view = _run_of(hass, "robot_vacuum", ("chair",), "empty_dustbin")
    assert view["furniture_kind"] == "robot_vacuum"


@pytest.mark.parametrize(
    ("state", "used"),
    [
        ("docked", True),
        ("cleaning", False),
        ("returning", False),
        ("idle", False),
        ("unavailable", False),
        (None, False),
    ],
)
def test_a_real_robot_gives_its_dustbin_only_in_the_dock(hass, state, used):
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    if state:
        hass.states.async_set("vacuum.robot", state)

    def bind(runtime):
        runtime.apartment.bindings["furniture:robot_vacuum0"] = "vacuum.robot"

    view = _run_of(hass, "robot_vacuum", ("chair",), "take_dustbin", bind)
    assert bool(view) is used
    assert not calls


def test_telescope_waits_for_a_clear_night(hass):
    assert "telescope" not in _pastime_steps(hass, ("telescope", "chair"), 12)
    hass.states.async_set("weather.home", "clear-night")
    assert "telescope" in _pastime_steps(hass, ("telescope", "chair"), 21)


def test_ice_cream_is_for_hot_rooms(hass, monkeypatch):
    kinds = ("ice_cream_freezer", "chair")
    readings = {}
    monkeypatch.setattr(
        RoomRuntime, "_room_temperature_readings", lambda self, now: readings
    )
    readings["home"] = Reading(29.0, "real", 0.0, True)
    seen = _pastime_steps(hass, kinds, 12, ticks=106, who=("a",))
    steps = [step for _, step in seen["ice_cream_freezer"]]
    first = steps.index("pick_ice_cream")
    assert steps[first : first + 2] == ["pick_ice_cream", "ice_cream"]
    readings["home"] = Reading(21.0, "real", 0.0, True)
    assert not _pastime_steps(hass, kinds, 12, ticks=106, who=("a",))


def test_the_season_decides_without_a_thermometer():
    old = Reading(31.0, "real", 7 * 3600.0, True)
    for month, reading, hot in (
        (7, None, True),
        (12, None, False),
        (12, old, False),
        (7, Reading(), True),
        (1, Reading(26.0, "real", 0.0, True), True),
        (8, Reading(25.9, "real", 0.0, True), False),
    ):
        assert _ice_cream_weather(month, reading) is hot


def test_stars_need_darkness_and_open_sky():
    for hour, weather, out in (
        (20, None, True),
        (4, "clear-night", True),
        (23, "partlycloudy", True),
        (5, None, False),
        (19, None, False),
        (22, "rainy", False),
        (22, "cloudy", False),
        (22, "windy-variant", False),
    ):
        assert _stars_out(hour, weather) is out


def test_pastime_ends_when_its_object_is_removed(hass):
    person = _person("a", energy=90)
    runtime = _runtime(hass, [person], kinds=("sewing_machine", "chair"))
    for tick in range(106):
        person.energy = person.hunger = person.fun = 90
        now = _at(12) + TICK * tick
        view = _evaluate(runtime, now, update_plan=True)["a"]
        if view["household_step"] == "cut_cloth":
            break
    else:
        raise AssertionError("nobody sewed")
    del runtime.apartment.furniture[view["furniture_id"]]
    after = _evaluate(runtime, now + TICK, update_plan=True)["a"]
    assert after["household_step"] is None
    assert after["furniture_kind"] != "sewing_machine"
