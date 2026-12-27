"""CHOICE-05: something to do where no furniture is left (RESIDENT-CHOICE-DESIGN.md)."""

import json
from collections import Counter
from dataclasses import replace
from itertools import pairwise

import pytest

from custom_components.homelife import choice
from custom_components.homelife.choice import Choice, Home, Spot, blocked, choose
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_choice import NOT_IDLE, ChoiceMixin

from . import choice_metrics
from .choice_engine import _place
from .day_sim import FURNITURE, RESIDENTS, run_day
from .test_choice_selector import NOW, TICK, _who
from .test_choice_wiring import _live
from .test_pet_bed import _at, _home, _person

KINDS = ("person_casual", "mori", "robot", "cat", "dog")
BARE = Home(rooms=frozenset(("home",)), readable=frozenset(("home",)))
SOFA, DESK, BED = (
    Spot("sofa", "sofa", "home"),
    Spot("desk", "desk", "home"),
    Spot("bed", "bed", "home"),
)


def _offered(who, home, done=None):
    found = choice._worth(choice.candidates(who, home), done or {}, NOW)
    return {c.activity for c in found} & choice.IDLE


# --- the selector -----------------------------------------------------------------


@pytest.mark.parametrize("kind", KINDS)
def test_each_is_offered_only_what_it_can_be_seen_doing(kind):
    who = _who(kind)
    assert _offered(who, BARE) == set(choice.idle_of(who))
    for activity in choice.IDLE:
        able = activity in choice.idle_of(who)
        held = Choice(activity, "home", None, None, NOW, NOW + 600, NOW, NOW)
        assert blocked(held, who, BARE) == (None if able else "not_able")


@pytest.mark.parametrize(
    ("home", "offered"),
    [
        (BARE, True),
        (replace(BARE, spots=(SOFA,)), True),
        # Dozing is no leisure of its own; two real things to do are enough.
        (replace(BARE, spots=(SOFA, BED)), True),
        (replace(BARE, spots=(SOFA, DESK)), False),
        (replace(BARE, spots=(SOFA,), windows=frozenset(("home",))), False),
        # Furniture somebody else is on is none.
        (replace(BARE, spots=(SOFA, DESK), full=frozenset(("sofa", "desk"))), True),
    ],
)
def test_it_is_for_those_with_next_to_nothing_else(home, offered):
    assert bool(_offered(_who(energy=55), home)) is offered


def test_it_is_done_where_the_floor_can_be_used():
    uneasy = replace(BARE, rooms=frozenset(("home", "bed")), avoid=frozenset(("home",)))
    for who in (_who(), _who("cat"), _who("mori")):
        rooms = {
            c.room_id
            for c in choice.candidates(who, uneasy)
            if c.activity in choice.IDLE
        }
        assert rooms == {"bed"}


def test_somebody_who_wants_fun_does_not_muse():
    assert not _offered(_who(fun_only=True), BARE)


@pytest.mark.parametrize("kind", KINDS)
def test_none_is_done_over_and_over(kind):
    """An empty room for a day: every thing gets its turn, each for some minutes."""
    who, current, done = _who(kind), None, {}
    line = []
    for n in range(1200):
        now = NOW + n * TICK
        pick = choose(who, BARE, current, done, now, 1)
        current = pick.choice
        done[current.activity] = now
        line.append(current.activity)
    shares = {k: v / len(line) for k, v in Counter(line).items()}
    assert set(choice.idle_of(who)) <= set(shares)
    assert max(shares.values()) <= 0.5
    changes = sum(a != b for a, b in pairwise(line))
    assert changes / (len(line) * TICK / 3600) <= 15


@pytest.mark.parametrize("activity", sorted(choice.IDLE))
def test_a_short_one_is_not_gone_back_to(activity):
    who = _who("person_casual" if activity in choice.IDLE_PERSON else "cat")
    held = Choice(activity, "home", None, None, NOW - 600, NOW + 900, NOW - 600, 0)
    ended = choose(who, BARE, held, {}, NOW, 1).ended
    assert (ended == "interrupted") is (activity in choice.BRIEF)


# --- the plan ---------------------------------------------------------------------


