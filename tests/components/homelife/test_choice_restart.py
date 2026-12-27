"""CHOICE-03: what was lately done outlives a restart (docs/RESIDENT-CHOICE-DESIGN.md)."""

import json
from collections import Counter
from datetime import UTC, datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import choice, chores, family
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
    runtime._chore_log.done = {"dishes": [(1, SLOT, "a")]}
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
        "dishes": [(day - 1, SLOT - 900, None), (day, SLOT - 300, None)],
        "home_plant4": [(day, SLOT - 100, None)],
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
    monkeypatch.setattr(ChoreLog, "commit", lambda *args: set())
    runtime._evaluate_residents(NOON + TICK, set(HOUSE), update_plan=True)
    assert not runtime._world_dirty
    monkeypatch.setattr(ChoreLog, "commit", lambda *args: {"a"})
    runtime._evaluate_residents(NOON + TICK, set(HOUSE), update_plan=False)
    assert not runtime._world_dirty
    runtime._evaluate_residents(NOON + TICK, set(HOUSE), update_plan=True)
    assert runtime._world_dirty
    # The time of the save itself would tell when somebody linked did it.
    runtime._world_dirty = False
    runtime.family_links["a"] = "person.anna"
    runtime._evaluate_residents(NOON + TICK, set(HOUSE), update_plan=True)
    assert not runtime._world_dirty


# What may become of the link of "a" to a real person.
WAYS = {
    "linked": lambda runtime: None,
    "unlinked": lambda runtime: runtime.async_set_family_link("a", None),
    "relinked": lambda runtime: runtime.async_set_family_link("a", "person.ben"),
    "dropped": lambda runtime: (
        setattr(runtime.apartment.residents["a"], "kind", "cat"),
        runtime._sync_family(),
    ),
}


def _times(runtime):
    """Every time in what is saved of the choices and the chores."""
    found = []

    def walk(value):
        if isinstance(value, dict):
            value = list(value.values())
        if isinstance(value, list):
            for one in value:
                walk(one)
        # Days are counted in hundreds of thousands, seconds in billions.
        elif type(value) in (int, float) and value > 1e8:
            found.append(value)

    saved = json.loads(json.dumps(runtime._storage_data()))
    walk([saved["choices"], saved["chores"]])
    return found


