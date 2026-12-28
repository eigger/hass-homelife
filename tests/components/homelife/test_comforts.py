"""Comforts (O-12): the floor, the fire, the azaleas, the hammock, the tent, the photo."""

from datetime import date, datetime, timedelta

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import (
    comforts,
    memory_rules,
    pyeongsang,
    together,
)
from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import SHARED_WINDOWS
from custom_components.homelife.room_snapshot import EVENTS

from .test_kimjang import assert_no_second_thoughts, friends, signal
from .test_pet_bed import TICK, _evaluate, _person
from .test_pet_bed import _home as _bare_home
from .test_pet_bed import _runtime as _bare_runtime

ONDOL, FIRE, AZALEA, HAMMOCK, TENT, FRAME = comforts.COMFORTS
ALL = pytest.mark.parametrize("event", comforts.COMFORTS, ids=lambda e: e.name)
SOLO = pytest.mark.parametrize(
    "event", [FIRE, AZALEA, HAMMOCK, TENT, FRAME], ids=lambda event: event.name
)
MONTHS = {"winter": 1, "spring": 4, "summer": 7, "autumn": 10}
DAYS = {
    ONDOL: (1, 20),
    FIRE: (11, 20),
    AZALEA: (4, 10),
    HAMMOCK: (7, 20),
    TENT: (10, 20),
    FRAME: (10, 20),
}


def remembering(runtime):
    """Give everybody a memory, without which nobody looks at the photo."""
    runtime.memories = [
        {"id": f"m{who}", "resident_id": who, "kind": "first_snow"}
        for who in runtime.apartment.residents
    ]
    return runtime


def _runtime(*args, **kwargs):
    return remembering(_bare_runtime(*args, **kwargs))


def _home(*args, **kwargs):
    return remembering(_bare_home(*args, **kwargs))


