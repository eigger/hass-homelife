"""The floor table (O-12): stew or pork belly cooked at the table, shared or alone."""

import pytest

from custom_components.homelife import kimjang, pyeongsang, yutnori
from custom_components.homelife.holidays import HOLIDAYS
from custom_components.homelife.planner import shared
from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import (
    FLOOR_MEALS,
    FLOOR_TIDY,
    SHARED_WINDOWS,
)
from custom_components.homelife.routine import advance_needs

from .test_kimjang import friends, signal
from .test_pet_bed import TICK, _at, _evaluate, _person, _runtime

KINDS = ("floor_table",)
TABLE = "floor_table0"
START, COUNT = SHARED_WINDOWS["floor_table"]
STEW, PORK = 0, 1


def at(menu=STEW, hour=10):
    """The first tick of a window with this dish."""
    slot = int(_at(hour) // TICK) + 1
    while slot % 53 != START or slot // 53 % 2 != menu:
        slot += 1
    return slot * TICK


def pair_steps(menu):
    return [*FLOOR_MEALS[menu][0], FLOOR_TIDY]


def solo_steps(menu):
    return [*FLOOR_MEALS[menu][1], FLOOR_TIDY[0]]


def steps(views):
    return tuple(v["shared_step"] for v in views.values() if v.get("shared_step"))


def look(views):
    keys = ("activity", "furniture_id", "seat_index", "shared_peer_id", "x", "y")
    return {
        who: (v.get("shared_step"), *(v.get(key) for key in keys))
        for who, v in views.items()
    }


def test_window_is_free():
    """Neither another shared object nor an event uses these ticks."""
    ours = set(range(START, START + COUNT))
    assert max(ours) < 53 and COUNT == 3 and SEAT_COUNTS["floor_table"] == 2
    for kind, (start, ticks) in SHARED_WINDOWS.items():
        assert kind == "floor_table" or not ours & set(range(start, start + ticks))
    for event in (kimjang, pyeongsang, yutnori, *HOLIDAYS):
        assert not ours & set(range(event.START, event.START + len(event.STEPS)))


@pytest.mark.parametrize("menu", [STEW, PORK])
def test_two_friends_share_a_meal(hass, menu):
    people = friends()
    runtime = _runtime(hass, people, kinds=KINDS)
    expected = [("play", "shared_game"), ("snack", "shared_meal"), ("sit", "sit")]
    for n in range(COUNT):
        views = _evaluate(runtime, at(menu) + n * TICK, update_plan=True)
        assert steps(views) == pair_steps(menu)[n]
        for seat, who in enumerate(people):
            view = views[who.id]
            assert (view["furniture_id"], view["seat_index"]) == (TABLE, seat)
            assert (view["shared_id"], view["shared_peer_id"]) == (TABLE, "ba"[seat])
            assert (view["activity"], who.planned_activity) == expected[n]
    after = _evaluate(runtime, at(menu) + COUNT * TICK, update_plan=True)
    assert not steps(after)
    assert TABLE not in {v["furniture_id"] for v in after.values()}


@pytest.mark.parametrize("menu", [STEW, PORK])
def test_alone(hass, menu):
    """Somebody alone, or with nobody who is a friend, cooks for one."""
    strangers = [_person("a", energy=90), _person("b", energy=90)]
    for people in ([_person("a", energy=90)], strangers):
        runtime = _runtime(hass, people, kinds=KINDS)
        for n in range(COUNT):
            views = _evaluate(runtime, at(menu) + n * TICK, update_plan=True)
            assert steps(views) == (solo_steps(menu)[n],)
            (view,) = (v for v in views.values() if v.get("shared_step"))
            assert view["shared_peer_id"] is None and view["seat_index"] == 0


def test_only_the_meal_feeds(hass):
    people = friends()
    runtime = _runtime(hass, people, kinds=KINDS)
    levels = []
    for n in range(COUNT + 1):
        now = at() + n * TICK
        for one in people:
            if n:
                advance_needs(one, now, lambda _: 10)
            else:
                one.hunger, one.needs_updated_at = 60, now
        levels.append(people[0].hunger)
        _evaluate(runtime, now, update_plan=True)
    cooked, eaten, tidied = (b - a for a, b in zip(levels, levels[1:], strict=False))
    assert cooked < 0 and eaten > 0 and tidied < 0


@pytest.mark.parametrize("menu", [STEW, PORK])
@pytest.mark.parametrize("names", ["a", "ab"])
def test_reads_agree_with_the_plan(hass, menu, names):
    runtime = _runtime(hass, friends(*names), kinds=KINDS)
    for n in range(-1, COUNT + 1):
        now = at(menu) + n * TICK
        shown = [
            look(_evaluate(runtime, now + m, update_plan=m == 1)) for m in range(4)
        ]
        assert shown[0] == shown[1] == shown[2] == shown[3]
        assert bool(steps(_evaluate(runtime, now))) is (0 <= n < COUNT)


@pytest.mark.parametrize("menu", [STEW, PORK])
@pytest.mark.parametrize("step", range(COUNT))
@pytest.mark.parametrize(("need", "value"), [("hunger", 5), ("energy", 5), ("fun", 5)])
def test_a_need_goes_first_and_the_other_goes_on(hass, menu, step, need, value):
    people = friends()
    runtime = _runtime(hass, people, kinds=KINDS)
    for n in range(step):
        _evaluate(runtime, at(menu) + n * TICK, update_plan=True)
    setattr(people[1], need, value)
    for n in range(step, COUNT):
        views = _evaluate(runtime, at(menu) + n * TICK, update_plan=True)
        assert not views["b"].get("shared_step")
        # The dish does not change with the company.
        assert views["a"]["shared_step"] == solo_steps(menu)[n]


@pytest.mark.parametrize("menu", [STEW, PORK])
def test_somebody_joins_a_meal(hass, menu):
    people = friends()
    runtime = _runtime(hass, people, kinds=KINDS)
    people[1].hunger = 5
    first = _evaluate(runtime, at(menu), update_plan=True)
    assert steps(first) == (solo_steps(menu)[0],)
    people[1].hunger, people[1].planned_activity = 90, "sit"
    runtime._cooking.clear()  # Their own meal is over.
    assert (
        steps(_evaluate(runtime, at(menu) + TICK, update_plan=True))
        == pair_steps(menu)[1]
    )


@pytest.mark.parametrize("step", range(COUNT))
@pytest.mark.parametrize(
    ("kind", "activity"),
    [("robot_vacuum", "vacuum_help"), ("doorbell", "answer_door"), ("tv", "tv")],
)
def test_the_home_goes_first(hass, kind, activity, step):
    runtime = _runtime(hass, friends(), kinds=(*KINDS, kind))
    for n in range(step):
        _evaluate(runtime, at() + n * TICK, update_plan=True)
    now = at() + step * TICK
    signal(hass, runtime, kind, now)
    seen = []
    for update in (False, True, False):
        views = _evaluate(runtime, now, update_plan=update)
        busy = [v for v in views.values() if v["activity"] == activity]
        assert busy or kind == "tv"
        assert all(not v.get("shared_step") for v in busy)
        seen.append(look(views))
    assert seen[0] == seen[1] == seen[2]


def test_a_player_request_goes_first(hass):
    """Whoever does what the player asked stays out of it, the other goes on."""
    people = friends()
    runtime = _runtime(hass, people, kinds=KINDS)
    now = at() + TICK
    people[0].reaction = {"activity": "rest", "room_id": "home", "until": now + 300}
    seen = []
    for update in (False, True, False):
        views = _evaluate(runtime, now, update_plan=update)
        assert not views["a"].get("shared_step")
        assert views["b"]["shared_step"] == "stew_eat"
        seen.append(look(views))
    assert seen[0] == seen[1] == seen[2]


def test_a_hobby_or_a_chore_under_way_is_kept(hass):
    """Those follow each person's own clock; whoever is busy does not come."""
    kinds = ("telescope", "planter_box", "treadmill", "laundry_basket", "washer")
    kept = 0
    for names in ("ab", "cd", "ej", "kx", "xy", "mz", "qv"):
        table = _runtime(hass, friends(*names), kinds=(*kinds, *KINDS))
        plain = _runtime(hass, friends(*names), kinds=kinds)
        for n in range(-6, COUNT):
            now = at() + n * TICK
            with_table = _evaluate(table, now, update_plan=True)
            without = _evaluate(plain, now, update_plan=True)
            for who, view in without.items():
                if view["household_step"] or view["exercise_step"]:
                    kept += n >= 0
                    assert not with_table[who].get("shared_step")
                    for key in ("household_step", "exercise_step", "furniture_id"):
                        assert with_table[who][key] == view[key]
    assert kept


@pytest.mark.parametrize("kind", ["mori", "robot", "cat"])
def test_only_people_sit_down(hass, kind):
    runtime = _runtime(hass, [_person("a", kind=kind, energy=90)], kinds=KINDS)
    for n in range(COUNT):
        assert not steps(_evaluate(runtime, at() + n * TICK, update_plan=True))


def test_a_home_without_one_is_as_before(hass, monkeypatch):
    kinds = ("dining_table", "sofa", "induction", "coffee_machine", "telescope")
    new = _runtime(hass, friends(*"abc"), kinds=kinds)
    old = _runtime(hass, friends(*"abc"), kinds=kinds)
    windows = {k: v for k, v in SHARED_WINDOWS.items() if k != "floor_table"}
    for n in range(106):
        now = at() + n * TICK
        after = _evaluate(new, now, update_plan=True)
        with monkeypatch.context() as patch:
            patch.setattr(shared, "SHARED_WINDOWS", windows)
            assert _evaluate(old, now, update_plan=True) == after


def test_nobody_eats_twice_in_a_row(hass):
    """A dining table in the same room takes turns with the floor table."""
    runtime = _runtime(hass, friends(), kinds=(*KINDS, "dining_table"))
    meals = []
    start = int(at() // TICK) // 53
    for cycle in range(start, start + 8):
        for tick in (START + 1, 53):
            now = (cycle * 53 + tick) * TICK
            for who in runtime.apartment.residents.values():
                who.energy = who.hunger = who.fun = 90
                who.planned_activity = "sit"
            if found := steps(_evaluate(runtime, now, update_plan=True)):
                meals.append((cycle, found[0]))
    kinds = [step for _, step in meals]
    assert {"stew_eat", "pork_feed", "meal"} == set(kinds)
    # One meal each time, whichever table it is at.
    assert [cycle for cycle, _ in meals] == list(range(start, start + 8))
