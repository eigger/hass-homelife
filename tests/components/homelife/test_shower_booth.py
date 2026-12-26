"""Shower booth behavior at the normal bath selection."""

from datetime import datetime

from homeassistant.util import dt as dt_util

from custom_components.homelife import room_snapshot
from custom_components.homelife.apartment import (
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime

TICK = 55


def home(hass, kinds, people=("a",)):
    runtime = RoomRuntime(hass)
    start = datetime(2026, 1, 5, 12, tzinfo=dt_util.get_default_time_zone()).timestamp()
    start = int(-(-start // TICK) * TICK)
    runtime.apartment = Apartment(
        spaces={"bath": Space("bath", "bathroom", 0, 0, 3, 3)},
        doors=[],
        furniture={
            f"{kind}{i}": Furniture(f"{kind}{i}", "bath", kind, 30 + 20 * i, 40)
            for i, kind in enumerate(kinds)
        },
        residents={
            who: ResidentMember(
                who,
                who,
                "person_casual",
                "bath",
                energy=95,
                hunger=95,
                fun=95,
                needs_updated_at=start,
            )
            for who in people
        },
    )
    return runtime, start


def plan(runtime, now, update=True):
    return {
        v["id"]: v
        for v in runtime._evaluate_residents(now, {"bath"}, update_plan=update)
    }


def test_booth_round_trips():
    apartment = Apartment.starter().dump()
    apartment["furniture"].append(
        {"id": "shower", "room_id": "home", "kind": "shower_booth", "x": 50, "y": 50}
    )
    assert Apartment.restore(apartment).furniture["shower"].kind == "shower_booth"


def test_shower_then_towel_and_same_slot_reads(hass):
    runtime, start = home(hass, ("shower_booth",))
    stages = []
    for tick in range(40):
        now = start + tick * TICK
        view = plan(runtime, now)["a"]
        assert plan(runtime, now, False)["a"]["shower_step"] == view["shower_step"]
        assert plan(runtime, now)["a"]["shower_step"] == view["shower_step"]
        stages.append(view["shower_step"])
    first = stages.index("shower")
    assert stages[first : first + 2] == ["shower", "dry"]
    assert all(
        stage != "dry" or i > 0 and stages[i - 1] == "shower"
        for i, stage in enumerate(stages)
    )
    assert "shower" not in stages[first + 2 : first + 16]


def test_one_booth_and_bathtub_fallback(hass):
    runtime, start = home(hass, ("shower_booth", "bathtub"), ("a", "b", "c", "d"))
    seen = False
    for tick in range(40):
        views = plan(runtime, start + tick * TICK)
        shower = [v for v in views.values() if v["shower_step"]]
        assert len(shower) <= 1
        if shower and any(
            v["activity"] == "bathe" and v["furniture_kind"] == "bathtub"
            for v in views.values()
        ):
            seen = True
    assert seen


def test_interrupted_shower_never_produces_towel(hass):
    runtime, start = home(hass, ("shower_booth",))
    for tick in range(40):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["shower_step"] == "shower":
            break
    else:
        raise AssertionError("no shower")
    person = runtime.apartment.residents["a"]
    person.energy = 1
    assert plan(runtime, now + TICK)["a"]["shower_step"] is None
    person.energy = 95
    assert plan(runtime, now + 2 * TICK)["a"]["shower_step"] != "dry"


def test_urgent_play_interrupts_shower_before_towel(hass):
    runtime, start = home(hass, ("shower_booth", "rug"))
    for tick in range(80):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["shower_step"] == "shower":
            break
    else:
        raise AssertionError("no shower")
    person = runtime.apartment.residents["a"]
    person.fun = 1
    view = plan(runtime, now + TICK)["a"]
    assert view["activity"] == "play"
    assert view["shower_step"] is None


def test_prior_activity_change_interrupts_shower(hass):
    runtime, start = home(hass, ("shower_booth",))
    for tick in range(40):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["shower_step"] == "shower":
            break
    else:
        raise AssertionError("no shower")
    runtime.apartment.residents["a"].planned_activity = "rest"
    assert plan(runtime, now + TICK)["a"]["shower_step"] != "dry"


def test_shower_on_short_visit_finishes_towel_in_bathroom(hass):
    runtime, start = home(hass, ())
    resident = runtime.apartment.residents["a"]
    resident.room_id = "z_home"
    runtime.apartment.spaces = {
        "a_bath": Space("a_bath", "bathroom", 0, 0, 3, 3),
        "z_home": Space("z_home", "bedroom", 3, 0, 3, 3),
    }
    runtime.apartment.furniture = {
        "booth": Furniture("booth", "a_bath", "shower_booth", 50, 50)
    }
    for tick in range(80):
        now = start + tick * TICK
        view = {
            v["id"]: v
            for v in runtime._evaluate_residents(
                now, {"a_bath", "z_home"}, update_plan=True
            )
        }["a"]
        if view["shower_step"] == "shower":
            break
    else:
        raise AssertionError("no shower on visit")
    assert view["current_room_id"] == "a_bath"
    dry = {
        v["id"]: v
        for v in runtime._evaluate_residents(
            now + TICK, {"a_bath", "z_home"}, update_plan=True
        )
    }["a"]
    assert (dry["current_room_id"], dry["shower_step"]) == ("a_bath", "dry")
    following = {
        v["id"]: v
        for v in runtime._evaluate_residents(
            now + 2 * TICK, {"a_bath", "z_home"}, update_plan=True
        )
    }["a"]
    assert following["shower_step"] is None and following["activity"] != "bathe"


def test_each_bathtub_is_reserved_for_one_person(hass):
    runtime, start = home(hass, ("shower_booth", "bathtub"), ("a", "e", "i"))
    for tick in range(40):
        views = plan(runtime, start + tick * TICK)
        bathtubs = [
            v["furniture_id"] for v in views.values() if v["activity"] == "bathe"
        ]
        assert len(bathtubs) == len(set(bathtubs)), views
        assert sum(v["shower_step"] is not None for v in views.values()) <= 1


def test_completed_shower_is_not_repeated_on_the_same_day(hass):
    runtime, start = home(hass, ("shower_booth",))
    stages = [
        plan(runtime, start + tick * TICK)["a"]["shower_step"] for tick in range(262)
    ]
    assert stages.count("shower") == 1
    assert stages.count("dry") == 1
    next_day = [
        plan(runtime, start + 86400 + tick * TICK)["a"]["shower_step"]
        for tick in range(40)
    ]
    assert "shower" in next_day


def test_completed_booth_choice_is_stable_on_reads_and_replans(hass, monkeypatch):
    runtime, start = home(hass, ("shower_booth",))
    for tick in range(100):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["shower_step"] == "dry":
            assert plan(runtime, now, False)["a"]["shower_step"] == "dry"
            assert plan(runtime, now)["a"]["shower_step"] == "dry"
            break
    else:
        raise AssertionError("no completed shower")
    # A free tub does not tempt somebody who has showered today.
    tub = Furniture("tub", "bath", "bathtub", 50, 40)
    runtime.apartment.furniture[tub.id] = tub
    booth = runtime.apartment.furniture["shower_booth0"]
    monkeypatch.setattr(
        room_snapshot,
        "_chore_options",
        lambda *args, **kwargs: (("bathe", booth), [], []),
    )
    for view in (
        plan(runtime, now + TICK)["a"],
        plan(runtime, now + TICK, False)["a"],
        plan(runtime, now + TICK)["a"],
    ):
        assert (view["activity"], view["furniture_id"], view["shower_step"]) == (
            "rest",
            None,
            None,
        )


def test_completed_day_survives_booth_replacement(hass, monkeypatch):
    runtime, start = home(hass, ("shower_booth",))
    for tick in range(100):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["shower_step"] == "dry":
            break
    else:
        raise AssertionError("no completed shower")
    # A free tub does not tempt somebody who has showered today.
    tub = Furniture("tub", "bath", "bathtub", 50, 40)
    runtime.apartment.furniture[tub.id] = tub
    del runtime.apartment.furniture["shower_booth0"]
    plan(runtime, now + TICK)
    replacement = Furniture("replacement", "bath", "shower_booth", 30, 40)
    runtime.apartment.furniture[replacement.id] = replacement
    monkeypatch.setattr(
        room_snapshot,
        "_chore_options",
        lambda *args, **kwargs: (("bathe", replacement), [], []),
    )
    for view in (
        plan(runtime, now + 2 * TICK)["a"],
        plan(runtime, now + 2 * TICK, False)["a"],
        plan(runtime, now + 2 * TICK)["a"],
    ):
        assert (view["activity"], view["furniture_id"], view["shower_step"]) == (
            "rest",
            None,
            None,
        )
