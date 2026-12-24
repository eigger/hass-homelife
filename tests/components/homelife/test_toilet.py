"""Deterministic toilet turns and their independent hand wash."""

from custom_components.homelife.apartment import Apartment, Furniture, Space
from custom_components.homelife.room_snapshot import (
    TOILET_PERIOD,
    TOILET_RETRY,
    TOILET_START,
    WASH_SPREAD,
)
from tests.components.homelife.test_shower_booth import TICK, home, plan


def test_toilet_round_trip():
    data = Apartment.starter().dump()
    data["furniture"].append(
        {"id": "toilet", "room_id": "home", "kind": "toilet", "x": 50, "y": 50}
    )
    assert Apartment.restore(data).furniture["toilet"].kind == "toilet"


def test_turn_steps_and_same_slot_stability(hass):
    runtime, start = home(hass, ("toilet", "washbasin"))
    views = []
    for tick in range(TOILET_PERIOD):
        now = start + tick * TICK
        view = plan(runtime, now)["a"]
        assert plan(runtime, now, False)["a"]["toilet_step"] == view["toilet_step"]
        assert plan(runtime, now)["a"]["toilet_step"] == view["toilet_step"]
        views.append(view)
    use = next(i for i, v in enumerate(views) if v["toilet_step"] == "use")
    assert [v["toilet_step"] for v in views[use : use + 3]] == ["use", "flush", "hands"]
    assert views[use + 2]["furniture_kind"] == "washbasin"
    assert all(v["wash_step"] is None for v in views[use : use + 3])
    assert any(v["activity"] == "wash" for v in views)
    assert sum(v["toilet_step"] == "use" for v in views) <= 2


