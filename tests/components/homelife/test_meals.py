"""One meal: a slot of getting it ready, then the same food at the same seat."""

from datetime import UTC, datetime

import pytest

from custom_components.homelife import diagnostic_simulation, kimjang
from custom_components.homelife.apartment import ResidentMember
from custom_components.homelife.meals import MAX_SLOTS, MEAL_SLOTS, PAUSE_SLOTS
from custom_components.homelife.routine import NIGHT_MEAL_UNTIL, advance_needs

from .test_cooking import hungry
from .test_kimjang import stocked
from .test_pet_bed import TICK, _at, _evaluate, _home, _runtime

KITCHEN = ("microwave", "dining_table")


def _shelve(home, count):
    for n in range(count):
        home.pantry[f"a:{n}"] = {
            "id": f"a:{n}",
            "author": "a",
            "name": "a",
            "sequence": n,
            "kind": "simple_meal",
            "result": "dish",
            "created_at": 100,
            "skill_after": 4,
            "crop": None,
            "grower": None,
            "grower_name": "",
        }


def _plan(runtime, now):
    """A plan tick and a read of the same slot, which must agree."""
    planned = _evaluate(runtime, now, update_plan=True)
    read = _evaluate(runtime, now)
    for who, view in planned.items():
        for key in ("activity", "furniture_id", "x", "y", "dish", "kimchi"):
            assert read[who].get(key) == view.get(key), (who, key)
    return planned


def _meal(runtime, start, ticks=14, who="a", after=None):
    """Plan one tick after another, the needs going along, until the meal is over."""
    views = []
    member = runtime.apartment.residents[who]
    for tick in range(ticks):
        now = start + tick * TICK
        member.needs_updated_at = member.needs_updated_at or now
        advance_needs(member, now, lambda _: 12)
        view = _plan(runtime, now)[who]
        if view["activity"] not in ("cook", "snack") or who not in runtime._cooking:
            break
        views.append(view)
    return views


@pytest.mark.parametrize(
    "kinds",
    [
        KITCHEN,
        ("fridge", "kitchen_counter", "dining_table"),
        ("microwave",),
        ("fridge",),
        ("dining_table",),
        ("rug",),
    ],
)
def test_one_meal_in_every_kind_of_home(hass, kinds):
    a = hungry("a")
    a.hunger = 39
    runtime = _runtime(hass, [a], kinds=kinds)
    views = _meal(runtime, _at(12))
    assert MEAL_SLOTS <= len(views) <= MEAL_SLOTS + 1
    eating = [view for view in views if view["activity"] == "snack"]
    assert len(eating) >= 6
    # The same seat, or the same place to stand, to the end.
    assert len({(v["furniture_id"], v["x"], v["y"]) for v in eating}) == 1
    assert 39 + 30 <= a.hunger <= 39 + 40
    assert a.habits == {"cook": 1}


def test_a_meal_takes_one_dish_and_shows_it_to_the_end(hass):
    a = hungry("a")
    runtime = _runtime(hass, [a], kinds=KITCHEN)
    _shelve(runtime.apartment, 3)
    views = _meal(runtime, _at(12))
    assert len(views) <= MAX_SLOTS
    assert len(runtime.apartment.pantry) == 2
    assert all(v["dish"]["kind"] == "simple_meal" for v in views[1:])


def test_a_meal_takes_one_portion_of_kimchi(hass):
    runtime = stocked(hass, [hungry("a")], (kimjang.KIMCHI_FRIDGE, "dining_table"))
    views = _meal(runtime, _at(12))
    assert kimjang.portions(runtime.apartment) == kimjang.PORTIONS - 1
    assert all(v["kimchi"] for v in views[1:])


