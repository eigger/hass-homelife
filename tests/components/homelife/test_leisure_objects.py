"""Exercise leisure object interactions."""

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
