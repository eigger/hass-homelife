"""Coping drinks are their own activity: they are not a meal and not a habit (P12)."""

from pathlib import Path

import pytest

from custom_components.homelife import feelings
from custom_components.homelife.apartment import Furniture
from custom_components.homelife.room_growth import LIGHT_ACTIVITIES
from custom_components.homelife.routine import NON_HABIT_ACTIVITIES, advance_needs

from .test_coping import HOMEBODY, NOON, _person, _readings, _runtime
from .test_humidity_light import _humidity

FURNITURE = [
    Furniture("counter", "home", "kitchen_counter", 70, 20),
    Furniture("sofa", "home", "sofa", 30, 60),
    Furniture("desk", "home", "desk", 40, 40),
    Furniture("bed", "home", "bed", 80, 80),
]
FRONTEND = Path(__file__).parents[3] / "custom_components/homelife/frontend"


def _run(hass, monkeypatch, *, temp=21.0, humidity=50.0):
    """A day of ticks; returns the resident and (plan, hunger, cook habit) deltas per tick."""
    # No sofa or bed: the drink is the resident's only way of coping with the cold.
    furniture = [i for i in FURNITURE if i.kind in ("kitchen_counter", "desk")]
    runtime = _runtime(hass, furniture=furniture, residents=[_person("a", HOMEBODY)])
    _readings(monkeypatch, runtime, {"home": temp})
    _humidity(monkeypatch, runtime, {"home": humidity})
    member = runtime.apartment.residents["a"]
    seen, ticks = [], []
    for now in range(NOON, NOON + 24 * 3600, 55):
        plan, hunger, cooked = (
            member.planned_activity,
            member.hunger,
            member.habits.get("cook", 0),
        )
        seen.extend(runtime._resident_members_snapshot(now, {"home"}))
        ticks.append(
            (
                plan,
                member.hunger - hunger,
                member.habits.get("cook", 0) - cooked,
            )
        )
    return member, seen, ticks


def test_a_drink_is_not_a_meal_and_builds_no_habit():
    assert feelings.DRINK_ACTIVITY == "drink"
    assert feelings.DRINK_ACTIVITY in NON_HABIT_ACTIVITIES
    assert (
        feelings.DRINK_ACTIVITY in LIGHT_ACTIVITIES
    )  # awake in a lit kitchen, as cook
    member = _person("a", HOMEBODY)
    member.planned_activity = "drink"
    member.hunger = 50.0
    advance_needs(member, NOON + 3600, lambda _t: 12)
    assert member.hunger == pytest.approx(45.0)  # decays like any non-meal activity
    assert member.habits == {} and member.habit_progress == {}
    member.planned_activity = "cook"
    member.needs_updated_at = NOON
    advance_needs(member, NOON + 3600, lambda _t: 12)
    # One meal restores MEAL_GAIN however long the gap, and is one cooking habit.
    assert member.hunger == pytest.approx(45 + 35 - 5 * (3600 - 385) / 3600)
    assert member.habits == {"cook": 1}


@pytest.mark.parametrize(
    ("kwargs", "kind", "drink"),
    [
        ({"humidity": 25.0}, "dry", "water_drink"),
        ({"temp": 8.0}, "cold", "warm_drink"),
        ({"temp": 34.0}, "hot", "cool_drink"),
    ],
)
def test_a_day_of_coping_drinks_does_not_feed_hunger_or_habits(
    hass, monkeypatch, kwargs, kind, drink
):
    baseline, base_seen, _ = _run(hass, monkeypatch)
    member, seen, ticks = _run(hass, monkeypatch, **kwargs)
    drinks = [s for s in seen if s["activity"] == "drink"]
    assert drinks and {s["coping"]["kind"] for s in drinks} == {drink}
    assert all(s["furniture_kind"] == "kitchen_counter" for s in drinks)
    assert member.discomfort[kind]["active"]
    assert not any(s["activity"] == "cook" and s["coping"] for s in seen)
    assert "drink" not in member.habits and "drink" not in member.habit_progress
    drink_ticks = [t for t in ticks if t[0] == "drink"]
    assert drink_ticks
    # While drinking, hunger never rises and no cook habit is counted.
    assert all(dh <= 1e-9 and dc == 0 for _, dh, dc in drink_ticks)
    # Cook habits are counted only on ticks that were planned as a meal...
    assert all(
        dc == 0 for plan, _, dc in ticks if plan not in ("cook", "snack", "potter")
    )
    # ...and residents still cook and eat normally.
    assert any(plan == "cook" and dh > 0 for plan, dh, _ in ticks)
    assert any(s["activity"] == "cook" and not s["coping"] for s in seen)
    assert baseline.habits.get("cook", 0) > 0 and any(
        s["activity"] == "cook" for s in base_seen
    )


def test_a_second_drinker_uses_the_fridge_and_does_not_abandon(hass, monkeypatch):
    """The reservation chain of ``cook`` still holds: counter, then fridge."""
    furniture = [
        Furniture("counter", "home", "kitchen_counter", 70, 20),
        Furniture("fridge", "home", "fridge", 20, 20),
    ]
    runtime = _runtime(
        hass,
        furniture=furniture,
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY)],
    )
    _readings(monkeypatch, runtime, {"home": 8.0})
    _humidity(monkeypatch, runtime, {"home": 50.0})
    seen = []
    for now in range(NOON, NOON + 4 * 3600, 55):
        seen.extend(runtime._resident_members_snapshot(now, {"home"}))
    both = [s for s in seen if s["activity"] == "drink"]
    assert {s["furniture_kind"] for s in both} == {"kitchen_counter", "fridge"}
    assert not any(s["activity"] == "cold_rest" for s in seen)
    for member in runtime.apartment.residents.values():
        assert not member.discomfort["cold"].get("abandoned")


async def test_an_old_save_keeps_its_inflated_cook_habits(hass, entry):
    """Habit counts inflated by P1-P11 drinks load unchanged (no migration)."""
    runtime = entry.runtime_data
    saved = runtime._storage_data()
    saved["apartment"]["residents"][0]["habits"] = {"cook": 99}
    runtime._restore_world(saved, 100.0)
    assert runtime.apartment.residents["mori"].habits == {"cook": 99}
    runtime._resident_members_snapshot(200.0, set())


def test_the_frontend_knows_the_drink_activity():
    strings = (FRONTEND / "strings.js").read_text()
    assert strings.count("act_drink:") == 2
    assert strings.count("thought_drink:") == 2 and strings.count("emotion_drink:") == 2
    assert '"drink"' in (FRONTEND / "character-motion.js").read_text()