def test_reads_ahead_of_the_plan_take_nothing(hass):
    a = hungry("a")
    runtime = _runtime(hass, [a], kinds=KITCHEN)
    _shelve(runtime.apartment, 3)
    now = _at(12)
    _plan(runtime, now)
    before = dict(runtime._cooking)
    for tick in (1, 1, 2, 3):
        assert _evaluate(runtime, now + tick * TICK)["a"]["activity"] == "snack"
    assert runtime._cooking == before and len(runtime.apartment.pantry) == 3


def _interrupt(runtime, how, now):
    a = runtime.apartment.residents["a"]
    if how == "reaction":
        a.reaction = {"activity": "play", "until": now + 3 * TICK - 1}
    elif how == "sleep":
        a.energy = 5
    elif how == "away":
        a.outing = {"at": now - 200, "book": "due", "read": 0.0}


@pytest.mark.parametrize("how", ["reaction", "sleep"])
def test_a_short_interruption_takes_nothing_more(hass, how):
    a = hungry("a")
    runtime = _runtime(hass, [a], kinds=KITCHEN)
    _shelve(runtime.apartment, 3)
    start = _at(12)
    for tick in range(3):
        _plan(runtime, start + tick * TICK)
    a.hunger = 30
    _interrupt(runtime, how, start + 3 * TICK)
    for tick in range(3, 6):
        assert _plan(runtime, start + tick * TICK)["a"]["activity"] != "snack"
    a.reaction, a.energy, a.planned_activity = None, 90, "rest"
    view = _plan(runtime, start + 6 * TICK)["a"]
    assert view["activity"] == "snack" and view["dish"]
    assert len(runtime.apartment.pantry) == 2


@pytest.mark.parametrize("kind", ["microwave", "dining_table"])
def test_furniture_removed_in_a_meal_takes_nothing_more(hass, kind):
    runtime = _runtime(hass, [hungry("a")], kinds=KITCHEN)
    _shelve(runtime.apartment, 3)
    start = _at(12)
    for tick in range(3):
        _plan(runtime, start + tick * TICK)
    del runtime.apartment.furniture[f"{kind}{KITCHEN.index(kind)}"]
    view = _plan(runtime, start + 3 * TICK)["a"]
    assert view["activity"] == "snack" and view["dish"]
    assert len(runtime.apartment.pantry) == 2


def test_a_long_interruption_ends_the_meal(hass):
    a = hungry("a")
    runtime = _runtime(hass, [a], kinds=KITCHEN)
    _shelve(runtime.apartment, 3)
    start = _at(12)
    for tick in range(3):
        _plan(runtime, start + tick * TICK)
    a.hunger = 80
    later = start + (3 + PAUSE_SLOTS) * TICK
    assert _plan(runtime, later)["a"]["activity"] not in ("cook", "snack")
    assert "a" not in runtime._cooking


@pytest.mark.parametrize("gone", ["resident", "clock"])
def test_the_meal_is_forgotten(hass, gone):
    a = hungry("a")
    runtime = _runtime(hass, [a, hungry("b")], kinds=KITCHEN)
    start = _at(12)
    for tick in range(3):
        _plan(runtime, start + tick * TICK)
    if gone == "resident":
        del runtime.apartment.residents["a"]
        _plan(runtime, start + 3 * TICK)
        assert "a" not in runtime._cooking and "a" not in runtime._meal_turns
    else:
        a.hunger = 80
        view = _plan(runtime, start - 100 * TICK)["a"]
        assert view["activity"] not in ("cook", "snack")


def test_dishes_that_run_out_leave_a_meal_without_one(hass):
    runtime = _runtime(hass, [hungry("a"), hungry("b")], kinds=("oven", "oven"))
    _shelve(runtime.apartment, 1)
    start = _at(12)
    _plan(runtime, start)
    views = _plan(runtime, start + TICK)
    assert [bool(views[who].get("dish")) for who in "ab"] == [True, False]
    assert not runtime.apartment.pantry