def test_missing_basin_finishes_after_flush(hass):
    runtime, start = home(hass, ("toilet",))
    steps = [
        plan(runtime, start + t * TICK)["a"]["toilet_step"]
        for t in range(TOILET_PERIOD // 2)
    ]
    first = steps.index("use")
    assert steps[first : first + 3] == ["use", "flush", None]
    cycle = (
        int((start + first * TICK) // TICK) + WASH_SPREAD * ord("a")
    ) // TOILET_PERIOD
    assert all(
        step != "use"
        for tick, step in enumerate(steps[first + 1 :], start=first + 1)
        if (int((start + tick * TICK) // TICK) + WASH_SPREAD * ord("a"))
        // TOILET_PERIOD
        == cycle
    )


def test_occupied_toilet_retries_without_waiting(hass):
    runtime, start = home(hass, ("toilet", "washbasin"), ("a", "q"))
    turns = {"a": [], "q": []}
    for tick in range(TOILET_PERIOD):
        views = plan(runtime, start + tick * TICK)
        assert sum(v["toilet_step"] in ("use", "flush") for v in views.values()) <= 1
        for who, view in views.items():
            if view["toilet_step"] == "use":
                turns[who].append(tick)
    assert all(turns.values())
    assert abs(turns["a"][0] - turns["q"][0]) >= TOILET_RETRY


def test_urgent_interruption_never_flushes(hass):
    runtime, start = home(hass, ("toilet", "washbasin"))
    for tick in range(TOILET_PERIOD):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["toilet_step"] == "use":
            break
    else:
        raise AssertionError("no toilet turn")
    runtime.apartment.residents["a"].energy = 1
    assert plan(runtime, now + TICK)["a"]["toilet_step"] is None
    runtime.apartment.residents["a"].energy = 95
    assert plan(runtime, now + 2 * TICK)["a"]["toilet_step"] != "flush"


def test_remote_turn_holds_bathroom_for_following_steps(hass):
    runtime, start = home(hass, ())
    runtime.apartment.residents["a"].room_id = "bedroom"
    runtime.apartment.spaces = {
        "bath": Space("bath", "bathroom", 0, 0, 3, 3),
        "bedroom": Space("bedroom", "bedroom", 3, 0, 3, 3),
    }
    runtime.apartment.furniture = {
        "t": Furniture("t", "bath", "toilet", 50, 50),
        "b": Furniture("b", "bath", "washbasin", 20, 40),
    }

    def both(now):
        return runtime._evaluate_residents(now, {"bath", "bedroom"}, update_plan=True)[
            0
        ]

    for tick in range(TOILET_PERIOD):
        now = start + tick * TICK
        view = both(now)
        if view["toilet_step"] == "use":
            break
    else:
        raise AssertionError("no toilet turn")
    assert view["current_room_id"] == "bath"
    assert (both(now + TICK)["toilet_step"], both(now + 2 * TICK)["toilet_step"]) == (
        "flush",
        "hands",
    )


def test_clocks_avoid_wash_and_mirror_phases():
    assert TOILET_PERIOD % TOILET_RETRY == 0
    assert [TOILET_START + i for i in range(3)] == [6, 7, 8]
    assert WASH_SPREAD % 4 == 1


def test_removed_toilet_does_not_send_hands_to_another_room(hass):
    runtime, start = home(hass, ())
    runtime.apartment.residents["a"].room_id = "bedroom"
    runtime.apartment.spaces = {
        "bath": Space("bath", "bathroom", 0, 0, 3, 3),
        "bedroom": Space("bedroom", "bedroom", 3, 0, 3, 3),
    }
    runtime.apartment.furniture = {
        "t": Furniture("t", "bath", "toilet", 50, 50),
        "b": Furniture("b", "bedroom", "washbasin", 50, 50),
    }

    def both(now):
        return runtime._evaluate_residents(now, {"bath", "bedroom"}, update_plan=True)[
            0
        ]

    for tick in range(TOILET_PERIOD):
        now = start + tick * TICK
        if both(now)["toilet_step"] == "use":
            break
    else:
        raise AssertionError("no toilet turn")
    assert both(now + TICK)["toilet_step"] == "flush"
    del runtime.apartment.furniture["t"]
    view = both(now + 2 * TICK)
    assert view["toilet_step"] is None
    assert view["activity"] != "toilet"


def test_removed_toilet_interrupts_use_without_flush(hass):
    runtime, start = home(hass, ("toilet", "washbasin"))
    for tick in range(TOILET_PERIOD):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["toilet_step"] == "use":
            break
    else:
        raise AssertionError("no toilet turn")
    del runtime.apartment.furniture["toilet0"]
    assert plan(runtime, now + TICK)["a"]["toilet_step"] is None


def test_unavailable_basin_does_not_delay_next_activity(hass):
    runtime, start = home(hass, ("toilet", "washbasin"))
    for tick in range(TOILET_PERIOD):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["toilet_step"] == "use":
            break
    else:
        raise AssertionError("no toilet turn")
    assert plan(runtime, now + TICK)["a"]["toilet_step"] == "flush"
    del runtime.apartment.furniture["washbasin1"]
    view = plan(runtime, now + 2 * TICK)["a"]
    assert view["toilet_step"] is None
    assert view["activity"] != "toilet"


def test_due_toilet_does_not_preempt_a_shower_towel(hass):
    runtime, start = home(hass, ("toilet", "shower_booth"))
    now = next(
        start + t * TICK
        for t in range(TOILET_RETRY)
        if (int((start + t * TICK) // TICK) + WASH_SPREAD * ord("a")) % TOILET_RETRY
        == TOILET_START
    )
    slot = int(now // TICK)
    runtime.apartment.residents["a"].planned_activity = "shower"
    runtime._shower_log = {
        "a": {
            "slot": slot - 1,
            "step": "shower",
            "booth": "shower_booth1",
            "day": 0,
            "warm": False,
        }
    }
    view = plan(runtime, now)["a"]
    assert view["shower_step"] == "dry"
    assert view["toilet_step"] is None


def test_no_basin_in_toilet_room_does_not_cause_remote_detour(hass):
    runtime, start = home(hass, ())
    runtime.apartment.residents["a"].room_id = "bedroom"
    runtime.apartment.spaces = {
        "bath": Space("bath", "bathroom", 0, 0, 3, 3),
        "bedroom": Space("bedroom", "bedroom", 3, 0, 3, 3),
    }
    runtime.apartment.furniture = {
        "t": Furniture("t", "bath", "toilet", 50, 50),
        "b": Furniture("b", "bedroom", "washbasin", 50, 50),
    }

    def both(now):
        return runtime._evaluate_residents(now, {"bath", "bedroom"}, update_plan=True)[
            0
        ]

    for tick in range(TOILET_PERIOD):
        now = start + tick * TICK
        if both(now)["toilet_step"] == "use":
            break
    else:
        raise AssertionError("no toilet turn")
    assert both(now + TICK)["toilet_step"] == "flush"
    view = both(now + 2 * TICK)
    assert view["toilet_step"] is None
    assert view["current_room_id"] == "bedroom"
