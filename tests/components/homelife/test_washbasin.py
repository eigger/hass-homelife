"""The washbasin: wash hands, face and teeth, dry with a towel, once per window."""

from datetime import datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.planner.const import WASH_SPREAD
from custom_components.homelife.planner.rules.hygiene import (
    MIRROR_SPREAD,
    WASH_RETRY,
    WASH_STEPS,
    WASH_WINDOWS,
    _mirror_step,
    _wash_tick,
    _wash_window,
)
from custom_components.homelife.room import RoomRuntime

from .helpers import evaluate

TICK = 55
BASIN = "washbasin0"
MORNING = WASH_STEPS["morning"]


def _at(hour, minute=0):
    """A local clock time on a fixed day, shifted up to a plan-tick boundary."""
    stamp = datetime(
        2026, 1, 5, hour, minute, tzinfo=dt_util.get_default_time_zone()
    ).timestamp()
    return -(-stamp // TICK) * TICK


def _home(hass, residents, rooms, start=None):
    """A home of several rooms (name to furniture kinds); residents live in the first."""
    start = _at(6) if start is None else start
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


def _runtime(hass, residents, kinds=("washbasin",), start=None):
    return _home(hass, residents, {"home": kinds}, start)


def _person(resident_id, kind="person_casual", personality="calm"):
    return ResidentMember(
        resident_id,
        resident_id,
        kind,
        "home",
        personality=personality,
        energy=90,
        hunger=95,
        fun=90,
    )


def _evaluate(runtime, now, lit=("home",), update_plan=False):
    return {
        item["id"]: item for item in evaluate(runtime, now, set(lit), plan=update_plan)
    }


KEYS = ("activity", "furniture_id", "wash_step", "mirror_step", "current_room_id")


def _run(runtime, start, count, lit=("home",), replans=0, check=True):
    """The last view of every slot: the plan, extra advances after it, then a read."""
    trace = {who: [] for who in runtime.apartment.residents}
    # The same lamps for the plan and for every look at it.
    runtime._lit_rooms = lambda: set(lit)
    for step in range(count):
        now = start + TICK * step
        runtime._advance_world(now, schedule_save=False)
        planned = _evaluate(runtime, now, lit, update_plan=True)
        for extra in range(replans):
            runtime._advance_world(now + extra + 1, schedule_save=False)
            planned = _evaluate(runtime, now + extra + 1, lit, update_plan=True)
        read = _evaluate(runtime, now + replans, lit)
        for who, view in planned.items():
            if check:
                for key in KEYS:
                    assert read[who][key] == view[key], (who, key, step)
            trace[who].append(view)
    return trace


def _washes(trace, who):
    return [i for i, view in enumerate(trace[who]) if view["activity"] == "wash"]


def _turns(trace, who):
    """The runs of consecutive wash ticks: [(first tick, [steps])]."""
    runs = []
    for tick in _washes(trace, who):
        step = trace[who][tick]["wash_step"]
        if runs and runs[-1][0] + len(runs[-1][1]) == tick:
            runs[-1][1].append(step)
        else:
            runs.append((tick, [step]))
    return runs


def _assert_no_orphans(trace, who):
    for tick, view in enumerate(trace[who]):
        step = view["wash_step"]
        assert (step is not None) == (view["activity"] == "wash"), (who, tick)
        if step is None:
            continue
        assert view["furniture_kind"] == "washbasin"
        # Whole turns only: a later step follows the one before it, on the same basin.
        run = [view["wash_step"]]
        back = tick - 1
        while back >= 0 and trace[who][back]["activity"] == "wash":
            run.insert(0, trace[who][back]["wash_step"])
            back -= 1
        assert run in (
            list(MORNING[: len(run)]),
            list(WASH_STEPS["midday"][: len(run)]),
            list(WASH_STEPS["night"][: len(run)]),
        ), (who, tick, run)
        if len(run) > 1:
            assert trace[who][tick - 1]["furniture_id"] == view["furniture_id"], (
                who,
                tick,
            )


def _ids(slot_base, who):
    return slot_base + WASH_SPREAD * sum(ord(ch) for ch in who)


@pytest.mark.parametrize(
    ("planned", "energy", "hunger", "fun", "activity"),
    [
        ("sleep", 50, 95, 95, "tired_rest"),
        ("cook", 95, 25, 95, "snack"),
        ("play", 95, 95, 50, "play"),
    ],
)
def test_due_remote_wash_does_not_divert_urgent_activity(
    hass, planned, energy, hunger, fun, activity
):
    person = _person("a")
    person.planned_activity = planned
    person.energy, person.hunger, person.fun = energy, hunger, fun
    now = next(
        _at(8) + TICK * tick
        for tick in range(WASH_RETRY)
        if _wash_tick(_ids(int((_at(8) + TICK * tick) // TICK), person.id)) == 0
    )
    runtime = _home(hass, [person], {"bedroom": (), "bathroom": ("washbasin",)}, now)
    view = _evaluate(runtime, now, lit=("bedroom", "bathroom"), update_plan=True)["a"]
    assert view["current_room_id"] == "bedroom"
    assert view["activity"] == activity
    assert view["wash_step"] is None


@pytest.mark.parametrize("override_room", ["bedroom", "bathroom"])
def test_due_remote_wash_does_not_divert_for_device_override(hass, override_room):
    person = _person("a")
    now = next(
        _at(8) + TICK * tick
        for tick in range(WASH_RETRY)
        if _wash_tick(_ids(int((_at(8) + TICK * tick) // TICK), person.id)) == 0
    )
    runtime = _home(
        hass, [person], {"bedroom": ("fan",), "bathroom": ("washbasin", "fan")}, now
    )
    fan = runtime.apartment.furniture[
        f"{override_room}_fan{0 if override_room == 'bedroom' else 1}"
    ]
    from custom_components.homelife import device_reactions

    from .test_device_reactions import transition

    runtime.apartment.bindings[f"furniture:{fan.id}"] = "fan.test"
    device_reactions.refresh(runtime)
    hass.states.async_set("fan.test", "off")
    transition(runtime, "fan.test", "on", now)
    view = _evaluate(runtime, now, lit=("bedroom", "bathroom"), update_plan=True)["a"]
    assert view["current_room_id"] == "bedroom"
    assert view["wash_step"] is None
    if override_room == "bedroom":
        assert view["activity"] == "device_start"


def test_due_wash_uses_next_remote_basin_if_first_is_preempted(hass):
    person = _person("a")
    now = next(
        _at(8) + TICK * tick
        for tick in range(WASH_RETRY)
        if _wash_tick(_ids(int((_at(8) + TICK * tick) // TICK), person.id)) == 0
    )
    runtime = _home(
        hass,
        [person],
        {
            "bedroom": (),
            "bathroom_a": ("washbasin", "fan"),
            "bathroom_b": ("washbasin",),
        },
        now,
    )
    runtime.apartment.bindings["furniture:bathroom_a_fan1"] = "fan.test"
    hass.states.async_set("fan.test", "on")
    view = _evaluate(
        runtime, now, lit=("bedroom", "bathroom_a", "bathroom_b"), update_plan=True
    )["a"]
    assert (view["current_room_id"], view["activity"], view["wash_step"]) == (
        "bathroom_b",
        "wash",
        "face",
    )


def test_washbasin_is_a_small_placeable_kind():
    width, depth = FURNITURE_SIZES["washbasin"]
    assert (width, depth) == (16, 12)
    assert width * depth < FURNITURE_SIZES["bathtub"][0] * FURNITURE_SIZES["bathtub"][1]


def test_washbasin_round_trips_through_save_and_restore():
    data = Apartment.starter().dump()
    data["furniture"].append(
        {"id": "w", "room_id": "home", "kind": "washbasin", "x": 60, "y": 40}
    )
    restored = Apartment.restore(data)
    assert restored.furniture["w"].kind == "washbasin"
    assert Apartment.restore(restored.dump()).furniture["w"].kind == "washbasin"


def test_the_clocks_are_ordered_and_never_meet_the_mirror_or_the_visit_tick():
    assert [name for _, _, name in WASH_WINDOWS] == ["morning", "midday", "night"]
    assert _wash_window(5) is None
    assert [_wash_window(h) for h in (6, 9, 10, 11, 12, 13, 14, 20, 21, 23)] == [
        "morning",
        "morning",
        None,
        None,
        "midday",
        "midday",
        None,
        None,
        "night",
        "night",
    ]
    assert [_wash_tick(slot) for slot in range(WASH_RETRY * 2)].count(0) == 2
    assert WASH_SPREAD % 4 == 1  # keeps the phase of the resident's own slot
    for slot in range(4096):
        if _wash_tick(slot) is not None:
            assert slot % 4 != 1
            # The mirror's turn is on the same spread, so one resident's two turns
            # can never share a tick.
            assert _mirror_step(slot, 7) is None
            assert _mirror_step(slot, 12) is None
    assert WASH_SPREAD == MIRROR_SPREAD


def test_a_resident_washes_once_in_the_morning_in_order(hass):
    runtime = _runtime(hass, [_person("a")])
    trace = _run(runtime, _at(6), 262)  # 06:00 to 10:00
    assert [steps for _, steps in _turns(trace, "a")] == [list(MORNING)]
    first = trace["a"][_washes(trace, "a")[0]]
    assert (first["furniture_id"], first["furniture_kind"]) == (BASIN, "washbasin")
    assert first["seat_index"] is None
    # The turn comes within one retry interval of the window opening.
    assert _turns(trace, "a")[0][0] < WASH_RETRY
    _assert_no_orphans(trace, "a")


def test_every_window_has_one_turn_of_its_own(hass):
    for hour, name, ticks in (
        (6, "morning", 262),
        (12, "midday", 130),
        (21, "night", 160),
    ):
        runtime = _runtime(hass, [_person("a")], start=_at(hour))
        trace = _run(runtime, _at(hour), ticks, replans=1)
        assert [steps for _, steps in _turns(trace, "a")] == [list(WASH_STEPS[name])]
        _assert_no_orphans(trace, "a")


def test_no_turn_outside_the_windows(hass):
    for hour, ticks in ((10, 130), (14, 400), (0, 360)):
        runtime = _runtime(hass, [_person("a")], start=_at(hour))
        trace = _run(runtime, _at(hour), ticks)
        assert not _washes(trace, "a"), hour


def test_a_turn_is_not_repeated_however_often_it_is_planned(hass):
    for replans in (0, 1, 3):
        runtime = _runtime(hass, [_person("a"), _person("q")])
        trace = _run(runtime, _at(6), 262, replans=replans)
        for who in "aq":
            assert len(_turns(trace, who)) == 1, (replans, who)
            _assert_no_orphans(trace, who)


def test_turns_never_share_a_tick_with_the_visit_tick(hass):
    runtime = _runtime(hass, [_person("a"), _person("q"), _person("GG")])
    trace = _run(runtime, _at(6), 262)
    for who in ("a", "q", "GG"):
        seed = sum(ord(ch) for ch in who)
        for tick in _washes(trace, who):
            assert (int(_at(6) // TICK) + tick + seed) % 4 != 1


def test_an_interrupted_turn_is_tried_again_one_interval_later(hass):
    runtime = _runtime(hass, [_person("a")])
    person = runtime.apartment.residents["a"]
    start = _at(6)
    first = next(
        step
        for step in range(WASH_RETRY)
        if _wash_tick(_ids(int((start + TICK * step) // TICK), "a")) == 0
    )
    trace = {"a": []}
    for step in range(first + WASH_RETRY * 2 + 3):
        now = start + TICK * step
        if step == first + 1:
            person.hunger = 10  # a meal cannot wait: the turn is cut short
        runtime._advance_world(now, schedule_save=False)
        trace["a"].append(_evaluate(runtime, now, update_plan=True)["a"])
        if step == first + 1:
            person.hunger = 95
    steps = _turns(trace, "a")
    assert steps[0] == (first, ["face"])
    # No later step without the one before it, and the retry is one interval on.
    assert steps[1][0] == first + WASH_RETRY
    assert steps[1][1] == list(MORNING)
    assert len(steps) == 2
    _assert_no_orphans(trace, "a")


def test_a_taken_basin_is_retried_after_the_interval_without_waiting(hass):
    # "a" (97) and "q" (113) differ by one interval of the clock: the same ticks.
    runtime = _runtime(hass, [_person("a"), _person("q")])
    plain = _runtime(hass, [_person("a"), _person("q")], ("chair",))
    start = _at(6)
    first = next(
        step
        for step in range(WASH_RETRY)
        if _wash_tick(_ids(int((start + TICK * step) // TICK), "a")) == 0
        and _wash_tick(_ids(int((start + TICK * step) // TICK), "q")) == 0
    )
    trace = _run(runtime, start, 262)
    assert _turns(trace, "a")[0] == (first, list(MORNING))
    # "q" found the basin taken: it carried on with its own pick, no waiting at it ...
    blocked = trace["q"][first]
    assert blocked["activity"] != "wash" and blocked["furniture_kind"] != "washbasin"
    after = _run(plain, start, first + 1)
    assert blocked["activity"] == after["q"][first]["activity"]
    # ... and tried again at the next try, after "a" was done, and then washed in full.
    assert _turns(trace, "q") == [(first + WASH_RETRY, list(MORNING))]
    for who in "aq":
        _assert_no_orphans(trace, who)


def test_a_turn_that_finds_the_window_over_is_skipped(hass):
    start = _at(9, 40)
    runtime = _runtime(hass, [_person("a"), _person("q")], start=start)
    ten = int((_at(10) - start) // TICK)
    noon = int((_at(12) - start) // TICK)
    trace = _run(runtime, start, noon - 2)
    a, q = _turns(trace, "a"), _turns(trace, "q")
    assert len(a) <= 1 and len(q) <= 1
    # Nothing between the windows: whoever lost the last try before ten washes
    # neither late nor at noon before the midday window opens.
    for who in "aq":
        assert not [t for t in _washes(trace, who) if t >= ten], who
    # Only a turn that began before ten may run over it, and it is whole.
    for tick, steps in a + q:
        assert tick < ten and steps == list(MORNING), (tick, steps)


def test_the_blocked_one_skips_when_no_try_is_left_in_the_window(hass):
    # Both want the basin on the last try before ten: the loser has no later one.
    start = _at(9, 40)
    runtime = _runtime(hass, [_person("a"), _person("q")], start=start)
    ten = int((_at(10) - start) // TICK)
    last = max(
        step
        for step in range(ten)
        if _wash_tick(_ids(int((start + TICK * step) // TICK), "a")) == 0
    )
    runtime = _runtime(hass, [_person("a"), _person("q")], start=_at(9, 40))
    trace = _run(runtime, start, int((_at(12) - start) // TICK) - 2)
    assert last + WASH_RETRY >= ten
    winners = [who for who in "aq" if any(t == last for t, _ in _turns(trace, who))]
    losers = [who for who in "aq" if who not in winners]
    assert winners == ["a"] and losers == ["q"]
    assert _turns(trace, "q") == []


def test_one_basin_serves_one_resident_at_a_time(hass):
    names = ["a", "q", "GG", "Gt", "b"]
    runtime = _runtime(hass, [_person(name) for name in names])
    trace = _run(runtime, _at(6), 262, replans=1)
    for tick in range(262):
        at_basin = [w for w in names if trace[w][tick]["furniture_id"] == BASIN]
        assert len(at_basin) <= 1, tick
    for who in names:
        _assert_no_orphans(trace, who)
    # Everyone got a whole turn in the end (taken tries are retried).
    for who in names:
        assert [steps for _, steps in _turns(trace, who)] == [list(MORNING)], who


def test_a_second_basin_lets_two_wash_at_once(hass):
    runtime = _runtime(hass, [_person("a"), _person("q")], ("washbasin", "washbasin"))
    trace = _run(runtime, _at(6), 262)
    first = _turns(trace, "a")[0][0]
    assert _turns(trace, "q")[0][0] == first
    assert {trace["a"][first]["furniture_id"], trace["q"][first]["furniture_id"]} == {
        "washbasin0",
        "washbasin1",
    }


def test_mirror_and_basin_both_happen_in_a_morning_and_never_on_one_tick(hass):
    names = ["a", "b"]
    runtime = _runtime(
        hass,
        [_person(name) for name in names],
        ("washbasin", "full_length_mirror", "desk"),
    )
    trace = _run(runtime, _at(6), 262, replans=1)
    for who in names:
        washing = set(_washes(trace, who))
        mirror = {i for i, v in enumerate(trace[who]) if v["activity"] == "mirror"}
        assert washing and mirror, who
        assert not washing & mirror, who
        _assert_no_orphans(trace, who)
    assert any(
        v["mirror_step"] and v["wash_step"] is None
        for views in trace.values()
        for v in views
    )


def test_a_homes_without_a_basin_is_unchanged(hass):
    for kinds in (("chair", "desk"), ("full_length_mirror",), ()):
        runtime = _runtime(hass, [_person("a"), _person("q")], kinds)
        trace = _run(runtime, _at(6), 262)
        for views in trace.values():
            assert all(v["wash_step"] is None for v in views)
            assert all(v["activity"] != "wash" for v in views)
        assert runtime._wash_state == {}


def _same_without_the_basin(hass, rooms, count=262, start=None, lit=None):
    """A run of calm and playful people with and without a washbasin in the rooms."""

    def run(with_basin):
        residents = [
            _person("a"),
            _person("q", "person_athletic", "playful"),
            _person("GG", "person_casual", "social"),
        ]
        layout = {
            name: (*kinds, "washbasin") if with_basin and name == "bath" else kinds
            for name, kinds in rooms.items()
        }
        runtime = _home(hass, residents, layout, start)
        trace = _run(
            runtime,
            runtime.apartment.residents["a"].needs_updated_at,
            count,
            lit=lit or tuple(layout),
        )
        return runtime, trace

    return run(True), run(False)


def test_a_basin_changes_nothing_but_the_wash_ticks(hass):
    rooms = {
        "bed": ("bed", "desk", "sofa", "rug"),
        "kitchen": ("fridge",),
        "bath": ("bathtub",),
        "hall": ("sofa",),
    }
    (with_run, with_trace), (plain_run, plain_trace) = _same_without_the_basin(
        hass, rooms
    )
    changed = 0
    for who in with_trace:
        for tick, view in enumerate(with_trace[who]):
            other = plain_trace[who][tick]
            if view["activity"] == "wash":
                changed += 1
                assert view["current_room_id"] == "bath"
                continue
            if any(
                v["activity"] == "wash"
                for trace in with_trace.values()
                for v in trace[: tick + 1]
            ):
                # A turn of washing takes its ticks from what they were at.
                continue
            assert (view["activity"], view["furniture_id"]) == (
                other["activity"],
                other["furniture_id"],
            ), (who, tick)
            assert view["current_room_id"] == other["current_room_id"], (who, tick)
    assert changed >= 3 * 3
    # The wash is as tiring and hungry-making as the idle pick it takes the place of,
    # and "wash" is a habit of its own.
    for who, member in with_run.apartment.residents.items():
        other = plain_run.apartment.residents[who]
        assert member.energy == pytest.approx(other.energy, abs=2)
        assert member.hunger == pytest.approx(other.hunger, abs=2)
        assert "wash" not in other.habits


def test_a_basin_changes_nothing_in_a_calm_reading_room(hass):
    # A basin is not a free seat: it must not switch off the calm reading rule.
    def activities(kinds):
        runtime = _runtime(hass, [_person("a")], kinds)
        return [
            (v["activity"], v["furniture_kind"])
            for v in _run(runtime, _at(10), 100)["a"]
        ]

    # No window of the day is open from ten to eleven: the days are identical.
    assert activities(("desk", "chair", "washbasin")) == activities(("desk", "chair"))
    assert any(a == "read" for a, _ in activities(("desk", "chair", "washbasin")))


def test_a_basin_in_another_room_is_reached_and_left_again(hass):
    rooms = {"bedroom": ("bed", "desk"), "hall": ("sofa",), "bath": ("washbasin",)}
    runtime = _home(hass, [_person("a")], rooms)
    trace = _run(runtime, _at(6), 262, lit=tuple(rooms), replans=1)
    turns = [v for v in trace["a"] if v["activity"] == "wash"]
    assert len(turns) == 3
    assert {v["current_room_id"] for v in turns} == {"bath"}
    assert {v["furniture_id"] for v in turns} == {"bath_washbasin0"}
    _assert_no_orphans(trace, "a")
    # Between turns the resident is back in their own room.
    assert any(v["current_room_id"] == "bedroom" for v in trace["a"])


def test_the_resident_own_room_comes_first(hass):
    rooms = {"bedroom": ("bed", "washbasin"), "bath": ("washbasin",)}
    runtime = _home(hass, [_person("a")], rooms)
    trace = _run(runtime, _at(6), 262, lit=tuple(rooms))
    assert {v["furniture_id"] for v in trace["a"] if v["activity"] == "wash"} == {
        "bedroom_washbasin1"
    }


def test_the_basin_room_move_leaves_shared_time_accounting_alone(hass):
    from custom_components.homelife.routine import advance_social

    def affinity(kinds):
        first, second = _person("a"), _person("GG")
        runtime = _home(
            hass,
            [first, second],
            {"bedroom": ("bed", "desk"), "hall": ("sofa",), "bath": kinds},
        )
        _run(runtime, _at(6), 200)
        for item in (first, second):
            item.social_updated_at = _at(6)
            item.joined_at = _at(6)
        advance_social(
            runtime.apartment.residents, list(runtime.apartment.spaces), _at(6) + 3600
        )
        return first.affinity.get("GG"), second.affinity.get("a")

    # Shared time follows the schedule's room rule whether or not a basin exists.
    assert affinity(("washbasin",)) == affinity(("full_length_mirror",))


def test_pets_robots_and_mori_do_not_wash(hass):
    runtime = _runtime(
        hass,
        [
            _person("a", "cat"),
            _person("b", "dog"),
            _person("c", "robot"),
            _person("d", "mori"),
        ],
    )
    trace = _run(runtime, _at(6), 262)
    for views in trace.values():
        for view in views:
            assert view["activity"] != "wash" and view["wash_step"] is None


def test_urgent_needs_beat_the_wash(hass):
    for need in ("hunger", "energy"):
        person = _person("a")
        setattr(person, need, 15 if need == "energy" else 20)
        runtime = _runtime(hass, [person])
        trace = _run(runtime, _at(6), 3)
        assert all(v["activity"] != "wash" for v in trace["a"])


def test_the_wash_in_an_unlit_room_with_a_bed_is_not_a_sleep_or_a_reading(hass):
    resting = _person("a")
    resting.energy = 80
    runtime = _home(hass, [resting], {"bedroom": ("bed", "washbasin", "desk")})
    trace = _run(runtime, _at(6), 262, lit=())
    assert [steps for _, steps in _turns(trace, "a")] == [list(MORNING)]
    for view in trace["a"]:
        if view["activity"] == "wash":
            assert view["coping"] is None
    # Without a basin the old rule stands: an unlit room with a bed means sleep.
    other = _person("a")
    other.energy = 80
    plain = _home(hass, [other], {"bedroom": ("bed", "desk")})
    assert (
        _evaluate(plain, _at(6), lit=(), update_plan=True)["a"]["activity"] == "sleep"
    )


def test_a_slot_that_started_nothing_is_not_started_by_a_replan(hass):
    start = _at(6)
    first = next(
        step
        for step in range(WASH_RETRY)
        if _wash_tick(_ids(int((start + TICK * step) // TICK), "a")) == 0
    )
    busy = _person("a")
    busy.hunger = 10
    runtime = _runtime(hass, [busy])
    now = start + TICK * first
    runtime._advance_world(now, schedule_save=False)
    assert _evaluate(runtime, now, update_plan=True)["a"]["activity"] != "wash"
    busy.hunger = 95
    for extra in range(1, 5):
        runtime._advance_world(now + extra, schedule_save=False)
        view = _evaluate(runtime, now + extra, update_plan=True)["a"]
        assert view["activity"] != "wash" and view["wash_step"] is None
    assert runtime._wash_state == {}


def test_a_recorded_step_is_shown_by_every_replan_of_its_slot(hass):
    start = _at(6)
    first = next(
        step
        for step in range(WASH_RETRY)
        if _wash_tick(_ids(int((start + TICK * step) // TICK), "a")) == 0
    )
    runtime = _runtime(hass, [_person("a")])
    for step in range(first + 3):
        now = start + TICK * step
        runtime._advance_world(now, schedule_save=False)
        planned = _evaluate(runtime, now, update_plan=True)["a"]
        for extra in range(1, 4):
            runtime._advance_world(now + extra, schedule_save=False)
            again = _evaluate(runtime, now + extra, update_plan=True)["a"]
            assert (again["activity"], again["wash_step"]) == (
                planned["activity"],
                planned["wash_step"],
            ), step
    assert planned["wash_step"] == "dry"


def test_the_wash_state_is_small_and_not_saved(hass):
    runtime = _runtime(hass, [_person("a")])
    _run(runtime, _at(6), 40)
    assert set(runtime._wash_state["a"]) == {"window", "step", "basin", "slot", "done"}
    assert "wash_state" not in str(runtime._storage_data())
    runtime.apartment.furniture.pop(BASIN)
    _run(runtime, _at(6) + TICK * 40, 2)
    assert runtime._wash_state == {}


def test_ordinary_ticks_do_not_dirty_the_world(hass):
    with_basin = _runtime(hass, [_person("a"), _person("q")], ("washbasin", "desk"))
    plain = _runtime(hass, [_person("a"), _person("q")], ("desk",))
    # No window of the day is open from ten to eleven.
    start = _at(10)
    flags = {"basin": [], "plain": []}
    for step in range(100):
        for name, runtime in (("basin", with_basin), ("plain", plain)):
            runtime._world_dirty = False
            runtime._plan_residents(start + TICK * step)
            flags[name].append(runtime._world_dirty)
    assert flags["basin"] == flags["plain"]


def test_using_the_basin_calls_no_services(hass):
    runtime = _runtime(hass, [_person("a")])
    runtime.apartment.bindings[f"furniture:{BASIN}"] = "light.hall"
    hass.states.async_set("light.hall", "off")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    trace = _run(runtime, _at(6), 262)
    assert _washes(trace, "a")
    assert calls == []


def test_runs_are_repeatable(hass):
    def scene():
        return _runtime(
            hass,
            [_person("a"), _person("q"), _person("GG")],
            ("washbasin", "full_length_mirror", "desk"),
        )

    first, second = scene(), scene()
    start = _at(6)
    for step in range(262):
        now = start + TICK * step
        one = _evaluate(first, now, update_plan=True)
        two = _evaluate(second, now, update_plan=True)
        assert {k: tuple(v[key] for key in KEYS) for k, v in one.items()} == {
            k: tuple(v[key] for key in KEYS) for k, v in two.items()
        }


def test_four_room_home_with_mixed_residents_never_leaves_an_orphan(hass):
    rooms = {
        "den": ("bed", "desk", "full_length_mirror"),
        "kitchen": ("fridge", "kitchen_counter"),
        "bath": ("bathtub", "washbasin"),
        "hall": ("sofa", "washbasin"),
    }
    for parity, names in enumerate((["a", "q", "GG"], ["b", "Gt", "p", "zz"])):
        residents = [_person(name) for name in names]
        runtime = _home(hass, residents, rooms, start=_at(6) + TICK * parity)
        trace = _run(
            runtime, _at(6) + TICK * parity, 262, lit=tuple(rooms), replans=parity + 1
        )
        for who in names:
            _assert_no_orphans(trace, who)
            assert len(_turns(trace, who)) <= 1, who
            assert _turns(trace, who), who
        for tick in range(262):
            used = [
                trace[w][tick]["furniture_id"]
                for w in names
                if trace[w][tick]["furniture_kind"] == "washbasin"
            ]
            assert len(used) == len(set(used)), tick