def at(event, hour=None, day=None):
    """The first tick of its window from this local time on."""
    day = day or date(2026, *DAYS[event])
    hour = event.HOURS[0] if hour is None else hour
    zone = dt_util.get_default_time_zone()
    start = datetime(day.year, day.month, day.day, hour, tzinfo=zone).timestamp()
    slot = int(start // TICK) + 1
    while slot % 53 != event.START:
        slot += 1
    return slot * TICK


def look(runtime, now, update_plan=False):
    return _evaluate(runtime, now, tuple(runtime.apartment.spaces), update_plan)


def hold(runtime, now, count):
    return [look(runtime, now + n * TICK, update_plan=True) for n in range(count)]


def steps(views):
    return {who: v["shared_step"] for who, v in views.items() if v.get("shared_step")}


def events(runtime):
    names = tuple(f"resident_{event.name}" for event in comforts.COMFORTS)
    return [e for e in runtime.journal if e["event"].startswith(names)]


@ALL
def test_it_begins_when_nothing_else_is_shared(event):
    for start, ticks in SHARED_WINDOWS.values():
        assert not start <= event.START < start + ticks
    assert event.START + event.LAST < 53 and SEAT_COUNTS[event.MAT] == 2
    assert not event.ALONE or len(event.ALONE) == len(event.STEPS)
    assert {step for pair in event.STEPS for step in pair} >= set(event.ALONE)


@pytest.mark.parametrize("latitude", [37.5, -33.0])
def test_no_two_events_want_the_same_tick(hass, latitude):
    """All year round, each hour: at most one event may be held at any tick."""
    hass.config.latitude = latitude
    runtime = _runtime(hass, friends(), kinds=())
    zone = dt_util.get_default_time_zone()
    held = set()
    for year in (2026, 2027):
        for n in range(365):
            day = date(year, 1, 1) + timedelta(days=n)
            for hour in range(7, 23):
                now = datetime(day.year, day.month, day.day, hour, tzinfo=zone)
                due = [e for e in EVENTS if runtime._event_key(e, now.timestamp())]
                ticks = [t for e in due for t in range(e.START, e.START + e.LAST + 1)]
                assert len(ticks) == len(set(ticks)), (now, due)
                held |= {e.name for e in due if e in comforts.COMFORTS}
    assert held == {event.name for event in comforts.COMFORTS}


@ALL
def test_whole_event(hass, event):
    runtime = _runtime(hass, friends(), kinds=(event.MAT,))
    now, count = at(event), len(event.STEPS)
    for n, views in enumerate(hold(runtime, now, count)):
        assert steps(views) == dict(zip("ab", event.STEPS[n], strict=True))
        for seat, who in enumerate("ab"):
            view, resting = views[who], event.STEPS[n][seat] in comforts.RESTFUL
            assert (view["furniture_id"], view["seat_index"]) == (f"{event.MAT}0", seat)
            assert view["shared_peer_id"] == "ba"[seat]
            assert view["activity"] == ("rest" if resting else "play")
    # The last step stays for its tick, whatever reads it, and is told once.
    for m in range(4):
        views = look(runtime, now + (count - 1) * TICK + m, update_plan=m % 2 == 0)
        assert steps(views) == dict(zip("ab", event.STEPS[-1], strict=True))
    [entry] = events(runtime)
    assert runtime._world_dirty
    assert (entry["event"], entry["resident_id"], entry["peer_id"]) == (
        f"resident_{event.name}",
        "a",
        "b",
    )
    # Not again that day, but on the next one.
    assert not steps(look(runtime, now + count * TICK, update_plan=True))
    assert not steps(hold(runtime, now + 53 * TICK, 1)[0])
    tomorrow = date(2026, *DAYS[event]) + timedelta(days=1)
    for person in runtime.apartment.residents.values():
        person.energy, person.hunger, person.fun = 90, 95, 90
        person.planned_activity = None
    hold(runtime, at(event, day=tomorrow), count)
    assert len(events(runtime)) == 2


@ALL
@pytest.mark.parametrize("latitude", [37.5, -33.0])
def test_seasons_and_hours(hass, event, latitude):
    hass.config.latitude = latitude
    for season, month in MONTHS.items():
        if latitude < 0:
            month = (month + 5) % 12 + 1
        for hour in (event.HOURS[0] - 2, event.HOURS[0], event.HOURS[-1] + 1):
            runtime = _runtime(hass, friends(), kinds=(event.MAT,))
            now = at(event, hour, date(2026, month, 20))
            shown = bool(steps(hold(runtime, now, 1)[0]))
            assert shown is (season in event.SEASONS and hour in event.HOURS)


def test_the_hammock_is_left_alone_on_a_holiday(hass):
    """Seollal is a summer day in the south, and yut is thrown at the same ticks."""
    hass.config.latitude = -33.0
    for day, held in ((date(2026, 2, 17), False), (date(2026, 2, 18), True)):
        runtime = _runtime(hass, friends(), kinds=(HAMMOCK.MAT,))
        assert bool(steps(hold(runtime, at(HAMMOCK, day=day), 1)[0])) is held


@SOLO
def test_alone(hass, event):
    """Without a friend at home nobody waits for one."""
    runtime = _runtime(hass, friends("a"), kinds=(event.MAT,))
    for n, views in enumerate(hold(runtime, at(event), len(event.ALONE))):
        assert steps(views) == {"a": event.ALONE[n]}
        assert views["a"]["shared_peer_id"] is None
    [entry] = events(runtime)
    assert entry["event"] == f"resident_{event.name}_alone"
    assert "peer_id" not in entry


@SOLO
def test_waits_for_a_friend_until_the_last_hour(hass, event):
    people = friends()
    runtime = _runtime(hass, people, kinds=(event.MAT,))
    for cycle in range(14):
        now = at(event) + cycle * 53 * TICK
        hour = dt_util.as_local(dt_util.utc_from_timestamp(now)).hour
        people[0].energy = people[0].hunger = people[0].fun = 90
        people[1].energy, people[1].planned_activity = 5, None
        shown = steps(hold(runtime, now, 1)[0])
        assert bool(shown) is (hour == event.HOURS[-1]), hour
        if shown:
            assert shown == {"a": event.ALONE[0]}
            return
    pytest.fail("never held")


def test_the_blanket_takes_two(hass):
    strangers = [_person("a", energy=90), _person("b", energy=90)]
    pets = friends()
    pets[1].kind = "cat"
    for people in (friends("a"), strangers, pets):
        runtime = _runtime(hass, people, kinds=(ONDOL.MAT,))
        for cycle in range(8):
            assert not steps(hold(runtime, at(ONDOL) + cycle * 53 * TICK, 1)[0])


@ALL
def test_nobody_is_called_from_another_room(hass, event):
    for names in ("ab", "a"):
        runtime = _home(
            hass, friends(*names), {"bedroom": ("bed",), "living": (event.MAT,)}
        )
        for cycle in range(4):
            for n in range(-6, len(event.STEPS)):
                now = at(event) + (cycle * 53 + n) * TICK
                there = {
                    who
                    for who, view in look(runtime, now).items()
                    if view["current_room_id"] == "living"
                }
                assert set(steps(look(runtime, now, update_plan=True))) <= there


@ALL
@pytest.mark.parametrize("why", ["mat", "hungry", "tired", "leave", "restart"])
def test_interrupted(hass, event, why):
    runtime = _runtime(hass, friends(), kinds=(event.MAT,))
    now, count = at(event), len(event.STEPS)
    hold(runtime, now, 1)
    home = runtime.apartment
    if why == "mat":
        del home.furniture[f"{event.MAT}0"]
    elif why == "hungry":
        home.residents["a"].hunger = 5
    elif why == "tired":
        home.residents["b"].energy = 5
    elif why == "leave":
        del home.residents["b"]
    else:
        runtime._event_run = None
    for n in range(1, count):
        assert not steps(look(runtime, now + n * TICK, update_plan=True))
    assert not events(runtime)
    if why == "restart":
        hold(runtime, now + 53 * TICK, count)
        assert len(events(runtime)) == 1


@ALL
@pytest.mark.parametrize("step", [0, 2])
@pytest.mark.parametrize(
    ("kind", "activity"),
    [("robot_vacuum", "vacuum_help"), ("doorbell", "answer_door"), ("tv", "tv")],
)
def test_the_home_goes_first(hass, event, kind, activity, step):
    """Also before a nap in the hammock, which is one only to look at."""
    runtime = _runtime(hass, friends(), kinds=(event.MAT, kind))
    hold(runtime, at(event), step)
    now = at(event) + step * TICK
    signal(hass, runtime, kind, now)
    for update in (False, True, False, True):
        views = look(runtime, now, update_plan=update)
        if kind == "tv":
            # Passive viewing yields to the shared event, even on the first step.
            assert steps(views)
            continue
        assert activity in {v["activity"] for v in views.values()}
        assert not steps(views)


@ALL
def test_reads_change_nothing(hass, event):
    planned = _runtime(hass, friends(), kinds=(event.MAT, "board_game"))
    for n in range(-2, len(event.STEPS) + 2):
        shown = [
            steps(look(planned, at(event) + n * TICK + m, update_plan=m == 1))
            for m in range(4)
        ]
        assert shown[0] == shown[1] == shown[2] == shown[3], n
    assert len(events(planned)) == 1
    runtime = _runtime(hass, friends(), kinds=(event.MAT,))
    for n in range(len(event.STEPS)):
        look(runtime, at(event) + n * TICK)
    assert not events(runtime)
    assert getattr(runtime, "_comforts_held", None) is None


@ALL
def test_a_missed_start_stays_missed(hass, event):
    if event is ONDOL:
        assert_no_second_thoughts(hass, event.MAT, at(event))
        return
    # Alone it does start: whoever is there neither drinks a coffee nor works on.
    for who in "abcdefgh":
        runtime = _runtime(hass, friends(who), kinds=(event.MAT, "coffee_machine"))
        for m in range(4):
            views = look(runtime, at(event) + m, update_plan=m % 2 == 1)
            assert views[who]["activity"] not in ("coffee", "create")


@ALL
@pytest.mark.parametrize("kinds", [("coffee_machine", "sofa"), ("shower_booth",)])
def test_nothing_is_cut_in_half(hass, event, kinds):
    started = 0
    for names in ("ab", "cd", "ej", "xy"):
        for hour in event.HOURS:
            runtime = _runtime(hass, friends(*names), kinds=(event.MAT, *kinds))
            now = at(event, hour=hour)
            before = hold(runtime, now - 4 * TICK, 4)[-1]
            for who in steps(look(runtime, now, update_plan=True)):
                started += 1
                assert before[who]["coffee_stage"] != "brew"
                assert before[who]["shower_step"] != "shower"
    assert started


def test_the_floor_by_day_and_the_fire_at_night(hass):
    """Both in one home on one winter day, at the same ticks."""
    day = date(2026, *DAYS[ONDOL])
    runtime = _runtime(hass, friends(), kinds=(FIRE.MAT, ONDOL.MAT))
    for event in (ONDOL, FIRE):
        for person in runtime.apartment.residents.values():
            person.energy, person.hunger, person.fun = 90, 95, 90
            person.planned_activity = None
        for n, views in enumerate(hold(runtime, at(event, day=day), len(event.STEPS))):
            assert steps(views) == dict(zip("ab", event.STEPS[n], strict=True))
    assert [e["event"] for e in events(runtime)] == [
        "resident_ondol",
        "resident_fireplace",
    ]


def test_the_hammock_and_the_bench_on_a_summer_day(hass):
    """The one is over before the other begins, in the same cycle."""
    runtime = _runtime(hass, friends(), kinds=(pyeongsang.MAT, HAMMOCK.MAT))
    now = at(HAMMOCK)
    seen = [steps(views) for views in hold(runtime, now, 53)]
    pairs = [tuple(shown[who] for who in "ab") for shown in seen if len(shown) == 2]
    assert [p for p in pairs if p[0].startswith("hammock")] == list(HAMMOCK.STEPS)
    assert [p for p in pairs if p[0].startswith("pyeongsang")] == list(pyeongsang.STEPS)


def test_the_tent_and_the_fire_on_one_evening(hass):
    """The tent is packed up before the fire is lit, in the same cycle."""
    runtime = _runtime(hass, friends(), kinds=(TENT.MAT, FIRE.MAT))
    seen = [steps(views) for views in hold(runtime, at(TENT), 53)]
    pairs = [tuple(shown[who] for who in "ab") for shown in seen if len(shown) == 2]
    assert [p for p in pairs if p[0].startswith("camp")] == list(TENT.STEPS)
    assert [p for p in pairs if p[0].startswith("fire")] == list(FIRE.STEPS)


def test_a_photo_shows_a_memory_there_is(hass):
    """The one it belongs to tells it; without any, nobody looks at the photo."""
    runtime = _bare_runtime(hass, friends(), kinds=(FRAME.MAT,))
    now = at(FRAME)
    for rows in (
        [],
        [{"resident_id": "a", "kind": "ball_help"}, {"resident_id": "a", "kind": None}],
        [{"resident_id": "gone", "kind": "gift"}, {"resident_id": "a"}],
    ):
        runtime.memories = rows
        assert runtime._event_key(FRAME, now) is None
        assert not steps(look(runtime, now))
    runtime.memories = [{"resident_id": "b", "kind": "gift"}]
    for n, views in enumerate(hold(runtime, now, len(FRAME.STEPS))):
        assert steps(views) == dict(zip("ba", FRAME.STEPS[n], strict=True))
        assert views["b"]["memory_recall"] == "gift"
        assert views["b"]["seat_index"] == 0
        # What is told stays the same though more is remembered meanwhile.
        runtime.memories.insert(0, {"resident_id": "b", "kind": "first_music"})
    [entry] = events(runtime)
    assert (entry["event"], entry["resident_id"], entry["peer_id"]) == (
        "resident_frame",
        "b",
        "a",
    )


def test_the_picture_changes_from_day_to_day():
    kinds = ["first_snow", "ball_help", "gift", "first_music"]
    rows = [{"resident_id": "a", "kind": kind} for kind in kinds]
    shown = [comforts.pictured(rows, "a", day) for day in range(6)]
    assert shown == ["first_snow", "gift", "first_music"] * 2
    assert comforts.pictured(rows, "b", 1) is None


def test_every_pictured_memory_is_one_that_is_made(hass):
    """The kinds are those ``_remember`` is called with."""
    kept = memory_rules.FIRST_KINDS | {"rain_window", "tropical_night", "gift"}
    dreams = {f"ambition_{name}" for name in together.AMBITIONS}
    assert kept | dreams == comforts.PICTURED