def _lived(hass, monkeypatch, *others):
    """An afternoon with "a", linked all along, and with every kind of record."""
    clock = {"now": NOON}
    monkeypatch.setattr(
        dt_util, "utcnow", lambda: datetime.fromtimestamp(clock["now"], UTC)
    )
    for name in ("_changed", "_watch_family"):
        monkeypatch.setattr(RoomRuntime, name, lambda self, now=None: None)
    runtime = _house(hass, "a", *others, extra=("washer", "plant"))
    runtime.family_links["a"] = "person.anna"
    log, day = runtime._chore_log, _local_day(NOON)
    for n in range(100):
        clock["now"] = NOON + n * TICK
        runtime._advance_world(clock["now"])
    slot = int(clock["now"] // TICK)
    log.done = {
        "dishes": [(day - 1, SLOT - 700, "a")],
        "home_washer3": [(day, SLOT + 10, "a"), (day, SLOT + 30, "a")],
        "home_plant4": [(day, slot, "a")],
    }
    log.meals, log.eating["a"] = [(slot - 3, "a")], (slot, True)
    log.claims = {"home_plant4": ("a", "home_plant4", slot - 1)}
    assert runtime._done["a"] and runtime._choices["a"]
    return runtime, clock


@pytest.mark.parametrize("restarts", [(), (0,), (300,), (300, 7200)])
@pytest.mark.parametrize("way", WAYS)
@pytest.mark.parametrize("order", ["restart_first", "link_first"])
def test_no_time_of_somebody_linked_is_saved(hass, monkeypatch, way, restarts, order):
    """Whatever becomes of the link and whenever it restarts, none of its time shows.

    Alone at home, every time there is belongs to them. The only ones saved are those
    of a restart or of the end of the link itself.
    """
    runtime, clock = _lived(hass, monkeypatch)
    assert _times(runtime) == []
    known = []

    def restart():
        nonlocal runtime
        for off in restarts:
            clock["now"] += off
            runtime = _again(hass, runtime, clock["now"])
            known.append(clock["now"])

    def change():
        clock["now"] += 600
        WAYS[way](runtime)
        known.append(clock["now"])

    midnight = NOON - 12 * 3600
    for step in (restart, change) if order == "restart_first" else (change, restart):
        step()
        for at in _times(runtime):
            assert any(0 <= then - at <= 2 * TICK for then in (*known, midnight)), at
    # What was done counts for its day all the same.
    slot, day = int(clock["now"] // TICK) + 1, _local_day(clock["now"])
    log = runtime._chore_log
    assert not log.open("laundry", "home_washer3", slot, day)
    assert not log.open("water_plant", "home_plant4", slot, day)


def test_of_two_only_the_linked_one_is_left_out(hass, monkeypatch):
    runtime, clock = _lived(hass, monkeypatch, "b")
    runtime._chore_log.done = {"dishes": [(1, SLOT, "a"), (1, SLOT + 1, "b")]}
    runtime._chore_log.eating["b"] = (SLOT, True)
    # Being out is never saved, of nobody.
    runtime._done["b"]["family_away"] = clock["now"]
    saved = runtime._storage_data()
    assert set(saved["choices"]) == {"b"}
    assert "family_away" not in saved["choices"]["b"]["done"]
    assert set(saved["chores"]["eating"]) == {"b"}
    assert saved["chores"]["done"] == {"dishes": [[1, None], [1, (SLOT + 1) * TICK]]}


def test_an_undated_chore_is_not_saved_between_dated_ones(hass, monkeypatch):
    """Its place among the others would say when it was done."""
    runtime, _ = _lived(hass, monkeypatch, "b")
    runtime._chore_log.done = {
        "dishes": [(1, SLOT, "b"), (1, SLOT + 1, "a"), (1, SLOT + 2, "b")]
    }
    assert runtime._storage_data()["chores"]["done"]["dishes"] == [
        [1, None],
        [1, SLOT * TICK],
        [1, (SLOT + 2) * TICK],
    ]


def test_the_order_of_chores_does_not_say_which_was_finished_first(hass, monkeypatch):
    """An undated chore first among the names would be older than the dated next one."""
    runtime, _ = _lived(hass, monkeypatch, "b")
    rows = {"wipe": [(1, SLOT, "a")], "dishes": [(1, SLOT + 1, "b")]}
    saved = []
    for order in (list(rows), list(reversed(rows))):
        runtime._chore_log.done = {key: list(rows[key]) for key in order}
        saved.append(json.dumps(runtime._storage_data()["chores"]["done"]))
    assert saved[0] == saved[1]
    assert list(json.loads(saved[0])) == ["dishes", "wipe"]


def test_a_link_that_ended_leaves_no_order_behind(hass, monkeypatch):
    """What is dated anew goes where its new time belongs, not where it was done."""
    runtime, clock = _lived(hass, monkeypatch, "b")
    day, slot = _local_day(NOON), int(clock["now"] // TICK)
    runtime._chore_log.done = {
        "dishes": [(day, slot - 90, "b"), (day, slot - 60, "a"), (day, slot - 30, "b")]
    }
    WAYS["unlinked"](runtime)
    rows = runtime._storage_data()["chores"]["done"]["dishes"]
    assert [at // TICK for _, at in rows] == [slot - 90, slot - 30, slot - 1]


@pytest.mark.parametrize(
    "bad",
    ["x", None, -1, 1.5, True, 10**20, [], float("nan"), float("inf")],
)
def test_a_broken_habit_is_left_out_alone(hass, bad):
    def change(saved):
        [row] = saved["apartment"]["residents"]
        row["habits"] = {"sit": bad, "coffee": bad, "read": 7}
        row["habit_progress"] = {"sit": "x", "read": 3.5}

    runtime = _house(hass)
    after = _again(hass, runtime, NOON, change)
    member = after.apartment.residents["a"]
    assert member.habits == {"read": 7}
    assert member.habit_progress == {"read": 3.5}
    for n in range(40):
        after._advance_world(NOON + n * TICK)


@pytest.mark.parametrize(
    "bad",
    ["x", None, -1, True, 7 * 86400 + 1, 10**400, [], float("nan"), float("inf")],
)
def test_a_broken_closeness_is_left_out_alone(hass, bad):
    def change(saved):
        rows = saved["apartment"]["residents"]
        rows[0]["affinity"] = {"b": bad, "c": 7 * 86400}

    runtime = _house(hass, *"abc")
    after = _again(hass, runtime, NOON, change)
    assert after.apartment.residents["a"].affinity == {"c": 7 * 86400}
    # One such value used to stop the plan of the whole home.
    for n in range(40):
        after._advance_world(NOON + n * TICK)


@pytest.mark.parametrize("raw", [None, [], "x", 3])
def test_a_broken_list_of_friends_starts_empty(hass, raw):
    def change(saved):
        saved["apartment"]["residents"][0]["affinity"] = raw

    after = _again(hass, _house(hass), NOON, change)
    assert after.apartment.residents["a"].affinity == {}


@pytest.mark.parametrize("raw", [None, [], "x", 3])
def test_broken_habits_start_as_none(hass, raw):
    def change(saved):
        saved["apartment"]["residents"][0].update(habits=raw, habit_progress=raw)

    after = _again(hass, _house(hass), NOON, change)
    assert after.apartment.residents["a"].habits == {}


def test_a_real_day_out_leaves_no_time_behind(hass, monkeypatch):
    """Out and home again, with a chore waiting for the return, and a restart."""
    runtime, clock = _lived(hass, monkeypatch)
    # Nobody leaves a home without a front door.
    runtime.apartment.add_opening("home", "north", 1, "entry_door")
    presence = runtime._presence["a"] = family.Presence()
    runtime._hand_out_presence()
    log = runtime._chore_log
    log.done, log.claims = {}, {}
    seen = []
    presence.observe(True, clock["now"])
    for n in range(400):
        clock["now"] += TICK
        if n in (20, 160):
            presence.observe(n == 160, clock["now"])
        views = runtime._advance_world(clock["now"])
        # Nobody is planned while they are away.
        seen.append(views[0]["activity"] if views else "away")
        assert _times(runtime) == [], (n, seen[-1])
    # They really were out, and the washing was done once they were back.
    assert "away" in seen and "away" not in seen[-100:]
    assert "laundry" in seen[seen.index("away") :]
    assert log.done["home_washer3"]
    after = _again(hass, runtime, clock["now"])
    assert after.family_links == {"a": "person.anna"}
    assert _times(after) == [] or all(
        0 <= clock["now"] - at <= 2 * TICK for at in _times(after)
    )


@pytest.mark.parametrize("held", [False, True])
def test_a_chore_done_on_this_very_slot_is_over(held):
    """Without its turn it would look like one still to come, and be begun again."""
    raw = {"done": {"w": [[7, NOON]]}}
    if held:
        raw["claims"] = {"w": ["a", "w", NOON - TICK]}
    log = ChoreLog.restore(raw, NOON, lambda at: 7, NOON - 43200, ("a",), ("w",))
    assert log.done["w"] == [(7, SLOT if held else SLOT - 1, None)]
    assert log.holds("laundry", "w", "a", SLOT) is held
    assert not log.open("laundry", "w", SLOT, 7)


@pytest.mark.parametrize("before", [0, 1])
def test_a_chore_without_a_time_waits_as_long_as_it_might_have_to(before):
    """Today: from now on. The day before: from midnight, so not into the afternoon."""
    today, midnight = 700000, NOON - 12 * 3600
    log = ChoreLog.restore(
        {"done": {"w": [[today - before, None], [today + 1, None], ["x", None]]}},
        NOON,
        lambda at: today if at >= midnight else today - 1,
        midnight,
        (),
        ("w",),
    )
    [(day, at, who)] = log.done["w"]
    assert (day, who) == (today - before, None)
    assert at * TICK < (midnight if before else NOON)
    assert log.open("laundry", "w", SLOT, today) is bool(before)
    assert log.open("laundry", "w", SLOT + 400, today)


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
            NOON - 12 * 3600,
            (),
            (),
        )

    assert restored((8, SLOT)).done["dishes"] == [(8, SLOT, None)]
    assert restored((7, SLOT)).done["dishes"] == [(7, SLOT, None)]
    for wrong in (99, -1, "x", None, True):
        assert restored((wrong, SLOT)).done["dishes"] == [(7, SLOT, None)]
    log = restored(*((7, SLOT - n) for n in range(30)))
    assert len(log.done["dishes"]) == chores.MAX_TIMES
    # The latest of them.
    assert log.done["dishes"][-1] == (7, SLOT, None)
    assert len(log.meals) == chores.MEALS_PER_LOAD


@pytest.mark.parametrize("scene", choice_metrics.SCENES)
async def test_restarts_do_not_change_what_the_days_are_spent_on(monkeypatch, scene):
    """Four a day, off for five minutes each: within 5 points for every activity.

    Three runs alone move by up to 6 either way, on any version; twelve by about 3.
    """
    days = ("03-22", "04-12", "05-03", "05-24", "06-14", "07-05", "08-02", "08-23")
    more = [(n, f"2027-{day}") for n, day in enumerate((*days, "09-13"), 4)]
    without = [
        *await choice_metrics.played(monkeypatch, scene),
        *await choice_metrics.simulate(monkeypatch, scene, dates=more),
    ]
    runs = await choice_metrics.simulate(
        monkeypatch,
        scene,
        dates=(*choice_metrics.RUNS, *more),
        restart_hours=6,
        off_minutes=5,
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
