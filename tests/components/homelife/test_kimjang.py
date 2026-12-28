"""Kimjang (O-12): once a year, two friends, one saved result."""

import json
from datetime import datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import creativity, kimjang
from custom_components.homelife.apartment import Apartment
from custom_components.homelife.planner.rules.hobbies import HUMAN_LEISURE_SCHEDULE
from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import (
    SHARED_WINDOWS,
)

from .test_cooking import hungry
from .test_pet_bed import TICK, _evaluate, _home, _person, _runtime

MAT, FRIDGE = "kimjang_mat0", "kimchi_fridge1"
KINDS = (kimjang.MAT, kimjang.KIMCHI_FRIDGE)


def at(year=2026, month=11, day=20, hour=10):
    """The first tick of a kimjang window from this local time on."""
    zone = dt_util.get_default_time_zone()
    slot = int(datetime(year, month, day, hour, tzinfo=zone).timestamp() // TICK) + 1
    while kimjang.phase_of(slot) != 0:
        slot += 1
    return slot * TICK


def friends(*names):
    people = [_person(who, energy=90) for who in names or "ab"]
    for one in people:
        for other in people:
            if one is not other:
                one.affinity[other.id] = 4000
    return people


def events(runtime):
    return [e for e in runtime.journal if "kim" in e["event"]]


def hold(runtime, now, count=len(kimjang.STEPS)):  # noqa: B008
    return [_evaluate(runtime, now + n * TICK, update_plan=True) for n in range(count)]


def harvest(home, kind="herbs", sequence=1):
    key = f"g:{sequence}"
    home.pantry[key] = {
        "id": key,
        "author": "g",
        "name": "Gia",
        "sequence": sequence,
        "kind": kind,
        "result": "harvest",
        "created_at": 5.0 + sequence,
        "topic": "daily",
        "skill_after": 4,
        "crop": kind,
        "grower": "g",
        "grower_name": "Gia",
        "ingredient": None,
    }
    return key


def test_window_is_free():
    ours = range(kimjang.START, kimjang.START + len(kimjang.STEPS))
    for start, ticks in SHARED_WINDOWS.values():
        assert not set(ours) & set(range(start, start + ticks))
    assert SEAT_COUNTS[kimjang.MAT] == 2


def test_season():
    zone = dt_util.get_default_time_zone()
    months = {
        south: [
            m
            for m in range(1, 13)
            if kimjang.year_of(datetime(2026, m, 1, tzinfo=zone), south)
        ]
        for south in (False, True)
    }
    assert months == {False: [11, 12], True: [5, 6]}


def test_southern_home(hass):
    hass.config.latitude = -33.0
    runtime = _runtime(hass, friends(), kinds=KINDS)
    assert not hold(runtime, at())[0]["a"].get("shared_step")
    assert hold(runtime, at(month=5))[0]["a"]["shared_step"] == "kimjang_salt"


def test_whole_event(hass):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    crop = harvest(runtime.apartment)
    now = at()
    for phase, steps in enumerate(kimjang.STEPS):
        for update in (False, True, True, False):
            views = _evaluate(runtime, now + phase * TICK, update_plan=update)
            assert tuple(views[w]["shared_step"] for w in "ab") == steps
            assert views["a"]["shared_peer_id"] == "b"
            assert views["b"]["shared_peer_id"] == "a"
            assert views["b"]["furniture_id"] == MAT and views["b"]["seat_index"] == 1
            stores = steps[0] == "kimjang_store"
            assert views["a"]["furniture_id"] == (FRIDGE if stores else MAT)
        done = kimjang.made(runtime.apartment, 2026)
        assert done is (phase == kimjang.LAST)
    row = runtime.apartment.pantry["kimjang:2026"]
    assert row["left"] == kimjang.PORTIONS and row["grower_name"] == "Gia"
    assert crop not in runtime.apartment.pantry
    assert [e["event"] for e in events(runtime)] == ["resident_kimjang_homegrown"]
    # Everybody is back to an ordinary plan, and it is not held again this year.
    after = _evaluate(runtime, now + len(kimjang.STEPS) * TICK, update_plan=True)
    assert not any(v.get("shared_step") for v in after.values())
    for later in (at(hour=13), at(month=12, day=30)):
        assert not hold(runtime, later)[0]["a"].get("shared_step")
    assert hold(runtime, at(year=2027))[0]["a"]["shared_step"] == "kimjang_salt"
    assert [r["year"] for r in runtime.apartment.pantry.values()] == [2027]


def test_reads_change_nothing(hass):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    for n in range(len(kimjang.STEPS)):
        _evaluate(runtime, at() + n * TICK)
    assert not runtime.apartment.pantry and not events(runtime)


def test_only_the_mat(hass):
    runtime = _runtime(hass, friends(), kinds=(kimjang.MAT,))
    last = hold(runtime, at())[-1]
    assert {v["shared_step"] for v in last.values()} == {"kimjang_tidy"}
    assert kimjang.portions(runtime.apartment) == kimjang.PORTIONS


@pytest.mark.parametrize("why", ["mat", "hungry", "tired", "leave", "skip", "restart"])
def test_interrupted(hass, why):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    now = at()
    hold(runtime, now, 2)
    home, step = runtime.apartment, 2
    if why == "mat":
        del home.furniture[MAT]
    elif why == "hungry":
        home.residents["a"].hunger = 5
    elif why == "tired":
        home.residents["b"].energy = 5
    elif why == "leave":
        del home.residents["b"]
    elif why == "skip":
        step = 3
    else:
        runtime._event_run = None
    for n in range(step, len(kimjang.STEPS)):
        views = _evaluate(runtime, now + n * TICK, update_plan=True)
        assert not any(v.get("shared_step") for v in views.values())
        assert MAT not in {v["furniture_id"] for v in views.values()}
    assert not home.pantry
    if why in ("skip", "restart"):
        # The next cycle tries again.
        assert hold(runtime, now + 53 * TICK)[-1]["a"]["shared_step"] == "kimjang_store"
        assert kimjang.made(home, 2026)


def signal(hass, runtime, kind, now):
    """Something at home that asks for attention: its device, just now."""
    item = next(i for i in runtime.apartment.furniture.values() if i.kind == kind)
    entity, state, attributes = {
        "robot_vacuum": ("vacuum.test", "error", {}),
        "doorbell": (
            "event.door",
            dt_util.utc_from_timestamp(now - 20).isoformat(),
            {"event_type": "ring", "event_types": ["ring"], "device_class": "doorbell"},
        ),
        "tv": ("media_player.test", "playing", {}),
    }[kind]
    runtime.apartment.bindings[f"furniture:{item.id}"] = entity
    hass.states.async_set(entity, state, attributes, timestamp=now - 20)


@pytest.mark.parametrize("step", [0, 3])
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
        assert not any(v.get("shared_step") for v in views.values())
    assert not runtime.apartment.pantry


def test_storing_does_not_change_the_plans_of_that_tick(hass):
    """Somebody hungry finds the new kimchi on the next tick, not halfway through."""
    people = friends(*"abc")
    runtime = _runtime(hass, people, kinds=(*KINDS, "dining_table"))
    hold(runtime, at(), kimjang.LAST)
    people[2].hunger = 10
    now = at() + kimjang.LAST * TICK
    seen = [
        {
            w: (v["activity"], v["furniture_id"], v.get("shared_step"))
            for w, v in _evaluate(runtime, now + n, update_plan=n % 2 == 0).items()
        }
        for n in range(4)
    ]
    assert kimjang.made(runtime.apartment, 2026)
    assert seen[0]["a"][2] == "kimjang_store"
    assert all(plan == seen[0] for plan in seen)


def test_start_is_settled_once(hass):
    """Friends who become free after the plan of the tick wait for the next cycle."""
    people = friends()
    runtime = _runtime(hass, people, kinds=KINDS)
    people[0].energy = 5
    assert not _evaluate(runtime, at(), update_plan=True)["b"].get("shared_step")
    people[0].energy = 90
    people[0].planned_activity = "rest"
    for update in (False, True, False):
        views = _evaluate(runtime, at() + 5, update_plan=update)
        assert not any(v.get("shared_step") for v in views.values())


def looks(runtime, now):
    """What everybody does in the plan of a tick and whenever it is looked at again."""
    return [
        {
            who: (v["activity"], v["furniture_id"], v.get("shared_step"))
            for who, v in _evaluate(runtime, now + n, update_plan=update).items()
        }
        for n, update in enumerate((True, False, True, False))
    ]


def assert_no_second_thoughts(hass, mat, now):
    """Nobody turns to a coffee or a project after the plan that held them back."""
    held_back = set()
    for who in "abcdefghijklmnopqrstuvwxyz":
        # Alone it cannot start; for the third friend it starts without them.
        for names, kind in (
            ([who], "coffee_machine"),
            ([who], "desk"),
            (["A", "B", who], "coffee_machine"),
        ):
            seen = looks(_runtime(hass, friends(*names), kinds=(mat, kind)), now)
            assert bool(seen[0][names[0]][2]) is (len(names) == 3)
            assert all(look[who] == seen[0][who] for look in seen), (names, kind)
            plain = looks(_runtime(hass, friends(*names), kinds=(kind,)), now)
            if (what := plain[0][who][0]) in ("coffee", "create"):
                assert seen[0][who][0] != what
                held_back.add((what, len(names)))
    assert held_back >= {("coffee", 1), ("create", 1)}


def test_a_missed_start_stays_missed(hass):
    assert_no_second_thoughts(hass, kimjang.MAT, at())


@pytest.mark.parametrize("edge", ["opens", "closes", "mat"])
def test_a_change_within_the_first_tick_waits(hass, monkeypatch, edge):
    """The hour that passes, or a mat put down, after the plan is for the next tick."""
    now, drank = at(), 0
    if edge != "mat":
        real = kimjang.year_of

        def year_of(when, south):
            open_now = (when.timestamp() > now) is (edge == "opens")
            return real(when, south) if open_now else None

        monkeypatch.setattr(kimjang, "year_of", year_of)
    for who in "abcdefghijklmnopqrstuvwxyz":
        runtime = _runtime(hass, friends(who), kinds=("coffee_machine", kimjang.MAT))
        mat = runtime.apartment.furniture["kimjang_mat1"]
        if edge == "mat":
            del runtime.apartment.furniture[mat.id]
        plan = looks(runtime, now)[0] if edge == "mat" else None
        runtime.apartment.furniture[mat.id] = mat
        seen = looks(runtime, now)
        assert all(look == (plan or seen[0]) for look in seen), who
        drank += seen[0][who][0] == "coffee"
    assert bool(drank) is (edge != "closes")


@pytest.mark.parametrize("kinds", [("coffee_machine", "sofa"), ("shower_booth",)])
def test_nothing_is_cut_in_half(hass, kinds):
    started = 0
    for names in ("ab", "cd", "ej", "xy"):
        for day in range(1, 15):
            runtime = _runtime(hass, friends(*names), kinds=(*KINDS, *kinds))
            now = at(day=day)
            before = hold(runtime, now - 4 * TICK, 4)[-1]
            views = _evaluate(runtime, now, update_plan=True)
            if any(v.get("shared_step") for v in views.values()):
                started += 1
                for view in before.values():
                    assert view["coffee_stage"] != "brew"
                    assert view["shower_step"] != "shower"
    assert started


def test_alone_nobody_waits_for_it(hass):
    people = friends(*"abc")
    runtime = _runtime(hass, people, kinds=(*KINDS, "bed", "desk", "bookcase"))
    people[1].energy = people[2].energy = 5
    view = _evaluate(runtime, at(), update_plan=True)["a"]
    assert view["activity"] != "rest" and not view.get("shared_step")


def test_who_takes_part(hass):
    now = at()
    strangers = [_person("a", energy=90), _person("b", energy=90)]
    runtime = _runtime(hass, strangers, kinds=KINDS)
    assert not _evaluate(runtime, now)["a"].get("shared_step")
    assert not _evaluate(_runtime(hass, friends("a"), kinds=KINDS), now)["a"].get(
        "shared_step"
    )
    runtime = _runtime(hass, friends(*"abcd"), kinds=(kimjang.MAT, kimjang.MAT))
    for views in hold(runtime, now):
        busy = {w for w, v in views.items() if v.get("shared_step")}
        assert busy == {"a", "b"}


def test_other_rooms(hass):
    """The two stay although the schedule sends them visiting on one of the ticks."""
    runtime = _home(
        hass,
        friends(),
        {"home": KINDS, "other": ["sofa", "tv"], "third": ["bookcase"]},
    )
    finished = 0
    for cycle in range(12):
        steps = [
            {v.get("shared_step") for v in views.values()}
            for views in hold(runtime, at() + cycle * 53 * TICK)
        ]
        if steps[0] != {None}:
            assert None not in set().union(*steps)
            finished += 1
    assert finished == 1


@pytest.mark.parametrize("names", ["ab", "cd", "ej", "km", "qz", "xy"])
def test_everyday_objects_do_not_prevent_it(hass, names):
    runtime = _runtime(
        hass, friends(*names), kinds=(*KINDS, *HUMAN_LEISURE_SCHEDULE, "sofa", "desk")
    )
    for cycle in range(12):
        hold(runtime, at() + cycle * 53 * TICK)
    assert kimjang.made(runtime.apartment, 2026)


def test_reserved_and_unsuitable_harvests_stay(hass):
    runtime = _runtime(hass, friends(), kinds=KINDS)
    home = runtime.apartment
    reserved = harvest(home, "sprouts", 1)
    tomato = harvest(home, "tomatoes", 2)
    a = home.residents["a"].creative
    a.goal = creativity.Goal(
        "a:1", "cooking", "simple_meal", "daily", "daily", 1.0, 10**15
    )
    a.goal.ingredient = {
        "id": reserved,
        "crop": "sprouts",
        "grower": "g",
        "grower_name": "Gia",
    }
    hold(runtime, at())
    assert set(home.pantry) == {reserved, tomato, "kimjang:2026"}
    assert home.pantry["kimjang:2026"]["crop"] is None
    assert events(runtime)[0]["event"] == "resident_kimjang"


def stocked(hass, residents, kinds, left=kimjang.PORTIONS):
    runtime = _runtime(hass, residents, kinds=kinds)
    makers = friends()
    kimjang.store(runtime.apartment, 2026, makers, 10.0)["left"] = left
    return runtime


def test_meal_with_kimchi(hass):
    runtime = stocked(hass, [hungry("a")], (kimjang.KIMCHI_FRIDGE, "dining_table"))
    now = at(hour=12)
    cook = _evaluate(runtime, now, update_plan=True)["a"]
    assert (cook["activity"], cook["meal_kind"]) == ("cook", "kimchi_fridge")
    assert kimjang.portions(runtime.apartment) == kimjang.PORTIONS
    for update in (False, True, True, False):
        eat = _evaluate(runtime, now + TICK, update_plan=update)["a"]
        assert eat["activity"] == "snack" and eat["furniture_kind"] == "dining_table"
    assert eat["kimchi"]
    assert kimjang.portions(runtime.apartment) == kimjang.PORTIONS - 1
    assert [e["event"] for e in events(runtime)] == ["resident_ate_kimchi"]


def test_last_portion_goes_to_one(hass):
    kinds = (kimjang.KIMCHI_FRIDGE, kimjang.KIMCHI_FRIDGE, "dining_table")
    runtime = stocked(hass, [hungry("a"), hungry("b")], kinds, left=1)
    now = at(hour=12)
    first = _evaluate(runtime, now, update_plan=True)
    assert [first[w]["meal_kind"] for w in "ab"] == ["kimchi_fridge", None]
    then = _evaluate(runtime, now + TICK, update_plan=True)
    assert then["a"]["kimchi"] and then["b"]["meal_kind"] is None
    assert kimjang.portions(runtime.apartment) == 0
    assert kimjang.made(runtime.apartment, 2026)


def test_no_kimchi_keeps_the_old_kitchen(hass):
    runtime = _runtime(hass, [hungry("a")], (kimjang.KIMCHI_FRIDGE, "kitchen_counter"))
    for n in range(8):
        view = _evaluate(runtime, at(hour=12) + n * TICK, update_plan=True)["a"]
        assert view["furniture_kind"] != "kimchi_fridge"


def test_saved_and_restored():
    home = Apartment.starter()
    kimjang.store(home, 2026, friends(), 10.0, {"id": "x", **SOURCE})
    kimjang.take(home)
    saved = json.loads(json.dumps(home.dump()))
    again = Apartment.restore(saved)
    assert again.pantry == home.pantry
    assert Apartment.restore(again.dump()).pantry == home.pantry
    # A resident who shares the maker's ID learns nothing from it.
    assert not again.residents["mori"].creative.completed


SOURCE = {"crop": "herbs", "grower": "g", "grower_name": "Gia"}


@pytest.mark.parametrize(
    "change",
    [
        {"left": -1},
        {"left": 31},
        {"left": True},
        {"year": "2026"},
        {"id": "kimjang:1"},
        {"makers": [{"id": "a"}]},
        {"makers": None},
        {"created_at": "now"},
    ],
)
def test_damaged_rows_are_dropped(change):
    home = Apartment.starter()
    kimjang.store(home, 2026, friends(), 10.0)
    saved = home.dump()
    saved["pantry"]["kimjang:2026"].update(change)
    assert not Apartment.restore(saved).pantry


def test_damaged_source_is_forgotten():
    home = Apartment.starter()
    kimjang.store(home, 2026, friends(), 10.0, {"id": "x", **SOURCE})
    saved = home.dump()
    saved["pantry"]["kimjang:2026"]["crop"] = ["herbs"]
    row = Apartment.restore(saved).pantry["kimjang:2026"]
    assert row["crop"] is None and row["grower"] is None
