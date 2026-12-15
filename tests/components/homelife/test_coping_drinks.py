"""Coping drinks are their own activity: they are not a meal and not a habit (P12)."""

from pathlib import Path

import pytest

from custom_components.homelife import feelings
from custom_components.homelife.apartment import Furniture
from custom_components.homelife.room_growth import LIGHT_ACTIVITIES
from custom_components.homelife.routine import NON_HABIT_ACTIVITIES, advance_needs

from .test_coping import HOMEBODY, NOON, _person, _readings, _runtime
from .test_humidity_light import _day, _humidity

FURNITURE = [
    Furniture("counter", "home", "kitchen_counter", 70, 20),
    Furniture("sofa", "home", "sofa", 30, 60),
    Furniture("desk", "home", "desk", 40, 40),
    Furniture("bed", "home", "bed", 80, 80),
]
FRONTEND = Path(__file__).parents[3] / "custom_components/homelife/frontend"


def _run(hass, monkeypatch, *, temp=21.0, humidity=50.0):
    # No sofa or bed: the drink is the resident's only way of coping with the cold.
    furniture = [i for i in FURNITURE if i.kind in ("kitchen_counter", "desk")]
    runtime = _runtime(hass, furniture=furniture, residents=[_person("a", HOMEBODY)])
    _readings(monkeypatch, runtime, {"home": temp})
    _humidity(monkeypatch, runtime, {"home": humidity})
    seen = _day(runtime)
    return runtime.apartment.residents["a"], seen


def test_a_drink_is_not_a_meal_and_builds_no_habit():
    assert feelings.DRINK_ACTIVITY == "drink"
    assert feelings.DRINK_ACTIVITY in NON_HABIT_ACTIVITIES
    assert feelings.DRINK_ACTIVITY not in LIGHT_ACTIVITIES
    member = _person("a", HOMEBODY)
    member.planned_activity = "drink"
    member.hunger = 50.0
    advance_needs(member, NOON + 3600, lambda _t: 12)
    assert member.hunger == pytest.approx(45.0)  # decays like any non-meal activity
    assert member.habits == {} and member.habit_progress == {}
    member.planned_activity = "cook"
    member.needs_updated_at = NOON
    advance_needs(member, NOON + 3600, lambda _t: 12)
    assert member.hunger == pytest.approx(75.0)  # a real meal still restores it
    assert member.habits == {"cook": 4}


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
    baseline, base_seen = _run(hass, monkeypatch)
    member, seen = _run(hass, monkeypatch, **kwargs)
    drinks = [s for s in seen if s["activity"] == "drink"]
    assert drinks and {s["coping"]["kind"] for s in drinks} == {drink}
    assert all(s["furniture_kind"] == "kitchen_counter" for s in drinks)
    assert member.discomfort[kind]["active"]
    # Drinking is neither cooking nor a habit of its own.
    assert "drink" not in member.habits and "drink" not in member.habit_progress
    assert member.habits.get("cook", 0) <= baseline.habits.get("cook", 0)
    assert not any(
        s["activity"] == "cook" and s["coping"] for s in seen
    )  # no coping is a "cook"
    # Residents still cook and eat normally.
    assert baseline.habits.get("cook", 0) > 0
    assert any(s["activity"] == "cook" for s in base_seen)
    assert any(s["activity"] == "cook" and not s["coping"] for s in seen)
    assert "habit:cook" not in member.memory_marks or member.habits["cook"] >= 4


async def test_an_old_save_with_cook_plans_still_loads(hass, entry):
    """Plans saved by P1-P11 name ``cook``; they load unchanged (no migration)."""
    runtime = entry.runtime_data
    saved = runtime._storage_data()
    saved["apartment"]["residents"][0]["planned_activity"] = "cook"  # ignored on load
    saved["apartment"]["residents"][0]["habits"] = {"cook": 99}
    runtime._restore_world(saved, 100.0)
    member = runtime.apartment.residents["mori"]
    assert member.habits == {"cook": 99}  # inflated counts are kept, not migrated
    runtime._resident_members_snapshot(200.0, set())


def test_the_frontend_knows_the_drink_activity():
    strings = (FRONTEND / "strings.js").read_text()
    assert strings.count("act_drink:") == 2
    assert strings.count("thought_drink:") == 2 and strings.count("emotion_drink:") == 2
    assert '"drink"' in (FRONTEND / "character-motion.js").read_text()