def test_two_at_one_source_both_eat(hass):
    runtime = _runtime(hass, [hungry("a"), hungry("b")], kinds=KITCHEN)
    start = _at(12)
    first = _plan(runtime, start)
    assert [first[who]["meal_kind"] for who in "ab"] == ["microwave", None]
    for tick in range(1, 6):
        views = _plan(runtime, start + tick * TICK)
        assert {v["activity"] for v in views.values()} == {"snack"}
        assert {v["seat_index"] for v in views.values()} == {0, 1}


def test_a_meal_is_finished_after_the_room_visit_ends(hass, monkeypatch):
    runtime = _home(hass, [hungry("a")], {"home": KITCHEN, "other": ["rug"]})
    visit = {"room": "home"}
    monkeypatch.setattr(
        "custom_components.homelife.room_snapshot.resident_room",
        lambda member, space_ids, now: visit["room"],
    )
    start = _at(12)
    _plan(runtime, start)
    visit["room"] = "other"
    for tick in range(1, 6):
        view = _plan(runtime, start + tick * TICK)["a"]
        assert view["current_room_id"] == "home" and view["activity"] == "snack"


def test_a_woken_sleeper_stops_eating_when_filled_enough(hass):
    a = hungry("a")
    a.hunger = 25
    runtime = _runtime(hass, [a], kinds=KITCHEN)
    start = _at(1)
    runtime._note_night_sleep("a", True, start)
    hungers = []
    for tick in range(14):
        now = start + tick * TICK
        a.needs_updated_at = a.needs_updated_at or now
        advance_needs(a, now, lambda _: 1)
        view = _plan(runtime, now)["a"]
        if view["activity"] not in ("cook", "snack"):
            break
        hungers.append(a.hunger)
    assert len(hungers) < MEAL_SLOTS
    assert NIGHT_MEAL_UNTIL <= a.hunger <= NIGHT_MEAL_UNTIL + 6


def test_a_very_hungry_meal_goes_on_a_little_longer(hass):
    a = hungry("a")
    a.hunger = 0
    runtime = _runtime(hass, [a], kinds=KITCHEN)
    assert MEAL_SLOTS < len(_meal(runtime, _at(12), ticks=20)) <= MAX_SLOTS


async def test_the_basic_replay_holds_one_meal_in_a_step():
    result = await diagnostic_simulation.replay(
        "2026-12-25T00:00:00+00:00",
        {"energy": 90, "hunger": 60, "fun": 90, "comfort": 90},
        {"kind": "person_casual", "personality": "", "habits": {}, "window": False},
        {
            "resident_id": "a",
            "seed": 1,
            "weather": "cloudy",
            "start_hour": 7,
            "steps": 96,
        },
    )
    # A day awake and asleep, as the live plan makes of it: two to four meals.
    assert 2 <= result["activity_counts"]["cook"] <= 4


def test_the_offline_catch_up_eats_as_many_meals():
    start = datetime(2026, 12, 25, tzinfo=UTC).timestamp()
    member = ResidentMember(
        "a", "a", "person_casual", "home", energy=90, hunger=60, fun=90
    )
    member.needs_updated_at = start
    hungers = []
    for quarter in range(1, 97):
        now = start + quarter * 900
        advance_needs(
            member,
            now,
            lambda ts: datetime.fromtimestamp(ts, UTC).hour,
            offline=True,
        )
        hungers.append(member.hunger)
    meals = sum(b > a for a, b in zip(hungers, hungers[1:], strict=False))
    assert 2 <= meals <= 4
    assert min(hungers) >= 30 and max(hungers) <= 80


def test_pottering_at_the_counter_is_not_a_meal(hass):
    a = hungry("a")
    a.hunger, a.fun = 70, 60
    runtime = _runtime(hass, [a], kinds=("kitchen_counter",))
    start = _at(12)
    picked = False
    for tick in range(80):
        now = start + tick * TICK
        a.needs_updated_at = a.needs_updated_at or now
        advance_needs(a, now, lambda _: 12)
        a.hunger, a.fun, a.energy = 70, 60, 90
        view = _plan(runtime, now)["a"]
        picked |= view["activity"] == "cook"
        assert not runtime._cooking
    assert picked


