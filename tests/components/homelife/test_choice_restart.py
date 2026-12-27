"""CHOICE-03: what was lately done outlives a restart (docs/RESIDENT-CHOICE-DESIGN.md)."""

import json
from collections import Counter
from datetime import UTC, datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import choice, chores
from custom_components.homelife.chores import ChoreLog
from custom_components.homelife.room import RoomRuntime

from . import choice_metrics
from .choice_engine import _place
from .day_sim import RESIDENTS, run_day
from .test_choice_wiring import HOUSE
from .test_pet_bed import TICK, _home, _person

# Noon of 5 January 2026 where the tests live (US/Pacific), on a tick.
NOON = datetime(2026, 1, 5, 20, tzinfo=UTC).timestamp() // TICK * TICK
SLOT = int(NOON // TICK)
READING = {
    "activity": "read",
    "room_id": "study",
    "furniture_id": "study_desk0",
    "started": NOON - 600,
    "ends": NOON + 1200,
    "seen": NOON - TICK,
    "decided": NOON - TICK,
}


def _again(hass, runtime, now, change=None):
    """The world as another start of Home Assistant finds it."""
    saved = json.loads(json.dumps(runtime._storage_data()))
    if change:
        change(saved)
    after = RoomRuntime(hass)
    after._restore_world(saved, now)
    after._lit_rooms = lambda: set(HOUSE)
    return after


def _house(hass, *names, extra=()):
    rooms = {**HOUSE, "home": (*HOUSE["home"], *extra)}
    people = [_person(name, energy=90) for name in names or ("a",)]
    runtime = _home(hass, people, rooms, NOON)
    runtime._lit_rooms = lambda: set(HOUSE)
    return runtime


def _reading(hass):
    """A robot (it makes nothing) ten minutes into a reading of half an hour."""
    runtime = _home(hass, [_person("a", "robot", energy=90)], HOUSE, NOON - TICK)
    runtime._lit_rooms = lambda: set(HOUSE)
    runtime._choices["a"] = choice.Choice(**READING, furniture_kind="desk")
    [view] = runtime._advance_world(NOON)
    assert view["activity"] == "read"
    return runtime, view


@pytest.mark.parametrize("off", [0, 20, 300])
def test_reading_goes_on_after_a_restart(hass, off):
    """On the same tick, on the next, and after five minutes: the same reading."""
    runtime, before = _reading(hass)
    held = runtime._choices["a"]
    after = _again(hass, runtime, NOON + off)
    assert after._choices["a"] == held
    assert after._done == {"a": {"read": NOON}}
    [view] = after._advance_world(NOON + off)
    assert _place(view) == _place(before)
    assert after._choices["a"].started == held.started
    [read] = after._evaluate_residents(NOON + off, set(HOUSE), update_plan=False)
    assert _place(read) == _place(view)


def test_the_time_off_has_passed_and_nothing_is_made_up(hass):
    runtime = _house(hass)
    runtime._done["a"] = {"play": NOON, "read": NOON - 3600}
    after = _again(hass, runtime, NOON + 2 * 3600)
    assert after._done == runtime._done
    was, now = (
        choice.recency("play", after._done["a"], at) for at in (NOON, NOON + 7200)
    )
    assert was == pytest.approx(choice.JUST_DONE)
    assert now > 0.8
    # Too long ago to be taken up again.
    runtime, _ = _reading(hass)
    started = runtime._choices["a"].started
    after = _again(hass, runtime, NOON + 7200)
    after._advance_world(NOON + 7200)
    assert "a" not in after._choices or after._choices["a"].started != started


def test_nothing_later_than_the_clock_is_restored(hass):
    runtime = _house(hass)
    runtime._done["a"] = {"play": NOON, "read": NOON - 7200}
    runtime._choices["a"] = choice.Choice(
        "read", "study", "study_desk0", "desk", NOON, NOON + 1200, NOON, NOON
    )
    runtime._chore_log.done = {"dishes": [(1, SLOT)]}
    after = _again(hass, runtime, NOON - 3600)
    assert after._done == {"a": {"read": NOON - 7200}}
    assert not after._choices
    assert not after._chore_log.done


def _bad_rows():
    for key, values in {
        "activity": (None, 3, [], "fly"),
        "room_id": (None, [], "gone", "home"),
        "furniture_id": (7, [], "gone", "home_sofa0"),
        "started": (None, "x", True, float("nan"), -1, NOON + 1),
        "ends": (None, float("inf"), NOON - 600, NOON + 1e6),
        "seen": (None, NOON - 601, NOON + 1),
        "decided": (None, "x", NOON + 1),
    }.items():
        for value in values:
            yield pytest.param({**READING, key: value}, id=f"{key}={value}")


@pytest.mark.parametrize("row", [*_bad_rows(), None, [], "x", {}])
def test_a_broken_choice_is_left_out_alone(hass, row):
    runtime = _house(hass)

    def change(saved):
        saved["choices"] = {"a": {"choice": row, "done": {"play": NOON - 60}}}

    after = _again(hass, runtime, NOON, change)
    assert not after._choices
    assert after._done == {"a": {"play": NOON - 60}}
    after._advance_world(NOON)


def test_a_sound_choice_is_the_one_broken_above(hass):
    after = _again(
        hass,
        _house(hass),
        NOON,
        lambda saved: saved.update(choices={"a": {"choice": READING}}),
    )
    assert after._choices["a"].furniture_kind == "desk"


@pytest.mark.parametrize(
    "raw",
    [
        None,
        [],
        "x",
        {"a": None},
        {"gone": {"done": {"play": 5}}},
        {"a": {"done": []}},
        {"a": {"done": {"play": "x", "read": None, "sit": True, "fly": 5}}},
        {"a": {"done": {"play": float("nan"), "read": float("inf"), "sit": -5}}},
        {"a": {"done": {"play": 10**400}}},
    ],
)
def test_broken_records_start_as_none(hass, raw):
    after = _again(hass, _house(hass), NOON, lambda saved: saved.update(choices=raw))
    assert not after._done and not after._choices
    after._advance_world(NOON)


@pytest.mark.parametrize(
    "raw",
    [
        None,
        [],
        "x",
        {"meals": None, "done": [], "eating": 3, "claims": "x"},
        {"meals": ["x", None, 5, [5], [5, 1], ["x", "a"], [NOON + TICK, "a"]]},
        {"claims": {"home_washer3": ["a", "home_washer3", NOON]}},
        {"done": {"gone": [[1, 5]], "dishes": 3}},
        {"done": {"dishes": [None, [], [1], [1, "x"], [1, NOON + TICK]]}},
        {"eating": {"gone": [5, True], "a": [5], "b": None}},
        {"eating": {"a": ["x", True], "b": [5, 1]}},
        {"claims": {"dishes": None, "home_washer3": ["a", "home_washer3"]}},
        {"claims": {"dishes": ["gone", "home_washer3", NOON]}},
        {"claims": {"home_sofa0": ["a", "home_washer3", NOON]}},
        {"claims": {"home_washer3": ["a", "home_washer3", NOON - 5 * TICK]}},
        {"claims": {"home_washer3": [["a"], ["home_washer3"], NOON]}},
    ],
)
def test_a_broken_chore_log_starts_empty(hass, raw):
    runtime = _house(hass, "a", "b", extra=("washer",))
    after = _again(hass, runtime, NOON, lambda saved: saved.update(chores=raw))
    assert after._chore_log.dump() == ChoreLog().dump()
    after._advance_world(NOON)


def test_a_home_saved_before_this_starts(hass):
    def older(saved):
        del saved["choices"], saved["chores"]

    after = _again(hass, _house(hass), NOON, older)
    assert not after._done and not after._choices and not after._chore_log.done
    after._advance_world(NOON)


def test_the_chore_log_comes_back_as_it_was(hass):
    runtime = _house(hass, "a", "b", extra=("washer", "plant"))
    log = runtime._chore_log
    day = _local_day(NOON)
    log.meals = [(SLOT - 400, "b"), (SLOT - 200, "a")]
    log.eating = {"b": (SLOT - 5, True)}
    log.claims = {"home_washer3": ("a", "home_washer3", SLOT - 1)}
    log.done = {
        "dishes": [(day - 1, SLOT - 900), (day, SLOT - 300)],
        "home_plant4": [(day, SLOT - 100)],
    }
    after = _again(hass, runtime, NOON)._chore_log
    for name in ("meals", "eating", "claims", "done"):
        assert getattr(after, name) == getattr(log, name), name
    assert not after.open("water_plant", "home_plant4", SLOT + 300, day)
    # The furniture that has gone takes its record along.
    del runtime.apartment.furniture["home_plant4"]
    del runtime.apartment.furniture["home_washer3"]
    after = _again(hass, runtime, NOON)._chore_log
    assert set(after.done) == {"dishes"} and not after.claims


def _local_day(at):
    return dt_util.as_local(datetime.fromtimestamp(at, UTC)).date().toordinal()


def _wash(log, slot, day):
    view = {
        "id": "a",
        "kind": "person_casual",
        "activity": "laundry",
        "furniture_id": "home_washer3",
    }
    return log.commit([view], slot, day, {"a"}, {"home_washer3"})


@pytest.mark.parametrize("linked", [False, True])
def test_a_reload_within_the_tick_does_not_repeat_the_chore(hass, linked):
    runtime = _house(hass, extra=("washer",))
    if linked:
        runtime.family_links["a"] = "person.anna"
    log, day = runtime._chore_log, _local_day(NOON)
    assert not _wash(log, SLOT - 1, day)
    assert _wash(log, SLOT, day)
    assert not _wash(log, SLOT, day)
    after = _again(hass, runtime, NOON)._chore_log
    assert not after.open("laundry", "home_washer3", SLOT, day)
    assert after.holds("laundry", "home_washer3", "a", SLOT) is not linked
    if not linked:
        assert not _wash(after, SLOT, day)
        assert len(after.done["home_washer3"]) == 1


def test_a_turn_cut_by_a_reload_is_finished_once(hass):
    runtime = _house(hass, extra=("washer",))
    log, day = runtime._chore_log, _local_day(NOON)
    _wash(log, SLOT - 1, day)
    after = _again(hass, runtime, NOON)._chore_log
    assert after.under_way("a", SLOT) == "home_washer3"
    assert _wash(after, SLOT, day)


def test_a_finished_chore_is_saved_at_once(hass, monkeypatch):
    runtime = _house(hass)
    runtime._advance_world(NOON)
    runtime._world_dirty = False
    monkeypatch.setattr(ChoreLog, "commit", lambda *args: False)
    runtime._evaluate_residents(NOON + TICK, set(HOUSE), update_plan=True)
    assert not runtime._world_dirty
    monkeypatch.setattr(ChoreLog, "commit", lambda *args: True)
    runtime._evaluate_residents(NOON + TICK, set(HOUSE), update_plan=False)
    assert not runtime._world_dirty
    runtime._evaluate_residents(NOON + TICK, set(HOUSE), update_plan=True)
    assert runtime._world_dirty


def _dated(hass):
    """Two residents with every kind of dated record."""
    runtime = _house(hass, "a", "b", extra=("washer", "washer"))
    held = choice.Choice(**READING, furniture_kind="desk")
    log = runtime._chore_log
    for who, washer in (("a", "home_washer3"), ("b", "home_washer4")):
        runtime._done[who] = {"read": NOON, "family_away": NOON}
        runtime._choices[who] = held
        runtime._lain[who] = NOON, {}
        log.eating[who] = (SLOT, True)
        log.meals.append((SLOT, who))
        log.claims[washer] = (who, washer, SLOT)
    return runtime


def _tells(runtime, who):
    """Whether what is saved of the choices and the chores names ``who``."""
    saved = runtime._storage_data()
    return f'"{who}"' in json.dumps([saved["choices"], saved["chores"]])


def test_nothing_dated_is_saved_of_somebody_linked(hass):
    """When they were last seen at anything says when that person left or came home."""
    runtime = _dated(hass)
    assert _tells(runtime, "a")
    runtime.family_links["a"] = "person.anna"
    assert not _tells(runtime, "a")
    assert _tells(runtime, "b")
    # Being out is never saved, of nobody.
    assert "family_away" not in json.dumps(runtime._storage_data()["choices"])


@pytest.mark.parametrize("way", ["unlinked", "dropped"])
def test_the_end_of_a_link_leaves_nothing_of_its_time(hass, way):
    runtime = _dated(hass)
    runtime.family_links["a"] = "person.anna"
    if way == "unlinked":
        runtime._changed = lambda now: None
        runtime.async_set_family_link("a", None)
    else:
        runtime.apartment.residents["a"].kind = "cat"
        assert runtime._sync_family()
    assert not runtime.family_links
    assert not _tells(runtime, "a") and "a" not in runtime._lain
    assert _tells(runtime, "b")


@pytest.mark.parametrize("linked", [False, True])
def test_a_meal_cut_by_a_restart_counts_once(hass, linked):
    runtime = _house(hass, extra=("kitchen_counter",))
    if linked:
        runtime.family_links["a"] = "person.anna"
    view = {
        "id": "a",
        "kind": "person_casual",
        "activity": chores.EATING,
        "furniture_id": None,
    }
    day = _local_day(NOON)
    runtime._chore_log.commit([view], SLOT, day, {"a"}, ())
    after = _again(hass, runtime, NOON + TICK)._chore_log
    after.commit([view], SLOT + 1, day, {"a"}, ())
    assert len(after.meals) == 1


def test_the_day_of_a_chore_is_kept_and_checked():
    """The day can begin within a slot; a day that does not fit is worked out anew."""
    days = {SLOT: 7, SLOT + 1: 8}

    def restored(*rows, now=NOON + TICK):
        rows = [[day, slot * TICK] for day, slot in rows]
        return ChoreLog.restore(
            {"done": {"dishes": rows}, "meals": [[n, "a"] for n in range(9)]},
            now,
            lambda at: days.get(int(at // TICK), 7),
            (),
            (),
        )

    assert restored((8, SLOT)).done["dishes"] == [(8, SLOT)]
    assert restored((7, SLOT)).done["dishes"] == [(7, SLOT)]
    for wrong in (99, -1, "x", None, True):
        assert restored((wrong, SLOT)).done["dishes"] == [(7, SLOT)]
    log = restored(*((7, SLOT - n) for n in range(30)))
    assert len(log.done["dishes"]) == chores.MAX_TIMES
    # The latest of them.
    assert log.done["dishes"][-1] == (7, SLOT)
    assert len(log.meals) == chores.MEALS_PER_LOAD


@pytest.mark.parametrize("scene", choice_metrics.SCENES)
async def test_restarts_do_not_change_what_the_days_are_spent_on(monkeypatch, scene):
    """Four a day, off for five minutes each: within 5 points for every activity."""
    without = await choice_metrics.played(monkeypatch, scene)
    runs = await choice_metrics.simulate(
        monkeypatch, scene, restart_hours=6, off_minutes=5
    )
    for who in RESIDENTS:
        a, b = (choice_metrics.shares([r[who] for r in rs]) for rs in (without, runs))
        moved = {k: abs(a.get(k, 0) - b.get(k, 0)) for k in a.keys() | b.keys()}
        assert max(moved.values()) <= 5, (who, max(moved, key=moved.get))


async def test_the_chores_of_a_day_stay_within_their_limit(monkeypatch):
    """However often it restarts."""
    lines = await run_day(
        monkeypatch,
        start="2027-01-11",
        start_hour=8,  # midnight where the test lives
        days=2,
        restart_hours=1,
        off_minutes=2,
        extra=(("washer", "washer", "home", 30, 5), ("pot", "plant", "home", 40, 5)),
    )
    done = Counter()
    for line in lines.values():
        for before, step in zip(line, line[1:], strict=False):
            if step.activity in chores.PACED and before.activity == step.activity:
                key = chores.key_of(step.activity, step.furniture_id)
                done[key, _local_day(step.at)] += 1
    assert {key for key, _ in done} == {"dishes", "washer", "pot"}
    limits = {"dishes": 4, "washer": 2, "pot": 1}
    assert all(count <= limits[key] for (key, _), count in done.items()), done
