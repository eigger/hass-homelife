"""Exercise leisure object interactions."""

import pytest

from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_perception import Reading
from custom_components.homelife.room_snapshot import _ice_cream_weather, _stars_out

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