def test_a_meal_is_had_where_the_food_is(hass, monkeypatch):
    rooms = {"home": ["rug"], "other": KITCHEN}
    runtime = _home(hass, [hungry("a")], rooms)
    monkeypatch.setattr(
        "custom_components.homelife.room_snapshot.resident_room",
        lambda member, space_ids, now: "home",
    )
    _shelve(runtime.apartment, 1)
    start = _at(12)
    assert _plan(runtime, start)["a"]["current_room_id"] == "other"
    view = _plan(runtime, start + TICK)["a"]
    assert view["current_room_id"] == "other" and view["dish"]


@pytest.mark.parametrize("at", range(1, 7))
def test_a_reaction_in_the_middle_of_a_slot_keeps_the_meal(hass, at):
    a = hungry("a")
    a.hunger = 29
    runtime = _runtime(hass, [a], kinds=KITCHEN)
    _shelve(runtime.apartment, 5)
    start = _at(12)
    a.needs_updated_at = start
    for tick in range(14):
        now = start + tick * TICK
        advance_needs(a, now, lambda _: 12)
        _evaluate(runtime, now, update_plan=True)
        if tick == at:
            a.reaction = {"activity": "safety_look", "until": now + 50}
            advance_needs(a, now + 10, lambda _: 12)
            _evaluate(runtime, now + 10, update_plan=True)
    assert len(runtime.apartment.pantry) == 4
    assert 29 + 30 <= a.hunger <= 29 + 40


@pytest.mark.parametrize("at", range(1, 7))
def test_a_meal_goes_along_to_a_refuge(hass, at):
    a = hungry("a")
    a.hunger = 39
    runtime = _home(hass, [a], {"home": KITCHEN, "other": KITCHEN})
    _shelve(runtime.apartment, 4)
    start = _at(12)
    a.needs_updated_at = start
    meal_slots, view = 0, {}
    for tick in range(14):
        now = start + tick * TICK
        advance_needs(a, now, lambda _: 12)
        if tick == at:
            here = view["current_room_id"]
            there = "other" if here == "home" else "home"
            a.refuge = {"room_id": there, "origin": here, "axis": "cold", "at": now}
        view = _evaluate(runtime, now, update_plan=True)["a"]
        meal_slots += view["activity"] in ("cook", "snack")
    assert meal_slots <= MAX_SLOTS
    assert len(runtime.apartment.pantry) == 3
    assert 39 + 30 <= a.hunger <= 39 + 40


def test_a_shared_bite_is_no_meal(hass):
    a = hungry("a")
    a.hunger, a.planned_activity, a.needs_updated_at = 50, "shared_meal", _at(12)
    advance_needs(a, _at(12) + TICK, lambda _: 12)
    assert a.hunger == pytest.approx(50 + 30 * TICK / 3600)
    assert "cook" not in a.habits


@pytest.mark.parametrize("hunger", [8, 14, 16, 24, 30, 39])
@pytest.mark.parametrize("day", range(8))  # A habit picks only some days.
def test_a_habit_does_not_follow_a_meal_with_another(hass, day, hunger):
    a = hungry("a")
    a.hunger, a.habits = hunger, {"cook": 40}
    runtime = _runtime(hass, [a], kinds=KITCHEN)
    start = _at(16) + day * 86400
    a.needs_updated_at = start
    meal_slots = 0
    for tick in range(60):
        now = start + tick * TICK
        advance_needs(a, now, lambda _: 16)
        view = _evaluate(runtime, now, update_plan=True)["a"]
        meal_slots += view["activity"] in ("cook", "snack")
    assert meal_slots <= MAX_SLOTS
