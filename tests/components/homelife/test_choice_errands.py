"""The room of an errand must not depend on an ordinary leisure visit."""

import pytest

from custom_components.homelife import routine
from custom_components.homelife.planner import round as planning_round
from custom_components.homelife.planner import tick

from .choice_engine import _place
from .helpers import evaluate, preview
from .test_pet_bed import TICK, _at, _home, _person


@pytest.mark.parametrize(
    ("kind", "expected"),
    [
        ("washer", ["laundry", "laundry"]),
        ("dryer", ["fold_laundry", "fold_laundry"]),
        ("plant", ["water_plant", "water_plant"]),
        ("bathtub", ["bathe", "bathe"]),
        ("shower_booth", ["shower", "shower"]),
        ("pet_bowl", ["refill_bowl"]),
        ("humidifier", ["refill_water"]),
    ],
)
def test_errand_without_a_visit(hass, monkeypatch, kind, expected):
    monkeypatch.setattr(routine, "visit_index", lambda slot: None)
    monkeypatch.setattr(tick, "_tank_due", lambda *args: True)
    rooms = {"home": ("sofa",), "away": (kind, "chair")}
    start = _at(12)
    runtime = _home(hass, [_person("a", energy=80)], rooms, start)
    target = f"away_{kind}0"
    if kind == "pet_bowl":
        runtime.apartment.set_bowl_level(target, 0)
    seen = []
    for step in range(12):
        now = start + step * TICK
        [view] = runtime._evaluate_residents(now, set(rooms))
        [read] = preview(runtime, now + 30, set(rooms))
        assert _place(read) == _place(view)
        if not seen and view["activity"] != expected[0]:
            continue
        assert view["current_room_id"] == "away"
        assert view["furniture_id"] == target
        seen.append(view["activity"])
        if kind == "shower_booth":
            assert view["shower_step"] == ("shower" if len(seen) == 1 else "dry")
        if len(seen) == len(expected):
            break
    assert seen == expected


def _brew(hass, monkeypatch):
    rooms = {"home": ("coffee_machine",), "away": ("chair",)}
    start = _at(12)
    runtime = _home(hass, [_person("a", energy=80)], rooms, start)
    monkeypatch.setattr(planning_round, "resident_room", lambda *args: "home")
    for step in range(40):
        now = start + step * TICK
        [view] = runtime._evaluate_residents(now, set(rooms))
        if view["coffee_stage"] == "brew":
            return runtime, now
    raise AssertionError("no coffee")


def test_sip_stays_in_the_brew_room_for_one_tick(hass, monkeypatch):
    runtime, now = _brew(hass, monkeypatch)
    monkeypatch.setattr(planning_round, "resident_room", lambda *args: "away")
    rooms = {"home", "away"}
    for plan, seconds in [(False, 0), (True, 0), (False, 30), (True, 30)]:
        [view] = evaluate(runtime, now + TICK + seconds, rooms, plan=plan)
        assert (view["current_room_id"], view["coffee_stage"]) == ("home", "sip")
    [after] = runtime._evaluate_residents(now + 2 * TICK, rooms)
    assert after["coffee_stage"] is None


@pytest.mark.parametrize("removed", [False, True])
def test_no_sip_after_a_gap_or_a_replaced_machine(hass, monkeypatch, removed):
    runtime, now = _brew(hass, monkeypatch)
    if removed:
        item = runtime.apartment.furniture.pop("home_coffee_machine0")
        item.id = "replacement"
        runtime.apartment.furniture[item.id] = item
    at = now + TICK * (1 if removed else 3)
    for plan in (False, True, False):
        [view] = evaluate(runtime, at, {"home", "away"}, plan=plan)
        assert view["coffee_stage"] is None


def test_mixed_rooms_ignore_furniture_insertion_order(hass, monkeypatch):
    monkeypatch.setattr(routine, "visit_index", lambda slot: None)
    rooms = {
        "home": ("sofa",),
        "bath": ("bathtub", "chair"),
        "laundry": ("washer", "chair"),
    }
    now = _at(12)
    runtime = _home(hass, [_person("a", energy=80)], rooms, now)
    [previewed] = preview(runtime, now, set(rooms))
    runtime.apartment.furniture = dict(reversed(runtime.apartment.furniture.items()))
    [plan] = runtime._evaluate_residents(now, set(rooms))
    assert _place(previewed) == _place(plan) == ("bath", "bathe", "bath_bathtub0")


@pytest.mark.parametrize("hour", [12, 18])
def test_finish_the_bath_before_another_errand(hass, monkeypatch, hour):
    monkeypatch.setattr(routine, "visit_index", lambda slot: None)
    rooms = {"home": ("sofa",), "away": ("bathtub", "pet_bowl", "chair")}
    now = _at(hour) - TICK if hour == 18 else _at(hour)
    runtime = _home(hass, [_person("a", energy=80)], rooms, now)
    [first] = runtime._evaluate_residents(now, set(rooms))
    assert first["activity"] == "bathe"
    runtime.apartment.set_bowl_level("away_pet_bowl1", 0)
    for commit, delay in ((False, 0), (True, 0), (False, 30), (True, 30)):
        [view] = evaluate(runtime, now + TICK + delay, set(rooms), plan=commit)
        assert _place(view) == _place(first)


@pytest.mark.parametrize("kind", ["shower_booth", "bathtub"])
def test_second_tick_stays_with_the_first_bather(hass, monkeypatch, kind):
    monkeypatch.setattr(routine, "visit_index", lambda slot: None)
    rooms = {"home": ("sofa",), "away": (kind, "chair")}
    now = _at(12)
    a, b = (_person(who, energy=80) for who in "ab")
    a.fun = 35
    runtime = _home(hass, [a, b], rooms, now)

    def look(at, plan):
        views = evaluate(runtime, at, set(rooms), plan=plan)
        return {v["id"]: (_place(v), v["shower_step"]) for v in views}

    first = look(now, True)
    assert first["b"][0][2] == f"away_{kind}0"
    a.fun = 90
    second = look(now + TICK, True)
    assert second["b"][0] == first["b"][0]
    if kind == "shower_booth":
        assert second["b"][1] == "dry"
    assert look(now + TICK + 30, False) == second


def test_a_taken_humidifier_falls_back_without_claiming_a_seat():
    from types import SimpleNamespace

    from custom_components.homelife.planner.rules import chores
    from custom_components.homelife.planner.seats import _Seats

    member = SimpleNamespace(id="a")
    unit = SimpleNamespace(id="tank", kind="humidifier")
    seats = _Seats()
    free = chores.tank(member, seats, "home", "refill_water", unit)
    assert (free.activity, free.target_id) == ("refill_water", "tank")
    assert seats.empty(unit)
    seats.take(unit, "b", whole=True)
    busy = chores.tank(member, seats, "home", "refill_water", unit)
    assert (busy.activity, busy.target_id) == ("rest", None)
