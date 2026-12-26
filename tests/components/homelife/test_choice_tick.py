"""CHOICE-02-A: planning is the only writer of activity inputs."""

import pytest

from .choice_engine import _place
from .test_pet_bed import TICK, _at, _home, _person


@pytest.mark.parametrize("kind", ["person_casual", "cat", "mori", "robot"])
def test_first_read_does_not_start_a_plan(hass, kind):
    now = _at(12)
    member = _person("a", kind, energy=80)
    rooms = {"home": ("sofa", "computer", "rug")}
    runtime = _home(hass, [member], rooms, now - TICK)
    member.planned_activity = None

    def look(at, plan=False):
        [view] = runtime._evaluate_residents(at, set(rooms), update_plan=plan)
        return _place(view)

    first = look(now)
    assert member.planned_activity is None
    assert member.needs_updated_at == now - TICK
    assert not runtime._activity_turns
    assert not runtime._activity_before
    assert look(now, True) == first
    assert member.planned_activity is not None
    assert look(now + 30) == look(now) == first
    assert look(now + TICK - 1, True) == first
    assert runtime._activity_before == {"a": None}
    previous = member.planned_activity
    look(now + TICK, True)
    assert runtime._activity_before == {"a": previous}


def test_first_read_previews_a_project_without_starting_it(hass):
    now = _at(12)
    member = _person("a", "mori", energy=80)
    member.fun = 80
    runtime = _home(hass, [member], {"home": ("rug", "desk")}, now)

    def look(plan=False):
        [view] = runtime._evaluate_residents(now, {"home"}, update_plan=plan)
        return _place(view)

    assert look() == look() == ("home", "create", "desk1")
    assert member.creative.goal is None
    assert look(True) == look() == ("home", "create", "desk1")
    assert member.creative.goal is not None


def test_first_read_never_commits_an_outdoor_offer(hass, monkeypatch):
    from custom_components.homelife import creativity

    now = _at(12)
    member = _person("a", "mori", energy=80)
    member.fun = 80
    runtime = _home(hass, [member], {"home": ("rug", "desk")}, now)
    offers = []

    def outdoor(home, kind):
        offers.append(kind)
        return True

    monkeypatch.setattr(creativity, "outdoors", outdoor)
    runtime._evaluate_residents(now, {"home"}, update_plan=False)
    assert offers
    assert member.creative.goal is None


def test_an_arrival_does_not_restart_another_residents_nap(hass):
    member = _person("a", "robot", energy=40)
    member.fun = 50
    rooms = {"home": ("sofa", "computer", "rug"), "other": ("bed",)}
    runtime = _home(hass, [member], rooms, _at(12))
    now = _at(12) + 18 * TICK

    def look(plan):
        views = runtime._evaluate_residents(now, set(rooms), update_plan=plan)
        return {v["id"]: _place(v) for v in views}

    first = look(True)["a"]
    assert first[2] == "home_sofa0"
    guest = _person("z", energy=10)
    guest.room_id = "other"
    runtime.apartment.residents["z"] = guest
    assert look(False)["a"] == look(True)["a"] == first
    assert runtime._activity_before == {"a": None, "z": None}


def test_same_instant_replan_keeps_the_bed_after_fleeing(hass, monkeypatch):
    from custom_components.homelife.apartment import ResidentMember
    from custom_components.homelife.room_perception import Reading

    now = _at(9)
    member = ResidentMember(
        "a", "a", "person_casual", "home", energy=10, hunger=95, fun=80
    )
    rooms = {"home": ("bed",), "kitchen": ("sofa",)}
    runtime = _home(hass, [member], rooms, now)
    monkeypatch.setattr(runtime, "_lit_rooms", lambda: set(rooms))
    monkeypatch.setattr(
        runtime,
        "_room_temperature_readings",
        lambda now: {
            room: Reading(value, "real", 0.0, True)
            for room, value in (("home", 12.0), ("kitchen", 22.0))
        },
    )
    [plan] = runtime._advance_world(now)
    assert member.refuge and _place(plan)[2] == "kitchen_sofa0"
    for update in (False, True, False):
        [view] = runtime._evaluate_residents(now, set(rooms), update_plan=update)
        assert _place(view) == _place(plan)


def test_air_refuge_is_not_a_utility_visit(hass, monkeypatch):
    now = _at(12)
    member = _person("a", energy=80)
    rooms = {"home": ("sofa",), "util": ("washer",)}
    runtime = _home(hass, [member], rooms, now)
    monkeypatch.setattr(runtime, "_air_refuge", lambda *args: "util")
    for plan in (True, False):
        [view] = runtime._evaluate_residents(now, set(rooms), update_plan=plan)
        assert view["current_room_id"] == "util"


def test_a_running_machine_does_not_start_a_different_job_after_hours(
    hass, monkeypatch
):
    from custom_components.homelife import cycles

    now = _at(19)
    member = _person("a", energy=80)
    rooms = {"home": ("sofa",), "util": ("washer", "plant")}
    runtime = _home(hass, [member], rooms, now)
    item = "util_washer0"
    runtime._chore_log.claims[item] = ("a", item, int(now // TICK) - 1)
    monkeypatch.setattr(cycles, "current", lambda *args: "running")
    for plan in (True, False):
        [view] = runtime._evaluate_residents(now, set(rooms), update_plan=plan)
        assert view["current_room_id"] == "home"
        assert view["activity"] not in ("laundry", "water_plant")