@pytest.mark.parametrize("kind", KINDS)
def test_an_empty_room_is_lived_in(hass, kind):
    """The plan and a look at it agree (``_live``), and who is at one thing stays put."""
    member = _person("a", kind, energy=90)
    runtime = _home(hass, [member], {"home": ("fridge",)}, _at(10))
    line = [d["a"] for d in _live(runtime, ("home",), _at(10), 150)]
    steps = {v["idle_step"] for v in line} - {None}
    assert steps == set(choice.idle_of(_who(kind)))
    for view in line:
        assert not view["idle_step"] or view["activity"] == "rest"
    for before, after in pairwise(line):
        if before["idle_step"] != after["idle_step"] or not after["idle_step"]:
            continue
        moved = (before["x"], before["y"]) != (after["x"], after["y"])
        assert moved is (after["idle_step"] == "stroll")


@pytest.mark.parametrize("key", NOT_IDLE)
def test_what_took_its_place_is_shown_instead(key):
    held = Choice("muse", "home", None, None, NOW, NOW + 600, NOW, NOW)
    view = {"id": "a", "activity": "rest", "current_room_id": "home"}

    def shown(**changes):
        after = {**view, **changes}
        ChoiceMixin._show_idle({"a": choice.Pick(held)}, [after])
        return after["idle_step"]

    assert shown() == "muse"
    assert shown(**{key: "x"}) is None
    assert shown(activity="tired_rest") is None
    assert shown(current_room_id="bed") is None


def test_only_what_was_shown_is_counted_as_done(hass):
    member = _person("a", energy=90)
    runtime = _home(hass, [member], {"home": ("fridge",)}, _at(10))
    seen = set()
    for day in _live(runtime, ("home",), _at(10), 60):
        seen.add(day["a"]["idle_step"] or day["a"]["activity"])
    assert set(runtime._done["a"]) == seen
    # What the needs and habits go by is the rest it is.
    assert not set(member.habits) & choice.IDLE


def test_it_goes_on_after_a_restart(hass):
    now = _at(12)
    rooms = {"home": ("fridge",)}
    runtime = _home(hass, [_person("a", energy=90)], rooms, now - TICK)
    runtime._lit_rooms = lambda: {"home"}
    runtime._choices["a"] = Choice(
        "floor_sit", "home", None, None, now - 300, now + 600, now - TICK, 0
    )
    [before] = runtime._advance_world(now)
    assert before["idle_step"] == "floor_sit"
    after = RoomRuntime(hass)
    after._restore_world(json.loads(json.dumps(runtime._storage_data())), now)
    after._lit_rooms = lambda: {"home"}
    [view] = after._advance_world(now)
    assert view["idle_step"] == "floor_sit"
    assert _place(view) == _place(before)


# --- whole days -------------------------------------------------------------------

EVERYTHING = tuple({kind for _, kind, *_ in FURNITURE})
HOMES = {
    "empty": {"without": EVERYTHING},
    # One chair for five.
    "crowded": {
        "without": tuple(
            {"sofa", "rug", "computer", "desk", "cat_tree", "tv"}
            | {"dining_table", "pet_bed"}
        ),
        "extra": (("only", "chair", "home", 50, 50),),
    },
}


@pytest.mark.parametrize("name", HOMES)
async def test_a_bare_home_is_not_one_rest_after_another(monkeypatch, name):
    """Before: a new one-tick rest 23 to 37 times an hour, up to 53% of the day."""
    new, brief, really = Counter(), Counter(), choose

    def counted(who, home, current, done, now, seed):
        pick = really(who, home, current, done, now, seed)
        if not pick.kept:
            new[who.id] += 1
            brief[who.id] += pick.choice.ends - now <= TICK
        return pick

    monkeypatch.setattr(choice, "choose", counted)
    runs = [
        await run_day(
            monkeypatch,
            seed=seed,
            start=start,
            days=choice_metrics.DAYS,
            friends=tuple(RESIDENTS),
            **HOMES[name],
        )
        for seed, start in choice_metrics.RUNS[:2]
    ]
    found = choice_metrics.measure(runs)
    for who in RESIDENTS:
        ticks = sum(not s.asleep for run in runs for s in run[who])
        assert new[who] / (ticks * TICK / 3600) <= 12, who
        assert brief[who] / ticks <= 0.1, who
        # A cat still plays on the bare floor for two fifths of its day.
        assert found["top_activity"][who] <= (45 if who == "cat" else 40), who
        assert found["switches_per_hour"][who] <= 15, who
        assert found["back_and_forth"][who] <= 8, who
