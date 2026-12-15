"""Long-run growth and routine behavior through production rules."""

from dataclasses import asdict
from datetime import UTC, date, datetime, timedelta

import pytest

from custom_components.homelife import growth
from custom_components.homelife.apartment import Apartment, ResidentMember
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.room_perception import Reading
from custom_components.homelife.routine import choose_activity

from .test_coping import HOMEBODY, _lit, _person, _readings, _runtime


def test_90_day_household_traces_diverge_in_preference_and_behavior(hass, monkeypatch):
    """Identical residents experience distinct real homes; compare under the same probe."""
    start = datetime(2026, 1, 1, 12, tzinfo=UTC).timestamp()
    homes = []
    for temperature in (15.0, 30.0):
        member = _person("a", HOMEBODY)
        runtime = _runtime(hass, residents=[member])
        temps = {"home": temperature}
        _readings(monkeypatch, runtime, temps)
        _lit(monkeypatch, runtime, {"home"})
        for day in range(90):
            now = start + day * 86400
            runtime._plan_residents(now)
            if day == 44:
                saved = runtime.apartment.dump()
                runtime.apartment = Apartment.restore(saved)
                member = runtime.apartment.residents["a"]
        homes.append((runtime, temps, member))
    cold, warm = (home[2] for home in homes)
    assert (
        warm.preferences["temperature"]["ideal"]
        - cold.preferences["temperature"]["ideal"]
        > 2.5
    )
    results = []
    for runtime, temps, member in homes:
        temps["home"] = 26.0
        member.energy = member.hunger = member.fun = 100
        member.planned_activity = "rest"
        member.discomfort = {}
        plans = runtime._plan_residents(start + 89 * 86400 + 60)
        results.append(plans[0]["activity"])
    assert results[0] == "hot_rest"
    assert results[1] != "hot_rest"


def test_monthly_anchor_invalid_inputs_and_restart():
    member = ResidentMember("a", "A", "person_casual", "home")
    initial = member.preferences["temperature"]["ideal"]
    real = Reading(35.0, "real", 0, True)
    for n in range(31):
        growth.learn_temperature(member, real, date(2026, 1, 1) + timedelta(days=n))
    assert (
        member.preferences["temperature"]["ideal"] - initial
        <= growth.MONTHLY_LIMIT + 1e-6
    )
    assert member.growth["used"] <= growth.MONTHLY_LIMIT
    assert member.growth["used"] == pytest.approx(
        member.preferences["temperature"]["ideal"] - initial
    )
    saved = Apartment.starter().dump()
    saved["residents"] = [asdict(member)]
    restored = Apartment.restore(saved).residents["a"]
    assert restored.preferences == member.preferences
    assert restored.growth == member.growth
    before = (dict(restored.growth), restored.preferences["temperature"]["ideal"])
    for invalid in (
        None,
        Reading(30, "virtual", 0, True),
        Reading(30, "real", 30000, True),
        Reading(float("nan"), "real", 0, True),
    ):
        assert not growth.learn_temperature(restored, invalid, date(2026, 2, 1))
    assert (restored.growth, restored.preferences["temperature"]["ideal"]) == before
    assert not growth.learn_temperature(restored, real, date(2026, 1, 20))
    for n in range(200):
        growth.learn_temperature(restored, real, date(2026, 2, 1) + timedelta(days=n))
    assert restored.preferences["temperature"]["ideal"] <= initial + growth.ANCHOR_LIMIT


def test_p6_defaults_and_onboarding_pin(hass, monkeypatch):
    member = _person("mori", HOMEBODY)
    runtime = _runtime(hass, residents=[member])
    saved = runtime.apartment.dump()
    saved["residents"][0].pop("growth")
    runtime.apartment = Apartment.restore(saved)
    member = runtime.apartment.residents["mori"]
    assert member.growth["anchor"] == member.preferences["temperature"]["ideal"]
    runtime.onboarding.state = OnboardingStep.GAME_ON
    _readings(monkeypatch, runtime, {"home": 30})
    _lit(monkeypatch, runtime, {"home"})
    runtime._plan_residents(datetime(2026, 1, 1, 12, tzinfo=UTC).timestamp())
    assert member.growth["last_date"] == ""


def test_habits_are_bounded_and_urgent_needs_win():
    choices = [
        choose_activity(90, 90, 90, 16, "calm", {"cook": 9999}, habit_slot=i)
        for i in range(8)
    ]
    assert choices.count("cook") == 4
    assert choices.count("rest") == 4
    assert choose_activity(5, 5, 5, 16, "calm", {"cook": 9999}, habit_slot=0) == "sleep"
    assert (
        choose_activity(90, 5, 90, 16, "calm", {"play": 9999}, habit_slot=0) == "cook"
    )
    assert (
        choose_activity(90, 90, 5, 16, "calm", {"cook": 9999}, habit_slot=0) == "play"
    )


def test_offline_uses_same_local_day_habit_slot(monkeypatch):
    from custom_components.homelife import routine

    member = ResidentMember("a", "A", "person_casual", "home", needs_updated_at=0)
    seen = []
    original = routine.choose_activity

    def capture(*args, **kwargs):
        seen.append(kwargs["habit_slot"])
        return original(*args, **kwargs)

    monkeypatch.setattr(routine, "choose_activity", capture)
    local_ordinal = date(2026, 1, 2).toordinal()
    routine.advance_needs(
        member, 900, lambda _: 16, offline=True, local_day=lambda _: local_ordinal
    )
    assert seen == [routine.habit_slot(local_ordinal, member.id)]
