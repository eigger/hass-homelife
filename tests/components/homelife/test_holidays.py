"""Seollal and Chuseok (O-12): a bow, soup and songpyeon for two friends in hanbok."""

from datetime import date, datetime, timedelta

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import holidays, kimjang, pyeongsang
from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import SHARED_WINDOWS

from .test_kimjang import assert_no_second_thoughts, friends, signal
from .test_pet_bed import TICK, _evaluate, _person, _runtime

TABLE = "holiday_table0"
KINDS = (holidays.MAT,)
SEOLLAL, CHUSEOK = date(2027, 2, 7), date(2026, 9, 25)
BOTH = pytest.mark.parametrize(
    ("day", "holiday"), [(SEOLLAL, holidays.SEOLLAL), (CHUSEOK, holidays.CHUSEOK)]
)
COUNT = len(holidays.SEOLLAL.STEPS)


def at(day=SEOLLAL, hour=10, start=holidays.SEOLLAL.START):
    """The first tick of a holiday window from this local time on."""
    zone = dt_util.get_default_time_zone()
    begin = datetime(day.year, day.month, day.day, hour, tzinfo=zone)
    slot = int(begin.timestamp() // TICK) + 1
    while slot % 53 != start:
        slot += 1
    return slot * TICK


def hold(runtime, now, count=COUNT):
    return [_evaluate(runtime, now + n * TICK, update_plan=True) for n in range(count)]


def steps(views):
    return [v["shared_step"] for v in views.values() if v.get("shared_step")]


def events(runtime):
    names = {f"resident_{one.name}" for one in holidays.HOLIDAYS}
    return [e for e in runtime.journal if e["event"] in names]


def test_the_table_of_days():
    """Seollal falls on a new moon, Chuseok on the full moon 7 or 8 lunations later."""
    years = sorted(holidays.DAYS)
    assert years == list(range(2024, 2051))
    lunation, new_moon = 29.530588861, date(2024, 2, 10)
    for year in years:
        seollal, chuseok = (date(year, *md) for md in holidays.DAYS[year])
        assert (1, 21) <= (seollal.month, seollal.day) <= (2, 20)
        assert (9, 7) <= (chuseok.month, chuseok.day) <= (10, 8)
        for first in (seollal, chuseok - timedelta(days=14)):
            off = (first - new_moon).days % lunation
            assert min(off, lunation - off) < 1.5, first
        assert round((chuseok - seollal).days / lunation, 1) in (7.4, 7.5, 8.4, 8.5)
    # Dates that differ from the Chinese calendar or are often given wrongly.
    assert holidays.on(date(2028, 1, 27)) is holidays.SEOLLAL
    assert holidays.on(date(2028, 1, 26)) is None
    assert holidays.on(date(2027, 2, 7)) is holidays.SEOLLAL
    assert holidays.on(date(2029, 9, 22)) is holidays.CHUSEOK
    assert holidays.on(date(2051, 2, 11)) is None


def test_window_is_free():
    windows = [
        *SHARED_WINDOWS.values(),
        (kimjang.START, len(kimjang.STEPS)),
        (pyeongsang.START, len(pyeongsang.STEPS)),
    ]
    for one in holidays.HOLIDAYS:
        ours = set(range(one.START, one.START + len(one.STEPS)))
        assert max(ours) < 53
        for start, ticks in windows:
            assert not ours & set(range(start, start + ticks))
    assert SEAT_COUNTS[holidays.MAT] == 2


@BOTH
def test_whole_holiday(hass, day, holiday):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    now = at(day)
    for n, views in enumerate(hold(runtime, now)):
        for seat, who in enumerate("ab"):
            view = views[who]
            assert view["shared_step"] == holiday.STEPS[n][seat]
            assert (view["furniture_id"], view["seat_index"]) == (TABLE, seat)
            assert view["shared_peer_id"] == "ba"[seat]
            assert view["activity"] == "play"
    assert [(e["event"], e["resident_id"], e["peer_id"]) for e in events(runtime)] == [
        (f"resident_{holiday.name}", "a", "b")
    ]
    # The last step stays for its tick, whatever reads it.
    for m in range(4):
        views = _evaluate(runtime, now + 3 * TICK + m, update_plan=m % 2 == 0)
        assert steps(views) == list(holiday.STEPS[-1])
    # Back to the usual, and only once that day.
    after = _evaluate(runtime, now + 4 * TICK, update_plan=True)
    assert not steps(after)
    assert TABLE not in {v["furniture_id"] for v in after.values()}
    assert not steps(hold(runtime, now + 53 * TICK)[0])
    assert len(events(runtime)) == 1


@BOTH
def test_only_that_day_and_by_day(hass, day, holiday):
    for off, hour, held in (
        (-1, 12, False),
        (1, 12, False),
        (0, 6, False),
        (0, 9, True),
        (0, 18, True),
        (0, 21, False),
    ):
        runtime = _runtime(hass, friends(), kinds=KINDS)
        views = hold(runtime, at(day + timedelta(days=off), hour), 1)[0]
        assert bool(steps(views)) is held, (off, hour)


@pytest.mark.parametrize("latitude", [37.5, -33.0])
def test_everywhere_on_the_same_day(hass, latitude):
    hass.config.latitude = latitude
    for day in (SEOLLAL, CHUSEOK):
        assert steps(hold(_runtime(hass, friends(), kinds=KINDS), at(day), 1)[0])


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
    assert not events(runtime) and getattr(runtime, "_holiday_day", None) is None


@BOTH
@pytest.mark.parametrize("why", ["table", "hungry", "tired", "leave", "restart"])
@pytest.mark.parametrize("step", [1, 3])
def test_interrupted(hass, day, holiday, why, step):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    now = at(day)
    hold(runtime, now, step)
    home = runtime.apartment
    if why == "table":
        del home.furniture[TABLE]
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
        assert TABLE not in {v["furniture_id"] for v in views.values()}
    assert not events(runtime)
    if why == "restart":
        assert steps(hold(runtime, now + 53 * TICK)[-1]) == list(holiday.STEPS[-1])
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


@BOTH
def test_a_missed_start_stays_missed(hass, day, holiday):
    assert_no_second_thoughts(hass, holidays.MAT, at(day))


@pytest.mark.parametrize("kinds", [("coffee_machine", "sofa"), ("shower_booth",)])
def test_nothing_is_cut_in_half(hass, kinds):
    started = 0
    for names in ("ab", "cd", "ej", "xy"):
        for hour in range(9, 19):
            runtime = _runtime(hass, friends(*names), kinds=(*KINDS, *kinds))
            now = at(hour=hour)
            before = hold(runtime, now - 4 * TICK, 4)[-1]
            if steps(_evaluate(runtime, now, update_plan=True)):
                started += 1
                for view in before.values():
                    assert view["coffee_stage"] != "brew"
                    assert view["shower_step"] != "shower"
    assert started


def test_who_takes_part(hass):
    strangers = [_person("a", energy=90), _person("b", energy=90)]
    assert not steps(hold(_runtime(hass, strangers, kinds=KINDS), at(), 1)[0])
    people = friends()
    people[1].kind = "cat"
    assert not steps(hold(_runtime(hass, people, kinds=KINDS), at(), 1)[0])


def test_a_summer_seollal_cuts_nothing_off(hass):
    """South of the equator the bench is in use while the holiday is about to begin."""
    hass.config.latitude = -33.0
    runtime = _runtime(hass, friends(), kinds=(pyeongsang.MAT, *KINDS))
    now = at(hour=12, start=pyeongsang.START)
    for n, views in enumerate(hold(runtime, now, len(pyeongsang.STEPS))):
        assert steps(views) == list(pyeongsang.STEPS[n])
    assert [e["event"] for e in runtime.journal if "pyeongsang" in e["event"]]
    # The holiday follows in the same cycle, or in the next one if they are busy by then.
    for n in range(2):
        hold(runtime, at(hour=12) + n * 53 * TICK)
    assert len(events(runtime)) == 1
