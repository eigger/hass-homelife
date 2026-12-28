"""The pyeongsang (O-12): a summer day's watermelon, breeze and nap for two friends."""

from datetime import datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import kimjang, pyeongsang
from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import SHARED_WINDOWS
from custom_components.homelife.room_perception import Reading

from .test_kimjang import assert_no_second_thoughts, friends, signal
from .test_pet_bed import TICK, _evaluate, _person, _runtime

BENCH = "pyeongsang0"
KINDS = (pyeongsang.MAT,)


def at(month=7, day=20, hour=13, year=2026):
    """The first tick of a pyeongsang window from this local time on."""
    zone = dt_util.get_default_time_zone()
    slot = int(datetime(year, month, day, hour, tzinfo=zone).timestamp() // TICK) + 1
    while pyeongsang.phase_of(slot) != 0:
        slot += 1
    return slot * TICK


def hold(runtime, now, count=len(pyeongsang.STEPS)):  # noqa: B008
    return [_evaluate(runtime, now + n * TICK, update_plan=True) for n in range(count)]


def steps(views):
    return [v["shared_step"] for v in views.values() if v.get("shared_step")]


def events(runtime):
    return [e for e in runtime.journal if e["event"] == "resident_pyeongsang"]


def test_window_is_free():
    windows = [*SHARED_WINDOWS.values(), (kimjang.START, len(kimjang.STEPS))]
    ours = range(pyeongsang.START, pyeongsang.START + len(pyeongsang.STEPS))
    for start, ticks in windows:
        assert not set(ours) & set(range(start, start + ticks))
    assert SEAT_COUNTS[pyeongsang.MAT] == 2


def test_whole_afternoon(hass):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    now = at()
    for n, views in enumerate(hold(runtime, now)):
        for seat, who in enumerate("ab"):
            view = views[who]
            assert view["shared_step"] == pyeongsang.STEPS[n][seat]
            assert (view["furniture_id"], view["seat_index"]) == (BENCH, seat)
            assert view["shared_peer_id"] == "ba"[seat]
            # Lying down is only for the eye: nobody counts as asleep.
            assert view["activity"] in ("play", "rest")
    assert [(e["resident_id"], e["peer_id"]) for e in events(runtime)] == [("a", "b")]
    # Back to the usual, and only once that day.
    after = _evaluate(runtime, now + 5 * TICK, update_plan=True)
    assert not steps(after)
    assert BENCH not in {v["furniture_id"] for v in after.values()}
    assert not steps(hold(runtime, now + 53 * TICK)[0])
    assert steps(hold(runtime, at(day=21))[0])


def test_the_last_step_stays_for_its_tick(hass):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    hold(runtime, at())
    for n in range(4):
        views = _evaluate(
            runtime, at() + pyeongsang.LAST * TICK + n, update_plan=n % 2 == 0
        )
        assert steps(views) == list(pyeongsang.STEPS[-1])
    assert len(events(runtime)) == 1


def test_reads_change_nothing(hass):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    for n in range(len(pyeongsang.STEPS)):
        _evaluate(runtime, at() + n * TICK)
    # Before and after the plan of a tick, a read shows the same as the plan.
    planned = _runtime(hass, friends(), kinds=KINDS)
    for n in range(len(pyeongsang.STEPS) + 1):
        shown = [
            {
                who: (v["activity"], v["furniture_id"], v.get("shared_step"))
                for who, v in _evaluate(
                    planned, at() + n * TICK + m, update_plan=m == 1
                ).items()
            }
            for m in range(3)
        ]
        assert shown[0] == shown[1] == shown[2]
    assert not events(runtime) and getattr(runtime, "_pyeongsang_day", None) is None


@pytest.mark.parametrize(("south", "months"), [(False, [6, 7, 8]), (True, [1, 2, 12])])
def test_summer_only(hass, south, months):
    if south:
        hass.config.latitude = -33.0
    held = []
    for month in range(1, 13):
        runtime = _runtime(hass, friends(), kinds=KINDS)
        if steps(hold(runtime, at(month=month), 1)[0]):
            held.append(month)
    assert held == months


@pytest.mark.parametrize(("hour", "held"), [(9, False), (12, True), (21, False)])
def test_hours(hass, hour, held):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    assert bool(steps(hold(runtime, at(hour=hour), 1)[0])) is held


@pytest.mark.parametrize("why", ["bench", "hungry", "tired", "leave", "restart"])
@pytest.mark.parametrize("step", [1, 3, 4])
def test_interrupted(hass, why, step):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    now = at()
    hold(runtime, now, step)
    home = runtime.apartment
    if why == "bench":
        del home.furniture[BENCH]
    elif why == "hungry":
        home.residents["a"].hunger = 5
    elif why == "tired":
        home.residents["b"].energy = 5
    elif why == "leave":
        del home.residents["b"]
    else:
        runtime._event_run = None
    for n in range(step, len(pyeongsang.STEPS)):
        views = _evaluate(runtime, now + n * TICK, update_plan=True)
        assert not steps(views)
        assert BENCH not in {v["furniture_id"] for v in views.values()}
    assert not events(runtime)
    if why == "restart":
        assert steps(hold(runtime, now + 53 * TICK)[-1])
        assert len(events(runtime)) == 1


@pytest.mark.parametrize("step", [0, 3])
@pytest.mark.parametrize(
    ("kind", "activity"),
    [("robot_vacuum", "vacuum_help"), ("doorbell", "answer_door"), ("tv", "tv")],
)
def test_the_home_goes_first(hass, kind, activity, step):
    """Also during the nap (step 3): it is not sleep."""
    runtime = _runtime(hass, friends(), kinds=(*KINDS, kind))
    hold(runtime, at(), step)
    now = at() + step * TICK
    signal(hass, runtime, kind, now)
    for update in (False, True, False, True):
        views = _evaluate(runtime, now, update_plan=update)
        if kind == "tv":
            # Passive viewing yields to the shared event, even on the first step.
            assert any(v.get("shared_step") for v in views.values())
            continue
        assert activity in {v["activity"] for v in views.values()}
        assert not steps(views)


def test_a_missed_start_stays_missed(hass):
    assert_no_second_thoughts(hass, pyeongsang.MAT, at())


@pytest.mark.parametrize("kinds", [("coffee_machine", "sofa"), ("shower_booth",)])
def test_nothing_is_cut_in_half(hass, kinds):
    started = 0
    for names in ("ab", "cd", "ej", "xy"):
        for day in range(1, 15):
            runtime = _runtime(hass, friends(*names), kinds=(*KINDS, *kinds))
            now = at(day=day)
            before = hold(runtime, now - 4 * TICK, 4)[-1]
            if steps(_evaluate(runtime, now, update_plan=True)):
                started += 1
                for view in before.values():
                    assert view["coffee_stage"] != "brew"
                    assert view["shower_step"] != "shower"
    assert started


@pytest.mark.parametrize("axis", ["hot", "humid"])
def test_a_hot_day(hass, axis):
    """Cooling off goes first; whoever has done so and carries on may join."""
    now = at()
    for calm, held in ((None, False), (now + 1200, True)):
        people = friends()
        runtime = _runtime(hass, people, kinds=KINDS)
        entry = {"active": True, "level": 60.0, "at": now, "since": now - 900}
        entry |= {"coping": "rest", "coping_at": now - 60}
        if calm:
            entry["calm_until"] = calm
        people[0].discomfort[axis] = entry
        assert bool(steps(hold(runtime, now, 1)[0])) is held


@pytest.mark.parametrize("humidity", [50.0, 85.0])
def test_a_house_that_stays_hot(hass, monkeypatch, humidity):
    """Without any cooling, the breaks between cooling off still leave room for it."""
    runtime = _runtime(hass, friends(), kinds=KINDS)
    reading = Reading(31.0, "sensor", None, True)
    monkeypatch.setattr(
        runtime, "_room_temperature_readings", lambda now: {"home": reading}
    )
    damp = Reading(humidity, "sensor", None, True)
    monkeypatch.setattr(runtime, "_room_humidity_readings", lambda now: {"home": damp})
    start = at(hour=11)
    for n in range(-60, 8 * 65):
        for member in runtime.apartment.residents.values():
            member.energy = member.hunger = member.fun = 80
        _evaluate(runtime, start + n * TICK, update_plan=True)
    felt = runtime.apartment.residents["a"].discomfort
    assert "hot" in felt and ("humid" in felt) is (humidity > 80)
    assert len(events(runtime)) == 1


def test_who_takes_part(hass):
    now = at()
    strangers = [_person("a", energy=90), _person("b", energy=90)]
    assert not steps(hold(_runtime(hass, strangers, kinds=KINDS), now, 1)[0])
    people = friends()
    people[1].kind = "cat"
    assert not steps(hold(_runtime(hass, people, kinds=KINDS), now, 1)[0])


def test_only_one_of_the_two_events_at_a_time(hass):
    """In December of the southern half summer has begun; kimjang was in May."""
    hass.config.latitude = -33.0
    runtime = _runtime(hass, friends(), kinds=(*KINDS, kimjang.MAT))
    assert steps(hold(runtime, at(month=12))[0]) == list(pyeongsang.STEPS[0])
    assert not runtime.apartment.pantry
