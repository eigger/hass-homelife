"""Yutnori (O-12): two friends in hanbok play yut on Seollal and Chuseok."""

from datetime import timedelta

import pytest

from custom_components.homelife import holidays, kimjang, pyeongsang, yutnori
from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import SHARED_WINDOWS

from .test_holidays import CHUSEOK, SEOLLAL, steps
from .test_holidays import at as holiday_at
from .test_kimjang import assert_no_second_thoughts, friends, signal
from .test_kimjang import at as kimjang_at
from .test_pet_bed import TICK, _evaluate, _person, _runtime

BOARD = "yut_mat0"
KINDS = (yutnori.MAT,)
COUNT = len(yutnori.STEPS)


def at(day=SEOLLAL, hour=10, second=False):
    """The first tick of a window from this local time on, won by the first or second."""
    now = holiday_at(day, hour, yutnori.START)
    if yutnori.second_wins(int(now // TICK)) is not second:
        now += 53 * TICK
    return now


def hold(runtime, now, count=COUNT):
    return [_evaluate(runtime, now + n * TICK, update_plan=True) for n in range(count)]


def events(runtime):
    return [e for e in runtime.journal if e["event"] == "resident_yutnori"]


def test_window_is_free():
    """Kimjang has the same ticks, but never a holiday in its months."""
    ours = set(range(yutnori.START, yutnori.START + COUNT))
    others = [
        *SHARED_WINDOWS.values(),
        (pyeongsang.START, len(pyeongsang.STEPS)),
        *((one.START, len(one.STEPS)) for one in holidays.HOLIDAYS),
    ]
    for start, ticks in others:
        assert not ours & set(range(start, start + ticks))
    months = {month for days in holidays.DAYS.values() for month, _ in days}
    for south in (False, True):
        assert not any(
            kimjang.year_of(SEOLLAL.replace(month=month), south) for month in months
        )
    assert SEAT_COUNTS[yutnori.MAT] == 2


@pytest.mark.parametrize("day", [SEOLLAL, CHUSEOK])
@pytest.mark.parametrize("second", [False, True])
def test_whole_game(hass, day, second):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    now = at(day, second=second)
    for n, views in enumerate(hold(runtime, now)):
        expected = yutnori.STEPS[n]
        if second and n == yutnori.RESULT:
            expected = expected[::-1]
        for seat, who in enumerate("ab"):
            view = views[who]
            assert view["shared_step"] == expected[seat]
            assert (view["furniture_id"], view["seat_index"]) == (BOARD, seat)
            assert view["shared_peer_id"] == "ba"[seat]
            assert view["activity"] == "play"
    # The journal names the one who cheered.
    winner, loser = "ba" if second else "ab"
    assert [(e["resident_id"], e["peer_id"]) for e in events(runtime)] == [
        (winner, loser)
    ]
    for m in range(4):
        views = _evaluate(runtime, now + 4 * TICK + m, update_plan=m % 2 == 0)
        assert steps(views) == list(yutnori.STEPS[-1])
    after = _evaluate(runtime, now + COUNT * TICK, update_plan=True)
    assert not steps(after)
    assert BOARD not in {v["furniture_id"] for v in after.values()}
    assert not steps(hold(runtime, now + 53 * TICK)[0])
    assert len(events(runtime)) == 1


@pytest.mark.parametrize("latitude", [37.5, -33.0])
def test_only_on_the_day(hass, latitude):
    hass.config.latitude = latitude
    for day in (SEOLLAL, CHUSEOK):
        for off, hour, held in (
            (-1, 12, False),
            (1, 12, False),
            (0, 6, False),
            (0, 9, True),
            (0, 17, True),
            (0, 21, False),
        ):
            runtime = _runtime(hass, friends(), kinds=KINDS)
            views = hold(runtime, at(day + timedelta(days=off), hour), 1)[0]
            assert bool(steps(views)) is held, (day, off, hour)


def test_with_the_holiday_table(hass):
    """Both are held on the day, each once, whichever comes first."""
    for start in (yutnori.START, holidays.SEOLLAL.START):
        runtime = _runtime(hass, friends(), kinds=(*KINDS, holidays.MAT))
        first = holiday_at(SEOLLAL, 10, start)
        seen = [
            step
            for n in range(5 * 53)
            for step in steps(_evaluate(runtime, first + n * TICK, update_plan=True))
        ]
        assert len(events(runtime)) == 1
        assert seen.count("yut_gather") == seen.count("holiday_clear") == 1


def test_beside_a_kimjang_mat(hass):
    """They have the same ticks: each keeps to its own days."""
    kinds = (*KINDS, kimjang.MAT)
    for now, prefix in ((at(), "yut_"), (kimjang_at(), "kimjang_")):
        runtime = _runtime(hass, friends(), kinds=kinds)
        for views in hold(runtime, now):
            found = steps(views)
            assert len(found) == 2 and all(s.startswith(prefix) for s in found)


def test_reads_change_nothing(hass):
    planned = _runtime(hass, friends(), kinds=KINDS)
    for n in range(COUNT + 1):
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
    runtime = _runtime(hass, friends(), kinds=KINDS)
    for n in range(COUNT):
        _evaluate(runtime, at() + n * TICK)
    assert not events(runtime) and getattr(runtime, "_yutnori_day", None) is None


@pytest.mark.parametrize("why", ["mat", "hungry", "tired", "leave", "restart"])
@pytest.mark.parametrize("step", [1, 4])
def test_interrupted(hass, why, step):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    now = at()
    hold(runtime, now, step)
    home = runtime.apartment
    if why == "mat":
        del home.furniture[BOARD]
    elif why == "hungry":
        home.residents["a"].hunger = 5
    elif why == "tired":
        home.residents["b"].energy = 5
    elif why == "leave":
        del home.residents["b"]
    else:
        runtime._event_run = None
    for n in range(step, COUNT):
        views = _evaluate(runtime, now + n * TICK, update_plan=True)
        assert not steps(views)
        assert BOARD not in {v["furniture_id"] for v in views.values()}
    assert not events(runtime)
    if why == "restart":
        assert steps(hold(runtime, now + 53 * TICK)[-1]) == list(yutnori.STEPS[-1])
        assert len(events(runtime)) == 1


@pytest.mark.parametrize("step", [0, 2])
@pytest.mark.parametrize(
    ("kind", "activity"),
    [("robot_vacuum", "vacuum_help"), ("doorbell", "answer_door"), ("tv", "tv")],
)
def test_the_home_goes_first(hass, kind, activity, step):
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


@pytest.mark.parametrize("day", [SEOLLAL, CHUSEOK])
def test_a_missed_start_stays_missed(hass, day):
    assert_no_second_thoughts(hass, yutnori.MAT, at(day))


def test_who_takes_part(hass):
    strangers = [_person("a", energy=90), _person("b", energy=90)]
    assert not steps(hold(_runtime(hass, strangers, kinds=KINDS), at(), 1)[0])
    people = friends()
    people[1].kind = "cat"
    assert not steps(hold(_runtime(hass, people, kinds=KINDS), at(), 1)[0])
